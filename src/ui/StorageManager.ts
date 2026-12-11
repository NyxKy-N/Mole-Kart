/* @internal nk-ref:NyxKy */
import type { Language } from './Localization';
import type { PracticeCheckpoint } from '../game/PracticeTrackTools';
import type { RaceIntroMode } from '../game/RaceIntro';
import { DEFAULT_ULTRA_OPTIONS, type UltraOptions } from '../game/UltraRaceRenderer';
import {
  AI_DIFFICULTY_LABELS,
  DEFAULT_CAR_ACCESSORIES,
  normalizeAccessories,
  normalizeLivery,
  DEFAULT_KEY_BINDINGS,
  TOUCH_BUTTON_IDS,
  type AiDifficulty,
  type CameraMode,
  type CarAccessoriesConfig,
  type CareerStats,
  type ControlMode,
  type GameEdition,
  type HandlingPreset,
  type KeyBindings,
  type MedalThresholds,
  type QualityLevel,
  type RaceMode,
  type TouchLayoutConfig,
  type TrackRecordEntry,
} from '../types';

export const RECORD_V1_KEY = 'mole_kart_records_v1';
export const RECORD_V2_KEY = 'mole_kart_records_v2';
export const CAREER_KEY = 'mole_kart_career_v1';
export const PREFS_KEY = 'mole_kart_prefs_v1';
export const TOUCH_LAYOUT_KEY = 'mole_kart_touch_layout_v2';
export const KEYBIND_KEY = 'mole_kart_keybinds_v1';
export const NICKNAME_KEY = 'mole_kart_nickname_v1';
export const RACE_RULES_KEY = 'mole_kart_race_rules_v1';
export const EVO_PROGRESS_KEY = 'mole_kart_evo_progress_v1';

export interface EvoProgressData {
  chapterStars: Record<string, number>;
}

export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

export interface ModeRecordsMap {
  prop: Record<string, TrackRecordEntry>;
  timing: Record<string, TrackRecordEntry>;
  race?: Record<string, TrackRecordEntry>;
}

export interface UserPreferences {
  edition: GameEdition;
  accessories: CarAccessoriesConfig;
  controlMode: ControlMode;
  livery: string;
  language: Language;
  handlingPreset: HandlingPreset;
  cameraMode: CameraMode;
  cameraFollowSlope: boolean;
  cameraShake: number;
  hudScale: number;
  hudOpacity: number;
  swipeSteer: boolean;
  quality: QualityLevel;
  ultra: UltraOptions;
  raceIntro: RaceIntroMode;
  showFps: boolean;
  showAiDebug: boolean;
  turnHint: boolean;
  tiltSteer: boolean;
  selectedCharId: number;
  selectedCarId: number;
}

export interface RaceRulesPref {
  laps: number;
  aiDifficulty: AiDifficulty;
  randomExcludeCustom: boolean;
  cupExcludeCustom: boolean;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  edition: 'mk2',
  accessories: { ...DEFAULT_CAR_ACCESSORIES },
  controlMode: 'manual',
  livery: '',
  language: 'zh-CN',
  handlingPreset: 'classic',
  cameraMode: 'chase',
  cameraFollowSlope: true,
  cameraShake: 1,
  hudScale: 1,
  hudOpacity: 1,
  swipeSteer: false,
  quality: 'high',
  ultra: DEFAULT_ULTRA_OPTIONS,
  raceIntro: 'full',
  showFps: false,
  showAiDebug: false,
  turnHint: true,
  tiltSteer: false,
  selectedCharId: 3306,
  selectedCarId: 1001001,
};

const DEFAULT_CAREER_STATS: CareerStats = {
  totalRaces: 0,
  totalWins: 0,
  totalPodiums: 0,
  bestLapsByTrack: {},
  charUseCounts: {},
};

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota / private mode errors
  }
}

function normalizeRecordEntry(raw: unknown): TrackRecordEntry | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { time: raw, laps: 3 };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { time?: unknown; laps?: unknown };
    if (typeof obj.time === 'number' && Number.isFinite(obj.time) && obj.time > 0) {
      const laps =
        typeof obj.laps === 'number' && Number.isFinite(obj.laps) && obj.laps >= 1
          ? Math.max(1, Math.min(5, Math.round(obj.laps)))
          : 3;
      return { time: obj.time, laps };
    }
  }
  return null;
}

