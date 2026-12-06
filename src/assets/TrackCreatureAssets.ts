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
  ice: { Pelvis_world: 'bear', seal_world: 'seal' },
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

function createTerrainSampler(collision: THREE.Group, visual: THREE.Group): (p: THREE.Vector3, tolerance?: number) => number | undefined {
  const drivable: THREE.Mesh[] = [];
  collision.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const nl = obj.name.toLowerCase();
    if (nl === 'road__object01' || nl === 'road__speed' || nl === 'road__col') return;
    if (nl.startsWith('road__') || nl.startsWith('offroad__')) drivable.push(obj);
  });

  const staticGround: THREE.Mesh[] = [];
  visual.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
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
    staticGround.push(obj);
  });

  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const normal = new THREE.Vector3();

  const sampleList = (meshes: THREE.Mesh[], p: THREE.Vector3, tolerance: number): number | undefined => {
    if (meshes.length === 0) return undefined;
    ray.set(origin.set(p.x, p.y + tolerance, p.z), down);
    ray.near = 0;
    ray.far = tolerance * 2 + 4;
    let best: number | undefined;
    let bestScore = Infinity;
    for (const hit of ray.intersectObjects(meshes, false)) {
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
  reversed: boolean,
  load: (url: string) => Promise<GLTF>,
): Promise<void> {
  const npcs = meta.stunNpcs ?? [];
  const bakedMap = LEGACY_BAKED_MESHES[baseTrackKey(meta.id)];
  if (bakedMap) {
    visual.traverse(obj => {
      const cleanName = (obj.userData.name || obj.name || '').replace(/_+\d+$/, '');
      if (obj instanceof THREE.Mesh && bakedMap[cleanName]) {
        obj.visible = false;
      }
    });
  }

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

  const terrainY = createTerrainSampler(collision, visual);
  const graph = new RaceGraph(meta);
  const mirrorX = visual.scale.x < 0 ? -1 : 1;

  for (let i = 0; i < npcs.length; i++) {
    const npc = npcs[i];
    const gltf = gltfByKind.get(npc.kind);
    if (!gltf) continue;

    const model = clone(gltf.scene);
    if (npc.kind === 'pirate') {
      // Fix lying-down root rotation in pirate.glb so pirates walk upright on deck
      const baseNode = model.getObjectByName('base');
      if (baseNode) baseNode.quaternion.identity();
    }
    if (npc.kind === 'robber' && model.getObjectByName('pomtil')) {
      attachMace(model);
    }

    const clips = Array.isArray(gltf.animations) ? gltf.animations : [];
    const restClip = pickRestClip(clips, npc.kind);
    let probeMixer: THREE.AnimationMixer | null = null;
    if (restClip) {
      probeMixer = new THREE.AnimationMixer(model);
      const act = probeMixer.clipAction(restClip);
      act.play();
      // For mole, evaluate standing mid-crouch frame briefly for size, then reset to t=0 rest peek
      probeMixer.update(npc.kind === 'mole' ? 0.08 : 0);
    }

    // Normalize every species uniformly from true skinned skeletal bounds
    let box = computeSkinnedBounds(model);
    if (!box.isEmpty()) {
      const rawSize = box.getSize(new THREE.Vector3());
      const wantedH = TARGET_CREATURE_HEIGHT[npc.kind];
      const wantedSpan = TARGET_CREATURE_SPAN[npc.kind];
      let scaleFactor = 1.0;
      if (wantedSpan && Math.max(rawSize.x, rawSize.z) > 0.01) {
        scaleFactor = wantedSpan / Math.max(rawSize.x, rawSize.z);
      } else if (wantedH && rawSize.y > 0.01) {
        scaleFactor = wantedH / rawSize.y;
      }
      if (Number.isFinite(scaleFactor) && scaleFactor > 0.02 && scaleFactor < 40) {
        model.scale.multiplyScalar(scaleFactor);
      }
    }

    // Recompute exact skinned bounds at t=0 resting pose so feet sit flush at y = 0
    if (probeMixer && restClip) {
      probeMixer.stopAllAction();
      const act = probeMixer.clipAction(restClip);
      act.reset();
      act.play();
      probeMixer.update(0);
      probeMixer.stopAllAction();
    }
    box = computeSkinnedBounds(model);

    let groundLiftOffset = 0;
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      const minY = box.min.y;
      if (npc.kind === 'pterosaur') {
        model.position.set(-center.x, -center.y, -center.z);
        groundLiftOffset = -center.y;
      } else if (npc.kind !== 'octopus') {
        const yOffset = npc.kind === 'mole' ? -minY - 0.12 : -minY;
        model.position.set(-center.x, yOffset, -center.z);
        groundLiftOffset = yOffset;
      }
      npc.height = Math.max(2.0, box.max.y - box.min.y);
      const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      npc.radius = Math.max(npc.radius || 1.35, Math.min(2.8, span * 0.36));
    }

    // Snap ground creatures cleanly onto drivable or visual terrain (fixes buried plants/robots/animals)
    const worldPos = new THREE.Vector3(...npc.pos);
    if (npc.kind === 'pterosaur' && baseTrackKey(meta.id) === 'sky') {
      const proj = graph.projectPosition(worldPos.x, worldPos.z, worldPos.y);
      const pt = graph.getMainLoopPointAtS(proj.s).pos;
      pt.y = worldPos.y;
      const y = terrainY(pt, 45) ?? worldPos.y;
      worldPos.set(pt.x, y + 8.0, pt.z);
    } else if (!FLOATING_OR_WATER_KINDS.has(npc.kind)) {
      const sampled = terrainY(worldPos, 32.0);
      if (sampled !== undefined) {
        worldPos.y = sampled;
      }
    }
    npc.pos = [worldPos.x, worldPos.y, worldPos.z];

    const holder = new THREE.Group();
    holder.name = `track-creature-${i}`;
    holder.add(model);
    holder.position.copy(visual.worldToLocal(worldPos.clone()));

    let baseYaw = npc.yaw ?? 0;
    if (mirrorX < 0) baseYaw = -baseYaw;
    if (!clips.length && (npc.kind === 'qiqi' || npc.kind === 'rock')) baseYaw = Math.PI;
    if (reversed && FLOATING_OR_WATER_KINDS.has(npc.kind)) {
      // Keep water/air patrols coherent even when reversed
    }
    holder.rotation.y = baseYaw;
    holder.userData.animRoot = model;
    holder.userData.clips = clips;
    holder.userData.baseYaw = baseYaw;
    holder.userData.groundLiftOffset = groundLiftOffset;
    visual.add(holder);
  }
}
