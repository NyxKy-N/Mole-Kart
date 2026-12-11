/* @internal nk-ref:NyxKy */
import * as THREE from 'three';
import { animateSolidRampTexture } from '../assets/TrackRamps';
import { baseTrackKey, type TrackMeta, type TrackStunNpc } from '../types';
import type { KartEntity } from './KartPhysics';
import type { GroundHit, TrackCollision } from './TrackCollision';
import type { RaceGraph } from './RaceGraph';
import type { CreatureGrounding } from '../assets/TrackCreatureAssets';

interface AnimatedJoint {
  bone: THREE.Bone;
  rest: THREE.Quaternion;
  axis: THREE.Vector3;
  phase: number;
  amplitude: number;
  idle: boolean;
}

type CreatureArchetype = 'chaser' | 'herder' | 'ambusher' | 'aerial' | 'water';
type CreatureState = 'idle' | 'walk' | 'run' | 'attack' | 'knock';

interface Movement {
  archetype: CreatureArchetype;
  span: number;
  speed: number;
  chaseSpeed: number;
  aggroRange: number;
  leashRange: number;
  attackRange: number;
  stride: number;
  lift: number;
  hover: number;
}

const DEFAULT_MOVEMENT: Movement = {
  archetype: 'herder',
  span: 4.0,
  speed: 3.1,
  chaseSpeed: 6.0,
  aggroRange: 18,
  leashRange: 24,
  attackRange: 5.5,
  stride: 2.4,
  lift: 0.1,
  hover: 0,
};

const MOVEMENT: Record<string, Movement> = {
  dog:             { archetype: 'chaser',   span: 4.2,  speed: 3.4, chaseSpeed: 16.0, aggroRange: 28, leashRange: 34, attackRange: 4.5,  stride: 2.2,  lift: 0.12, hover: 0 },
  robber:          { archetype: 'chaser',   span: 4.0,  speed: 3.2, chaseSpeed: 14.0, aggroRange: 25, leashRange: 30, attackRange: 4.6,  stride: 2.2,  lift: 0.1,  hover: 0 },
  ghost:           { archetype: 'chaser',   span: 4.6,  speed: 3.3, chaseSpeed: 14.2, aggroRange: 26, leashRange: 32, attackRange: 4.6,  stride: 1.7,  lift: 0.25, hover: 0.4 },
  pirate:          { archetype: 'chaser',   span: 4.0,  speed: 3.2, chaseSpeed: 14.2, aggroRange: 25, leashRange: 31, attackRange: 4.6,  stride: 2.2,  lift: 0.1,  hover: 0 },
  robot:           { archetype: 'chaser',   span: 4.5,  speed: 3.0, chaseSpeed: 14.5, aggroRange: 26, leashRange: 32, attackRange: 5.0,  stride: 1.7,  lift: 0.18, hover: 0.2 },
  cow:             { archetype: 'herder',   span: 4.4,  speed: 2.1, chaseSpeed: 5.6,  aggroRange: 19, leashRange: 22, attackRange: 4.5,  stride: 2.2,  lift: 0.08, hover: 0 },
  horse:           { archetype: 'herder',   span: 5.2,  speed: 2.9, chaseSpeed: 7.5,  aggroRange: 21, leashRange: 25, attackRange: 5.0,  stride: 2.3,  lift: 0.1,  hover: 0 },
  bear:            { archetype: 'herder',   span: 4.6,  speed: 2.4, chaseSpeed: 6.8,  aggroRange: 19, leashRange: 23, attackRange: 4.8,  stride: 1.8,  lift: 0.12, hover: 0 },
  seal:            { archetype: 'herder',   span: 4.3,  speed: 2.5, chaseSpeed: 5.8,  aggroRange: 18, leashRange: 22, attackRange: 4.4,  stride: 2.2,  lift: 0.16, hover: 0 },
  rock:            { archetype: 'herder',   span: 4.0,  speed: 2.9, chaseSpeed: 7.2,  aggroRange: 20, leashRange: 24, attackRange: 4.8,  stride: 2.4,  lift: 0.1,  hover: 0 },
  qiqi:            { archetype: 'herder',   span: 4.1,  speed: 2.7, chaseSpeed: 6.6,  aggroRange: 19, leashRange: 23, attackRange: 4.6,  stride: 2.6,  lift: 0.34, hover: 0 },
  plant:           { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 20, leashRange: 20, attackRange: 8.0,  stride: 1.0,  lift: 0.0,  hover: 0 },
  mole:            { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 20, leashRange: 20, attackRange: 9.0,  stride: 1.0,  lift: 0.0,  hover: 0 },
  stone_man:       { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 22, leashRange: 22, attackRange: 10.5, stride: 1.0,  lift: 0.0,  hover: 0 },
  remains_monster: { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 24, leashRange: 24, attackRange: 11.5, stride: 1.0,  lift: 0.0,  hover: 0 },
  octopus:         { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 34, leashRange: 34, attackRange: 22.0, stride: 1.0,  lift: 0.0,  hover: 0 },
  pterosaur:       { archetype: 'aerial',   span: 16.0, speed: 8.5, chaseSpeed: 11.5, aggroRange: 30, leashRange: 38, attackRange: 11.0, stride: 1.2,  lift: 1.3,  hover: 2.4 },
  shark:           { archetype: 'water',    span: 7.5,  speed: 4.8, chaseSpeed: 4.8,  aggroRange: 24, leashRange: 24, attackRange: 9.0,  stride: 1.0,  lift: 0.45, hover: 0 },
};

interface BoundCreature {
  npcIndex: number;
  mouth?: THREE.Object3D;
  node: THREE.Object3D;
  npc: TrackStunNpc;
  rest: THREE.Vector3;
  baseYaw: number;
  heading: number;
  phase: number;
  gait: number;
  effort: number;
  velocity: THREE.Vector3;
  patrol: THREE.Vector3;
  movement: Movement;
  joints: AnimatedJoint[];
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<CreatureState, THREE.AnimationAction>>;
  clipActions: THREE.AnimationAction[];
  action?: THREE.AnimationAction;
  animRoot: THREE.Object3D;
  grounding?: CreatureGrounding;
  scenicContact: THREE.Vector3;
  terrainY?: (point: THREE.Vector3, tolerance?: number) => number | undefined;
  currentState: CreatureState | null;
  attackElapsed: number;
  hitCooldown: number;
  ambushCooldown: number;
  attackCommitTimer: number;
  lockOnTimer: number;
  lockRing?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  chasing: boolean;
  moleJumpDuration: number;
  groundCheckTimer: number;
  skippedAnimDt: number;
  horseLeap?: { from: THREE.Vector3; to: THREE.Vector3; elapsed: number; height: number };
  tentacleBones?: THREE.Object3D[];
  tentaclePoints?: THREE.Vector3[];
  tentacleRise?: number;
}

type SceneryMotion =
  | 'windmill'
  | 'flag'
  | 'tent'
  | 'boat'
  | 'cloud'
  | 'tree'
  | 'flame'
  | 'bounce'
  | 'float_plat'
  | 'hammer'
  | 'crowd'
  | 'bird'
  | 'lamp_sway'
  | 'beacon'
  | 'mascot'
  | 'fish'
  | 'bubbles'
  | 'halo'
  | 'wheel'
  | 'tentacle';

interface AnimatedScenery {
  obj: THREE.Object3D;
  motion: SceneryMotion;
  phase: number;
  restPos: THREE.Vector3;
  restRot: THREE.Euler;
  restQuat: THREE.Quaternion;
  restScale: THREE.Vector3;
  spinAxis?: 'x' | 'y' | 'z';
  spinVec?: THREE.Vector3;
  canScale?: boolean;
  isSubtle?: boolean;
  pivot?: {
    originalGeometry: THREE.BufferGeometry;
    originalPosition: THREE.Vector3;
    temporaryGeometry: THREE.BufferGeometry;
  };
  emissiveMats?: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; baseOpacity: number }>;
}

export interface NpcHitSpec {
  hitRadius: number;
  hitHeight: number;
  active: boolean;
  forwardX?: number;
  forwardZ?: number;
  tentaclePoints?: readonly THREE.Vector3[];
  sfxId: number;
  stunSec: number;
}

const HORSE_LEAP_SECONDS = 0.94;
const HORSE_AIR_REACH = 13;

function findClipAction(
  mixer: THREE.AnimationMixer,
  clips: THREE.AnimationClip[],
  names: string[],
  once = false,
): THREE.AnimationAction | undefined {
  for (const wanted of names) {
    const found = clips.find(c => c.name.trim().toLowerCase() === wanted);
    if (found) {
      const act = mixer.clipAction(found);
      if (once) {
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = true;
      }
      return act;
    }
  }
  return undefined;
}

function fallbackMovementFor(kind: string, name: string, x: number, z: number):
  { amplitude: number; phase: number; axis: THREE.Vector3 } | undefined {
  const pitch = new THREE.Vector3(1, 0, 0);
  const yaw = new THREE.Vector3(0, 1, 0);
  const roll = new THREE.Vector3(0, 0, 1);
  const side = x < -0.02 || /^l[\s_]|left/.test(name) ? Math.PI : 0;
  if (kind === 'pterosaur' && /^bone0[12]/.test(name)) {
    return { amplitude: name.includes('01') ? 0.39 : 0.18, phase: side, axis: roll };
  }
  if (kind === 'seal') {
    if (/^bone0[123]$/.test(name)) return { amplitude: 0.16, phase: 0.65, axis: pitch };
    if (/^bone(07|08|09|10)a?$/.test(name)) return { amplitude: 0.34, phase: side, axis: roll };
    if (/^bone06a?$/.test(name)) return { amplitude: 0.22, phase: Math.PI, axis: pitch };
  }
  if (kind === 'qiqi') {
    if (name === 'head') return { amplitude: 0.16, phase: 0.4, axis: roll };
    if (name === 'left_hand' || name === 'right_hand') return { amplitude: 0.42, phase: side, axis: roll };
    if (name === 'left_foot' || name === 'right_foot') return { amplitude: 0.36, phase: side, axis: pitch };
  }
  if (kind === 'plant' && /^bone\d+$/.test(name)) {
    return { amplitude: 0.14, phase: Math.atan2(x, z), axis: roll };
  }
  if (/head|neck|spine[12]?$/.test(name)) {
    return { amplitude: /head|neck/.test(name) ? 0.15 : 0.08, phase: 0.7, axis: yaw };
  }
  if (/upperarm|forearm|thigh|(?:front|back).*leg_01|(?:^|[_\s])(?:foot|hand|leg)/i.test(name)) {
    const back = /thigh|back|foot|leg/.test(name);
    const strong = /upperarm|thigh|leg_01|foot/.test(name);
    return { amplitude: strong ? 0.32 : 0.22, phase: side + (back ? Math.PI : 0), axis: pitch };
  }
  return undefined;
}

interface TollgateArm {
  armNode: THREE.Object3D;
  triggerWorldPos: THREE.Vector3;
  restLocalPos: THREE.Vector3;
  restLocalQuat: THREE.Quaternion;
  liftAxisInParent: THREE.Vector3;
  currentAngle: number;
  signal?: { red: THREE.Object3D; green: THREE.Object3D };
}

interface FactoryClaw {
  pivot: THREE.Group;
  lowerPivot: THREE.Group;
  origMesh: THREE.Mesh;
  origGeom: THREE.BufferGeometry;
  railGeom: THREE.BufferGeometry;
  clawGeom: THREE.BufferGeometry;
  lowerGeom: THREE.BufferGeometry;
  anchorWorld: THREE.Vector3;
  axisWorld: THREE.Vector3;
  swingAxis: THREE.Vector3;
  upperLength: number;
  lowerLength: number;
  swingTick: number;
  upperAngle: number;
  lowerAngle: number;
  upperVelocity: number;
  lowerVelocity: number;
  travelMin: number;
  travelMax: number;
  pincerLocal: THREE.Vector3;
  upperJawLocal: THREE.Vector3;
  neutralPincerY: number;
  previousPincer: THREE.Vector3;
  previousUpperJaw: THREE.Vector3;
  previousPincerTime: number;
  kartCooldowns: Map<number, number>;
}

type ClawVertex = { pos: THREE.Vector3; normal?: THREE.Vector3; uv?: THREE.Vector2 };
type ClawFaces = { pos: number[]; normal: number[]; uv: number[] };

