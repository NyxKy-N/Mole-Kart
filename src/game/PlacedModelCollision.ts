import * as THREE from 'three';
import type { TrackPlacedSolid } from '../types';

export const PLACEMENT_GRAVITY = 28;
export const MAX_PLACED_JUMP_ARC = 65;
const KART_RADIUS = 1.15;
const KART_HEIGHT = 1.45;
const FLYOVER_CLEARANCE = 0.6;
const boundsByModel = new WeakMap<THREE.Object3D, THREE.Box3>();

export function createPlacedSolid(
  id: string, model: THREE.Object3D, anchor: THREE.Vector3, yaw: number, scale: number, pitch = 0, roll = 0,
): TrackPlacedSolid | undefined {
  let bounds = boundsByModel.get(model);
  if (!bounds) {
    bounds = new THREE.Box3().setFromObject(model, true);
    boundsByModel.set(model, bounds);
  }
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(new THREE.Vector3()).multiplyScalar(scale);
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(scale / 2).max(new THREE.Vector3(0.06, 0.06, 0.06));
  center.applyEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')).add(anchor);
  return { id, center: center.toArray(), half: half.toArray(), yaw, pitch, roll };
}

export function placedSolidGeometry(solid: TrackPlacedSolid) {
  const [x, y, z] = solid.half;
  return new THREE.BoxGeometry(x * 2, y * 2, z * 2)
    .rotateZ(solid.roll ?? 0).rotateX(solid.pitch).rotateY(solid.yaw).translate(...solid.center);
}

export function placedSolidTopFaces(solid: TrackPlacedSolid) {
  const [x, y, z] = solid.half;
  const [nx, ny, nz] = localUp(solid);
  const faces: THREE.BufferGeometry[] = [];
  if (Math.abs(nx) > 0.55) {
    faces.push(new THREE.PlaneGeometry(z * 2, y * 2)
      .rotateY(Math.sign(nx) * Math.PI / 2).translate(Math.sign(nx) * x, 0, 0));
  }
  if (Math.abs(ny) > 0.55) {
    faces.push(new THREE.PlaneGeometry(x * 2, z * 2)
      .rotateX(-Math.sign(ny) * Math.PI / 2).translate(0, Math.sign(ny) * y, 0));
  }
  if (Math.abs(nz) > 0.55) {
    faces.push(new THREE.PlaneGeometry(x * 2, y * 2)
      .rotateY(nz < 0 ? Math.PI : 0).translate(0, 0, Math.sign(nz) * z));
  }
  for (let i = 0; i < faces.length; i++) {
    faces[i].rotateZ(solid.roll ?? 0).rotateX(solid.pitch).rotateY(solid.yaw).translate(...solid.center);
  }
  return faces;
}

// @origin NyxKy
function localUp(solid: TrackPlacedSolid) {
  const cosine = Math.cos(solid.pitch);
  return [cosine * Math.sin(solid.roll ?? 0), cosine * Math.cos(solid.roll ?? 0), -Math.sin(solid.pitch)] as const;
}

function projectedHeight(solid: TrackPlacedSolid) {
  const [x, y, z] = localUp(solid);
  return Math.abs(x) * solid.half[0] + Math.abs(y) * solid.half[1] + Math.abs(z) * solid.half[2];
}

let _ivEnter = 0;
let _ivExit = 1;

function computeHorizontalInterval(solid: TrackPlacedSolid, start: THREE.Vector3, end: THREE.Vector3, extraRadius = 0): boolean {
  const [cx, , cz] = solid.center;
  const cosine = Math.cos(solid.yaw), sine = Math.sin(solid.yaw);
  const x = start.x - cx, z = start.z - cz;
  const dx = end.x - start.x, dz = end.z - start.z;
  const [hx, hy, hz] = solid.half;
  const roll = solid.roll ?? 0;
  const sinRoll = Math.abs(Math.sin(roll)), cosRoll = Math.abs(Math.cos(roll));
  const width = hx * cosRoll + hy * sinRoll;
  const depth = (hx * sinRoll + hy * cosRoll) * Math.abs(Math.sin(solid.pitch)) + hz * Math.abs(Math.cos(solid.pitch));
  let enter = 0, exit = 1;

  // Axis 0: local X
  const o0 = x * cosine - z * sine;
  const d0 = dx * cosine - dz * sine;
  const h0 = width + KART_RADIUS + extraRadius;
  if (Math.abs(d0) < 1e-8) {
    if (Math.abs(o0) > h0) return false;
  } else {
    const a = (-h0 - o0) / d0, b = (h0 - o0) / d0;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }

  // Axis 1: local Z
  const o1 = x * sine + z * cosine;
  const d1 = dx * sine + dz * cosine;
  const h1 = depth + KART_RADIUS + extraRadius;
  if (Math.abs(d1) < 1e-8) {
    if (Math.abs(o1) > h1) return false;
  } else {
    const a = (-h1 - o1) / d1, b = (h1 - o1) / d1;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (enter > exit) return false;
  }

  _ivEnter = enter;
  _ivExit = exit;
  return true;
}

export function blockedRampApproach(solids: readonly TrackPlacedSolid[], start: THREE.Vector3, end: THREE.Vector3) {
  return solids.find(solid => {
    if (!computeHorizontalInterval(solid, start, end)) return false;
    const first = THREE.MathUtils.lerp(start.y, end.y, _ivEnter);
    const last = THREE.MathUtils.lerp(start.y, end.y, _ivExit);
    const height = projectedHeight(solid);
    return Math.min(first, last) < solid.center[1] + height &&
      Math.max(first, last) + KART_HEIGHT > solid.center[1] - height;
  });
}

export function inspectPlacedFlight(solids: readonly TrackPlacedSolid[], start: THREE.Vector3, end: THREE.Vector3,
  arc = 0, extraRadius = 0) {
  let requiredArc = 0, clearance = Infinity, farthest = 0;
  let limitingModel: string | undefined;
  const crossed: string[] = [];
  for (const solid of solids) {
    if (!computeHorizontalInterval(solid, start, end, extraRadius)) continue;
    const t0 = _ivEnter, t1 = _ivExit;
    const height = projectedHeight(solid);
    if (solid.center[1] - height > Math.max(start.y, end.y) + MAX_PLACED_JUMP_ARC + KART_HEIGHT) continue;
    crossed.push(solid.id);
    farthest = Math.max(farthest, t1);
    const top = solid.center[1] + height;
    // The flight curve is concave, so its lowest height over this footprint is at an endpoint.
    for (let k = 0; k < 2; k++) {
      const t = k === 0 ? t0 : t1;
      const base = THREE.MathUtils.lerp(start.y, end.y, t);
      const factor = 4 * t * (1 - t);
      const rise = factor <= 1e-8 ? top - base : top + FLYOVER_CLEARANCE - base;
      const demand = rise <= 0 ? 0 : factor > 1e-8 ? rise / factor : Infinity;
      if (demand > requiredArc) {
        requiredArc = demand;
        limitingModel = solid.id;
      }
      clearance = Math.min(clearance, base + factor * arc - top);
    }
  }
  return { requiredArc, clearance, crossed, farthest, limitingModel };
}
/*! build-ref:NyxKy */