export class StorageManager {
  private records: ModeRecordsMap;
  private career: CareerStats;
  private prefs: UserPreferences;
  private evoProgress: EvoProgressData;

  constructor() {
    this.records = this.loadAndMigrateRecords();
    this.career = this.loadCareerStats();
    this.prefs = this.loadPreferences();
    this.evoProgress = this.loadEvoProgress();
  }

  private loadEvoProgress(): EvoProgressData {
    const raw = safeReadJson<Partial<EvoProgressData>>(EVO_PROGRESS_KEY);
    const chapterStars: Record<string, number> = {};
    if (raw?.chapterStars && typeof raw.chapterStars === 'object') {
      for (const [k, v] of Object.entries(raw.chapterStars)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          chapterStars[k] = Math.max(0, Math.min(3, Math.round(v)));
        }
      }
    }
    return {
      chapterStars,
    };
  }

  public getChapterStarsMap(): Record<string, number> {
    return { ...this.evoProgress.chapterStars };
  }

  public getTotalChapterStars(): number {
    let sum = 0;
    for (const v of Object.values(this.evoProgress.chapterStars)) {
      sum += v;
    }
    return sum;
  }

  public recordChapterStars(chapterId: number, stars: number): number {
    const clamped = Math.max(0, Math.min(3, Math.round(stars)));
    const key = String(chapterId);
    const prev = this.evoProgress.chapterStars[key] ?? 0;
    if (clamped > prev) {
      this.evoProgress.chapterStars[key] = clamped;
      safeWriteJson(EVO_PROGRESS_KEY, this.evoProgress);
    }
    return this.evoProgress.chapterStars[key] ?? 0;
  }

  private loadAndMigrateRecords(): ModeRecordsMap {
    const result: ModeRecordsMap = { prop: {}, timing: {}, race: {} };
    const v2 = safeReadJson<Partial<ModeRecordsMap>>(RECORD_V2_KEY);
    if (v2 && typeof v2 === 'object') {
      if (v2.prop && typeof v2.prop === 'object') {
        for (const [trackId, entry] of Object.entries(v2.prop)) {
          const norm = normalizeRecordEntry(entry);
          if (norm) result.prop[trackId] = norm;
        }
      }
      if (v2.timing && typeof v2.timing === 'object') {
        for (const [trackId, entry] of Object.entries(v2.timing)) {
          const norm = normalizeRecordEntry(entry);
          if (norm) result.timing[trackId] = norm;
        }
      }
      if (v2.race && typeof v2.race === 'object') {
        for (const [trackId, entry] of Object.entries(v2.race)) {
          const norm = normalizeRecordEntry(entry);
          if (norm) result.race![trackId] = norm;
        }
      }
    }

    // Migrate legacy v1 records (Record<string, number>) cleanly
    const v1 = safeReadJson<Record<string, unknown>>(RECORD_V1_KEY);
    let migrated = false;
    if (v1 && typeof v1 === 'object') {
      for (const [trackId, val] of Object.entries(v1)) {
        const norm = normalizeRecordEntry(val);
        if (!norm) continue;
        if (!result.timing[trackId] && !result.prop[trackId]) {
          result.timing[trackId] = norm;
          migrated = true;
        }
      }
    }
    if (migrated || !v2) {
      safeWriteJson(RECORD_V2_KEY, result);
    }
    return result;
  }

  private sanitizeNumberRecord(raw: unknown, integer = false): Record<string, number> {
    const out: Record<string, number> = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        out[k] = integer ? Math.floor(v) : v;
      }
    }
    return out;
  }

  private loadCareerStats(): CareerStats {
    const raw = safeReadJson<Partial<CareerStats>>(CAREER_KEY);
    if (!raw || typeof raw !== 'object') {
      return {
        ...DEFAULT_CAREER_STATS,
        bestLapsByTrack: {},
        charUseCounts: {},
      };
    }
    return {
      totalRaces: typeof raw.totalRaces === 'number' && Number.isFinite(raw.totalRaces) && raw.totalRaces >= 0 ? Math.floor(raw.totalRaces) : 0,
      totalWins: typeof raw.totalWins === 'number' && Number.isFinite(raw.totalWins) && raw.totalWins >= 0 ? Math.floor(raw.totalWins) : 0,
      totalPodiums: typeof raw.totalPodiums === 'number' && Number.isFinite(raw.totalPodiums) && raw.totalPodiums >= 0 ? Math.floor(raw.totalPodiums) : 0,
      bestLapsByTrack: this.sanitizeNumberRecord(raw.bestLapsByTrack, false),
      charUseCounts: this.sanitizeNumberRecord(raw.charUseCounts, true),
    };
  }

  private loadPreferences(): UserPreferences {
    const raw = safeReadJson<Partial<UserPreferences>>(PREFS_KEY);
    const out: UserPreferences = {
      ...DEFAULT_PREFERENCES,
      accessories: { ...DEFAULT_CAR_ACCESSORIES },
      ultra: { ...DEFAULT_ULTRA_OPTIONS },
    };
    if (!raw || typeof raw !== 'object') return out;
    if (raw.edition === 'mk1' || raw.edition === 'mk2') out.edition = raw.edition;
    if (raw.accessories && typeof raw.accessories === 'object') {
      out.accessories = normalizeAccessories(raw.accessories);
    }
    out.livery = normalizeLivery(raw.livery);
    if (typeof raw.swipeSteer === 'boolean') out.swipeSteer = raw.swipeSteer;
    if (raw.language === 'en') out.language = 'en';
    if (raw.controlMode === 'manual' || raw.controlMode === 'auto') out.controlMode = raw.controlMode;
    if (raw.handlingPreset === 'grip' || raw.handlingPreset === 'slide') out.handlingPreset = raw.handlingPreset;
    if (raw.cameraMode === 'first-person') out.cameraMode = raw.cameraMode;
    if (typeof raw.cameraFollowSlope === 'boolean') out.cameraFollowSlope = raw.cameraFollowSlope;
    if (typeof raw.showAiDebug === 'boolean') out.showAiDebug = raw.showAiDebug;
    if (Number.isFinite(raw.cameraShake)) out.cameraShake = Math.max(0, Math.min(1, raw.cameraShake!));
    if (typeof raw.hudScale === 'number' && Number.isFinite(raw.hudScale)) out.hudScale = Math.min(1.25, Math.max(0.65, raw.hudScale));
    if (typeof raw.hudOpacity === 'number' && Number.isFinite(raw.hudOpacity)) out.hudOpacity = Math.min(1, Math.max(0.3, raw.hudOpacity));
    if (raw.quality === 'ultra' || raw.quality === 'high' || raw.quality === 'medium' || raw.quality === 'low') out.quality = raw.quality;
    if (raw.raceIntro === 'full' || raw.raceIntro === 'short' || raw.raceIntro === 'off') out.raceIntro = raw.raceIntro;
    if (raw.ultra) out.ultra = {
      shadows: raw.ultra.shadows !== false,
      reflections: raw.ultra.reflections !== false,
      post: raw.ultra.post !== false,
      antialiasing: raw.ultra.antialiasing !== false,
      waterReflections: raw.ultra.waterReflections !== false,
      iceReflections: raw.ultra.iceReflections !== false,
      extendedShadows: raw.ultra.extendedShadows !== false,
    };
    if (typeof raw.showFps === 'boolean') out.showFps = raw.showFps;
    if (typeof raw.turnHint === 'boolean') out.turnHint = raw.turnHint;
    if (typeof raw.tiltSteer === 'boolean') out.tiltSteer = raw.tiltSteer;
    if (typeof raw.selectedCharId === 'number' && Number.isFinite(raw.selectedCharId)) {
      out.selectedCharId = raw.selectedCharId;
    }
    if (typeof raw.selectedCarId === 'number' && Number.isFinite(raw.selectedCarId)) {
      out.selectedCarId = raw.selectedCarId;
    }
    return out;
  }

  public getAllRecords(): ModeRecordsMap {
    return {
      prop: { ...this.records.prop },
      timing: { ...this.records.timing },
      race: { ...(this.records.race ?? {}) },
    };
  }

  public getRecord(trackId: string, mode?: RaceMode): TrackRecordEntry | null {
    if (mode === 'prop') return this.records.prop[trackId] ?? null;
    if (mode === 'timing') return this.records.timing[trackId] ?? null;
    if (mode === 'race') return this.records.race?.[trackId] ?? null;
    let best: TrackRecordEntry | null = null;
    let bestPace = Infinity;
    for (const candidate of [this.records.prop[trackId], this.records.timing[trackId], this.records.race?.[trackId]]) {
      if (!candidate) continue;
      const pace = candidate.time / Math.max(1, candidate.laps);
      if (pace < bestPace) {
        bestPace = pace;
        best = candidate;
      }
    }
    return best;
  }

  public saveRecord(trackId: string, mode: RaceMode, time: number, laps: number): boolean {
    if (!trackId || !Number.isFinite(time) || time <= 0) return false;
    const safeLaps = Math.max(1, Math.min(5, Math.round(laps || 3)));
    const bucket = mode === 'prop'
      ? this.records.prop
      : mode === 'race'
        ? (this.records.race ??= {})
        : this.records.timing;
    const prev = bucket[trackId];

    const isBetter =
      !prev ||
      (prev.laps === safeLaps
        ? time < prev.time
        : time / safeLaps < prev.time / Math.max(1, prev.laps));

    if (!isBetter) return false;

    bucket[trackId] = { time, laps: safeLaps };
    safeWriteJson(RECORD_V2_KEY, this.records);

    // Keep legacy v1 map updated with overall best normalized/raw time for backwards compatibility
    const v1 = safeReadJson<Record<string, number>>(RECORD_V1_KEY) ?? {};
    const overallBest = this.getRecord(trackId);
    if (overallBest) {
      v1[trackId] = overallBest.time;
      safeWriteJson(RECORD_V1_KEY, v1);
    }
    return true;
  }

  public evaluateMedal(
    record: TrackRecordEntry | null | undefined,
    medalTimes?: MedalThresholds,
  ): MedalTier {
    if (!record || !medalTimes || record.time <= 0) return 'none';
    const scale = Math.max(1, record.laps || 3) / 3;
    if (record.time <= medalTimes.gold * scale) return 'gold';
    if (record.time <= medalTimes.silver * scale) return 'silver';
    if (record.time <= medalTimes.bronze * scale) return 'bronze';
    return 'none';
  }

  public getBestMedalForTrack(trackId: string, medalTimes?: MedalThresholds): MedalTier {
    if (!medalTimes) return 'none';
    const order: Record<MedalTier, number> = { gold: 3, silver: 2, bronze: 1, none: 0 };
    let best: MedalTier = 'none';
    for (const rec of [this.records.prop[trackId], this.records.timing[trackId], this.records.race?.[trackId]]) {
      const tier = this.evaluateMedal(rec, medalTimes);
      if (order[tier] > order[best]) best = tier;
    }
    return best;
  }

  public getCareerStats(): CareerStats {
    return {
      totalRaces: this.career.totalRaces,
      totalWins: this.career.totalWins,
      totalPodiums: this.career.totalPodiums,
      bestLapsByTrack: { ...this.career.bestLapsByTrack },
      charUseCounts: { ...this.career.charUseCounts },
    };
  }

  public recordRaceResult(params: {
    trackId: string;
    charKey: string;
    rank: number;
    finished: boolean;
    bestLapSec?: number | null;
  }): CareerStats {
    this.career.totalRaces += 1;
    if (params.finished && params.rank === 1) {
      this.career.totalWins += 1;
    }
    if (params.finished && params.rank <= 3) {
      this.career.totalPodiums += 1;
    }
    if (params.charKey) {
      this.career.charUseCounts[params.charKey] = (this.career.charUseCounts[params.charKey] ?? 0) + 1;
    }
    if (
      params.trackId &&
      typeof params.bestLapSec === 'number' &&
      Number.isFinite(params.bestLapSec) &&
      params.bestLapSec > 0
    ) {
      const prev = this.career.bestLapsByTrack[params.trackId];
      if (!prev || params.bestLapSec < prev) {
        this.career.bestLapsByTrack[params.trackId] = Math.round(params.bestLapSec * 100) / 100;
      }
    }
    safeWriteJson(CAREER_KEY, this.career);
    return this.getCareerStats();
  }

  public getFavoriteCharacter(): string | null {
    let bestKey: string | null = null;
    let bestCount = 0;
    for (const [k, cnt] of Object.entries(this.career.charUseCounts)) {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestKey = k;
      }
    }
    return bestKey;
  }

  public getPreferences(): UserPreferences {
    return {
      ...this.prefs,
      accessories: { ...this.prefs.accessories },
      ultra: { ...this.prefs.ultra },
    };
  }

  public getPracticeCheckpoint(key: string): PracticeCheckpoint | null {
    return safeReadJson<PracticeCheckpoint>(`kart-practice-checkpoint:${key}`);
  }

  public savePracticeCheckpoint(key: string, checkpoint: PracticeCheckpoint): boolean {
    const storageKey = `kart-practice-checkpoint:${key}`;
    try {
      localStorage.setItem(storageKey, JSON.stringify(checkpoint));
      return true;
    } catch {
      return false;
    }
  }

  public updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    if (patch.edition === 'mk1' || patch.edition === 'mk2') this.prefs.edition = patch.edition;
    if (patch.accessories !== undefined) this.prefs.accessories = normalizeAccessories(patch.accessories);
    if (typeof patch.swipeSteer === 'boolean') this.prefs.swipeSteer = patch.swipeSteer;
    if (patch.language === 'zh-CN' || patch.language === 'en') this.prefs.language = patch.language;
    if (patch.livery !== undefined) this.prefs.livery = normalizeLivery(patch.livery);
    if (patch.controlMode === 'manual' || patch.controlMode === 'auto') {
      this.prefs.controlMode = patch.controlMode;
    }
    if (patch.handlingPreset === 'grip' || patch.handlingPreset === 'classic' || patch.handlingPreset === 'slide') {
      this.prefs.handlingPreset = patch.handlingPreset;
    }
    if (patch.cameraMode === 'chase' || patch.cameraMode === 'first-person') this.prefs.cameraMode = patch.cameraMode;
    if (typeof patch.cameraFollowSlope === 'boolean') this.prefs.cameraFollowSlope = patch.cameraFollowSlope;
    if (typeof patch.showAiDebug === 'boolean') this.prefs.showAiDebug = patch.showAiDebug;
    if (typeof patch.cameraShake === 'number' && Number.isFinite(patch.cameraShake)) {
      this.prefs.cameraShake = Math.max(0, Math.min(1, patch.cameraShake));
    }
    if (typeof patch.hudScale === 'number' && Number.isFinite(patch.hudScale)) {
      this.prefs.hudScale = Math.min(1.25, Math.max(0.65, patch.hudScale));
    }
    if (typeof patch.hudOpacity === 'number' && Number.isFinite(patch.hudOpacity)) {
      this.prefs.hudOpacity = Math.min(1, Math.max(0.3, patch.hudOpacity));
    }
    if (patch.quality === 'ultra' || patch.quality === 'high' || patch.quality === 'medium' || patch.quality === 'low') {
      this.prefs.quality = patch.quality;
    }
    if (patch.ultra && typeof patch.ultra === 'object') this.prefs.ultra = { ...this.prefs.ultra, ...patch.ultra };
    if (patch.raceIntro === 'full' || patch.raceIntro === 'short' || patch.raceIntro === 'off') this.prefs.raceIntro = patch.raceIntro;
    if (typeof patch.showFps === 'boolean') {
      this.prefs.showFps = patch.showFps;
    }
    if (typeof patch.turnHint === 'boolean') {
      this.prefs.turnHint = patch.turnHint;
    }
    if (typeof patch.tiltSteer === 'boolean') {
      this.prefs.tiltSteer = patch.tiltSteer;
    }
    if (typeof patch.selectedCharId === 'number' && Number.isFinite(patch.selectedCharId)) {
      this.prefs.selectedCharId = patch.selectedCharId;
    }
    if (typeof patch.selectedCarId === 'number' && Number.isFinite(patch.selectedCarId)) {
      this.prefs.selectedCarId = patch.selectedCarId;
    }
    safeWriteJson(PREFS_KEY, this.prefs);
    return this.getPreferences();
  }

  public getNickname(): string {
    try {
      const saved = (localStorage.getItem(NICKNAME_KEY) || '').trim();
      if (saved) return saved.slice(0, 14);
    } catch {
      // ignore
    }
    const generated = `摩尔车手${Math.floor(100 + Math.random() * 900)}`;
    this.saveNickname(generated);
    return generated;
  }

  public saveNickname(nickname: string): void {
    const clean = nickname.trim().slice(0, 14);
    if (!clean) return;
    try {
      localStorage.setItem(NICKNAME_KEY, clean);
    } catch {
      // ignore
    }
  }

  public getRaceRules(): RaceRulesPref {
    const raw = safeReadJson<Partial<Record<keyof RaceRulesPref, unknown>>>(RACE_RULES_KEY);
    const out: RaceRulesPref = { laps: 3, aiDifficulty: 'normal', randomExcludeCustom: false, cupExcludeCustom: false };
    if (raw && typeof raw === 'object') {
      if (typeof raw.laps === 'number' && raw.laps >= 1 && raw.laps <= 5) {
        out.laps = Math.round(raw.laps);
      }
      if (typeof raw.aiDifficulty === 'string' && raw.aiDifficulty in AI_DIFFICULTY_LABELS) {
        out.aiDifficulty = raw.aiDifficulty as AiDifficulty;
      }
      out.randomExcludeCustom = raw.randomExcludeCustom === true;
      out.cupExcludeCustom = raw.cupExcludeCustom === true;
    }
    return out;
  }

  public saveRaceRules(rules: RaceRulesPref): void {
    safeWriteJson(RACE_RULES_KEY, {
      laps: Math.max(1, Math.min(5, Math.round(rules.laps || 3))),
      aiDifficulty: rules.aiDifficulty in AI_DIFFICULTY_LABELS ? rules.aiDifficulty : 'normal',
      randomExcludeCustom: rules.randomExcludeCustom,
      cupExcludeCustom: rules.cupExcludeCustom,
    });
  }

  public getKeyBindings(): KeyBindings {
    const raw = safeReadJson<Record<string, unknown>>(KEYBIND_KEY);
    const out = { ...DEFAULT_KEY_BINDINGS };
    if (!raw || typeof raw !== 'object') return out;
    for (const k of Object.keys(DEFAULT_KEY_BINDINGS) as Array<keyof KeyBindings>) {
      const val = raw[k];
      if (typeof val === 'string' && val.length > 0 && val.length <= 32) {
        out[k] = val;
      }
    }
    return out;
  }

  public saveKeyBindings(bindings: KeyBindings): void {
    safeWriteJson(KEYBIND_KEY, bindings);
  }

  public getTouchLayoutSlot(): number {
    const slot = safeReadJson<number>(`${TOUCH_LAYOUT_KEY}:active`);
    return slot === 1 || slot === 2 ? slot : 0;
  }

  public getTouchLayout(fallback: TouchLayoutConfig, slot = this.getTouchLayoutSlot()): TouchLayoutConfig {
    const out = structuredClone(fallback);
    const parsed = safeReadJson<Partial<TouchLayoutConfig>>(slot ? `${TOUCH_LAYOUT_KEY}:${slot}` : TOUCH_LAYOUT_KEY);
    if (!parsed || typeof parsed !== 'object') return out;
    for (const id of TOUCH_BUTTON_IDS) {
      const item = parsed[id];
      if (item && typeof item.x === 'number' && typeof item.y === 'number') {
        out[id] = {
          x: Math.max(5, Math.min(95, item.x)),
          y: Math.max(18, Math.min(93, item.y)),
          scale: Math.max(0.7, Math.min(1.5, item.scale ?? 1)),
          opacity: Math.max(0.4, Math.min(1, item.opacity ?? 0.92)),
          rimOpacity: typeof item.rimOpacity === 'number' ? Math.max(0.15, Math.min(1, item.rimOpacity)) : undefined,
          iconOpacity: typeof item.iconOpacity === 'number' ? Math.max(0.15, Math.min(1, item.iconOpacity)) : undefined,
          highContrast: item.highContrast === true,
        };
      }
    }
    if (!parsed['tc-lookback'] && (out['tc-left'].x + out['tc-right'].x) / 2 > 50) {
      out['tc-lookback'].x = 100 - fallback['tc-lookback'].x;
    }
    return out;
  }

  public saveTouchLayout(layout: TouchLayoutConfig, slot = 0): void {
    safeWriteJson(slot ? `${TOUCH_LAYOUT_KEY}:${slot}` : TOUCH_LAYOUT_KEY, layout);
    safeWriteJson(`${TOUCH_LAYOUT_KEY}:active`, slot);
  }
}
/*! @preserve provenance:NyxKy */
