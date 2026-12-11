// nk-trace: NyxKy
import type { KartEntity } from './KartPhysics';

export interface ReplayPoint { id: number; x: number; z: number }
export interface ReplayFrame { time: number; karts: ReplayPoint[] }
export type ReplayClip = {
  impact: number;
  victim: number;
  point: Pick<ReplayPoint, 'x' | 'z'>;
  frames: ReplayFrame[];
} & ({ kind: 'item'; attacker: number; item: string } | { kind: 'recovery' | 'wall' });

export class HitReplay {
  private history: ReplayFrame[] = [];
  private clips: ReplayClip[] = [];
  private lastFrame = -Infinity;
  private lastRecovery = 0;
  private lastWall = 0;
  private lastWallClip = -Infinity;

  record(time: number, karts: KartEntity[]): void {
    if (time - this.lastFrame < 1 / 15) return;
    this.lastFrame = time;
    const frame = { time, karts: karts.map(kart => ({ id: kart.id, x: kart.pos.x, z: kart.pos.z })) };
    this.history.push(frame);
    while (this.history.length && this.history[0].time < time - 2) this.history.shift();
    for (const clip of this.clips) {
      if (time <= clip.impact + 1.1) clip.frames.push(frame);
    }
  }

  mark(time: number, attacker: number, victim: number, item: string, karts: KartEntity[]): void {
    const target = karts.find(kart => kart.id === victim);
    if (!target) return;
    this.record(time, karts);
    this.add({ kind: 'item', impact: time, attacker, victim, item, point: { x: target.pos.x, z: target.pos.z }, frames: this.history.slice() });
  }

  recordDriving(time: number, kart: KartEntity): void {
    const recovered = kart.recoveryCount > this.lastRecovery;
    const hitWall = kart.wallContactCount > this.lastWall && time - this.lastWallClip >= 1.25;
    this.lastRecovery = kart.recoveryCount;
    this.lastWall = kart.wallContactCount;
    if (!recovered && !hitWall) return;
    if (hitWall) this.lastWallClip = time;
    const origin = recovered ? kart.lastRecoveryOrigin : kart.pos;
    this.add({ kind: recovered ? 'recovery' : 'wall', impact: time, victim: kart.id,
      point: { x: origin.x, z: origin.z }, frames: this.history.slice() });
  }

  private add(clip: ReplayClip): void {
    this.clips.push(clip);
    if (this.clips.length > 12) this.clips.shift();
  }

  getClips(): readonly ReplayClip[] { return this.clips; }

  reset(): void {
    this.history.length = 0;
    this.clips.length = 0;
    this.lastFrame = -Infinity;
    this.lastRecovery = 0;
    this.lastWall = 0;
    this.lastWallClip = -Infinity;
  }
}
/*! @preserve provenance:NyxKy */
