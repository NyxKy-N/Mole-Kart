import * as THREE from 'three';
import type { TrackMeta, TrackPlacedSolid, TrackTriggerBox } from '../types';
import { blockedRampApproach, createPlacedSolid, inspectPlacedFlight, MAX_PLACED_JUMP_ARC, PLACEMENT_GRAVITY } from '../game/PlacedModelCollision';
import { createSolidRampTexture } from './TrackRamps';
import { isMushroomPlacement, isTrackActorPlacement, PLACEMENT_MODEL_LABELS } from './TrackPlacementModels';
import { attachMushroomSurfaces, createMushroomSurfaces, mushroomPadForCap } from './MushroomCollision';

type Point = [number, number, number];

export type PlacedTrackStart = { anchor: Point; yaw: number };

export type PlacedTrackPart = {
  id: string;
  kind: 'ramp' | 'boost' | 'item' | 'model';
  anchor: Point;
  yaw: number;
  width: number;
  length: number;
  rise: number;
  distance: number;
  arc: number;
  landingOffset: number;
  landing?: Point;
  hidden?: boolean;
  boostAcceleration?: number;
  boostJump?: number;
  asset?: string;
  scale?: number;
  solid?: boolean;
  heightOffset?: number;
  pitch?: number;
  roll?: number;
};

export interface TrackPlacementLayout {
  version: 1 | 2;
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
  mode?: 'course' | 'items';
  start?: PlacedTrackStart;
  parts: PlacedTrackPart[];
}

export const PLACEMENT_LIMITS = {
  width: [1, 42], length: [1, 80], rise: [0.2, 35], distance: [0, 250], arc: [0.5, MAX_PLACED_JUMP_ARC], landingOffset: [-80, 80],
} as const;
export const BOOST_LIMITS = { boostAcceleration: [8, 100], boostJump: [4, 24] } as const;
export const BOOST_DEFAULTS = { boostAcceleration: 44, boostJump: 12 } as const;
export const MODEL_SCALE_LIMITS = [0.1, 15] as const;
export const MODEL_TRANSFORM_LIMITS = { heightOffset: [-10, 20], pitch: [-180, 180], roll: [-180, 180] } as const;
// Previously exported model placements keep their original height until their height is edited.
const LEGACY_MODEL_HEIGHT_LIMITS = [-500, 500] as const;

export function parseTrackPlacementLayout(raw: unknown): TrackPlacementLayout {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid map layout');
  const layout = raw as TrackPlacementLayout;
  if ((layout.version !== 1 && layout.version !== 2) || typeof layout.trackId !== 'string' || !/^[a-z0-9_]+$/.test(layout.trackId) ||
    typeof layout.reversed !== 'boolean' || typeof layout.mirrored !== 'boolean' ||
    (layout.mode !== undefined && !['course', 'items'].includes(layout.mode)) ||
    !Array.isArray(layout.parts) || layout.parts.length > 200) throw new Error('Invalid map layout');
  const isPoint = (value: unknown) => Array.isArray(value) && value.length === 3 &&
    value.every(axis => Number.isFinite(axis) && Math.abs(axis) <= 100_000);
  const isYaw = (value: number) => Number.isFinite(value) && value >= 0 && value <= 360;
  if (layout.start !== undefined && (!layout.start || !isPoint(layout.start.anchor) || !isYaw(layout.start.yaw))) {
    throw new Error('Invalid starting position');
  }
  const ids = new Set<string>();
  for (const part of layout.parts) {
    if (!part || typeof part.id !== 'string' || !part.id || ids.has(part.id) ||
      !['ramp', 'boost', 'item', 'model'].includes(part.kind) || !isPoint(part.anchor) ||
      !isYaw(part.yaw)) throw new Error('Invalid placement');
    if (part.landing !== undefined && (part.kind !== 'ramp' || !isPoint(part.landing))) throw new Error('Invalid landing');
    if (part.hidden !== undefined && ((part.kind !== 'ramp' && part.kind !== 'boost') ||
      typeof part.hidden !== 'boolean')) throw new Error('Invalid track part visibility');
    for (const key of ['boostAcceleration', 'boostJump'] as const) {
      const value = part[key];
      const [min, max] = BOOST_LIMITS[key];
      if (value !== undefined && (part.kind !== 'boost' || !Number.isFinite(value) || value < min || value > max)) {
        throw new Error(`Invalid ${key}`);
      }
    }
    if (part.kind === 'model' && (typeof part.asset !== 'string' || !PLACEMENT_MODEL_LABELS.has(part.asset))) {
      throw new Error('Invalid model');
    }
    if (part.solid !== undefined && (part.kind !== 'model' || typeof part.solid !== 'boolean')) {
      throw new Error('Invalid model collision setting');
    }
    for (const key of ['heightOffset', 'pitch', 'roll'] as const) {
      const value = part[key];
      const itemHeight = part.kind === 'item' && key === 'heightOffset';
      const [min, max] = part.kind === 'model' && key === 'heightOffset'
        ? LEGACY_MODEL_HEIGHT_LIMITS : MODEL_TRANSFORM_LIMITS[key];
      if (value !== undefined && (part.kind !== 'model' && !itemHeight || !Number.isFinite(value) || value < min || value > max)) {
        throw new Error('Invalid placement transform');
      }
    }
    if (part.scale !== undefined && (!Number.isFinite(part.scale) ||
      part.scale < MODEL_SCALE_LIMITS[0] || part.scale > MODEL_SCALE_LIMITS[1])) {
      throw new Error('Invalid model scale');
    }
    for (const key of Object.keys(PLACEMENT_LIMITS) as Array<keyof typeof PLACEMENT_LIMITS>) {
      const [min, max] = PLACEMENT_LIMITS[key];
      if (!Number.isFinite(part[key]) || part[key] < min || part[key] > max) throw new Error(`Invalid ${key}`);
    }
    ids.add(part.id);
  }
  return layout;
}

