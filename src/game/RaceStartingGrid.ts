import * as THREE from 'three';
import type { TrackMeta } from '../types';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';

type Grid = TrackMeta['startGrid'];
type RaceSlot = Grid[number] & { row?: number };
const startingGridCache = new WeakMap<TrackMeta, Map<string, RaceSlot[]>>();

function cloneGridSlots(slots: readonly RaceSlot[]): RaceSlot[] {
  return slots.map((slot) => ({
    ...slot,
    pos: [slot.pos[0], slot.pos[1], slot.pos[2]],
    forward: [slot.forward[0], slot.forward[1], slot.forward[2]],
  }));
}

export function shuffled<T>(values: readonly T[]): T[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function expandStartingGrid(meta: TrackMeta, count: number, graph: RaceGraph, collision: TrackCollision): RaceSlot[] {
  const authored = meta.startGrid;
  const cacheKey = `${count}:${meta.placedSolids?.length ?? 0}:${meta.centeredPlacementStart ? 1 : 0}:${authored[0]?.pos.join(',') ?? ''}`;
  let byMeta = startingGridCache.get(meta);
  const cached = byMeta?.get(cacheKey);
  if (cached) return cloneGridSlots(cached);

  const cacheResult = (result: RaceSlot[]): RaceSlot[] => {
    if (!byMeta) {
      byMeta = new Map();
      startingGridCache.set(meta, byMeta);
    }
    byMeta.set(cacheKey, cloneGridSlots(result));
    return result;
  };

  const perRow = count === 6 ? 6 : count === 8 || count === 10 ? count / 2 : 0;
  if (perRow && authored.length) {
    const formation = buildAlignedGrid(authored, meta.centeredPlacementStart === true, count, perRow, collision);
    if (formation) return cacheResult(formation);
  }
  if (authored.length >= count || !authored.length) return cacheResult([...authored]);
  const grid: RaceSlot[] = [...authored];
  const center = new THREE.Vector3();
  for (const slot of authored) center.add(new THREE.Vector3(...slot.pos));
  center.divideScalar(authored.length);
  const forward = new THREE.Vector3(...authored[0].forward).setY(0).normalize();
  const across = new THREE.Vector3(forward.z, 0, -forward.x);
  const lateral = authored.map(slot => new THREE.Vector3(...slot.pos).sub(center).dot(across)).sort((a, b) => a - b);
  const usableWidth = Math.max(2.6, Math.min(7.5, Math.max(Math.abs(lateral[0]), Math.abs(lateral.at(-1)!))));
  const lanes = [0, -0.5, 0.5, -1, 1, -0.75, 0.75].map(lane => lane * usableWidth);
  const directions = [forward, across, forward.clone().negate(), across.clone().negate()];
  const trySlot = (point: THREE.Vector3, facing: THREE.Vector3, safe: boolean) => {
    if (grid.length >= count) return;
    if (grid.some(slot => Math.hypot(slot.pos[0] - point.x, slot.pos[2] - point.z) < 2.75)) return;
    const floor = collision.raycastRoadColumn(point.x, point.z, point.y);
    if (!floor.hit || (safe && (Math.abs(floor.y - point.y) > 4 || floor.normal.y < 0.74))) return;
    if (safe && directions.some(dir =>
      collision.raycastWall(new THREE.Vector3(point.x, floor.y + 0.7, point.z), dir, 1.25) < 1.2)) return;
    const contact = collision.raycastGround(point.x, floor.y + 0.25, point.z, 3.5);
    if (!contact.hit || (contact.surface !== 'road' && contact.surface !== 'boost') ||
        Math.abs(contact.y - floor.y) > 0.4) return;
    grid.push({
      slot: String(grid.length),
      pos: [point.x, floor.y + 0.08, point.z],
      forward: [facing.x, 0, facing.z],
      row: 1,
    });
  };

  for (const depth of [4.6, 8.8, 13, 17.2, 22]) {
    const row = center.clone().addScaledVector(forward, -depth);
    for (const lane of lanes) trySlot(row.clone().addScaledVector(across, lane), forward, true);
    if (grid.length >= count) return cacheResult(grid);
  }

  const start = graph.projectPosition(center.x, center.z, center.y);
  for (let depth = 8; depth < 95 && grid.length < count; depth += 4) {
    const row = graph.getMainLoopPointAtS(start.s - depth);
    const facing = new THREE.Vector3(row.tangentX, 0, row.tangentZ);
    const right = new THREE.Vector3(facing.z, 0, -facing.x);
    row.pos.y = center.y;
    for (const lane of lanes) trySlot(row.pos.clone().addScaledVector(right, lane), facing, depth < 32);
  }
  return cacheResult(grid);
}

// nk-trace: NyxKy
function buildAlignedGrid(
  authored: Grid, centered: boolean, count: number, perRow: number, collision: TrackCollision,
): RaceSlot[] | undefined {
  const forward = new THREE.Vector3(...authored[0].forward).setY(0).normalize();
  if (forward.lengthSq() < 0.9) return;
  const across = new THREE.Vector3(forward.z, 0, -forward.x);
  const center = new THREE.Vector3(...authored[0].pos);
  if (!centered) {
    const authoredFloor = collision.raycastRoadColumn(center.x, center.z, center.y);
    if (authoredFloor.hit) center.y = authoredFloor.y;
    const offsets = authored.map(slot => new THREE.Vector3(...slot.pos).sub(center));
    const lanes = offsets.map(offset => offset.dot(across));
    center.addScaledVector(across, (Math.min(...lanes) + Math.max(...lanes)) * 0.5);
    center.addScaledVector(forward, Math.max(...offsets.map(offset => offset.dot(forward))));
  }

  const directions = [forward, across, forward.clone().negate(), across.clone().negate()];
  const floorAt = (point: THREE.Vector3) => {
    const floor = collision.raycastRoadColumn(point.x, point.z, point.y);
    if (!floor.hit || Math.abs(floor.y - point.y) > 3.2 || floor.normal.y < 0.7) return;
    const contact = collision.raycastGround(point.x, floor.y + 0.25, point.z, 3.5);
    if (!contact.hit || (contact.surface !== 'road' && contact.surface !== 'boost') ||
      Math.abs(contact.y - floor.y) > 0.45) return;
    return floor;
  };
  for (const depth of [0, 1.5, 3, 5, 8, 12, 17, 23]) {
    for (const laneShift of [0, -0.75, 0.75, -1.5, 1.5, -2.5, 2.5, -3.5, 3.5]) {
      for (const spacing of [3.1, 2.85, 2.6, 2.4]) {
        const grid: RaceSlot[] = [];
        for (let i = 0; i < count; i++) {
          const row = Math.floor(i / perRow);
          const lane = (i % perRow - (perRow - 1) / 2) * spacing + laneShift;
          const point = center.clone().addScaledVector(across, lane).addScaledVector(forward, -(depth + row * 5));
          const floor = floorAt(point);
          if (!floor) break;
          point.y = floor.y + 0.08;
          if (!collision.isClearOfPlacedModels(point) || directions.some(dir => {
            const edge = point.clone().addScaledVector(dir, 0.85);
            return !floorAt(edge) || collision.raycastWall(point.clone().add(new THREE.Vector3(0, 0.65, 0)), dir, 1.25) < 1.2;
          })) break;
          grid.push({ slot: String(i), pos: point.toArray(), forward: forward.toArray(), row });
        }
        if (grid.length === count) return grid;
      }
    }
  }
}
/*! build-ref:NyxKy */
