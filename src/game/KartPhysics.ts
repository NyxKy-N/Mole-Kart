/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';
import {
  PROP_ORDER,
  normalizeAccessories,
  type AssembledKart,
  type CarAccessoriesConfig,
  type CarInfo,
  type CharacterInfo,
  type ControlMode,
  type HandlingPreset,
  type KartInput,
  type NetCompactKartTuple,
  type NetKartState,
  type PropType,
  type RacerControlType,
  type SurfaceType,
} from '../types';
import type { AudioManager } from './AudioManager';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision, GroundHit } from './TrackCollision';
import { resolveCenteredTrackRecovery, type RecoveryHazard } from './TrackRecovery';

export type { KartInput };

type RecoveryPosition = { pos: THREE.Vector3 };
type RecoverySample = RecoveryPosition & { time: number; onTrack: boolean };

const RECOVERY_SAMPLE_INTERVAL = 1;
const RECOVERY_WINDOW = 5;

export function wrapAngleRad(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const m = (angle + Math.PI) % (Math.PI * 2);
  return m < 0 ? m + Math.PI : m - Math.PI;
}

const _tmpFwd = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _tmpOrthoFwd = new THREE.Vector3();
const _tmpRotMat = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpAxisZ = new THREE.Vector3(0, 0, 1);

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const wrapRad = (a: number) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;

function aimedLaunchLift(heightDelta: number, flightTime: number, maxLift = 37): number {
  // Aim slightly above the contact surface when the front wheels reach the landing point.
  return THREE.MathUtils.clamp((heightDelta + 0.9) / flightTime + 14 * flightTime + 0.23, 1.5, maxLift);
}

export function applyCarAccessories(car: CarInfo, rawAcc?: CarAccessoriesConfig, carLevel = 1): CarInfo {
  const isMk2 = car.edition === 'mk2' || Boolean(car.evo);
  const levelBonus = isMk2 || !Number.isFinite(carLevel) ? 0 : THREE.MathUtils.clamp(Math.floor(carLevel) - 1, 0, 3);
  const acc = normalizeAccessories(rawAcc);
  if (!levelBonus && !Object.values(acc).some(Boolean)) {
    return car;
  }
  const st = car.stats;
  const speedBonus = [0, 0.5, 1.0, 1.6][acc.engine] + levelBonus * .65;
  const torqueMult = [1, 1.04, 1.08, 1.12][acc.engine] + levelBonus * .025;
  const nitroSpdBonus = [0, 0.4, 0.9, 1.5][acc.nitro];
  const nitroTimeBonus = [0, 0.08, 0.16, 0.25][acc.nitro];
  const hangSteerMult = [1, 1.05, 1.1, 1.15][acc.hang];
  const wheelMaxBonus = [0, 0.4, 0.8, 1.2][acc.wheel];
  const bodyMassBonus = [0, 120, 240, 380][acc.body];
  return {
    ...car,
    stats: {
      ...st,
      mass: st.mass + bodyMassBonus,
      maxSpeed: +(st.maxSpeed + speedBonus).toFixed(2),
      shiftMaxSpeed: +(st.shiftMaxSpeed + speedBonus * 0.7 + wheelMaxBonus).toFixed(2),
      shiftBoostSpeed0: +(st.shiftBoostSpeed0 + nitroSpdBonus).toFixed(2),
      shiftBoostSpeed1: +(st.shiftBoostSpeed1 + nitroSpdBonus * 1.15).toFixed(2),
      shiftBoostTime0: +(st.shiftBoostTime0 + nitroTimeBonus).toFixed(2),
      shiftBoostTime1: +(st.shiftBoostTime1 + nitroTimeBonus * 1.2).toFixed(2),
      shiftBoostSmallTime: +(st.shiftBoostSmallTime + nitroTimeBonus * 0.8).toFixed(2),
      shiftBoostBigTime: +(st.shiftBoostBigTime + nitroTimeBonus * 1.3).toFixed(2),
      shiftMaxSteer: +(st.shiftMaxSteer * hangSteerMult).toFixed(2),
      shiftStiffnessFactor: +(st.shiftStiffnessFactor * hangSteerMult).toFixed(2),
      steering: st.steering.map(([s, spd]) => [+(s * hangSteerMult).toFixed(4), spd] as [number, number]),
      motorForward: st.motorForward.map(([t, rpm]) => [Math.round(t * torqueMult), rpm] as [number, number]),
    },
  };
}

function massHandlingRatio(mass: number): number {
  return Math.max(0, Math.min(1, ((mass || 2600) - 2000) / 2000));
}

function roadGripAt(speed: number, massRatio: number): number {
  const speedRatio = Math.min(1, Math.max(0, (Math.abs(speed) - 10) / 26));
  return 10.6 - speedRatio * (3.5 + 0.8 * massRatio);
}

export function getKartComparison(car: CarInfo) {
  const stats = car.stats;
  const mass = massHandlingRatio(stats.mass);
  return {
    speed: stats.maxSpeed * 4.2,
    acceleration: 24 - 2.5 * mass,
    grip: roadGripAt(20, mass),
    drift: stats.shiftBoostSmallTime * .72,
    driftSpeed: stats.shiftBoostSpeed1 * 4.2,
  };
}

export class KartEntity {
  public id: number;
  public isPlayer: boolean;
  public controlType: RacerControlType = 'ai';
  public peerId: string | null = null;
  public nickname: string;
  public character: CharacterInfo;
  public car: CarInfo;
  public visual: AssembledKart;
  public controlMode: ControlMode = 'manual';
  public handlingPreset: HandlingPreset = 'classic';
  public draggingProp: 'banana' | 'green_shell' | null = null;
  public slipstreamTimer = 0;
  public slipstreamActive = false;
  public airTrickTimer = 0;
  public airTrickBuffer = 0;

  public pos = new THREE.Vector3();
  public vel = new THREE.Vector3();
  public yaw = 0; // 0 => +Z forward = (sin(yaw), 0, cos(yaw))
  public groundNormal = new THREE.Vector3(0, 1, 0);
  public surface: SurfaceType = 'road';
  public presentationThrottle = 0;
  public waterFallCount = 0;
  public iceGrip = 0;
  public grounded = true;

  public forwardSpeed = 0;
  public wheelSpin = 0;
  public steerVisual = 0;
  public hopOffset = 0;
  public hopVy = 0;

  // Drift & Boost
  public drifting = false;
  public driftDir = 0; // +1 left, -1 right
  public driftBlend = 0; // -1..+1 continuous drift weight for smooth S-curves
  public driftTime = 0;
  public driftBoostCount = 0;
  public boostCount = 0;
  public jumpPadCount = 0;
  public wallContactCount = 0;
  public completedAirTricks = 0;
  public driftExitDistance = 0;
  public propHitsLanded = 0;
  public onCannonLaunch?: (pos: THREE.Vector3) => void;

  public get driftAngleDeg(): number {
    return Math.abs(this.driftSlideAngle) * 180 / Math.PI;
  }
  public driftLevel = 0; // 0, 1 (blue), 2 (orange)
  get driftCharge(): number {
    if (!this.drifting) return 0;
    const required = Math.max(0.01, this.car.stats.shiftBoostBigTime * 0.72);
    if (this.controlType === 'remote') return this.driftLevel === 2 ? 1 : this.driftLevel === 1 ? 0.55 : 0.12;
    return Math.min(1, this.driftTime / required);
  }
  public boostTimer = 0;
  public boostTargetSpeed = 0;
  private padAcceleration?: number;

  // Status effects (FStateMachine)
  public spinoutTimer = 0;
  private clawFall?: { elapsed: number; avoid: RecoveryHazard };
  private clawBlackoutHold = 0;
  public clawFade = 0;
  public npcStunTimer = 0;
  public launchTimer = 0;
  public invincibleTimer = 0;
  public scaleBigTimer = 0;
  public scaleSmallTimer = 0;
  public scaleFlatTimer = 0;
  public thunderCloudTimer = 0;
  public inkedTimer = 0;
  public autopilotTimer = 0;
  public respawnBlinkTimer = 0;

  // AI rubber-banding multipliers
  public aiSpeedMul = 1.0;
  public aiTurnMul = 1.0;

  // Items
  public heldProp: PropType = 'NONE';
  public heldCount = 0;
  public rouletteTimer = 0;
  public rouletteDisplayProp: PropType = 'NONE';
  public goldenMushroomTimer = 0;

  // Lap & Race Progress
  public lap = 1;
  public currentEdge = 0;
  public trackS = 0;
  public totalProgress = 0;
  public passedHalf = false;
  public passedLate = false;
  private driverAnimAccum = 0;
  private driverAnimParity = false;
  public wrongWay = false;
  public rank = 1;
  public finished = false;
  public finishTime = 0;
  public outOfBoundsTimer = 0;

  public prevPos = new THREE.Vector3();
  public prevYaw = 0;
  public prevHopOffset = 0;
  public prevGroundNormal = new THREE.Vector3(0, 1, 0);
  public renderPos = new THREE.Vector3();
  public renderYaw = 0;
  public renderHopOffset = 0;
  public renderGroundNormal = new THREE.Vector3(0, 1, 0);
  public justRespawned = false;
  public recoveryCount = 0;
  public renderPoseRevision = 0;
  public readonly lastRecoveryOrigin = new THREE.Vector3();

  private lastRecoverPos = new THREE.Vector3();
  private lastSafeSample?: RecoveryPosition;
  private recoverySamples: RecoverySample[] = [];
  private recoveryTime = 0;
  private nextRecoverySample = 0;
  private boostPadCooldown = 0;
  private jumpPadCooldown = 0;
  private bouncePadCooldown = 0;
  private lastBouncePad = -1;
  private mushroomFlight = false;
  private flightGraceTimer = 0;
  private jumpPadFlight = false;
  private cannonFlight = false;
  private guidedJump?: {
    start: THREE.Vector3;
    landing: THREE.Vector3;
    arc: number;
    duration: number;
    elapsed: number;
    heading: number;
    steering: number;
  };
  private rearStartRemaining = 0;
  private static readonly REAR_START_DURATION = 1.65;

  public armRearGridStart(): void {
    this.rearStartRemaining = KartEntity.REAR_START_DURATION;
  }

  public hasRearGridAssist(): boolean {
    return this.rearStartRemaining > 0;
  }
  private prevDrift = false;
  private prevUseItem = false;
  public thunderTransferCooldown = 0;

  public get isInTransition(): boolean {
    return Boolean(this.clawFall || this.guidedJump);
  }
  private readonly subPrev = new THREE.Vector3();
  private readonly scratchGroundHit: { hit: boolean; y: number; surface: SurfaceType; normal: THREE.Vector3 } = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private readonly scratchSweepHit: GroundHit = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private readonly scratchMushroomHit: GroundHit & { point: THREE.Vector3 } = {
    hit: false,
    y: -999,
    surface: 'road',
    normal: new THREE.Vector3(0, 1, 0),
    point: new THREE.Vector3(),
  };
  private readonly scratchEdgeGroundHit: { hit: boolean; y: number; surface: SurfaceType; normal: THREE.Vector3 } = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private readonly scratchLookahead = { x: 0, z: 0, tangentX: 0, tangentZ: 0, maxSpeed: null as number | null };
  private driftSwitchTimer = 0;
  private driftHopBuffer = 0;
  private driftSlideAngle = 0;
  private smoothedTurnRate = 0;
  private autoDriftSteerTimer = 0;
  private slipstreamLingerTimer = 0;
  private airTrickPendingBoost = false;
  private driftExitTimer = 0;
  private driftExitDuration = 0.48;
  private driftExitDir = 0;
  private driftExitYawVel = 0;
  private accelPitchTarget = 0;
  private lateralSlipVisual = 0;
  private pitchVisual = 0;