function appendClawFace(target: ClawFaces, vertices: ClawVertex[], hingeY?: number, keepAbove = true): void {
  const polygon: ClawVertex[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const from = vertices[i], to = vertices[(i + 1) % vertices.length];
    if (hingeY === undefined) {
      polygon.push(from);
      continue;
    }
    const fromInside = keepAbove ? from.pos.y >= hingeY : from.pos.y <= hingeY;
    const toInside = keepAbove ? to.pos.y >= hingeY : to.pos.y <= hingeY;
    if (fromInside) polygon.push(from);
    if (fromInside !== toInside) {
      const t = (hingeY - from.pos.y) / (to.pos.y - from.pos.y);
      if (t <= 0 || t >= 1) continue;
      polygon.push({
        pos: from.pos.clone().lerp(to.pos, t),
        normal: from.normal && to.normal ? from.normal.clone().lerp(to.normal, t).normalize() : undefined,
        uv: from.uv && to.uv ? from.uv.clone().lerp(to.uv, t) : undefined,
      });
    }
  }
  for (let i = 1; i + 1 < polygon.length; i++) {
    for (const { pos, normal, uv } of [polygon[0], polygon[i], polygon[i + 1]]) {
      target.pos.push(pos.x, pos.y, pos.z);
      if (normal) target.normal.push(normal.x, normal.y, normal.z);
      if (uv) target.uv.push(uv.x, uv.y);
    }
  }
}

const CLAW_RAIL_FREQUENCY = 0.76 * 1.19;
const CLAW_SWING_HZ = 120;
const CLAW_GRAVITY = 42;
const LOWER_LINK_MASS_SHARE = 0.43;
const CLAW_HIT_RADIUS = 4.65;
const CLAW_HIT_HEIGHT = 5.15;
const CLAW_UPPER_RADIUS = 3.45;
const CLAW_UPPER_HEIGHT = 4.2;

function clawBlocksRecovery(claw: FactoryClaw, pos: THREE.Vector3): boolean {
  const dx = pos.x - claw.anchorWorld.x, dz = pos.z - claw.anchorWorld.z;
  const along = dx * claw.axisWorld.x + dz * claw.axisWorld.z;
  const across = dx * claw.axisWorld.z - dz * claw.axisWorld.x;
  const outsideRail = along - THREE.MathUtils.clamp(along, claw.travelMin, claw.travelMax);
  return Math.abs(pos.y + 0.75 - claw.neutralPincerY) < CLAW_HIT_HEIGHT + 1 &&
    Math.hypot(across, outsideRail) < CLAW_HIT_RADIUS + 3.5;
}

function segmentSweepSphere(
  prevCenter: THREE.Vector3,
  curCenter: THREE.Vector3,
  prevKart: THREE.Vector3,
  curKart: THREE.Vector3,
  radius: number,
  height: number,
  hasPrevCenter: boolean,
): boolean {
  const pCenter = hasPrevCenter ? prevCenter : curCenter;
  const yScale = radius / height;
  // Test relative motion of kart vs moving claw center across sub-step
  const dx = (curKart.x - prevKart.x) - (curCenter.x - pCenter.x);
  const dy = ((curKart.y - prevKart.y) - (curCenter.y - pCenter.y)) * yScale;
  const dz = (curKart.z - prevKart.z) - (curCenter.z - pCenter.z);
  const rx = prevKart.x - pCenter.x;
  const ry = (prevKart.y + 0.75 - pCenter.y) * yScale;
  const rz = prevKart.z - pCenter.z;
  const lenSq = dx * dx + dy * dy + dz * dz;
  const t = lenSq > 1e-6 ? THREE.MathUtils.clamp(-(rx * dx + ry * dy + rz * dz) / lenSq, 0, 1) : 0;
  return (rx + dx * t) ** 2 + (ry + dy * t) ** 2 + (rz + dz * t) ** 2 < radius ** 2;
}

function clawSweepHits(
  claw: FactoryClaw,
  pincer: THREE.Vector3,
  upperJaw: THREE.Vector3,
  kart: KartEntity,
  clock: number,
): boolean {
  const hasPrev = Math.abs(clock - claw.previousPincerTime) < 0.18;
  return segmentSweepSphere(claw.previousPincer, pincer, kart.prevPos, kart.pos, CLAW_HIT_RADIUS, CLAW_HIT_HEIGHT, hasPrev) ||
    segmentSweepSphere(claw.previousUpperJaw, upperJaw, kart.prevPos, kart.pos, CLAW_UPPER_RADIUS, CLAW_UPPER_HEIGHT, hasPrev);
}

function resolveClawSolidPush(pincer: THREE.Vector3, upperJaw: THREE.Vector3, kart: KartEntity): void {
  const pushFromCenter = (center: THREE.Vector3, radius: number, height: number) => {
    if (Math.abs(kart.pos.y + 0.75 - center.y) >= height) return;
    const dx = kart.pos.x - center.x;
    const dz = kart.pos.z - center.z;
    const distSq = dx * dx + dz * dz;
    if (distSq >= radius * radius) return;
    const dist = Math.sqrt(distSq);
    const nx = dist > 0.01 ? dx / dist : Math.cos(kart.yaw);
    const nz = dist > 0.01 ? dz / dist : -Math.sin(kart.yaw);
    const overlap = radius - dist + 0.15;
    kart.pos.x += nx * overlap;
    kart.pos.z += nz * overlap;
    const vn = kart.vel.x * nx + kart.vel.z * nz;
    if (vn < 0) {
      kart.vel.x -= 1.35 * vn * nx;
      kart.vel.z -= 1.35 * vn * nz;
    }
    kart.forwardSpeed *= 0.65;
  };
  pushFromCenter(pincer, CLAW_HIT_RADIUS, CLAW_HIT_HEIGHT);
  pushFromCenter(upperJaw, CLAW_UPPER_RADIUS, CLAW_UPPER_HEIGHT);
}

function updateClawSwing(claw: FactoryClaw, clock: number): void {
  const targetTick = Math.floor(clock * CLAW_SWING_HZ);
  if (targetTick < claw.swingTick || targetTick - claw.swingTick > CLAW_SWING_HZ * 0.5) {
    claw.swingTick = Math.max(0, targetTick - CLAW_SWING_HZ * 6);
    claw.upperAngle = claw.lowerAngle = claw.upperVelocity = claw.lowerVelocity = 0;
  }
  const dt = 1 / CLAW_SWING_HZ;
  const railAmplitude = (claw.travelMax - claw.travelMin) / 2;
  for (; claw.swingTick < targetTick; claw.swingTick++) {
    const time = claw.swingTick * dt;
    const railAccel = railAmplitude * CLAW_RAIL_FREQUENCY ** 2 * Math.cos(time * CLAW_RAIL_FREQUENCY);
    const relativeAngle = claw.lowerAngle - claw.upperAngle;
    const jointDamping = 1.35 * (claw.lowerVelocity - claw.upperVelocity);
    const pendulumAccel = (angle: number, length: number) =>
      -(CLAW_GRAVITY * Math.sin(angle) + railAccel * Math.cos(angle)) / length;
    // Each link reacts to gravity, rail acceleration and the other link's inertia.
    const upperForce = pendulumAccel(claw.upperAngle, claw.upperLength) - 1.6 * claw.upperVelocity +
      LOWER_LINK_MASS_SHARE * jointDamping;
    const lowerForce = pendulumAccel(claw.lowerAngle, claw.lowerLength) - jointDamping - 0.6 * claw.lowerVelocity;
    const alignment = Math.cos(relativeAngle);
    const upperCoupling = alignment * LOWER_LINK_MASS_SHARE * claw.lowerLength / claw.upperLength;
    const lowerCoupling = alignment * claw.upperLength / claw.lowerLength;
    const lowerAccel = (lowerForce - lowerCoupling * upperForce) / (1 - upperCoupling * lowerCoupling);
    claw.upperVelocity += (upperForce - upperCoupling * lowerAccel) * dt;
    claw.lowerVelocity += lowerAccel * dt;
    claw.upperAngle += claw.upperVelocity * dt;
    claw.lowerAngle += claw.lowerVelocity * dt;
    // Mechanical stops keep the top hanger and second hinge within their clearances.
    if (Math.abs(claw.upperAngle) > 0.29) {
      claw.upperAngle = THREE.MathUtils.clamp(claw.upperAngle, -0.29, 0.29);
      claw.upperVelocity = 0;
    }
    const relative = claw.lowerAngle - claw.upperAngle;
    if (Math.abs(relative) > 0.37) {
      claw.lowerAngle = claw.upperAngle + THREE.MathUtils.clamp(relative, -0.37, 0.37);
      claw.lowerVelocity = claw.upperVelocity;
    }
  }
  claw.pivot.quaternion.setFromAxisAngle(claw.swingAxis, claw.upperAngle);
  claw.lowerPivot.quaternion.setFromAxisAngle(claw.swingAxis, claw.lowerAngle - claw.upperAngle);
}

const TOLLGATE_LIFT_RAD = (72 * Math.PI) / 180;
const TOLLGATE_TRIGGER_DIST_SQ = 12 * 12;

export function tentacleHitsKart(points: readonly THREE.Vector3[], pos: THREE.Vector3, radius: number): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
    const dx = pos.x - a.x, dy = pos.y + 0.65 - a.y, dz = pos.z - a.z;
    const lengthSq = x * x + y * y + z * z;
    const t = lengthSq ? THREE.MathUtils.clamp((dx * x + dy * y + dz * z) / lengthSq, 0, 1) : 0;
    if ((dx - t * x) ** 2 + (dy - t * y) ** 2 + (dz - t * z) ** 2 <= radius * radius) return true;
  }
  return false;
}

export class TrackActors {
  private creatures: BoundCreature[] = [];
  readonly dragonMouths: THREE.Object3D[] = [];
  private tollgates: TollgateArm[] = [];
  private claws: FactoryClaw[] = [];
  private scenery: AnimatedScenery[] = [];
  private readonly lockRingGeo = new THREE.RingGeometry(0.65, 1.0, 20).rotateX(-Math.PI / 2);
  private tmpVec = new THREE.Vector3();
  private tmpLocal = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private target = new THREE.Vector3();
  private strideQuat = new THREE.Quaternion();
  private bindQuat = new THREE.Quaternion();
  private tmpAxisY = new THREE.Vector3(0, 1, 0);
  private readonly scratchGroundHit: GroundHit = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private nativeSharkStart = -Infinity;
  private nativeSharkActive = false;
  private nativeSharkDirection: 1 | -1 = 1;
  private sharkWarning?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  constructor(
    private visualScene: THREE.Group,
    private meta: TrackMeta,
    private collision: TrackCollision,
    private graph: RaceGraph,
  ) {
    this.visualScene.updateMatrixWorld(true);
    this.bindCreatures();
    this.bindMapleTollgates();
    this.bindFactoryClaws();
    this.bindAnimatedScenery();
  }

