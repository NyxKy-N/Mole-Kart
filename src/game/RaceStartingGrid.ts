import * as THREE from 'three';
import type { TrackMeta } from '../types';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';

type Grid = TrackMeta['startGrid'];

export function shuffled<T>(values: readonly T[]): T[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function expandStartingGrid(authored: Grid, count: number, graph: RaceGraph, collision: TrackCollision): Grid {
  if (authored.length >= count || !authored.length) return authored;
  const grid = [...authored];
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
    });
  };

  for (const depth of [4.6, 8.8, 13, 17.2, 22]) {
    const row = center.clone().addScaledVector(forward, -depth);
    for (const lane of lanes) trySlot(row.clone().addScaledVector(across, lane), forward, true);
    if (grid.length >= count) return grid;
  }

  const start = graph.projectPosition(center.x, center.z, center.y);
  for (let depth = 8; depth < 95 && grid.length < count; depth += 4) {
    const row = graph.getMainLoopPointAtS(start.s - depth);
    const facing = new THREE.Vector3(row.tangentX, 0, row.tangentZ);
    const right = new THREE.Vector3(facing.z, 0, -facing.x);
    row.pos.y = center.y;
    for (const lane of lanes) trySlot(row.pos.clone().addScaledVector(right, lane), facing, depth < 32);
  }
  return grid;
}