  private remoteTargetPos = new THREE.Vector3();
  private remoteTargetYaw = 0;
  private remoteTargetHop = 0;
  private hasRemoteTarget = false;
  private remoteFrameTime = 0;
  private remoteInterval = 0.05;
  private remoteJitter = 0;
  private remoteFrames: { time: number; pos: THREE.Vector3; yaw: number; hop: number }[] = [];
  private readonly remotePredicted = new THREE.Vector3();
  private readonly remoteMotion = new THREE.Vector3();

  public onItemRequest?: (kart: KartEntity, throwDir?: -1 | 0 | 1) => void;

  constructor(
    id: number,
    isPlayer: boolean,
    character: CharacterInfo,
    visual: AssembledKart,
    controlType?: RacerControlType,
    nickname?: string,
    peerId: string | null = null,
    car?: CarInfo,
  ) {
    this.id = id;
    this.isPlayer = isPlayer;
    this.controlType = controlType ?? (isPlayer ? 'local' : 'ai');
    this.peerId = peerId;
    this.nickname = nickname ?? character.name;
    this.character = character;
    this.car = car ?? {
      id: character.carId,
      key: character.carKey,
      name: character.carName,
      stats: character.stats,
    };
    this.visual = visual;
  }

  reset(pos: THREE.Vector3, forward: THREE.Vector3): void {
    this.visual.driverAnimator.resetRace();
    this.pos.copy(pos);
    this.vel.set(0, 0, 0);
    this.yaw = Math.atan2(forward.x, forward.z);
    this.groundNormal.set(0, 1, 0);
    this.surface = 'road';
    this.presentationThrottle = 0;
    this.waterFallCount = 0;
    this.iceGrip = 0;
    this.grounded = true;
    this.forwardSpeed = 0;
    this.hopOffset = 0;
    this.hopVy = 0;
    this.drifting = false;
    this.driftDir = 0;
    this.driftBlend = 0;
    this.driftBoostCount = 0;
    this.boostCount = 0;
    this.jumpPadCount = 0;
    this.wallContactCount = 0;
    this.completedAirTricks = 0;
    this.driftExitDistance = 0;
    this.propHitsLanded = 0;
    this.driftTime = 0;
    this.driftLevel = 0;
    this.boostTimer = 0;
    this.boostTargetSpeed = 0;
    this.padAcceleration = undefined;
    this.spinoutTimer = 0;
    this.clawFall = undefined;
    this.clawBlackoutHold = 0;
    this.clawFade = 0;
    this.npcStunTimer = 0;
    this.launchTimer = 0;
    this.invincibleTimer = 0;
    this.scaleBigTimer = 0;
    this.scaleSmallTimer = 0;
    this.scaleFlatTimer = 0;
    this.thunderCloudTimer = 0;
    this.inkedTimer = 0;
    this.autopilotTimer = 0;
    this.respawnBlinkTimer = 0;
    this.boostPadCooldown = 0;
    this.jumpPadCooldown = 0;
    this.bouncePadCooldown = 0;
    this.lastBouncePad = -1;
    this.mushroomFlight = false;
    this.flightGraceTimer = 0;
    this.jumpPadFlight = false;
    this.cannonFlight = false;
    this.guidedJump = undefined;
    this.rearStartRemaining = 0;
    this.prevDrift = false;
    this.prevUseItem = false;
    this.thunderTransferCooldown = 0;
    this.currentEdge = 0;
    this.rouletteDisplayProp = 'NONE';
    this.aiSpeedMul = 1.0;
    this.aiTurnMul = 1.0;
    this.driftSwitchTimer = 0;
    this.driftHopBuffer = 0;
    this.driftSlideAngle = 0;
    this.smoothedTurnRate = 0;
    this.driftExitTimer = 0;
    this.driftExitDir = 0;
    this.driftExitYawVel = 0;
    this.accelPitchTarget = 0;
    this.lateralSlipVisual = 0;
    this.pitchVisual = 0;
    this.draggingProp = null;
    this.slipstreamTimer = 0;
    this.slipstreamActive = false;
    this.slipstreamLingerTimer = 0;
    this.airTrickTimer = 0;
    this.airTrickBuffer = 0;
    this.airTrickPendingBoost = false;
    this.autoDriftSteerTimer = 0;
    this.visual.chassisGroup.rotation.set(0, 0, 0);
    this.hasRemoteTarget = false;
    this.remoteFrames.length = 0;
    this.remoteFrameTime = 0;
    this.remoteInterval = 0.05;
    this.remoteJitter = 0;
    this.remoteTargetPos.copy(pos);
    this.remoteTargetYaw = this.yaw;
    this.remoteTargetHop = 0;
    this.justRespawned = false;
    this.recoveryCount = 0;
    this.renderPoseRevision++;
    this.prevPos.copy(pos);
    this.renderPos.copy(pos);
    this.prevYaw = this.yaw;
    this.renderYaw = this.yaw;
    this.prevHopOffset = 0;
    this.renderHopOffset = 0;
    this.prevGroundNormal.set(0, 1, 0);
    this.renderGroundNormal.set(0, 1, 0);
    this.heldProp = 'NONE';
    this.heldCount = 0;
    this.rouletteTimer = 0;
    this.goldenMushroomTimer = 0;
    this.lap = 1;
    this.trackS = 0;
    this.totalProgress = 0;
    this.passedHalf = false;
    this.passedLate = false;
    this.wrongWay = false;
    this.finished = false;
    this.finishTime = 0;
    this.outOfBoundsTimer = 0;
    this.resetRecoveryHistory();
    this.syncVisual(0, 1);
  }

  public resetRecoveryHistory(): void {
    this.recoverySamples.length = 0;
    this.recoveryTime = 0;
    this.nextRecoverySample = 0;
    this.lastSafeSample = undefined;
    if (this.grounded) {
      this.lastRecoverPos.copy(this.pos);
    }
  }

  public capturePrevState(): void {
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.prevHopOffset = this.hopOffset;
    this.prevGroundNormal.copy(this.groundNormal);
  }

  triggerBoost(duration: number, speedBonus = 8.0, padAcceleration?: number): void {
    this.boostCount++;
    const baseMax = this.car.stats.maxSpeed;
    if (this.boostTimer <= 0) this.boostTargetSpeed = 0;
    this.boostTimer = Math.max(this.boostTimer, duration);
    this.boostTargetSpeed = Math.max(this.boostTargetSpeed, baseMax + speedBonus);
    this.padAcceleration = padAcceleration;
    if (padAcceleration === undefined) this.forwardSpeed = Math.max(this.forwardSpeed, baseMax + speedBonus * 0.65);
  }

  cancelDrift(preserveExitInertia = false): void {
    this.drifting = false;
    this.driftDir = 0;
    this.driftTime = 0;
    this.driftLevel = 0;
    this.driftSwitchTimer = 0;
    this.autoDriftSteerTimer = 0;
    if (!preserveExitInertia) {
      this.driftExitTimer = 0;
      this.driftExitDir = 0;
      this.driftExitYawVel = 0;
    }
  }

  private interruptRampFlight(): boolean {
    if (!this.guidedJump && !this.jumpPadFlight) return false;
    this.guidedJump = undefined;
    this.jumpPadFlight = false;
    this.flightGraceTimer = 0;
    this.mushroomFlight = false;
    this.cannonFlight = false;
    this.airTrickBuffer = 0;
    this.airTrickPendingBoost = false;
    if (this.grounded) return false;
    this.vel.y = Math.min(this.vel.y, -7);
    this.jumpPadCooldown = Math.max(this.jumpPadCooldown, 0.6);
    return true;
  }

  triggerSpinout(duration = 1.2): void {
    if (this.invincibleTimer > 0 || this.scaleBigTimer > 0 || this.autopilotTimer > 0) return;
    this.interruptRampFlight();
    this.spinoutTimer = Math.max(this.spinoutTimer, duration);
    this.cancelDrift();
    this.airTrickBuffer = 0;
    this.airTrickPendingBoost = false;
    this.forwardSpeed *= 0.35;
  }

  /**
   * Brief pass-through dizzy stun triggered by creature/NPC obstacles (cows, bears, seals, sky soldiers, etc.).
   * Preserves enough forward speed to glide cleanly through the NPC instead of stalling against a solid wall.
   */
  triggerNpcStun(duration = 0.85): void {
    if (this.invincibleTimer > 0 || this.scaleBigTimer > 0 || this.autopilotTimer > 0) return;
    this.interruptRampFlight();
    this.npcStunTimer = Math.max(this.npcStunTimer, duration);
    this.spinoutTimer = Math.max(this.spinoutTimer, duration);
    this.cancelDrift();
    if (this.forwardSpeed > 10) {
      this.forwardSpeed = Math.max(11, this.forwardSpeed * 0.6);
    }
    if (this.grounded && this.hopOffset < 0.05) {
      this.hopVy = 3.6;
    }
  }

  triggerLaunch(duration = 1.4, vy = 11.0): void {
    if (this.invincibleTimer > 0 || this.scaleBigTimer > 0 || this.autopilotTimer > 0) return;
    const interruptedRamp = this.interruptRampFlight();
    this.launchTimer = Math.max(this.launchTimer, duration);
    this.spinoutTimer = Math.max(this.spinoutTimer, duration * 0.85);
    if (!interruptedRamp) this.vel.y = Math.max(this.vel.y, vy);
    this.grounded = false;
    this.cancelDrift();
    this.airTrickBuffer = 0;
    this.airTrickPendingBoost = false;
    this.forwardSpeed *= 0.25;
  }

