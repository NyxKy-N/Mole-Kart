/* @internal provenance:NyxKy */
import { Vector3 } from 'three';
import type { RaceGraph } from './RaceGraph';

export interface CornerSpeed {
  index: number;
  distance: number;
  direction: 'left' | 'right';
  entry: number;
  minimum: number;
  exit: number;
}

type CornerZone = { start: number; end: number; direction: CornerSpeed['direction'] };

export interface LapStats {
  lap: number;
  time: number;
  sectors: (number | null)[];
  topSpeed: number;
  driftBoosts: number;
  itemHits: number;
  corners: CornerSpeed[];
}

export class RaceTelemetry {
  private laps: LapStats[] = [];
  private lap = 1;
  private startedAt = 0;
  private sectorTimes: number[] = [];
  private topSpeed = 0;
  private boosts = 0;
  private hits = 0;
  private complete = false;
  private cornerZones: CornerZone[] = [];
  private corners: CornerSpeed[] = [];
  private activeCorner?: Omit<CornerSpeed, 'exit'>;
  private previousPosition = 0;
  private previousSpeed = 0;
  public lastSector: { index: number; elapsed: number } | null = null;
  public readonly sectorCheckpoints: [number, number][] = [];
  public sectorFractions: readonly [number, number] = [1 / 3, 2 / 3];

  reset(lap = 1, elapsed = 0): void {
    this.laps = [];
    this.lap = lap;
    this.startedAt = elapsed;
    this.sectorTimes = [];
    this.topSpeed = 0;
    this.boosts = 0;
    this.hits = 0;
    this.complete = false;
    this.resetCorners();
    this.lastSector = null;
    this.sectorCheckpoints.length = 0;
  }

  setCourse(graph?: RaceGraph): void {
    this.cornerZones = [];
    if (!graph) return;
    const step = 5;
    const before = { pos: new Vector3(), tangentX: 0, tangentZ: 0 };
    const after = { pos: new Vector3(), tangentX: 0, tangentZ: 0 };
    for (let s = step * 2; s < graph.lapLength - step; s += step) {
      graph.getMainLoopPointAtS(s - 9, before);
      graph.getMainLoopPointAtS(s + 9, after);
      const cross = before.tangentZ * after.tangentX - before.tangentX * after.tangentZ;
      const dot = before.tangentX * after.tangentX + before.tangentZ * after.tangentZ;
      if (dot > 0.87 || Math.abs(cross) < 0.06) continue;
      const direction = cross > 0 ? 'right' : 'left';
      const last = this.cornerZones.at(-1);
      if (last?.direction === direction && s <= last.end + step * 1.5) last.end = s + step;
      else this.cornerZones.push({ start: s - step, end: s + step, direction });
    }
  }

  private resetCorners(): void {
    this.corners = [];
    this.activeCorner = undefined;
    this.previousPosition = 0;
    this.previousSpeed = 0;
  }

  update(elapsed: number, lap: number, lapProgress: number, speed: number, driftBoosts: number, finished: boolean, trackS?: number): void {
    if (this.complete) return;
    if (finished) {
      this.topSpeed = Math.max(this.topSpeed, speed);
      this.boosts += driftBoosts;
    }
    if (lap > this.lap || finished) {
      this.closeLap(elapsed);
      this.lap = lap;
      this.startedAt = elapsed;
      this.sectorTimes = [];
      this.topSpeed = 0;
      this.boosts = 0;
      this.hits = 0;
      this.resetCorners();
      this.complete = finished;
      if (finished) return;
    }
    this.topSpeed = Math.max(this.topSpeed, speed);
    this.boosts += driftBoosts;
    if (trackS !== undefined) this.recordCorner(trackS, Math.round(speed * 4.2));
    while (this.sectorTimes.length < 2 && lapProgress >= this.sectorFractions[this.sectorTimes.length]) {
      this.sectorTimes.push(elapsed - this.startedAt);
      this.lastSector = { index: (this.lap - 1) * 3 + this.sectorTimes.length, elapsed };
      this.sectorCheckpoints.push([this.lastSector.index, elapsed]);
    }
  }

  addHit(): void {
    if (!this.complete) this.hits++;
  }

  getCompletedLaps(): readonly LapStats[] {
    return this.laps;
  }

  private recordCorner(position: number, speed: number): void {
    const previous = this.previousPosition;
    const previousSpeed = this.previousSpeed;
    this.previousPosition = position;
    this.previousSpeed = speed;
    if (position < previous - 2 || position - previous > 12) {
      this.activeCorner = undefined;
      return;
    }
    if (this.activeCorner) {
      const zone = this.cornerZones[this.activeCorner.index - 1];
      if (!zone) {
        this.activeCorner = undefined;
      } else {
        this.activeCorner.minimum = Math.min(this.activeCorner.minimum, speed);
        if (position >= zone.end) {
          this.corners.push({ ...this.activeCorner, exit: speed });
          this.activeCorner = undefined;
        }
      }
    }
    if (this.activeCorner) return;
    const index = this.cornerZones.findIndex(zone => previous < zone.start && position >= zone.start && position < zone.end);
    if (index >= 0 && !this.corners.some(corner => corner.index === index + 1)) {
      const { start, direction } = this.cornerZones[index];
      this.activeCorner = { index: index + 1, distance: start, direction, entry: previousSpeed, minimum: Math.min(previousSpeed, speed) };
    }
  }

  private closeLap(elapsed: number): void {
    const time = Math.max(0, elapsed - this.startedAt);
    if (time <= 0) return;
    this.lastSector = { index: this.lap * 3, elapsed };
    this.sectorCheckpoints.push([this.lastSector.index, elapsed]);
    const [first, second] = this.sectorTimes;
    this.laps.push({
      lap: this.lap,
      time,
      sectors: [first ?? null, first !== undefined && second !== undefined ? second - first : null, second !== undefined ? time - second : null],
      topSpeed: Math.round(this.topSpeed * 4.2),
      driftBoosts: this.boosts,
      itemHits: this.hits,
      corners: this.corners,
    });
  }
}
/*! @preserve provenance:NyxKy */
