import * as THREE from 'three';
import type { TrackMeta, TrackTriggerBox } from '../types';
import { createSolidRampTexture } from './TrackRamps';
import { PLACEMENT_MODEL_LABELS } from './TrackPlacementModels';

type Point = [number, number, number];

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
  asset?: string;
  scale?: number;
};

export interface TrackPlacementLayout {
  version: 1;
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
  mode?: 'course' | 'items';
  parts: PlacedTrackPart[];
}

export const PLACEMENT_LIMITS = {
  width: [1, 42], length: [1, 80], rise: [0.2, 35], distance: [0, 250], arc: [0.5, 65], landingOffset: [-80, 80],
} as const;

export function parseTrackPlacementLayout(raw: unknown): TrackPlacementLayout {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid map layout');
  const layout = raw as TrackPlacementLayout;
  if (layout.version !== 1 || typeof layout.trackId !== 'string' || !/^[a-z0-9_]+$/.test(layout.trackId) ||
    typeof layout.reversed !== 'boolean' || typeof layout.mirrored !== 'boolean' ||
    (layout.mode !== undefined && !['course', 'items'].includes(layout.mode)) ||
    !Array.isArray(layout.parts) || layout.parts.length > 200) throw new Error('Invalid map layout');
  const isPoint = (value: unknown) => Array.isArray(value) && value.length === 3 &&
    value.every(axis => Number.isFinite(axis) && Math.abs(axis) <= 100_000);
  const ids = new Set<string>();
  for (const part of layout.parts) {
    if (!part || typeof part.id !== 'string' || !part.id || ids.has(part.id) ||
      !['ramp', 'boost', 'item', 'model'].includes(part.kind) || !isPoint(part.anchor) ||
      !Number.isFinite(part.yaw) || part.yaw < 0 || part.yaw > 360) throw new Error('Invalid placement');
    if (part.landing !== undefined && (part.kind !== 'ramp' || !isPoint(part.landing))) throw new Error('Invalid landing');
    if (part.kind === 'model' && (typeof part.asset !== 'string' || !PLACEMENT_MODEL_LABELS.has(part.asset))) {
      throw new Error('Invalid model');
    }
    if (part.scale !== undefined && (!Number.isFinite(part.scale) || part.scale < 0.1 || part.scale > 8)) {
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

export function stripLegacyTrackParts(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const actorNames = new Set((meta.stunNpcs ?? []).filter(npc => npc.kind !== 'barrier')
    .map(npc => npc.name.replace(/_+d+$/, '').toLowerCase()));
  meta.speedUps = [];
  meta.jumpPlatforms = [];
  meta.bouncePads = [];
  meta.propBoxes = [];
  meta.stunNpcs = [];

  visual.traverse(obj => {
    const node = String(obj.userData.name || obj.name);
    if (actorNames.has(node.replace(/(?:_world)?(?:_+d+)?$/i, '').toLowerCase()) ||
      /^(?:robb(?:_int)?|cow_mov|horsed*_mov|spine_world|qiqi_mov|ghos_int|pterosaur_mov|pelvis|seal|monster_?[78]_mov|robot_9_mov|rock_int|shark_mov|pirated+(?:_d+)?_int|stone_man_mov|stone_man_boss|track-creature-d+)(?:_world)?(?:_d+)*$/i.test(node)) {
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

export function createPlacementGroundSampler(collision: THREE.Group) {
  const surfaces: THREE.Mesh[] = [];
  collision.traverse(obj => {
    if (obj instanceof THREE.Mesh && /^(road|offroad)__/.test(obj.name)) surfaces.push(obj);
  });
  const ray = new THREE.Raycaster(), point = new THREE.Vector3(), normal = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const hits = (source: THREE.Raycaster) => source.intersectObjects(surfaces, false).filter(hit =>
    hit.face && Math.abs(normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y) >= 0.6);
  return {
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

const GRAVITY = 28;
const MAX_LAUNCH_SPEED = 58;

export function aimTrackRamp(part: PlacedTrackPart, target: Point, ground: PlacementGround): boolean {
  const [x, y, z] = part.anchor;
  const [tx, ty, tz] = target;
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
  const candidate = { ...part, rise, yaw, landing: target };
  const flight = calculateRampFlight(candidate, ground, new THREE.Vector3(
    x + (tx - x) * part.length / span, y + rise + 0.025, z + (tz - z) * part.length / span,
  ));
  if (!flight) return false;
  Object.assign(part, { landing: target, rise, yaw, distance: span - part.length,
    arc: flight.arc, landingOffset: ty - y - rise });
  part.landingOffset = THREE.MathUtils.clamp(part.landingOffset, ...PLACEMENT_LIMITS.landingOffset);
  return true;
}

function calculateRampFlight(part: PlacedTrackPart, ground: PlacementGround, start: THREE.Vector3) {
  if (!part.landing) return;
  const [x, y, z] = part.landing;
  const floor = ground.height(x, z, y, 2, true);
  if (floor === undefined) return;
  const end = new THREE.Vector3(x, floor, z);
  const distance = Math.hypot(x - start.x, z - start.z);
  const height = floor - start.y;
  if (distance < 1.8 || distance > PLACEMENT_LIMITS.distance[1] + 1) return;
  const minTime = Math.max(0.35, distance / MAX_LAUNCH_SPEED);
  const preferredTime = Math.max(minTime, distance / 42);
  let arc = Math.max(1.05, Math.abs(height) / 4 + 0.35, GRAVITY * preferredTime ** 2 / 8);
  const point = new THREE.Vector3();
  for (let i = 1; i < 24; i++) {
    const t = i / 24;
    point.lerpVectors(start, end, t);
    const obstacle = ground.height(point.x, point.z, point.y, 7);
    if (obstacle === undefined) continue;
    const clearance = Math.min(1.25, distance * Math.min(t, 1 - t) * 0.45);
    arc = Math.max(arc, (obstacle + clearance - point.y) / (4 * t * (1 - t)));
  }
  if (arc > PLACEMENT_LIMITS.arc[1]) return;
  const time = Math.max(minTime, Math.sqrt(8 * arc / GRAVITY));
  arc = Math.max(arc, GRAVITY * time ** 2 / 8);
  return { end, arc, time, speed: distance / time, lift: (height + 4 * arc) / time };
}

export function createPlacementMaterials() {
  const ramp = new THREE.MeshStandardMaterial({ map: createSolidRampTexture(), side: THREE.DoubleSide, roughness: 0.58 });
  const boost = new THREE.MeshBasicMaterial({ map: createSolidRampTexture(), color: 0x7cf2ff, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });
  const side = new THREE.MeshStandardMaterial({ color: 0x324359, side: THREE.DoubleSide, roughness: 0.68 });
  return { ramp, boost, side };
}

export function buildTrackPlacement(part: PlacedTrackPart, ground: PlacementGround, mats: ReturnType<typeof createPlacementMaterials>) {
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
  for (let a = 0; a < widthSteps; a++) {
    for (let b = 0; b < lengthSteps; b++) {
      const coords = [[a, b], [a + 1, b], [a, b + 1], [a + 1, b + 1]];
      const corners = coords.map(([u, v]) => deckPoint(u / widthSteps, v / lengthSteps));
      if (corners.some(p => !p) || (part.kind === 'boost' && Math.max(...corners.map(p => p!.y)) - Math.min(...corners.map(p => p!.y)) > 2.5)) continue;
      for (const index of [0, 2, 1, 1, 2, 3]) {
        vertices.push(...corners[index]!.toArray());
        uv.push(coords[index][0] / widthSteps, coords[index][1] / lengthSteps);
      }
    }
  }
  if (!vertices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const group = new THREE.Group();
  group.name = 'placed-track-part';
  group.add(new THREE.Mesh(geometry, mats[part.kind]));

  const center = part.kind === 'ramp' ? deckPoint(0.5, part.landing ? 1 : 0.86)! : anchor;
  const trigger: TrackTriggerBox = {
    pos: center.toArray(), size: [part.width, 1.15, part.length], forward: forward.toArray(),
    footprint: { width: part.width, length: part.kind === 'ramp' ? Math.min(4, part.length * 0.28) : part.length },
  };
  let landing: THREE.Vector3 | undefined;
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
    group.add(new THREE.Mesh(walls, mats.side));
    trigger.approachOnly = true;
    trigger.hSpeed = 42;
    trigger.vSpeed = 15;
    if (part.landing) {
      const flight = calculateRampFlight(part, ground, center);
      if (flight) {
        landing = flight.end;
        trigger.landing = landing.toArray();
        trigger.flightArc = flight.arc;
        trigger.hSpeed = flight.speed;
        trigger.vSpeed = flight.lift;
        trigger.fixedLaunchSpeed = true;
        trigger.footprint = { width: part.width, length: Math.min(0.75, part.length * 0.15) };
      }
    } else if (part.distance > 0) {
      const target = at(0.5, 1).addScaledVector(forward, part.distance);
      const height = ground.height(target.x, target.z, y + part.rise + part.landingOffset, 16);
      if (height !== undefined) {
        landing = target.setY(height);
        trigger.landing = landing.toArray();
        trigger.flightArc = part.arc;
      }
    }
  }
  return { group, deck: geometry, trigger, landing };
}

export async function applyTrackPlacementLayout(
  layout: TrackPlacementLayout, meta: TrackMeta, visual: THREE.Group, collision: THREE.Group,
  loadModel: (asset: string) => Promise<THREE.Group>,
): Promise<void> {
  const ground = createPlacementGroundSampler(collision);
  const mats = createPlacementMaterials();
  const worldToVisual = visual.matrixWorld.clone().invert();
  const worldToCollision = collision.matrixWorld.clone().invert();
  const scenery: Promise<void>[] = [];
  for (const part of layout.parts) {
    if (part.kind === 'item' || part.kind === 'model') {
      const [x, hint, z] = part.anchor;
      const y = ground.height(x, z, hint, 2, part.kind === 'item');
      if (y === undefined) continue;
      if (part.kind === 'item') {
        meta.propBoxes.push([x, y + 1.45, z]);
        continue;
      }
      const asset = part.asset!;
      const yaw = THREE.MathUtils.degToRad(part.yaw);
      if (asset.startsWith('track-actors/')) {
        (meta.stunNpcs ??= []).push({
          kind: asset.split('/')[1], name: part.id, pos: [x, y, z], yaw,
          radius: 1.35, height: 2, placedScale: part.scale ?? 1,
        });
      } else {
        scenery.push(loadModel(asset).then(model => {
          model.position.set(x, y, z);
          model.rotation.y = yaw;
          model.scale.setScalar(part.scale ?? 1);
          model.updateMatrix();
          model.applyMatrix4(worldToVisual);
          visual.add(model);
        }));
      }
      continue;
    }
    const placed = buildTrackPlacement(part, ground, mats);
    if (!placed) continue;
    if (part.kind === 'ramp' && (part.landing || part.distance > 0) && !placed.landing) {
      placed.group.traverse(obj => { if (obj instanceof THREE.Mesh) obj.geometry.dispose(); });
      continue;
    }
    const surface = new THREE.Mesh(placed.deck.clone().applyMatrix4(worldToCollision), mats[part.kind]);
    surface.name = part.kind === 'ramp' ? 'road__placed_ramp' : 'boost__placed_pad';
    collision.add(surface);
    if (part.kind === 'ramp') meta.jumpPlatforms.push(placed.trigger);
    placed.group.traverse(obj => { if (obj instanceof THREE.Mesh) obj.geometry.applyMatrix4(worldToVisual); });
    visual.add(placed.group);
  }
  await Promise.all(scenery);
  collision.updateMatrixWorld(true);
  visual.updateMatrixWorld(true);
}