  private bindCreatures(): void {
    for (const [index, npc] of (this.meta.stunNpcs ?? []).entries()) {
      const node = this.visualScene.getObjectByName(`track-creature-${index}`);
      if (!node) continue;
      const mouth = npc.kind === 'pterosaur'
        ? node.getObjectByName('Bip01_Head') ?? node.getObjectByName('Bip01 Head') ?? node : undefined;
      if (mouth) this.dragonMouths.push(mouth);

      const clips = (node.userData.clips as THREE.AnimationClip[] | undefined) ?? [];
      const animRoot = (node.userData.animRoot as THREE.Object3D | undefined) ?? node;
      let mixer: THREE.AnimationMixer | null = null;
      const actions: Partial<Record<CreatureState, THREE.AnimationAction>> = {};
      let moleJumpDuration = 1.0;
      if (clips.length > 0) {
        mixer = new THREE.AnimationMixer(animRoot);
        const idle = findClipAction(mixer, clips, ['idle', 'pirate_idle', 'stoneman_idle', 'take 001', 'walk']);
        const walk = findClipAction(mixer, clips, ['walk', 'walk01', 'idle', 'stoneman_idle', 'take 001']);
        const run = findClipAction(mixer, clips, ['run', 'walk01', 'walk', 'transformation']);
        const attack = findClipAction(
          mixer,
          clips,
          ['attack', 'atk', 'pirate_atk', 'jump', 'transformation'],
          npc.kind === 'mole' || npc.kind === 'octopus',
        );
        const knock = findClipAction(mixer, clips, ['knock', 'fall'], true);
        if (idle) actions.idle = idle;
        if (walk) actions.walk = walk;
        if (run) actions.run = run;
        if (attack) {
          actions.attack = attack;
          moleJumpDuration = Math.max(0.4, attack.getClip().duration);
        }
        if (knock) actions.knock = knock;
      }

      const joints: AnimatedJoint[] = [];
      if (!mixer) {
        node.traverse(obj => {
          if (!(obj instanceof THREE.Bone)) return;
          const pos = node.worldToLocal(obj.getWorldPosition(this.tmpVec));
          const motion = fallbackMovementFor(npc.kind, obj.name.toLowerCase(), pos.x, pos.z);
          if (!motion) return;
          node.getWorldQuaternion(this.bindQuat);
          obj.getWorldQuaternion(this.tmpQuat).invert();
          motion.axis.applyQuaternion(this.bindQuat).applyQuaternion(this.tmpQuat);
          const idle = /head|neck|tail|hairt|mantle|spine/.test(obj.name.toLowerCase());
          joints.push({ bone: obj, rest: obj.quaternion.clone(), idle, ...motion });
        });
      }

      const rest = new THREE.Vector3(...npc.pos);
      const { tangentX, tangentZ } = this.graph.projectPosition(rest.x, rest.z, rest.y);
      const patrol = new THREE.Vector3(tangentX, 0, tangentZ)
        .applyAxisAngle(this.tmpAxisY, (index % 2 ? 1 : -1) * (npc.kind === 'cow' || npc.kind === 'horse' ? 0.58 : 0.34));
      const baseYaw = typeof node.userData.baseYaw === 'number' ? node.userData.baseYaw : node.rotation.y;

      let lockRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | undefined;
      if ((MOVEMENT[npc.kind]?.archetype) === 'chaser') {
        const ringMat = new THREE.MeshBasicMaterial({
          color: npc.kind === 'ghost' ? 0xc070ff : npc.kind === 'robot' ? 0xff4040 : 0xffb830,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        lockRing = new THREE.Mesh(this.lockRingGeo, ringMat);
        lockRing.visible = false;
        lockRing.position.set(0, npc.height + 0.55, 0);
        node.add(lockRing);
      }

      const creature: BoundCreature = {
        npcIndex: index,
        mouth,
        node,
        npc,
        rest,
        baseYaw,
        heading: baseYaw,
        phase: index * 2.39996,
        gait: index,
        effort: 0,
        velocity: new THREE.Vector3(),
        patrol,
        movement: MOVEMENT[npc.kind] ?? DEFAULT_MOVEMENT,
        joints,
        mixer,
        actions,
        clipActions: [...new Set(Object.values(actions))],
        animRoot,
        grounding: node.userData.grounding,
        terrainY: node.userData.terrainY,
        scenicContact: rest.clone().setY(rest.y - (npc.placementHeightOffset ?? 0)),
        currentState: null,
        attackElapsed: 0,
        hitCooldown: 0,
        ambushCooldown: 0,
        attackCommitTimer: 0,
        lockOnTimer: 0,
        lockRing,
        chasing: false,
        moleJumpDuration,
        groundCheckTimer: 0,
        skippedAnimDt: 0,
      };
      if (npc.kind === 'octopus') {
        creature.tentacleBones = Array.from({ length: 10 }, (_, i) => animRoot.getObjectByName('Bone' + (33 + i)))
          .filter((bone): bone is THREE.Object3D => !!bone);
        creature.tentaclePoints = creature.tentacleBones.map(() => new THREE.Vector3());
      }
      if (npc.kind === 'mole' && actions.attack) {
        // Hold mole calmly peeking at t=0 of burrow animation until a racer nears
        actions.attack.reset();
        actions.attack.enabled = true;
        actions.attack.paused = true;
        actions.attack.time = 0;
        actions.attack.play();
        creature.currentState = 'attack';
        creature.action = actions.attack;
        mixer?.update(0);
      } else {
        this.setCreatureState(creature, 'idle');
        if (mixer) {
          mixer.update((index * 0.37) % 1.2);
          this.placeFeet(creature, 1);
        }
      }
      this.creatures.push(creature);
    }
  }

  private setCreatureState(actor: BoundCreature, nextState: CreatureState): void {
    const nextAction = actor.actions[nextState] ?? actor.actions.idle ?? actor.actions.walk;
    if (!nextAction) { actor.currentState = nextState; return; }
    if (actor.action === nextAction) {
      actor.currentState = nextState;
      return;
    }
    const prevAction = actor.action;
    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);
    nextAction.play();
    if (prevAction && prevAction !== nextAction) {
      nextAction.crossFadeFrom(prevAction, 0.2, false);
    }
    actor.currentState = nextState;
    actor.action = nextAction;
  }

  private placeFeet(actor: BoundCreature, blend: number): void {
    const contacts = actor.grounding?.clips;
    if (!contacts?.size) return;
    let total = 0, offset = 0;
    for (const action of actor.clipActions) {
      const heights = contacts.get(action.getClip().name);
      const weight = action.getEffectiveWeight();
      if (!heights || !action.isScheduled() || weight <= 0) continue;
      const sample = Math.min(heights.length - 1, (action.time / Math.max(0.001, action.getClip().duration)) * (heights.length - 1));
      const start = Math.floor(sample);
      offset += THREE.MathUtils.lerp(heights[start], heights[Math.min(start + 1, heights.length - 1)], sample - start) * weight;
      total += weight;
    }
    if (total > 0) actor.animRoot.position.y = THREE.MathUtils.lerp(actor.animRoot.position.y, offset / total + 0.035, blend);
  }

  public playDragonAttack(index: number, x: number, z: number, lockTime: number): void {
    const mouth = this.dragonMouths[index];
    const actor = this.creatures.find(creature => creature.mouth === mouth);
    if (!actor) return;
    const { node, npc } = actor;
    const mirror = this.visualScene.scale.x < 0 ? -1 : 1;
    actor.heading = Math.atan2((x - npc.pos[0]) * mirror, z - npc.pos[2]);
    node.rotation.y = actor.heading;
    actor.velocity.set(0, 0, 0);
    actor.attackCommitTimer = lockTime;
    this.setCreatureState(actor, 'attack');
    actor.actions.attack?.reset().play();
  }

  public getNpcHitSpec(npcIndex: number): NpcHitSpec | null {
    const actor = this.creatures.find(c => c.npcIndex === npcIndex);
    if (!actor) return null;
    const { npc } = actor;
    if (this.meta.id === 'pirate_ship' && npc.name === 'shark_mov') {
      return { active: this.nativeSharkActive, hitRadius: 3.5, hitHeight: 3.5, sfxId: 51202, stunSec: 1.15 };
    }
    const { movement } = actor;
    const leap = actor.horseLeap;
    const attackAction = actor.actions.attack;
    const attackDuration = attackAction?.getClip().duration ?? 1;
    const phase = attackAction && actor.action === attackAction
      ? attackAction.time / Math.max(0.01, attackDuration)
      : (actor.attackElapsed % 0.95) / 0.95;
    const attacking = actor.hitCooldown <= 0 && npc.kind !== 'pterosaur' && (leap
      ? leap.elapsed >= 0.12 && leap.elapsed <= 0.72
      : actor.currentState === 'attack' && phase >= 0.24 && phase <= 0.76);
    if (npc.kind === 'octopus') {
      return {
        active: attacking && actor.attackCommitTimer > 0 && (actor.tentaclePoints?.length ?? 0) > 1,
        hitRadius: 2.2, hitHeight: 0, stunSec: 1.0, sfxId: 51202, tentaclePoints: actor.tentaclePoints,
      };
    }
    const sfxId =
      npc.kind === 'cow' ? 20202 :
      npc.kind === 'ghost' ? 20404 :
      npc.kind === 'robot' ? 20904 :
      npc.kind === 'bear' ? 20601 :
      npc.kind === 'seal' ? 20602 :
      npc.kind === 'mole' ? 20701 :
      npc.kind === 'dog' ? 20702 :
      npc.kind === 'plant' ? 20801 :
      npc.kind === 'robber' ? 20103 :
      npc.kind === 'octopus' || npc.kind === 'pirate' ? 51202 : 51002;
    const stunSec = npc.kind === 'dog' ? 1.05 : npc.kind === 'robot' ? 0.95 : 0.85;

    if (npc.kind === 'mole') {
      const jumpAct = actor.actions.attack;
      const exposed = actor.hitCooldown <= 0 && !!jumpAct && !jumpAct.paused && jumpAct.time > 0.12 && jumpAct.time < actor.moleJumpDuration - 0.12;
      return {
        hitRadius: 2.35,
        hitHeight: npc.height + 1.2,
        active: exposed,
        sfxId,
        stunSec,
      };
    }

    let baseRadius = npc.radius + 0.75;
    let attackBonus = 0;
    if (npc.kind === 'stone_man' || npc.kind === 'remains_monster') {
      baseRadius = 2.2;
      attackBonus = attacking ? 0.85 : 0;
    } else if (npc.kind === 'robot') {
      baseRadius = 1.85;
      attackBonus = attacking ? 0.7 : 0;
    } else if (npc.kind === 'ghost' || npc.kind === 'robber' || npc.kind === 'pirate') {
      baseRadius = 1.45;
      attackBonus = attacking ? 0.65 : 0;
    } else if (npc.kind === 'dog') {
      baseRadius = 1.55;
      attackBonus = attacking ? 0.55 : 0;
    } else if (npc.kind === 'plant') {
      baseRadius = 1.4;
      attackBonus = attacking ? 1.0 : 0;
    } else if (npc.kind === 'barrier') {
      baseRadius = npc.radius + 0.65;
    } else if (attacking) {
      attackBonus = 0.45;
    }

    const radial = movement.archetype === 'ambusher' && npc.kind !== 'plant';
    const mirror = this.visualScene.scale.x < 0 ? -1 : 1;
    const attackReach = radial ? Math.min(movement.attackRange, 6) : movement.attackRange;
    return {
      hitRadius: Math.max(baseRadius + attackBonus, attackReach),
      hitHeight: npc.height + 1.1,
      active: attacking,
      forwardX: radial || leap ? undefined : Math.sin(actor.heading) * mirror,
      forwardZ: radial || leap ? undefined : Math.cos(actor.heading),
      sfxId,
      stunSec,
    };
  }

  public notifyHit(npcIndex: number): void {
    const actor = this.creatures.find(c => c.npcIndex === npcIndex);
    if (!actor) return;
    actor.hitCooldown = 2.1;
    if (!actor.horseLeap && actor.actions.knock) {
      this.setCreatureState(actor, 'knock');
    }
  }

  private beginHorseLeap(actor: BoundCreature, kart: KartEntity, mirror: number): boolean {
    const from = new THREE.Vector3(...actor.npc.pos);
    const reach = kart.grounded ? actor.movement.attackRange : 11;
    if (Math.hypot(kart.pos.x - from.x, kart.pos.z - from.z) > reach ||
      Math.abs(kart.pos.y - from.y) > HORSE_AIR_REACH) return false;
    // Intercept during the rise so a fast kart cannot pass beneath the apex.
    const interceptTime = HORSE_LEAP_SECONDS * 0.27;
    const direction = kart.pos.clone().addScaledVector(kart.vel, interceptTime)
      .sub(from).setY(0).multiplyScalar(1 / 0.27).clampLength(0, 10.5);
    const offsetY = actor.npc.placementHeightOffset ?? 0;
    const to = from.clone();
    for (const fraction of [1, 0.65, 0.3]) {
      const point = from.clone().addScaledVector(direction, fraction);
      point.y -= offsetY;
      const road = this.collision.raycastRoadColumn(point.x, point.z, point.y);
      const y = road.hit && Math.abs(road.y - point.y) < 2.5 ? road.y : actor.terrainY?.(point, 2.5);
      if (y === undefined) continue;
      to.copy(point).setY(y + offsetY);
      break;
    }
    if (direction.lengthSq() > 0.05) {
      actor.heading = Math.atan2(direction.x * mirror, direction.z);
      actor.node.rotation.y = actor.heading;
    }
    const height = THREE.MathUtils.clamp(kart.pos.y - from.y + 0.55, 2.0, 11.5);
    actor.horseLeap = { from, to, elapsed: 0, height };
    actor.ambushCooldown = 2.5;
    actor.velocity.set(0, 0, 0);
    this.setCreatureState(actor, 'run');
    return true;
  }

  private advanceHorseLeap(actor: BoundCreature, dt: number): void {
    const leap = actor.horseLeap!;
    const progress = Math.min(1, (leap.elapsed += dt) / HORSE_LEAP_SECONDS);
    const point = this.tmpVec.lerpVectors(leap.from, leap.to, progress);
    point.y += 4 * leap.height * progress * (1 - progress);
    if (this.collision.resolveWalls(point, actor.velocity, actor.npc.radius * 0.7)) {
      leap.from.x = leap.to.x = point.x;
      leap.from.z = leap.to.z = point.z;
    }
    actor.npc.pos = point.toArray();
    actor.node.position.copy(this.visualScene.worldToLocal(point));
    const pitch = actor.npc.pitch ?? 0;
    actor.node.rotation.x = pitch - 0.3 * Math.sin(Math.PI * 2 * progress);
    actor.mixer?.update(dt * 1.35);
    this.placeFeet(actor, 1);
    if (progress === 1) actor.horseLeap = undefined;
  }

  private bindMapleTollgates(): void {
    const isMaple = baseTrackKey(this.meta.id) === 'maple';
    const chargeHolders: THREE.Object3D[] = [];

    this.visualScene.traverse((obj) => {
      if (/^charge_81_mov(_\d+)?$/i.test(obj.name)) {
        chargeHolders.push(obj);
      }
    });

    if (!isMaple && chargeHolders.length === 0) return;

    const invHolderMat = new THREE.Matrix4();
    const childBox = new THREE.Box3();
    const childSize = new THREE.Vector3();

    for (const holder of chargeHolders) {
      holder.updateMatrixWorld(true);
      invHolderMat.copy(holder.matrixWorld).invert();

      let chosenArm: THREE.Object3D | null = null;
      let fallbackArm: THREE.Object3D | null = null;
      let bestRatio = 0;
      const bestCenterInParent = new THREE.Vector3(-2, 0, 0);

      for (const ch of holder.children) {
        if (/^charge_81_mov04(_\d+)?$/i.test(ch.name)) {
          fallbackArm = ch;
        }
        const rawBox = new THREE.Box3().setFromObject(ch);
        if (rawBox.isEmpty()) continue;

        childBox.copy(rawBox).applyMatrix4(invHolderMat);
        childBox.getSize(childSize);
        const horiz = Math.max(childSize.x, childSize.z);
        const vert = Math.max(0.01, childSize.y);
        const ratio = horiz / vert;

        if (horiz > vert * 2.2 && ratio > bestRatio) {
          bestRatio = ratio;
          chosenArm = ch;
          childBox.getCenter(bestCenterInParent);
        }
      }

      const armNode = chosenArm ?? fallbackArm;
      if (!armNode) continue;

      const triggerWorldPos = new THREE.Vector3();
      armNode.getWorldPosition(triggerWorldPos);

      const armDir = new THREE.Vector3(bestCenterInParent.x, 0, bestCenterInParent.z);
      if (armDir.lengthSq() < 1e-4) {
        armDir.set(-1, 0, 0);
      } else {
        armDir.normalize();
      }
      const liftAxisInParent = new THREE.Vector3().crossVectors(armDir, this.tmpAxisY);
      if (liftAxisInParent.lengthSq() < 1e-4) {
        liftAxisInParent.set(0, 0, -1);
      } else {
        liftAxisInParent.normalize();
      }

      this.tollgates.push({
        armNode,
        triggerWorldPos,
        restLocalPos: armNode.position.clone(),
        restLocalQuat: armNode.quaternion.clone(),
        liftAxisInParent,
        currentAngle: 0,
      });
    }

    if (this.tollgates.length === 0) return;
    // Exported pivots are offset from the lenses and arms. Match their geometry centers in the road plane.
    const signals: Array<{ red: THREE.Object3D; green: THREE.Object3D; center: THREE.Vector3 }> = [];
    this.visualScene.traverse(obj => {
      if (!/^light_?mov(?:_?\d+)?$/i.test(obj.name)) return;
      const find = (name: string) => obj.children.find(child => (child.userData.name || child.name).replace(/_\d+$/, '') === name);
      const red = find('red_mov'), green = find('blue_mov');
      if (!red || !green) return;
      red.visible = true;
      green.visible = false;
      const overlay = find('Plane01');
      if (overlay) overlay.visible = false;
      signals.push({ red, green, center: new THREE.Box3().setFromObject(red).getCenter(new THREE.Vector3()).setY(0) });
    });
    const pairs = this.tollgates.flatMap(gate => {
      const center = new THREE.Box3().setFromObject(gate.armNode).getCenter(new THREE.Vector3()).setY(0);
      return signals.map(signal => ({ gate, signal, distance: center.distanceToSquared(signal.center) }));
    }).sort((a, b) => a.distance - b.distance);
    const assigned = new Set<typeof signals[number]>();
    for (const { gate, signal } of pairs) {
      if (gate.signal || assigned.has(signal)) continue;
      gate.signal = signal;
      assigned.add(signal);
    }
  }

  private bindFactoryClaws(): void {
    if (baseTrackKey(this.meta.id) !== 'factory') return;
    let clawMesh: THREE.Mesh | null = null;
    this.visualScene.traverse((obj) => {
      if (!clawMesh && obj instanceof THREE.Mesh && /^root_world(?:_\d+)?$/i.test(obj.name) &&
        [obj.material].flat().some(mat => /^arm_mov/i.test(mat.name))) {
        clawMesh = obj;
      }
    });
    if (!clawMesh) return;

    const origMesh = clawMesh as THREE.Mesh;
    const origGeom = origMesh.geometry;
    const nonIndexed = origGeom.index ? origGeom.toNonIndexed() : origGeom.clone();
    const posAttr = nonIndexed.getAttribute('position');
    if (!posAttr || posAttr.count < 9) { nonIndexed.dispose(); return; }
    const nrmAttr = nonIndexed.getAttribute('normal');
    const uvAttr = nonIndexed.getAttribute('uv');

    origMesh.updateMatrixWorld(true);
    const worldBounds = new THREE.Box3().setFromObject(origMesh);
    const anchorWorld = new THREE.Vector3();
    const lowest = new THREE.Box3();
    const vertex = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      vertex.fromBufferAttribute(posAttr, i).applyMatrix4(origMesh.matrixWorld);
      if (vertex.y < worldBounds.min.y + 2.5) lowest.expandByPoint(vertex);
    }
    if (lowest.isEmpty()) { nonIndexed.dispose(); return; }
    lowest.getCenter(anchorWorld).setY(worldBounds.max.y - 2);
    const worldToScene = this.visualScene.matrixWorld.clone().invert();
    const sceneNormal = new THREE.Matrix3().getNormalMatrix(worldToScene);
    const localAnchor = anchorWorld.clone().applyMatrix4(worldToScene);
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const nTmp = new THREE.Vector3();
    const nrmMatrix = new THREE.Matrix3().getNormalMatrix(origMesh.matrixWorld);

    const railPos: number[] = [];
    const railNrm: number[] = [];
    const railUv: number[] = [];
    const upperFaces: ClawFaces = { pos: [], normal: [], uv: [] };
    const lowerFaces: ClawFaces = { pos: [], normal: [], uv: [] };

    const endPosSum = new THREE.Vector3();
    let endPosCnt = 0;
    const endNegSum = new THREE.Vector3();
    let endNegCnt = 0;
    let minClawY = Infinity;

    // Weld UV seams by position before separating the connected rail and claw pieces.
    const vertexIds = new Map<string, number>();
    const parents = Array.from({ length: posAttr.count }, (_, i) => i);
    const root = (id: number) => {
      while (parents[id] !== id) {
        parents[id] = parents[parents[id]];
        id = parents[id];
      }
      return id;
    };
    for (let i = 0; i < posAttr.count; i++) {
      vertex.fromBufferAttribute(posAttr, i).applyMatrix4(origMesh.matrixWorld);
      const key = vertex.toArray().map(value => Math.round(value * 1000)).join(',');
      const matching = vertexIds.get(key);
      if (matching === undefined) vertexIds.set(key, i);
      else parents[root(i)] = root(matching);
      if (i % 3 !== 0) parents[root(i)] = root(i - i % 3);
    }
    const components = new Map<number, THREE.Box3>();
    for (let i = 0; i < posAttr.count; i++) {
      const id = root(i);
      let box = components.get(id);
      if (!box) {
        box = new THREE.Box3();
        components.set(id, box);
      }
      box.expandByPoint(vertex.fromBufferAttribute(posAttr, i).applyMatrix4(origMesh.matrixWorld));
    }
    const moving = new Set<number>();
    let jointId: number | undefined;
    let jointScore = Infinity;
    const hingeWorld = anchorWorld.clone().add(new THREE.Vector3(0, -7, 0));
    for (const [id, box] of components) {
      box.getCenter(vertex);
      if (Math.hypot(vertex.x - anchorWorld.x, vertex.z - anchorWorld.z) <= 8.5 &&
        Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) < 14) {
        moving.add(id);
        const score = Math.abs(vertex.y - (anchorWorld.y - 7));
        if (box.max.x - box.min.x > 2 && box.max.z - box.min.z > 2 && score < jointScore) {
          jointId = id;
          jointScore = score;
          hingeWorld.copy(vertex);
        }
      }
    }
    const hingeLocal = hingeWorld.clone().applyMatrix4(worldToScene).sub(localAnchor);

