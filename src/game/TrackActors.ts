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
  dog:             { archetype: 'chaser',   span: 4.5,  speed: 3.4, chaseSpeed: 16.8, aggroRange: 38, leashRange: 44, attackRange: 6.5, stride: 2.0,  lift: 0.12, hover: 0 },
  robber:          { archetype: 'chaser',   span: 4.2,  speed: 3.2, chaseSpeed: 14.2, aggroRange: 30, leashRange: 36, attackRange: 6.0, stride: 2.2,  lift: 0.1,  hover: 0 },
  ghost:           { archetype: 'chaser',   span: 5.0,  speed: 3.3, chaseSpeed: 14.5, aggroRange: 32, leashRange: 38, attackRange: 6.0, stride: 1.6,  lift: 0.25, hover: 0.4 },
  pirate:          { archetype: 'chaser',   span: 4.0,  speed: 3.2, chaseSpeed: 14.6, aggroRange: 30, leashRange: 36, attackRange: 6.2, stride: 2.2,  lift: 0.1,  hover: 0 },
  robot:           { archetype: 'chaser',   span: 4.8,  speed: 3.0, chaseSpeed: 14.8, aggroRange: 32, leashRange: 38, attackRange: 6.8, stride: 1.6,  lift: 0.18, hover: 0.2 },
  cow:             { archetype: 'herder',   span: 4.4,  speed: 2.0, chaseSpeed: 5.4,  aggroRange: 20, leashRange: 22, attackRange: 5.0, stride: 2.2,  lift: 0.08, hover: 0 },
  horse:           { archetype: 'herder',   span: 5.2,  speed: 2.8, chaseSpeed: 7.5,  aggroRange: 22, leashRange: 26, attackRange: 5.5, stride: 2.3,  lift: 0.1,  hover: 0 },
  bear:            { archetype: 'herder',   span: 4.8,  speed: 2.3, chaseSpeed: 6.8,  aggroRange: 20, leashRange: 24, attackRange: 5.2, stride: 1.7,  lift: 0.12, hover: 0 },
  seal:            { archetype: 'herder',   span: 4.5,  speed: 2.4, chaseSpeed: 5.5,  aggroRange: 18, leashRange: 22, attackRange: 4.8, stride: 2.0,  lift: 0.14, hover: 0 },
  rock:            { archetype: 'herder',   span: 4.0,  speed: 2.9, chaseSpeed: 7.2,  aggroRange: 22, leashRange: 26, attackRange: 5.5, stride: 2.4,  lift: 0.1,  hover: 0 },
  qiqi:            { archetype: 'herder',   span: 4.1,  speed: 2.5, chaseSpeed: 6.5,  aggroRange: 20, leashRange: 24, attackRange: 5.0, stride: 2.4,  lift: 0.3,  hover: 0 },
  plant:           { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 24, leashRange: 24, attackRange: 11.5, stride: 1.0, lift: 0.0,  hover: 0 },
  mole:            { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 24, leashRange: 24, attackRange: 12.0, stride: 1.0, lift: 0.0,  hover: 0 },
  stone_man:       { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 24, leashRange: 24, attackRange: 11.0, stride: 1.0, lift: 0.0,  hover: 0 },
  remains_monster: { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 26, leashRange: 26, attackRange: 14.0, stride: 1.0, lift: 0.0,  hover: 0 },
  octopus:         { archetype: 'ambusher', span: 0.0,  speed: 0.0, chaseSpeed: 0.0,  aggroRange: 30, leashRange: 30, attackRange: 16.0, stride: 1.0, lift: 0.0,  hover: 0 },
  pterosaur:       { archetype: 'aerial',   span: 16.0, speed: 8.5, chaseSpeed: 11.5, aggroRange: 38, leashRange: 44, attackRange: 16.0, stride: 1.2, lift: 1.3,  hover: 2.4 },
  shark:           { archetype: 'water',    span: 7.5,  speed: 4.5, chaseSpeed: 4.5,  aggroRange: 26, leashRange: 26, attackRange: 10.0, stride: 1.0, lift: 0.4,  hover: 0 },
};

