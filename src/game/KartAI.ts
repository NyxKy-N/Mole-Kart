/* @internal nk-ref:NyxKy */
import type { AiDifficulty, PropType } from '../types';
import type { FunMaker } from './FunMaker';
import type { KartEntity, KartInput } from './KartPhysics';
import type { ProgressSample, RaceGraph } from './RaceGraph';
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
  debug?: boolean;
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

type ItemBoxTarget = { pos: { x: number; y: number; z: number }; active: boolean };
export interface AiDrivingDebug {
  target: { x: number; z: number };
  action: 'racing' | 'box' | 'merge' | 'jump';
  brake?: { x: number; y: number; z: number };
  braking: boolean;
}

export class KartAI {
  public drivingDebug?: AiDrivingDebug;
  private laneOffset: number;
  private itemDelay = 1.5;
  private stuckTimer = 0;
  private rubberTimer = 0;
  private defensiveHoldTimer = 0;
  private lastHeldProp: PropType = 'NONE';
  private difficulty: AiDifficulty;
  private profile: AiProfile;
  private boxTarget?: { box: ItemBoxTarget; lane: number; distance: number };
  private boxRefresh = 0;
  private mergeTime = 0;
  private mergeLane = 0;
  private cachedGraph: RaceGraph | null = null;
  private boxSampleCache = new WeakMap<ItemBoxTarget, ProgressSample>();
  private padSampleCache = new WeakMap<object, ProgressSample>();
  private readonly scratchLookahead = { x: 0, z: 0, tangentX: 0, tangentZ: 0, maxSpeed: null as number | null };

  constructor(private slotIndex: number, difficulty: AiDifficulty = 'normal', mirrored = false) {
    const lanes = [-3.2, 2.8, -1.6, 1.8, 0.2];
    this.laneOffset = lanes[slotIndex % lanes.length] * (mirrored ? -1 : 1);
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
    this.boxTarget = undefined;
    this.boxRefresh = 0;
    this.mergeTime = 0;
    this.drivingDebug = undefined;
    this.itemDelay = this.profile.itemDelayMin + Math.random() * this.profile.itemDelaySpan;
  }

