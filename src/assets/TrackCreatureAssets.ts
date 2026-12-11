import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RaceGraph } from '../game/RaceGraph';
import { baseTrackKey, type TrackMeta } from '../types';

const LEGACY_BAKED_MESHES: Record<string, Record<string, string>> = {
  port: { robb_world: 'robber' },
  farm: { cow_mov_world: 'cow', spine_world: 'rock' },
  mogu: { qiqi_mov_world: 'qiqi' },
  sky: { ghos_int_world: 'ghost', pterosaur_mov_world: 'pterosaur' },
  ice: { pelvis_world: 'bear', seal_world: 'seal' },
  manor: { monster_7_mov_world: 'dog' },
  maple: { monster_8_mov_world: 'plant' },
  factory: { robot_9_mov_world: 'robot' },
};

const TARGET_CREATURE_HEIGHT: Record<string, number> = {
  bear: 3.6,
  cow: 3.0,
  dog: 2.8,
  ghost: 3.1,
  horse: 3.4,
  mole: 2.5,
  octopus: 13.0,
  pirate: 3.0,
  plant: 4.4,
  qiqi: 2.8,
  remains_monster: 10.5,
  robber: 3.0,
  robot: 4.2,
  rock: 2.9,
  seal: 2.2,
  stone_man: 5.0,
};

const TARGET_CREATURE_SPAN: Record<string, number> = {
  pterosaur: 11.5,
  shark: 5.5,
};

const FLOATING_OR_WATER_KINDS = new Set(['pterosaur', 'octopus', 'shark']);
const GROUND_SAMPLES = 20;

export interface CreatureGrounding {
  rest: number;
  clips: ReadonlyMap<string, readonly number[]>;
}

function attachMace(rig: THREE.Object3D): void {
  const mace = rig.getObjectByName('pomtil');
  const grip = rig.getObjectByName('R_Finger0');
  if (!mace || !grip?.parent) return;
  const hand = grip.parent;
  rig.updateMatrixWorld(true);
  const handle = new THREE.Vector3();
  const head = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const vertices: THREE.Vector3[] = [];
  rig.traverse(object => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    const index = object.skeleton.bones.indexOf(mace as THREE.Bone);
    const { position, skinIndex, skinWeight } = object.geometry.attributes;
    for (let i = 0; index >= 0 && i < position.count; i++) {
      if (skinIndex.getX(i) === index && skinWeight.getX(i) > 0.99) {
        vertices.push(object.localToWorld(object.getVertexPosition(i, vertex).clone()));
      }
    }
  });
  if (!vertices.length) return;
  for (const point of vertices) head.add(point);
  head.multiplyScalar(1 / vertices.length);
  vertices.sort((a, b) => b.distanceToSquared(head) - a.distanceToSquared(head));
  const endpoint = vertices.slice(0, 5);
  for (const point of endpoint) handle.add(point);
  handle.multiplyScalar(1 / endpoint.length);
  const localHandle = mace.worldToLocal(handle);
  hand.attach(mace);
  mace.position.copy(grip.position).sub(localHandle.multiply(mace.scale).applyQuaternion(mace.quaternion));
}

/**
 * Computes exact world-space AABB including SkinnedMesh skeletal vertex deformations.
 */
function computeSkinnedBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.geometry) {
      obj.skeleton.update();
      const pos = obj.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        obj.getVertexPosition(i, v).applyMatrix4(obj.matrixWorld);
        box.expandByPoint(v);
      }
    } else if (obj instanceof THREE.Mesh && obj.geometry) {
      const pos = obj.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
        box.expandByPoint(v);
      }
    }
  });
  return box;
}

function pickRestClip(clips: THREE.AnimationClip[], kind: string): THREE.AnimationClip | undefined {
  if (clips.length === 0) return undefined;
  const preferred =
    kind === 'mole'
      ? ['idle', 'jump', 'walk']
      : ['idle', 'stoneman_idle', 'pirate_idle', 'walk', 'walk01', 'take 001'];
  for (const wanted of preferred) {
    const match = clips.find((c) => c.name.trim().toLowerCase() === wanted);
    if (match) return match;
  }
  return clips[0];
}