interface BoundCreature {
  npcIndex: number;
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
  hitCooldown: number;
  ambushCooldown: number;
  chasing: boolean;
  moleJumpDuration: number;
  groundCheckTimer: number;
  skippedAnimDt: number;
  horseLeap?: { from: THREE.Vector3; to: THREE.Vector3; elapsed: number; height: number };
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
  const side = x < -0.02 ? Math.PI : 0;
  if (kind === 'pterosaur' && /^bone0[12]/.test(name)) {
    return { amplitude: name.includes('01') ? 0.39 : 0.18, phase: side, axis: roll };
  }
  if (kind === 'seal') {
    if (/^bone0[12]$/.test(name)) return { amplitude: 0.11, phase: 0.65, axis: pitch };
    if (/^bone(07|08|09|10)a?$/.test(name)) return { amplitude: 0.22, phase: side, axis: roll };
    if (/^bone0[36]$/.test(name)) return { amplitude: 0.11, phase: Math.PI, axis: pitch };
  }
  if (kind === 'plant' && /^bone\d+$/.test(name)) {
    return { amplitude: 0.14, phase: Math.atan2(x, z), axis: roll };
  }
  if (/head|neck|spine[12]?$/.test(name)) {
    return { amplitude: /head|neck/.test(name) ? 0.12 : 0.05, phase: 0.7, axis: yaw };
  }
  if (/upperarm|thigh|(?:front|back).*leg_01|_foot|_hand/.test(name)) {
    const back = /thigh|back/.test(name);
    return { amplitude: /upperarm|thigh|leg_01/.test(name) ? 0.24 : 0.14, phase: side + (back ? Math.PI : 0), axis: pitch };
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
  neutralPincerY: number;
  previousPincer: THREE.Vector3;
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
const CLAW_HIT_RADIUS = 3.25;
const CLAW_HIT_HEIGHT = 3.35;

function clawBlocksRecovery(claw: FactoryClaw, pos: THREE.Vector3): boolean {
  const dx = pos.x - claw.anchorWorld.x, dz = pos.z - claw.anchorWorld.z;
  const along = dx * claw.axisWorld.x + dz * claw.axisWorld.z;
  const across = dx * claw.axisWorld.z - dz * claw.axisWorld.x;
  const outsideRail = along - THREE.MathUtils.clamp(along, claw.travelMin, claw.travelMax);
  return Math.abs(pos.y + 0.75 - claw.neutralPincerY) < CLAW_HIT_HEIGHT + 1 &&
    Math.hypot(across, outsideRail) < CLAW_HIT_RADIUS + 3.5;
}

function clawSweepHits(claw: FactoryClaw, pincer: THREE.Vector3, kart: KartEntity, clock: number): boolean {
  const previous = Math.abs(clock - claw.previousPincerTime) < 0.18 ? claw.previousPincer : pincer;
  const yScale = CLAW_HIT_RADIUS / CLAW_HIT_HEIGHT;
  const dx = pincer.x - previous.x, dy = (pincer.y - previous.y) * yScale, dz = pincer.z - previous.z;
  const x = kart.pos.x - previous.x, y = (kart.pos.y + 0.75 - previous.y) * yScale, z = kart.pos.z - previous.z;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  const t = lengthSq > 0 ? THREE.MathUtils.clamp((x * dx + y * dy + z * dz) / lengthSq, 0, 1) : 0;
  return (x - dx * t) ** 2 + (y - dy * t) ** 2 + (z - dz * t) ** 2 < CLAW_HIT_RADIUS ** 2;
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

export class TrackActors {
  private creatures: BoundCreature[] = [];
  private tollgates: TollgateArm[] = [];
  private claws: FactoryClaw[] = [];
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
  }

  private bindCreatures(): void {
    for (const [index, npc] of (this.meta.stunNpcs ?? []).entries()) {
      const node = this.visualScene.getObjectByName(`track-creature-${index}`);
      if (!node) continue;

      const clips = (node.userData.clips as THREE.AnimationClip[] | undefined) ?? [];
      const animRoot = (node.userData.animRoot as THREE.Object3D | undefined) ?? node;
      let mixer: THREE.AnimationMixer | null = null;
      const actions: Partial<Record<CreatureState, THREE.AnimationAction>> = {};
      let moleJumpDuration = 1.0;
      if (clips.length > 0) {
        mixer = new THREE.AnimationMixer(animRoot);
        const idle = findClipAction(mixer, clips, ['idle', 'pirate_idle', 'stoneman_idle', 'take 001', 'walk']);
        const walk = findClipAction(mixer, clips, ['walk', 'walk01']);
        const run = findClipAction(mixer, clips, ['run', 'walk01', 'walk']);
        const attack = findClipAction(
          mixer,
          clips,
          ['attack', 'atk', 'pirate_atk', 'jump', 'transformation'],
          npc.kind === 'mole',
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

      const creature: BoundCreature = {
        npcIndex: index,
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
        hitCooldown: 0,
        ambushCooldown: 0,
        chasing: false,
        moleJumpDuration,
        groundCheckTimer: 0,
        skippedAnimDt: 0,
      };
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
    if (!nextAction) return;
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
      neutralPincerY,
      previousPincer: new THREE.Vector3(),
      previousPincerTime: -Infinity,
      kartCooldowns: new Map(),
    });
  }

  public getDynamicNodes(): THREE.Object3D[] {
    const nodes: THREE.Object3D[] = [];
    for (const c of this.creatures) nodes.push(c.node);
    for (const g of this.tollgates) {
      nodes.push(g.armNode);
      if (g.signal) nodes.push(g.signal.red, g.signal.green);
    }
    for (const claw of this.claws) nodes.push(claw.pivot);
    return nodes;
  }

  public blocksClawRecoveryAt(pos: THREE.Vector3): boolean {
    return this.claws.some(claw => clawBlocksRecovery(claw, pos));
  }

  public update(clock: number, karts: KartEntity[], dt: number, canMove = true): void {
    const deck = this.visualScene.userData.placementDeckTexture;
    if (deck instanceof THREE.CanvasTexture) animateSolidRampTexture(deck, clock);
    const mirror = this.visualScene.scale.x < 0 ? -1 : 1;

    for (const actor of this.creatures) {
      const { npc, rest, movement, patrol, velocity } = actor;
      if (actor.hitCooldown > 0) actor.hitCooldown = Math.max(0, actor.hitCooldown - dt);
      if (actor.ambushCooldown > 0) actor.ambushCooldown = Math.max(0, actor.ambushCooldown - dt);
      if (actor.horseLeap) {
        this.advanceHorseLeap(actor, dt);
        continue;
      }

      // Find nearest active kart in horizontal + vertical tracking window
      let nearestKart: KartEntity | undefined;
      let nearestDistSq = Infinity;
      const verticalWindow = npc.kind === 'horse' ? HORSE_AIR_REACH :
        movement.archetype === 'ambusher' || movement.archetype === 'aerial' ? 16 : 6.0;
      for (let i = 0; i < karts.length; i++) {
        const k = karts[i];
        if (k.finished || k.respawnBlinkTimer > 0) continue;
        if (Math.abs(k.pos.y - rest.y) > verticalWindow) continue;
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
        if (!nearestKart || actor.hitCooldown > 0 || nearestDistSq > leashSq) actor.chasing = false;
        else if (nearestDistSq <= aggroSq) actor.chasing = true;
      } else {
        actor.chasing = false;
      }
      const chasing = actor.chasing;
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
        desiredState = kartDist <= movement.attackRange ? 'attack' : 'idle';
        if (nearestKart && kartDist <= movement.aggroRange) {
          const wanted = Math.atan2((nearestKart.pos.x - npc.pos[0]) * mirror, nearestKart.pos.z - npc.pos[2]);
          const turn = Math.atan2(Math.sin(wanted - actor.heading), Math.cos(wanted - actor.heading));
          actor.heading += turn * (1 - Math.exp(-5.5 * dt));
        } else {
          const turn = Math.atan2(Math.sin(actor.baseYaw - actor.heading), Math.cos(actor.baseYaw - actor.heading));
          actor.heading += turn * (1 - Math.exp(-3.0 * dt));
        }
        actor.node.rotation.y = actor.heading;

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
      } else if (chasing && nearestKart) {
        this.target.copy(nearestKart.pos).addScaledVector(nearestKart.vel, 0.25);
        const curDist = Math.hypot(nearestKart.pos.x - npc.pos[0], nearestKart.pos.z - npc.pos[2]);
        desiredState = curDist <= movement.attackRange ? 'attack' : 'run';
      } else if (intercepting && nearestKart) {
        this.target.copy(nearestKart.pos).addScaledVector(nearestKart.vel, 0.18);
        desiredState = 'walk';
      } else if (movement.span > 0) {
        const along = Math.sin(patrolTime) * movement.span;
        const across = Math.sin(patrolTime * 2 - 0.6) * movement.span * 0.48;
        this.target.x += patrol.x * along + patrol.z * across;
        this.target.z += patrol.z * along - patrol.x * across;
        desiredState = dragon && withinAggro ? 'attack' : 'walk';
      }

      if (movement.archetype !== 'ambusher' && actor.hitCooldown <= 0) {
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

        const hover = flying ? movement.hover + Math.sin(patrolTime * 2.9) * movement.lift : 0;
        if (waterPatrol || flying) {
          const ground = flying ? this.collision.raycastRoadColumn(this.tmpVec.x, this.tmpVec.z, rest.y - 8, this.scratchGroundHit) : null;
          this.tmpVec.y = flying
            ? Math.max(rest.y + hover - movement.hover, ground?.hit ? ground.y + 8 : -Infinity)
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
        const aim = speed > 0.08 ? velocity : this.tmpLocal;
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
        const proceduralLift = actor.mixer ? 0 : (flying ? 0 : Math.pow(Math.abs(Math.sin(actor.gait)), 1.75) * movement.lift * actor.effort);

        this.tmpVec.y = y + proceduralLift;
        actor.node.position.copy(this.visualScene.worldToLocal(this.tmpVec));
        actor.node.rotation.y = actor.heading;
        const lean = flying ? Math.sin(turn) * -0.2 : 0;
        actor.node.rotation.z = THREE.MathUtils.lerp(actor.node.rotation.z, (npc.roll ?? 0) * mirror + lean, blend);

        if (!actor.mixer && nearestDistSq <= 105 * 105) {
          for (const { bone, rest: bind, axis, phase, amplitude, idle } of actor.joints) {
            const stride = Math.sin(actor.gait + phase) * amplitude * actor.effort;
            const breathing = idle ? Math.sin(clock * 2.15 + phase + actor.phase) * amplitude * 0.35 : 0;
            bone.quaternion.copy(bind).multiply(this.strideQuat.setFromAxisAngle(axis, stride + breathing));
          }
        }
        if (speed < 0.18 && !flying && !waterPatrol && desiredState === 'walk') desiredState = 'idle';
      }

      if (actor.mixer) {
        if (nearestDistSq > 105 * 105) {
          actor.skippedAnimDt = Math.min(0.25, actor.skippedAnimDt + dt);
          continue;
        }
        if (npc.kind !== 'mole' || actor.hitCooldown > 0) {
          this.setCreatureState(actor, desiredState);
        }
        const speedMul = desiredState === 'run' ? 1.25 : desiredState === 'walk' ? 0.68 + actor.effort * 0.43 : 1.0;
        const stepDt = dt + actor.skippedAnimDt;
        actor.skippedAnimDt = 0;
        actor.mixer.update(stepDt * speedMul);
        this.placeFeet(actor, 1 - Math.exp(-36 * stepDt));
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

      const targetAngle = anyNear ? TOLLGATE_LIFT_RAD : 0;
      gate.currentAngle += (targetAngle - gate.currentAngle) * blend;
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

      if (canMove) {
        for (const k of karts) {
          if (k.controlType === 'remote' || k.finished || k.invincibleTimer > 0 || k.scaleBigTimer > 0 ||
              k.spinoutTimer > 0 || k.respawnBlinkTimer > 0 || claw.kartCooldowns.has(k.id)) continue;
          if (clawSweepHits(claw, this.tmpVec, k, clock)) {
            k.startClawFall(pos => this.blocksClawRecoveryAt(pos));
            claw.kartCooldowns.set(k.id, 0.75);
          }
        }
      }
      claw.previousPincer.copy(this.tmpVec);
      claw.previousPincerTime = clock;
    }
  }

  public reset(): void {
    const mirror = Math.sign(this.visualScene.scale.x) || 1;
    for (const actor of this.creatures) {
      const { node, npc, rest } = actor;
      actor.hitCooldown = 0;
      actor.ambushCooldown = 0;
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
  }

  public dispose(): void {
    for (const actor of this.creatures) {
      const { node, npc, rest } = actor;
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
  }
}
