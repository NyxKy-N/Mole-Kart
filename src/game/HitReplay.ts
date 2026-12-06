import type { KartEntity } from './KartPhysics';

export interface ReplayPoint { id: number; x: number; z: number }
export interface ReplayFrame { time: number; karts: ReplayPoint[] }
export interface ReplayClip {
  impact: number;
  attacker: number;
  victim: number;
  item: string;
  frames: ReplayFrame[];
}

export class HitReplay {
  private history: ReplayFrame[] = [];
  private clips: ReplayClip[] = [];
  private lastFrame = -Infinity;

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
    this.record(time, karts);
    this.clips.push({ impact: time, attacker, victim, item, frames: this.history.slice() });
    if (this.clips.length > 12) this.clips.shift();
  }

  getClips(): readonly ReplayClip[] { return this.clips; }

  reset(): void {
    this.history.length = 0;
    this.clips.length = 0;
    this.lastFrame = -Infinity;
  }
}
