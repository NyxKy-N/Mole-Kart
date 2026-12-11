// @origin NyxKy
import type { AiDifficulty, FunMakerConfig } from '../types';
import type { KartEntity } from './KartPhysics';

export const DEFAULT_FUNMAKER_CONFIG: FunMakerConfig = {
  refreshTimeLength: 4.0,
  visibleInterval: [-50, 100],
  checkPointRatio: 0.8,
  finalRushDistance: 300,
  finalRushSpeedDelta: -5,
  visibleSpeed: {
    '0': [18, 27],
    '1': [25, 31],
    '2': [25, 34],
  },
  invisibleSpeed: {
    '0': [14, 31],
    '1': [21, 35],
    '2': [25, 40],
  },
};

export class FunMaker {
  private readonly cfg: FunMakerConfig;
  private difficulty: AiDifficulty;
  private readonly totalLaps: number;
  private readonly lapLength: number;

  private timer = 0;
  private phase: 'A' | 'B' | 'C' = 'A';
  private readonly expectedSpeeds = new Map<number, number>();
  private readonly finalRushChecked = new Set<number>();

  constructor(
    cfg: FunMakerConfig | undefined,
    difficulty: AiDifficulty,
    totalLaps: number,
    lapLength: number,
  ) {
    this.cfg = cfg ?? DEFAULT_FUNMAKER_CONFIG;
    this.difficulty = difficulty;
    this.totalLaps = Math.max(1, totalLaps);
    this.lapLength = Math.max(100, lapLength);
  }

  public setDifficulty(difficulty: AiDifficulty): void {
    this.difficulty = difficulty;
  }

  public getPhase(): 'A' | 'B' | 'C' {
    return this.phase;
  }

  private getDifficultyKey(): { key: '0' | '1' | '2'; masterDelta: number; initScale: number } {
    switch (this.difficulty) {
      case 'beginner':
        return { key: '0', masterDelta: -3, initScale: 0.7 };
      case 'easy':
        return { key: '0', masterDelta: 0, initScale: 0.82 };
      case 'normal':
        return { key: '1', masterDelta: 0, initScale: 0.94 };
      case 'hard':
        return { key: '2', masterDelta: 0, initScale: 1.03 };
      case 'expert':
        return { key: '2', masterDelta: 1.1, initScale: 1.06 };
      case 'master':
        return { key: '2', masterDelta: 2.2, initScale: 1.09 };
      case 'legend':
        return { key: '2', masterDelta: 3.6, initScale: 1.15 };
    }
  }

  private getBand(visible: boolean): [number, number] {
    const { key, masterDelta } = this.getDifficultyKey();
    const src = visible
      ? (this.cfg.visibleSpeed[key] ?? DEFAULT_FUNMAKER_CONFIG.visibleSpeed[key])
      : (this.cfg.invisibleSpeed[key] ?? DEFAULT_FUNMAKER_CONFIG.invisibleSpeed[key]);
    return [src[0] + masterDelta, src[1] + masterDelta];
  }

  private distanceInLapFromGoal(kart: KartEntity): number {
    if (!kart.passedHalf && kart.trackS > this.lapLength * 0.5) {
      return this.lapLength + (this.lapLength - kart.trackS);
    }
    return Math.max(0, this.lapLength - kart.trackS);
  }

  public initRacers(karts: KartEntity[]): void {
    this.expectedSpeeds.clear();
    this.finalRushChecked.clear();
    this.phase = 'A';
    this.timer = 0;
    const { initScale } = this.getDifficultyKey();
    const [minVis, maxVis] = this.getBand(true);
    for (const k of karts) {
      const base = k.car.stats.maxSpeed * initScale;
      this.expectedSpeeds.set(k.id, Math.min(maxVis, Math.max(minVis, base)));
    }
  }

  public reset(karts?: KartEntity[]): void {
    if (karts) {
      this.initRacers(karts);
    } else {
      this.expectedSpeeds.clear();
      this.finalRushChecked.clear();
      this.phase = 'A';
      this.timer = 0;
    }
  }

  public getTargetSpeed(racerId: number, fallback: number): number {
    return this.expectedSpeeds.get(racerId) ?? fallback;
  }

