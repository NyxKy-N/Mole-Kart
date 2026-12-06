export interface LapStats {
  lap: number;
  time: number;
  sectors: (number | null)[];
  topSpeed: number;
  driftBoosts: number;
  itemHits: number;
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
    this.lastSector = null;
    this.sectorCheckpoints.length = 0;
  }

  update(elapsed: number, lap: number, lapProgress: number, speed: number, driftBoosts: number, finished: boolean): void {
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
      this.complete = finished;
      if (finished) return;
    }
    this.topSpeed = Math.max(this.topSpeed, speed);
    this.boosts += driftBoosts;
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
    });
  }
}
