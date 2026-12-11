/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import type { GhostSample } from '../types';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { DriverAnimator } from './DriverAnimator';

export const GHOST_KEY_PREFIX = 'mole_kart_ghost_v1:';
const SAMPLE_INTERVAL = 0.15;

export interface GhostRecord {
  totalTime: number;
  charKey: string;
  carKey: string;
  recordedAtMs: number;
  samples: GhostSample[];
  sectors?: [number, number][];
}

export interface GhostChallenge {
  track: string;
  mirrored: boolean;
  reversed: boolean;
  laps: number;
  record: GhostRecord;
}

const MAX_GHOST_CODE = 100_000;
const MAX_GHOST_JSON = 500_000;

export async function encodeGhostChallenge(challenge: GhostChallenge): Promise<string> {
  // Older recordings can contain a finish sample with the same timestamp as
  // the preceding sample. Keep the final position for each timestamp.
  const samples = [...new Map(challenge.record.samples.map(sample => [sample[0], sample])).values()];
  const blob = new Blob([JSON.stringify({ ...challenge, record: { ...challenge.record, samples } })]);
  if (blob.size > MAX_GHOST_JSON) throw new Error('Ghost recording is too large');
  const bytes = new Uint8Array(await new Response(blob.stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const code = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (code.length > MAX_GHOST_CODE) throw new Error('Ghost recording is too large');
  return code;
}

export async function decodeGhostChallenge(code: string): Promise<GhostChallenge> {
  if (code.length > MAX_GHOST_CODE || !/^[A-Za-z0-9_-]+$/.test(code)) throw new Error('Invalid ghost code');
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const decoder = new TextDecoder();
  let json = '', size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_GHOST_JSON) throw new Error('Ghost recording is too large');
      json += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
  const challenge = JSON.parse(json + decoder.decode()) as GhostChallenge;
  const record = challenge?.record;
  if (typeof challenge?.track !== 'string' || typeof challenge.mirrored !== 'boolean' ||
      typeof challenge.reversed !== 'boolean' || !Number.isInteger(challenge.laps) ||
      challenge.laps < 1 || challenge.laps > 5 || !record ||
      !Number.isFinite(record.totalTime) || record.totalTime <= 0 ||
      !/^[a-zA-Z0-9_-]{1,60}$/.test(record.charKey) || !/^[a-zA-Z0-9_-]{1,60}$/.test(record.carKey) ||
      !Array.isArray(record.samples) || record.samples.length < 2) throw new Error('Invalid ghost recording');
  if (!isValidGhostSamples(record.samples, record.totalTime)) throw new Error('Invalid ghost sample');
  record.sectors = validatedSectors(record.sectors, record.totalTime);
  return challenge;
}

export function isValidGhostSamples(samples: unknown, totalTime?: number): samples is GhostSample[] {
  if (!Array.isArray(samples) || samples.length < 2) return false;
  let previousTime = -1;
  const maxTime = totalTime !== undefined ? totalTime + 0.1 : Infinity;
  for (const sample of samples) {
    if (
      !Array.isArray(sample) ||
      sample.length !== 5 ||
      !sample.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 100_000) ||
      sample[0] < 0 ||
      sample[0] <= previousTime ||
      sample[0] > maxTime
    ) {
      return false;
    }
    previousTime = sample[0];
  }
  return true;
}

function validatedSectors(value: unknown, finishTime: number): [number, number][] | undefined {
  if (!Array.isArray(value) || value.length > 15) return undefined;
  let previousIndex = 0, previousTime = 0;
  const result: [number, number][] = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const [index, time] = pair;
    if (!Number.isInteger(index) || index <= previousIndex || index > 15 ||
        !Number.isFinite(time) || time < previousTime || time > finishTime + 0.06) return undefined;
    result.push([index, time]);
    previousIndex = index;
    previousTime = time;
  }
  return result.length ? result : undefined;
}

interface GhostVisualRef {
  root: THREE.Group;
  frontWheels: THREE.Object3D[];
  rearWheels: THREE.Object3D[];
  clonedMaterials: THREE.Material[];
  driverAnimator: DriverAnimator;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

export class GhostSystem {
  private recordingSamples: GhostSample[] = [];
  private lastSampleTime = -1;
  private recTrackId = '';
  private recMirrored = false;
  private recLaps = 3;
  private recCharKey = 'molele';
  private recCarKey = 'molelecar01';
  private isRecording = false;
  private lastFinishedRun: GhostRecord | null = null;