  computeInput(
    kart: KartEntity,
    player: KartEntity | null,
    graph: RaceGraph,
    dt: number,
    propBoxes: ItemBoxTarget[],
    collision?: TrackCollision,
    canMove = true,
    ctx?: KartAiContext,
  ): KartInput {
    if (!canMove) {
      this.stuckTimer = 0;
      return { throttle: 0, steer: 0, drift: false, useItem: false };
    }

    const prof = this.profile;
    const isAdvanced =
      this.difficulty === 'hard' ||
      this.difficulty === 'expert' ||
      this.difficulty === 'master' ||
      this.difficulty === 'legend';
    const isMasterTier = this.difficulty === 'master' || this.difficulty === 'legend';
    if (this.cachedGraph !== graph) {
      this.cachedGraph = graph;
      this.boxSampleCache = new WeakMap();
      this.padSampleCache = new WeakMap();
    }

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

    const seeking = !launch && kart.heldProp === 'NONE' && kart.rouletteTimer <= 0 &&
      (this.slotIndex % 2 === 0 || prof.boxSeekChance >= 0.8);
    this.boxRefresh -= dt;
    this.mergeTime = Math.max(0, this.mergeTime - dt);
    if (this.boxTarget && kart.heldProp !== 'NONE' && kart.rouletteTimer > 0) {
      this.mergeLane = this.pickMergeLane(kart, graph, this.boxTarget.lane, ctx?.allKarts ?? []);
      this.mergeTime = 1.65;
    }
    if (!seeking) {
      this.boxTarget = undefined;
    } else if (this.boxRefresh <= 0 || (this.boxTarget && !this.boxTarget.box.active)) {
      this.boxTarget = this.pickBox(kart, graph, propBoxes, fwdX, fwdZ, ctx?.allKarts ?? []);
      this.boxRefresh = 0.16;
    }
    if (this.boxTarget) {
      targetLane = this.boxTarget.lane;
    } else if (this.mergeTime > 0) {
      const blend = Math.min(1, (1.65 - this.mergeTime) / 0.28, this.mergeTime / 0.45);
      targetLane += (this.mergeLane - targetLane) * blend;
    }

    // Hard/Expert/Master/Legend: steer toward boost pads & jump platforms within 26m ahead when aligned
    if (!this.boxTarget && this.mergeTime <= 0 && isAdvanced && (ctx?.speedUps?.length || ctx?.jumpPlatforms?.length)) {
      let bestPadDist = 26;
      let bestPadLat: number | null = null;
      const checkPad = (pad: { pos: [number, number, number] }) => {
        const [px, py, pz] = pad.pos;
        if (Math.abs(py - kart.pos.y) >= 5.0) return;
        const dx = px - kart.pos.x;
        const dz = pz - kart.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 2 && dist < bestPadDist && (dx * fwdX + dz * fwdZ) / dist > 0.78) {
          bestPadDist = dist;
          let padRoute = this.padSampleCache.get(pad);
          if (!padRoute) {
            padRoute = graph.projectPosition(px, pz, py);
            this.padSampleCache.set(pad, padRoute);
          }
          const maxLat = Math.min(5.5, padRoute.roadWidth * 0.45);
          bestPadLat = Math.max(-maxLat, Math.min(maxLat, padRoute.lateralOffset));
        }
      };
      if (ctx.speedUps) {
        for (const pad of ctx.speedUps) checkPad(pad);
      }
      if (ctx.jumpPlatforms) {
        for (const pad of ctx.jumpPlatforms) checkPad(pad);
      }
      if (bestPadLat !== null) {
        const blend = isMasterTier ? 0.85 : 0.68;
        targetLane = targetLane * (1 - blend) + bestPadLat * blend;
      }
    }