  public getSpeedMultiplier(kart: KartEntity): number {
    const base = Math.max(1, kart.car.stats.maxSpeed);
    const { initScale } = this.getDifficultyKey();
    const target = this.expectedSpeeds.get(kart.id) ?? base * initScale;
    return target / base;
  }

  private selectAnchorRacer(karts: KartEntity[]): KartEntity | null {
    if (karts.length === 0) return null;
    const humans = karts.filter((k) => k.controlType === 'local' || k.controlType === 'remote');
    if (humans.length === 0) {
      return karts[0];
    }
    let leader = humans[0];
    for (let i = 1; i < humans.length; i++) {
      const h = humans[i];
      if (h.finished && !leader.finished) {
        leader = h;
      } else if (h.finished && leader.finished) {
        if (h.finishTime < leader.finishTime) leader = h;
      } else if (!leader.finished && h.totalProgress > leader.totalProgress) {
        leader = h;
      }
    }
    return leader;
  }

  public update(dt: number, karts: KartEntity[]): void {
    if (karts.length === 0) return;
    if (this.expectedSpeeds.size === 0) {
      this.initRacers(karts);
    }

    this.timer += dt;
    if (this.timer < this.cfg.refreshTimeLength) return;
    this.timer = 0;

    const hero = this.selectAnchorRacer(karts);
    if (!hero) return;

    const npcs = karts.filter((k) => k.controlType === 'ai' && k.id !== hero.id);
    if (npcs.length === 0) return;

    const [visMin, visMax] = this.cfg.visibleInterval;
    const { initScale } = this.getDifficultyKey();

    if (this.phase === 'A') {
      const heroDistFromGoal = this.distanceInLapFromGoal(hero);
      const heroAtCheckPoint =
        hero.lap >= this.totalLaps &&
        heroDistFromGoal < this.cfg.checkPointRatio * this.lapLength;
      if (heroAtCheckPoint) {
        if (hero.rank === 1) {
          this.phase = 'B';
          for (const npc of npcs) {
            this.finalRushChecked.add(npc.id);
            const cur = this.expectedSpeeds.get(npc.id) ?? npc.car.stats.maxSpeed * initScale;
            const offset = npc.totalProgress - hero.totalProgress;
            const isVis = offset >= visMin && offset <= visMax;
            const [bMin, bMax] = this.getBand(isVis);
            this.expectedSpeeds.set(npc.id, Math.min(bMax, Math.max(bMin, cur + 3.5)));
          }
          return;
        }
        this.phase = 'C';
      }
    }

    for (const npc of npcs) {
      if (npc.finished) continue;
      const offset = npc.totalProgress - hero.totalProgress;
      const isVis = offset >= visMin && offset <= visMax;
      const [bMin, bMax] = this.getBand(isVis);
      let spd = this.expectedSpeeds.get(npc.id) ?? npc.car.stats.maxSpeed * initScale;

      if (this.phase === 'A') {
        if (hero.rank < npc.rank && offset < 0) {
          // NPC is behind anchor -> speed up
          spd += offset > -40 ? 2.0 : offset > -120 ? 3.5 : 5.5;
        } else if (hero.rank > npc.rank && offset > 0) {
          // NPC is ahead of anchor -> moderate slowdown so race stays competitive
          spd -= offset < 40 ? 1.5 : offset < 120 ? 2.5 : 4.0;
        } else {
          spd = npc.car.stats.maxSpeed * initScale;
        }
      } else if (this.phase === 'B') {
        const npcDistFromGoal = this.distanceInLapFromGoal(npc);
        if (this.finalRushChecked.has(npc.id) && npcDistFromGoal < this.cfg.finalRushDistance) {
          spd = bMax + this.cfg.finalRushSpeedDelta;
        }
      } else if (this.phase === 'C') {
        if (npc.rank < hero.rank && offset > 0) {
          spd -= 2.5;
        }
      }

      this.expectedSpeeds.set(npc.id, Math.min(bMax, Math.max(bMin, spd)));
    }
  }
}
/*! @preserve nk-sig:NyxKy */