function creatureClips(clips: THREE.AnimationClip[], kind: string): THREE.AnimationClip[] {
  if (!['shark', 'pterosaur', 'mole', 'pirate', 'plant', 'robot'].includes(kind)) return clips;
  const pirateIdle = kind === 'pirate' ? clips.find(clip => /^idle$/i.test(clip.name)) : undefined;
  const pirateRoot = pirateIdle?.tracks.find(track => /^bip[ _]*root\.quaternion$/i.test(track.name));
  return clips.map(source => {
    const clip = source.clone();
    // The exported paths include travel through the scene. The patrol owns that motion in the browser.
    clip.tracks = clip.tracks.filter(track => {
      if (kind === 'shark') return /^(tail\d*|back_fin\d*|(?:left|right)_hand\d*(?:_\d+)?)\.quaternion$/i.test(track.name);
      if (kind === 'pterosaur') return !/^Bip01\.position$/i.test(track.name);
      if (kind === 'pirate') return !/^pirate\.(position|quaternion)$/i.test(track.name);
      return true;
    });
    if (kind === 'mole' && /jump/i.test(clip.name)) {
      const root = clip.tracks.find(track => /^BipRoot\.position$/i.test(track.name));
      if (root) {
        const [x, y, z] = root.values;
        for (let i = 0; i < root.values.length; i += 3) {
          root.values[i] = x + (root.values[i] - x) * 0.25;
          root.values[i + 1] = y + (root.values[i + 1] - y) * 0.24;
          root.values[i + 2] = z + (root.values[i + 2] - z) * 0.25;
        }
      }
    }
    if (pirateRoot && /^(attack|atk)$/i.test(clip.name)) {
      const torso = clip.tracks.find(track => /^bip[ _]*root\.quaternion$/i.test(track.name));
      if (torso) {
        const rest = new THREE.Quaternion().fromArray(pirateRoot.values);
        const pose = new THREE.Quaternion();
        for (let i = 0; i < torso.values.length; i += 4) {
          pose.fromArray(torso.values, i).slerp(rest, 0.4).toArray(torso.values, i);
        }
      }
    }
    if (/^knock$/i.test(clip.name) && (kind === 'plant' || kind === 'robot')) {
      // Keep the hit recoil, but remove the offline ragdoll fall from the patrol rig.
      const body = kind === 'plant' ? /^(spine\d*)\.(position|quaternion)$/i : /^root\.(position|quaternion)$/i;
      for (const track of clip.tracks) {
        if (!body.test(track.name)) continue;
        if (track instanceof THREE.QuaternionKeyframeTrack) {
          const rest = new THREE.Quaternion().fromArray(track.values);
          const pose = new THREE.Quaternion();
          for (let i = 0; i < track.values.length; i += 4) {
            pose.fromArray(track.values, i).slerp(rest, 0.76).toArray(track.values, i);
          }
        } else {
          const rest = track.values.slice(0, 3);
          for (let i = 3; i < track.values.length; i++) {
            track.values[i] = THREE.MathUtils.lerp(rest[i % 3], track.values[i], 0.24);
          }
        }
      }
    }
    return clip;
  });
}

// @origin NyxKy
function levelShark(model: THREE.Object3D): void {
  const nose = model.getObjectByName('nose');
  const tail = model.getObjectByName('tail');
  const dorsal = model.getObjectByName('back_fin01');
  const spine = model.getObjectByName('spine');
  if (!nose || !tail || !dorsal || !spine) return;
  model.updateMatrixWorld(true);
  const position = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3());
  const forward = position(nose).sub(position(tail)).normalize();
  const up = position(dorsal).sub(position(spine));
  up.addScaledVector(forward, -up.dot(forward)).normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  if (right.lengthSq() < 0.8) return;
  const basis = new THREE.Matrix4().makeBasis(right, up, forward);
  model.quaternion.premultiply(new THREE.Quaternion().setFromRotationMatrix(basis).invert());
}

