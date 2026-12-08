import type * as THREE from 'three';
import type { CarInfo, CharacterInfo, GameEdition, RoleVoiceMap, SoundMetaEntry } from '../types';
import { makeEngineBand, makeRaceCue, makeTreadLoop } from './RaceSfx';

const PRIORITY_CUES = new Set(['race-go', 'race-final', 'item-warning', '51204', '51202', '51602', '51701', '52801']);
const FIXED_CUES = new Set(['race-count', 'race-go', 'item-roulette', 'item-roulette-crazy', 'item-roulette-done', '50001', '60004', '60007']);

const MK_UI_RATES = [1.0, 1.012, 0.992] as const;
const MK_UI_SAMPLE_IDS = ['60003', '60025', '60040', '60041', '60004'] as const;

const MK_COUNTDOWN_SLICES: Record<0 | 1 | 2 | 3, readonly [start: number, dur: number]> = {
  3: [0.138, 0.88],
  2: [1.638, 0.88],
  1: [3.138, 0.88],
  0: [4.66, 1.2],
};

export function engineTimbre(car: Pick<CarInfo, 'id' | 'key'>) {
  let hash = car.id >>> 0;
  for (const char of car.key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const tone = (hash & 255) / 255;
  const body = ((hash >>> 8) & 255) / 255;
  return {
    pitch: 0.94 + tone * 0.12,
    formant: 710 + body * 1130,
    color: body * 0.50 - 0.25,
    harmonic: 0.16 + tone * 0.11,
  };
}

export type AudioStyle = 'original' | 'retro8bit';

export interface AudioSettings {
  masterVolume: number;
  bgmVolume: number;
  sfxVolume: number;
  muted: boolean;
  audioStyle: AudioStyle;
}

export type VoiceEventType = 'select' | 'scream' | 'success' | 'fail' | 'happy' | 'throw';

const STORAGE_KEY = 'mole_kart_audio_v1';

const VOICE_COOLDOWN_MS: Record<VoiceEventType, number> = {
  select: 250,
  throw: 480,
  happy: 1800,
  scream: 1400,
  success: 2000,
  fail: 2000,
};

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  private manifest: Record<string, string> = {};
  private soundsMeta: Record<string, SoundMetaEntry> = {};
  private voiceByChar = new Map<number, RoleVoiceMap>();
  private voiceCooldowns = new Map<string, number>();

  private bufferCache = new Map<string, AudioBuffer>();
  private loadingPromises = new Map<string, Promise<AudioBuffer | null>>();
  private rawBufferCache = new Map<string, ArrayBuffer>();
  private rawFetchPromises = new Map<string, Promise<ArrayBuffer | null>>();
  public lastUiPlayInfo: { key: string; source: string } | null = null;
  public lastSfxPlayInfo: { key: string; source: 'original-mp3' | 'synthetic-8bit' | 'ui-sample' } | null = null;

  private static readonly ORIGINAL_MP3_IDS = new Set([
    '40002',
    '51001', '51002', '51201', '51202', '51203', '51204',
    '51601', '51602', '51701', '52001', '52101', '52301',
    '52401', '52601', '52701', '52702', '52801', '52901',
    '60006', '60007', '60015', '60016',
  ]);

  private currentBgmId: string | null = null;
  private baseTrackBgmId: string | null = null;
  private powerBgmId: string | null = null;
  private baseBgmPlaybackRate = 1.0;

  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmFadeGain: GainNode | null = null;
  private bgmGeneration = 0;

  private driftSurface: 'road' | 'grass' | null = null;
  private driftGeneration = 0;
  private nextDriftAttempt = 0;
  private driftLoop: { source: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private driftTail: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private driftCueGeneration = 0;
  private driftCue: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private drillVolume = 0;
  private drillSource: AudioBufferSourceNode | null = null;
  private drillGain: GainNode | null = null;
  private onVisibilityChange: (() => void) | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineHarmGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineBands: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private sampledTone: BiquadFilterNode | null = null;
  private timbre = { pitch: 1, formant: 1300, color: 0, harmonic: 0.22 };
  private engineActive = false;
  private engineEdition: GameEdition = 'mk2';
  private readonly treadBuffers = new Map<string, AudioBuffer>();
  private readonly motorBands = new Map<GameEdition, AudioBuffer[]>();
  private readonly variants = new Map<string, number>();
  private lastFinishTone = -Infinity;
  private cueMix: DynamicsCompressorNode | null = null;
  private drivingMix: GainNode | null = null;
  private nitro?: { source: AudioBufferSourceNode; gain: GainNode };
  private lastEngineUpdateMs = -Infinity;
  private lastEngineSpeed = -1;
  private lastEngineBoost = false;
  private lastEnginePaused = false;
  private readonly engineVols: [number, number, number] = [0, 0, 0];
  private readonly engineRates: [number, number, number] = [0, 0, 0];
  private raceCuesPrewarmed = false;
  private selectVoiceSource: AudioBufferSourceNode | null = null;
  private selectVoiceGain: GainNode | null = null;
  private selectVoiceGen = 0;
  private lastSelectCharId: number | null = null;
  private lastSelectVoiceMs = 0;
  private uiTrimmedCache = new Map<string, AudioBuffer>();
  private countdownSource: AudioBufferSourceNode | null = null;
  private countdownGain: GainNode | null = null;

  public settings: AudioSettings = {
    masterVolume: 0.8,
    bgmVolume: 0.65,
    sfxVolume: 0.85,
    muted: false,
    audioStyle: 'original',
  };

  constructor() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<AudioSettings> | null;
        if (parsed && typeof parsed === 'object') {
          const clampVol = (v: unknown, fallback: number) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
          this.settings = {
            masterVolume: clampVol(parsed.masterVolume, this.settings.masterVolume),
            bgmVolume: clampVol(parsed.bgmVolume, this.settings.bgmVolume),
            sfxVolume: clampVol(parsed.sfxVolume, this.settings.sfxVolume),
            muted: typeof parsed.muted === 'boolean' ? parsed.muted : this.settings.muted,
            audioStyle: parsed.audioStyle === 'retro8bit' ? 'retro8bit' : 'original',
          };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  private shouldPreferOriginalMp3(id: string): boolean {
    return this.settings.audioStyle === 'original' &&
      AudioManager.ORIGINAL_MP3_IDS.has(id) &&
      Boolean(this.manifest[id]);
  }

  public setAudioStyle(style: AudioStyle): void {
    const next: AudioStyle = style === 'retro8bit' ? 'retro8bit' : 'original';
    if (this.settings.audioStyle === next) return;
    this.settings.audioStyle = next;
    for (const id of AudioManager.ORIGINAL_MP3_IDS) {
      this.bufferCache.delete(id);
      this.bufferCache.delete(`${id}:1`);
      this.bufferCache.delete(`${id}:2`);
    }
    this.raceCuesPrewarmed = false;
    this.prewarmRaceCues();
    this.saveSettings();
  }

  setManifest(manifest: Record<string, string>, soundsMeta?: Record<string, SoundMetaEntry>): void {
    this.manifest = manifest;
    if (soundsMeta) {
      this.soundsMeta = soundsMeta;
    }
    this.prefetchUiRawBuffers();
  }

  private prefetchUiRawBuffers(): void {
    if (typeof fetch !== 'function') return;
    for (const id of MK_UI_SAMPLE_IDS) {
      const url = this.manifest[id];
      if (!url || this.rawBufferCache.has(id) || this.rawFetchPromises.has(id)) continue;
      const p = fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((ab) => {
          if (ab) this.rawBufferCache.set(id, ab);
          return ab;
        })
        .catch(() => null)
        .finally(() => {
          this.rawFetchPromises.delete(id);
        });
      this.rawFetchPromises.set(id, p);
    }
  }

  setSoundsMeta(meta?: Record<string, SoundMetaEntry>): void {
    this.soundsMeta = meta ?? {};
  }

  setCharacterVoices(chars: CharacterInfo[]): void {
    this.voiceByChar.clear();
    for (const c of chars) {
      if (c.voices) {
        this.voiceByChar.set(c.id, c.voices);
      }
    }
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.cueMix = this.ctx.createDynamicsCompressor();
      this.cueMix.threshold.value = -17;
      this.cueMix.ratio.value = 3.2;
      this.cueMix.attack.value = 0.008;
      this.cueMix.release.value = 0.18;
      this.cueMix.connect(this.sfxGain);
      this.drivingMix = this.ctx.createGain();
      this.drivingMix.connect(this.sfxGain);

      this.bgmGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applyVolumes();
      if (typeof document !== 'undefined' && !this.onVisibilityChange) {
        this.onVisibilityChange = () => {
          if (document.visibilityState === 'visible' && this.ctx) {
            const state = this.ctx.state as string;
            if (state === 'suspended' || state === 'interrupted') {
              void this.ctx.resume().catch(() => undefined);
            }
          }
        };
        document.addEventListener('visibilitychange', this.onVisibilityChange);
      }
    }
    const state = this.ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void this.ctx.resume().catch(() => undefined);
    }
    this.prewarmRaceCues();
  }

  public prewarmRaceCues(): void {
    if (!this.ctx || this.raceCuesPrewarmed) return;
    this.raceCuesPrewarmed = true;
    const ctx = this.ctx;
    this.treadBuffer(ctx, 'nitro');
    this.treadBuffer(ctx, 'drill');
    const retro = this.settings.audioStyle === 'retro8bit';
    const synthIds = [
      ...(retro ? ['drift-boost-small', 'drift-boost-big', 'race-lap'] : []),
      '40011',
      '40012',
      'item-box-pickup',
      'kart-jump',
      'kart-land',
      'kart-trick',
      'kart-wall',
      'kart-brake',
      'kart-water',
      'kart-reset',
      'item-warning',
      'race-count',
      'race-go',
      'race-final',
    ];
    for (const id of synthIds) {
      for (let variant = 0; variant < 3; variant++) {
        const key = variant === 0 ? id : `${id}:${variant}`;
        if (!this.bufferCache.has(key)) {
          const buf = makeRaceCue(ctx, id, variant);
          if (buf) this.bufferCache.set(key, buf);
        }
      }
    }
    for (const id of ['item-roulette', 'item-roulette-crazy', 'item-roulette-done']) {
      if (!this.bufferCache.has(id)) {
        const buf = makeRaceCue(ctx, id, 0);
        if (buf) this.bufferCache.set(id, buf);
      }
    }
  }

  applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.bgmGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.masterVolume, now, 0.02);
    this.bgmGain.gain.setTargetAtTime(this.settings.bgmVolume, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxVolume, now, 0.02);
    if (this.settings.muted) {
      this.stopSelectVoice(0.015);
      this.stopCountdownCue();
    }
  }

  saveSettings(): void {
    this.applyVolumes();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  private getNormalizedBgmMetaGain(id: string): number {
    const meta = this.soundsMeta[id];
    if (!meta) return 0.7;
    const raw = Math.min(1.0, Math.max(0.05, meta.volume));
    return Math.min(1.0, raw * 1.4);
  }

  private getNormalizedSfxMetaGain(id: string): number {
    const meta = this.soundsMeta[id];
    if (!meta) return 0.75;
    return Math.min(1.0, Math.max(0.15, meta.volume * 0.65));
  }

  private async loadBuffer(id: string): Promise<AudioBuffer | null> {
    if (this.bufferCache.has(id)) return this.bufferCache.get(id)!;
    if (!this.ctx) return null;
    if (!this.shouldPreferOriginalMp3(id)) {
      const cue = makeRaceCue(this.ctx, id);
      if (cue) {
        this.bufferCache.set(id, cue);
        return cue;
      }
    }
    const url = this.manifest[id];
    if (!url) {
      const fallback = makeRaceCue(this.ctx, id);
      if (fallback) {
        this.bufferCache.set(id, fallback);
        return fallback;
      }
      return null;
    }

    let p = this.loadingPromises.get(id);
    if (!p) {
      p = (async () => {
        try {
          let ab = this.rawBufferCache.get(id) ?? null;
          if (!ab && this.rawFetchPromises.has(id)) {
            ab = (await this.rawFetchPromises.get(id)) ?? null;
          }
          if (!ab) {
            const res = await fetch(url);
            if (!res.ok) {
              const fb = makeRaceCue(this.ctx!, id);
              if (fb) this.bufferCache.set(id, fb);
              return fb;
            }
            ab = await res.arrayBuffer();
            if (id === '60003' || id === '60025' || id === '60040' || id === '60041' || id === '60004') {
              this.rawBufferCache.set(id, ab);
            }
          }
          const buf = await this.ctx!.decodeAudioData(ab.slice(0));
          this.bufferCache.set(id, buf);
          return buf;
        } catch {
          const fb = this.ctx ? makeRaceCue(this.ctx, id) : null;
          if (fb) this.bufferCache.set(id, fb);
          return fb;
        } finally {
          this.loadingPromises.delete(id);
        }
      })();
      this.loadingPromises.set(id, p);
    }
    return p;
  }

  private nextVariant(id: string): number {
    const count = id.startsWith('ui-') ? 5 : 3;
    const index = ((this.variants.get(id) ?? -1) + 1) % count;
    this.variants.set(id, index);
    return index;
  }

  private getTrimmedSample(id: string, startSec: number, durSec: number, fadeOutSec = 0.016): AudioBuffer | null {
    if (!this.ctx) return null;
    const cacheKey = `${id}:${startSec.toFixed(3)}:${durSec.toFixed(3)}`;
    const existing = this.uiTrimmedCache.get(cacheKey);
    if (existing) return existing;
    const raw = this.bufferCache.get(id);
    if (!raw) return null;
    const rate = raw.sampleRate;
    const startSample = Math.max(0, Math.min(raw.length - 1, Math.round(startSec * rate)));
    const count = Math.max(1, Math.min(raw.length - startSample, Math.round(durSec * rate)));
    const trimmed = this.ctx.createBuffer(raw.numberOfChannels, count, rate);
    const attackSamples = Math.max(1, Math.round(0.002 * rate));
    const fadeSamples = Math.min(count, Math.max(1, Math.round(fadeOutSec * rate)));
    for (let ch = 0; ch < raw.numberOfChannels; ch++) {
      const src = raw.getChannelData(ch);
      const dst = trimmed.getChannelData(ch);
      for (let i = 0; i < count; i++) {
        let env = 1;
        if (i < attackSamples) env = i / attackSamples;
        const rem = count - 1 - i;
        if (rem < fadeSamples) env *= rem / fadeSamples;
        dst[i] = src[startSample + i] * env;
      }
    }
    this.uiTrimmedCache.set(cacheKey, trimmed);
    return trimmed;
  }

  private resolveUiSample(key: string): { buf: AudioBuffer; rate: number; gainScale: number; sampleId: string } | null {
    const v = this.nextVariant(key);
    const rateVar = MK_UI_RATES[v % MK_UI_RATES.length];
    const pick60003 = (dur = 0.085, fade = 0.018) => this.getTrimmedSample('60003', 0.165, dur, fade);
    const pick60025 = () => this.getTrimmedSample('60025', 0.056, 0.13, 0.024);
    switch (key) {
      case 'ui-click': {
        const p03 = pick60003(0.085, 0.018);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: rateVar, gainScale: 1.06, sampleId } : null;
      }
      case 'ui-confirm': {
        const p40 = this.getTrimmedSample('60040', 0.052, 0.42, 0.045);
        const p41 = this.getTrimmedSample('60041', 0.054, 0.40, 0.045);
        const p03 = p40 || p41 ? null : pick60003(0.09, 0.02);
        const buf = p40 ?? p41 ?? p03;
        const sampleId = p40 ? '60040' : p41 ? '60041' : '60003';
        return buf ? { buf, rate: 1.0, gainScale: 0.85, sampleId } : null;
      }
      case 'ui-toggle': {
        const p03 = pick60003(0.082, 0.018);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: 1.05 * rateVar, gainScale: 1.0, sampleId } : null;
      }
      case 'ui-back': {
        const p03 = pick60003(0.09, 0.02);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: 0.86, gainScale: 1.02, sampleId } : null;
      }
      case 'ui-cancel': {
        const p03 = pick60003(0.09, 0.02);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: 0.82, gainScale: 0.98, sampleId } : null;
      }
      case 'ui-locked': {
        const p03 = pick60003(0.09, 0.02);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: 0.68, gainScale: 0.95, sampleId } : null;
      }
      case 'ui-error': {
        const p03 = pick60003(0.095, 0.022);
        const buf = p03 ?? pick60025();
        const sampleId = p03 ? '60003' : '60025';
        return buf ? { buf, rate: 0.64, gainScale: 1.0, sampleId } : null;
      }
      default:
        return null;
    }
  }

  private async ensureUiSampleDecoded(key: string): Promise<void> {
    const ids = key === 'ui-confirm' ? ['60040', '60041', '60003'] : ['60003', '60025'];
    await Promise.allSettled(ids.map((id) => this.loadBuffer(id)));
  }

  public preloadUiSamples(): void {
    for (const id of ['60003', '60025', '60040', '60041']) {
      void this.loadBuffer(id);
    }
  }

  public async preloadCountdown(): Promise<void> {
    await Promise.allSettled([
      this.loadBuffer('60004'),
      this.loadBuffer('60003'),
    ]);
  }

  public stopCountdownCue(): void {
    const oldSrc = this.countdownSource;
    const oldGain = this.countdownGain;
    this.countdownSource = null;
    this.countdownGain = null;
    if (!oldSrc) return;
    if (this.ctx && oldGain) {
      const now = this.ctx.currentTime;
      try {
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(oldGain.gain.value, now);
        oldGain.gain.linearRampToValueAtTime(0, now + 0.02);
        oldSrc.onended = () => {
          try {
            oldSrc.disconnect();
            oldGain.disconnect();
          } catch {
            // ignore
          }
        };
        this.stopSourceSafe(oldSrc, now + 0.025);
        return;
      } catch {
        // fall through
      }
    }
    this.stopSourceSafe(oldSrc);
  }

  public async playCountdownCue(phase: 0 | 1 | 2 | 3, volume = 0.92): Promise<void> {
    if (this.settings.muted) return;
    this.unlock();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined);
    if (!this.ctx || this.ctx.state !== 'running' || this.settings.muted) return;

    this.stopCountdownCue();

    if (!this.bufferCache.has('60004') && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      await this.loadBuffer('60004');
    }
    const [startSec, durSec] = MK_COUNTDOWN_SLICES[phase];
    const slice = this.getTrimmedSample('60004', startSec, durSec, phase === 0 ? 0.045 : 0.025);
    const fallbackId = phase === 0 ? 'race-go' : 'race-count';
    const buf = slice ?? (await this.cueBuffer(fallbackId));
    if (!buf || !this.ctx || !this.sfxGain || (this.ctx.state as AudioContextState) !== 'running' || this.settings.muted) {
      return;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(fallbackId);
    g.gain.value = Math.min(1.0, Math.max(0, (slice ? 0.78 : metaGain) * volume));

    src.connect(g);
    this.duckDriving(fallbackId, g.gain.value);
    g.connect(this.cueMix ?? this.sfxGain);
    this.countdownSource = src;
    this.countdownGain = g;
    src.onended = () => {
      if (this.countdownSource === src) this.countdownSource = null;
      if (this.countdownGain === g) this.countdownGain = null;
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(0);
  }

  private async cueBuffer(id: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    if (this.shouldPreferOriginalMp3(id)) return this.loadBuffer(id);
    const variant = FIXED_CUES.has(id) ? 0 : this.nextVariant(id);
    if (!variant) return this.loadBuffer(id);
    const key = `${id}:${variant}`;
    const cached = this.bufferCache.get(key);
    if (cached) return cached;
    const generated = makeRaceCue(this.ctx, id, variant);
    if (!generated) return this.loadBuffer(id);
    this.bufferCache.set(key, generated);
    return generated;
  }

  private duckDriving(id: string, volume: number): void {
    if (!this.ctx || !this.drivingMix || !PRIORITY_CUES.has(id) || volume < 0.17) return;
    const now = this.ctx.currentTime;
    const param = this.drivingMix.gain;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(id === 'race-go' ? 0.40 : 0.60, now, 0.016);
    param.setTargetAtTime(1, now + 0.16, 0.10);
  }

  private fadeOutCurrentBgmSource(fadeSec = 0.2): void {
    const oldSrc = this.bgmSource;
    const oldFade = this.bgmFadeGain;
    this.bgmSource = null;
    this.bgmFadeGain = null;
    if (!oldSrc) return;

    if (this.ctx && oldFade && fadeSec > 0) {
      const now = this.ctx.currentTime;
      try {
        oldFade.gain.cancelScheduledValues(now);
        oldFade.gain.setValueAtTime(oldFade.gain.value, now);
        oldFade.gain.linearRampToValueAtTime(0, now + fadeSec);
        oldSrc.onended = () => {
          try {
            oldSrc.disconnect();
            oldFade.disconnect();
          } catch {
            // ignore
          }
        };
        this.stopSourceSafe(oldSrc, now + fadeSec + 0.02);
        return;
      } catch {
        // fall through to immediate stop
      }
    }

    try {
      oldSrc.stop();
      oldSrc.disconnect();
      oldFade?.disconnect();
    } catch {
      // ignore
    }
  }

  async playBgm(id: number | string, asTrackBase = true): Promise<void> {
    const key = String(id);
    if (asTrackBase) {
      this.baseTrackBgmId = key;
      this.powerBgmId = null;
    }

    if (this.currentBgmId === key && this.bgmSource) {
      if (this.ctx) {
        const rate = asTrackBase ? this.baseBgmPlaybackRate : 1.0;
        this.bgmSource.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.04);
      }
      return;
    }

    const gen = ++this.bgmGeneration;
    this.unlock();

    const buf = await this.loadBuffer(key);
    if (!buf || !this.ctx || !this.bgmGain || this.bgmGeneration !== gen) {
      return;
    }
    this.currentBgmId = key;

    this.fadeOutCurrentBgmSource(0.22);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = asTrackBase ? this.baseBgmPlaybackRate : 1.0;

    const fadeGain = this.ctx.createGain();
    const targetGain = this.getNormalizedBgmMetaGain(key);
    const now = this.ctx.currentTime;
    fadeGain.gain.setValueAtTime(0.0001, now);
    fadeGain.gain.linearRampToValueAtTime(targetGain, now + 0.22);

    src.connect(fadeGain);
    fadeGain.connect(this.bgmGain);
    src.start(0);

    this.bgmSource = src;
    this.bgmFadeGain = fadeGain;
  }

  setPowerBGM(id: number | null): void {
    if (id !== null) {
      const key = String(id);
      if (this.powerBgmId === key) return;
      this.powerBgmId = key;
      void this.playBgm(key, false);
    } else if (this.powerBgmId !== null) {
      this.powerBgmId = null;
      if (this.baseTrackBgmId !== null) {
        void this.playBgm(this.baseTrackBgmId, true);
      } else {
        this.fadeOutCurrentBgmSource(0.2);
        this.currentBgmId = null;
      }
    }
  }

  setBgmPlaybackRate(rate: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    this.baseBgmPlaybackRate = clamped;
    if (this.ctx && this.bgmSource && this.powerBgmId === null) {
      this.bgmSource.playbackRate.setTargetAtTime(clamped, this.ctx.currentTime, 0.06);
    }
  }

  stopBgm(): void {
    this.bgmGeneration++;
    this.currentBgmId = null;
    this.baseTrackBgmId = null;
    this.powerBgmId = null;
    this.baseBgmPlaybackRate = 1.0;
    this.fadeOutCurrentBgmSource(0);
  }

  dispose(): void {
    this.stopSelectVoice(0);
    this.stopCountdownCue();
    this.stopBgm();
    this.stopEngine();
    if (typeof document !== 'undefined' && this.onVisibilityChange) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.onVisibilityChange = null;
    }
    this.bufferCache.clear();
    this.uiTrimmedCache.clear();
    this.loadingPromises.clear();
    this.rawBufferCache.clear();
    this.rawFetchPromises.clear();
    this.motorBands.clear();
    this.treadBuffers.clear();
    this.variants.clear();
    const context = this.ctx;
    this.ctx = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  setDriftSurface(surface: 'road' | 'grass' | null, quickRelease = false): void {
    if (this.settings.muted) surface = null;
    if (surface === this.driftSurface) {
      if (quickRelease) this.stopDriftTail();
      if (surface && !this.driftLoop && performance.now() >= this.nextDriftAttempt) {
        void this.startDriftLoop(++this.driftGeneration);
      }
      return;
    }
    this.driftSurface = surface;
    if (surface === null) {
      this.driftGeneration++;
      if (this.driftLoop && this.ctx) {
        const { source, gain, filter } = this.driftLoop;
        const t = this.ctx.currentTime;
        source.loop = false;
        source.playbackRate.setTargetAtTime(0.82, t, 0.19);
        filter.frequency.setTargetAtTime(1300, t, 0.22);
        gain.gain.setTargetAtTime(0, t, 0.29);
        this.driftTail = this.driftLoop;
        this.driftLoop = null;
        if (quickRelease) this.stopDriftTail();
      }
    } else if (this.driftLoop) {
      this.mixDriftLoop();
    } else {
      this.stopDriftTail();
      void this.startDriftLoop(++this.driftGeneration);
    }
  }

  private stopSourceSafe(source: AudioScheduledSourceNode | null | undefined, when?: number): void {
    if (!source) return;
    try {
      if (when !== undefined) source.stop(when);
      else source.stop();
    } catch {
      // ignore already-stopped or invalid-state errors
    }
  }

  private stopDriftTail(): void {
    if (!this.driftTail || !this.ctx) return;
    const { source, gain } = this.driftTail;
    const t = this.ctx.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.012);
    this.stopSourceSafe(source, t + 0.06);
    this.driftTail = null;
  }

  stopDrift(): void {
    this.driftCueGeneration++;
    this.fadeDriftCue();
    this.setDriftSurface(null);
    this.stopDriftTail();
  }

  private mixDriftLoop(): void {
    if (!this.ctx || !this.driftLoop) return;
    const grass = this.driftSurface === 'grass';
    const { source, gain, filter } = this.driftLoop;
    const t = this.ctx.currentTime;
    source.playbackRate.setTargetAtTime(grass ? 0.85 : 1, t, 0.04);
    gain.gain.setTargetAtTime(grass ? 0.21 : 0.43, t, 0.035);
    filter.frequency.setTargetAtTime(grass ? 1600 : 3600, t, 0.045);
  }

  private async startDriftLoop(generation: number): Promise<void> {
    this.nextDriftAttempt = performance.now() + 400;
    this.unlock();
    const buffer = await this.loadBuffer('40003');
    if (!buffer || !this.ctx || !this.sfxGain || this.settings.muted || generation !== this.driftGeneration) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0.55;
    source.loopEnd = 1.18;
    const filter = this.ctx.createBiquadFilter();
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.drivingMix ?? this.sfxGain);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      filter.disconnect();
      if (this.driftTail?.source === source) this.driftTail = null;
    };
    this.driftLoop = { source, filter, gain };
    this.mixDriftLoop();
    source.start(0, 0.10);
  }

  private fadeDriftCue(): void {
    if (!this.driftCue || !this.ctx) return;
    const { source, gain } = this.driftCue;
    const t = this.ctx.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.012);
    this.stopSourceSafe(source, t + 0.06);
    this.driftCue = null;
  }

  async playDriftCue(id: 40011 | 40012, phase: 'charge' | 'boost', grass: boolean): Promise<void> {
    if (this.settings.muted) return;
    const generation = ++this.driftCueGeneration;
    this.unlock();
    const orig = this.settings.audioStyle === 'original';
    const cueKey = phase === 'boost'
      ? (orig && this.manifest['40002'] ? '40002' : (id === 40012 ? 'drift-boost-big' : 'drift-boost-small'))
      : String(id);
    const boost = phase === 'boost';
    const rawBuffer = await this.cueBuffer(cueKey);
    if (!rawBuffer || !this.ctx || !this.sfxGain || this.settings.muted || generation !== this.driftCueGeneration) return;
    const buffer = boost && cueKey === '40002' && orig && this.manifest['40002'] && rawBuffer.duration > 0.7
      ? (this.getTrimmedSample('40002', 0.145, 0.49, 0.04) ?? rawBuffer)
      : rawBuffer;

    // Each level transition (and the actual mini-turbo) owns its cue. Crossfade
    // the previous cue so an immediate release is audible without stacking.
    this.fadeDriftCue();
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = boost ? (orig && id === 40012 ? 1.09 : 1.04) : (id === 40012 ? 1.04 : 0.98);
    const filter = this.ctx.createBiquadFilter();
    filter.frequency.value = grass ? (boost ? 2400 : 2800) : (boost ? 6500 : 5200);
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    const t = this.ctx.currentTime;
    const volume = (boost ? 0.58 : 0.35) * (grass ? 0.65 : 1);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.02);
    source.connect(filter).connect(gain).connect(this.sfxGain);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      if (this.driftCue?.source === source) this.driftCue = null;
    };
    this.driftCue = { source, gain };
    source.start(t);
  }

  setDrillVolume(volume: number): void {
    if (this.settings.muted || volume < 0.01) volume = 0;
    if (volume === this.drillVolume) return;
    this.drillVolume = volume;
    if (volume === 0) {
      if (this.drillSource && this.drillGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.drillGain.gain.cancelScheduledValues(now);
        this.drillGain.gain.setTargetAtTime(0, now, 0.012);
        this.stopSourceSafe(this.drillSource, now + 0.055);
      }
      this.drillSource = null;
      this.drillGain = null;
    } else if (this.drillGain && this.ctx) {
      this.drillGain.gain.setTargetAtTime(volume * 0.18, this.ctx.currentTime, 0.04);
    } else {
      this.startDrill();
    }
  }

  private startDrill(): void {
    this.unlock();
    const buffer = this.ctx ? this.treadBuffer(this.ctx, 'drill') : null;
    if (!buffer || !this.ctx || !this.sfxGain || !this.drillVolume) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = 0.86;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1450;
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(this.drillVolume * 0.18, this.ctx.currentTime, 0.035);
    source.connect(filter).connect(gain).connect(this.sfxGain);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
    this.drillSource = source;
    this.drillGain = gain;
    source.start();
  }

  async playSfx(
    id: number | string,
    volume = 1.0,
    playbackRate = 1.0,
    clip?: { offset: number; signal: AbortSignal },
  ): Promise<void> {
    if (this.settings.muted) return;
    this.unlock();
    if (!this.ctx) return;
    const key = String(id);
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined);
    if (!this.ctx || this.ctx.state !== 'running' || this.settings.muted) return;
    if (key === '60007') {
      if (this.ctx.currentTime - this.lastFinishTone < .22) return;
      this.lastFinishTone = this.ctx.currentTime;
    }
    let buf: AudioBuffer | null = null;
    let effectiveRate = playbackRate;
    let gainScale = 1.0;
    let sourceTag: 'original-mp3' | 'synthetic-8bit' | 'ui-sample' = 'original-mp3';

    if (!clip && key.startsWith('ui-')) {
      let mkSample = this.resolveUiSample(key);
      if (!mkSample) {
        await this.ensureUiSampleDecoded(key);
        mkSample = this.resolveUiSample(key);
      }
      if (mkSample) {
        buf = mkSample.buf;
        effectiveRate = playbackRate * mkSample.rate;
        gainScale = mkSample.gainScale;
        this.lastUiPlayInfo = { key, source: mkSample.sampleId };
        sourceTag = 'ui-sample';
      } else {
        this.lastUiPlayInfo = { key, source: 'fallback' };
      }
    }
    if (!buf && !clip && key === '60003') {
      if (!this.bufferCache.has('60003')) await this.loadBuffer('60003');
      buf = this.getTrimmedSample('60003', 0.165, 0.085, 0.018);
      if (buf) sourceTag = 'ui-sample';
    }
    if (!buf) {
      if (this.shouldPreferOriginalMp3(key)) {
        buf = await this.loadBuffer(key);
        if (buf && this.manifest[key]) {
          sourceTag = 'original-mp3';
          if (!FIXED_CUES.has(key)) {
            const v = this.nextVariant(key);
            effectiveRate = playbackRate * MK_UI_RATES[v % MK_UI_RATES.length];
          }
        } else {
          sourceTag = 'synthetic-8bit';
        }
      } else {
        buf = await this.cueBuffer(key);
        const usesSynth = this.ctx
          ? Boolean(makeRaceCue(this.ctx, key)) && !this.shouldPreferOriginalMp3(key)
          : false;
        sourceTag = usesSynth ? 'synthetic-8bit' : 'original-mp3';
      }
    }
    if (!buf || !this.ctx || !this.sfxGain || (this.ctx.state as AudioContextState) === 'suspended' ||
      clip?.signal.aborted || (clip && clip.offset >= buf.duration)) return;
    this.lastSfxPlayInfo = { key, source: sourceTag };

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = effectiveRate;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(key === 'item-roulette' || key === 'item-roulette-crazy' ? '50001' : key);
    g.gain.value = Math.min(1.0, Math.max(0, metaGain * volume * gainScale));

    src.connect(g);
    this.duckDriving(key, g.gain.value);
    g.connect(this.cueMix ?? this.sfxGain);
    const stop = () => src.stop();
    clip?.signal.addEventListener('abort', stop, { once: true });
    src.onended = () => {
      clip?.signal.removeEventListener('abort', stop);
      src.disconnect();
      g.disconnect();
    };
    src.start(0, clip?.offset ?? 0);
  }

  async playSpatialSfx(
    id: number | string,
    srcPos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerRight: THREE.Vector3,
    baseVol = 1.0,
    maxDist = 75,
  ): Promise<void> {
    if (this.settings.muted) return;
    const dx = srcPos.x - listenerPos.x;
    const dy = srcPos.y - listenerPos.y;
    const dz = srcPos.z - listenerPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= maxDist) return;

    const atten = Math.pow(Math.max(0, 1 - dist / maxDist), 1.6);
    if (atten < 0.02) return;
    const dot = dx * listenerRight.x + dy * listenerRight.y + dz * listenerRight.z;
    const pan = dist > 0.25 ? Math.max(-0.92, Math.min(0.92, dot / dist)) : 0;

    this.unlock();
    if (!this.ctx || this.ctx.state === 'suspended') return;
    const key = String(id);
    const buf = await this.cueBuffer(key);
    if (!buf || !this.ctx || !this.sfxGain || (this.ctx.state as AudioContextState) === 'suspended') return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(key);
    g.gain.value = Math.min(1.0, Math.max(0, metaGain * baseVol * atten));
    this.duckDriving(key, g.gain.value);

    let panner: StereoPannerNode | null = null;
    if (typeof this.ctx.createStereoPanner === 'function') {
      panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      src.connect(g);
      g.connect(panner);
      panner.connect(this.cueMix ?? this.sfxGain);
    } else {
      src.connect(g);
      g.connect(this.cueMix ?? this.sfxGain);
    }
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
        panner?.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(0);
  }

  public stopSelectVoice(fadeSec = 0.016): void {
    this.selectVoiceGen++;
    const oldSrc = this.selectVoiceSource;
    const oldGain = this.selectVoiceGain;
    this.selectVoiceSource = null;
    this.selectVoiceGain = null;
    if (!oldSrc) return;

    if (this.ctx && oldGain && fadeSec > 0) {
      const now = this.ctx.currentTime;
      try {
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(oldGain.gain.value, now);
        oldGain.gain.linearRampToValueAtTime(0, now + fadeSec);
        oldSrc.onended = () => {
          try {
            oldSrc.disconnect();
            oldGain.disconnect();
          } catch {
            // ignore
          }
        };
        this.stopSourceSafe(oldSrc, now + fadeSec + 0.005);
        return;
      } catch {
        // fall through to immediate stop
      }
    }

    try {
      oldSrc.stop();
      oldSrc.disconnect();
      oldGain?.disconnect();
    } catch {
      // ignore
    }
  }

  public async playSelectVoice(
    charId: number,
    selectSound?: number,
    voices?: RoleVoiceMap,
    volume = 0.88,
  ): Promise<void> {
    if (this.settings.muted) {
      this.stopSelectVoice(0.015);
      return;
    }
    const map = voices ?? this.voiceByChar.get(charId);
    const soundId = map?.select ?? selectSound;
    if (!soundId) return;

    const nowMs = performance.now();
    if (charId === this.lastSelectCharId && nowMs - this.lastSelectVoiceMs < 140) {
      return;
    }

    this.stopSelectVoice(0.015);
    const gen = this.selectVoiceGen;
    this.lastSelectCharId = charId;
    this.lastSelectVoiceMs = nowMs;

    this.unlock();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => undefined);
    }
    if (gen !== this.selectVoiceGen || !this.ctx || (this.ctx.state as AudioContextState) !== 'running' || this.settings.muted) {
      return;
    }

    const key = String(soundId);
    const buf = await this.cueBuffer(key);
    if (gen !== this.selectVoiceGen || !buf || !this.ctx || !this.sfxGain ||
      (this.ctx.state as AudioContextState) !== 'running' || this.settings.muted) {
      return;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(key);
    g.gain.value = Math.min(1.0, Math.max(0, metaGain * volume));

    src.connect(g);
    g.connect(this.cueMix ?? this.sfxGain);
    this.selectVoiceSource = src;
    this.selectVoiceGain = g;
    src.onended = () => {
      if (this.selectVoiceSource === src) this.selectVoiceSource = null;
      if (this.selectVoiceGain === g) this.selectVoiceGain = null;
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(0);
  }

  playVoice(
    charId: number,
    event: VoiceEventType,
    voices?: RoleVoiceMap,
  ): void {
    if (this.settings.muted) return;
    if (event === 'select') {
      void this.playSelectVoice(charId, undefined, voices, 0.92);
      return;
    }
    const map = voices ?? this.voiceByChar.get(charId);
    if (!map) return;

    const nowMs = performance.now();
    const cdKey = `${charId}:${event}`;
    const lastMs = this.voiceCooldowns.get(cdKey) ?? 0;
    const cd = VOICE_COOLDOWN_MS[event] ?? 800;
    if (nowMs - lastMs < cd) return;

    let soundId: number | undefined;
    switch (event) {
      case 'scream':
        soundId = Math.random() < 0.5 ? map.screamLow : map.screamHigh;
        break;
      case 'success':
        soundId = map.success;
        break;
      case 'fail':
        soundId = map.fail;
        break;
      case 'happy':
        if (map.happy && map.happy.length > 0) {
          soundId = map.happy[Math.floor(Math.random() * map.happy.length)];
        }
        break;
      case 'throw':
        soundId = map.throwProp;
        break;
    }

    if (!soundId) return;
    this.voiceCooldowns.set(cdKey, nowMs);
    void this.playSfx(soundId, 0.95);
  }

  startEngine(): void {
    this.unlock();
    const boostIds = this.settings.audioStyle === 'original'
      ? ['40002', '40003', '40011', '40012']
      : ['40003', '40011', '40012', 'drift-boost-small', 'drift-boost-big'];
    for (const id of [...boostIds, 'item-box-pickup', 'item-roulette', 'item-roulette-crazy', 'item-roulette-done']) {
      void this.loadBuffer(id);
    }
    if (!this.ctx || !this.sfxGain || this.engineActive) return;

    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = 54;

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 108;

    const harmGain = this.ctx.createGain();
    harmGain.gain.value = 0.22;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 240;
    filter.Q.value = 1.15;

    const g = this.ctx.createGain();
    g.gain.value = 0;

    osc1.connect(filter);
    osc2.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(g);
    g.connect(this.drivingMix ?? this.sfxGain);

    osc1.start();
    osc2.start();

    this.engineOsc = osc1;
    this.engineOsc2 = osc2;
    this.engineHarmGain = harmGain;
    this.engineFilter = filter;
    this.engineGain = g;
    this.engineActive = true;

    this.startSampledEngine();
  }

  setEngineVehicle(car: CarInfo, edition: GameEdition): void {
    this.lastEngineUpdateMs = -Infinity;
    this.lastEngineSpeed = -1;
    const editionChanged = this.engineEdition !== edition;
    this.engineEdition = edition;
    this.timbre = engineTimbre(car);
    if (!this.engineActive || !this.ctx) return;
    if (editionChanged) {
      this.startSampledEngine();
    } else if (this.sampledTone) {
      this.sampledTone.frequency.setTargetAtTime(this.timbre.formant, this.ctx.currentTime, 0.04);
      this.sampledTone.gain.setTargetAtTime(this.timbre.color * 12, this.ctx.currentTime, 0.04);
    }
  }

  private startSampledEngine(): void {
    if (!this.ctx || !this.sfxGain) return;
    const context = this.ctx;
    const edition = this.engineEdition;
    let bufs = this.motorBands.get(edition);
    if (!bufs) {
      bufs = [0, 1, 2].map(band => makeEngineBand(context, band, edition));
      this.motorBands.set(edition, bufs);
    }
    this.stopSampledEngine();
    this.sampledTone = this.ctx.createBiquadFilter();
    this.sampledTone.type = 'highshelf';
    this.sampledTone.frequency.value = this.timbre.formant;
    this.sampledTone.gain.value = this.timbre.color * 12;
    this.sampledTone.connect(this.drivingMix ?? this.sfxGain);
    for (const buf of bufs) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.sampledTone);
      src.start(0);
      this.engineBands.push({ source: src, gain });
    }
  }

  private stopSampledEngine(): void {
    for (const band of this.engineBands) {
      try {
        band.source.stop();
        band.source.disconnect();
        band.gain.disconnect();
      } catch {
        // ignore
      }
    }
    this.engineBands.length = 0;
    this.sampledTone?.disconnect();
    this.sampledTone = null;
  }

  private treadBuffer(context: AudioContext, profile: 'drill' | 'nitro'): AudioBuffer {
    let buffer = this.treadBuffers.get(profile);
    if (!buffer) {
      buffer = makeTreadLoop(context, profile);
      this.treadBuffers.set(profile, buffer);
    }
    return buffer;
  }

  updateEngine(speedRatio: number, isBoosting: boolean, paused: boolean): void {
    if (!this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;
    if (paused || this.settings.muted) {
      if (this.lastEnginePaused) return;
      this.lastEnginePaused = true;
      this.lastEngineSpeed = -1;
      this.lastEngineUpdateMs = -Infinity;
      this.nitro?.gain.gain.setTargetAtTime(0, now, .045);
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      for (const band of this.engineBands) {
        band.gain.gain.setTargetAtTime(0, now, 0.05);
      }
      return;
    }
    const clamped = Math.min(1.45, Math.max(0, speedRatio));
    const nowMs = performance.now();
    if (
      !this.lastEnginePaused &&
      this.lastEngineBoost === isBoosting &&
      nowMs - this.lastEngineUpdateMs < 32 &&
      Math.abs(clamped - this.lastEngineSpeed) < 0.006
    ) {
      return;
    }
    this.lastEnginePaused = false;
    this.lastEngineBoost = isBoosting;
    this.lastEngineSpeed = clamped;
    this.lastEngineUpdateMs = nowMs;

    if (isBoosting && !this.nitro && this.drivingMix) {
      const source = this.ctx.createBufferSource();
      source.buffer = this.treadBuffer(this.ctx, 'nitro');
      source.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.drivingMix);
      source.start();
      this.nitro = { source, gain };
    }
    this.nitro?.gain.gain.setTargetAtTime(isBoosting ? .11 : 0, now, .08);
    this.nitro?.source.playbackRate.setTargetAtTime(.8 + clamped * .34, now, .09);
    const timbre = this.timbre;
    const sampled = this.engineBands.length === 3;
    if (sampled) {
      // Crossfade Engine_D (idle/low), Engine_E (mid), Engine_F (high RPM/boost)
      const t = Math.min(1, clamped / 1.15);
      const vols = this.engineVols;
      const rates = this.engineRates;
      vols[0] = Math.max(0.02, (1 - t * 1.35)) * (0.14 - timbre.color * 0.08);
      vols[1] = Math.max(0, 1 - Math.abs(t - 0.52) * 2.1) * 0.18;
      vols[2] = (Math.max(0, (t - 0.35) * 1.4) + (isBoosting ? 0.35 : 0)) * (0.16 + timbre.color * 0.10);
      rates[0] = 0.72 + t * 0.65;
      rates[1] = 0.78 + t * 0.85;
      rates[2] = 0.82 + t * 1.05 + (isBoosting ? 0.25 : 0);
      for (let i = 0; i < 3; i++) {
        this.engineBands[i].gain.gain.setTargetAtTime(vols[i], now, 0.06);
        this.engineBands[i].source.playbackRate.setTargetAtTime(rates[i] * timbre.pitch, now, 0.07);
      }
    }
    if (!this.engineOsc) return;
    const baseFreq = (50 + clamped * 82 + (isBoosting ? 24 : 0)) * timbre.pitch;
    this.engineHarmGain?.gain.setTargetAtTime(timbre.harmonic, now, 0.07);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    if (this.engineOsc2) {
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 2.0, now, 0.06);
    }
    if (this.engineFilter) {
      const cutoff = 210 + Math.min(1.2, clamped) * 320 + (isBoosting ? 180 : 0);
      this.engineFilter.frequency.setTargetAtTime(cutoff * timbre.formant / 1300, now, 0.07);
    }
    const targetVol = 0.028 + Math.min(1, clamped) * 0.028 + (isBoosting ? 0.01 : 0);
    this.engineGain.gain.setTargetAtTime(targetVol * (sampled ? 0.35 : 1), now, 0.06);
  }

  stopEngine(): void {
    this.lastEngineUpdateMs = -Infinity;
    this.lastEngineSpeed = -1;
    this.lastEnginePaused = false;
    this.stopDrift();
    this.setDrillVolume(0);
    this.stopSampledEngine();
    if (this.nitro) {
      this.stopSourceSafe(this.nitro.source);
      this.nitro.source.disconnect();
      this.nitro.gain.disconnect();
      this.nitro = undefined;
    }
    if (!this.engineActive) return;
    this.engineActive = false;
    for (const osc of [this.engineOsc, this.engineOsc2]) {
      if (!osc) continue;
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    this.engineOsc = null;
    this.engineOsc2 = null;
    this.engineHarmGain?.disconnect();
    this.engineHarmGain = null;
    this.engineFilter?.disconnect();
    this.engineFilter = null;
    this.engineGain?.disconnect();
    this.engineGain = null;
  }
}