  private sampleSteeringCurve(speedAbs: number): number {
    const pts = this.car.stats.steering;
    if (!pts || pts.length === 0) return 2.2;
    // pts[i] = [steerVal, speed]
    if (speedAbs <= pts[0][1]) return pts[0][0];
    for (let i = 1; i < pts.length; i++) {
      if (speedAbs <= pts[i][1]) {
        const t = (speedAbs - pts[i - 1][1]) / Math.max(0.01, pts[i][1] - pts[i - 1][1]);
        return pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]);
      }
    }
    return pts[pts.length - 1][0];
  }

  public updateSlipstream(dt: number, allKarts: KartEntity[]): void {
    if (this.finished || this.spinoutTimer > 0 || this.scaleFlatTimer > 0) {
      this.slipstreamTimer = 0;
      this.slipstreamLingerTimer = 0;
      this.slipstreamActive = false;
      return;
    }

    let inDraft = false;
    if (this.forwardSpeed > 12) {
      const myFwdX = Math.sin(this.yaw);
      const myFwdZ = Math.cos(this.yaw);
      for (let i = 0; i < allKarts.length; i++) {
        const other = allKarts[i];
        if (other.id === this.id || other.finished) continue;
        if (Math.abs(this.pos.y - other.pos.y) > 3.0) continue;

        const ofwdX = Math.sin(other.yaw);
        const ofwdZ = Math.cos(other.yaw);
        if (myFwdX * ofwdX + myFwdZ * ofwdZ < 0.5) continue;

        const dx = this.pos.x - other.pos.x;
        const dz = this.pos.z - other.pos.z;
        const behindDist = -(dx * ofwdX + dz * ofwdZ);
        if (behindDist < 1.5 || behindDist > 16.0) continue;

        const latDist = Math.abs(dx * -ofwdZ + dz * ofwdX);
        if (latDist <= 2.4) {
          inDraft = true;
          break;
        }
      }
    }

    if (inDraft) {
      this.slipstreamTimer += dt;
      if (this.slipstreamTimer >= 1.5) {
        this.slipstreamActive = true;
        this.slipstreamLingerTimer = 1.0;
      }
    } else {
      this.slipstreamTimer = Math.max(0, this.slipstreamTimer - dt * 2.0);
      if (this.slipstreamLingerTimer > 0) {
        this.slipstreamLingerTimer = Math.max(0, this.slipstreamLingerTimer - dt);
        if (this.slipstreamLingerTimer <= 0) {
          this.slipstreamActive = false;
        }
      } else {
        this.slipstreamActive = false;
      }
    }
  }

  public startClawFall(avoid: RecoveryHazard): void {
    if (this.clawFall) return;
    this.clawFall = { elapsed: 0, avoid };
    this.triggerSpinout(1.05);
    this.grounded = false;
    this.surface = 'air';
    this.vel.set(0, 0, 0);
    this.forwardSpeed = 0;
    this.guidedJump = undefined;
  }

  update(
    dt: number,
    input: KartInput,
    collision: TrackCollision,
    graph: RaceGraph,
    totalLaps: number,
    raceElapsed: number,
    audio: AudioManager,
    canMove: boolean,
    avoidRecovery?: RecoveryHazard,
  ): void {
    this.capturePrevState();
    this.presentationThrottle = canMove && !this.finished ? input.throttle : 0;
    if (this.clawFall) {
      const fall = this.clawFall;
      const fallStep = Math.min(dt, 1.05 - fall.elapsed);
      fall.elapsed += fallStep;
      this.clawFade = THREE.MathUtils.smoothstep(fall.elapsed, .24, .56);
      if (fall.elapsed > .48) this.pos.y -= fallStep * (5 + (fall.elapsed - .48) * 35);
      this.recordRecoveryPosition(dt, collision, fall.avoid);
      if (fall.elapsed >= 1.05) {
        this.respawnOnTrack(graph, collision, fall.avoid);
        if (!this.clawFall) this.clawBlackoutHold = .13;
      }
      return;
    }
    if (this.clawBlackoutHold > 0) this.clawBlackoutHold = Math.max(0, this.clawBlackoutHold - dt);
    else this.clawFade = Math.max(0, this.clawFade - dt * 3.4);
    if (this.boostPadCooldown > 0) this.boostPadCooldown -= dt;
    if (this.jumpPadCooldown > 0) this.jumpPadCooldown -= dt;
    if (this.bouncePadCooldown > 0) this.bouncePadCooldown -= dt;
    if (this.respawnBlinkTimer > 0) this.respawnBlinkTimer -= dt;
    if (this.thunderTransferCooldown > 0) this.thunderTransferCooldown = Math.max(0, this.thunderTransferCooldown - dt);

    // Tick status timers
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.spinoutTimer > 0) this.spinoutTimer = Math.max(0, this.spinoutTimer - dt);
    if (this.npcStunTimer > 0) this.npcStunTimer = Math.max(0, this.npcStunTimer - dt);
    if (this.driftExitTimer > 0) this.driftExitTimer = Math.max(0, this.driftExitTimer - dt);
    if (this.launchTimer > 0) this.launchTimer = Math.max(0, this.launchTimer - dt);
    if (this.invincibleTimer > 0) this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
    if (this.scaleBigTimer > 0) this.scaleBigTimer = Math.max(0, this.scaleBigTimer - dt);
    if (this.scaleSmallTimer > 0) this.scaleSmallTimer = Math.max(0, this.scaleSmallTimer - dt);
    if (this.scaleFlatTimer > 0) this.scaleFlatTimer = Math.max(0, this.scaleFlatTimer - dt);
    if (this.inkedTimer > 0) this.inkedTimer = Math.max(0, this.inkedTimer - dt);
    if (this.autopilotTimer > 0) this.autopilotTimer = Math.max(0, this.autopilotTimer - dt);
    if (this.airTrickTimer > 0) this.airTrickTimer = Math.max(0, this.airTrickTimer - dt);
    if (this.flightGraceTimer > 0) this.flightGraceTimer = Math.max(0, this.flightGraceTimer - dt);
    if (this.thunderTransferCooldown > 0) this.thunderTransferCooldown = Math.max(0, this.thunderTransferCooldown - dt);

    // ThunderCloud countdown -> shock self!
    if (this.thunderCloudTimer > 0) {
      this.thunderCloudTimer -= dt;
      if (this.thunderCloudTimer <= 0) {
        this.thunderCloudTimer = 0;
        this.scaleSmallTimer = 4.5;
        this.triggerSpinout(1.0);
        if (this.isPlayer) void audio.playSfx(52901, 0.9);
      }
    }

    // Item use edge trigger
    const itemPressed = input.useItem && !this.prevUseItem;
    this.prevUseItem = input.useItem;
    if (canMove && itemPressed && this.rouletteTimer <= 0 && this.heldProp !== 'NONE') {
      this.onItemRequest?.(this, input.throwDir);
    }

    if (!canMove) {
      return;
    }

    if (this.guidedJump) {
      const jump = this.guidedJump;
      if (input.drift && !this.prevDrift && this.airTrickBuffer > 0) {
        this.airTrickBuffer = 0;
        this.airTrickTimer = 0.55;
        this.airTrickPendingBoost = true;
      }
      this.prevDrift = input.drift;
      this.airTrickBuffer = Math.max(0, this.airTrickBuffer - dt);
      const previousProgress = Math.min(1, jump.elapsed / jump.duration);
      jump.elapsed += dt;
      const progress = Math.min(1, jump.elapsed / jump.duration);
      const dx = jump.landing.x - jump.start.x, dz = jump.landing.z - jump.start.z;
      const step = Math.hypot(dx, dz) * (progress - previousProgress);
      const steer = this.isPlayer && this.spinoutTimer <= 0 ? input.steer : 0;
      jump.steering = THREE.MathUtils.damp(jump.steering, steer * 0.26, 6, dt);
      this.yaw = jump.heading + jump.steering;
      this.steerVisual = THREE.MathUtils.damp(this.steerVisual, steer, 10, dt);
      this.pos.x += Math.sin(this.yaw) * step;
      this.pos.z += Math.cos(this.yaw) * step;
      this.pos.y = THREE.MathUtils.lerp(jump.start.y, jump.landing.y, progress) +
        4 * jump.arc * progress * (1 - progress);
      const horizSpeed = Math.hypot(dx, dz) / Math.max(1e-4, jump.duration);
      const velY = (jump.landing.y - jump.start.y + 4 * jump.arc * (1 - 2 * progress)) / Math.max(1e-4, jump.duration);
      this.vel.set(Math.sin(this.yaw) * horizSpeed, velY, Math.cos(this.yaw) * horizSpeed);
      this.groundNormal.set(0, 1, 0);
      if (!collision.isClearOfPlacedModels(this.prevPos, this.pos)) {
        this.guidedJump = undefined;
        this.pos.x = this.prevPos.x;
        this.pos.z = this.prevPos.z;
        this.vel.x *= 0.2;
        this.vel.z *= 0.2;
        this.forwardSpeed *= 0.2;
        this.triggerSpinout(0.65);
      } else if (progress < 1 && collision.resolveSphereBouncePushout(this.pos, this.vel, 0.7)) {
        const contactLift = this.vel.y;
        this.interruptRampFlight();
        this.vel.y = contactLift;
      } else if (progress === 1) {
        this.guidedJump = undefined;
        const road = collision.raycastRoadColumn(this.pos.x, this.pos.z, this.pos.y, this.scratchGroundHit);
        if (road.hit && Math.abs(road.y - this.pos.y) < 1.8) {
          this.pos.y = road.y;
          this.grounded = true;
          this.surface = road.surface;
          this.groundNormal.copy(road.normal);
          this.jumpPadFlight = false;
          this.smoothedTurnRate = 0;
          this.forwardSpeed = Math.min(this.forwardSpeed, this.car.stats.maxSpeed);
          this.vel.set(Math.sin(this.yaw) * this.forwardSpeed, 0, Math.cos(this.yaw) * this.forwardSpeed);
          this.jumpPadCooldown = Math.max(this.jumpPadCooldown, 0.35);
          if (this.airTrickPendingBoost) {
            if (!this.finished) this.completedAirTricks++;
            this.airTrickPendingBoost = false;
            this.triggerBoost(0.85, 7);
            if (this.isPlayer) void audio.playSfx('drift-boost-small', 0.7);
          }
        }
      }
      this.recordRecoveryPosition(dt, collision, avoidRecovery);
      this.updateProgress(graph, totalLaps, raceElapsed, audio);
      this.wheelSpin += this.forwardSpeed * dt * 2.2;
      return;
    }

    const stats = this.car.stats;
    const massRatio = massHandlingRatio(stats.mass);
    const speedBeforeStep = this.forwardSpeed;
    if (this.grounded) {
      this.jumpPadFlight = false;
      this.mushroomFlight = false;
      this.flightGraceTimer = 0;
      this.cannonFlight = false;
    }
    const mushroomGlide = this.mushroomFlight || this.flightGraceTimer > 0;
    const rearStartStrength = THREE.MathUtils.smoothstep(this.rearStartRemaining, 0, 1.2);
    this.rearStartRemaining = Math.max(0, this.rearStartRemaining - dt);
    let maxSpd = stats.maxSpeed * (this.isPlayer ? 1.0 : this.aiSpeedMul);
    if (this.slipstreamActive) maxSpd += 4.5;
    if (this.boostTimer > 0) maxSpd = Math.max(maxSpd, this.boostTargetSpeed);
    if (this.invincibleTimer > 0) maxSpd = Math.max(maxSpd, stats.maxSpeed + 8.5);
    if (this.scaleBigTimer > 0) maxSpd = Math.max(maxSpd, stats.maxSpeed + 6.0);
    if (this.thunderCloudTimer > 0) maxSpd += 3.5;
    if (input.throttle > 0.05) maxSpd += 2.4 * rearStartStrength;
    if (this.scaleSmallTimer > 0) maxSpd *= 0.72;
    if (this.scaleFlatTimer > 0) maxSpd *= 0.45;

    const onIce = collision.icyRoad && this.grounded && (this.surface === 'road' || this.surface === 'boost');
    this.iceGrip += ((onIce ? 1 : 0) - this.iceGrip) * Math.min(1, dt * 10);
    const slip = this.iceGrip * (this.isPlayer ? 1 : 0.72);
    const slowGrass = this.grounded && this.surface === 'offroad' && this.boostTimer <= 0 && this.invincibleTimer <= 0 && this.scaleBigTimer <= 0;
    // Surface speed modifiers
    if (this.grounded) {
      if (slowGrass) {
        maxSpd *= 0.48;
        // Grass cancels the charge, but a held slide remains one drift.
        this.driftTime = 0;
        this.driftLevel = 0;
      } else if (this.surface === 'water_shallow' && this.boostTimer <= 0 && this.invincibleTimer <= 0) {
        maxSpd *= 0.58;
      }
    }

    // Autopilot Missile mode
    if (this.autopilotTimer > 0) {
      const sample = graph.projectPosition(this.pos.x, this.pos.z, this.pos.y, false, this.currentEdge);
      this.currentEdge = sample.edgeIndex;
      const target = graph.getLookaheadTarget(this.currentEdge, this.pos.x, this.pos.z, 18, 0, true, this.scratchLookahead);
      const desiredYaw = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
      const diff = wrapAngleRad(desiredYaw - this.yaw);
      this.yaw += Math.max(-5 * dt, Math.min(5 * dt, diff * 6 * dt));
      this.forwardSpeed = stats.maxSpeed + 16;
      this.drifting = false;
    } else if (this.spinoutTimer > 0 || this.scaleFlatTimer > 0) {
      // Gentle coasting drag for pass-through NPC stuns; firmer deceleration for item spinouts/flats
      const spinDrag = this.npcStunTimer > 0 && this.scaleFlatTimer <= 0 ? 1.1 : 2.8;
      this.forwardSpeed *= Math.max(0, 1 - spinDrag * dt);
    } else {
      // Hop, Auto-Drift & Drift state machine
      if (this.driftHopBuffer > 0) this.driftHopBuffer = Math.max(0, this.driftHopBuffer - dt);
      const driftJustPressed = input.drift && !this.prevDrift;

      // Jump-Pad / Bounce-Pad Air Trick trigger within 0.38s of pad launch
      if (!this.grounded && this.airTrickBuffer > 0) {
        this.airTrickBuffer = Math.max(0, this.airTrickBuffer - dt);
        if (driftJustPressed && this.airTrickTimer <= 0) {
          this.airTrickTimer = 0.55;
          this.airTrickBuffer = 0;
          this.airTrickPendingBoost = true;
        }
      }

      if (driftJustPressed && this.grounded) {
        this.driftHopBuffer = 0.22;
        if (this.hopOffset <= 0.01) {
          this.hopVy = 4.2;
        }
      }

      if (this.controlMode === 'auto' && !this.drifting) {
        if (Math.abs(input.steer) > 0.88 && this.forwardSpeed > 15 && this.grounded) {
          this.autoDriftSteerTimer += dt;
          if (this.autoDriftSteerTimer >= 0.35) {
            this.drifting = true;
            this.driftDir = input.steer > 0 ? 1 : -1;
            this.driftTime = 0;
            this.driftLevel = 0;
            this.driftSwitchTimer = 0;
            this.driftHopBuffer = 0;
            this.autoDriftSteerTimer = 0;
          }
        } else {
          this.autoDriftSteerTimer = 0;
        }
      } else if (this.controlMode !== 'auto') {
        this.autoDriftSteerTimer = 0;
      }

      const autoKeepDrift =
        this.controlMode === 'auto' &&
        this.drifting &&
        Math.abs(input.steer) >= 0.22 &&
        input.steer * this.driftDir >= -0.35;
      const releasedButton = this.prevDrift && !input.drift;
      const effectiveDrift = input.drift || (autoKeepDrift && !releasedButton);

      if (effectiveDrift && (this.grounded || this.driftHopBuffer > 0) && this.forwardSpeed > 10) {
        if (!this.drifting && Math.abs(input.steer) > 0.1) {
          this.drifting = true;
          this.driftDir = input.steer > 0 ? 1 : -1;
          this.driftExitTimer = 0;
          this.driftExitDir = 0;
          this.driftExitYawVel = 0;
          this.driftTime = 0;
          this.driftLevel = 0;
          this.driftSwitchTimer = 0;
          this.driftHopBuffer = 0;
        }
      } else if (this.drifting && (!effectiveDrift || this.forwardSpeed < 8.5)) {
        if (!effectiveDrift && this.forwardSpeed >= 8.5 && !this.finished) {
          // Carry post-drift rotational and lateral exit inertia when releasing drift
          this.driftExitDir = this.driftDir || Math.sign(this.driftBlend);
          this.driftExitDuration = this.driftLevel >= 2 ? 0.54 : this.driftLevel === 1 ? 0.48 : 0.40;
          const inertia = this.handlingPreset === 'grip' ? 0.65 : this.handlingPreset === 'slide' ? 1.4 : 1;
          this.driftExitDuration *= inertia;
          this.driftExitTimer = this.driftExitDuration;
          this.driftExitYawVel = Math.max(-1.45, Math.min(1.45, this.smoothedTurnRate * 0.52 * inertia));
          if (this.driftLevel > 0) {
            const big = this.driftLevel === 2;
            const duration = big ? stats.shiftBoostTime1 : stats.shiftBoostTime0;
            const speed = big ? stats.shiftBoostSpeed1 : stats.shiftBoostSpeed0;
            this.triggerBoost(duration, speed - stats.maxSpeed);
            this.driftBoostCount++;
            if (this.isPlayer) void audio.playDriftCue(big ? 40012 : 40011, 'boost', this.surface === 'offroad');
          }
          this.cancelDrift(true);
        } else {
          this.cancelDrift(false);
        }
      }

      if (this.drifting) {
        const align = input.steer * this.driftDir;
        if (input.drift && align < -0.55) {
          this.driftSwitchTimer += dt;
          if (this.driftSwitchTimer >= 0.15) {
            // Countersteering changes the slide direction within the same charge.
            this.driftDir = input.steer > 0 ? 1 : -1;
            this.driftSwitchTimer = 0;
          }
        } else {
          this.driftSwitchTimer = 0;
        }
        if (!slowGrass) this.driftTime += dt * (1.0 + 0.35 * Math.max(0, align));
        const prevLevel = this.driftLevel;
        if (this.driftTime >= stats.shiftBoostBigTime * 0.72) {
          this.driftLevel = 2;
        } else if (this.driftTime >= stats.shiftBoostSmallTime * 0.72) {
          this.driftLevel = 1;
        }
        if (this.isPlayer && this.driftLevel > prevLevel) {
          void audio.playDriftCue(this.driftLevel === 2 ? 40012 : 40011, 'charge', this.surface === 'offroad');
        }
        maxSpd = Math.min(maxSpd, Math.max(stats.shiftMaxSpeed, maxSpd * 0.975));
      }

      // Acceleration / Braking with longitudinal momentum inertia (reverse disabled: only slows to 0)
      const accelRate = (24 - 2.5 * massRatio) * (1 + 0.22 * rearStartStrength);
      if (this.boostTimer > 0 || this.invincibleTimer > 0) {
        const assistedMax = mushroomGlide ? Math.max(this.forwardSpeed, maxSpd) : maxSpd;
        const difference = assistedMax - this.forwardSpeed;
        this.forwardSpeed += this.boostTimer > 0 && this.padAcceleration !== undefined && difference > 0
          ? Math.min(difference, this.padAcceleration * dt)
          : difference * Math.min(1, 5.5 * dt);
      } else if (input.throttle > 0.05 && !mushroomGlide) {
        const factor = 1 - 0.45 * Math.min(1, Math.max(0, this.forwardSpeed) / Math.max(1, maxSpd));
        this.forwardSpeed += accelRate * factor * input.throttle * dt;
        if (this.forwardSpeed > maxSpd) {
          // Carry momentum above maxSpeed after boosts/slipstream decay smoothly
          this.forwardSpeed += (maxSpd - this.forwardSpeed) * Math.min(1, 2.4 * dt);
        }
      } else if (input.throttle < -0.05) {
        // Progressive braking inertia down to 0 without reversing backwards
        this.forwardSpeed = Math.max(0, this.forwardSpeed - 34 * (1 - 0.32 * slip) * dt);
      } else if (!mushroomGlide) {
        // Gentle rolling momentum coasting when releasing throttle
        const coastScale = this.handlingPreset === 'grip' ? 1.18 : this.handlingPreset === 'slide' ? 0.82 : 1;
        const coastDrag = (0.92 - 0.14 * massRatio) * coastScale * (1 - 0.43 * slip);
        this.forwardSpeed = Math.max(0, this.forwardSpeed * Math.max(0, 1 - coastDrag * dt));
        if (this.forwardSpeed < 0.08) this.forwardSpeed = 0;
      }

      // Smooth continuous drift blend weight (-1..+1), easing out gently on drift exit
      const targetBlend = this.drifting ? this.driftDir : 0;
      const blendRate = this.drifting ? 7.5 : this.driftExitTimer > 0 ? 3.6 : 8.0;
      this.driftBlend += (targetBlend - this.driftBlend) * Math.min(1, blendRate * dt);

      // Steering angular velocity (responsive carving + smooth post-drift exit inertia & S-curve transitions)
      const speedAbs = Math.abs(this.forwardSpeed);
      let targetTurnRate = 0;
      if (speedAbs > 0.4) {
        const sign = this.forwardSpeed >= 0 ? 1 : -1;
        if (this.drifting) {
          const align = input.steer * this.driftDir;
          const steerBias = align >= 0 ? 1.0 + 0.52 * align : Math.max(0.15, 1.0 + 0.85 * align);
          targetTurnRate = this.driftDir * 1.72 * steerBias;
        } else {
          const curveVal = this.sampleSteeringCurve(speedAbs);
          // Map CarConfig steering curve (range ~1.5..15) smoothly to rad/s (max ~2.45)
          const normTurn = Math.min(2.45, 0.72 + curveVal * 0.42);
          const lowSpeedRamp = Math.min(1, speedAbs / 6.0);
          targetTurnRate = input.steer * normTurn * lowSpeedRamp * sign * (this.isPlayer ? 1.0 : this.aiTurnMul);

          // Blend residual rotational inertia after drift release (counter-steering damps it rapidly)
          if (this.driftExitTimer > 0 && this.driftExitYawVel !== 0) {
            const exitDecay = input.steer * this.driftExitDir < -0.25 ? 15.0 : 5.6;
            this.driftExitYawVel *= Math.max(0, 1 - exitDecay * dt);
            const exitWeight = this.driftExitTimer / Math.max(0.01, this.driftExitDuration);
            targetTurnRate += this.driftExitYawVel * exitWeight;
          }
        }
      } else {
        this.driftExitTimer = 0;
        this.driftExitYawVel = 0;
      }
      const crossingZero = this.drifting && Math.sign(this.driftBlend) !== 0 && Math.sign(this.driftBlend) !== this.driftDir;
      const turnSmooth = crossingZero
        ? 7.2
        : this.drifting
          ? 8.4
          : this.driftExitTimer > 0
            ? 7.6
            : 11.2 - 1.2 * massRatio;
      this.smoothedTurnRate += (targetTurnRate - this.smoothedTurnRate) * Math.min(1, turnSmooth * (1 - 0.24 * slip) * dt);
      this.yaw += this.smoothedTurnRate * dt;
    }
    if (this.spinoutTimer > 0 || this.scaleFlatTimer > 0) {
      this.smoothedTurnRate = 0;
      this.driftExitTimer = 0;
      this.driftExitYawVel = 0;
      this.driftBlend += (0 - this.driftBlend) * Math.min(1, 10 * dt);
    }
    this.prevDrift = input.drift;

    // Track longitudinal acceleration for chassis pitch inertia in syncVisual()
    const accelDelta = (this.forwardSpeed - speedBeforeStep) / Math.max(0.008, dt);
    this.accelPitchTarget = Math.max(-0.045, Math.min(0.045, -accelDelta * 0.0014));

    // Hop spring
    if (this.hopOffset > 0 || this.hopVy !== 0) {
      this.hopOffset += this.hopVy * dt;
      this.hopVy -= 28 * dt;
      if (this.hopOffset <= 0) {
        this.hopOffset = 0;
        this.hopVy = 0;
      }
    }

    // Horizontal velocity from heading (speed-dependent lateral grip & gradual post-drift grip recovery)
    this.driftSlideAngle = this.driftBlend * 0.24;
    const moveYaw = this.yaw - this.driftSlideAngle;
    const fwdX = Math.sin(moveYaw);
    const fwdZ = Math.cos(moveYaw);
    const targetVx = fwdX * this.forwardSpeed;
    const targetVz = fwdZ * this.forwardSpeed;

    const baseRoadGrip = roadGripAt(this.forwardSpeed, massRatio);
    const normalGrip =
      this.surface === 'offroad'
        ? Math.min(baseRoadGrip, 5.4)
        : this.surface === 'water_shallow'
          ? Math.min(baseRoadGrip, 6.0)
          : baseRoadGrip;
    const driftGrip = 4.1 - 0.35 * massRatio;
    let grip = 1.8;
    if (this.grounded) {
      if (this.drifting) {
        grip = driftGrip;
      } else if (this.driftExitTimer > 0) {
        const recover = 1 - this.driftExitTimer / Math.max(0.01, this.driftExitDuration);
        grip = 3.4 + (normalGrip - 3.4) * recover * recover;
      } else {
        grip = normalGrip;
      }
    }
    if (this.grounded) grip *= 1 - (this.drifting ? 0.23 : 0.42) * slip;
    this.vel.x += (targetVx - this.vel.x) * Math.min(1, grip * dt);
    this.vel.z += (targetVz - this.vel.z) * Math.min(1, grip * dt);

    // Gravity
    if (!this.grounded) {
      this.vel.y -= 28.0 * dt;
    }

    // Integrate position (dynamic substepping + swept wall prevention so high-speed karts never tunnel through thin walls)
    const horzSpeed = Math.hypot(this.vel.x, this.vel.z);
    const steps = Math.max(2, Math.min(8, Math.ceil((horzSpeed * dt) / 0.45)));
    const sdt = dt / steps;
    let wallContact = false;
    let wallContactCounted = false;
    const subPrev = this.subPrev;
    for (let s = 0; s < steps; s++) {
      subPrev.copy(this.pos);
      this.pos.x += this.vel.x * sdt;
      this.pos.y += this.vel.y * sdt;
      this.pos.z += this.vel.z * sdt;

      const ignoreWalls = this.flightGraceTimer > 0 && this.cannonFlight;
      const sweptWall = ignoreWalls ? false : collision.sweepWallSegment(subPrev, this.pos, this.vel, 1.1);
      const hitWall = ignoreWalls ? false : collision.resolveWalls(this.pos, this.vel, 1.15);
      collision.resolveSphereBouncePushout(this.pos, this.vel, 0.7);
      if (sweptWall || hitWall) {
        wallContact = true;
        if (!wallContactCounted && canMove && !this.finished) {
          this.wallContactCount++;
          wallContactCounted = true;
        }
        const speedProj = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
        this.forwardSpeed = Math.max(0, speedProj);
      }
    }

    // Ground detection (including swept descending raycast to stop floor tunneling)
    const wasGrounded = this.grounded;
    const ground = collision.raycastGround(this.pos.x, this.pos.y, this.pos.z, 25, 1.65, this.scratchGroundHit);
    const sweptGround = this.vel.y <= 0 ? collision.sweepGroundLanding(this.prevPos, this.pos, this.scratchSweepHit) : null;
    const cap = this.vel.y <= 0 ? collision.sweepMushroomLanding(this.prevPos, this.pos, this.scratchMushroomHit) : null;
    let gh = sweptGround && (!ground.hit || sweptGround.y >= ground.y) ? sweptGround : ground;
    gh = cap && (!gh.hit || cap.y >= gh.y) ? cap : gh;
    if (gh.hit) {
      const diffY = this.pos.y - gh.y;
      if (diffY <= 1.25 && this.vel.y <= 3.0) {
        if (cap && gh === cap) this.pos.copy(cap.point);
        this.pos.y = gh.y;
        this.vel.y = 0;
        this.grounded = true;
        this.surface = gh.surface;
        this.groundNormal.lerp(gh.normal, Math.min(1, 14 * dt)).normalize();
        if (!wasGrounded && this.airTrickPendingBoost) {
          if (!this.finished) this.completedAirTricks++;
          this.airTrickPendingBoost = false;
          this.triggerBoost(0.85, 7.0);
          if (this.isPlayer) void audio.playSfx('drift-boost-small', 0.7);
        }
      } else {
        this.grounded = false;
        this.surface = 'air';
        this.groundNormal.lerp(_tmpUp.set(0, 1, 0), Math.min(1, 5 * dt)).normalize();
      }
    } else {
      this.grounded = false;
      this.surface = 'air';
    }

    // Trigger checks: Boost pads, Jump platforms, Bounce pads
    const jump = this.jumpPadCooldown <= 0 ? collision.checkJumpPad(this.pos, this.yaw, this.grounded) : null;
    if (this.grounded && this.boostPadCooldown <= 0 && collision.checkBoostPad(this.pos, this.surface)) {
      const pad = this.surface === 'boost' ? collision.getPlacedBoost(this.pos) : undefined;
      this.triggerBoost(1.15, 11.0, pad?.acceleration);
      this.boostPadCooldown = 0.75;
      if (pad?.lift !== undefined && !jump && this.jumpPadCooldown <= 0) {
        this.vel.y = pad.lift;
        this.grounded = false;
        this.surface = 'air';
        this.jumpPadFlight = true;
        this.jumpPadCooldown = Math.max(0.75, (2 * pad.lift) / 28 + 0.2);
        this.jumpPadCount++;
        this.cancelDrift();
      }
      if (this.isPlayer) void audio.playSfx(40002, 0.7);
    }
    if (jump) {
      this.jumpPadCount++;
      const jumpFwd = jump.forward;
      let dirX = Math.sin(this.yaw);
      let dirZ = Math.cos(this.yaw);
      const jh = Math.hypot(jumpFwd.x, jumpFwd.z);
      if (jh > 0.1) {
        const jx = jumpFwd.x / jh;
        const jz = jumpFwd.z / jh;
        if (dirX * jx + dirZ * jz > 0.25) {
          const align = jump.launch ? 0.86 : 0.4;
          const bx = dirX * (1 - align) + jx * align;
          const bz = dirZ * (1 - align) + jz * align;
          const bl = Math.hypot(bx, bz) || 1;
          dirX = bx / bl;
          dirZ = bz / bl;
          this.yaw = Math.atan2(dirX, dirZ);
        }
      }
      const launchSpeed = jump.launch?.fixedSpeed ? jump.launch.speed : Math.max(this.forwardSpeed, jump.launch?.speed ?? 45);
      this.vel.y = jump.launch?.lift ?? 17.5;
      if (jump.landing) {
        const dx = jump.landing.x - this.pos.x, dz = jump.landing.z - this.pos.z;
        const distance = Math.hypot(dx, dz) || 1;
        dirX = dx / distance;
        dirZ = dz / distance;
        const travelTime = Math.max(0.35, distance / launchSpeed);
        this.yaw = Math.atan2(dirX, dirZ);
        if (jump.flightArc !== undefined) {
          this.guidedJump = { start: this.pos.clone(), landing: jump.landing, arc: jump.flightArc,
            duration: travelTime, elapsed: 0, heading: this.yaw, steering: 0 };
          this.vel.y = (jump.landing.y - this.pos.y + 4 * jump.flightArc) / travelTime;
          this.cancelDrift();
        } else {
          this.vel.y = aimedLaunchLift(jump.landing.y - this.pos.y, travelTime, jump.isCannon ? 88 : 37);
          this.mushroomFlight = true;
          this.flightGraceTimer = travelTime + (jump.isCannon ? 1.15 : 0.55);
          this.cannonFlight = !!jump.isCannon;
        }
      }
      this.forwardSpeed = launchSpeed;
      this.vel.x = dirX * launchSpeed;
      this.vel.z = dirZ * launchSpeed;
      this.grounded = false;
      this.jumpPadFlight = true;
      if (!jump.launch) this.triggerBoost(1.4, 12.0);
      this.jumpPadCooldown = 1.0;
      if (jump.isCannon) {
        this.onCannonLaunch?.(jump.cannonMuzzle ?? this.pos);
      }
      if (this.driftHopBuffer > 0 && this.airTrickTimer <= 0) {
        this.airTrickTimer = 0.55;
        this.airTrickBuffer = 0;
        this.airTrickPendingBoost = true;
      } else {
        this.airTrickBuffer = 0.38;
      }
    }
    const bounceInfo = collision.checkBouncePad(this.pos, this.grounded);
    if (this.grounded && !bounceInfo) this.lastBouncePad = -1;
    const newBouncePad = bounceInfo?.id !== this.lastBouncePad;
    if (bounceInfo && (bounceInfo.mushroom
      ? newBouncePad || this.bouncePadCooldown <= 0
      : (newBouncePad || bounceInfo.sphereBall) && this.bouncePadCooldown <= 0)) {
      const mushroomApex = THREE.MathUtils.clamp(8.5 + (bounceInfo.vSpeed - 30) * 0.22 +
        (bounceInfo.hSpeed - 45) * 0.065, 8, 13);
      const defaultVy = bounceInfo.mushroom ? Math.sqrt(2 * 28 * mushroomApex) :
        Math.min(28, Math.max(15.0, bounceInfo.vSpeed * 0.48));
      const targetSpeed = bounceInfo.mushroom ? THREE.MathUtils.clamp(bounceInfo.hSpeed * 0.6, 22, 42) :
        bounceInfo.sphereBall ? Math.max(26, bounceInfo.hSpeed * 0.66) :
          Math.min(40, Math.max(18.0, bounceInfo.hSpeed * 0.58));
      const approachSpeed = !wallContact && input.throttle >= -0.05 && this.spinoutTimer <= 0 && this.scaleFlatTimer <= 0
        ? speedBeforeStep : 0;
      const vh = bounceInfo.mushroom
        ? Math.max(targetSpeed, approachSpeed, this.forwardSpeed, Math.hypot(this.vel.x, this.vel.z))
        : bounceInfo.direction ? targetSpeed : Math.max(targetSpeed, Math.min(this.forwardSpeed, targetSpeed + 4));
      let vy = bounceInfo.mushroom
        ? collision.mushroomLaunchVerticalSpeed(this.pos, this.yaw, bounceInfo.id, vh, defaultVy)
        : defaultVy;
      this.mushroomFlight = !!bounceInfo.mushroom;
      this.lastBouncePad = bounceInfo.id;
      this.forwardSpeed = vh;
      if (bounceInfo.sphereBall) {
        this.jumpPadCount++;
        collision.resolveSphereBouncePushout(this.pos, this.vel, 0.85);
      }
      if (bounceInfo.surfaceY !== undefined) {
        this.pos.y = Math.max(this.pos.y, bounceInfo.surfaceY);
      }
      if (bounceInfo.direction) this.yaw = Math.atan2(bounceInfo.direction.x, bounceInfo.direction.z);
      if (bounceInfo.landing) {
        const dx = bounceInfo.landing.x - this.pos.x, dz = bounceInfo.landing.z - this.pos.z;
        const distance = Math.hypot(dx, dz);
        const ahead = dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw);
        if ((bounceInfo.sphereBall || ahead > distance * 0.2) && distance > 6) {
          const time = Math.max(0.38, distance / vh);
          vy = aimedLaunchLift(bounceInfo.landing.y - this.pos.y, time);
          this.yaw = Math.atan2(dx, dz);
          this.flightGraceTimer = Math.max(this.flightGraceTimer, time + 0.95);
        }
      }
      this.vel.y = bounceInfo.sphereBall ? Math.max(vy, 18) : Math.max(this.vel.y, vy);
      this.vel.x = Math.sin(this.yaw) * vh;
      this.vel.z = Math.cos(this.yaw) * vh;
      this.pos.y += 0.12;
      this.grounded = false;
      this.bouncePadCooldown = bounceInfo.sphereBall ? 0.34 : 0.68;
      if (this.driftHopBuffer > 0 && this.airTrickTimer <= 0) {
        this.airTrickTimer = 0.55;
        this.airTrickBuffer = 0;
        this.airTrickPendingBoost = true;
      } else {
        this.airTrickBuffer = 0.38;
      }
    }

    // Death / Deep Water / Out-of-bounds respawn
    const safeGroundedSurface =
      this.grounded &&
      (this.surface === 'road' || this.surface === 'offroad' || this.surface === 'boost');
    let hasRoadBelow =
      safeGroundedSurface ||
      collision.hasDrivableBelow(this.pos.x, this.pos.y, this.pos.z, 175);
    if (!hasRoadBelow) {
      for (const tLook of [0.18, 0.5, 0.9, 1.35]) {
        const lx = this.pos.x + this.vel.x * tLook;
        const ly = this.pos.y + this.vel.y * tLook - 14 * tLook * tLook + 2;
        const lz = this.pos.z + this.vel.z * tLook;
        if (collision.hasDrivableBelow(lx, ly, lz, 175)) {
          hasRoadBelow = true;
          break;
        }
      }
    }
    const trackSample = !safeGroundedSurface ? graph.projectPosition(this.pos.x, this.pos.z, this.pos.y, false, this.currentEdge) : null;
    const explicitHazard =
      !safeGroundedSurface &&
      (this.surface === 'death' ||
        this.surface === 'water_deep' ||
        collision.checkDeathVolume(this.pos) ||
        !collision.worldBounds.containsPoint(this.pos));
    const farLateral = !explicitHazard && !safeGroundedSurface && !!trackSample && !hasRoadBelow && Math.abs(trackSample.lateralOffset) > Math.max(28, trackSample.roadWidth * 1.45);

    this.recordRecoveryPosition(dt, collision, avoidRecovery);
    if (this.flightGraceTimer > 0 || this.mushroomFlight) {
      this.outOfBoundsTimer = 0;
    } else if (this.pos.y < this.lastRecoverPos.y - (graph.hasElevation ? 48 : 14) && !hasRoadBelow) {
      if (this.surface === 'water_deep') this.waterFallCount++;
      this.respawnOnTrack(graph, collision, avoidRecovery);
    } else if (explicitHazard || farLateral || (!this.grounded && !hasRoadBelow && this.pos.y < this.lastRecoverPos.y - 24)) {
      this.outOfBoundsTimer += dt;
    } else {
      this.outOfBoundsTimer = 0;
    }

    if (this.outOfBoundsTimer > 0.15) {
      if (this.surface === 'water_deep') this.waterFallCount++;
      this.respawnOnTrack(graph, collision, avoidRecovery);
    }

    // Race graph progress & lap tracking
    this.updateProgress(graph, totalLaps, raceElapsed, audio);
    if (this.driftExitTimer > 0) this.driftExitDistance += Math.abs(this.forwardSpeed) * dt;

    // Advance visual animation accumulators (actual mesh sync runs per render frame)
    this.steerVisual += (input.steer - this.steerVisual) * Math.min(1, 14 * dt);
    this.wheelSpin += this.forwardSpeed * dt * 2.2;
  }

  private recoveryGround(pos: THREE.Vector3, collision: TrackCollision, avoid?: RecoveryHazard) {
    const hit = collision.raycastRoadColumn(pos.x, pos.z, pos.y, this.scratchGroundHit);
    if (!hit.hit || hit.normal.y < 0.55 || Math.abs(hit.y - pos.y) > 0.85) return;
    const target = pos.clone().setY(hit.y + 0.14);
    if (avoid?.(target) || !collision.isClearOfPlacedModels(target) ||
      collision.resolveWalls(target.clone(), new THREE.Vector3(), 1.05)) return;
    for (const [dx, dz] of [[0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]]) {
      const edge = collision.raycastRoadColumn(pos.x + dx, pos.z + dz, hit.y, this.scratchEdgeGroundHit);
      if (!edge.hit || Math.abs(edge.y - hit.y) > 1.3) return;
    }
    return { target, hit };
  }

  private recordRecoveryPosition(dt: number, collision: TrackCollision, avoid?: RecoveryHazard): void {
    this.recoveryTime += dt;
    const onTrack = this.grounded && (this.surface === 'road' || this.surface === 'boost') &&
      !avoid?.(this.pos) && collision.isClearOfPlacedModels(this.pos);
    if (onTrack) {
      this.lastRecoverPos.copy(this.pos);
    }
    if (this.recoveryTime + 1e-6 >= this.nextRecoverySample) {
      this.nextRecoverySample += RECOVERY_SAMPLE_INTERVAL;
      const sample = { pos: this.pos.clone(), time: this.recoveryTime, onTrack };
      sample.onTrack = onTrack && !!this.recoveryGround(sample.pos, collision, avoid);
      this.recoverySamples.push(sample);
      if (sample.onTrack) this.lastSafeSample = sample;
    }
    while (this.recoverySamples.length &&
      this.recoveryTime - this.recoverySamples[0].time > RECOVERY_WINDOW + 1e-6) {
      this.recoverySamples.shift();
    }
  }

  public respawnOnTrack(graph: RaceGraph, collision: TrackCollision, avoidHazard?: RecoveryHazard): void {
    const avoid = this.clawFall?.avoid ?? avoidHazard;
    const candidates: { pos: THREE.Vector3; maxHeightDelta: number }[] = [];
    if (
      !this.clawFall &&
      this.grounded &&
      (this.surface === 'road' || this.surface === 'boost' || this.surface === 'offroad') &&
      !collision.checkDeathVolume(this.pos) &&
      this.outOfBoundsTimer <= 0
    ) {
      candidates.push({ pos: this.pos, maxHeightDelta: 3.5 });
    }
    for (let i = this.recoverySamples.length - 1; i >= 0; i--) {
      const sample = this.recoverySamples[i];
      if (sample.onTrack) candidates.push({ pos: sample.pos, maxHeightDelta: 1.2 });
    }
    candidates.push({ pos: this.lastRecoverPos, maxHeightDelta: 1.5 });
    if (this.lastSafeSample) {
      candidates.push({ pos: this.lastSafeSample.pos, maxHeightDelta: 1.2 });
    }
    for (const candidate of candidates) {
      const centered = resolveCenteredTrackRecovery(
        candidate.pos,
        graph,
        collision,
        avoid,
        this.currentEdge,
        candidate.maxHeightDelta,
      );
      if (centered) {
        this.restoreRecoveryPosition(centered.route, centered.target, centered.surface, centered.normal);
        return;
      }
    }
    const fallback = graph.getNearestRecoverPoint(this.pos, this.trackS);
    const centeredFallback = resolveCenteredTrackRecovery(fallback.pos, graph, collision, avoid, this.currentEdge, 5.0);
    if (centeredFallback) {
      this.restoreRecoveryPosition(centeredFallback.route, centeredFallback.target, centeredFallback.surface, centeredFallback.normal);
      return;
    }
    const mainPoint = graph.getMainLoopPointAtS(this.trackS);
    const centeredMain = resolveCenteredTrackRecovery(mainPoint.pos, graph, collision, avoid, this.currentEdge, 6.0);
    if (centeredMain) {
      this.restoreRecoveryPosition(centeredMain.route, centeredMain.target, centeredMain.surface, centeredMain.normal);
      return;
    }
    const roadHit = collision.raycastRoadColumn(fallback.pos.x, fallback.pos.z, fallback.pos.y, this.scratchEdgeGroundHit);
    const fallbackY = roadHit.hit ? roadHit.y : (graph.hasElevation ? fallback.pos.y : this.lastRecoverPos.y);
    const fallbackTarget = new THREE.Vector3(fallback.pos.x, fallbackY + 0.18, fallback.pos.z);
    const fallbackRoute = graph.projectPosition(fallbackTarget.x, fallbackTarget.z, fallbackTarget.y);
    this.restoreRecoveryPosition(
      fallbackRoute,
      fallbackTarget,
      roadHit.hit ? roadHit.surface : 'road',
      roadHit.hit ? roadHit.normal : _tmpUp.set(0, 1, 0),
    );
  }

  private restoreRecoveryPosition(
    sample: ReturnType<RaceGraph['projectPosition']>, target: THREE.Vector3, landedSurface: SurfaceType, landedNormal: THREE.Vector3,
  ): void {
    this.lastRecoveryOrigin.copy(this.pos);
    this.recoveryCount++;
    this.renderPoseRevision++;
    this.pos.copy(target);
    this.clawFall = undefined;
    this.yaw = Math.atan2(sample.tangentX, sample.tangentZ);
    this.currentEdge = sample.edgeIndex;
    this.trackS = sample.s;
    this.grounded = true;
    this.surface = landedSurface;
    this.groundNormal.copy(landedNormal);
    this.prevPos.copy(this.pos);
    this.renderPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.renderYaw = this.yaw;
    this.prevHopOffset = 0;
    this.renderHopOffset = 0;
    this.prevGroundNormal.copy(landedNormal);
    this.renderGroundNormal.copy(landedNormal);
    this.justRespawned = true;
    this.flightGraceTimer = 0;
    this.jumpPadFlight = false;
    this.cannonFlight = false;
    this.guidedJump = undefined;
    this.lastRecoverPos.copy(this.pos);
    this.vel.set(0, 0, 0);
    this.forwardSpeed = 0;
    this.drifting = false;
    this.driftDir = 0;
    this.driftBlend = 0;
    this.driftTime = 0;
    this.driftLevel = 0;
    this.driftSwitchTimer = 0;
    this.driftHopBuffer = 0;
    this.mushroomFlight = false;
    this.rearStartRemaining = 0;
    this.driftSlideAngle = 0;
    this.smoothedTurnRate = 0;
    this.driftExitTimer = 0;
    this.driftExitDir = 0;
    this.driftExitYawVel = 0;
    this.accelPitchTarget = 0;
    this.lateralSlipVisual = 0;
    this.pitchVisual = 0;
    this.draggingProp = null;
    this.slipstreamTimer = 0;
    this.slipstreamActive = false;
    this.slipstreamLingerTimer = 0;
    this.airTrickTimer = 0;
    this.airTrickBuffer = 0;
    this.airTrickPendingBoost = false;
    this.autoDriftSteerTimer = 0;
    this.visual.chassisGroup.rotation.set(0, 0, 0);
    this.spinoutTimer = 0;
    this.npcStunTimer = 0;
    this.launchTimer = 0;
    this.outOfBoundsTimer = 0;
    this.iceGrip = 0;
    this.respawnBlinkTimer = 2.0;
  }

  private updateProgress(graph: RaceGraph, totalLaps: number, raceElapsed: number, audio: AudioManager): void {
    const sample = graph.projectPosition(this.pos.x, this.pos.z, this.pos.y, false, this.currentEdge);
    const prevS = this.trackS;
    const newS = sample.s;
    const L = graph.lapLength;
    const distance = Math.abs(newS - prevS);
    if (graph.hasElevation && !this.grounded && Math.min(distance, L - distance) > 24) return;
    this.currentEdge = sample.edgeIndex;

    // Wrong-way check
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const dot = fwdX * sample.tangentX + fwdZ * sample.tangentZ;
    this.wrongWay = this.forwardSpeed > 4 && dot < -0.45;

    // Checkpoint gating to prevent reverse-crossing lap exploits
    if (newS > L * 0.28 && newS < L * 0.72) {
      this.passedHalf = true;
    }
    if (this.passedHalf && newS > L * 0.72) {
      this.passedLate = true;
    }

    // Detect wrap across S = 0 forward
    if (this.passedHalf && this.passedLate && prevS > L * 0.75 && newS < L * 0.25) {
      if (!this.finished) {
        if (this.lap >= totalLaps) {
          this.finished = true;
          this.finishTime = raceElapsed;
          this.totalProgress = totalLaps * L + newS;
        } else {
          this.lap += 1;
          this.passedHalf = false;
          this.passedLate = false;
          if (this.isPlayer) void audio.playSfx(60007, 0.9);
        }
      }
    }

    this.trackS = newS;
    if (!this.finished) {
      // Handle start grid slightly behind s=0 (e.g., newS > L*0.5 while passedHalf==false)
      const effectiveS = !this.passedHalf && newS > L * 0.5 ? newS - L : newS;
      this.totalProgress = (this.lap - 1) * L + effectiveS;
    }
  }

  public syncVisual(dt: number, alpha = 1, skipDriverAnim = false, throttleDriver = false): void {
    const { root, chassisGroup, driverAnimator, frontWheels, rearWheels, steeringWheel } = this.visual;
    const t = Math.max(0, Math.min(1, alpha));
    this.renderPos.lerpVectors(this.prevPos, this.pos, t);
    const dyaw = wrapAngleRad(this.yaw - this.prevYaw);
    this.renderYaw = this.prevYaw + dyaw * t;
    this.renderHopOffset = this.prevHopOffset + (this.hopOffset - this.prevHopOffset) * t;
    this.renderGroundNormal.lerpVectors(this.prevGroundNormal, this.groundNormal, t).normalize();

    root.position.set(this.renderPos.x, this.renderPos.y + this.renderHopOffset, this.renderPos.z);

    // Orient root to interpolated ground normal + yaw
    _tmpFwd.set(Math.sin(this.renderYaw), 0, Math.cos(this.renderYaw));
    _tmpUp.copy(this.renderGroundNormal);
    _tmpRight.crossVectors(_tmpUp, _tmpFwd).normalize();
    _tmpOrthoFwd.crossVectors(_tmpRight, _tmpUp).normalize();
    _tmpRotMat.makeBasis(_tmpRight, _tmpUp, _tmpOrthoFwd);
    root.quaternion.setFromRotationMatrix(_tmpRotMat);

    // Scale effects (Big Mushroom / Lightning / Crushed Flat)
    let sx = 1, sy = 1, sz = 1;
    if (this.scaleBigTimer > 0) {
      sx = sy = sz = 1.65;
    } else if (this.scaleFlatTimer > 0) {
      const thump = this.scaleFlatTimer > 2.75 ? Math.sin(((3.0 - this.scaleFlatTimer) / 0.25) * Math.PI) * 0.08 : 0;
      sx = 1.35 + thump; sy = Math.max(0.22, 0.28 - thump * 0.5); sz = 1.25 + thump;
    } else if (this.scaleSmallTimer > 0) {
      sx = sy = sz = 0.62;
    }
    root.scale.set(sx, sy, sz);

    // Blink on respawn
    if (this.respawnBlinkTimer > 0) {
      root.visible = Math.floor(this.respawnBlinkTimer * 12) % 2 === 0;
    } else {
      root.visible = true;
    }

    // Weight-transfer lateral slip & longitudinal pitch cues for inertia feel
    const latSpeed = this.vel.x * Math.cos(this.renderYaw) - this.vel.z * Math.sin(this.renderYaw);
    const targetLatSlip = Math.max(-1, Math.min(1, latSpeed / 12));
    this.lateralSlipVisual += (targetLatSlip - this.lateralSlipVisual) * (1 - Math.exp(-9 * dt));
    this.pitchVisual += (this.accelPitchTarget - this.pitchVisual) * (1 - Math.exp(-8 * dt));

    // Chassis spinout / launch tumble / drift angle / lean
    if (this.spinoutTimer > 0) {
      chassisGroup.rotation.y = wrapRad(chassisGroup.rotation.y + 14.0 * dt);
    } else if (this.launchTimer > 0) {
      chassisGroup.rotation.y = wrapRad(chassisGroup.rotation.y + 11.5 * dt);
    } else {
      const driftVisualAngle = this.driftBlend * 0.30 - this.lateralSlipVisual * 0.08;
      chassisGroup.rotation.y = wrapRad(
        chassisGroup.rotation.y + wrapRad(driftVisualAngle - chassisGroup.rotation.y) * (1 - Math.exp(-11 * dt)),
      );
    }
    const targetRoll =
      this.launchTimer > 0
        ? Math.sin(this.launchTimer * 18) * 0.48
        : this.npcStunTimer > 0
          ? Math.sin(this.spinoutTimer * 26) * 0.14
          : (-this.steerVisual * 0.085 - this.driftBlend * 0.045 - this.lateralSlipVisual * 0.065) *
            Math.min(1, Math.abs(this.forwardSpeed) / 20);
    chassisGroup.rotation.z += (targetRoll - chassisGroup.rotation.z) * (1 - Math.exp(-10 * dt));

    if (this.clawFall) {
      chassisGroup.rotation.x = wrapRad(-Math.PI * 2 * Math.min(1, this.clawFall.elapsed / .65));
    } else if (this.airTrickTimer > 0) {
      const p = 1 - Math.min(1, this.airTrickTimer / 0.55);
      chassisGroup.rotation.x = wrapRad(-p * Math.PI * 2);
    } else if (this.launchTimer > 0) {
      chassisGroup.rotation.x = wrapRad(chassisGroup.rotation.x - 10.5 * dt);
    } else {
      chassisGroup.rotation.x = wrapRad(
        chassisGroup.rotation.x + wrapRad(this.pitchVisual - chassisGroup.rotation.x) * (1 - Math.exp(-12 * dt)),
      );
    }

    if (skipDriverAnim) {
      this.driverAnimAccum = 0;
    } else if (throttleDriver) {
      this.driverAnimAccum = Math.min(0.2, this.driverAnimAccum + dt);
      this.driverAnimParity = !this.driverAnimParity;
      if (this.driverAnimParity) {
        const animDt = this.driverAnimAccum;
        this.driverAnimAccum = 0;
        driverAnimator.updateDriving(animDt, {
          steer: this.steerVisual,
          drift: this.controlType === 'remote' ? this.driftDir : this.driftBlend,
          speed: this.forwardSpeed,
          boosting: this.boostTimer > 0,
          grounded: this.grounded,
          hit: this.spinoutTimer > 0 || this.launchTimer > 0 || this.scaleFlatTimer > 0,
          finished: this.finished,
          rank: this.rank,
        });
      }
    } else {
      const animDt = dt + this.driverAnimAccum;
      this.driverAnimAccum = 0;
      driverAnimator.updateDriving(animDt, {
        steer: this.steerVisual,
        drift: this.controlType === 'remote' ? this.driftDir : this.driftBlend,
        speed: this.forwardSpeed,
        boosting: this.boostTimer > 0,
        grounded: this.grounded,
        hit: this.spinoutTimer > 0 || this.launchTimer > 0 || this.scaleFlatTimer > 0,
        finished: this.finished,
        rank: this.rank,
      });
    }

    // Wheels (inside car/root with -90 deg X rotation: Z = chassis UP yaw steer, X = wheel spin)
    // ZYX Euler applies Z yaw first around chassis UP, then X spin around steered axle.
    for (const fw of frontWheels) {
      fw.rotation.order = 'ZYX';
      fw.rotation.z = this.steerVisual * 0.45;
      fw.rotation.x = this.wheelSpin;
    }
    for (const rw of rearWheels) {
      rw.rotation.x = this.wheelSpin;
    }
    if (steeringWheel && this.visual.steeringWheelBaseQuat) {
      _tmpQuat.setFromAxisAngle(_tmpAxisZ, -this.steerVisual * 0.65);
      steeringWheel.quaternion.copy(this.visual.steeringWheelBaseQuat).multiply(_tmpQuat);
    } else if (steeringWheel) {
      steeringWheel.rotation.z = -this.steerVisual * 0.65;
    }
  }

  public toNetState(): NetKartState {
    const draggingKind: 0 | 1 | 2 =
      this.draggingProp === 'banana' ? 1 : this.draggingProp === 'green_shell' ? 2 : 0;
    return {
      id: this.id,
      carId: this.car.id,
      x: r2(this.pos.x),
      y: r2(this.pos.y),
      z: r2(this.pos.z),
      yaw: r3(this.yaw),
      vx: r2(this.vel.x),
      vy: r2(this.vel.y),
      vz: r2(this.vel.z),
      forwardSpeed: r2(this.forwardSpeed),
      steerVisual: r2(this.steerVisual),
      driftDir: this.driftDir,
      driftLevel: this.driftLevel,
      hopOffset: r2(this.hopOffset),
      grounded: this.grounded,
      boostTimer: r2(this.boostTimer),
      spinoutTimer: r2(this.spinoutTimer),
      launchTimer: r2(this.launchTimer),
      invincibleTimer: r2(this.invincibleTimer),
      scaleBigTimer: r2(this.scaleBigTimer),
      scaleSmallTimer: r2(this.scaleSmallTimer),
      scaleFlatTimer: r2(this.scaleFlatTimer),
      thunderCloudTimer: r2(this.thunderCloudTimer),
      inkedTimer: r2(this.inkedTimer),
      autopilotTimer: r2(this.autopilotTimer),
      heldProp: this.heldProp,
      heldCount: this.heldCount,
      rouletteTimer: r2(this.rouletteTimer),
      lap: this.lap,
      trackS: r2(this.trackS),
      totalProgress: r2(this.totalProgress),
      rank: this.rank,
      finished: this.finished,
      finishTime: r2(this.finishTime),
      wrongWay: this.wrongWay,
      draggingKind,
      slipstreamActive: this.slipstreamActive,
      airTrickActive: this.airTrickTimer > 0,
    };
  }

  public toCompactNetTuple(): NetCompactKartTuple {
    const flags =
      (this.grounded ? 1 : 0) |
      (this.finished ? 2 : 0) |
      (this.wrongWay ? 4 : 0) |
      (this.slipstreamActive ? 8 : 0) |
      (this.airTrickTimer > 0 ? 16 : 0);
    const propIdx = Math.max(0, PROP_ORDER.indexOf(this.heldProp));
    const draggingKind = this.draggingProp === 'banana' ? 1 : this.draggingProp === 'green_shell' ? 2 : 0;
    return [
      this.id,
      r2(this.pos.x),
      r2(this.pos.y),
      r2(this.pos.z),
      r3(this.yaw),
      r2(this.vel.x),
      r2(this.vel.y),
      r2(this.vel.z),
      r2(this.forwardSpeed),
      r2(this.steerVisual),
      this.driftDir,
      this.driftLevel,
      r2(this.hopOffset),
      flags,
      r2(this.boostTimer),
      r2(this.spinoutTimer),
      r2(this.launchTimer),
      r2(this.invincibleTimer),
      r2(this.scaleBigTimer),
      r2(this.scaleSmallTimer),
      r2(this.scaleFlatTimer),
      r2(this.thunderCloudTimer),
      r2(this.inkedTimer),
      r2(this.autopilotTimer),
      propIdx,
      this.heldCount,
      r2(this.rouletteTimer),
      this.lap,
      r2(this.trackS),
      r2(this.totalProgress),
      this.rank,
      r2(this.finishTime),
      draggingKind,
    ];
  }

  public applyRemoteState(st: NetKartState, snapAll = false): void {
    if (!Number.isFinite(st.x) || !Number.isFinite(st.y) || !Number.isFinite(st.z) || !Number.isFinite(st.yaw)) {
      return;
    }
    const hopOffset = Number.isFinite(st.hopOffset) ? st.hopOffset : 0;
    const vx = Number.isFinite(st.vx) ? st.vx : 0;
    const vy = Number.isFinite(st.vy) ? st.vy : 0;
    const vz = Number.isFinite(st.vz) ? st.vz : 0;
    const forwardSpeed = Number.isFinite(st.forwardSpeed) ? st.forwardSpeed : 0;
    const dx = st.x - this.pos.x;
    const dy = st.y - this.pos.y;
    const dz = st.z - this.pos.z;
    const jumpDistSq = dx * dx + dy * dy + dz * dz;

    this.remoteTargetPos.set(st.x, st.y, st.z);
    this.remoteTargetYaw = st.yaw;
    this.remoteTargetHop = hopOffset;
    const snap = snapAll || !this.hasRemoteTarget || this.shouldSnapRemote(jumpDistSq);
    this.bufferRemoteFrame(snap);
    if (snap) {
      this.renderPoseRevision++;
      this.pos.set(st.x, st.y, st.z);
      this.prevPos.copy(this.pos);
      this.yaw = st.yaw;
      this.prevYaw = st.yaw;
      this.hopOffset = hopOffset;
      this.prevHopOffset = hopOffset;
      this.hasRemoteTarget = true;
    }

    this.vel.set(vx, vy, vz);
    this.forwardSpeed = forwardSpeed;
    this.steerVisual = st.steerVisual;
    this.driftDir = st.driftDir;
    this.drifting = st.driftDir !== 0;
    this.driftLevel = st.driftLevel;
    this.grounded = st.grounded;
    this.boostTimer = st.boostTimer;
    this.spinoutTimer = st.spinoutTimer;
    this.launchTimer = st.launchTimer;
    this.invincibleTimer = st.invincibleTimer;
    this.scaleBigTimer = st.scaleBigTimer;
    this.scaleSmallTimer = st.scaleSmallTimer;
    this.scaleFlatTimer = st.scaleFlatTimer;
    this.thunderCloudTimer = st.thunderCloudTimer;
    this.inkedTimer = st.inkedTimer;
    this.autopilotTimer = st.autopilotTimer;
    this.heldProp = st.heldProp;
    this.heldCount = st.heldCount;
    this.rouletteTimer = st.rouletteTimer;
    this.lap = st.lap;
    this.trackS = st.trackS;
    this.totalProgress = st.totalProgress;
    this.rank = st.rank;
    this.finished = st.finished;
    this.finishTime = st.finishTime;
    this.wrongWay = st.wrongWay;
    if (st.draggingKind !== undefined) {
      this.draggingProp = st.draggingKind === 1 ? 'banana' : st.draggingKind === 2 ? 'green_shell' : null;
    }
    if (st.slipstreamActive !== undefined) {
      this.slipstreamActive = st.slipstreamActive;
    }
    if (st.airTrickActive !== undefined) {
      if (st.airTrickActive) {
        if (this.airTrickTimer <= 0) this.airTrickTimer = 0.55;
      } else {
        this.airTrickTimer = 0;
      }
    }
  }

  private shouldSnapRemote(distanceSq: number): boolean {
    const previous = this.remoteFrames.at(-1);
    if (!previous) return distanceSq > 256;
    const age = Math.max(0, performance.now() / 1000 - previous.time);
    const allowance = 16 + Math.min(0.65, age) * Math.max(14, Math.abs(this.forwardSpeed));
    return distanceSq > allowance * allowance;
  }

  private bufferRemoteFrame(reset: boolean): void {
    const now = performance.now() / 1000;
    const previous = this.remoteFrames.at(-1);
    if (reset) {
      this.remoteFrames.length = 0;
      this.remoteInterval = 0.05;
      this.remoteJitter = 0;
      this.remoteFrameTime = now;
    } else if (previous) {
      const interval = Math.min(0.35, now - previous.time);
      if (interval > 0.008) {
        this.remoteJitter += (Math.abs(interval - this.remoteInterval) - this.remoteJitter) * 0.13;
        this.remoteInterval += (interval - this.remoteInterval) * 0.13;
      }
    }
    const time = Math.max(now, (this.remoteFrames.at(-1)?.time ?? 0) + 0.004);
    this.remoteFrames.push({ time, pos: this.remoteTargetPos.clone(), yaw: this.remoteTargetYaw, hop: this.remoteTargetHop });
    if (this.remoteFrames.length > 10) this.remoteFrames.shift();
  }

  public stepRemote(dt: number, collision: TrackCollision): boolean {
    this.capturePrevState();
    if (this.hasRemoteTarget && this.remoteFrames.length) {
      const now = performance.now() / 1000;
      const delay = THREE.MathUtils.clamp(this.remoteInterval * 1.15 + this.remoteJitter * 2.4, 0.065, 0.25);
      this.remoteFrameTime = Math.max(this.remoteFrameTime, now - delay);
      while (this.remoteFrames.length > 2 && this.remoteFrames[1].time <= this.remoteFrameTime) this.remoteFrames.shift();
      const a = this.remoteFrames[0];
      const b = this.remoteFrames[1] ?? a;
      const blend = THREE.MathUtils.clamp((this.remoteFrameTime - a.time) / Math.max(0.001, b.time - a.time), 0, 1);
      const predict = THREE.MathUtils.clamp(this.remoteFrameTime - b.time, 0, 0.13);
      this.remotePredicted.copy(a.pos).lerp(b.pos, blend);
      this.remoteMotion.copy(this.vel);
      if (this.grounded) this.remoteMotion.y = 0;
      if (predict > 0) {
        this.remoteMotion.multiplyScalar(predict);
        const horizontal = Math.hypot(this.remoteMotion.x, this.remoteMotion.z);
        if (horizontal > 0.001) {
          const wall = collision.raycastWall(b.pos, this.remoteMotion, horizontal + 0.65);
          this.remoteMotion.multiplyScalar(THREE.MathUtils.clamp((wall - 0.65) / horizontal, 0, 1));
        }
        this.remotePredicted.add(this.remoteMotion);
      }
      const alpha = 1 - Math.exp(-19 * dt);
      this.pos.lerp(this.remotePredicted, alpha);
      const yaw = a.yaw + THREE.MathUtils.euclideanModulo(b.yaw - a.yaw + Math.PI, 2 * Math.PI) * blend - Math.PI * blend;
      const error = THREE.MathUtils.euclideanModulo(yaw - this.yaw + Math.PI, 2 * Math.PI) - Math.PI;
      this.yaw += error * alpha;
      this.hopOffset += (THREE.MathUtils.lerp(a.hop, b.hop, blend) - this.hopOffset) * alpha;
      if (now - b.time > delay + 0.22) {
        const damping = Math.exp(-7 * dt);
        this.vel.multiplyScalar(damping);
        this.forwardSpeed *= damping;
      }
    }

    const gh = collision.raycastGround(this.pos.x, this.pos.y + 1.2, this.pos.z, 10, 1.65, this.scratchGroundHit);
    if (gh.hit && Math.abs(this.pos.y - gh.y) < 1.6) {
      this.groundNormal.lerp(gh.normal, Math.min(1, 14 * dt)).normalize();
      this.surface = gh.surface;
    } else {
      this.groundNormal.lerp(_tmpUp.set(0, 1, 0), Math.min(1, 6 * dt)).normalize();
    }

    this.wheelSpin += this.forwardSpeed * dt * 2.2;
    const targetRemoteBlend = this.drifting ? this.driftDir : 0;
    this.driftBlend += (targetRemoteBlend - this.driftBlend) * Math.min(1, 8 * dt);
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.spinoutTimer > 0) this.spinoutTimer = Math.max(0, this.spinoutTimer - dt);
    if (this.launchTimer > 0) this.launchTimer = Math.max(0, this.launchTimer - dt);
    if (this.invincibleTimer > 0) this.invincibleTimer = Math.max(0, this.invincibleTimer - dt);
    if (this.scaleBigTimer > 0) this.scaleBigTimer = Math.max(0, this.scaleBigTimer - dt);
    if (this.scaleSmallTimer > 0) this.scaleSmallTimer = Math.max(0, this.scaleSmallTimer - dt);
    if (this.scaleFlatTimer > 0) this.scaleFlatTimer = Math.max(0, this.scaleFlatTimer - dt);
    if (this.inkedTimer > 0) this.inkedTimer = Math.max(0, this.inkedTimer - dt);
    if (this.autopilotTimer > 0) this.autopilotTimer = Math.max(0, this.autopilotTimer - dt);
    if (this.airTrickTimer > 0) this.airTrickTimer = Math.max(0, this.airTrickTimer - dt);
    if (this.flightGraceTimer > 0) this.flightGraceTimer = Math.max(0, this.flightGraceTimer - dt);
    if (this.thunderTransferCooldown > 0) this.thunderTransferCooldown = Math.max(0, this.thunderTransferCooldown - dt);
    if (this.thunderCloudTimer <= 0) return false;
    this.thunderCloudTimer = Math.max(0, this.thunderCloudTimer - dt);
    return this.thunderCloudTimer === 0;
  }
}