export function trackPlacementView(layout: TrackPlacementLayout, mirrored: boolean): TrackPlacementLayout {
  const result = structuredClone(layout);
  if (result.mirrored === mirrored) return result;
  result.mirrored = mirrored;
  const reflected = ([x, y, z]: Point): Point => [-x, y, z];
  if (result.start) {
    result.start.anchor = reflected(result.start.anchor);
    result.start.yaw = THREE.MathUtils.euclideanModulo(-result.start.yaw, 360);
  }
  for (const part of result.parts) {
    part.anchor = reflected(part.anchor);
    if (part.landing) part.landing = reflected(part.landing);
    part.yaw = THREE.MathUtils.euclideanModulo(-part.yaw, 360);
    if (part.roll !== undefined) part.roll = -part.roll;
  }
  return result;
}

export function canonicalTrackPlacement(layout: TrackPlacementLayout): TrackPlacementLayout {
  const canonical = trackPlacementView(layout, false);
  canonical.version = 2;
  delete canonical.mode;
  return canonical;
}

export function stripLegacyTrackParts(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const actorNames = new Set((meta.stunNpcs ?? []).filter(npc => npc.kind !== 'barrier')
    .map(npc => npc.name.replace(/_+[0-9]+$/, '').toLowerCase()));
  meta.speedUps = [];
  meta.jumpPlatforms = [];
  meta.bouncePads = [];
  meta.propBoxes = [];
  meta.propBoxHeightOffsets = [];
  meta.stunNpcs = (meta.stunNpcs ?? []).filter(npc => npc.kind === 'barrier');
  meta.placedSolids = [];

  visual.traverse(obj => {
    const node = String(obj.userData.name || obj.name);
    if (actorNames.has(node.replace(/(?:_world)?(?:_+[0-9]+)?$/i, '').toLowerCase()) ||
      /^(?:robb(?:_int)?|cow_mov|horse[0-9]*_mov|spine_world|qiqi_mov|ghos_int|pterosaur_mov|pelvis|seal|monster_?[78]_mov|robot_9_mov|rock_int|shark_mov|pirate[0-9]+(?:_[0-9]+)?_int|stone_man_mov|stone_man_boss|track-creature-[0-9]+)(?:_world)?(?:_[0-9]+)*$/i.test(node)) {
      obj.visible = false;
    }
    if (!(obj instanceof THREE.Mesh)) return;
    const parent = obj.parent?.userData.name || obj.parent?.name || '';
    const names = [obj.material].flat().map(material => material.name);
    if (/^(?:speed(?:_world)?|accelerater\d*|slop_sta\d+|ice06)(?:_\d+)*$/i.test(node) ||
      /^(?:speed(?:_world)?|accelerater\d*|slop_sta\d+)(?:_\d+)*$/i.test(parent) ||
      (node === 'Object01' && /^Platform/i.test(parent)) ||
      /^(?:(?:forward|reverse)__)?(?:boost-|jump-(?:guide-)?|takeoff-strip)/i.test(node) ||
      names.some(name => /^(?:speed-speed|slop_sta)/i.test(name))) obj.visible = false;
  });

  const removed: THREE.Mesh[] = [];
  collision.traverse(obj => {
    if (obj instanceof THREE.Mesh && /^(?:boost__|road__(?:object01|speed|col|ice17_col)(?:_\d+)?$)/i.test(obj.name)) {
      removed.push(obj);
    }
  });
  for (const mesh of removed) mesh.removeFromParent();
}