    // Hard/Expert/Master/Legend: lateral repulsion around hazards & live stunNpcs within 22m ahead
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
              const strength = (1 - fwdDist / 22) * (isMasterTier ? 5.2 : 4.0);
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
              const strength = (1 - fwdDist / 22) * (isMasterTier ? 5.4 : 4.2);
              avoidDelta += pushDir * strength;
            }
          }
        }
      }
      if (avoidDelta !== 0) {
        targetLane = Math.max(-5.5, Math.min(5.5, targetLane + avoidDelta));
      }
    }

    const aimDistance = this.boxTarget ? Math.min(lookDist, Math.max(3, this.boxTarget.distance)) : lookDist;
    const target = graph.getLookaheadTarget(
      kart.currentEdge,
      kart.pos.x,
      kart.pos.z,
      launch ? Math.min(aimDistance, launchAhead) : aimDistance,
      launch ? 0 : targetLane,
      !ctx?.courseLaunches,
      this.scratchLookahead,
    );
    if (launch && kart.grounded) {
      const weight = Math.max(0.36, Math.min(1, (37 - launchAhead) / 22));
      target.x += (launch.pos[0] - target.x) * weight;
      target.z += (launch.pos[2] - target.z) * weight;
    }
    const desiredYaw = Math.atan2(target.x - kart.pos.x, target.z - kart.pos.z);
    let err = desiredYaw - kart.yaw;
    if (!Number.isFinite(err)) {
      err = 0;
    } else {
      err = (err + Math.PI) % (Math.PI * 2);
      err = err < 0 ? err + Math.PI : err - Math.PI;
    }

    const steer = Math.max(-1, Math.min(1, err * prof.steerGain));
    const iceBrake = kart.iceGrip > 0.65 && !launch && Math.abs(err) > 0.62 && kart.forwardSpeed > 23;
    const throttle = iceBrake ? -0.22 : launch && kart.grounded && Math.abs(err) > 0.62 && kart.forwardSpeed > 20
      ? 0.12 : Math.abs(err) > 1.15 && kart.forwardSpeed > 18 ? prof.cornerSlowFactor : 1.0;
    if (ctx?.debug) {
      const braking = throttle < 0.95;
      const brake = braking && !this.drivingDebug?.braking
        ? { x: kart.pos.x, y: kart.pos.y, z: kart.pos.z } : this.drivingDebug?.brake;
      this.drivingDebug = {
        target: { x: target.x, z: target.z },
        action: launch ? 'jump' : this.boxTarget ? 'box' : this.mergeTime > 0 ? 'merge' : 'racing',
        brake,
        braking,
      };
    } else {
      this.drivingDebug = undefined;
    }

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

  private pickBox(
    kart: KartEntity, graph: RaceGraph, boxes: ItemBoxTarget[], fwdX: number, fwdZ: number, rivals: readonly KartEntity[],
  ): typeof this.boxTarget {
    let best: typeof this.boxTarget;
    let bestScore = Infinity;
    for (const box of boxes) {
      if (!box.active || Math.abs(box.pos.y - kart.pos.y - 1.3) > 3.2) continue;
      const dx = box.pos.x - kart.pos.x, dz = box.pos.z - kart.pos.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 29 || dx * fwdX + dz * fwdZ < distance * 0.62) continue;
      let route = this.boxSampleCache.get(box);
      if (!route) {
        route = graph.projectPosition(box.pos.x, box.pos.z, box.pos.y - 1.3);
        this.boxSampleCache.set(box, route);
      }
      const ahead = (route.s - kart.trackS + graph.lapLength) % graph.lapLength;
      if (ahead > 34 || Math.abs(route.lateralOffset) > route.roadWidth * 0.5 + 2.45) continue;
      const contested = rivals.some(rival => {
        if (rival.id === kart.id || rival.finished || rival.heldProp !== 'NONE' || Math.abs(box.pos.y - rival.pos.y - 1.3) > 3.2) return false;
        const rx = box.pos.x - rival.pos.x, rz = box.pos.z - rival.pos.z;
        return rx * Math.sin(rival.yaw) + rz * Math.cos(rival.yaw) > 0 &&
          Math.hypot(rx, rz) / Math.max(10, rival.forwardSpeed) + 0.15 < distance / Math.max(10, kart.forwardSpeed);
      });
      const score = distance + Math.abs(route.lateralOffset - this.laneOffset) * (1.7 - this.profile.boxSeekChance) +
        (contested ? 10 : 0) - (box === this.boxTarget?.box ? 4 : 0);
      if (score >= bestScore) continue;
      bestScore = score;
      best = { box, lane: route.lateralOffset, distance: ahead };
    }
    return best;
  }

  private pickMergeLane(kart: KartEntity, graph: RaceGraph, boxLane: number, rivals: readonly KartEntity[]): number {
    const route = graph.projectPosition(kart.pos.x, kart.pos.z, kart.pos.y);
    const width = Math.min(5.5, route.roadWidth * 0.38);
    const clamp = (lane: number) => Math.max(-width, Math.min(width, lane));
    const nearby = rivals.filter(rival => rival.id !== kart.id && !rival.finished &&
      Math.abs(rival.pos.y - kart.pos.y) < 3 && rival.pos.distanceToSquared(kart.pos) < 13 ** 2)
      .map(rival => graph.projectPosition(rival.pos.x, rival.pos.z, rival.pos.y).lateralOffset);
    let best = clamp(this.laneOffset);
    let bestScore = Infinity;
    for (const lane of [best, clamp(boxLane + 3.1), clamp(boxLane - 3.1), 0]) {
      const traffic = nearby.reduce((sum, other) => sum + Math.max(0, 3.6 - Math.abs(lane - other)), 0);
      const score = traffic * 2.8 + Math.abs(lane - this.laneOffset) * 0.3 + Math.abs(lane - boxLane) * 0.15;
      if (score < bestScore) {
        bestScore = score;
        best = lane;
      }
    }
    return best;
  }
}
/*! build-ref:NyxKy */