export function resolveKartCollisions(
  karts: KartEntity[],
  audio: AudioManager,
  onRemoteBump?: (kart: KartEntity, vx: number, vz: number, dx: number, dz: number) => void,
): void {
  const collisionReach = (kart: KartEntity, nx: number, nz: number, scale: number) => {
    const longitudinal = Math.sin(kart.yaw) * nx + Math.cos(kart.yaw) * nz;
    const lateral = Math.cos(kart.yaw) * nx - Math.sin(kart.yaw) * nz;
    return scale * Math.hypot(1.25 * longitudinal, 0.88 * lateral);
  };
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    if (a.isInTransition) continue;
    const ra = a.scaleBigTimer > 0 ? 1.6 : a.scaleSmallTimer > 0 ? 0.7 : 1.05;
    const ma = a.car.stats.mass || 2000;
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (b.isInTransition) continue;
      const rb = b.scaleBigTimer > 0 ? 1.6 : b.scaleSmallTimer > 0 ? 0.7 : 1.05;
      const mb = b.car.stats.mass || 2000;
      const maxDist = 1.25 * (ra + rb);

      const dx = b.pos.x - a.pos.x;
      const dy = b.pos.y - a.pos.y;
      const dz = b.pos.z - a.pos.z;
      if (Math.abs(dy) > 0.77 * (ra + rb)) continue;
      const distSq = dx * dx + dz * dz;
      if (distSq >= maxDist * maxDist) continue;

      const dist = Math.sqrt(distSq);
      const nx = dist > 0.001 ? dx / dist : Math.cos(a.yaw);
      const nz = dist > 0.001 ? dz / dist : -Math.sin(a.yaw);
      const pen = collisionReach(a, nx, nz, ra) + collisionReach(b, nx, nz, rb) - dist;
      if (pen <= 0) continue;
      const wa = mb / (ma + mb);
      const wb = ma / (ma + mb);

      a.pos.x -= nx * pen * wa;
      a.pos.z -= nz * pen * wa;
      b.pos.x += nx * pen * wb;
      b.pos.z += nz * pen * wb;

      // Elastic bump
      const rvx = b.vel.x - a.vel.x;
      const rvz = b.vel.z - a.vel.z;
      const vn = rvx * nx + rvz * nz;
      if (vn < 0) {
        const imp = Math.min(20, -vn * 1.35 + Math.min(3, pen * 2));
        a.vel.x -= nx * imp * wa;
        a.vel.z -= nz * imp * wa;
        b.vel.x += nx * imp * wb;
        b.vel.z += nz * imp * wb;
        a.forwardSpeed = Math.max(0, Math.sin(a.yaw) * a.vel.x + Math.cos(a.yaw) * a.vel.z);
        b.forwardSpeed = Math.max(0, Math.sin(b.yaw) * b.vel.x + Math.cos(b.yaw) * b.vel.z);
        if (onRemoteBump && imp > 2.5) {
          if (a.controlType === 'remote') onRemoteBump(a, -nx * imp * wa, -nz * imp * wa, -nx * pen * wa, -nz * pen * wa);
          if (b.controlType === 'remote') onRemoteBump(b, nx * imp * wb, nz * imp * wb, nx * pen * wb, nz * pen * wb);
        }
      }

      // Crush mechanic (Big Mushroom / Lucky Star)
      if ((a.scaleBigTimer > 0 || a.invincibleTimer > 0) && b.invincibleTimer <= 0 && b.scaleBigTimer <= 0) {
        if (b.scaleFlatTimer <= 0) {
          b.forwardSpeed *= 0.3;
          if (a.isPlayer || b.isPlayer) void audio.playSfx(52701, 0.8);
        }
        b.scaleFlatTimer = 2.5;
      } else if ((b.scaleBigTimer > 0 || b.invincibleTimer > 0) && a.invincibleTimer <= 0 && a.scaleBigTimer <= 0) {
        if (a.scaleFlatTimer <= 0) {
          a.forwardSpeed *= 0.3;
          if (a.isPlayer || b.isPlayer) void audio.playSfx(52701, 0.8);
        }
        a.scaleFlatTimer = 2.5;
      }

      // ThunderCloud transfer on bump!
      if (a.thunderTransferCooldown <= 0 && b.thunderTransferCooldown <= 0) {
        if (a.thunderCloudTimer > 0 && b.thunderCloudTimer <= 0) {
          b.thunderCloudTimer = a.thunderCloudTimer;
          a.thunderCloudTimer = 0;
          a.thunderTransferCooldown = 0.45;
          b.thunderTransferCooldown = 0.45;
        } else if (b.thunderCloudTimer > 0 && a.thunderCloudTimer <= 0) {
          a.thunderCloudTimer = b.thunderCloudTimer;
          b.thunderCloudTimer = 0;
          a.thunderTransferCooldown = 0.45;
          b.thunderTransferCooldown = 0.45;
        }
      }
    }
  }
}
/*! @preserve provenance:NyxKy */