    for (let i = 0; i + 2 < posAttr.count; i += 3) {
      vA.fromBufferAttribute(posAttr, i).applyMatrix4(origMesh.matrixWorld);
      vB.fromBufferAttribute(posAttr, i + 1).applyMatrix4(origMesh.matrixWorld);
      vC.fromBufferAttribute(posAttr, i + 2).applyMatrix4(origMesh.matrixWorld);
      const piece = root(i);
      const verts = [vA, vB, vC];
      if (moving.has(piece)) {
        const triangle = verts.map((world, k): ClawVertex => {
          minClawY = Math.min(minClawY, world.y);
          return {
            pos: world.clone().applyMatrix4(worldToScene).sub(localAnchor),
            normal: nrmAttr ? new THREE.Vector3().fromBufferAttribute(nrmAttr, i + k)
              .applyMatrix3(nrmMatrix).applyMatrix3(sceneNormal).normalize() : undefined,
            uv: uvAttr ? new THREE.Vector2(uvAttr.getX(i + k), uvAttr.getY(i + k)) : undefined,
          };
        });
        if (piece === jointId) appendClawFace(upperFaces, triangle);
        else {
          appendClawFace(upperFaces, triangle, hingeLocal.y);
          appendClawFace(lowerFaces, triangle, hingeLocal.y, false);
        }
        continue;
      }

      for (let k = 0; k < 3; k++) {
        const vw = verts[k];
        if (vw.z > anchorWorld.z + 10) {
          endPosSum.add(vw);
          endPosCnt++;
        } else if (vw.z < anchorWorld.z - 10) {
          endNegSum.add(vw);
          endNegCnt++;
        }
        railPos.push(vw.x, vw.y, vw.z);
        if (nrmAttr) {
          nTmp.fromBufferAttribute(nrmAttr, i + k).applyMatrix3(nrmMatrix).normalize();
          railNrm.push(nTmp.x, nTmp.y, nTmp.z);
        }
        if (uvAttr) {
          railUv.push(uvAttr.getX(i + k), uvAttr.getY(i + k));
        }
      }
    }

    nonIndexed.dispose();
    if (upperFaces.pos.length < 9 || lowerFaces.pos.length < 9 || railPos.length < 9) return;

    const axisWorld = new THREE.Vector3(0.425, 0, -0.905);
    if (endPosCnt > 0 && endNegCnt > 0) {
      endPosSum.multiplyScalar(1 / endPosCnt);
      endNegSum.multiplyScalar(1 / endNegCnt);
      axisWorld.set(endNegSum.x - endPosSum.x, 0, endNegSum.z - endPosSum.z).normalize();
    }
    let railMin = Infinity, railMax = -Infinity;
    let grooveMin = Infinity, grooveMax = -Infinity;
    for (let i = 0; i < railPos.length; i += 3) {
      const projection = (railPos[i] - anchorWorld.x) * axisWorld.x + (railPos[i + 2] - anchorWorld.z) * axisWorld.z;
      railMin = Math.min(railMin, projection);
      railMax = Math.max(railMax, projection);
      // The recess has its own raised inner lip, distinct from the beam's outer faces.
      const height = railPos[i + 1] - anchorWorld.y;
      if (height > 0.1 && height < 1.15) {
        grooveMin = Math.min(grooveMin, projection);
        grooveMax = Math.max(grooveMax, projection);
      }
    }
    const sceneToWorld = this.visualScene.matrixWorld;
    let hangerMin = 0, hangerMax = 0;
    for (let i = 0; i < upperFaces.pos.length; i += 3) {
      vertex.fromArray(upperFaces.pos, i).add(localAnchor).applyMatrix4(sceneToWorld);
      if (vertex.y < anchorWorld.y - 3.5) continue;
      const projection = vertex.sub(anchorWorld).dot(axisWorld);
      hangerMin = Math.min(hangerMin, projection);
      hangerMax = Math.max(hangerMax, projection);
    }
    const hasGroove = grooveMax > grooveMin;
    const endClearance = hasGroove ? 0.55 : 2.4;
    const travelMin = (hasGroove ? grooveMin : railMin) - hangerMin + endClearance;
    const travelMax = Math.max(travelMin, (hasGroove ? grooveMax : railMax) - hangerMax - endClearance);
    const swingAxis = axisWorld.clone().cross(new THREE.Vector3(0, 1, 0)).transformDirection(worldToScene);
    if (worldToScene.determinant() < 0) swingAxis.negate();

    const buildGeom = (p: number[], n: number[], u: number[]): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      if (n.length === p.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
      else g.computeVertexNormals();
      if (u.length * 3 === p.length * 2) g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      return g;
    };

    // Keep stationary overhead rail in world coordinates directly under visualScene
    const railGeom = buildGeom(railPos, railNrm, railUv);
    if (railPos.length > 0) {
      railGeom.applyMatrix4(origMesh.matrixWorld.clone().invert());
      origMesh.geometry = railGeom;
    }

