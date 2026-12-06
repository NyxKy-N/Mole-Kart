import type { AiDifficulty, PropType } from '../types';
import type { FunMaker } from './FunMaker';
import type { KartEntity, KartInput } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';

export interface KartAiContext {
  hazards?: Array<{ x: number; z: number; kind?: string }>;
  stunNpcs?: Array<{ pos: [number, number, number]; radius: number }>;
  speedUps?: Array<{ pos: [number, number, number] }>;
  jumpPlatforms?: Array<{ pos: [number, number, number] }>;
  courseLaunches?: Array<{ pos: [number, number, number]; distance: number }>;
  allKarts?: KartEntity[];
  funMaker?: FunMaker;
  incomingThreatDist?: number | null;
}

interface AiProfile {
  baseSpeed: number;
  rubberAheadMin: number;
  rubberMidAhead: number;
  rubberMidBehind: number;
  rubberBehindMax: number;
  turnMul: number;
  steerGain: number;
  cornerSlowFactor: number;
  driftThreshold: number;
  boxSeekChance: number;
  itemDelayMin: number;
  itemDelaySpan: number;
}

const BASE_AI_PROFILES = {
  easy: {
    baseSpeed: 0.80,
    rubberAheadMin: 0.70,
    rubberMidAhead: 0.76,
    rubberMidBehind: 0.88,
    rubberBehindMax: 0.96,
    turnMul: 1.05,
    steerGain: 1.75,
    cornerSlowFactor: 0.42,
    driftThreshold: 0.85,
    boxSeekChance: 0.35,
    itemDelayMin: 2.8,
    itemDelaySpan: 3.4,
  },
  normal: {
    baseSpeed: 0.93,
    rubberAheadMin: 0.82,
    rubberMidAhead: 0.89,
    rubberMidBehind: 1.02,
    rubberBehindMax: 1.10,
    turnMul: 1.20,
    steerGain: 2.15,
    cornerSlowFactor: 0.52,
    driftThreshold: 0.68,
    boxSeekChance: 0.65,
    itemDelayMin: 1.5,
    itemDelaySpan: 2.4,
  },
  hard: {
    baseSpeed: 1.02,
    rubberAheadMin: 0.92,
    rubberMidAhead: 0.98,
    rubberMidBehind: 1.09,
    rubberBehindMax: 1.18,
    turnMul: 1.32,
    steerGain: 2.45,
    cornerSlowFactor: 0.65,
    driftThreshold: 0.54,
    boxSeekChance: 0.88,
    itemDelayMin: 0.85,
    itemDelaySpan: 1.5,
  },
  master: {
    baseSpeed: 1.09,
    rubberAheadMin: 1.00,
    rubberMidAhead: 1.05,
    rubberMidBehind: 1.14,
    rubberBehindMax: 1.24,
    turnMul: 1.45,
    steerGain: 2.75,
    cornerSlowFactor: 0.78,
    driftThreshold: 0.42,
    boxSeekChance: 1.0,
    itemDelayMin: 0.35,
    itemDelaySpan: 0.9,
  },
} satisfies Partial<Record<AiDifficulty, AiProfile>>;

const AI_PROFILES: Record<AiDifficulty, AiProfile> = {
  ...BASE_AI_PROFILES,
  beginner: { ...BASE_AI_PROFILES.easy, baseSpeed: 0.69, cornerSlowFactor: 0.36, boxSeekChance: 0.2, itemDelayMin: 3.8 },
  expert: { ...BASE_AI_PROFILES.hard, baseSpeed: 1.055, cornerSlowFactor: 0.71, driftThreshold: 0.48, itemDelayMin: 0.6 },
  legend: { ...BASE_AI_PROFILES.master, baseSpeed: 1.15, cornerSlowFactor: 0.82, driftThreshold: 0.38, itemDelayMin: 0.25 },
};

export class KartAI {
  private laneOffset: number;
  private itemDelay = 1.5;
  private stuckTimer = 0;
  private rubberTimer = 0;
  private defensiveHoldTimer = 0;
  private lastHeldProp: PropType = 'NONE';
  private difficulty: AiDifficulty;
  private profile: AiProfile;

  constructor(private slotIndex: number, difficulty: AiDifficulty = 'normal') {
    const lanes = [-3.2, 2.8, -1.6, 1.8, 0.2];
    this.laneOffset = lanes[slotIndex % lanes.length];
    this.difficulty = difficulty;
    this.profile = AI_PROFILES[difficulty] ?? AI_PROFILES.normal;
  }

  public setDifficulty(difficulty: AiDifficulty): void {
    this.difficulty = difficulty;
    this.profile = AI_PROFILES[difficulty] ?? AI_PROFILES.normal;
  }

  reset(): void {
    this.stuckTimer = 0;
    this.rubberTimer = 0;
    this.defensiveHoldTimer = 0;
    this.lastHeldProp = 'NONE';
    this.itemDelay = this.profile.itemDelayMin + Math.random() * this.profile.itemDelaySpan;
  }