  private playbackSamples: GhostSample[] = [];
  private sectorTimes: Map<number, number> | null = null;

  public getSectorTime(graph: RaceGraph, index: number): number | undefined {
    if (this.playbackSamples.length < 2) return undefined;
    if (!this.sectorTimes) this.sectorTimes = this.buildSectorTimes(graph);
    return this.sectorTimes.get(index);
  }

  private buildSectorTimes(graph: RaceGraph): Map<number, number> {
    const splits = new Map<number, number>();
    const length = graph.lapLength;
    if (!(length > 0)) return splits;
    const splitGate = (index: number) => {
      const lap = Math.floor((index - 1) / 3);
      const sector = (index - 1) % 3;
      return (lap + (sector === 2 ? 1 : graph.sectorFractions[sector])) * length;
    };
    let laps = 0;
    let previousS = graph.projectPosition(this.playbackSamples[0][1], this.playbackSamples[0][3], this.playbackSamples[0][2]).s;
    let progress = previousS > length * 0.8 ? previousS - length : previousS;
    if (progress < 0) laps = -1;
    let next = 1;
    for (let i = 1; i < this.playbackSamples.length; i++) {
      const a = this.playbackSamples[i - 1], b = this.playbackSamples[i];
      const s = graph.projectPosition(b[1], b[3], b[2]).s;
      if (s - previousS < -length * 0.55) laps++;
      if (s - previousS > length * 0.55) laps--;
      const current = laps * length + s;
      const moved = Math.hypot(b[1] - a[1], b[3] - a[3]);
      const plausible = moved < Math.max(12, (b[0] - a[0]) * 85) && current - progress < Math.max(20, moved * 3);
      while (next <= 60 && current >= splitGate(next)) {
        const gate = splitGate(next);
        if (plausible && gate > progress && current > progress) {
          splits.set(next, a[0] + (b[0] - a[0]) * (gate - progress) / (current - progress));
        }
        next++;
      }
      previousS = s;
      progress = current;
    }
    return splits;
  }

  private playbackCursor = 0;
  private wheelSpin = 0;
  private ghostVisual: GhostVisualRef | null = null;
  private playbackToken = 0;

  constructor(
    private scene: THREE.Scene,
    private loader: AssetLoader,
  ) {}

  private static pendingSaves = new Map<string, { record: GhostRecord; cancel: () => void }>();
  private static flushListenerAttached = false;

  public static buildKey(trackId: string, mirrored: boolean, laps: number): string {
    return `${GHOST_KEY_PREFIX}${trackId}:${mirrored ? 'm' : 'n'}:L${laps}`;
  }

  private static cancelPendingSave(key: string): void {
    const pending = GhostSystem.pendingSaves.get(key);
    if (!pending) return;
    pending.cancel();
    GhostSystem.pendingSaves.delete(key);
  }

  public static flushPendingSaves(): void {
    for (const [key, entry] of [...GhostSystem.pendingSaves]) {
      entry.cancel();
      GhostSystem.pendingSaves.delete(key);
      GhostSystem.persistRecord(key, entry.record);
    }
  }

  public static loadGhost(trackId: string, mirrored: boolean, laps: number): GhostRecord | null {
    const key = GhostSystem.buildKey(trackId, mirrored, laps);
    const pending = GhostSystem.pendingSaves.get(key);
    if (pending) return pending.record;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<GhostRecord> | GhostSample[];
      if (Array.isArray(parsed)) {
        const lastTime = parsed[parsed.length - 1]?.[0];
        if (!isValidGhostSamples(parsed, typeof lastTime === 'number' ? lastTime : undefined) || !Number.isFinite(lastTime) || lastTime <= 0) {
          return null;
        }
        return {
          totalTime: lastTime,
          charKey: 'molele',
          carKey: 'molelecar01',
          recordedAtMs: 0,
          samples: parsed,
        };
      }
      if (!parsed || !Array.isArray(parsed.samples)) {
        return null;
      }
      const rawTotal = typeof parsed.totalTime === 'number' ? parsed.totalTime : parsed.samples.at(-1)?.[0];
      if (typeof rawTotal !== 'number' || !Number.isFinite(rawTotal) || rawTotal <= 0) {
        return null;
      }
      if (!isValidGhostSamples(parsed.samples, rawTotal)) {
        return null;
      }
      return {
        sectors: validatedSectors(parsed.sectors, rawTotal),
        totalTime: rawTotal,
        charKey: typeof parsed.charKey === 'string' && parsed.charKey ? parsed.charKey : 'molele',
        carKey: typeof parsed.carKey === 'string' && parsed.carKey ? parsed.carKey : 'molelecar01',
        recordedAtMs: typeof parsed.recordedAtMs === 'number' && Number.isFinite(parsed.recordedAtMs) ? parsed.recordedAtMs : 0,
        samples: parsed.samples,
      };
    } catch {
      return null;
    }
  }

