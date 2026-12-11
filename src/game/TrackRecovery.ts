// @origin NyxKy
import * as THREE from 'three';
import type { SurfaceType } from '../types';
import type { ProgressSample, RaceGraph } from './RaceGraph';
import type { GroundHit, TrackCollision } from './TrackCollision';

export type RecoveryHazard = (pos: THREE.Vector3) => boolean;

export interface CenteredRecoveryResult {
  route: ProgressSample;
  target: THREE.Vector3;
  surface: SurfaceType;
  normal: THREE.Vector3;
}

const seedHit: GroundHit = { hit: false, y: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
const marchHit: GroundHit = { hit: false, y: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
const spotHit: GroundHit = { hit: false, y: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
const edgeHit: GroundHit = { hit: false, y: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
const wallOrigin = new THREE.Vector3();
const wallDir = new THREE.Vector3();
const wallPos = new THREE.Vector3();
const wallVel = new THREE.Vector3();
const candidatePos = new THREE.Vector3();

const RECOVERY_DELTAS = [0, 1.4, -1.4, 2.8, -2.8, 4.2, -4.2];
const FOOTPRINT_OFFSETS: readonly [number, number][] = [
  [0.75, 0],
  [-0.75, 0],
  [0, 0.75],
  [0, -0.75],
];

function isValidRoadHit(hit: GroundHit, refY: number, maxDeltaY: number): boolean {
  return hit.hit && hit.normal.y >= 0.55 && Math.abs(hit.y - refY) <= maxDeltaY;
}

function isSafeRecoverySpot(
  px: number,
  pz: number,
  anchorY: number,
  heightTol: number,
  collision: TrackCollision,
  avoid?: RecoveryHazard,
): boolean {
  const spot = collision.raycastRoadColumn(px, pz, anchorY, spotHit);
  if (!isValidRoadHit(spot, anchorY, heightTol)) return false;
  candidatePos.set(px, spot.y + 0.14, pz);
  if (avoid?.(candidatePos)) return false;
  if (!collision.isClearOfPlacedModels(candidatePos)) return false;
  if (collision.resolveWalls(wallPos.copy(candidatePos), wallVel.set(0, 0, 0), 1.05)) return false;
  for (const [dx, dz] of FOOTPRINT_OFFSETS) {
    const edge = collision.raycastRoadColumn(px + dx, pz + dz, spot.y, edgeHit);
    if (!edge.hit || Math.abs(edge.y - spot.y) > 1.3) return false;
  }
  return true;
}

export function resolveCenteredTrackRecovery(
  seed: THREE.Vector3,
  graph: RaceGraph,
  collision: TrackCollision,
  avoid?: RecoveryHazard,
  hintEdgeIndex?: number,
  maxHeightDelta = 1.2,
): CenteredRecoveryResult | null {
  let activeRoute = graph.projectPosition(seed.x, seed.z, seed.y, false, hintEdgeIndex);
  if (Math.abs(activeRoute.lateralOffset) > Math.max(32, activeRoute.roadWidth * 2.2)) return null;

  const edge = graph.edges[activeRoute.edgeIndex];
  if (!edge) return null;

  let rightX = -activeRoute.tangentZ;
  let rightZ = activeRoute.tangentX;
  const edx = edge.bx - edge.ax;
  const edz = edge.bz - edge.az;
  const lenSq = edx * edx + edz * edz || 1;
  const t = THREE.MathUtils.clamp(((seed.x - edge.ax) * edx + (seed.z - edge.az) * edz) / lenSq, 0, 1);
  const centerX = edge.ax + t * edx;
  const centerZ = edge.az + t * edz;

  let anchorX = 0;
  let anchorY = 0;
  let anchorZ = 0;
  let hasAnchor = false;

  const directHit = collision.raycastRoadColumn(seed.x, seed.z, seed.y, seedHit);
  if (isValidRoadHit(directHit, seed.y, maxHeightDelta)) {
    anchorX = seed.x;
    anchorY = directHit.y;
    anchorZ = seed.z;
    hasAnchor = true;
  } else {
    const centerTol = Math.max(maxHeightDelta, 4.0);
    const centerHit = collision.raycastRoadColumn(centerX, centerZ, seed.y, seedHit);
    if (isValidRoadHit(centerHit, seed.y, centerTol)) {
      anchorX = centerX;
      anchorY = centerHit.y;
      anchorZ = centerZ;
      hasAnchor = true;
    } else {
      const preferSign = activeRoute.lateralOffset >= 0 ? 1 : -1;
      const maxProbe = Math.max(activeRoute.roadWidth, 12);
      for (let dist = 2; dist <= maxProbe; dist += 2) {
        for (const sign of [preferSign, -preferSign]) {
          const offset = sign * dist;
          const px = centerX + rightX * offset;
          const pz = centerZ + rightZ * offset;
          const probeHit = collision.raycastRoadColumn(px, pz, seed.y, seedHit);
          if (isValidRoadHit(probeHit, seed.y, centerTol)) {
            anchorX = px;
            anchorY = probeHit.y;
            anchorZ = pz;
            hasAnchor = true;
            break;
          }
        }
        if (hasAnchor) break;
      }
    }
  }

  if (!hasAnchor) return null;

  const step = 0.75;
  const maxReach = Math.max(44, Math.min(60, activeRoute.roadWidth * 4.0));

  const measureSide = (sign: 1 | -1): number => {
    let extent = 0;
    let prevX = anchorX;
    let prevY = anchorY;
    let prevZ = anchorZ;
    wallDir.set(rightX * sign, 0, rightZ * sign);

    for (let dist = step; dist <= maxReach + 1e-6; dist += step) {
      const nx = anchorX + rightX * sign * dist;
      const nz = anchorZ + rightZ * sign * dist;
      const stepLen = dist - extent;
      wallOrigin.set(prevX, prevY + 0.65, prevZ);
      const wallDist = collision.raycastWall(wallOrigin, wallDir, stepLen + 0.15);
      if (wallDist < stepLen) {
        return Math.max(0, extent + Math.max(0, wallDist - 0.15));
      }

      const hit = collision.raycastRoadColumn(nx, nz, prevY, marchHit);
      let ok = isValidRoadHit(hit, prevY, 1.05);
      if (ok && dist > 4) {
        const sideRoute = graph.projectPosition(nx, nz, hit.y, false, activeRoute.edgeIndex);
        if (sideRoute.tangentX * activeRoute.tangentX + sideRoute.tangentZ * activeRoute.tangentZ < 0.2) {
          ok = false;
        }
      }
      if (!ok) {
        const halfDist = dist - step * 0.5;
        const hx = anchorX + rightX * sign * halfDist;
        const hz = anchorZ + rightZ * sign * halfDist;
        const halfLen = halfDist - extent;
        wallOrigin.set(prevX, prevY + 0.65, prevZ);
        const halfWallDist = collision.raycastWall(wallOrigin, wallDir, halfLen + 0.15);
        if (halfWallDist < halfLen) {
          return Math.max(0, extent + Math.max(0, halfWallDist - 0.15));
        }
        const halfHit = collision.raycastRoadColumn(hx, hz, prevY, marchHit);
        let halfOk = isValidRoadHit(halfHit, prevY, 1.05);
        if (halfOk && halfDist > 4) {
          const halfRoute = graph.projectPosition(hx, hz, halfHit.y, false, activeRoute.edgeIndex);
          if (halfRoute.tangentX * activeRoute.tangentX + halfRoute.tangentZ * activeRoute.tangentZ < 0.2) {
            halfOk = false;
          }
        }
        return halfOk ? halfDist : extent;
      }

      extent = dist;
      prevX = nx;
      prevY = hit.y;
      prevZ = nz;
    }

    return extent;
  };

  let rightExtent = measureSide(1);
  let leftExtent = measureSide(-1);
  let midOffset = (rightExtent - leftExtent) * 0.5;

  if (Math.abs(midOffset) > 1.0) {
    const midX = anchorX + rightX * midOffset;
    const midZ = anchorZ + rightZ * midOffset;
    const midHit = collision.raycastRoadColumn(midX, midZ, anchorY, seedHit);
    if (isValidRoadHit(midHit, anchorY, Math.max(1.5, Math.abs(midOffset) * 0.35))) {
      anchorX = midX;
      anchorY = midHit.y;
      anchorZ = midZ;
      activeRoute = graph.projectPosition(anchorX, anchorZ, anchorY, false, activeRoute.edgeIndex);
      rightX = -activeRoute.tangentZ;
      rightZ = activeRoute.tangentX;
      rightExtent = measureSide(1);
      leftExtent = measureSide(-1);
      midOffset = (rightExtent - leftExtent) * 0.5;
    }
  }

  for (const delta of RECOVERY_DELTAS) {
    const offset = midOffset + delta;
    if (delta !== 0 && (offset < -leftExtent + 0.9 || offset > rightExtent - 0.9)) {
      continue;
    }
    const px = anchorX + rightX * offset;
    const pz = anchorZ + rightZ * offset;
    const heightTol = Math.max(1.25, Math.abs(offset) * 0.35);
    if (!isSafeRecoverySpot(px, pz, anchorY, heightTol, collision, avoid)) {
      continue;
    }
    const finalRoute = graph.projectPosition(candidatePos.x, candidatePos.z, spotHit.y, false, activeRoute.edgeIndex);
    if (Math.abs(finalRoute.lateralOffset) <= Math.max(finalRoute.roadWidth + 6, 28)) {
      return {
        route: finalRoute,
        target: candidatePos.clone(),
        surface: spotHit.surface,
        normal: spotHit.normal.clone(),
      };
    }
  }

  return null;
}
/*! nk-origin:NyxKy */
