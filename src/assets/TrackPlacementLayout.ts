import * as THREE from 'three';
import type { TrackMeta, TrackTriggerBox } from '../types';
import { createSolidRampTexture } from './TrackRamps';

export type PlacedTrackPart = {
  id: string;
  kind: 'ramp' | 'boost';
  anchor: [number, number, number];
  yaw: number;
  width: number;
  length: number;
  rise: number;
  distance: number;
  arc: number;
  landingOffset: number;
};

export interface TrackPlacementLayout {
  version: 1;
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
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
    !Array.isArray(layout.parts) || layout.parts.length > 200) throw new Error('Invalid map layout');
  const ids = new Set<string>();
  for (const part of layout.parts) {
    if (!part || typeof part.id !== 'string' || !part.id || ids.has(part.id) ||
      !['ramp', 'boost'].includes(part.kind) || !Array.isArray(part.anchor) ||
      part.anchor.length !== 3 || !part.anchor.every(Number.isFinite) ||
      !Number.isFinite(part.yaw) || part.yaw < 0 || part.yaw > 360) throw new Error('Invalid placement');
    for (const key of Object.keys(PLACEMENT_LIMITS) as Array<keyof typeof PLACEMENT_LIMITS>) {
      const [min, max] = PLACEMENT_LIMITS[key];
      if (!Number.isFinite(part[key]) || part[key] < min || part[key] > max) throw new Error(`Invalid ${key}`);
    }
    ids.add(part.id);
  }
  return layout;
}

export function stripLegacyTrackParts(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  meta.speedUps = [];
  meta.jumpPlatforms = [];
  meta.bouncePads = [];

  visual.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const node = obj.userData.name || obj.name;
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
    pick(source: THREE.Raycaster): THREE.Vector3 | undefined { return hits(source)[0]?.point; },
    height(x: number, z: number, reference: number, range = 6): number | undefined {
      ray.set(point.set(x, reference + range, z), down);
      ray.far = 2 * range;
      let best: number | undefined;
      for (const hit of hits(ray)) {
        const y = hit.point.y;
        if (best === undefined || Math.abs(y - reference) < Math.abs(best - reference)) best = y;
      }
      return best;
    },
  };
}

type PlacementGround = ReturnType<typeof createPlacementGroundSampler>;

export function createPlacementMaterials() {
  const ramp = new THREE.MeshStandardMaterial({ map: createSolidRampTexture(), side: THREE.DoubleSide, roughness: 0.58 });
  const boost = new THREE.MeshBasicMaterial({ map: createSolidRampTexture(), color: 0x7cf2ff, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });
  const side = new THREE.MeshStandardMaterial({ color: 0x324359, side: THREE.DoubleSide, roughness: 0.68 });
  return { ramp, boost, side };
}

export function buildTrackPlacement(part: PlacedTrackPart, ground: PlacementGround, mats: ReturnType<typeof createPlacementMaterials>) {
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

  const center = part.kind === 'ramp' ? deckPoint(0.5, 0.86)! : anchor;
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
    if (part.distance > 0) {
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

export function applyTrackPlacementLayout(layout: TrackPlacementLayout, meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const ground = createPlacementGroundSampler(collision);
  const mats = createPlacementMaterials();
  const worldToVisual = visual.matrixWorld.clone().invert();
  const worldToCollision = collision.matrixWorld.clone().invert();
  for (const part of layout.parts) {
    const placed = buildTrackPlacement(part, ground, mats);
    if (!placed) continue;
    if (part.kind === 'ramp' && part.distance > 0 && !placed.landing) {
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
  collision.updateMatrixWorld(true);
  visual.updateMatrixWorld(true);
}