  public static saveGhost(
    trackId: string,
    mirrored: boolean,
    laps: number,
    record: GhostRecord,
  ): boolean {
    if (!isValidGhostSamples(record.samples, record.totalTime) || !Number.isFinite(record.totalTime) || record.totalTime <= 0) {
      return false;
    }
    const key = GhostSystem.buildKey(trackId, mirrored, laps);
    const existing = GhostSystem.loadGhost(trackId, mirrored, laps);
    if (existing && existing.totalTime <= record.totalTime) {
      return false;
    }
    GhostSystem.cancelPendingSave(key);
    return GhostSystem.persistRecord(key, record);
  }

  public static scheduleSaveGhost(
    trackId: string,
    mirrored: boolean,
    laps: number,
    record: GhostRecord,
  ): boolean {
    if (!isValidGhostSamples(record.samples, record.totalTime) || !Number.isFinite(record.totalTime) || record.totalTime <= 0) {
      return false;
    }
    const key = GhostSystem.buildKey(trackId, mirrored, laps);
    const existing = GhostSystem.loadGhost(trackId, mirrored, laps);
    if (existing && existing.totalTime <= record.totalTime) {
      return false;
    }
    GhostSystem.cancelPendingSave(key);
    if (!GhostSystem.flushListenerAttached && typeof window !== 'undefined') {
      GhostSystem.flushListenerAttached = true;
      window.addEventListener('pagehide', GhostSystem.flushPendingSaves);
      window.addEventListener('beforeunload', GhostSystem.flushPendingSaves);
    }
    const runPersist = () => {
      GhostSystem.pendingSaves.delete(key);
      GhostSystem.persistRecord(key, record);
    };
    const rIC = typeof globalThis !== 'undefined'
      ? (globalThis as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }).requestIdleCallback
      : undefined;
    const cIC = typeof globalThis !== 'undefined'
      ? (globalThis as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
      : undefined;
    let cancel: () => void;
    if (typeof rIC === 'function') {
      const id = rIC(runPersist, { timeout: 600 });
      cancel = () => { if (typeof cIC === 'function') cIC(id); };
    } else {
      const id = setTimeout(runPersist, 80);
      cancel = () => clearTimeout(id);
    }
    GhostSystem.pendingSaves.set(key, { record, cancel });
    return true;
  }

  private static persistRecord(key: string, record: GhostRecord): boolean {
    const payload = JSON.stringify(record);
    try {
      localStorage.setItem(key, payload);
      return true;
    } catch (err) {
      if (!isQuotaError(err)) return false;

      // Evict oldest ghost entries first until space is freed
      const candidates: Array<{ k: string; ts: number }> = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(GHOST_KEY_PREFIX) || k === key) continue;
        let ts = 0;
        try {
          const item = JSON.parse(localStorage.getItem(k) || '{}') as { recordedAtMs?: number };
          ts = typeof item.recordedAtMs === 'number' ? item.recordedAtMs : 0;
        } catch {
          ts = 0;
        }
        candidates.push({ k, ts });
      }
      candidates.sort((a, b) => a.ts - b.ts);