// nk-trace: NyxKy
export function createPlacementGroundSampler(collision: THREE.Group) {
  const surfaces: THREE.Mesh[] = [];
  collision.traverse(obj => {
    if (obj instanceof THREE.Mesh && /^(road|offroad)__/.test(obj.name)) surfaces.push(obj);
  });
  let allSurfaces: THREE.Mesh[] = [...surfaces];
  const ray = new THREE.Raycaster(), point = new THREE.Vector3(), normal = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const hits = (source: THREE.Raycaster) => source.intersectObjects(allSurfaces, false).filter(hit => {
    const slope = hit.object.name.startsWith('road__mushroom') ? 0.54 : 0.6;
    return hit.face && Math.abs(normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y) >= slope;
  });
  return {
    setExtraSurfaces(meshes: THREE.Mesh[]): void { allSurfaces = meshes.length ? [...surfaces, ...meshes] : [...surfaces]; },
    pick(source: THREE.Raycaster, roadOnly = false): THREE.Vector3 | undefined {
      const hit = hits(source)[0];
      return !roadOnly || hit?.object.name.startsWith('road__') ? hit?.point : undefined;
    },
    height(x: number, z: number, reference: number, range = 6, roadOnly = false): number | undefined {
      ray.set(point.set(x, reference + range, z), down);
      ray.far = 2 * range;
      let best: number | undefined;
      for (const hit of hits(ray)) {
        if (roadOnly && !hit.object.name.startsWith('road__')) continue;
        const y = hit.point.y;
        if (best === undefined || Math.abs(y - reference) < Math.abs(best - reference)) best = y;
      }
      return best;
    },
  };
}

type PlacementGround = ReturnType<typeof createPlacementGroundSampler>;

export function buildPlacementStartingGrid(
  start: PlacedTrackStart, original: TrackMeta['startGrid'], ground: PlacementGround, solids: readonly TrackPlacedSolid[],
): TrackMeta['startGrid'] | undefined {
  const origin = new THREE.Vector3(...start.anchor);
  const yaw = THREE.MathUtils.degToRad(start.yaw);
  const forward: Point = [Math.sin(yaw), 0, Math.cos(yaw)];
  const first = original[0] ?? { slot: '0', pos: start.anchor, forward };
  const originalOrigin = new THREE.Vector3(...first.pos);
  const up = new THREE.Vector3(0, 1, 0);
  const turn = yaw - Math.atan2(first.forward[0], first.forward[2]);
  const grid: TrackMeta['startGrid'] = [];
  for (const slot of original.length ? original : [first]) {
    const point = new THREE.Vector3(...slot.pos).sub(originalOrigin).setY(0).applyAxisAngle(up, turn).add(origin);
    const floor = ground.height(point.x, point.z, origin.y, 3, true);
    if (floor === undefined) {
      if (slot === first) return;
      continue;
    }
    point.y = floor + 0.08;
    const hasSupport = [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].every(([dx, dz]) =>
      ground.height(point.x + dx, point.z + dz, floor, 1.15, true) !== undefined);
    if (!hasSupport || blockedRampApproach(solids, point, point)) {
      if (slot === first) return;
      continue;
    }
    grid.push({ slot: slot.slot, pos: point.toArray(), forward });
  }
  return grid;
}

const MAX_LAUNCH_SPEED = 58;

