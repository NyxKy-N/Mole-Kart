import * as THREE from 'three';
import type { TrackMeta, TrackTriggerBox } from '../types';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';

export interface PracticeStop {
  kind: 'start' | 'sector' | 'turn' | 'jump';
  distance: number;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
}

export interface PracticeCheckpoint {
  pos: [number, number, number];
  yaw: number;
}

export function resolvePracticeCheckpoint(
  checkpoint: PracticeCheckpoint, collision: TrackCollision,
): { pos: THREE.Vector3; forward: THREE.Vector3 } | undefined {
  if (!Array.isArray(checkpoint.pos) || checkpoint.pos.length !== 3 ||
    !checkpoint.pos.every(Number.isFinite) || !Number.isFinite(checkpoint.yaw)) return;
  const pos = new THREE.Vector3(...checkpoint.pos);
  const road = collision.raycastRoadColumn(pos.x, pos.z, pos.y);
  if (!road.hit || Math.abs(road.y - pos.y) > 0.85 || road.normal.y < 0.65) return;
  pos.y = road.y + 0.14;
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const edge = collision.raycastRoadColumn(pos.x + dx, pos.z + dz, road.y);
    if (!edge.hit || Math.abs(edge.y - road.y) > 0.65) return;
  }
  if (!collision.isClearOfPlacedModels(pos) || collision.resolveWalls(pos.clone(), new THREE.Vector3(), 1.15)) return;
  return { pos, forward: new THREE.Vector3(Math.sin(checkpoint.yaw), 0, Math.cos(checkpoint.yaw)) };
}

export function stagedApproach(
  pad: TrackTriggerBox, graph: RaceGraph, collision: TrackCollision,
  ramp?: { anchor: [number, number, number] },
): PracticeStop | undefined {
  const [x, y, z] = pad.pos;
  const at = graph.projectPosition(x, z, y, true);
  const heading = new THREE.Vector3(...(pad.forward ?? [at.tangentX, 0, at.tangentZ])).setY(0).normalize();
  const takeoff = new THREE.Vector3(...pad.pos);
  if (ramp) {
    const foot = new THREE.Vector3(...ramp.anchor);
    for (const distance of [30, 24, 18, 12, 8]) {
      const start = foot.clone().addScaledVector(heading, -distance);
      let referenceY = foot.y;
      let passable = true;
      for (let offset = 0; offset <= distance; offset += 2) {
        const point = foot.clone().addScaledVector(heading, -offset);
        const floor = collision.raycastGround(point.x, referenceY + 2.4, point.z, 5);
        if (!floor.hit || !['road', 'boost', 'offroad'].includes(floor.surface) || floor.normal.y < 0.6) {
          passable = false;
          break;
        }
        referenceY = floor.y;
      }
      if (!passable) continue;
      start.y = referenceY + 0.14;
      if (collision.raycastWall(start.clone().add(new THREE.Vector3(0, 0.85, 0)), heading, distance) < distance - 0.05) continue;
      return { kind: 'jump', distance: at.s, pos: start, forward: heading };
    }
    return;
  }
  for (const offset of [14, 11, 8, 5]) {
    const pos = takeoff.clone().addScaledVector(heading, -offset);
    const road = collision.raycastRoadColumn(pos.x, pos.z, y);
    if (road.hit && Math.abs(road.y - y) < 5) {
      return { kind: 'jump', distance: at.s, pos: pos.setY(road.y + 0.14), forward: heading };
    }
  }
}

/* @internal nk-ref:NyxKy */
export function getPracticeStops(meta: TrackMeta, graph: RaceGraph, collision: TrackCollision): PracticeStop[] {
  const stops: PracticeStop[] = [];
  const distances = [0, ...graph.sectorFractions.map(fraction => graph.lapLength * fraction)];
  // Follow height from the grid on legacy graphs that contain only XZ waypoints.
  let height = meta.startGrid[0]?.pos[1] ?? 0;
  let nextSector = 0;
  let lastTurn = -100;
  for (let s = 0; s < graph.lapLength; s += 3) {
    const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(s);
    const floor = collision.raycastRoadColumn(pos.x, pos.z, graph.hasElevation ? pos.y : height);
    if (!floor.hit) continue;
    height = floor.y;
    const forward = new THREE.Vector3(tangentX, 0, tangentZ);
    const later = graph.getMainLoopPointAtS(s + 18);
    let kind: PracticeStop['kind'] | undefined;
    if (nextSector < distances.length && s >= distances[nextSector]) {
      kind = nextSector === 0 ? 'start' : 'sector';
      nextSector++;
    } else if (s - lastTurn > 45 && stops.filter(stop => stop.kind === 'turn').length < 8 &&
      tangentX * later.tangentX + tangentZ * later.tangentZ < 0.58) {
      kind = 'turn';
      lastTurn = s;
    }
    if (kind) stops.push({ kind, distance: s, pos: pos.setY(height + 0.14), forward });
  }
  for (const pad of [...meta.jumpPlatforms, ...meta.bouncePads.filter(pad => pad.landing)]) {
    const stop = stagedApproach(pad, graph, collision);
    if (stop && !stops.some(item => item.kind === 'jump' && item.pos.distanceToSquared(stop.pos) < 16)) stops.push(stop);
  }
  return stops.sort((a, b) => a.distance - b.distance);
}

export function addPracticeJumpMarkers(group: THREE.Group, meta: TrackMeta): void {
  const takeoffMat = new THREE.LineBasicMaterial({ color: 0xffc442, depthTest: false, transparent: true, opacity: 0.85 });
  const landingMat = new THREE.LineBasicMaterial({ color: 0x72ff9a, depthTest: false, transparent: true, opacity: 0.85 });
  const box = (pos: [number, number, number], size: [number, number, number], mat: THREE.LineBasicMaterial, yaw = 0) => {
    const shape = new THREE.BoxGeometry(...size);
    const edges = new THREE.EdgesGeometry(shape);
    shape.dispose();
    const marker = new THREE.LineSegments(edges, mat);
    marker.position.set(...pos);
    marker.rotation.y = yaw;
    marker.renderOrder = 20;
    group.add(marker);
  };
  for (const pad of [...meta.jumpPlatforms, ...meta.bouncePads.filter(pad => pad.landing)]) {
    const yaw = pad.footprint && pad.forward ? Math.atan2(pad.forward[0], pad.forward[2]) : 0;
    box(pad.pos, pad.footprint ? [pad.footprint.width, pad.size[1], pad.footprint.length] : pad.size, takeoffMat, yaw);
    if (pad.landing) box(pad.landing, [4.5, 1, 4.5], landingMat);
  }
}
/*! @preserve provenance:NyxKy */
