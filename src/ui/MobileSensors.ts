interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function normalizeAngleDelta(raw: number, baseline: number): number {
  const delta = raw - baseline;
  if (!Number.isFinite(delta)) return 0;
  const wrapped = (delta + 180) % 360;
  return wrapped < 0 ? wrapped + 180 : wrapped - 180;
}

export class TiltSteerController {
  private enabled = false;
  private listening = false;
  private baselineAngle: number | null = null;
  private lastRawAngle: number | null = null;
  private smoothedSteer = 0;

  private readonly deadzoneDeg: number;
  private readonly maxTiltDeg: number;
  private readonly smoothingAlpha: number;

  constructor(options?: { deadzoneDeg?: number; maxTiltDeg?: number; smoothingAlpha?: number }) {
    this.deadzoneDeg = options?.deadzoneDeg ?? 3.5;
    this.maxTiltDeg = options?.maxTiltDeg ?? 28;
    this.smoothingAlpha = options?.smoothingAlpha ?? 0.35;
  }

  public isSupported(): boolean {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getSteer(): number {
    if (!this.enabled) return 0;
    return Math.max(-1, Math.min(1, this.smoothedSteer));
  }

  public calibrate(): void {
    if (this.lastRawAngle !== null) {
      this.baselineAngle = this.lastRawAngle;
    } else {
      this.baselineAngle = null;
    }
    this.smoothedSteer = 0;
  }

  public async requestPermission(): Promise<boolean> {
    if (!this.isSupported()) return false;
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission | undefined;
    if (ctor && typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        return res === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  public async setEnabled(enable: boolean): Promise<boolean> {
    if (!enable) {
      this.stop();
      return false;
    }
    const granted = await this.requestPermission();
    if (!granted) {
      this.stop();
      return false;
    }
    this.start();
    return true;
  }

  public start(): void {
    if (!this.isSupported()) return;
    this.enabled = true;
    this.baselineAngle = this.lastRawAngle;
    this.smoothedSteer = 0;
    if (!this.listening) {
      window.addEventListener('deviceorientation', this.handleOrientation);
      window.addEventListener('orientationchange', this.handleOrientationChange);
      this.listening = true;
    }
  }

  public stop(): void {
    this.enabled = false;
    this.smoothedSteer = 0;
    this.baselineAngle = null;
    this.lastRawAngle = null;
    if (this.listening) {
      window.removeEventListener('deviceorientation', this.handleOrientation);
      window.removeEventListener('orientationchange', this.handleOrientationChange);
      this.listening = false;
    }
  }

  public dispose(): void {
    this.stop();
  }

  private getOrientationAngle(): number {
    const screenAngle =
      typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : undefined;
    const winAngle =
      typeof window !== 'undefined'
        ? (window as unknown as { orientation?: number }).orientation
        : undefined;
    const raw = screenAngle ?? winAngle ?? 0;
    return ((raw % 360) + 360) % 360;
  }

  private extractRawSteerAngle(ev: DeviceOrientationEvent): number | null {
    const beta = ev.beta;
    const gamma = ev.gamma;
    if (beta === null && gamma === null) return null;

    const angle = this.getOrientationAngle();
    // Positive steer (+1) turns LEFT, negative steer (-1) turns RIGHT.
    if (angle >= 45 && angle < 135) {
      // 90 deg landscape-primary (top of phone on left): tilting left-hand down lowers beta -> -beta > 0
      return beta !== null ? -beta : null;
    }
    if (angle >= 225 && angle < 315) {
      // 270 / -90 deg landscape-secondary (top of phone on right): tilting left-hand down raises beta -> +beta > 0
      return beta !== null ? beta : null;
    }
    if (angle >= 135 && angle < 225) {
      // 180 deg upside-down portrait
      return gamma !== null ? gamma : null;
    }
    // 0 deg portrait: tilting left edge down lowers gamma -> -gamma > 0
    return gamma !== null ? -gamma : null;
  }

  private handleOrientationChange = (): void => {
    // Re-center baseline when device flips between 90 and 270 landscape
    this.lastRawAngle = null;
    this.baselineAngle = null;
    this.smoothedSteer = 0;
  };

  private handleOrientation = (ev: DeviceOrientationEvent): void => {
    if (!this.enabled) return;
    const raw = this.extractRawSteerAngle(ev);
    if (raw === null || !Number.isFinite(raw)) return;

    this.lastRawAngle = raw;
    if (this.baselineAngle === null) {
      this.baselineAngle = raw;
      this.smoothedSteer = 0;
      return;
    }

    const delta = normalizeAngleDelta(raw, this.baselineAngle);
    const absDelta = Math.abs(delta);

    let target = 0;
    if (absDelta > this.deadzoneDeg) {
      const span = Math.max(1, this.maxTiltDeg - this.deadzoneDeg);
      const norm = Math.min(1, (absDelta - this.deadzoneDeg) / span);
      target = Math.sign(delta) * Math.pow(norm, 1.15);
    }

    this.smoothedSteer += (target - this.smoothedSteer) * this.smoothingAlpha;
    if (Math.abs(this.smoothedSteer) < 0.01 && target === 0) {
      this.smoothedSteer = 0;
    }
    this.smoothedSteer = Math.max(-1, Math.min(1, this.smoothedSteer));
  };
}

/* @module-meta NyxKy:rev1 */
export function vibrateBoost(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(25);
    }
  } catch {
    // ignore unsupported/blocked vibration
  }
}

export function vibrateHit(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([45, 30, 45]);
    }
  } catch {
    // ignore unsupported/blocked vibration
  }
}

export const Haptics = {
  boost: vibrateBoost,
  hit: vibrateHit,
};

export class WakeLockManager {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private listenerAttached = false;
  private pendingRequest: Promise<boolean> | null = null;

  public isActive(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  public async acquire(): Promise<boolean> {
    this.wanted = true;
    this.attachVisibilityListener();
    return this.requestLock();
  }

  public async release(): Promise<void> {
    this.wanted = false;
    if (this.sentinel) {
      try {
        await this.sentinel.release();
      } catch {
        // ignore
      }
      this.sentinel = null;
    }
  }

  public dispose(): void {
    void this.release();
    if (this.listenerAttached && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.listenerAttached = false;
    }
  }

  private attachVisibilityListener(): void {
    if (this.listenerAttached || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.listenerAttached = true;
  }

  private handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && this.wanted && !this.isActive()) {
      void this.requestLock();
    }
  };

  private requestLock(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      return Promise.resolve(false);
    }
    if (this.isActive()) return Promise.resolve(true);
    if (this.pendingRequest) return this.pendingRequest;
    let req: Promise<boolean> | null = null;
    req = (async () => {
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (!this.wanted) {
          try {
            await sentinel.release();
          } catch {
            // ignore
          }
          return false;
        }
        this.sentinel = sentinel;
        sentinel.addEventListener('release', () => {
          if (this.sentinel === sentinel) {
            this.sentinel = null;
          }
        });
        return true;
      } catch {
        return false;
      } finally {
        if (req && this.pendingRequest === req) this.pendingRequest = null;
      }
    })();
    this.pendingRequest = req;
    return req;
  }
}
/*! @preserve provenance:NyxKy */