export function prepareCreature(gltf: GLTF, kind: string, sampleContact = true) {
  const model = clone(gltf.scene);
  if (kind === 'robber') attachMace(model);
  const clips = creatureClips(gltf.animations, kind);
  if (kind === 'shark') levelShark(model);
  const restClip = pickRestClip(clips, kind);
  const mixer = new THREE.AnimationMixer(model);
  const probe = (clip: THREE.AnimationClip, elapsed: number) => {
    mixer.setTime(0);
    const action = mixer.clipAction(clip).reset().play();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    mixer.update(elapsed);
    const box = computeSkinnedBounds(model);
    mixer.stopAllAction();
    return box;
  };
  if ((kind === 'pirate' || kind === 'plant' || kind === 'robot') && restClip) {
    const upperBones = kind === 'robot' ? ['Bone12', 'Bone14'] : [kind === 'plant' ? 'spine2' : 'Neck'];
    const baseBone = model.getObjectByName(kind === 'robot' ? 'Root' : kind === 'plant' ? 'spine' : 'Pelvis');
    const landmarks = upperBones.map(name => model.getObjectByName(name));
    if (baseBone && landmarks.every(node => node !== undefined)) {
      mixer.clipAction(restClip).play();
      mixer.update(kind === 'robot' ? 0 : Math.min(restClip.duration / 2, 0.25));
      model.updateMatrixWorld(true);
      // The midpoint of the robot's two antenna bones marks the top of its body.
      const up = new THREE.Vector3();
      const point = new THREE.Vector3();
      for (const node of landmarks) up.add(node!.getWorldPosition(point));
      up.divideScalar(landmarks.length).sub(baseBone.getWorldPosition(point)).normalize();
      mixer.stopAllAction();
      if (up.lengthSq() > 0.5 && up.y < 0.84) {
        model.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 1, 0)));
      }
    }
  }
  const measure = (clip?: THREE.AnimationClip, time = 0) => clip ? probe(clip, time) : computeSkinnedBounds(model);
  const walk = clips.find(clip => /^(walk|run)$/i.test(clip.name));
  const sizeBox = measure(restClip, kind === 'mole' ? 0.08 : 0);
  if ((kind === 'robot' || kind === 'pirate') && walk) {
    const size = sizeBox.getSize(new THREE.Vector3());
    const walking = measure(walk, walk.duration * 0.5).getSize(new THREE.Vector3());
    sizeBox.max.y = sizeBox.min.y + Math.max(size.y, walking.y);
  }
  if (!sizeBox.isEmpty()) {
    const size = sizeBox.getSize(new THREE.Vector3());
    const span = TARGET_CREATURE_SPAN[kind];
    const factor = span ? span / Math.max(size.x, size.z) : (TARGET_CREATURE_HEIGHT[kind] ?? size.y) / size.y;
    if (Number.isFinite(factor) && factor > 0.02 && factor < 40) model.scale.multiplyScalar(factor);
  }
  const rest = measure(restClip);
  const center = rest.isEmpty() ? new THREE.Vector3() : rest.getCenter(new THREE.Vector3());
  const min = rest.isEmpty() ? 0 : rest.min.y;
  const contactClips = new Map<string, number[]>();
  const ground: CreatureGrounding = { rest: -min, clips: contactClips };
  if (sampleContact && !FLOATING_OR_WATER_KINDS.has(kind) && kind !== 'mole') {
    for (const clip of clips) {
      const values = Array.from({ length: GROUND_SAMPLES + 1 }, (_, step) => {
        const frame = measure(clip, clip.duration * step / GROUND_SAMPLES);
        return frame.isEmpty() ? -min : -frame.min.y;
      });
      contactClips.set(clip.name, values);
    }
  }
  mixer.uncacheRoot(model);
  model.position.set(-center.x, kind === 'pterosaur' ? -center.y :
    kind === 'octopus' ? 0 : kind === 'shark' ? -center.y : -min, -center.z);
  return { model, clips, ground, size: rest.getSize(new THREE.Vector3()) };
}

