import type * as THREE from 'three';
import type { CarInfo, CharacterInfo, GameEdition, RoleVoiceMap, SoundMetaEntry } from '../types';
import type { TireSurface } from './TrackSurfaceAudio';
import { makeRaceCue, makeTreadLoop } from './RaceSfx';

const TIRE_TONES = {
  stone: { rate: .98, volume: .073 },
  grass: { rate: .86, volume: .09 },
  sand: { rate: .88, volume: .075 },
  dirt: { rate: .89, volume: .092 },
  ice: { rate: 1.08, volume: .049 },
  water: { rate: .91, volume: .083 },
  wood: { rate: .93, volume: .074 },
  metal: { rate: 1.12, volume: .058 },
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

export interface AudioSettings {
  masterVolume: number;
  bgmVolume: number;
  sfxVolume: number;
  muted: boolean;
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

  private currentBgmId: string | null = null;
  private baseTrackBgmId: string | null = null;
  private powerBgmId: string | null = null;
  private baseBgmPlaybackRate = 1.0;

  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmFadeGain: GainNode | null = null;
  private bgmGeneration = 0;

  private driftSurface: 'road' | 'grass' | null = null;
  private driftGeneration = 0;
  private driftLoop: { source: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private driftTail: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private driftCueGeneration = 0;
  private driftCue: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private drillLoading = false;
  private drillVolume = 0;
  private drillGeneration = 0;
  private drillSource: AudioBufferSourceNode | null = null;
  private drillGain: GainNode | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineHarmGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private engineBands: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private sampledTone: BiquadFilterNode | null = null;
  private engineGeneration = 0;
  private timbre = { pitch: 1, formant: 1300, color: 0, harmonic: 0.22 };
  private engineActive = false;
  private engineEdition: GameEdition = 'mk2';
  private readonly treadBuffers = new Map<TireSurface | 'skid' | 'drill', AudioBuffer>();
  private readonly tireLoops = new Map<TireSurface, { source: AudioBufferSourceNode; gain: GainNode; touched: number }>();
  private tireMaterial: TireSurface | null = null;

  public settings: AudioSettings = {
    masterVolume: 0.8,
    bgmVolume: 0.65,
    sfxVolume: 0.85,
    muted: false,
  };

  constructor() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        this.settings = { ...this.settings, ...JSON.parse(saved) };
      }
    } catch {
      // ignore storage errors
    }
  }

  setManifest(manifest: Record<string, string>, soundsMeta?: Record<string, SoundMetaEntry>): void {
    this.manifest = manifest;
    if (soundsMeta) {
      this.soundsMeta = soundsMeta;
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

      this.bgmGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.bgmGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.masterVolume, now, 0.02);
    this.bgmGain.gain.setTargetAtTime(this.settings.bgmVolume, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxVolume, now, 0.02);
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
    const cue = makeRaceCue(this.ctx, id);
    if (cue) {
      this.bufferCache.set(id, cue);
      return cue;
    }
    const url = this.manifest[id];
    if (!url) return null;

    let p = this.loadingPromises.get(id);
    if (!p) {
      p = (async () => {
        try {
          const res = await fetch(url);
          if (!res.ok) return null;
          const ab = await res.arrayBuffer();
          const buf = await this.ctx!.decodeAudioData(ab);
          this.bufferCache.set(id, buf);
          return buf;
        } catch {
          return null;
        } finally {
          this.loadingPromises.delete(id);
        }
      })();
      this.loadingPromises.set(id, p);
    }
    return p;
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
        oldSrc.stop(now + fadeSec + 0.02);
        window.setTimeout(() => {
          try {
            oldSrc.disconnect();
            oldFade.disconnect();
          } catch {
            // ignore
          }
        }, Math.ceil((fadeSec + 0.08) * 1000));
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
    this.currentBgmId = key;
    this.unlock();

    const buf = await this.loadBuffer(key);
    if (!buf || !this.ctx || !this.bgmGain || this.currentBgmId !== key || this.bgmGeneration !== gen) {
      return;
    }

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
    this.stopBgm();
    this.stopEngine();
    const context = this.ctx;
    this.ctx = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  setDriftSurface(surface: 'road' | 'grass' | null): void {
    if (this.settings.muted) surface = null;
    if (surface === this.driftSurface) return;
    this.driftSurface = surface;
    if (surface === null) {
      this.driftGeneration++;
      if (this.driftLoop && this.ctx) {
        const { source, gain, filter } = this.driftLoop;
        const t = this.ctx.currentTime;
        source.playbackRate.setTargetAtTime(0.82, t, 0.19);
        filter.frequency.setTargetAtTime(1300, t, 0.22);
        gain.gain.setTargetAtTime(0, t, 0.29);
        source.stop(t + 0.35);
        this.driftTail = this.driftLoop;
        this.driftLoop = null;
      }
    } else if (this.driftLoop) {
      this.mixDriftLoop();
    } else {
      this.stopDriftTail();
      void this.startDriftLoop(++this.driftGeneration);
    }
  }

  private stopDriftTail(): void {
    if (!this.driftTail || !this.ctx) return;
    const { source, gain } = this.driftTail;
    const t = this.ctx.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.012);
    source.stop(t + 0.06);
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

  private startDriftLoop(generation: number): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || generation !== this.driftGeneration) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.treadBuffer(this.ctx, 'skid');
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.sfxGain);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      filter.disconnect();
      if (this.driftTail?.source === source) this.driftTail = null;
    };
    this.driftLoop = { source, filter, gain };
    this.mixDriftLoop();
    source.start();
  }

  private fadeDriftCue(): void {
    if (!this.driftCue || !this.ctx) return;
    const { source, gain } = this.driftCue;
    const t = this.ctx.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.012);
    source.stop(t + 0.06);
    this.driftCue = null;
  }

  async playDriftCue(id: 40011 | 40012, phase: 'charge' | 'boost', grass: boolean): Promise<void> {
    if (this.settings.muted) return;
    const generation = ++this.driftCueGeneration;
    this.unlock();
    const buffer = await this.loadBuffer(phase === 'boost' ? (id === 40012 ? 'drift-boost-big' : 'drift-boost-small') : String(id));
    if (!buffer || !this.ctx || !this.sfxGain || this.settings.muted || generation !== this.driftCueGeneration) return;

    // Each level transition (and the actual mini-turbo) owns its cue. Crossfade
    // the previous cue so an immediate release is audible without stacking.
    this.fadeDriftCue();
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const boost = phase === 'boost';
    source.playbackRate.value = boost ? 1.06 : (id === 40012 ? 1.04 : 0.96);
    const filter = this.ctx.createBiquadFilter();
    filter.frequency.value = grass ? 2400 : (boost ? 6500 : 3800);
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    const t = this.ctx.currentTime;
    const volume = (boost ? 0.58 : 0.35) * (grass ? 0.65 : 1);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.02);
    if (!boost) gain.gain.setTargetAtTime(0, t + 0.43, 0.095);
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
      this.drillGeneration++;
      if (this.drillSource && this.drillGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.drillGain.gain.cancelScheduledValues(now);
        this.drillGain.gain.setTargetAtTime(0, now, 0.012);
        this.drillSource.stop(now + 0.055);
      }
      this.drillSource = null;
      this.drillGain = null;
    } else if (this.drillGain && this.ctx) {
      this.drillGain.gain.setTargetAtTime(volume * 0.18, this.ctx.currentTime, 0.04);
    } else if (!this.drillLoading) {
      void this.startDrill(this.drillGeneration);
    }
  }

  private async startDrill(generation: number): Promise<void> {
    this.drillLoading = true;
    this.unlock();
    const buffer = this.ctx ? this.treadBuffer(this.ctx, 'drill') : null;
    this.drillLoading = false;
    if (generation !== this.drillGeneration) {
      if (this.drillVolume > 0) void this.startDrill(this.drillGeneration);
      return;
    }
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

  async playSfx(id: number | string, volume = 1.0, playbackRate = 1.0): Promise<void> {
    if (this.settings.muted) return;
    this.unlock();
    if (!this.ctx || this.ctx.state === 'suspended') return;
    const key = String(id);
    const buf = await this.loadBuffer(key);
    if (!buf || !this.ctx || !this.sfxGain || (this.ctx.state as AudioContextState) === 'suspended') return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(key);
    g.gain.value = Math.min(1.0, Math.max(0, metaGain * volume));

    src.connect(g);
    g.connect(this.sfxGain);
    src.onended = () => { src.disconnect(); g.disconnect(); };
    src.start(0);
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

    this.unlock();
    if (!this.ctx || this.ctx.state === 'suspended') return;
    const key = String(id);
    const buf = await this.loadBuffer(key);
    if (!buf || !this.ctx || !this.sfxGain || (this.ctx.state as AudioContextState) === 'suspended') return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const g = this.ctx.createGain();
    const metaGain = this.getNormalizedSfxMetaGain(key);
    g.gain.value = Math.min(1.0, Math.max(0, metaGain * baseVol * atten));

    const dot = dx * listenerRight.x + dy * listenerRight.y + dz * listenerRight.z;
    const pan = dist > 0.25 ? Math.max(-0.92, Math.min(0.92, dot / dist)) : 0;

    let panner: StereoPannerNode | null = null;
    if (typeof this.ctx.createStereoPanner === 'function') {
      panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      src.connect(g);
      g.connect(panner);
      panner.connect(this.sfxGain);
    } else {
      src.connect(g);
      g.connect(this.sfxGain);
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

  playVoice(
    charId: number,
    event: VoiceEventType,
    voices?: RoleVoiceMap,
  ): void {
    if (this.settings.muted) return;
    const map = voices ?? this.voiceByChar.get(charId);
    if (!map) return;

    const nowMs = performance.now();
    const cdKey = `${charId}:${event}`;
    const lastMs = this.voiceCooldowns.get(cdKey) ?? 0;
    const cd = VOICE_COOLDOWN_MS[event] ?? 800;
    if (nowMs - lastMs < cd) return;

    let soundId: number | undefined;
    switch (event) {
      case 'select':
        soundId = map.select;
        break;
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
    for (const id of ['40011', '40012', 'drift-boost-small', 'drift-boost-big']) void this.loadBuffer(id);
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
    g.connect(this.sfxGain);

    osc1.start();
    osc2.start();

    this.engineOsc = osc1;
    this.engineOsc2 = osc2;
    this.engineHarmGain = harmGain;
    this.engineFilter = filter;
    this.engineGain = g;
    this.engineActive = true;

    void this.startSampledEngine();
  }

  setEngineVehicle(car: CarInfo, edition: GameEdition): void {
    this.engineEdition = edition;
    this.timbre = engineTimbre(car);
  }

  private async startSampledEngine(): Promise<void> {
    if (!this.ctx || !this.sfxGain) return;
    const generation = ++this.engineGeneration;
    const mk1Ids = ['CanEngine_D_upper-register', 'CanEngine_E_midlow-register', 'CanEngine_F_midhigh-register'];
    const mk2Ids = ['mk2_Engine_D', 'mk2_Engine_E', 'mk2_Engine_F'];
    const fallbackIds = ['engine_d', 'engine_e', 'engine_f'];
    const preferred = this.engineEdition === 'mk1' ? mk1Ids : mk2Ids;
    const ids = preferred.every((id) => Boolean(this.manifest[id]))
      ? preferred
      : fallbackIds;
    if (!ids.every((id) => Boolean(this.manifest[id]))) return;
    const bufs = await Promise.all(ids.map((id) => this.loadBuffer(id)));
    if (generation !== this.engineGeneration || !this.engineActive || !this.ctx || !this.sfxGain || bufs.some((b) => !b)) return;
    this.stopSampledEngine();
    this.sampledTone = this.ctx.createBiquadFilter();
    this.sampledTone.type = 'highshelf';
    this.sampledTone.frequency.value = this.timbre.formant;
    this.sampledTone.gain.value = this.timbre.color * 12;
    this.sampledTone.connect(this.sfxGain);
    for (const buf of bufs) {
      if (!buf) continue;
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

  private treadBuffer(context: AudioContext, profile: TireSurface | 'skid' | 'drill'): AudioBuffer {
    let buffer = this.treadBuffers.get(profile);
    if (!buffer) {
      buffer = makeTreadLoop(context, profile);
      this.treadBuffers.set(profile, buffer);
    }
    return buffer;
  }

  private silenceTires(now: number): void {
    this.tireMaterial = null;
    for (const loop of this.tireLoops.values()) loop.gain.gain.setTargetAtTime(0, now, .05);
  }

  updateTires(speedRatio: number, profile: TireSurface | null, drifting: boolean): void {
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (speedRatio < 0.045 || this.settings.muted) profile = null;
    for (const [material, loop] of this.tireLoops) {
      if (profile === material) continue;
      if (now - loop.touched > 0.55) {
        loop.source.stop();
        loop.source.disconnect();
        loop.gain.disconnect();
        this.tireLoops.delete(material);
      } else if (this.tireMaterial === material) {
        loop.gain.gain.setTargetAtTime(0, now, .065);
      }
    }
    this.tireMaterial = profile;
    if (!profile) return;
    let loop = this.tireLoops.get(profile);
    if (!loop) {
      const source = this.ctx.createBufferSource();
      source.buffer = this.treadBuffer(this.ctx, profile);
      source.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.sfxGain);
      source.start();
      loop = { source, gain, touched: now };
      this.tireLoops.set(profile, loop);
    }
    const tone = TIRE_TONES[profile];
    const speed = Math.min(1.35, speedRatio);
    loop.touched = now;
    loop.source.playbackRate.setTargetAtTime(tone.rate * (.52 + speed * .66), now, .09);
    loop.gain.gain.setTargetAtTime(tone.volume * 1.65 * speed ** .72 * (drifting ? 1.25 : 1), now, .065);
  }

  updateEngine(speedRatio: number, isBoosting: boolean, paused: boolean): void {
    if (!this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;
    if (paused || this.settings.muted) {
      this.silenceTires(now);
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      for (const band of this.engineBands) {
        band.gain.gain.setTargetAtTime(0, now, 0.05);
      }
      return;
    }
    const clamped = Math.min(1.45, Math.max(0, speedRatio));
    const timbre = this.timbre;
    const sampled = this.engineBands.length === 3;
    if (sampled) {
      // Crossfade Engine_D (idle/low), Engine_E (mid), Engine_F (high RPM/boost)
      const t = Math.min(1, clamped / 1.15);
      const dVol = Math.max(0.02, (1 - t * 1.35)) * (0.14 - timbre.color * 0.08);
      const eVol = Math.max(0, 1 - Math.abs(t - 0.52) * 2.1) * 0.18;
      const fVol = (Math.max(0, (t - 0.35) * 1.4) + (isBoosting ? 0.35 : 0)) * (0.16 + timbre.color * 0.10);
      const vols = [dVol, eVol, fVol];
      const rates = [0.72 + t * 0.65, 0.78 + t * 0.85, 0.82 + t * 1.05 + (isBoosting ? 0.25 : 0)];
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
    this.stopDrift();
    this.setDrillVolume(0);
    this.engineGeneration++;
    this.stopSampledEngine();
    for (const { source, gain } of this.tireLoops.values()) {
      source.stop();
      source.disconnect();
      gain.disconnect();
    }
    this.tireLoops.clear();
    this.tireMaterial = null;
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