      for (const c of candidates) {
        try {
          localStorage.removeItem(c.k);
          localStorage.setItem(key, payload);
          return true;
        } catch (retryErr) {
          if (!isQuotaError(retryErr)) return false;
        }
      }
      return false;
    }
  }

  public startRecording(
    trackId: string,
    mirrored: boolean,
    laps: number,
    charKey: string,
    carKey: string,
  ): void {
    this.recTrackId = trackId;
    this.recMirrored = mirrored;
    this.recLaps = laps;
    this.recCharKey = charKey;
    this.recCarKey = carKey;
    this.recordingSamples = [];
    this.lastSampleTime = -1;
    this.lastFinishedRun = null;
    this.isRecording = true;
  }

  public recordFrame(raceElapsed: number, kart: KartEntity): void {
    if (!this.isRecording) return;
    if (this.lastSampleTime < 0 || raceElapsed - this.lastSampleTime >= SAMPLE_INTERVAL) {
      this.lastSampleTime = raceElapsed;
      this.recordingSamples.push([
        r2(raceElapsed),
        r2(kart.pos.x),
        r2(kart.pos.y),
        r2(kart.pos.z),
        r2(kart.yaw),
      ]);
    }
  }

  public finishRecording(finishTime: number, kart?: KartEntity, sectors?: [number, number][]): boolean {
    if (!this.isRecording) return false;
    this.isRecording = false;
    if (kart) {
      while (this.recordingSamples.length > 0 && this.recordingSamples.at(-1)![0] >= r2(finishTime)) {
        this.recordingSamples.pop();
      }
      this.recordingSamples.push([
        r2(finishTime),
        r2(kart.pos.x),
        r2(kart.pos.y),
        r2(kart.pos.z),
        r2(kart.yaw),
      ]);
    }
    if (this.recordingSamples.length < 2) return false;
    const runRecord: GhostRecord = {
      totalTime: r2(finishTime),
      charKey: this.recCharKey,
      carKey: this.recCarKey,
      recordedAtMs: Date.now(),
      samples: this.recordingSamples.map(s => [...s] as GhostSample),
      sectors,
    };
    this.lastFinishedRun = runRecord;
    return GhostSystem.scheduleSaveGhost(this.recTrackId, this.recMirrored, this.recLaps, runRecord);
  }

  public getLastFinishedRecord(): GhostRecord | null {
    return this.lastFinishedRun;
  }

  public async spawnPlayback(trackId: string, mirrored: boolean, laps: number, challenge?: GhostRecord): Promise<boolean> {
    this.clearPlayback();
    const record = challenge ?? GhostSystem.loadGhost(trackId, mirrored, laps);
    if (!record || record.samples.length < 2) return false;

    const token = ++this.playbackToken;
    let assembled;
    try {
      assembled = await this.loader.createAssembledKart(record.charKey, record.carKey);
    } catch {
      try {
        assembled = await this.loader.createAssembledKart('molele', 'molelecar01');
      } catch {
        return false;
      }
    }

    if (token !== this.playbackToken) {
      this.disposeAssembledVisual(assembled);
      return false;
    }

    const ownedMaterials = new Set<THREE.Material>();
    for (const mc of assembled.matColors) ownedMaterials.add(mc.mat);
    for (const flame of [assembled.flameL, assembled.flameR]) {
      if (!flame) continue;
      for (const m of Array.isArray(flame.material) ? flame.material : [flame.material]) {
        if (m) ownedMaterials.add(m);
      }
    }
    if (assembled.missileMesh) {
      assembled.missileMesh.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            if (m) ownedMaterials.add(m);
          }
        }
      });
    }

    const cyanTint = new THREE.Color(0x5ceeff);
    assembled.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const ghostMats = mats.map((m) => {
          const targetMat = ownedMaterials.has(m) ? m : m.clone();
          targetMat.transparent = true;
          targetMat.opacity = 0.45;
          targetMat.depthWrite = false;
          const std = targetMat as THREE.MeshStandardMaterial;
          if (std.color) {
            std.color.lerp(cyanTint, 0.65);
          }
          if (std.emissive) {
            std.emissive.setHex(0x1688aa);
            std.emissiveIntensity = 0.45;
          }
          targetMat.needsUpdate = true;
          ownedMaterials.add(targetMat);
          return targetMat;
        });
        mesh.material = Array.isArray(mesh.material) ? ghostMats : ghostMats[0];
        mesh.renderOrder = 2;
      }
    });
    const clonedMaterials = [...ownedMaterials];

    const first = record.samples[0];
    assembled.root.position.set(first[1], first[2], first[3]);
    assembled.root.rotation.set(0, first[4], 0);
    this.scene.add(assembled.root);

    this.playbackSamples = record.samples;
    const sectors = validatedSectors(record.sectors, record.totalTime);
    this.sectorTimes = sectors ? new Map(sectors) : null;
    this.playbackCursor = 0;
    this.wheelSpin = 0;
    this.ghostVisual = {
      root: assembled.root,
      frontWheels: assembled.frontWheels,
      rearWheels: assembled.rearWheels,
      driverAnimator: assembled.driverAnimator,
      clonedMaterials,
    };
    return true;
  }

  public updatePlayback(raceElapsed: number, dt: number): void {
    if (!this.ghostVisual || this.playbackSamples.length < 2) return;
    const samples = this.playbackSamples;
    const lastIdx = samples.length - 1;

    if (raceElapsed <= samples[0][0]) {
      const s0 = samples[0];
      this.ghostVisual.root.position.set(s0[1], s0[2], s0[3]);
      this.ghostVisual.root.rotation.set(0, s0[4], 0);
      this.playbackCursor = 0;
      return;
    }

    if (raceElapsed >= samples[lastIdx][0]) {
      const sl = samples[lastIdx];
      this.ghostVisual.root.position.set(sl[1], sl[2], sl[3]);
      this.ghostVisual.root.rotation.set(0, sl[4], 0);
      return;
    }

    // Binary search cursor if race restarted
    if (this.playbackCursor > 0 && samples[this.playbackCursor][0] > raceElapsed) {
      let lo = 0;
      let hi = this.playbackCursor;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if (samples[mid][0] <= raceElapsed) lo = mid;
        else hi = mid - 1;
      }
      this.playbackCursor = lo;
    }
    while (this.playbackCursor < lastIdx - 1 && samples[this.playbackCursor + 1][0] <= raceElapsed) {
      this.playbackCursor += 1;
    }

    const s0 = samples[this.playbackCursor];
    const s1 = samples[this.playbackCursor + 1];
    const span = Math.max(1e-4, s1[0] - s0[0]);
    const u = Math.max(0, Math.min(1, (raceElapsed - s0[0]) / span));

    const x = s0[1] + (s1[1] - s0[1]) * u;
    const y = s0[2] + (s1[2] - s0[2]) * u;
    const z = s0[3] + (s1[3] - s0[3]) * u;

    let dyaw = s1[4] - s0[4];
    if (!Number.isFinite(dyaw)) {
      dyaw = 0;
    } else {
      dyaw = (dyaw + Math.PI) % (Math.PI * 2);
      dyaw = dyaw < 0 ? dyaw + Math.PI : dyaw - Math.PI;
    }
    const yaw = s0[4] + dyaw * u;

    this.ghostVisual.root.position.set(x, y, z);
    this.ghostVisual.root.rotation.set(0, yaw, 0);

    const speed = Math.hypot(s1[1] - s0[1], s1[3] - s0[3]) / span;
    this.wheelSpin += speed * dt * 2.2;
    for (const fw of this.ghostVisual.frontWheels) {
      fw.rotation.x = this.wheelSpin;
    }
    for (const rw of this.ghostVisual.rearWheels) {
      rw.rotation.x = this.wheelSpin;
    }
    this.ghostVisual.driverAnimator.updateDriving(dt, {
      steer: Math.max(-1, Math.min(1, (dyaw / span) * 0.5)),
      drift: 0,
      speed,
      boosting: false,
      grounded: true,
      hit: false,
      finished: false,
      rank: 1,
    });
  }

  public hasPlayback(): boolean {
    return this.ghostVisual !== null && this.playbackSamples.length >= 2;
  }

  private disposeAssembledVisual(assembled: Awaited<ReturnType<AssetLoader['createAssembledKart']>>): void {
    assembled.driverAnimator.dispose();
    const mats = new Set<THREE.Material>();
    for (const mc of assembled.matColors) mats.add(mc.mat);
    for (const flame of [assembled.flameL, assembled.flameR]) {
      if (!flame) continue;
      for (const m of Array.isArray(flame.material) ? flame.material : [flame.material]) {
        if (m) mats.add(m);
      }
    }
    if (assembled.missileMesh) {
      assembled.missileMesh.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.userData.ownedGeometry) mesh.geometry.dispose();
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            if (m) mats.add(m);
          }
        }
      });
    }
    for (const m of mats) m.dispose();
  }

  public resetPlayback(): void {
    this.playbackCursor = 0;
    this.wheelSpin = 0;
    if (this.ghostVisual && this.playbackSamples.length > 0) {
      const s0 = this.playbackSamples[0];
      this.ghostVisual.root.position.set(s0[1], s0[2], s0[3]);
      this.ghostVisual.root.rotation.set(0, s0[4], 0);
    }
  }

  public clearPlayback(): void {
    this.playbackToken += 1;
    if (this.ghostVisual) {
      this.scene.remove(this.ghostVisual.root);
      this.ghostVisual.driverAnimator.dispose();
      this.ghostVisual.root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && obj.userData.ownedGeometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      for (const m of this.ghostVisual.clonedMaterials) {
        m.dispose();
      }
      this.ghostVisual = null;
    }
    this.playbackSamples = [];
    this.sectorTimes = null;
    this.playbackCursor = 0;
    this.wheelSpin = 0;
  }

  public dispose(): void {
    this.isRecording = false;
    this.recordingSamples = [];
    this.lastFinishedRun = null;
    this.clearPlayback();
  }
}
/*! build-ref:NyxKy */