interface SamplerEntry {
  mesh: THREE.Mesh;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const preparedCreatureCache = new WeakMap<GLTF, Map<string, ReturnType<typeof prepareCreature>>>();

function getPreparedCreature(gltf: GLTF, kind: string, sampleContact = true): ReturnType<typeof prepareCreature> {
  let byKind = preparedCreatureCache.get(gltf);
  const key = `${kind}:${sampleContact ? 1 : 0}`;
  const cached = byKind?.get(key);
  if (cached) return cached;
  const built = prepareCreature(gltf, kind, sampleContact);
  if (!byKind) {
    byKind = new Map();
    preparedCreatureCache.set(gltf, byKind);
  }
  byKind.set(key, built);
  return built;
}

function createTerrainSampler(collision: THREE.Group, visual: THREE.Group): (p: THREE.Vector3, tolerance?: number) => number | undefined {
  collision.updateMatrixWorld(true);
  visual.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const toEntry = (mesh: THREE.Mesh): SamplerEntry | null => {
    mesh.geometry.computeBoundingBox();
    if (!mesh.geometry.boundingBox || mesh.geometry.boundingBox.isEmpty()) return null;
    box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    return {
      mesh,
      minX: box.min.x,
      maxX: box.max.x,
      minY: box.min.y,
      maxY: box.max.y,
      minZ: box.min.z,
      maxZ: box.max.z,
    };
  };

  const drivable: SamplerEntry[] = [];
  collision.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const nl = obj.name.toLowerCase();
    if (nl === 'road__object01' || nl === 'road__speed' || nl === 'road__col') return;
    if (nl.startsWith('road__') || nl.startsWith('offroad__')) {
      const entry = toEntry(obj);
      if (entry) drivable.push(entry);
    }
  });

  const staticGround: SamplerEntry[] = [];
  visual.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const nl = (obj.userData.name || obj.name || '').toLowerCase();
    if (
      nl.includes('slop_sta') ||
      nl.includes('object01') ||
      nl.includes('cloud') ||
      nl.includes('water') ||
      nl.includes('tree') ||
      nl.includes('light') ||
      nl.includes('sky') ||
      nl.startsWith('solid-ramp')
    ) {
      return;
    }
    const entry = toEntry(obj);
    if (entry) staticGround.push(entry);
  });

  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const normal = new THREE.Vector3();
  const candidates: THREE.Mesh[] = [];
  const hits: THREE.Intersection[] = [];

  const sampleList = (entries: SamplerEntry[], p: THREE.Vector3, tolerance: number): number | undefined => {
    if (entries.length === 0) return undefined;
    const maxRayY = p.y + tolerance;
    const minRayY = p.y - tolerance - 4;
    candidates.length = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (
        p.x < e.minX || p.x > e.maxX ||
        p.z < e.minZ || p.z > e.maxZ ||
        maxRayY < e.minY || minRayY > e.maxY
      ) {
        continue;
      }
      candidates.push(e.mesh);
    }
    if (candidates.length === 0) return undefined;
    ray.set(origin.set(p.x, maxRayY, p.z), down);
    ray.near = 0;
    ray.far = tolerance * 2 + 4;
    hits.length = 0;
    ray.intersectObjects(candidates, false, hits);
    let best: number | undefined;
    let bestScore = Infinity;
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!hit.face) continue;
      normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (Math.abs(normal.y) < 0.56) continue;
      const d = Math.abs(hit.point.y - p.y);
      if (d < bestScore) {
        bestScore = d;
        best = hit.point.y;
      }
    }
    return best;
  };

  return (p: THREE.Vector3, tolerance = 28) => {
    const colHit = sampleList(drivable, p, tolerance);
    if (colHit !== undefined) return colHit;
    return sampleList(staticGround, p, tolerance);
  };
}