    const clawGeom = buildGeom(upperFaces.pos, upperFaces.normal, upperFaces.uv);
    const lowerGeom = buildGeom(lowerFaces.pos, lowerFaces.normal, lowerFaces.uv)
      .translate(-hingeLocal.x, -hingeLocal.y, -hingeLocal.z);
    const pivot = new THREE.Group();
    pivot.name = 'factory-claw-mover';
    pivot.add(new THREE.Mesh(clawGeom, origMesh.material));
    const lowerPivot = new THREE.Group();
    lowerPivot.name = 'factory-claw-lower-hinge';
    lowerPivot.position.copy(hingeLocal);
    lowerPivot.add(new THREE.Mesh(lowerGeom, origMesh.material));
    pivot.add(lowerPivot);
    pivot.position.copy(this.visualScene.worldToLocal(anchorWorld.clone()));
    this.visualScene.add(pivot);
    const pincerWorld = lowest.getCenter(new THREE.Vector3()).setY(minClawY + 1.4);
    const neutralPincerY = pincerWorld.y;
    const pincerLocal = pincerWorld.applyMatrix4(worldToScene).sub(localAnchor).sub(hingeLocal);

    this.claws.push({
      pivot,
      lowerPivot,
      origMesh,
      origGeom,
      railGeom,
      clawGeom,
      lowerGeom,
      anchorWorld,
      axisWorld,
      swingAxis,
      upperLength: Math.max(1, anchorWorld.y - hingeWorld.y),
      lowerLength: Math.max(1, -pincerLocal.y),
      swingTick: 0,
      upperAngle: 0,
      lowerAngle: 0,
      upperVelocity: 0,
      lowerVelocity: 0,
      travelMin,
      travelMax,
      pincerLocal,
      upperJawLocal: pincerLocal.clone().multiplyScalar(0.5),
      neutralPincerY,
      previousPincer: new THREE.Vector3(),
      previousUpperJaw: new THREE.Vector3(),
      previousPincerTime: -Infinity,
      kartCooldowns: new Map(),
    });
  }

  private bindAnimatedScenery(): void {
    const excludeRoots = new Set<THREE.Object3D>();
    for (const c of this.creatures) excludeRoots.add(c.node);
    for (const g of this.tollgates) {
      excludeRoots.add(g.armNode);
      if (g.signal) {
        excludeRoots.add(g.signal.red);
        excludeRoots.add(g.signal.green);
      }
    }
    for (const claw of this.claws) {
      excludeRoots.add(claw.pivot);
      excludeRoots.add(claw.origMesh);
    }

    const isExcluded = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (excludeRoots.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();

    // Pre-pass 1: collect farm windmill stone tower centers (keep tower static, spin only nearby rotor blades)
    const windmillTowerCenters: THREE.Vector3[] = [];
    // Pre-pass 2: cluster pirate ship parts (`pirate_boat*_world`) into rigid ship assemblies
    const pirateShipClusters = new Map<number, {
      meshes: THREE.Mesh[];
      pivot: THREE.Vector3;
      phase: number;
      hullCenter?: THREE.Vector3;
      sum: THREE.Vector3;
    }>();

    this.visualScene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.name || isExcluded(obj)) return;
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      const bb = obj.geometry.boundingBox;
      if (!bb) return;
      if (/^wmil_mov/i.test(obj.name)) {
        windmillTowerCenters.push(bb.getCenter(new THREE.Vector3()));
      } else if (/^pirate_boat\d*_world(?:_\d+)?$/i.test(obj.name)) {
        const mc = bb.getCenter(new THREE.Vector3());
        const key = Math.round(mc.x / 60);
        let cl = pirateShipClusters.get(key);
        if (!cl) {
          cl = {
            meshes: [],
            pivot: new THREE.Vector3(),
            phase: (pirateShipClusters.size * 1.618) % (Math.PI * 2),
            sum: new THREE.Vector3(),
          };
          pirateShipClusters.set(key, cl);
        }
        cl.meshes.push(obj);
        cl.sum.add(mc);
        if (/^pirate_boat02_world(?:_\d+)?$/i.test(obj.name)) {
          cl.hullCenter = mc.clone();
        }
      }
    });
    const pirateMeshToCluster = new Map<THREE.Mesh, { pivot: THREE.Vector3; phase: number }>();
    for (const cl of pirateShipClusters.values()) {
      cl.pivot.copy(cl.hullCenter ?? cl.sum.multiplyScalar(1 / Math.max(1, cl.meshes.length)));
      for (const m of cl.meshes) pirateMeshToCluster.set(m, { pivot: cl.pivot, phase: cl.phase });
    }

    const classifyMotion = (name: string): SceneryMotion | null => {
      if (/^tents_7_mov/i.test(name)) return 'tent';
      if (/^pirate15_09HD_world(?:_\d+)?$/i.test(name)) return 'tentacle';
      if (/^(?:flag_7_mov|pirate_flag_mov)/i.test(name)) return 'flag';
      if (/^(?:pirate_boat\d*_world(?:_\d+)?|ship(?:_world)?)/i.test(name)) return 'boat';
      if (/^cloudb_sta/i.test(name)) return 'cloud';
      if (/^(?:tree0?[123]_mov|tree_mov|tree2?_\d+_world|tree03_02_world|tree_7_sta_world|tree_8[12]_sta_)/i.test(name)) return 'tree';
      if (/^(?:fire_mov|fire_0[123]|fire_00\d|bonfire_7_sta)/i.test(name)) return 'flame';
      if (/^elastS?_mov/i.test(name)) return 'bounce';
      if (/^mrpf_mov/i.test(name)) return 'float_plat';
      if (/^rabb_hammer01/i.test(name)) return 'hammer';
      if (/^(?:audi_mov|rabb_mov)/i.test(name)) return 'crowd';
      if (/^bird_mov/i.test(name)) return 'bird';
      if (/^factory_lamp_0[12]/i.test(name)) return 'lamp_sway';
      if (/^factory_redlamp_03/i.test(name)) return 'beacon';
      if (/^bearking_world/i.test(name)) return 'mascot';
      if (/^fish-silhouettes/i.test(name)) return 'fish';
      if (/^thermal-vent-bubbles/i.test(name)) return 'bubbles';
      if (/^(?:vent-column-guide-rings|cavern-crystal-halo|cavern-lamp-halo|Fx_remains|crystal_sta)/i.test(name)) return 'halo';
      return null;
    };

    const hasMeshDescendant = (obj: THREE.Object3D): boolean => {
      if (obj instanceof THREE.Mesh) return true;
      return obj.children.some(hasMeshDescendant);
    };

    const boundSet = new Set<THREE.Object3D>();
    const hasBoundAncestor = (obj: THREE.Object3D): boolean => {
      let cur = obj.parent;
      while (cur) {
        if (boundSet.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    this.visualScene.traverse((obj) => {
      if (!obj.name || isExcluded(obj) || hasBoundAncestor(obj) || !hasMeshDescendant(obj)) return;

      let motion = classifyMotion(obj.name);
      let matchedTower: THREE.Vector3 | undefined;

      if (!motion && /^Object01_world(?:_\d+)?$/i.test(obj.name) && obj instanceof THREE.Mesh && windmillTowerCenters.length > 0) {
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        if (obj.geometry.boundingBox) {
          box.copy(obj.geometry.boundingBox);
          box.getSize(size);
          if (Math.max(size.x, size.y, size.z) < 40) {
            box.getCenter(center);
            const nearTower = windmillTowerCenters.find(tc => tc.distanceTo(center) < 24);
            if (nearTower) {
              motion = 'windmill';
              matchedTower = nearTower;
            }
          }
        }
      }
      if (!motion) return;

      // Avoid double-binding a parent whose immediate single child has the identical motion
      if (!(obj instanceof THREE.Mesh) && obj.position.lengthSq() <= 0.01 &&
          obj.children.length === 1 && classifyMotion(obj.children[0].name || '') === motion) {
        return;
      }

      let pivot: AnimatedScenery['pivot'];
      let spinAxis: 'x' | 'y' | 'z' | undefined;
      let spinVec: THREE.Vector3 | undefined;
      let maxSpan = 0;

      if (obj instanceof THREE.Mesh) {
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        if (obj.geometry.boundingBox) {
          box.copy(obj.geometry.boundingBox);
          box.getSize(size);
          maxSpan = Math.max(size.x, size.y, size.z);
          if (motion === 'tree' && maxSpan >= 45) return;

          if (obj.position.lengthSq() <= 0.01) {
            let anchor = pirateMeshToCluster.get(obj)?.pivot;
            if (!anchor && maxSpan > 0.05 && maxSpan < 65) {
              box.getCenter(center);
              if (motion === 'tree' || motion === 'flag' || motion === 'tent' || motion === 'flame' ||
                motion === 'bounce' || motion === 'crowd' || motion === 'mascot' || motion === 'tentacle') {
                center.y = box.min.y;
              }
              anchor = center;
            }
            if (anchor) {
              pivot = {
                originalGeometry: obj.geometry,
                originalPosition: obj.position.clone(),
                temporaryGeometry: obj.geometry.clone().translate(-anchor.x, -anchor.y, -anchor.z),
              };
              obj.geometry = pivot.temporaryGeometry;
              obj.position.copy(anchor);
            }
          }
          if (motion === 'windmill') {
            if (matchedTower) {
              const dir = new THREE.Vector3(center.x - matchedTower.x, 0, center.z - matchedTower.z);
              if (dir.lengthSq() > 0.01) spinVec = dir.normalize();
            }
            if (!spinVec) {
              spinAxis = size.z <= size.x && size.z <= size.y ? 'z' : size.x <= size.y ? 'x' : 'y';
            }
          }
        }
      } else {
        box.setFromObject(obj);
        box.getSize(size);
        maxSpan = Math.max(size.x, size.y, size.z);
        if (motion === 'windmill') {
          spinAxis = size.z <= size.x && size.z <= size.y ? 'z' : size.x <= size.y ? 'x' : 'y';
        }
      }

      const emissiveMats: Array<{ mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; baseOpacity: number }> = [];
      if (motion === 'beacon' || motion === 'halo' || motion === 'flame') {
        obj.traverse((ch) => {
          if (!(ch instanceof THREE.Mesh)) return;
          for (const m of [ch.material].flat()) {
            if (m && (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial)) {
              emissiveMats.push({ mat: m, baseOpacity: m.opacity });
            }
          }
        });
      }

      const pirateCluster = obj instanceof THREE.Mesh ? pirateMeshToCluster.get(obj) : undefined;
      const canScale = (maxSpan > 0 && maxSpan < 45) && obj.position.lengthSq() > 0.01;
      const isSubtle = motion === 'flag' ? maxSpan > 25 : /^Fx_remains/i.test(obj.name);

      boundSet.add(obj);
      this.scenery.push({
        obj,
        motion,
        phase: pirateCluster ? pirateCluster.phase : (this.scenery.length * 1.618) % (Math.PI * 2),
        restPos: obj.position.clone(),
        restRot: obj.rotation.clone(),
        restQuat: obj.quaternion.clone(),
        restScale: obj.scale.clone(),
        spinAxis,
        spinVec,
        canScale,
        isSubtle,
        pivot,
        emissiveMats: emissiveMats.length ? emissiveMats : undefined,
      });
    });
  }

  public getAnimatedSceneryCount(): number {
    return this.scenery.length;
  }

  public getClawHitMetrics(): Array<{ pos: [number, number, number]; radius: number; height: number }> {
    const out: Array<{ pos: [number, number, number]; radius: number; height: number }> = [];
    for (const claw of this.claws) {
      const p = claw.lowerPivot.localToWorld(this.tmpVec.copy(claw.pincerLocal));
      out.push({ pos: [p.x, p.y, p.z], radius: CLAW_HIT_RADIUS, height: CLAW_HIT_HEIGHT });
    }
    return out;
  }

  public getDynamicNodes(): THREE.Object3D[] {
    const nodes: THREE.Object3D[] = [];
    for (const c of this.creatures) nodes.push(c.node);
    for (const g of this.tollgates) {
      nodes.push(g.armNode);
      if (g.signal) nodes.push(g.signal.red, g.signal.green);
    }
    for (const claw of this.claws) nodes.push(claw.pivot);
    for (const item of this.scenery) nodes.push(item.obj);
    if (this.sharkWarning) nodes.push(this.sharkWarning);
    return nodes;
  }

  public blocksClawRecoveryAt(pos: THREE.Vector3): boolean {
    return this.claws.some(claw => clawBlocksRecovery(claw, pos));
  }

  public receiveSharkLeap(clock: number, direction?: 1 | -1): void {
    if (Number.isFinite(clock) && clock >= this.nativeSharkStart) {
      this.nativeSharkStart = clock;
      this.nativeSharkDirection = direction === -1 ? -1 : 1;
    }
  }

  private updateNativeShark(actor: BoundCreature, karts: readonly KartEntity[], clock: number, dt: number,
    mirror: number, running: boolean, announce?: ((clock: number, direction: 1 | -1) => void) | null): void {
    const deckX = -175.15 * mirror;
    const deckZ = -276.02;
    const deckY = 129.4;
    if (!this.sharkWarning) {
      const material = new THREE.MeshBasicMaterial({ color: 0x79ecff, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      this.sharkWarning = new THREE.Mesh(this.lockRingGeo, material);
      this.sharkWarning.name = 'shark-crossing-warning';
      this.visualScene.add(this.sharkWarning);
    }
    if (running && announce !== null && clock >= this.nativeSharkStart + 6) {
      const approaching = karts.find(kart => {
        const dz = kart.pos.z - deckZ;
        return !kart.finished && kart.grounded && kart.respawnBlinkTimer <= 0 &&
          Math.abs(kart.pos.y - deckY) < 4 && Math.abs(kart.pos.x - deckX) <= 11.5 &&
          Math.abs(dz) >= 5 && Math.abs(dz) <= 32 && Math.sign(dz) * kart.vel.z < -2.7;
      });
      if (approaching) {
        const direction = approaching.vel.z < 0 ? -1 : 1;
        this.receiveSharkLeap(clock, direction);
        announce?.(clock, direction);
      }
    }
    const elapsed = clock - this.nativeSharkStart;
    const warning = this.sharkWarning;
    warning.visible = running && elapsed >= 0 && elapsed < 0.95;
    const crossingZ = deckZ + this.nativeSharkDirection * 5;
    if (warning.visible) {
      warning.position.copy(this.visualScene.worldToLocal(this.tmpVec.set(deckX, deckY + 0.19, crossingZ)));
      warning.scale.set(10.2, 1, 3.3);
      warning.material.opacity = 0.46 + 0.25 * Math.sin(elapsed * 19) ** 2;
      warning.updateMatrix();
    }
    const phase = THREE.MathUtils.clamp((elapsed - 0.62) / 2.15, 0, 1);
    const arc = Math.sin(phase * Math.PI) ** 1.4;
    const waterY = Math.max(actor.rest.y, deckY - 23);
    const p = this.tmpVec.set(deckX + (phase * 2 - 1) * 19 * mirror,
      waterY + (deckY + 2.7 - waterY) * arc, crossingZ + this.nativeSharkDirection * 2.5 * (phase * 2 - 1));
    const leaping = elapsed >= 0.62 && elapsed < 2.77;
    this.nativeSharkActive = running && leaping && p.y >= deckY - 3.5 && actor.hitCooldown <= 0;
    actor.node.visible = leaping;
    actor.npc.pos[0] = p.x;
    actor.npc.pos[1] = p.y;
    actor.npc.pos[2] = p.z;
    actor.node.position.copy(this.visualScene.worldToLocal(p));
    actor.node.rotation.set((phase - 0.5) * 0.65, 1.37, 0);
    if (leaping) {
      this.setCreatureState(actor, phase > 0.33 && phase < 0.68 ? 'attack' : 'walk');
      actor.mixer?.update(dt);
    }
  }

  public update(
    clock: number,
    karts: KartEntity[],
    dt: number,
    canMove = true,
    onTollgateLift?: (pos: THREE.Vector3) => void,
    onClawHit?: (kart: KartEntity, pos: THREE.Vector3) => void,
    announceSharkLeap?: ((clock: number, direction: 1 | -1) => void) | null,
  ): void {
    const deck = this.visualScene.userData.placementDeckTexture;
    if (deck instanceof THREE.CanvasTexture) animateSolidRampTexture(deck, clock);
    const mirror = this.visualScene.scale.x < 0 ? -1 : 1;

    for (const actor of this.creatures) {
      const { npc, rest, movement, patrol, velocity } = actor;
      const nativeTentacle = this.meta.id === 'pirate_ship' && npc.kind === 'octopus' && npc.name === 'pirate15_2_int';
      if (actor.hitCooldown > 0) actor.hitCooldown = Math.max(0, actor.hitCooldown - dt);
      if (actor.ambushCooldown > 0) actor.ambushCooldown = Math.max(0, actor.ambushCooldown - dt);
      if (actor.attackCommitTimer > 0) actor.attackCommitTimer = Math.max(0, actor.attackCommitTimer - dt);
      if (this.meta.id === 'pirate_ship' && npc.name === 'shark_mov') {
        this.updateNativeShark(actor, karts, clock, dt, mirror, canMove, announceSharkLeap);
        continue;
      }
      if (actor.horseLeap) {
        this.advanceHorseLeap(actor, dt);
        continue;
      }

      // Find nearest active kart in horizontal + vertical tracking window
      let nearestKart: KartEntity | undefined;
      let nearestDistSq = Infinity;
      const verticalWindow = nativeTentacle ? 76 : npc.kind === 'horse' ? HORSE_AIR_REACH :
        movement.archetype === 'ambusher' || movement.archetype === 'aerial' ? 16 : 6.0;
      for (let i = 0; i < karts.length; i++) {
        const k = karts[i];
        if (k.finished || k.respawnBlinkTimer > 0) continue;
        if (Math.abs(k.pos.y - rest.y) > verticalWindow) continue;
        if (nativeTentacle && (!k.grounded || k.pos.y - rest.y < 39)) continue;
        const dx = k.pos.x - rest.x;
        const dz = k.pos.z - rest.z;
        const dSq = dx * dx + dz * dz;
        const prefersLeader = npc.kind === 'dog' && k.rank === 1 && dSq < movement.aggroRange ** 2;
        if (prefersLeader || dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearestKart = k;
          if (prefersLeader) break;
        }
      }

      const aggroSq = movement.aggroRange * movement.aggroRange;
      const leashSq = movement.leashRange * movement.leashRange;
      const withinAggro = !!nearestKart && nearestDistSq <= aggroSq && actor.hitCooldown <= 0;
      if (npc.kind === 'horse' && nearestKart && withinAggro && actor.ambushCooldown <= 0 &&
        this.beginHorseLeap(actor, nearestKart, mirror)) {
        this.advanceHorseLeap(actor, dt);
        continue;
      }
      if (movement.archetype === 'chaser') {
        if (!nearestKart || actor.hitCooldown > 0 || nearestDistSq > leashSq) {
          actor.chasing = false;
          actor.lockOnTimer = 0;
        } else if (!actor.chasing && nearestDistSq <= aggroSq) {
          actor.chasing = true;
          actor.lockOnTimer = 0.32;
        }
      } else {
        actor.chasing = false;
        actor.lockOnTimer = 0;
      }
      if (actor.lockOnTimer > 0) actor.lockOnTimer = Math.max(0, actor.lockOnTimer - dt);
      if (actor.lockRing) {
        actor.lockRing.visible = actor.chasing && actor.lockOnTimer > 0 && actor.hitCooldown <= 0;
        if (actor.lockRing.visible) {
          actor.lockRing.scale.setScalar(1 + Math.sin(clock * 22) * 0.18);
          actor.lockRing.rotation.z = clock * 4.5;
        }
      }
      const chasing = actor.chasing && actor.lockOnTimer <= 0;
      const lockingOn = actor.chasing && actor.lockOnTimer > 0;
      const intercepting = movement.archetype === 'herder' && withinAggro;

      const flying = movement.archetype === 'aerial';
      const waterPatrol = movement.archetype === 'water';
      const dragon = npc.kind === 'pterosaur';
      const patrolTime = clock * (dragon ? 0.42 : waterPatrol ? 0.55 : 0.48) + actor.phase;

      let desiredState: CreatureState = 'idle';
      this.target.copy(rest);

      if (actor.hitCooldown > 0 && actor.actions.knock) {
        desiredState = 'knock';
      } else if (movement.archetype === 'ambusher') {
        const kartDist = nearestKart ? Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]) : Infinity;
        const octopus = npc.kind === 'octopus';
        let aligned = true;
        if (nearestKart && kartDist <= movement.aggroRange && (!octopus || actor.currentState !== 'attack')) {
          const wanted = Math.atan2((nearestKart.pos.x - npc.pos[0]) * mirror, nearestKart.pos.z - npc.pos[2]);
          const turn = Math.atan2(Math.sin(wanted - actor.heading), Math.cos(wanted - actor.heading));
          actor.heading += turn * (1 - Math.exp(-5.5 * dt));
          aligned = Math.abs(turn) < 0.32;
        } else if ((!nearestKart || kartDist > movement.aggroRange) && (!octopus || actor.currentState !== 'attack')) {
          const turn = Math.atan2(Math.sin(actor.baseYaw - actor.heading), Math.cos(actor.baseYaw - actor.heading));
          actor.heading += turn * (1 - Math.exp(-3.0 * dt));
        }
        if (octopus && canMove && nearestKart?.grounded && kartDist <= (nativeTentacle ? 26 : movement.attackRange) &&
          aligned && actor.ambushCooldown <= 0 && actor.hitCooldown <= 0) {
          actor.attackCommitTimer = (actor.actions.attack?.getClip().duration ?? 2) / 1.34;
          actor.ambushCooldown = actor.attackCommitTimer + 1.85;
          if (nativeTentacle) actor.tentacleRise = nearestKart.pos.y - rest.y - 18.5;
        }
        desiredState = (octopus ? actor.attackCommitTimer > 0 : kartDist <= movement.attackRange) ? 'attack' : 'idle';
        actor.node.rotation.y = actor.heading;
        if (npc.kind === 'octopus') {
          const isAtk = desiredState === 'attack';
          const writheZ = (Math.sin(clock * (isAtk ? 4.8 : 2.1) + actor.phase) * (isAtk ? 0.035 : 0.085)) +
            Math.cos(clock * 3.4 + actor.phase) * 0.035;
          const writheX = Math.cos(clock * (isAtk ? 3.9 : 1.7) + actor.phase) * (isAtk ? 0.025 : 0.055);
          actor.node.rotation.z = THREE.MathUtils.lerp(actor.node.rotation.z, (npc.roll ?? 0) * mirror + writheZ, 1 - Math.exp(-8 * dt));
          actor.node.rotation.x = THREE.MathUtils.lerp(actor.node.rotation.x, (npc.pitch ?? 0) + writheX, 1 - Math.exp(-8 * dt));
          if (nativeTentacle) {
            const duration = (actor.actions.attack?.getClip().duration ?? 2) / 1.34;
            const phase = 1 - actor.attackCommitTimer / duration;
            const lift = isAtk ? THREE.MathUtils.smoothstep(phase, 0, 0.26) * (1 - THREE.MathUtils.smoothstep(phase, 0.68, 1)) : 0;
            actor.node.position.copy(this.visualScene.worldToLocal(this.tmpVec.copy(rest).setY(rest.y + (actor.tentacleRise ?? 0) * lift)));
          }
        }

        // Calm burrow ambush for mole: idle peek at hole unless a kart enters ambush trigger
        if (npc.kind === 'mole') {
          const jumpAct = actor.actions.attack;
          if (jumpAct && actor.currentState === 'knock' && actor.hitCooldown <= 0) {
            this.setCreatureState(actor, 'attack');
            jumpAct.paused = true;
            jumpAct.time = 0;
          }
          if (kartDist <= movement.attackRange && actor.ambushCooldown <= 0 && jumpAct) {
            jumpAct.reset();
            jumpAct.enabled = true;
            jumpAct.paused = false;
            jumpAct.play();
            actor.ambushCooldown = Math.max(3.6, actor.moleJumpDuration + 1.8);
          } else if (jumpAct && !jumpAct.paused && jumpAct.time >= actor.moleJumpDuration - 0.04) {
            jumpAct.paused = true;
            jumpAct.time = 0;
          }
          const bob = jumpAct && !jumpAct.paused ? 0 : Math.sin(clock * 2.2 + actor.phase) * 0.06;
          this.tmpVec.set(rest.x, rest.y + bob, rest.z);
          actor.node.position.copy(this.visualScene.worldToLocal(this.tmpVec));
        }
      } else if (lockingOn && nearestKart) {
        this.target.copy(rest);
        const wanted = Math.atan2((nearestKart.pos.x - npc.pos[0]) * mirror, nearestKart.pos.z - npc.pos[2]);
        const turn = Math.atan2(Math.sin(wanted - actor.heading), Math.cos(wanted - actor.heading));
        actor.heading += turn * (1 - Math.exp(-12 * dt));
        desiredState = actor.actions.attack ? 'idle' : 'walk';
      } else if (chasing && nearestKart) {
        this.target.copy(nearestKart.pos).addScaledVector(nearestKart.vel, 0.25);
        const curDist = Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]);
        desiredState = curDist <= movement.attackRange ? 'attack' : 'run';
      } else if (intercepting && nearestKart) {
        this.target.copy(nearestKart.pos).addScaledVector(nearestKart.vel, 0.18);
        desiredState = Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]) <= movement.attackRange
          ? 'attack' : 'walk';
      } else if (movement.span > 0) {
        const along = Math.sin(patrolTime) * movement.span;
        const across = Math.sin(patrolTime * 2 - 0.6) * movement.span * 0.48;
        this.target.x += patrol.x * along + patrol.z * across;
        this.target.z += patrol.z * along - patrol.x * across;
        const inReach = nearestKart &&
          Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]) <= movement.attackRange;
        desiredState = dragon ? (actor.attackCommitTimer > 0 ? 'attack' : 'walk') :
          waterPatrol && inReach && withinAggro ? 'attack' : 'walk';
      }

      if (movement.archetype !== 'ambusher' && actor.hitCooldown <= 0 && !lockingOn && !(dragon && actor.attackCommitTimer > 0)) {
        this.tmpVec.set(...npc.pos);
        this.tmpLocal.copy(this.target).sub(this.tmpVec).setY(0);
        const distance = this.tmpLocal.length();
        const pace = chasing ? movement.chaseSpeed : intercepting ? movement.chaseSpeed : movement.speed;
        const stepSpeed = Math.min(pace, distance * (chasing ? 3.4 : 1.8));
        this.tmpLocal.multiplyScalar(stepSpeed / Math.max(distance, 0.001));
        velocity.lerp(this.tmpLocal, 1 - Math.exp(-(chasing ? 7.0 : 4.6) * dt));
        this.tmpVec.addScaledVector(velocity, dt);
        if (!flying && !waterPatrol) {
          this.collision.resolveWalls(this.tmpVec, velocity, npc.radius * 0.7);
        }

        let hover = flying ? movement.hover + Math.sin(patrolTime * 2.9) * movement.lift : 0;
        if (dragon && withinAggro && nearestKart) {
          hover *= 0.25;
        }
        if (waterPatrol || flying) {
          const ground = flying ? this.collision.raycastRoadColumn(this.tmpVec.x, this.tmpVec.z, rest.y - 8, this.scratchGroundHit) : null;
          const swoopY = ground?.hit ? ground.y + (dragon && withinAggro ? 3.2 : 8.0) : -Infinity;
          this.tmpVec.y = flying
            ? Math.max(rest.y + hover - movement.hover, swoopY)
            : rest.y + Math.sin(patrolTime * 3.1) * movement.lift;
        } else {
          const heightOffset = npc.placementHeightOffset ?? 0;
          const groundY = npc.pos[1] - heightOffset;
          const farFromKarts = nearestDistSq > 95 * 95;
          actor.groundCheckTimer -= dt;
          let floor: number | undefined;
          if (farFromKarts && actor.groundCheckTimer > 0) {
            floor = actor.scenicContact.y;
          } else {
            actor.groundCheckTimer = farFromKarts ? 0.18 : 0;
            const ground = this.collision.raycastRoadColumn(this.tmpVec.x, this.tmpVec.z, groundY, this.scratchGroundHit);
            floor = ground.hit && Math.abs(ground.y - groundY) <= 1.1 ? ground.y : undefined;
            if (floor === undefined) {
              const dx = this.tmpVec.x - actor.scenicContact.x, dz = this.tmpVec.z - actor.scenicContact.z;
              if (dx * dx + dz * dz < 0.36) floor = actor.scenicContact.y;
              else {
                const height = actor.terrainY?.(this.tmpVec.setY(groundY), 1.2);
                if (height !== undefined && Math.abs(height - groundY) <= 1.0) {
                  actor.scenicContact.set(this.tmpVec.x, height, this.tmpVec.z);
                  floor = height;
                }
              }
            } else {
              actor.scenicContact.set(this.tmpVec.x, floor, this.tmpVec.z);
            }
          }
          if (floor === undefined) {
            this.tmpVec.set(...npc.pos);
            velocity.multiplyScalar(Math.exp(-12 * dt));
          } else {
            this.tmpVec.y = floor + heightOffset + movement.hover;
          }
        }

        const traveled = Math.hypot(this.tmpVec.x - npc.pos[0], this.tmpVec.z - npc.pos[2]);
        const speed = traveled / Math.max(dt, 0.001);
        const aim = desiredState === 'attack' && nearestKart
          ? this.target.set(nearestKart.pos.x - npc.pos[0], 0, nearestKart.pos.z - npc.pos[2])
          : speed > 0.08 ? velocity : this.tmpLocal;
        const legacyFlip = !actor.mixer && (npc.kind === 'qiqi' || npc.kind === 'rock') ? Math.PI : 0;
        const wanted = Math.atan2(aim.x * mirror, aim.z) + legacyFlip;
        const turn = Math.atan2(Math.sin(wanted - actor.heading), Math.cos(wanted - actor.heading));
        const blend = 1 - Math.exp(-7.5 * dt);
        if (aim.lengthSq() > 0.03) actor.heading += turn * blend;

        const y = THREE.MathUtils.lerp(npc.pos[1], this.tmpVec.y, 1 - Math.exp(-(flying ? 4 : 15) * dt));
        npc.pos[0] = this.tmpVec.x;
        npc.pos[1] = y;
        npc.pos[2] = this.tmpVec.z;

        actor.gait += (dragon ? 7.2 + speed * 0.3 : speed * movement.stride) * dt;
        const strength = flying ? 0.85 : Math.min(1, speed / Math.max(0.5, movement.speed));
        actor.effort += (strength - actor.effort) * blend;
        const qiqiHop = !actor.mixer && npc.kind === 'qiqi' ? Math.abs(Math.sin(clock * 6.2 + actor.phase)) * 0.28 : 0;
        const proceduralLift = actor.mixer ? 0 : (flying ? 0 : Math.pow(Math.abs(Math.sin(actor.gait)), 1.75) * movement.lift * actor.effort + qiqiHop);

        this.tmpVec.y = y + proceduralLift;
        actor.node.position.copy(this.visualScene.worldToLocal(this.tmpVec));
        actor.node.rotation.y = actor.heading;
        const lean = flying ? Math.sin(turn) * -0.2 : 0;
        actor.node.rotation.z = THREE.MathUtils.lerp(actor.node.rotation.z, (npc.roll ?? 0) * mirror + lean, blend);
        const bitePitch = desiredState === 'attack' && !actor.actions.attack
          ? Math.sin(actor.attackElapsed / 0.95 * Math.PI * 2) * 0.22 : 0;
        actor.node.rotation.x = THREE.MathUtils.lerp(actor.node.rotation.x, (npc.pitch ?? 0) + bitePitch, blend);

        if (!actor.mixer && nearestDistSq <= 105 * 105) {
          const activeSeal = npc.kind === 'seal' && nearestDistSq <= aggroSq;
          const jointMul = activeSeal ? 1.45 : 1.0;
          const gaitArg = activeSeal ? actor.gait * 1.5 : actor.gait;
          for (const { bone, rest: bind, axis, phase, amplitude, idle } of actor.joints) {
            const stride = Math.sin(gaitArg + phase) * amplitude * jointMul * Math.max(actor.effort, activeSeal ? 0.85 : 0.15);
            const breathing = idle ? Math.sin(clock * 2.4 + phase + actor.phase) * amplitude * 0.38 : 0;
            bone.quaternion.copy(bind).multiply(this.strideQuat.setFromAxisAngle(axis, stride + breathing));
          }
        }
        if (speed < 0.18 && !flying && !waterPatrol && desiredState === 'walk') desiredState = 'idle';
      }

      if (movement.archetype === 'ambusher' && (npc.kind === 'stone_man' || npc.kind === 'remains_monster')) {
        const kartDist = nearestKart ? Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]) : Infinity;
        const slamWave = kartDist <= movement.attackRange ? Math.sin(clock * 7.2 + actor.phase) : 0;
        actor.node.rotation.x = THREE.MathUtils.lerp(actor.node.rotation.x, (npc.pitch ?? 0) + Math.max(0, slamWave) * 0.24, 1 - Math.exp(-8 * dt));
      }

      actor.attackElapsed = desiredState === 'attack'
        ? actor.currentState === 'attack' ? actor.attackElapsed + dt : 0 : 0;
      if (!actor.mixer) this.setCreatureState(actor, desiredState);
      if (actor.mixer) {
        if (nearestDistSq > 105 * 105) {
          actor.skippedAnimDt = Math.min(0.25, actor.skippedAnimDt + dt);
          continue;
        }
        if (npc.kind !== 'mole' || actor.hitCooldown > 0) {
          this.setCreatureState(actor, desiredState);
        }
        const speedMul =
          npc.kind === 'dog' && desiredState === 'idle' ? 0.22 :
          npc.kind === 'octopus' && desiredState === 'attack' ? 1.34 :
          npc.kind === 'octopus' ? 1.18 :
          desiredState === 'attack' ? 1.35 :
          desiredState === 'run' ? 1.25 :
          desiredState === 'walk' ? 0.68 + actor.effort * 0.43 : 1.0;
        const stepDt = dt + actor.skippedAnimDt;
        actor.skippedAnimDt = 0;
        actor.mixer.update(stepDt * speedMul);
        this.placeFeet(actor, 1 - Math.exp(-36 * stepDt));
        if (actor.tentacleBones && actor.tentaclePoints && desiredState === 'attack') {
          actor.node.updateWorldMatrix(true, true);
          for (const [i, bone] of actor.tentacleBones.entries()) {
            actor.tentaclePoints[i].setFromMatrixPosition(bone.matrixWorld);
          }
        }
      }
    }

    // Interactive Maple tollgate barrier arms
    const blend = Math.min(1, Math.max(0.01, dt * 6.5));
    for (let i = 0; i < this.tollgates.length; i++) {
      const gate = this.tollgates[i];
      let anyNear = false;
      for (let kIdx = 0; kIdx < karts.length; kIdx++) {
        const kp = karts[kIdx].pos;
        const dx = kp.x - gate.triggerWorldPos.x;
        const dz = kp.z - gate.triggerWorldPos.z;
        if (dx * dx + dz * dz <= TOLLGATE_TRIGGER_DIST_SQ && Math.abs(kp.y - gate.triggerWorldPos.y) < 8) {
          anyNear = true;
          break;
        }
      }

      const prevAngle = gate.currentAngle;
      const targetAngle = anyNear ? TOLLGATE_LIFT_RAD : 0;
      gate.currentAngle += (targetAngle - gate.currentAngle) * blend;
      if (canMove && anyNear && prevAngle <= 0.05 && gate.currentAngle > 0.05) {
        onTollgateLift?.(gate.triggerWorldPos);
      }
      this.tmpQuat.setFromAxisAngle(gate.liftAxisInParent, gate.currentAngle);
      gate.armNode.quaternion.copy(this.tmpQuat).multiply(gate.restLocalQuat);

      if (gate.signal) {
        const isOpen = gate.currentAngle > TOLLGATE_LIFT_RAD * 0.65;
        gate.signal.red.visible = !isOpen;
        gate.signal.green.visible = isOpen;
      }
    }

    // Oscillating overhead mechanical claws on Factory & MK1 Factory
    for (const claw of this.claws) {
      for (const [id, cd] of claw.kartCooldowns) {
        if (cd <= dt) claw.kartCooldowns.delete(id);
        else claw.kartCooldowns.set(id, cd - dt);
      }
      const phase = clock * CLAW_RAIL_FREQUENCY;
      const slide = THREE.MathUtils.lerp(claw.travelMin, claw.travelMax, (1 - Math.cos(phase)) * 0.5);
      this.tmpVec.copy(claw.anchorWorld).addScaledVector(claw.axisWorld, slide);
      this.tmpLocal.copy(this.tmpVec);
      claw.pivot.position.copy(this.visualScene.worldToLocal(this.tmpLocal));
      updateClawSwing(claw, clock);
      claw.lowerPivot.localToWorld(this.tmpVec.copy(claw.pincerLocal));
      claw.lowerPivot.localToWorld(this.tmpLocal.copy(claw.upperJawLocal));

      if (canMove) {
        for (const k of karts) {
          if (k.controlType === 'remote' || k.finished) continue;
          const blockingBypass = k.invincibleTimer > 0 || k.scaleBigTimer > 0 ||
            k.spinoutTimer > 0 || k.respawnBlinkTimer > 0 || claw.kartCooldowns.has(k.id);
          if (!blockingBypass && clawSweepHits(claw, this.tmpVec, this.tmpLocal, k, clock)) {
            k.startClawFall(pos => this.blocksClawRecoveryAt(pos));
            claw.kartCooldowns.set(k.id, 0.75);
            onClawHit?.(k, this.tmpVec);
          } else if (blockingBypass || k.spinoutTimer > 0) {
            resolveClawSolidPush(this.tmpVec, this.tmpLocal, k);
          }
        }
      }
      claw.previousPincer.copy(this.tmpVec);
      claw.previousUpperJaw.copy(this.tmpLocal);
      claw.previousPincerTime = clock;
    }

    // Track scenery animations across maps (windmills, flags, boats, clouds, lamps, flames, bubbles, mushrooms)
    for (let i = 0; i < this.scenery.length; i++) {
      const s = this.scenery[i];
      const t = clock + s.phase;
      const { obj, restPos, restRot, restScale } = s;
      switch (s.motion) {
        case 'windmill': {
          if (s.spinVec) {
            obj.quaternion.copy(s.restQuat).multiply(this.tmpQuat.setFromAxisAngle(s.spinVec, clock * 1.35));
          } else {
            const ax = s.spinAxis ?? 'z';
            if (ax === 'x') obj.rotation.x = restRot.x + clock * 1.45;
            else if (ax === 'y') obj.rotation.y = restRot.y + clock * 1.45;
            else obj.rotation.z = restRot.z + clock * 1.45;
          }
          break;
        }
        case 'wheel': {
          const ax = s.spinAxis ?? 'x';
          if (ax === 'x') obj.rotation.x = restRot.x + clock * 0.9;
          else if (ax === 'y') obj.rotation.y = restRot.y + clock * 0.9;
          else obj.rotation.z = restRot.z + clock * 0.9;
          break;
        }
        case 'flag':
          if (s.isSubtle) {
            obj.rotation.z = restRot.z + Math.sin(t * 2.8) * 0.025;
            obj.position.y = restPos.y + Math.cos(t * 3.2) * 0.12;
          } else {
            obj.rotation.y = restRot.y + Math.sin(t * 3.1) * 0.14;
            obj.rotation.z = restRot.z + Math.cos(t * 2.4) * 0.07;
          }
          break;
        case 'tent': {
          const billow = 1 + Math.sin(t * 2.5) * 0.018;
          obj.scale.set(restScale.x, restScale.y * billow, restScale.z);
          break;
        }
        case 'boat':
          obj.position.y = restPos.y + Math.sin(t * 1.45) * 0.28;
          obj.rotation.x = restRot.x + Math.sin(t * 1.15) * 0.028;
          obj.rotation.z = restRot.z + Math.cos(t * 1.65) * 0.036;
          break;
        case 'cloud':
          obj.position.y = restPos.y + Math.sin(t * 0.75) * 0.55;
          obj.position.x = restPos.x + Math.cos(t * 0.42) * 1.1;
          break;
        case 'tree':
          if (restPos.lengthSq() > 0.01) {
            obj.rotation.z = restRot.z + Math.sin(t * 1.6) * 0.026;
            obj.rotation.x = restRot.x + Math.cos(t * 1.25) * 0.018;
          } else {
            obj.position.y = restPos.y + Math.sin(t * 1.5) * 0.08;
          }
          break;
        case 'flame': {
          const fl = 1 + Math.sin(t * 11.5) * 0.11 + Math.cos(t * 17.3) * 0.06;
          obj.scale.set(restScale.x * (1 + (fl - 1) * 0.45), restScale.y * fl, restScale.z * (1 + (fl - 1) * 0.45));
          if (restPos.lengthSq() > 0.01) obj.rotation.y = restRot.y + Math.sin(t * 6.2) * 0.12;
          break;
        }
        case 'bounce': {
          let nearBounce = false;
          if (restPos.lengthSq() > 0.01) {
            for (let ki = 0; ki < karts.length; ki++) {
              const dx = karts[ki].pos.x - restPos.x;
              const dz = karts[ki].pos.z - restPos.z;
              if (dx * dx + dz * dz < 110) {
                nearBounce = true;
                break;
              }
            }
          }
          const freq = nearBounce ? 6.5 : 2.8;
          const amp = nearBounce ? 0.18 : 0.08;
          const sy = 1 + Math.sin(t * freq) * amp;
          const sxz = 1 / Math.sqrt(Math.max(0.7, sy));
          obj.scale.set(restScale.x * sxz, restScale.y * sy, restScale.z * sxz);
          break;
        }
        case 'float_plat':
          obj.position.y = restPos.y + Math.sin(t * 1.9) * 0.24;
          break;
        case 'hammer':
          if (restPos.lengthSq() > 0.01) {
            obj.rotation.x = restRot.x + Math.sin(t * 4.4) * 0.34;
          } else {
            obj.position.y = restPos.y + Math.abs(Math.sin(t * 4.4)) * 0.25;
          }
          break;
        case 'crowd':
          obj.position.y = restPos.y + Math.abs(Math.sin(t * 5.2)) * 0.22;
          break;
        case 'bird':
          obj.position.y = restPos.y + Math.sin(t * 2.2) * 0.75;
          obj.position.x = restPos.x + Math.sin(t * 0.8) * 1.4;
          obj.rotation.y = restRot.y + Math.cos(t * 0.8) * 0.25;
          break;
        case 'lamp_sway':
          obj.rotation.z = restRot.z + Math.sin(t * 1.8) * 0.07;
          break;
        case 'beacon': {
          const pulse = 0.5 + 0.5 * Math.sin(t * 5.5);
          obj.scale.setScalar(1 + pulse * 0.08);
          if (s.emissiveMats) {
            for (const em of s.emissiveMats) em.mat.opacity = em.baseOpacity * (0.55 + pulse * 0.45);
          }
          break;
        }
        case 'mascot': {
          const cheer = Math.sin(t * 2.6);
          obj.rotation.z = restRot.z + cheer * 0.028;
          const sy = 1 + Math.abs(Math.cos(t * 2.6)) * 0.015;
          obj.scale.set(restScale.x, restScale.y * sy, restScale.z);
          break;
        }
        case 'fish':
          obj.position.y = restPos.y + Math.sin(t * 1.2) * 0.35;
          obj.position.x = restPos.x + Math.cos(t * 0.65) * 0.45;
          break;
        case 'bubbles': {
          const cyc = (t * 0.55) % 1;
          obj.position.y = restPos.y + cyc * 1.4;
          break;
        }
        case 'tentacle': {
          obj.rotation.z = restRot.z + Math.sin(t * 1.35) * 0.085 + Math.cos(t * 2.15) * 0.028;
          obj.rotation.x = restRot.x + Math.cos(t * 1.1) * 0.055;
          obj.scale.set(restScale.x, restScale.y * (1 + Math.sin(t * 1.8) * 0.03), restScale.z);
          break;
        }
        case 'halo': {
          const glow = 0.65 + 0.35 * Math.sin(t * 2.4);
          if (s.canScale) {
            const breath = 1 + 0.035 * Math.sin(t * 2.4);
            obj.scale.set(restScale.x * breath, restScale.y * breath, restScale.z * breath);
          } else if (s.isSubtle) {
            obj.position.y = restPos.y + Math.sin(t * 2.4) * 0.25;
          }
          if (s.emissiveMats) {
            for (const em of s.emissiveMats) em.mat.opacity = em.baseOpacity * glow;
          }
          break;
        }
      }
    }
  }

  public reset(): void {
    this.nativeSharkStart = -Infinity;
    this.nativeSharkActive = false;
    if (this.sharkWarning) this.sharkWarning.visible = false;
    const mirror = Math.sign(this.visualScene.scale.x) || 1;
    for (const actor of this.creatures) {
      const { node, npc, rest } = actor;
      actor.hitCooldown = 0;
      actor.attackElapsed = 0;
      actor.ambushCooldown = 0;
      actor.attackCommitTimer = 0;
      actor.tentacleRise = undefined;
      actor.lockOnTimer = 0;
      if (actor.lockRing) actor.lockRing.visible = false;
      actor.chasing = false;
      actor.horseLeap = undefined;
      actor.velocity.set(0, 0, 0);
      actor.effort = 0;
      actor.heading = actor.baseYaw;
      actor.gait = actor.npcIndex;
      npc.pos[0] = rest.x;
      npc.pos[1] = rest.y;
      npc.pos[2] = rest.z;
      actor.scenicContact.copy(rest).setY(rest.y - (npc.placementHeightOffset ?? 0));
      this.tmpLocal.copy(rest);
      node.position.copy(this.visualScene.worldToLocal(this.tmpLocal));
      node.rotation.x = npc.pitch ?? 0;
      node.rotation.y = actor.baseYaw;
      node.rotation.z = (npc.roll ?? 0) * mirror;
      for (const joint of actor.joints) joint.bone.quaternion.copy(joint.rest);
      if (actor.mixer) {
        if (npc.kind === 'mole' && actor.actions.attack) {
          actor.actions.attack.reset();
          actor.actions.attack.enabled = true;
          actor.actions.attack.paused = true;
          actor.actions.attack.time = 0;
          actor.actions.attack.play();
          actor.currentState = 'attack';
          actor.action = actor.actions.attack;
          actor.mixer.update(0);
        } else {
          this.setCreatureState(actor, 'idle');
          actor.mixer.update((actor.npcIndex * 0.37) % 1.2);
          this.placeFeet(actor, 1);
        }
      }
      node.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.tollgates.length; i++) {
      const g = this.tollgates[i];
      g.currentAngle = 0;
      g.armNode.position.copy(g.restLocalPos);
      g.armNode.quaternion.copy(g.restLocalQuat);
      g.armNode.updateMatrixWorld(true);
      if (g.signal) {
        g.signal.red.visible = true;
        g.signal.green.visible = false;
      }
    }
    for (const claw of this.claws) {
      claw.kartCooldowns.clear();
      claw.previousPincerTime = -Infinity;
      claw.swingTick = 0;
      claw.upperAngle = 0;
      claw.lowerAngle = 0;
      claw.upperVelocity = 0;
      claw.lowerVelocity = 0;
      claw.pivot.rotation.set(0, 0, 0);
      claw.lowerPivot.rotation.set(0, 0, 0);
    }
    for (const s of this.scenery) {
      s.obj.position.copy(s.restPos);
      s.obj.rotation.copy(s.restRot);
      s.obj.quaternion.copy(s.restQuat);
      s.obj.scale.copy(s.restScale);
      if (s.emissiveMats) {
        for (const em of s.emissiveMats) em.mat.opacity = em.baseOpacity;
      }
    }
  }

  public dispose(): void {
    this.sharkWarning?.material.dispose();
    this.sharkWarning?.removeFromParent();
    this.lockRingGeo.dispose();
    for (const actor of this.creatures) {
      const { node, npc, rest } = actor;
      if (actor.lockRing) {
        actor.lockRing.material.dispose();
        actor.lockRing.removeFromParent();
      }
      if (actor.mixer) {
        actor.mixer.stopAllAction();
        actor.mixer.uncacheRoot(actor.animRoot);
      }
      if (actor.grounding?.clips.size) actor.animRoot.position.y = actor.grounding.rest;
      node.position.copy(this.visualScene.worldToLocal(rest.clone()));
      node.rotation.x = npc.pitch ?? 0;
      node.rotation.y = actor.baseYaw;
      node.rotation.z = (npc.roll ?? 0) * Math.sign(this.visualScene.scale.x);
      npc.pos = rest.toArray();
      for (const joint of actor.joints) joint.bone.quaternion.copy(joint.rest);
      node.updateMatrixWorld(true);
    }
    for (let i = 0; i < this.tollgates.length; i++) {
      const g = this.tollgates[i];
      g.armNode.position.copy(g.restLocalPos);
      g.armNode.quaternion.copy(g.restLocalQuat);
      g.armNode.updateMatrixWorld(true);
      if (g.signal) {
        g.signal.red.visible = true;
        g.signal.green.visible = false;
      }
    }
    this.creatures.length = 0;
    this.tollgates.length = 0;
    for (const claw of this.claws) {
      claw.origMesh.geometry = claw.origGeom;
      claw.railGeom.dispose();
      claw.clawGeom.dispose();
      claw.lowerGeom.dispose();
      claw.pivot.removeFromParent();
    }
    this.claws.length = 0;
    for (const s of this.scenery) {
      // Geometry and position both change when a world-space mesh gets a
      // temporary local pivot. Restore the pair before the track is reused.
      s.obj.position.copy(s.pivot?.originalPosition ?? s.restPos);
      s.obj.rotation.copy(s.restRot);
      s.obj.quaternion.copy(s.restQuat);
      s.obj.scale.copy(s.restScale);
      if (s.pivot && s.obj instanceof THREE.Mesh) {
        s.obj.geometry = s.pivot.originalGeometry;
        s.pivot.temporaryGeometry.dispose();
      }
      s.obj.updateMatrix();
      if (s.emissiveMats) {
        for (const em of s.emissiveMats) em.mat.opacity = em.baseOpacity;
      }
    }
    this.scenery.length = 0;
  }
}
/*! nk-origin:NyxKy */