  computeInput(
    kart: KartEntity,
    player: KartEntity | null,
    graph: RaceGraph,
    dt: number,
    propBoxes: { pos: { x: number; z: number }; active: boolean }[],
    collision?: TrackCollision,
    canMove = true,
    ctx?: KartAiContext,
  ): KartInput {
    if (!canMove) {
      this.stuckTimer = 0;
      return { throttle: 0, steer: 0, drift: false, useItem: false };
    }

    const prof = this.profile;
    const isAdvanced = this.difficulty === 'hard' || this.difficulty === 'master';

    if (ctx?.funMaker) {
      kart.aiSpeedMul = ctx.funMaker.getSpeedMultiplier(kart);
      kart.aiTurnMul = prof.turnMul;
    } else {
      this.rubberTimer -= dt;
      if (this.rubberTimer <= 0) {
        this.rubberTimer = 1.1 + Math.random() * 0.7;
        if (player) {
          const distDiff = kart.totalProgress - player.totalProgress;
          if (distDiff > 85) {
            kart.aiSpeedMul = prof.rubberAheadMin;
          } else if (distDiff > 35) {
            kart.aiSpeedMul = prof.rubberMidAhead;
          } else if (distDiff < -80) {
            kart.aiSpeedMul = prof.rubberBehindMax;
          } else if (distDiff < -30) {
            kart.aiSpeedMul = prof.rubberMidBehind;
          } else {
            kart.aiSpeedMul = prof.baseSpeed + (this.slotIndex % 3) * 0.015;
          }
        } else {
          kart.aiSpeedMul = prof.baseSpeed;
        }
        kart.aiTurnMul = prof.turnMul;
      }
    }

    // Stuck detection -> recover to track
    if (Math.abs(kart.forwardSpeed) < 2.2 && kart.spinoutTimer <= 0 && kart.launchTimer <= 0) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 2.4) {
        this.stuckTimer = 0;
        if (collision) kart.respawnOnTrack(graph, collision);
      }
    } else {
      this.stuckTimer = 0;
    }

    // Look ahead on RaceGraph
    const lookDist = Math.max(12, Math.min(24, kart.forwardSpeed * 0.65));
    let targetLane = this.laneOffset;
    const fwdX = Math.sin(kart.yaw);
    const fwdZ = Math.cos(kart.yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let launch: { pos: [number, number, number]; distance: number } | undefined;
    let launchAhead = Infinity;
    if (ctx?.courseLaunches) {
      for (const pad of ctx.courseLaunches) {
        const ahead = (pad.distance - kart.trackS + graph.lapLength) % graph.lapLength;
        if (ahead < 1.4 || ahead > 36 || ahead >= launchAhead || Math.abs(pad.pos[1] - kart.pos.y) > 7.5) continue;
        launch = pad;
        launchAhead = ahead;
      }
    }

    // Seek active item boxes according to difficulty
    if (!launch && kart.heldProp === 'NONE' && kart.rouletteTimer <= 0 && (this.slotIndex % 2 === 0 || prof.boxSeekChance >= 0.8)) {
      for (const box of propBoxes) {
        if (!box.active) continue;
        const dx = box.pos.x - kart.pos.x;
        const dz = box.pos.z - kart.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 26 && dist > 3) {
          if ((dx * fwdX + dz * fwdZ) / dist > 0.72) {
            const lat = dx * rightX + dz * rightZ;
            targetLane = this.laneOffset * (1 - prof.boxSeekChance * 0.7) + lat * (prof.boxSeekChance * 0.7);
            break;
          }
        }
      }
    }

    // Hard/Master: steer toward boost pads & jump platforms within 26m ahead when aligned
    if (isAdvanced && (ctx?.speedUps?.length || ctx?.jumpPlatforms?.length)) {
      let bestPadDist = 26;
      let bestPadLat: number | null = null;
      const checkPad = (px: number, pz: number) => {
        const dx = px - kart.pos.x;
        const dz = pz - kart.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 2 && dist < bestPadDist && (dx * fwdX + dz * fwdZ) / dist > 0.78) {
          bestPadDist = dist;
          bestPadLat = dx * rightX + dz * rightZ;
        }
      };
      if (ctx.speedUps) {
        for (const pad of ctx.speedUps) checkPad(pad.pos[0], pad.pos[2]);
      }
      if (ctx.jumpPlatforms) {
        for (const pad of ctx.jumpPlatforms) checkPad(pad.pos[0], pad.pos[2]);
      }
      if (bestPadLat !== null) {
        const blend = this.difficulty === 'master' ? 0.85 : 0.68;
        targetLane = targetLane * (1 - blend) + bestPadLat * blend;
      }
    }

    // Hard/Master: lateral repulsion around hazards & live stunNpcs within 22m ahead
    if (isAdvanced) {
      let avoidDelta = 0;
      if (ctx?.hazards) {
        for (const h of ctx.hazards) {
          const dx = h.x - kart.pos.x;
          const dz = h.z - kart.pos.z;
          const fwdDist = dx * fwdX + dz * fwdZ;
          if (fwdDist > 0.5 && fwdDist < 22) {
            const lat = dx * rightX + dz * rightZ;
            const clearance = h.kind === 'bomb' ? 2.6 : 2.1;
            if (Math.abs(lat) < clearance) {
              const pushDir = lat >= 0 ? -1 : 1;
              const strength = (1 - fwdDist / 22) * (this.difficulty === 'master' ? 5.2 : 4.0);
              avoidDelta += pushDir * strength;
            }
          }
        }
      }
      if (ctx?.stunNpcs) {
        for (const npc of ctx.stunNpcs) {
          if (Math.abs(npc.pos[1] - kart.pos.y) > 5.0) continue;
          const dx = npc.pos[0] - kart.pos.x;
          const dz = npc.pos[2] - kart.pos.z;
          const fwdDist = dx * fwdX + dz * fwdZ;
          if (fwdDist > 0.5 && fwdDist < 22) {
            const lat = dx * rightX + dz * rightZ;
            const clearance = (npc.radius || 1.2) + 1.85;
            if (Math.abs(lat) < clearance) {
              const pushDir = lat >= 0 ? -1 : 1;
              const strength = (1 - fwdDist / 22) * (this.difficulty === 'master' ? 5.4 : 4.2);
              avoidDelta += pushDir * strength;
            }
          }
        }
      }
      if (avoidDelta !== 0) {
        targetLane = Math.max(-5.5, Math.min(5.5, targetLane + avoidDelta));
      }
    }

    const target = graph.getLookaheadTarget(kart.currentEdge, kart.pos.x, kart.pos.z,
      launch ? Math.min(lookDist, launchAhead) : lookDist, launch ? 0 : targetLane, !ctx?.courseLaunches);
    if (launch && kart.grounded) {
      const weight = Math.max(0.36, Math.min(1, (37 - launchAhead) / 22));
      target.x += (launch.pos[0] - target.x) * weight;
      target.z += (launch.pos[2] - target.z) * weight;
    }
    const desiredYaw = Math.atan2(target.x - kart.pos.x, target.z - kart.pos.z);
    let err = desiredYaw - kart.yaw;
    while (err > Math.PI) err -= Math.PI * 2;
    while (err < -Math.PI) err += Math.PI * 2;

    const steer = Math.max(-1, Math.min(1, err * prof.steerGain));
    const throttle = launch && kart.grounded && Math.abs(err) > 0.62 && kart.forwardSpeed > 20
      ? 0.12 : Math.abs(err) > 1.15 && kart.forwardSpeed > 18 ? prof.cornerSlowFactor : 1.0;

    // Smart item usage (including defensive hold in top 2 ranks for hard/master)
    let useItem = false;
    let throwDir: -1 | 0 | 1 = 0;
    if (kart.heldProp !== 'NONE' && kart.rouletteTimer <= 0) {
      if (kart.heldProp !== this.lastHeldProp) {
        this.defensiveHoldTimer = 0;
        this.lastHeldProp = kart.heldProp;
      }
      const isDefensive = kart.heldProp === 'BANANA' || kart.heldProp === 'TORTOISE_GREEN';
      if (isAdvanced && kart.rank <= 2 && isDefensive) {
        this.defensiveHoldTimer += dt;
        let threatBehind = ctx?.incomingThreatDist != null && ctx.incomingThreatDist <= 14;
        if (!threatBehind) {
          const kartsToCheck = ctx?.allKarts ?? (player ? [player] : []);
          for (const other of kartsToCheck) {
            if (other.id === kart.id || other.finished) continue;
            const dx = other.pos.x - kart.pos.x;
            const dz = other.pos.z - kart.pos.z;
            const behindDist = -(dx * fwdX + dz * fwdZ);
            const latDist = Math.abs(dx * rightX + dz * rightZ);
            if (behindDist > 0.5 && behindDist <= 14 && latDist < 4.5) {
              threatBehind = true;
              break;
            }
          }
        }
        if (threatBehind || this.defensiveHoldTimer >= 8.0) {
          useItem = true;
          throwDir = kart.heldProp === 'TORTOISE_GREEN' && threatBehind ? -1 : 0;
          this.defensiveHoldTimer = 0;
        }
      } else {
        this.itemDelay -= dt;
        if (this.itemDelay <= 0) {
          useItem = true;
          this.itemDelay = prof.itemDelayMin + Math.random() * prof.itemDelaySpan;
        }
      }
    } else {
      this.defensiveHoldTimer = 0;
      this.lastHeldProp = 'NONE';
      this.itemDelay = prof.itemDelayMin + Math.random() * prof.itemDelaySpan;
    }

    return {
      throttle,
      steer,
      drift: !launch && Math.abs(err) > prof.driftThreshold && kart.forwardSpeed > 22,
      useItem,
      throwDir,
    };
  }
}