export function aimTrackRamp(
  part: PlacedTrackPart, target: Point, ground: PlacementGround, solids: readonly TrackPlacedSolid[] = [],
): boolean {
  const [x, y, z] = part.anchor;
  const [tx, ty, tz] = target;
  const floorAtTarget = ground.height(tx, tz, ty, 2, true);
  if (floorAtTarget === undefined) return false;
  const span = Math.hypot(tx - x, tz - z);
  if (span < part.length + 2 || span > part.length + PLACEMENT_LIMITS.distance[1]) return false;
  let rise = THREE.MathUtils.clamp(part.length * 0.21 + Math.max(0, ty - y) * 0.17, 0.8, 24);
  for (let i = 1; i <= 8; i++) {
    const along = i / 8;
    const ratio = part.length * along / span;
    const floor = ground.height(x + (tx - x) * ratio, z + (tz - z) * ratio, y + rise * along, 4);
    if (floor !== undefined) rise = Math.max(rise, (floor + 0.05 - y) / along);
  }
  if (rise > PLACEMENT_LIMITS.rise[1]) return false;
  const yaw = THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(Math.atan2(tx - x, tz - z)), 360);
  const crest = new THREE.Vector3(
    x + (tx - x) * part.length / span, y + rise + 0.025, z + (tz - z) * part.length / span,
  );
  if (blockedRampApproach(solids, new THREE.Vector3(x, y, z), crest)) return false;
  const flight = calculateRampFlight(new THREE.Vector3(tx, floorAtTarget, tz), ground, crest, solids);
  if (!flight) return false;
  Object.assign(part, { landing: target, rise, yaw, distance: span - part.length,
    arc: flight.arc, landingOffset: ty - y - rise });
  part.landingOffset = THREE.MathUtils.clamp(part.landingOffset, ...PLACEMENT_LIMITS.landingOffset);
  return true;
}

function calculateRampFlight(end: THREE.Vector3, ground: PlacementGround, start: THREE.Vector3,
  solids: readonly TrackPlacedSolid[], minimumArc = 0) {
  const distance = Math.hypot(end.x - start.x, end.z - start.z);
  const height = end.y - start.y;
  if (distance < 1.8 || distance > PLACEMENT_LIMITS.distance[1] + 1) return;
  const minTime = Math.max(0.35, distance / MAX_LAUNCH_SPEED);
  const preferredTime = Math.max(minTime, distance / 42);
  const arc = Math.max(1.05, Math.abs(height) / 4 + 0.35, PLACEMENT_GRAVITY * preferredTime ** 2 / 8,
    requiredRampArc(ground, start, end), inspectPlacedFlight(solids, start, end).requiredArc, minimumArc);
  if (arc > PLACEMENT_LIMITS.arc[1]) return;
  const time = Math.max(minTime, Math.sqrt(8 * arc / PLACEMENT_GRAVITY));
  return { end, arc, time, speed: distance / time, lift: (height + 4 * arc) / time };
}

function requiredRampArc(ground: PlacementGround, start: THREE.Vector3, end: THREE.Vector3) {
  const distance = Math.hypot(end.x - start.x, end.z - start.z);
  let arc = 0;
  const point = new THREE.Vector3();
  for (let i = 1; i < 24; i++) {
    const t = i / 24;
    point.lerpVectors(start, end, t);
    const obstacle = ground.height(point.x, point.z, point.y, 7);
    if (obstacle === undefined) continue;
    const clearance = Math.min(1.25, distance * Math.min(t, 1 - t) * 0.45);
    arc = Math.max(arc, (obstacle + clearance - point.y) / (4 * t * (1 - t)));
  }
  return arc;
}

export function createPlacementMaterials() {
  const deckTexture = createSolidRampTexture();
  const ramp = new THREE.MeshStandardMaterial({ map: deckTexture, side: THREE.DoubleSide, roughness: 0.58 });
  const boost = ramp.clone();
  boost.polygonOffset = true;
  boost.polygonOffsetFactor = -1;
  boost.polygonOffsetUnits = -3;
  const side = new THREE.MeshStandardMaterial({ color: 0x324359, side: THREE.DoubleSide, roughness: 0.68 });
  const hiddenDeck = new THREE.MeshBasicMaterial({ color: 0x69dbff, wireframe: true, transparent: true, opacity: 0.55 });
  return { ramp, boost, side, hiddenDeck, deckTexture };
}