export async function installTrackCreatures(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  load: (url: string) => Promise<GLTF>,
): Promise<void> {
  const npcs = meta.stunNpcs ?? [];
  const bakedMap = LEGACY_BAKED_MESHES[baseTrackKey(meta.id)];
  if (npcs.length === 0) return;

  const uniqueKinds = new Set(npcs.map(n => n.kind).filter(k => k !== 'barrier'));
  const gltfByKind = new Map<string, GLTF>();
  await Promise.all(
    [...uniqueKinds].map(async kind => {
      try {
        const gltf = await load(`assets/models/track-actors/${kind}.glb?v=2`);
        gltfByKind.set(kind, gltf);
      } catch {
        // Ignore unavailable creature model so race loading never aborts
      }
    }),
  );

  if (bakedMap) {
    visual.traverse(obj => {
      const cleanName = (obj.userData.name || obj.name || '').replace(/_+\d+$/, '').toLowerCase();
      const replacement = bakedMap[cleanName];
      if (obj instanceof THREE.Mesh && replacement && gltfByKind.has(replacement)) obj.visible = false;
    });
  }
  const terrainY = createTerrainSampler(collision, visual);
  const prepared = new Map([...gltfByKind].map(([kind, gltf]) => [kind, getPreparedCreature(gltf, kind)]));
  const graph = new RaceGraph(meta);
  const mirrorX = visual.scale.x < 0 ? -1 : 1;

  for (let i = 0; i < npcs.length; i++) {
    const npc = npcs[i];
    const rig = prepared.get(npc.kind);
    if (!rig) continue;
    const model = clone(rig.model);
    const { clips, size } = rig;
    const scale = npc.placedScale ?? 1;
    npc.height = Math.max(2, size.y) * scale;
    npc.radius = Math.max(npc.radius || 1.35, Math.min(2.8, Math.max(size.x, size.z) * 0.36)) * scale;

    // Snap ground creatures cleanly onto drivable or visual terrain (fixes buried plants/robots/animals)
    const worldPos = new THREE.Vector3(...npc.pos);
    if (npc.placedScale === undefined && npc.kind === 'pterosaur' && baseTrackKey(meta.id) === 'sky') {
      const proj = graph.projectPosition(worldPos.x, worldPos.z, worldPos.y);
      const pt = graph.getMainLoopPointAtS(proj.s).pos;
      pt.y = worldPos.y;
      const y = terrainY(pt, 45) ?? worldPos.y;
      worldPos.set(pt.x, y + 8.0, pt.z);
    } else if (npc.placedScale === undefined && !FLOATING_OR_WATER_KINDS.has(npc.kind)) {
      const sampled = terrainY(worldPos, 32.0);
      if (sampled !== undefined) {
        worldPos.y = sampled;
      }
    }
    npc.pos = [worldPos.x, worldPos.y, worldPos.z];

    const holder = new THREE.Group();
    holder.name = `track-creature-${i}`;
    holder.add(model);
    holder.scale.setScalar(scale);
    holder.position.copy(visual.worldToLocal(worldPos.clone()));

    let baseYaw = npc.yaw ?? 0;
    if (mirrorX < 0) baseYaw = -baseYaw;
    if (npc.placedScale === undefined && !clips.length && (npc.kind === 'qiqi' || npc.kind === 'rock')) baseYaw = Math.PI;
    holder.rotation.set(npc.pitch ?? 0, baseYaw, (npc.roll ?? 0) * mirrorX, 'YXZ');
    holder.userData.animRoot = model;
    holder.userData.clips = clips;
    holder.userData.baseYaw = baseYaw;
    holder.userData.grounding = rig.ground;
    holder.userData.terrainY = terrainY;
    visual.add(holder);
  }
}
/*! nk-origin:NyxKy */