export function buildTrackPlacement(
  part: PlacedTrackPart, ground: PlacementGround, mats: ReturnType<typeof createPlacementMaterials>,
  solids: readonly TrackPlacedSolid[] = [],
) {
  if (part.kind !== 'ramp' && part.kind !== 'boost') return null;
  const [x, hint, z] = part.anchor;
  const y = ground.height(x, z, hint);
  if (y === undefined) return null;
  const anchor = new THREE.Vector3(x, y, z);
  const radians = THREE.MathUtils.degToRad(part.yaw);
  const forward = new THREE.Vector3(Math.sin(radians), 0, Math.cos(radians));
  const across = new THREE.Vector3(forward.z, 0, -forward.x);
  const at = (u: number, v: number) => anchor.clone().addScaledVector(across, (u - 0.5) * part.width)
    .addScaledVector(forward, (v - (part.kind === 'ramp' ? 0 : 0.5)) * part.length);
  const floor = (p: THREE.Vector3) => ground.height(p.x, p.z, y);
  const deckPoint = (u: number, v: number): THREE.Vector3 | undefined => {
    const p = at(u, v), surface = floor(p);
    if (part.kind === 'boost') return surface === undefined ? undefined : p.setY(surface + 0.035);
    const edge = at(u, 0), entry = floor(edge) ?? y;
    return p.setY(entry + Math.max((anchor.y + part.rise - entry) * v, v * 0.03) + 0.025);
  };

  const vertices: number[] = [], uv: number[] = [];
  const widthSteps = Math.max(2, Math.ceil(part.width / 2));
  const lengthSteps = part.kind === 'ramp' ? 1 : Math.max(2, Math.ceil(part.length / 2));
  const cols = widthSteps + 1;
  const rows = lengthSteps + 1;
  const grid: (THREE.Vector3 | undefined)[] = new Array(cols * rows);
  for (let a = 0; a <= widthSteps; a++) {
    for (let b = 0; b <= lengthSteps; b++) {
      grid[a * rows + b] = deckPoint(a / widthSteps, b / lengthSteps);
    }
  }
  const emitCorner = (p: THREE.Vector3, u: number, v: number) => {
    vertices.push(p.x, p.y, p.z);
    uv.push(u, v);
  };
  for (let a = 0; a < widthSteps; a++) {
    const u0 = a / widthSteps, u1 = (a + 1) / widthSteps;
    for (let b = 0; b < lengthSteps; b++) {
      const p00 = grid[a * rows + b];
      const p10 = grid[(a + 1) * rows + b];
      const p01 = grid[a * rows + b + 1];
      const p11 = grid[(a + 1) * rows + b + 1];
      if (!p00 || !p10 || !p01 || !p11) continue;
      if (part.kind === 'boost') {
        const maxY = Math.max(p00.y, p10.y, p01.y, p11.y);
        const minY = Math.min(p00.y, p10.y, p01.y, p11.y);
        if (maxY - minY > 2.5) continue;
      }
      const v0 = b / lengthSteps, v1 = (b + 1) / lengthSteps;
      emitCorner(p00, u0, v0);
      emitCorner(p01, u0, v1);
      emitCorner(p10, u1, v0);
      emitCorner(p10, u1, v0);
      emitCorner(p01, u0, v1);
      emitCorner(p11, u1, v1);
    }
  }
  if (!vertices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const group = new THREE.Group();
  group.name = 'placed-track-part';
  group.add(new THREE.Mesh(geometry, part.hidden ? mats.hiddenDeck : mats[part.kind]));

  const center = part.kind === 'ramp' ? deckPoint(0.5, part.landing ? 1 : 0.86)! : anchor;
  const trigger: TrackTriggerBox = {
    placementId: part.id,
    pos: center.toArray(), size: [part.width, 1.15, part.length], forward: forward.toArray(),
    footprint: { width: part.width, length: part.kind === 'ramp' ? Math.min(4, part.length * 0.28) : part.length },
  };
  let landing: THREE.Vector3 | undefined;
  let landingIssue: string | undefined;
  let blockerId: string | undefined;
  let autoLanding = false;
  if (part.kind === 'ramp') {
    const sideVertices: number[] = [];
    for (const [[u0, v0], [u1, v1]] of [[[0, 0], [0, 1]], [[0, 1], [1, 1]], [[1, 1], [1, 0]]]) {
      const high0 = deckPoint(u0, v0)!, high1 = deckPoint(u1, v1)!;
      const low0 = high0.clone().setY(floor(high0) ?? y - 0.35), low1 = high1.clone().setY(floor(high1) ?? y - 0.35);
      for (const p of [high0, low0, high1, high1, low0, low1]) sideVertices.push(...p.toArray());
    }
    const walls = new THREE.BufferGeometry();
    walls.setAttribute('position', new THREE.Float32BufferAttribute(sideVertices, 3));
    walls.computeVertexNormals();
    if (part.hidden) walls.dispose();
    else group.add(new THREE.Mesh(walls, mats.side));
    trigger.approachOnly = true;
    trigger.hSpeed = 42;
    trigger.vSpeed = 15;
    const approach = blockedRampApproach(solids, anchor, center);
    if (approach) {
      blockerId = approach.id;
      landingIssue = '模型挡住了坡面上的起跳路线，请移动障碍或跳台。';
    } else {
      let flight: ReturnType<typeof calculateRampFlight>;
      if (part.landing || part.distance > 0) {
        const target = part.landing ? new THREE.Vector3(...part.landing) : at(0.5, 1).addScaledVector(forward, part.distance);
        const height = ground.height(target.x, target.z, part.landing ? target.y : y + part.rise + part.landingOffset,
          part.landing ? 2 : 16, true);
        if (height === undefined) landingIssue = '落点所在高度找不到可行驶路面。';
        else {
          target.y = height;
          const models = inspectPlacedFlight(solids, center, target);
          if (!part.landing && !models.crossed.length) {
            if (part.arc < requiredRampArc(ground, center, target)) landingIssue = '当前腾空高度不足以越过沿途路面。';
            else {
              landing = target;
              trigger.flightArc = part.arc;
            }
          } else {
            flight = calculateRampFlight(target, ground, center, solids, part.landing ? 0 : part.arc);
            if (!flight) {
              blockerId = models.limitingModel;
              landingIssue = blockerId ? '模型距离坡顶或落点太近，或高度超出可跨越范围。'
                : '起跳距离、高差或沿途路面超出可计算范围。';
            }
          }
        }
      } else if (solids.length) {
        const lookAhead = 48;
        const ahead = center.clone().addScaledVector(forward, lookAhead);
        const models = inspectPlacedFlight(solids, center, ahead, 0, part.width / 2);
        if (models.crossed.length) {
          for (let distance = Math.max(8, models.farthest * lookAhead + 4); distance <= 96; distance += 2) {
            const point = center.clone().addScaledVector(forward, distance);
            const height = ground.height(point.x, point.z, center.y, 14, true);
            if (height === undefined) continue;
            flight = calculateRampFlight(point.setY(height), ground, center, solids);
            if (flight) { autoLanding = true; break; }
          }
          if (!flight) {
            blockerId = models.limitingModel ?? models.crossed[0];
            landingIssue = '前方有模型，但没有找到安全的落点。请移动障碍或手动选择落点。';
          }
        }
      }
      if (flight) {
        landing = flight.end;
        trigger.flightArc = flight.arc;
        trigger.hSpeed = flight.speed;
        trigger.vSpeed = flight.lift;
        trigger.fixedLaunchSpeed = true;
        trigger.footprint = { width: part.width, length: Math.min(0.75, part.length * 0.15) };
      }
      if (landing) trigger.landing = landing.toArray();
    }
  }
  const flyover = landing ? inspectPlacedFlight(solids, center, landing, trigger.flightArc) : undefined;
  return { group, deck: geometry, trigger, landing, landingIssue, blockerId, autoLanding, flyover };
}

export async function applyTrackPlacementLayout(
  layout: TrackPlacementLayout, meta: TrackMeta, visual: THREE.Group, collision: THREE.Group,
  loadModel: (asset: string) => Promise<THREE.Group>,
): Promise<void> {
  const ground = createPlacementGroundSampler(collision);
  const mats = createPlacementMaterials();
  const worldToVisual = visual.matrixWorld.clone().invert();
  const worldToCollision = collision.matrixWorld.clone().invert();
  const loadedModels = await Promise.all(layout.parts.filter(part => part.kind === 'model').map(async part => {
    const [x, hint, z] = part.anchor;
    const y = ground.height(x, z, hint, 2);
    if (y === undefined) return;
    const asset = part.asset!;
    const actor = isTrackActorPlacement(asset);
    const model = actor ? undefined : await loadModel(asset);
    return { part, actor, model, anchor: new THREE.Vector3(x, y + (part.heightOffset ?? 0), z) };
  }));
  const solids: TrackPlacedSolid[] = [];
  const mushroomCaps: THREE.Mesh[] = [];
  for (const entry of loadedModels) {
    if (!entry) continue;
    const { part, actor, model, anchor } = entry;
    const yaw = THREE.MathUtils.degToRad(part.yaw);
    const pitch = THREE.MathUtils.degToRad(part.pitch ?? 0);
    const roll = THREE.MathUtils.degToRad(part.roll ?? 0);
    const scale = part.scale ?? 1;
    const mushroom = isMushroomPlacement(part.asset);
    if (model && part.solid !== false && !mushroom) {
      const solid = createPlacedSolid(part.id, model, anchor, yaw, scale, pitch, roll);
      if (solid) solids.push(solid);
    }
    if (actor) {
      (meta.stunNpcs ??= []).push({
        kind: part.asset!.split('/')[1], name: part.id, pos: anchor.toArray(), yaw, pitch, roll,
        radius: 1.35, height: 2, placedScale: scale, placementHeightOffset: part.heightOffset,
      });
    } else if (model) {
      model.traverse(object => { object.userData.sharedPlacementGeometry = true; });
      model.position.copy(anchor);
      model.rotation.set(pitch, yaw, roll, 'YXZ');
      model.scale.setScalar(scale);
      model.updateMatrix();
      if (mushroom && part.solid !== false) {
        const surfaces = createMushroomSurfaces(model);
        if (surfaces) {
          const id = meta.bouncePads.push(mushroomPadForCap(surfaces.cap)) - 1;
          attachMushroomSurfaces(surfaces, id, collision);
          mushroomCaps.push(surfaces.cap);
        }
      }
      model.applyMatrix4(worldToVisual);
      visual.add(model);
    }
  }
  collision.updateMatrixWorld(true);
  ground.setExtraSurfaces(mushroomCaps);
  meta.placedSolids = solids;
  if (layout.start) {
    const grid = buildPlacementStartingGrid(layout.start, meta.startGrid, ground, solids);
    if (grid) {
      meta.startGrid = grid;
      meta.centeredPlacementStart = true;
    }
  }
  let usedRamp = false;
  let usedBoost = false;
  let usedVisibleDeck = false;
  for (const part of layout.parts) {
    if (part.kind === 'model') continue;
    if (part.kind === 'item') {
      const [x, hint, z] = part.anchor;
      const y = ground.height(x, z, hint, 2, true);
      if (y !== undefined) {
        (meta.propBoxHeightOffsets ??= [])[meta.propBoxes.length] = part.heightOffset ?? 0;
        meta.propBoxes.push([x, y + 1.45, z]);
      }
      continue;
    }
    const placed = buildTrackPlacement(part, ground, mats, solids);
    if (!placed) continue;
    const surface = new THREE.Mesh(placed.deck.clone().applyMatrix4(worldToCollision), mats[part.kind]);
    surface.name = part.kind === 'ramp' ? 'road__placed_ramp' : 'boost__placed_pad';
    if (part.kind === 'boost') {
      usedBoost = true;
      surface.userData.placementId = part.id;
      surface.userData.placedBoost = { acceleration: part.boostAcceleration ?? BOOST_DEFAULTS.boostAcceleration, lift: part.boostJump };
    } else {
      usedRamp = true;
    }
    collision.add(surface);
    if (part.kind === 'ramp' && !placed.landingIssue) meta.jumpPlatforms.push(placed.trigger);
    if (part.hidden) placed.deck.dispose();
    else {
      usedVisibleDeck = true;
      placed.group.traverse(obj => { if (obj instanceof THREE.Mesh) obj.geometry.applyMatrix4(worldToVisual); });
      visual.add(placed.group);
    }
  }
  mats.hiddenDeck.dispose();
  if (!usedBoost) mats.boost.dispose();
  if (!usedRamp) mats.ramp.dispose();
  if (usedVisibleDeck) visual.userData.placementDeckTexture = mats.deckTexture;
  else mats.deckTexture.dispose();
  collision.updateMatrixWorld(true);
  visual.updateMatrixWorld(true);
}
/*! @preserve nk-sig:NyxKy */
