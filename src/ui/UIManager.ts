import { bayTrack } from '../assets/BayTrack';
// nk-trace: NyxKy
import { applyCarAccessories, getKartComparison } from '../game/KartPhysics';
import { getItemPoolEntries } from '../game/ItemSystem';
import { raceCapacity } from '../types';
import { HitReplayViewer } from './HitReplayViewer';
import { HudLayoutEditor } from './HudLayoutEditor';
import { Localization } from './Localization';
import { Challenges } from './Challenges';
import { GhostSystem, encodeGhostChallenge, decodeGhostChallenge, type GhostChallenge } from '../game/GhostSystem';
import type { GameEngine, HudSnapshot } from '../game/GameEngine';
import { ONLINE_COUNTDOWN_SECONDS, ONLINE_INTRO_SECONDS } from '../game/RaceIntro';
import { MultiplayerManager, normalizeRoomCode } from '../net/MultiplayerManager';
import {
  baseTrackKey,
  trackRecordId,
  normalizeLivery,
  AI_DIFFICULTY_LABELS,
  PROP_LABELS,
  type AiDifficulty,
  type CarAccessoriesConfig,
  type CarInfo,
  type ChapterCompletionResult,
  type ChapterLevelConfig,
  type CharacterInfo,
  type CupState,
  type GameEdition,
  type GameScreen,
  type IceConnectionStatus,
  type LobbyState,
  type NetMessage,
  type NetRacePreparePayload,
  type NetRaceSlot,
  type PropType,
  type RaceMode,
  type RacerResult,
  type TrackCategory,
  type TrackInfo,
} from '../types';
import { MinimapHUD } from './MinimapHUD';
import { StorageManager, type MedalTier } from './StorageManager';
import { shuffled } from '../game/RaceStartingGrid';
import { drawAiRoster, drawCupTracks, drawDifficulty, drawLaps, drawTrack, raceLaps, trackDrawPool } from '../game/RaceDraw';
import { ACCESSORY_SLOTS, KART_LEVEL_XP, KartProgress } from './KartProgress';
import { HudControlsView } from './HudControlsView';
import { getPropIconPath, ThemeManager, type VisualTheme } from './ThemeManager';
import { SettingsDialogController } from './SettingsDialogController';
import { ChaptersDialogController } from './ChaptersDialogController';
import { RecordsDialogController } from './RecordsDialogController';
import { ResultsScreenController } from './ResultsScreenController';
import { escapeHtml } from './uiFormat';

const COUNTDOWN_CROP_BOXES: Record<'mk1' | 'mk2', Record<0 | 1 | 2 | 3, { minX: number; minY: number; visW: number; visH: number }>> = {
  mk1: {
    3: { minX: 0, minY: 0, visW: 97, visH: 116 },
    2: { minX: 0, minY: 50, visW: 98, visH: 99 },
    1: { minX: 0, minY: 27, visW: 88, visH: 139 },
    0: { minX: 0, minY: 0, visW: 276, visH: 168 },
  },
  mk2: {
    3: { minX: 3, minY: 2, visW: 114, visH: 162 },
    2: { minX: 4, minY: 3, visW: 123, visH: 163 },
    1: { minX: 3, minY: 4, visW: 78, visH: 161 },
    0: { minX: 4, minY: 3, visW: 340, visH: 188 },
  },
};

const LOCK_MARK = '<img class="lock-mark" src="assets/ui/lock-mark.svg" alt="" />';

const PROP_DESCRIPTIONS: Record<PropType, string> = {
  NONE: '',
  MISSILE: '变身高速导弹自动驾驶并撞飞沿途对手',
  BANANA: '放在身后让踩中的对手打滑失控',
  BANANA_THREE: '携带 3 个香蕉皮，可连续向后或向前投掷',
  TORTOISE_RED: '自动追踪前方最近对手并将其击飞打滑',
  TORTOISE_RED_THREE: '车周环绕 3 发追踪红萝卜，可依次发射或护身',
  TORTOISE_GREEN: '沿直线高速弹出，碰到墙壁会连续反弹',
  TORTOISE_GREEN_THREE: '车周环绕 3 发弹射刺球，兼具防御与连续攻击',
  MUSHROOM_ONE: '触发单次强力氮气加速冲刺',
  MUSHROOM_TWO: '连续获得 2 次短时氮气加速冲刺',
  MUSHROOM_THREE: '连续使用 3 次强力氮气加速冲刺',
  MUSHROOM_GOLDERN: '限时无限连续使用黄金加速，冲刺全场',
  LUCKY_STAR: '短时间内无敌免疫撞击与道具并持续高速',
  TORTOISE_BLUE: '飞翼追击当前第 1 名并引发范围爆炸击飞',
  BOMB: '抛物线投出定时炸弹，落地或碰车引发范围爆炸',
  LIGHTNING: '召唤闪电劈击全体其他车手并使其缩小减速',
  CHEAT_BOX: '伪装成道具箱的陷阱，撞击后触发爆炸打滑',
  CUTTLE_FISH: '向领先车手喷洒墨汁或落叶遮挡其视线',
  MUSHROOM_BIG: '赛车巨大化，可碾压撞扁沿途阻挡的对手',
  QUAKE: '触发强烈地震冲击波，震飞周围 42m 内的对手',
  'THUNDER_CLOUD': '头顶悬停雷电乌云，需在引雷前通过碰撞传染他人',
};

export class UIManager {
  private storage = new StorageManager();
  private challenges = new Challenges();
  private localization = new Localization();
  private challengeResultKey?: object;
  private readonly kartProgress = new KartProgress();
  private growthAwarded = false;
  private minimapHud!: MinimapHUD;

  private selectedMode: RaceMode = 'prop';
  private practiceSelected = false;
  private customLaps = 3;
  private aiDifficulty: AiDifficulty = 'normal';
  private reverseTrack = false;
  private mirrorTrack = false;
  private crazyItems = false;

  private selectedChar!: CharacterInfo;
  private selectedCar!: CarInfo;
  private selectedTrack!: TrackInfo;
  private currentEdition: GameEdition = 'mk2';
  private activeRaceEdition: GameEdition = 'mk2';
  private charTabEdition: GameEdition = 'mk2';
  private kartTabEdition: GameEdition = 'mk2';
  private trackCategory: TrackCategory = 'mk2';
  private lobbyCharEdition: GameEdition = 'mk2';
  private lobbyTrackCategory: TrackCategory = 'mk2';
  private lobbyEntryPending = false;
  private get selectedAccessories(): CarAccessoriesConfig {
    return this.kartProgress.equipment(this.carGroupKey(this.selectedCar));
  }
  private uiReady = false;
  private lobbyDisplayedTrackId?: string;
  private ghostChallenge?: GhostChallenge;

  private seenRaceControlsTip = false;
  private touchForceShow = false;
  private portraitLocked = false;
  private rearViewPointer: number | null = null;
  private pausedByPortrait = false;
  private settingsCtrl!: SettingsDialogController;
  private chaptersCtrl!: ChaptersDialogController;
  private recordsCtrl!: RecordsDialogController;
  private resultsCtrl!: ResultsScreenController;

  private mp = new MultiplayerManager();
  private pendingRaceGo: { startAtHostMs: number; volcanoClock: number } | null = null;
  private checkingHostTrack = false;
  private nickname = '';
  private noticeTimer: number | null = null;
  private bannerTimer: number | null = null;
  private icePollTimer: number | null = null;
  private nameplateEls = new Map<number, HTMLElement>();

  private cupState: CupState | null = null;
  private offlineCupTier: 'bronze' | 'silver' | 'gold' | null = null;
  private previousOnlineAi = new Set<number>();
  private thirdMenu = false;
  private soloTracks() {
    if (!this.thirdMenu) return this.trackChoices(this.trackCategory);
    return [bayTrack];
  }
  private randomRace = false;
  private randomExcludeCustom: boolean;
  private cupExcludeCustom: boolean;
  private offlineRacePlan?: { id: string; laps: number; difficulty: AiDifficulty };
  private release?: {
    build: string;
    layouts: Record<string, { forward: string; reverse: string }>;
    notes: Array<{ date: string; changes: string[] }>;
  };
  private cupPointsAwardedForRace = -1;

  private screens!: Record<GameScreen, HTMLElement>;
  private pauseDialog!: HTMLDialogElement;
  private settingsDialog!: HTMLDialogElement;
  private recordsDialog!: HTMLDialogElement;
  private careerDialog!: HTMLDialogElement;
  private chaptersDialog!: HTMLDialogElement;
  private iosPwaDialog!: HTMLDialogElement;
  private itemPoolDialog!: HTMLDialogElement;
  private activeChapterRunning: ChapterLevelConfig | null = null;
  private lastChapterResult: ChapterCompletionResult | null = null;
  private selectedEvoTier = 1;
  private trimmedCountdownCache = new Map<string, string>();
  private preparedCountdownSet: 'mk1' | 'mk2' | null = null;
  private lastCdPhase = -1;
  private theme = new ThemeManager();
  private hudControls = new HudControlsView(this.theme);
  private coarsePointerQuery: MediaQueryList | null = null;
  private isCoarsePointer = false;
  private prefersReducedMotion = false;
  private showFps = false;
  private hudEls!: {
    skipRaceIntro: HTMLElement | null;
    clawFade: HTMLElement | null;
    ghostGap: HTMLElement | null;
    practicePanel: HTMLElement | null;
    practiceMetrics: HTMLElement | null;
    aiDebug: HTMLElement | null;
    aiReadout: HTMLElement | null;
    aiTarget: HTMLElement | null;
    aiBrake: HTMLElement | null;
    rankImg: HTMLImageElement;
    rankNumber: HTMLElement;
    lapText: HTMLElement;
    timeText: HTMLElement;
    chapterBar: HTMLElement | null;
    speedNum: HTMLElement;
    speedo: HTMLElement | null;
    fps: HTMLElement | null;
    ping: HTMLElement | null;
    pingMs: HTMLElement | null;
    spectator: HTMLElement | null;
    specBadge: HTMLElement | null;
    finishCountdown: HTMLElement | null;
    finishLabel: HTMLElement | null;
    finishSec: HTMLElement | null;
    touchControls: HTMLElement | null;
    tcReset: HTMLButtonElement | null;
    tcLookback: HTMLButtonElement;
    driftFill: HTMLElement;
    driftBar: HTMLElement | null;
    itemSlot: HTMLElement;
    itemImg: HTMLImageElement;
    itemCount: HTMLElement;
    itemName: HTMLElement;
    tcItem: HTMLElement | null;
    tcItemSvg: HTMLElement | null;
    tcItemEmpty: HTMLImageElement | null;
    tcItemImg: HTMLImageElement | null;
    tcItemCount: HTMLElement;
    countdownStage: HTMLElement | null;
    countdownSprites: Record<0 | 1 | 2 | 3, HTMLImageElement | null>;
    wrongWay: HTMLElement;
    inkOverlay: HTMLElement;
    speedLines: HTMLElement | null;
    buffBar: HTMLElement | null;
    buffLabel: HTMLElement | null;
    buffFill: HTMLElement | null;
    turnHint: HTMLElement | null;
    turnArrow: HTMLElement | null;
    shellWarning: HTMLElement | null;
    shellWarnImg: HTMLImageElement | null;
    shellWarnText: HTMLElement | null;
    gapBar: HTMLElement | null;
    nameplates: HTMLElement | null;
    courseGuide: HTMLElement;
    rearAssist: HTMLElement;
    landingGuide: HTMLElement;
    trainingGuide: HTMLElement;
  };

  constructor(private engine: GameEngine) {
    this.nickname = this.storage.getNickname();
    const rules = this.storage.getRaceRules();
    this.customLaps = rules.laps;
    this.aiDifficulty = rules.aiDifficulty;
    this.randomExcludeCustom = rules.randomExcludeCustom;
    this.cupExcludeCustom = rules.cupExcludeCustom;
  }

  init(): void {
    for (const id of ['sp-ai-diff-select', 'lobby-ai-diff-select']) {
      const select = document.getElementById(id) as HTMLSelectElement;
      select.replaceChildren(...Object.entries(AI_DIFFICULTY_LABELS).map(([value, name]) => new Option(name, value)));
      select.value = 'normal';
    }
    this.screens = {
      title: document.getElementById('screen-title')!,
      character: document.getElementById('screen-character')!,
      track: document.getElementById('screen-track')!,
      lobby: document.getElementById('screen-lobby')!,
      loading: document.getElementById('screen-loading')!,
      race: document.getElementById('screen-hud')!,
      results: document.getElementById('screen-results')!,
    };
    this.pauseDialog = document.getElementById('dialog-pause') as HTMLDialogElement;
    this.settingsDialog = document.getElementById('dialog-settings') as HTMLDialogElement;
    this.recordsDialog = document.getElementById('dialog-records') as HTMLDialogElement;
    this.careerDialog = document.getElementById('dialog-career') as HTMLDialogElement;
    this.chaptersDialog = document.getElementById('dialog-chapters') as HTMLDialogElement;
    this.iosPwaDialog = document.getElementById('dialog-ios-pwa') as HTMLDialogElement;
    this.itemPoolDialog = document.getElementById('dialog-item-pool') as HTMLDialogElement;

    const selfRef = this;
    this.settingsCtrl = new SettingsDialogController({
      engine: this.engine,
      storage: this.storage,
      localization: this.localization,
      settingsDialog: this.settingsDialog,
      pauseDialog: this.pauseDialog,
      raceScreen: this.screens.race,
      get touchForceShow() { return selfRef.touchForceShow; },
      setTouchForceShow: (show) => { this.touchForceShow = show; },
      setShowFps: (show) => { this.showFps = show; },
      applyEdition: (ed, persist) => this.applyEdition(ed, persist),
      applyHudPreferences: () => this.applyHudPreferences(),
      updateTouchVisibility: () => this.updateTouchVisibility(),
    });
    this.chaptersCtrl = new ChaptersDialogController({
      engine: this.engine,
      storage: this.storage,
      challenges: this.challenges,
      careerDialog: this.careerDialog,
      chaptersDialog: this.chaptersDialog,
      getCurrentEdition: () => this.currentEdition,
      charIconPath: (c) => this.charIconPath(c),
      trackChoices: (cat) => this.trackChoices(cat),
      getMk1MedalsSummary: () => this.getMk1MedalsSummary(),
      launchMk1Milestone: (t, mode) => {
        this.selectedMode = mode;
        this.practiceSelected = false;
        this.reverseTrack = false;
        this.mirrorTrack = false;
        this.customLaps = t.laps || 3;
        void this.launchRace(t);
      },
      launchChapter: (ch) => { void this.launchChapter(ch); },
    });
    this.recordsCtrl = new RecordsDialogController({
      engine: this.engine,
      storage: this.storage,
      recordsDialog: this.recordsDialog,
      getSelectedTrack: () => this.selectedTrack,
      getReverseTrack: () => this.reverseTrack,
      getMirrorTrack: () => this.mirrorTrack,
      getCustomLaps: () => this.customLaps,
      trackChoices: (cat) => this.trackChoices(cat),
      charIconPath: (c) => this.charIconPath(c),
      challengeGhostCode: (code, options) => this.openGhostChallenge(code, true, options),
    });
    this.resultsCtrl = new ResultsScreenController({
      engine: this.engine,
      storage: this.storage,
      challenges: this.challenges,
      kartProgress: this.kartProgress,
      getSelectedMode: () => this.selectedMode,
      getPracticeSelected: () => this.practiceSelected,
      getSelectedTrack: () => this.selectedTrack,
      getSelectedChar: () => this.selectedChar,
      getActiveRaceEdition: () => this.activeRaceEdition,
      getNickname: () => this.nickname,
      getCupState: () => this.cupState,
      getOfflineCupTier: () => this.offlineCupTier,
      getCupPointsAwardedForRace: () => this.cupPointsAwardedForRace,
      setCupPointsAwardedForRace: (idx) => { this.cupPointsAwardedForRace = idx; },
      getActiveChapterRunning: () => this.activeChapterRunning,
      getLastChapterResult: () => this.lastChapterResult,
      hasNextChapter: () => Boolean(this.chaptersCtrl.getNextChapter(this.activeChapterRunning)),
      getGrowthAwarded: () => this.growthAwarded,
      setGrowthAwarded: (awarded) => { this.growthAwarded = awarded; },
      getChallengeResultKey: () => this.challengeResultKey,
      setChallengeResultKey: (key) => { this.challengeResultKey = key; },
      charIconPath: (c) => this.charIconPath(c),
      carGroupKey: (car) => this.carGroupKey(car),
      carBaseName: (car) => this.carBaseName(car),
      kartLevel: (car) => this.kartLevel(car),
      updateHostCupScores: (scores, rounds) => {
        if (this.engine.isOnline && this.mp.isHost) {
          this.mp.updateHostSettings({ cupScores: scores, cupRounds: rounds });
        }
      },
      showRaceResultsScreen: () => this.showScreen('results'),
    });

    const minimapBox = document.getElementById('hud-minimap')!;
    this.minimapHud = new MinimapHUD(minimapBox);

    const prefs = this.storage.getPreferences();
    this.currentEdition = prefs.edition === 'mk1' ? 'mk1' : 'mk2';
    this.activeRaceEdition = this.currentEdition;
    this.charTabEdition = this.currentEdition;
    this.kartTabEdition = this.currentEdition;
    this.trackCategory = this.currentEdition;
    this.lobbyCharEdition = this.currentEdition;
    this.lobbyTrackCategory = this.currentEdition;
    this.chaptersCtrl.chaptersTabEdition = this.currentEdition;
    this.recordsCtrl.recordsCategory = this.currentEdition;

    const chars = this.engine.loader.config.characters;
    const cars = this.engine.loader.getCars();
    this.selectedChar = chars.find((c) => c.id === prefs.selectedCharId)
      ?? chars.find((c) => (c.edition ?? 'mk1') === this.currentEdition)
      ?? chars[0];
    this.selectedCar = cars.find((c) => c.id === prefs.selectedCarId)
      ?? cars.find((c) => c.id === this.selectedChar.carId)
      ?? cars[0];
    this.selectedCar = this.unlockedCar(this.selectedCar);
    this.selectedEvoTier = this.selectedCar.tier ?? 1;
    const edTracks = this.engine.loader.config.tracks.filter((t) => !t.custom && (t.edition ?? 'mk1') === this.currentEdition);
    this.selectedTrack = edTracks[0] ?? this.engine.loader.config.tracks[0];

    this.engine.setControlMode(prefs.controlMode);
    this.engine.setHandlingPreset(prefs.handlingPreset);
    this.settingsCtrl.applyCameraPreferences();
    this.applyHudPreferences();
    this.engine.setQuality(prefs.quality, prefs.ultra);
    this.engine.introMode = prefs.raceIntro;
    this.engine.setTurnHintEnabled(prefs.turnHint);
    this.engine.aiDebugEnabled = prefs.showAiDebug;
    this.showFps = prefs.showFps;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.coarsePointerQuery = window.matchMedia('(pointer: coarse)');
      this.isCoarsePointer = this.coarsePointerQuery.matches;
      this.coarsePointerQuery.addEventListener?.('change', (e) => {
        this.isCoarsePointer = e.matches;
      });
      const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.prefersReducedMotion = reducedQuery.matches;
      reducedQuery.addEventListener?.('change', (e) => {
        this.prefersReducedMotion = e.matches;
      });
    }
    this.cacheHudElements();

    for (const art of document.querySelectorAll<HTMLImageElement>('.top-bar-title-img')) {
      const caption = document.createElement('span');
      caption.className = 'top-bar-title-en';
      caption.textContent = art.alt;
      art.after(caption);
    }
    this.localization.start(prefs.language);
    this.bindTitleEvents();
    this.applyEdition(this.currentEdition, false);
    this.applyRaceEdition(this.currentEdition);
    this.updateTitleEvoBadge();
    this.bindRuleSelectors();
    this.bindReleaseInfo();
    this.initCharacterAndKartControls();
    this.buildCharacterGrid();
    this.initKartOverridePicker();
    this.bindLiveryWorkshop();
    document.getElementById('kart-compare-select')!.addEventListener('change', () => this.renderKartComparison());
    this.buildTrackGrid();
    this.initLobbyUi();
    this.bindMultiplayerEvents();
    this.bindHudEvents();
    this.bindDialogs();
    this.uiReady = true;
    const hudLayout = new HudLayoutEditor();
    const replays = new HitReplayViewer();
    document.getElementById('btn-item-replay')!.onclick = () => {
      const clips = this.engine.hitReplay.getClips();
      if (!clips.length) return;
      const racers = this.engine.getMinimapSetupData()?.racers ?? [];
      const name = (id: number) => racers.find(kart => kart.id === id)?.name ?? String(id + 1);
      replays.open(clips, clip => clip.kind === 'item'
        ? `${name(clip.attacker)} → ${name(clip.victim)} · ${PROP_LABELS[clip.item as keyof typeof PROP_LABELS] ?? clip.item}`
        : `${name(clip.victim)} · ${clip.kind === 'recovery' ? '复位' : '撞墙'}`);
    };
    document.getElementById('btn-item-audit')!.onclick = () => { void this.openItemAudit(); };
    document.getElementById('btn-item-audit-all')!.onclick = () => { void this.runItemAudit(true); };
    document.getElementById('btn-open-hud-layout')!.onclick = () => hudLayout.open();
    document.getElementById('btn-open-map-editor')?.addEventListener('click', () => {
      if (this.settingsDialog.open) this.settingsDialog.close();
      window.location.href = new URL('./map-editor/', document.baseURI).href;
    });
    document.getElementById('btn-track-item-guide')?.addEventListener('click', () => {
      this.openItemPoolModal();
    });
    this.bindTouchControls();
    this.bindFullscreenControls();

    this.engine.onHudUpdate = (snap) => this.updateHud(snap);
    this.engine.onRaceFinish = (results) => this.showResults(results);
    this.engine.onLocalItemBoxPickup = () => {
      const car = this.engine.currentCarInfo;
      if (!car) return;
      const drop = this.kartProgress.rollAccessory(this.carGroupKey(car));
      if (drop) this.pushBattleToast(`获得改装配件 · ${drop.label} ${drop.level}阶`, 'cup');
    };
    this.engine.onChapterFinish = (res) => {
      this.lastChapterResult = res;
      if (res.stars > 0) {
        this.storage.recordChapterStars(res.chapter.id, res.stars);
      }
      this.updateTitleEvoBadge();
    };
    this.engine.onBanner = (text, kind) => this.showHudBanner(text, kind);
    this.engine.onLightningFlash = () => this.triggerLightningFlash();
    this.engine.onLocalHitFlash = (kind) => this.triggerHitFlash(kind);
    this.engine.onLocalBattleFeed = (text, kind) => this.pushBattleToast(text, kind);

    const unlockOnce = () => {
      this.engine.audio.unlock();
      this.engine.audio.preloadUiSamples();
      void this.engine.audio.preloadCountdown();
      if (
        this.screens.title.classList.contains('active') ||
        this.screens.character.classList.contains('active') ||
        this.screens.track.classList.contains('active') ||
        this.screens.lobby.classList.contains('active')
      ) {
        void this.engine.audio.playBgm(60002);
      }
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce);
    window.addEventListener('keydown', unlockOnce);

    this.engine.setKeyBindings(this.settingsCtrl.keyBindings);
    this.settingsCtrl.updateControlsPill();
    this.settingsCtrl.applyTouchLayout();
    this.updateTouchVisibility();
    this.updateOrientationLock();

    document.getElementById('btn-ghost-share')!.onclick = () => void this.shareSelectedGhost();
    if (location.hash.startsWith('#ghost=')) void this.openGhostChallenge(location.hash.slice(7));
    const roomParam = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') || '');
    if (roomParam.length === 6) {
      this.openLobby(roomParam);
    } else {
      this.showScreen('title');
    }
  }

  private showScreen(name: GameScreen): void {
    const focused = document.activeElement;
    const keyboardNavigation = focused instanceof HTMLElement && focused.matches(':focus-visible') &&
      !this.screens[name].contains(focused);
    if (name === 'loading') this.growthAwarded = false;
    if (name !== 'results') this.resultsCtrl?.invalidateResultSession();
    if (name !== 'race') this.releaseRearView();
    if (name !== 'character' && name !== 'lobby' && this.engine.isShowcase) this.engine.hideShowcase();
    for (const [k, el] of Object.entries(this.screens)) {
      el.classList.toggle('active', k === name);
    }
    if (keyboardNavigation && name !== 'race') {
      this.screens[name].tabIndex = -1;
      this.screens[name].focus({ preventScroll: true });
    }
    this.updateOrientationLock();
    if (name !== 'track') this.setTrackRulesOpen(false);
    if (name === 'character') this.setCharMobileTab('drivers');
    if (name === 'lobby') {
      this.setLobbyMobileTab('players');
      this.theme.setMenuTheme('online');
    } else if (name === 'character') {
      this.theme.setMenuTheme(this.charTabEdition);
    } else if (name === 'track') {
      this.theme.setMenuTheme(this.trackCategory === 'mk1' ? 'mk1' : 'mk2');
    } else if (name === 'title') {
      this.theme.setMenuTheme(this.currentEdition);
      if (!this.thirdMenu) this.engine.scheduleShowcasePreload(this.selectedChar?.key, this.selectedCar?.key);
    }
    const needWakeLock = name === 'race' || (name === 'lobby' && this.mp.isConnected);
    this.engine.setWakeLockActive(needWakeLock);
  }

  private isMk2CharKey(key: string): boolean {
    if (key.startsWith('evo_') || ['xiaoen', 'ben', 'heidi', 'santa', 'nikola'].includes(key)) {
      return true;
    }
    const found = this.engine.loader.config.characters.find((c) => c.key === key);
    return found?.edition === 'mk2';
  }

  private charIconPath(charOrKey: CharacterInfo | string): string {
    const key = typeof charOrKey === 'string' ? charOrKey : charOrKey.key;
    const isMk2 = typeof charOrKey === 'string'
      ? this.isMk2CharKey(key)
      : (charOrKey.edition === 'mk2' || this.isMk2CharKey(key));
    return isMk2 ? `assets/ui/mk2/chars/char_${key}.png?v=5` : `assets/ui/icons/char_${key}.png`;
  }

  private charOffIconPath(c: CharacterInfo): string {
    return (c.edition === 'mk2' || this.isMk2CharKey(c.key))
      ? `assets/ui/mk2/chars/char_${c.key}.png?v=5`
      : `assets/ui/sliced/char_${c.key}_off.png`;
  }

  private charCardPath(c: CharacterInfo): string {
    return (c.edition === 'mk2' || this.isMk2CharKey(c.key))
      ? `assets/ui/mk2/chars/card_${c.key}.png`
      : `assets/ui/sliced/card_${c.key}.png`;
  }

  private trackCoverPath(track: TrackInfo): string {
    const cover = track.cover;
    const angled = cover?.startsWith('mk2/tracks/preview_');
    return `assets/ui/${angled ? track.thumb : cover ?? track.thumb}`;
  }

  private rankIconPath(rank: number, ed: GameEdition): string {
    const t: VisualTheme = this.engine.isOnline ? 'online' : ed;
    return this.theme.getRankIconPath(t, rank);
  }

  private starIconPath(ed: GameEdition): string {
    return this.theme.getStarIconPath(ed);
  }

  private getMk1MedalsSummary(): { earned: number; max: number } {
    const mk1Tracks = this.trackChoices('mk1');
    const order: Record<MedalTier, number> = { gold: 3, silver: 2, bronze: 1, none: 0 };
    let earned = 0;
    for (const t of mk1Tracks) {
      const mFwd = order[this.storage.getBestMedalForTrack(trackRecordId(t.id, false), t.medalTimes)];
      const mRev = order[this.storage.getBestMedalForTrack(trackRecordId(t.id, true), t.medalTimes)];
      earned += Math.max(mFwd, mRev);
    }
    return { earned, max: mk1Tracks.length * 3 };
  }

  private applyEdition(edition: GameEdition, persist = true): void {
    this.currentEdition = edition;
    this.theme.setEdition(edition);
    if (!this.screens || !this.screens.lobby?.classList.contains('active')) {
      this.theme.setMenuTheme(edition);
    }
    if (persist) {
      this.storage.updatePreferences({ edition });
    }

    document.getElementById('btn-edition-mk1')?.setAttribute('aria-pressed', String(!this.thirdMenu && edition === 'mk1'));
    document.getElementById('btn-edition-mk2')?.setAttribute('aria-pressed', String(!this.thirdMenu && edition === 'mk2'));

    const hero = document.getElementById('title-hero-img') as HTMLImageElement | null;
    if (hero) {
      hero.src = edition === 'mk2' ? 'assets/ui/mk2/logo_evo.png' : 'assets/ui/uigamehome_hans.png';
    }
    const chapters = document.getElementById('btn-open-chapters-title')!;
    const race = document.getElementById('btn-mode-race')!;
    chapters.querySelector('.mode-tile-footer')!.textContent = edition === 'mk1' ? '奖章巡回' : '进化剧情';
    const [mainMode, secondaryMode] = edition === 'mk1' || this.thirdMenu ? [race, chapters] : [chapters, race];
    mainMode.className = 'mode-tile';
    secondaryMode.className = 'btn-mole-pill';
    const modes = document.getElementById('title-mode-actions')!;
    if (this.thirdMenu) modes.insertBefore(race, document.getElementById('btn-mode-timing'));
    else modes.append(mainMode);
    document.getElementById('title-secondary-actions')!.prepend(secondaryMode);

    const g1 = document.getElementById('guide-img-1') as HTMLImageElement | null;
    const g2 = document.getElementById('guide-img-2') as HTMLImageElement | null;
    if (g1) {
      g1.src = edition === 'mk2' ? 'assets/ui/mk2/hud/tutorial_1.png' : 'assets/ui/settings_ControlMode_ipad_zh_hans.png';
    }
    if (g2) {
      g2.src = edition === 'mk2' ? 'assets/ui/mk2/hud/tutorial_2.png' : 'assets/ui/settings_ControlMode_ipad_zh_hans_2.png';
    }

    this.charTabEdition = edition;
    this.kartTabEdition = edition;
    if (this.trackCategory !== 'custom') this.trackCategory = edition;
    this.lobbyCharEdition = edition;
    if (this.lobbyTrackCategory !== 'custom') this.lobbyTrackCategory = edition;
    this.chaptersCtrl.chaptersTabEdition = edition;
    if (this.recordsCtrl.recordsCategory !== 'custom') this.recordsCtrl.recordsCategory = edition;

    const chars = this.engine.loader.config.characters;
    const cars = this.engine.loader.getCars();
    if ((this.selectedChar?.edition ?? 'mk1') !== edition) {
      const edChar = chars.find((c) => (c.edition ?? 'mk1') === edition);
      if (edChar) {
        this.selectedChar = edChar;
        this.storage.updatePreferences({ selectedCharId: edChar.id });
      }
    }
    if ((this.selectedCar?.edition ?? 'mk1') !== edition) {
      const charCar = cars.find((c) => c.id === this.selectedChar.carId && (c.edition ?? 'mk1') === edition);
      const edCar = charCar ?? cars.find((c) => (c.edition ?? 'mk1') === edition);
      if (edCar) {
        this.selectedCar = edCar;
        this.selectedEvoTier = edCar.tier ?? 1;
        this.storage.updatePreferences({ selectedCarId: edCar.id });
      }
    }

    this.updateTitleEvoBadge();
    if (this.uiReady) {
      this.buildCharacterGrid();
      this.refreshKartPickerForEdition();
      if (this.screens.character.classList.contains('active')) {
        this.updateCharacterPanelAndShowcase();
      }
      this.buildTrackGrid();
      this.renderLobbyCharStrip();
      this.renderLobbyTrackChoices(this.lobbyDisplayedTrackId);
    }
  }

  private applyRaceEdition(edition: GameEdition, isOnlineRace = false): void {
    this.activeRaceEdition = edition;
    const raceTheme: VisualTheme = isOnlineRace ? 'online' : edition;
    this.theme.setRaceTheme(raceTheme);
    this.hudControls.applyTheme(raceTheme);

    const loadLogo = document.getElementById('loading-logo-img') as HTMLImageElement | null;
    if (loadLogo) {
      loadLogo.src = edition === 'mk2' ? 'assets/ui/mk2/logo_evo.png' : 'assets/ui/mk1/logo_zh.png';
    }
    this.prepareCountdownSprites(isOnlineRace ? 'mk2' : edition);
  }

  private async getTrimmedCountdownUrl(
    rawUrl: string,
    crop: { minX: number; minY: number; visW: number; visH: number },
  ): Promise<string> {
    const cached = this.trimmedCountdownCache.get(rawUrl);
    if (cached) return cached;
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = rawUrl;
      await (typeof img.decode === 'function'
        ? img.decode()
        : new Promise<void>((res, rej) => {
            img.onload = () => res();
            img.onerror = () => rej(new Error('load failed'));
          }));
      const canvas = document.createElement('canvas');
      canvas.width = crop.visW;
      canvas.height = crop.visH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, crop.visW, crop.visH);
        ctx.drawImage(img, crop.minX, crop.minY, crop.visW, crop.visH, 0, 0, crop.visW, crop.visH);
        const dataUrl = canvas.toDataURL('image/png');
        this.trimmedCountdownCache.set(rawUrl, dataUrl);
        return dataUrl;
      }
    } catch {
      // Fall back to rawUrl on failure
    }
    return rawUrl;
  }

  private prepareCountdownSprites(spriteSet: 'mk1' | 'mk2'): void {
    this.preparedCountdownSet = spriteSet;
    const visualTheme: VisualTheme = spriteSet === 'mk1' ? 'mk1' : 'mk2';
    for (const phase of [3, 2, 1, 0] as const) {
      const rawUrl = this.theme.getCountdownIconPath(visualTheme, phase);
      const crop = COUNTDOWN_CROP_BOXES[spriteSet][phase];
      const el = document.getElementById(`hud-countdown-${phase}`) as HTMLImageElement | null;
      if (!el) continue;
      el.dataset.cdTheme = spriteSet;
      const cached = this.trimmedCountdownCache.get(rawUrl);
      if (cached) {
        if (el.src !== cached) el.src = cached;
        el.decode?.().catch(() => undefined);
      } else {
        if (!el.getAttribute('src')) el.src = rawUrl;
        void this.getTrimmedCountdownUrl(rawUrl, crop).then((url) => {
          if (this.preparedCountdownSet !== spriteSet) return;
          if (el.src !== url) el.src = url;
          void el.decode?.().catch(() => undefined);
        });
      }
    }
  }

  private bindTitleEvents(): void {
    const bayButton = document.getElementById('btn-edition-mk3')!;
    const selectBay = (active: boolean) => {
      this.thirdMenu = active;
      if (active) this.engine.cancelShowcasePreload();
      this.randomRace = false;
      bayButton.setAttribute('aria-pressed', String(active));
      document.body.classList.toggle('bay-third', active);
      if (active) {
        this.trackCategory = 'mk2';
        this.selectedTrack = bayTrack;
        this.applyEdition('mk2', false);
      }
    };
    bayButton.addEventListener('click', () => selectBay(true));
    document.getElementById('btn-edition-mk1')?.addEventListener('click', () => {
      selectBay(false);
      this.applyEdition('mk1', true);
    });
    document.getElementById('btn-edition-mk2')?.addEventListener('click', () => {
      selectBay(false);
      this.applyEdition('mk2', true);
    });
    const warmShowcase = () => {
      if (this.thirdMenu) return;
      this.engine.prefetchShowcaseBackdrop(this.selectedChar?.key, this.selectedCar?.key);
    };
    for (const id of ['btn-mode-prop', 'btn-mode-timing', 'btn-mode-race', 'btn-mode-practice', 'btn-mode-online']) {
      const btn = document.getElementById(id);
      btn?.addEventListener('pointerenter', warmShowcase);
      btn?.addEventListener('focus', warmShowcase);
    }
    document.getElementById('btn-mode-prop')!.addEventListener('click', () => {
      this.selectedMode = 'prop';
      this.practiceSelected = false;
      this.openCharacterSelect();
    });
    document.getElementById('btn-mode-timing')!.addEventListener('click', () => {
      this.selectedMode = 'timing';
      this.practiceSelected = false;
      this.openCharacterSelect();
    });
    document.getElementById('btn-mode-race')!.addEventListener('click', () => {
      this.selectedMode = 'race';
      this.practiceSelected = false;
      this.openCharacterSelect();
    });
    document.getElementById('btn-mode-practice')!.addEventListener('click', () => {
      this.selectedMode = 'timing';
      this.practiceSelected = true;
      this.openCharacterSelect();
    });
    document.getElementById('btn-mode-online')!.addEventListener('click', () => {
      this.openLobby();
    });
    document.getElementById('btn-open-settings-title')!.addEventListener('click', () => {
      this.openSettings();
    });
    document.getElementById('btn-title-help')!.addEventListener('click', () => {
      this.openSettings();
      const guide = this.settingsDialog.querySelector<HTMLDetailsElement>('.control-guide')!;
      guide.open = true;
      guide.querySelector('summary')?.focus();
    });
    document.getElementById('btn-open-records-title')?.addEventListener('click', () => {
      this.openRecordsModal();
    });
    document.getElementById('btn-open-chapters-title')?.addEventListener('click', () => {
      this.openChaptersModal();
    });
    document.getElementById('btn-open-career-title')?.addEventListener('click', () => {
      this.openCareerModal();
    });
  }

  private saveRaceRules(): void {
    this.storage.saveRaceRules({
      laps: this.customLaps, aiDifficulty: this.aiDifficulty,
      randomExcludeCustom: this.randomExcludeCustom, cupExcludeCustom: this.cupExcludeCustom,
    });
  }

  private bindRuleSelectors(): void {
    const spLaps = document.getElementById('sp-laps-select') as HTMLSelectElement | null;
    const spDiff = document.getElementById('sp-ai-diff-select') as HTMLSelectElement | null;
    const spMirror = document.getElementById('sp-mirror-toggle') as HTMLInputElement | null;
    const spCrazy = document.getElementById('sp-crazy-toggle') as HTMLInputElement | null;
    document.getElementById('sp-cup')?.addEventListener('change', () => this.updateTrackPreview(this.selectedTrack));

    if (spLaps) {
      spLaps.value = String(this.customLaps);
      spLaps.addEventListener('change', () => {
        this.customLaps = Math.max(1, Math.min(5, Number(spLaps.value) || 3));
        this.saveRaceRules();
        this.refreshTrackRecords();
      });
    }
    if (spDiff) {
      spDiff.value = this.aiDifficulty;
      spDiff.addEventListener('change', () => {
        this.aiDifficulty = (spDiff.value as AiDifficulty) || 'normal';
        this.saveRaceRules();
        this.updateTrackPreview(this.selectedTrack);
      });
    }
    const reverse = document.getElementById('sp-reverse-toggle') as HTMLInputElement;
    reverse.checked = this.reverseTrack;
    reverse.addEventListener('change', () => {
      this.reverseTrack = reverse.checked;
      this.buildTrackGrid();
    });
    if (spMirror) {
      spMirror.checked = this.mirrorTrack;
      spMirror.addEventListener('change', () => {
        this.mirrorTrack = spMirror.checked;
        this.refreshTrackRecords();
      });
    }
    if (spCrazy) {
      spCrazy.checked = this.crazyItems;
      document.getElementById('btn-track-item-guide')?.classList.toggle('is-crazy', this.crazyItems);
      spCrazy.addEventListener('change', () => {
        this.crazyItems = spCrazy.checked;
        document.getElementById('btn-track-item-guide')?.classList.toggle('is-crazy', this.crazyItems);
        this.updateTrackPreview(this.selectedTrack);
        if (this.itemPoolDialog?.open) this.renderItemPoolModal();
      });
    }
    document.getElementById('sp-weather')?.addEventListener('change', () => this.updateTrackPreview(this.selectedTrack));

    for (const [id, cat] of [
      ['btn-tracks-mk1', 'mk1'],
      ['btn-tracks-mk2', 'mk2'],
      ['btn-tracks-custom', 'custom'],
    ] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.trackCategory = cat;
        if (this.screens.track.classList.contains('active')) {
          this.theme.setMenuTheme(cat === 'mk1' ? 'mk1' : 'mk2');
        }
        this.buildTrackGrid();
      });
    }
    document.getElementById('btn-track-random')?.addEventListener('click', () => {
      this.randomRace = !this.randomRace;
      this.updateTrackPreview(this.selectedTrack);
    });
    for (const [id, key] of [['sp-random-exclude-custom', 'randomExcludeCustom'], ['sp-cup-exclude-custom', 'cupExcludeCustom']] as const) {
      const checkbox = document.getElementById(id) as HTMLInputElement;
      checkbox.checked = this[key];
      checkbox.addEventListener('change', () => {
        this[key] = checkbox.checked;
        this.saveRaceRules();
        this.updateTrackPreview(this.selectedTrack);
      });
    }
    document.getElementById('btn-open-records-track')?.addEventListener('click', () => {
      this.recordsCtrl.openModal('local');
    });
  }

  private isStandalonePwa(): boolean {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  }

  private isIosSafariBrowser(): boolean {
    const ua = navigator.userAgent;
    return /iPhone|iPod/i.test(ua) || (/iPad/i.test(ua) && !('requestFullscreen' in document.documentElement));
  }

  private getFullscreenElement(): Element | null {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
  }

  private updateFullscreenButtons(): void {
    const standalone = this.isStandalonePwa();
    const isFs = !!this.getFullscreenElement();
    document.querySelectorAll('.btn-fs').forEach((el) => {
      const btn = el as HTMLButtonElement;
      btn.classList.toggle('hidden', standalone);
      if (btn.id === 'btn-fs-hud') {
        btn.textContent = isFs ? '退出' : '全屏';
        btn.title = isFs ? '退出全屏' : '进入全屏';
      } else {
        btn.textContent = isFs ? '退出全屏' : '全屏';
      }
    });
  }

  private async toggleFullscreen(): Promise<void> {
    if (this.isStandalonePwa()) return;
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (this.getFullscreenElement()) {
      try {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // ignore
      }
      return;
    }

    const canNativeFs = typeof root.requestFullscreen === 'function' || typeof root.webkitRequestFullscreen === 'function';
    if (!canNativeFs || (/iPhone|iPod/i.test(navigator.userAgent) && !root.requestFullscreen)) {
      if (this.iosPwaDialog && !this.iosPwaDialog.open) {
        this.iosPwaDialog.showModal();
      }
      return;
    }

    try {
      if (root.requestFullscreen) {
        await root.requestFullscreen();
      } else if (root.webkitRequestFullscreen) {
        await root.webkitRequestFullscreen();
      }
    } catch {
      if (this.isIosSafariBrowser() && this.iosPwaDialog && !this.iosPwaDialog.open) {
        this.iosPwaDialog.showModal();
      }
    }
  }

  private bindFullscreenControls(): void {
    document.querySelectorAll('.btn-fs').forEach((el) => {
      el.addEventListener('click', () => {
        void this.toggleFullscreen();
      });
    });
    const onFsChange = () => {
      this.updateFullscreenButtons();
      this.engine.resize();
      this.settingsCtrl.applyTouchLayout();
      this.updateOrientationLock();
      this.updateTouchVisibility();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    this.updateFullscreenButtons();
  }

  private openLobby(prefillRoomCode?: string, notice?: string, isWarn = false): void {
    this.engine.hideShowcase();
    this.showScreen('lobby');
    const nickEl = document.getElementById('lobby-nickname') as HTMLInputElement;
    nickEl.value = this.nickname;
    const roomIn = document.getElementById('lobby-room-input') as HTMLInputElement;
    if (prefillRoomCode) {
      roomIn.value = normalizeRoomCode(prefillRoomCode);
    }
    const inConnectedRoom = this.mp.isConnected && !!this.mp.lobbyState;
    if (!inConnectedRoom) document.getElementById('lobby-status-badge')!.textContent = '等待连接';
    document.getElementById('lobby-entry')!.classList.toggle('hidden', inConnectedRoom);
    document.getElementById('lobby-room')!.classList.toggle('hidden', !inConnectedRoom);
    document.getElementById('lobby-entry-status')!.textContent = prefillRoomCode
      ? `已自动填入房间码 ${roomIn.value}，点击“进入房间”即可加入`
      : '';
    if (notice) {
      this.showLobbyNotice(notice, isWarn);
    } else if (!inConnectedRoom) {
      document.getElementById('lobby-notice')!.classList.add('hidden');
    }
    if (inConnectedRoom && this.mp.lobbyState) {
      this.renderLobbyState(this.mp.lobbyState);
      this.startIcePolling();
    } else {
      this.stopIcePolling();
    }
  }

  private showLobbyNotice(text: string, isWarn = false): void {
    if (isWarn) void this.engine.audio.playSfx('ui-error', 0.65);
    const el = document.getElementById('lobby-notice')!;
    el.textContent = text;
    el.classList.remove('hidden', 'warn');
    if (isWarn) el.classList.add('warn');
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      el.classList.add('hidden');
    }, 5500);
  }

  private showLobbyCopyValue(label: string, value: string, returnTo: string): void {
    this.showLobbyNotice(`${label} · 请手动复制`);
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    const notice = document.getElementById('lobby-notice')!;
    const field = document.createElement('input');
    field.className = 'lobby-input';
    field.value = value;
    field.readOnly = true;
    field.setAttribute('aria-label', label);
    field.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        notice.classList.add('hidden');
        event.stopPropagation();
        document.getElementById(returnTo)?.focus();
      }
    });
    notice.append(field);
    field.focus();
    field.select();
  }

  private formatIceLabel(st: IceConnectionStatus): string {
    const modeLabel =
      st.mode === 'turn_relay' ? 'TURN中继' : st.mode === 'stun' ? 'STUN穿透' : st.mode === 'direct' ? '直连' : '检测中';
    return st.rttMs !== null ? `${modeLabel} · ${st.rttMs}ms` : modeLabel;
  }

  private applyIceBadge(el: HTMLElement | null, st: IceConnectionStatus): void {
    if (!el) return;
    el.classList.toggle('hidden', !this.mp.isConnected);
    if (!this.mp.isConnected) return;
    el.textContent = this.formatIceLabel(st);
    el.classList.remove('direct', 'stun', 'turn_relay');
    if (st.mode !== 'unknown') el.classList.add(st.mode);
  }

  private startIcePolling(): void {
    if (this.icePollTimer !== null) return;
    const poll = () => {
      if (!this.mp.isConnected) {
        this.applyIceBadge(document.getElementById('lobby-ice-badge'), { mode: 'unknown', rttMs: null, candidateType: '' });
        this.applyIceBadge(document.getElementById('hud-ice-badge'), { mode: 'unknown', rttMs: null, candidateType: '' });
        return;
      }
      void this.mp.getIceDiagnostics().then((st) => {
        this.applyIceBadge(document.getElementById('lobby-ice-badge'), st);
        this.applyIceBadge(document.getElementById('hud-ice-badge'), st);
      });
    };
    poll();
    this.icePollTimer = window.setInterval(poll, 2500);
  }

  private stopIcePolling(): void {
    if (this.icePollTimer !== null) {
      window.clearInterval(this.icePollTimer);
      this.icePollTimer = null;
    }
    document.getElementById('lobby-ice-badge')?.classList.add('hidden');
    document.getElementById('hud-ice-badge')?.classList.add('hidden');
  }

  private renderLobbyCharStrip(): void {
    const charStrip = document.getElementById('lobby-char-strip');
    if (!charStrip) return;
    document.getElementById('btn-lobby-ed-mk1')?.setAttribute('aria-pressed', String(this.lobbyCharEdition === 'mk1'));
    document.getElementById('btn-lobby-ed-mk2')?.setAttribute('aria-pressed', String(this.lobbyCharEdition === 'mk2'));
    charStrip.classList.toggle('lobby-char-strip-mk2', this.lobbyCharEdition === 'mk2');
    charStrip.innerHTML = '';
    const chars = this.engine.loader.config.characters.filter((c) => (c.edition ?? 'mk1') === this.lobbyCharEdition);
    const me = this.mp.lobbyState?.players.find((p) => p.peerId === this.mp.localPeerId);
    const activeCharId = me?.charId ?? this.selectedChar.id;
    for (const c of chars) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSel = c.id === activeCharId;
      btn.className = `lobby-char-chip${isSel ? ' selected' : ''}`;
      btn.dataset.id = String(c.id);
      btn.dataset.key = c.key;
      btn.title = `${c.name} · ${c.carName}`;
      btn.innerHTML = `<img src="${isSel ? this.charIconPath(c) : this.charOffIconPath(c)}" alt="${c.name}" /><span>${c.name}</span>`;
      btn.addEventListener('click', () => {
        void this.engine.audio.playSelectVoice(c.id, c.selectSound, c.voices, 0.78);
        this.selectedChar = c;
        this.storage.updatePreferences({ selectedCharId: c.id });
        this.mp.updateLocalPlayer({ charId: c.id, carId: this.selectedCar.id, carLevel: this.kartLevel(this.selectedCar), accessories: this.selectedAccessories });
      });
      charStrip.appendChild(btn);
    }
  }

  private initLobbyUi(): void {
    const trackSelect = document.getElementById('lobby-track-select') as HTMLSelectElement;
    this.renderLobbyTrackChoices();

    const lobbyKartSelect = document.getElementById('lobby-kart-select') as HTMLSelectElement | null;
    if (lobbyKartSelect) {
      this.populateDeduplicatedCarSelect(lobbyKartSelect, this.lobbyCharEdition);
      const gk = this.carGroupKey(this.selectedCar);
      if ([...lobbyKartSelect.options].some((o) => o.value === gk)) {
        lobbyKartSelect.value = gk;
      }
      lobbyKartSelect.addEventListener('change', () => {
        const picked = this.resolveCarForGroup(lobbyKartSelect.value, this.selectedEvoTier, this.lobbyCharEdition);
        if (picked) {
          this.selectedEvoTier = picked.tier ?? this.selectedEvoTier;
          this.selectCar(picked);
          this.mp.updateLocalPlayer({ carId: picked.id, carLevel: this.kartLevel(picked), accessories: this.selectedAccessories });
        }
      });
    }

    for (const [id, ed] of [['btn-lobby-ed-mk1', 'mk1'], ['btn-lobby-ed-mk2', 'mk2']] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.lobbyCharEdition = ed;
        this.renderLobbyCharStrip();
        if (lobbyKartSelect) {
          this.populateDeduplicatedCarSelect(lobbyKartSelect, ed);
          const gk = this.carGroupKey(this.selectedCar);
          if ([...lobbyKartSelect.options].some((o) => o.value === gk)) {
            lobbyKartSelect.value = gk;
          }
        }
      });
    }

    this.renderLobbyCharStrip();

    document.querySelectorAll('#lobby-emote-bar .btn-emote').forEach((el) => {
      el.addEventListener('click', () => {
        const text = (el as HTMLElement).dataset.emote;
        if (text) {
          this.mp.sendLobbyEmote(text);
        }
      });
    });

    const nickEl = document.getElementById('lobby-nickname') as HTMLInputElement;
    nickEl.value = this.nickname;
    nickEl.addEventListener('input', () => {
      const val = nickEl.value.trim();
      if (val) {
        this.nickname = val.slice(0, 14);
        this.storage.saveNickname(this.nickname);
      }
    });

    const roomIn = document.getElementById('lobby-room-input') as HTMLInputElement;
    roomIn.addEventListener('input', () => {
      roomIn.value = normalizeRoomCode(roomIn.value);
      if (roomIn.hasAttribute('aria-invalid')) {
        roomIn.removeAttribute('aria-invalid');
        document.getElementById('lobby-entry-status')!.textContent = '';
      }
    });
    const fillCode = (value: string) => {
      let raw = value.trim();
      try { raw = new URL(raw, window.location.href).searchParams.get('room') ?? raw; } catch { /* use the typed code */ }
      if (!/^[a-z0-9]{6}$/i.test(raw)) return false;
      roomIn.value = normalizeRoomCode(raw);
      roomIn.removeAttribute('aria-invalid');
      roomIn.focus();
      return true;
    };
    roomIn.addEventListener('paste', event => {
      if (fillCode(event.clipboardData?.getData('text') ?? '')) event.preventDefault();
    });
    document.getElementById('btn-paste-room')!.onclick = async () => {
      const status = document.getElementById('lobby-entry-status')!;
      try {
        status.textContent = fillCode(await navigator.clipboard.readText()) ? '已填入房间码' : '剪贴板里没有有效的房间码或邀请链接';
      } catch {
        roomIn.focus();
        status.textContent = '请直接在输入框粘贴房间码或邀请链接';
      }
    };

    document.getElementById('btn-lobby-back')!.addEventListener('click', () => {
      if (this.mp.isConnected) {
        this.mp.leaveRoom(true);
      }
      this.cupState = null;
      this.stopIcePolling();
      this.showScreen('title');
    });

    document.getElementById('btn-create-room')!.addEventListener('click', () => {
      void this.handleCreateRoom();
    });
    document.getElementById('lobby-join-form')!.addEventListener('submit', event => {
      event.preventDefault();
      void this.handleJoinRoom();
    });

    document.getElementById('btn-copy-code')!.addEventListener('click', async () => {
      const code = this.mp.roomCode;
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code);
        this.showLobbyNotice(`已复制房间码：${code}`);
      } catch {
        this.showLobbyCopyValue('房间码', code, 'btn-copy-code');
      }
    });

    document.getElementById('btn-copy-link')!.addEventListener('click', async () => {
      if (!this.mp.roomCode) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${this.mp.roomCode}`;
      try {
        await navigator.clipboard.writeText(url);
        this.showLobbyNotice('已复制邀请链接，好友打开即可加入');
      } catch {
        this.showLobbyCopyValue('邀请链接', url, 'btn-copy-link');
      }
    });

    trackSelect.addEventListener('change', () => {
      if (this.mp.isHost && trackSelect.value) {
        this.mp.updateHostSettings({ trackId: trackSelect.value, randomRace: false });
      }
    });

    for (const [id, cat] of [
      ['btn-lobby-tracks-mk1', 'mk1'],
      ['btn-lobby-tracks-mk2', 'mk2'],
      ['btn-lobby-tracks-custom', 'custom'],
    ] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        if (!this.mp.isHost) return;
        this.lobbyTrackCategory = cat;
        this.renderLobbyTrackChoices(this.lobbyDisplayedTrackId);
      });
    }
    document.getElementById('btn-lobby-random')?.addEventListener('click', () => {
      if (!this.mp.isHost) return;
      this.mp.updateHostSettings({ randomRace: !this.mp.lobbyState?.randomRace });
    });
    const weatherToggle = document.getElementById('lobby-weather') as HTMLInputElement;
    weatherToggle.addEventListener('change', () => {
      if (this.mp.isHost && !this.mp.lobbyState?.inRace) this.mp.updateHostSettings({ randomWeather: weatherToggle.checked });
    });
    for (const [id, key] of [['lobby-random-exclude-custom', 'randomExcludeCustom'], ['lobby-cup-exclude-custom', 'cupExcludeCustom']] as const) {
      const checkbox = document.getElementById(id) as HTMLInputElement;
      checkbox.addEventListener('change', () => {
        if (this.mp.isHost && !this.mp.lobbyState?.inRace) this.mp.updateHostSettings({ [key]: checkbox.checked });
      });
    }

    const modeSelect = document.getElementById('lobby-mode-select') as HTMLSelectElement;
    modeSelect.addEventListener('change', () => {
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ mode: modeSelect.value as RaceMode });
      }
    });

    const cupSelect = document.getElementById('lobby-cup-select') as HTMLSelectElement | null;
    cupSelect?.addEventListener('change', () => {
      if (this.mp.isHost) {
        const val = Number(cupSelect.value);
        const cupRaces: 0 | 3 | 4 = val === 3 ? 3 : val === 4 ? 4 : 0;
        this.mp.updateHostSettings({ cupRaces, cupRaceIndex: 0, cupScores: {}, cupRounds: [] });
      }
    });

    const lapsSelect = document.getElementById('lobby-laps-select') as HTMLSelectElement;
    lapsSelect.value = String(this.customLaps);
    lapsSelect.addEventListener('change', () => {
      const laps = Math.max(1, Math.min(5, Number(lapsSelect.value) || 3));
      this.customLaps = laps;
      this.saveRaceRules();
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ laps });
      }
    });

    const aiDiffSelect = document.getElementById('lobby-ai-diff-select') as HTMLSelectElement;
    aiDiffSelect.value = this.aiDifficulty;
    aiDiffSelect.addEventListener('change', () => {
      const aiDifficulty = (aiDiffSelect.value as AiDifficulty) || 'normal';
      this.aiDifficulty = aiDifficulty;
      this.saveRaceRules();
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ aiDifficulty });
      }
    });

    const mirrorToggle = document.getElementById('lobby-mirror-toggle') as HTMLInputElement | null;
    const reverseToggle = document.getElementById('lobby-reverse-toggle') as HTMLInputElement;
    reverseToggle.addEventListener('change', () => {
      if (this.mp.isHost) this.mp.updateHostSettings({ reverseTrack: reverseToggle.checked });
    });
    mirrorToggle?.addEventListener('change', () => {
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ mirrorTrack: mirrorToggle.checked });
      }
    });

    const crazyToggle = document.getElementById('lobby-crazy-toggle') as HTMLInputElement | null;
    crazyToggle?.addEventListener('change', () => {
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ crazyItems: crazyToggle.checked });
      }
    });

    const capacitySelect = document.getElementById('lobby-capacity-select') as HTMLSelectElement;
    capacitySelect.addEventListener('change', () => {
      if (this.mp.isHost) this.mp.updateHostSettings({ raceCapacity: raceCapacity(Number(capacitySelect.value)) });
    });
    const aiCheck = document.getElementById('lobby-ai-fill') as HTMLInputElement;
    aiCheck.addEventListener('change', () => {
      if (this.mp.isHost) {
        this.mp.updateHostSettings({ fillWithAi: aiCheck.checked });
      }
    });

    document.getElementById('btn-lobby-ready')!.addEventListener('click', () => {
      const me = this.mp.lobbyState?.players.find((p) => p.peerId === this.mp.localPeerId);
      if (!me || me.isHost) return;
      this.mp.updateLocalPlayer({ ready: !me.ready });
    });

    document.getElementById('btn-lobby-start')!.addEventListener('click', () => {
      if (!this.mp.isHost || !this.mp.lobbyState || this.checkingHostTrack) return;
      const st = this.mp.lobbyState;
      const cupTotal = st.cupRaces === 3 || st.cupRaces === 4 ? st.cupRaces : 0;
      if (cupTotal === 3 || cupTotal === 4) {
        const order = drawCupTracks(trackDrawPool(this.engine.loader.config.tracks, st.cupExcludeCustom), cupTotal).map(track => track.id);
        this.cupState = {
          enabled: true,
          totalRaces: cupTotal,
          currentRaceIndex: 0,
          trackOrder: order,
          scores: {},
        };
        this.mp.updateHostSettings({ cupRaceIndex: 0, cupScores: {}, cupRounds: [] });
        void this.startOnlineHostRaceFromLobby(st, order[0], 0);
      } else {
        this.cupState = null;
        const trackId = st.randomRace ? drawTrack(trackDrawPool(this.engine.loader.config.tracks, st.randomExcludeCustom)).id : st.trackId;
        void this.startOnlineHostRaceFromLobby(st, trackId);
      }
    });

    document.getElementById('btn-lobby-leave')!.addEventListener('click', () => {
      this.mp.leaveRoom(true);
      this.cupState = null;
      this.stopIcePolling();
      this.openLobby(undefined, '已离开联机房间');
    });
  }

  private async startOnlineHostRaceFromLobby(st: LobbyState, trackId: string, cupRaceIndex?: number): Promise<void> {
    if (this.checkingHostTrack) return;
    this.checkingHostTrack = true;
    const startButton = document.getElementById('btn-lobby-start') as HTMLButtonElement;
    startButton.disabled = true;
    startButton.setAttribute('aria-busy', 'true');
    document.getElementById('lobby-wait-hint')!.textContent = '正在核对赛道版本…';
    const reverse = !!st.reverseTrack, mirror = !!st.mirrorTrack;
    const difficulty = st.randomRace ? drawDifficulty() : st.aiDifficulty || this.aiDifficulty;
    const laps = st.randomRace || cupRaceIndex !== undefined ? drawLaps(trackId) : raceLaps(trackId, st.laps || this.customLaps);
    let trackVersion: string;
    try {
      trackVersion = await this.engine.loader.getRaceTrackVersion(trackId, reverse, mirror);
    } catch (error) {
      console.error('Could not verify host race track', error);
      this.showLobbyNotice('无法读取赛道版本，请检查连接后再试。', true);
      return;
    } finally {
      this.checkingHostTrack = false;
      startButton.removeAttribute('aria-busy');
      if (this.mp.lobbyState && this.screens.lobby.classList.contains('active')) {
        this.renderLobbyState(this.mp.lobbyState);
      }
    }
    if (!this.mp.isHost || this.mp.roomCode !== st.roomCode) return;
    const slots: NetRaceSlot[] = [];
    const capacity = raceCapacity(st.raceCapacity);
    for (const p of st.players) {
      if (p.spectating) continue;
      if (slots.length >= capacity) break;
      slots.push({
        slotIndex: slots.length,
        controlType: 'human',
        peerId: p.peerId,
        nickname: p.nickname,
        charId: p.charId,
        carId: p.carId,
        livery: p.livery,
        accessories: p.accessories,
        carLevel: p.carLevel,
      });
    }
    if (st.fillWithAi) {
      const ai = drawAiRoster(this.engine.loader.config.characters, this.engine.loader.getCars(),
        capacity - slots.length, difficulty, new Set(slots.map(slot => slot.charId)), this.previousOnlineAi);
      this.previousOnlineAi = new Set(ai.map(entry => entry.character.id));
      for (const [index, { character, car, level, accessories }] of ai.entries()) {
        slots.push({
          slotIndex: slots.length,
          controlType: 'ai',
          peerId: null,
          nickname: cupRaceIndex === undefined ? `${character.name} (AI)` : `AI ${index + 1}`,
          charId: character.id,
          carId: car.id,
          carLevel: level,
          accessories,
        });
      }
    }
    const payload: NetRacePreparePayload = {
      trackId,
      trackVersion,
      mode: st.mode,
      laps,
      aiDifficulty: difficulty,
      reverseTrack: reverse,
      mirrorTrack: mirror,
      crazyItems: !!st.crazyItems,
      weatherSeed: st.randomWeather ? Math.floor(Math.random() * 0x100000000) : undefined,
      cupRaces: st.cupRaces ?? 0,
      cupRaceIndex,
      slots: shuffled(slots).map((slot, slotIndex) => ({ ...slot, slotIndex })),
      cupTrackOrder: cupRaceIndex === undefined ? undefined : this.cupState?.trackOrder,
    };
    this.mp.startOnlineMatch(payload);
  }

  private setLobbyEntryPending(pending: boolean): void {
    this.lobbyEntryPending = pending;
    for (const id of ['btn-create-room', 'btn-join-room', 'btn-lobby-back']) {
      (document.getElementById(id) as HTMLButtonElement).disabled = pending;
    }
    if (pending || !this.mp.isConnected) {
      document.getElementById('lobby-status-badge')!.textContent = pending ? '连接中' : '等待连接';
    }
  }

  private async handleCreateRoom(): Promise<void> {
    if (this.lobbyEntryPending) return;
    const statusEl = document.getElementById('lobby-entry-status')!;
    const nick = ((document.getElementById('lobby-nickname') as HTMLInputElement).value || this.nickname).trim();
    if (nick) {
      this.nickname = nick.slice(0, 14);
      this.storage.saveNickname(this.nickname);
    }
    this.setLobbyEntryPending(true);
    statusEl.textContent = '正在建立 WebRTC 主机并生成房间码...';
    try {
      await this.mp.createRoom(
        this.nickname,
        this.selectedChar.id,
        this.selectedTrack.id,
        this.selectedMode,
        true,
        this.customLaps,
        this.aiDifficulty,
        this.selectedCar.id,
        { reverseTrack: this.reverseTrack, mirrorTrack: this.mirrorTrack, crazyItems: this.crazyItems, cupRaces: 0 },
      );
      this.mp.updateLocalPlayer({ livery: this.storage.getPreferences().livery, accessories: this.selectedAccessories, carLevel: this.kartLevel(this.selectedCar) });
      statusEl.textContent = '';
      this.startIcePolling();
      this.engine.setWakeLockActive(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '创建房间失败，请重试';
      statusEl.textContent = msg;
      this.showLobbyNotice(msg, true);
    } finally {
      this.setLobbyEntryPending(false);
    }
  }

  private async handleJoinRoom(): Promise<void> {
    if (this.lobbyEntryPending) return;
    const statusEl = document.getElementById('lobby-entry-status')!;
    const roomInput = document.getElementById('lobby-room-input') as HTMLInputElement;
    const code = normalizeRoomCode(roomInput.value);
    if (code.length !== 6) {
      statusEl.textContent = code ? '请输入完整的 6 位房间码' : '请输入房间码';
      roomInput.setAttribute('aria-invalid', 'true');
      roomInput.focus();
      return;
    }
    const nick = ((document.getElementById('lobby-nickname') as HTMLInputElement).value || this.nickname).trim();
    if (nick) {
      this.nickname = nick.slice(0, 14);
      this.storage.saveNickname(this.nickname);
    }
    this.setLobbyEntryPending(true);
    statusEl.textContent = `正在连接房间 ${code}...`;
    try {
      await this.mp.joinRoom(code, this.nickname, this.selectedChar.id, this.selectedCar.id);
      this.mp.updateLocalPlayer({ livery: this.storage.getPreferences().livery, accessories: this.selectedAccessories, carLevel: this.kartLevel(this.selectedCar) });
      statusEl.textContent = '';
      this.startIcePolling();
      this.engine.setWakeLockActive(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加入房间失败';
      statusEl.textContent = msg;
      this.showLobbyNotice(msg, true);
    } finally {
      this.setLobbyEntryPending(false);
    }
  }

  private bindMultiplayerEvents(): void {
    this.mp.onStatusChange = (text) => {
      document.getElementById('lobby-entry-status')!.textContent = text;
      if (!this.mp.isConnected && this.screens.lobby.classList.contains('active') &&
        !document.getElementById('lobby-room')!.classList.contains('hidden')) {
        document.getElementById('lobby-status-badge')!.textContent = '正在连接房间';
      }
    };
    this.mp.onError = (reason) => {
      this.showLobbyNotice(reason, true);
    };
    this.mp.onKicked = (reason) => {
      this.showLobbyNotice(reason, true);
    };
    this.mp.onHostTransferred = (_newHostId, isLocalHost) => {
      this.showLobbyNotice(isLocalHost ? '你已成为新房主！' : '房主已移交，已重连到新房主');
      if (this.mp.lobbyState) {
        this.renderLobbyState(this.mp.lobbyState);
      }
    };
    this.mp.onBattleFeed = (text, kind) => {
      this.pushBattleToast(text, kind);
    };
    this.mp.onReconnecting = (attempt, maxAttempts) => {
      const message = `正在重连 (${attempt}/${maxAttempts})…`;
      if (this.screens.lobby.classList.contains('active')) this.showLobbyNotice(message, true);
      else this.pushBattleToast(message, 'cup');
    };
    this.mp.onReconnected = () => {
      if (this.screens.lobby.classList.contains('active')) this.showLobbyNotice('已重新连接房间');
      else this.pushBattleToast('重连成功，正在恢复比赛！', 'cup');
    };
    this.mp.onPlayerRejoin = (newPeerId, slotIndex, oldPeerId) => {
      this.engine.handlePlayerRejoin(newPeerId, slotIndex, oldPeerId);
    };
    this.mp.onLobbyUpdate = (state) => {
      const entry = document.getElementById('lobby-entry')!;
      if (!entry.classList.contains('hidden')) {
        const notice = document.getElementById('lobby-notice')!;
        if (notice.classList.contains('warn')) notice.classList.add('hidden');
      }
      entry.classList.add('hidden');
      document.getElementById('lobby-room')!.classList.remove('hidden');
      this.renderLobbyState(state);
    };
    this.mp.onPingUpdate = (ms) => {
      const badge = document.getElementById('lobby-status-badge');
      if (badge && !this.mp.isHost && this.mp.isConnected) badge.title = `延迟 ${ms} ms`;
    };
    this.mp.getLiveRaceSnapshot = () => this.engine.getLiveRaceSnapshot();
    this.mp.onRacePrepare = (payload) => {
      void this.launchOnlineRace(payload);
    };
    this.mp.onRaceSpectate = (msg) => {
      void this.launchSpectatorRace(msg);
    };
    this.mp.onAllGuestsLoaded = () => {
      if (this.mp.isHost) {
        this.mp.broadcastRaceGo(Date.now() + (ONLINE_INTRO_SECONDS + ONLINE_COUNTDOWN_SECONDS) * 1000, 0);
      }
    };
    this.mp.onRaceGo = (startAtHostMs, volcanoClock) => {
      if (!this.engine.isRacing) {
        this.pendingRaceGo = { startAtHostMs, volcanoClock };
        return;
      }
      this.pendingRaceGo = null;
      this.engine.beginSyncedCountdown(startAtHostMs, volcanoClock);
      this.showScreen('race');
      this.updateTouchVisibility();
    };
    this.mp.onGuestKartState = (peerId, state) => {
      this.engine.applyGuestKartState(peerId, state);
    };
    this.mp.onWorldSnapshot = (msg) => {
      this.engine.applyWorldSnapshot(msg);
    };
    this.mp.onItemUseReq = (peerId, kartId, throwForward, action) => {
      this.engine.handleRemoteItemUseRequest(peerId, kartId, throwForward, action);
    };
    this.mp.onItemEffect = (effect) => {
      this.engine.applyItemEffect(effect);
    };
    this.mp.onPeerDisconnected = (peerId) => {
      if (this.engine.isRacing) {
        this.engine.convertRemotePeerToAi(peerId);
      }
    };
    this.mp.onGuestReturnToLobby = (peerId) => {
      if (this.engine.isRacing) {
        this.engine.convertRemotePeerToAi(peerId);
      }
    };
    this.mp.onRaceResults = (results, raceEnded) => {
      if (raceEnded && this.engine.isRacing && !this.engine.isFinished) {
        this.engine.finishFromRemote(results);
        this.showResults(results);
        return;
      }
      if (this.engine.isFinished || this.screens.results.classList.contains('active')) {
        this.renderResultsRows(results);
      }
    };
    this.mp.onReturnLobby = (reason) => {
      this.pendingRaceGo = null;
      if (this.pauseDialog.open) this.pauseDialog.close();
      if (this.settingsDialog.open) this.settingsDialog.close();
      this.engine.cleanupRace();
      this.clearMinimapHud();
      this.openLobby(undefined, reason, Boolean(reason));
      void this.engine.audio.playBgm(60002);
    };
    this.mp.onHostDisconnected = (reason) => {
      if (this.pauseDialog.open) this.pauseDialog.close();
      if (this.settingsDialog.open) this.settingsDialog.close();
      this.engine.cleanupRace();
      this.clearMinimapHud();
      this.cupState = null;
      this.stopIcePolling();
      this.openLobby(undefined, reason, true);
      void this.engine.audio.playBgm(60002);
    };
  }

  private lastLobbyListKey = '';
  private renderLobbyState(state: LobbyState): void {
    document.getElementById('lobby-code-display')!.textContent = state.roomCode;
    const badge = document.getElementById('lobby-status-badge')!;
    const capacity = raceCapacity(state.raceCapacity);
    const racers = state.players.filter(player => !player.spectating).length;
    const ready = state.players.filter(player => !player.spectating && (player.ready || player.isHost)).length;
    const seats = state.fillWithAi ? Math.max(0, capacity - racers) : 0;
    document.getElementById('lobby-room-summary')!.textContent =
      `车位 ${racers}/${capacity} · 真人就绪 ${ready}/${racers} · AI 补位 ${seats} · 观战 ${state.players.length - racers}`;
    badge.textContent = this.mp.isHost ? '房主 · 已连接' : '已连接';

    const list = document.getElementById('lobby-player-list')!;
    if (!list.dataset.delegated) {
      list.dataset.delegated = '1';
      list.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('.lp-act-btn');
        if (!btn) return;
        if (btn.dataset.kick) this.mp.kickPlayer(btn.dataset.kick);
        else if (btn.dataset.transfer) void this.mp.transferHost(btn.dataset.transfer);
      });
    }
    const chars = this.engine.loader.config.characters;
    const cars = this.engine.loader.getCars();
    const listKey = `${capacity}:${state.fillWithAi ? 1 : 0}:${state.inRace ? 1 : 0}:${this.mp.isHost ? 1 : 0}:${this.mp.localPeerId}|` +
      state.players.map(p => `${p.peerId}:${p.nickname}:${p.charId}:${p.carId}:${p.isHost}:${p.spectating}:${p.ready}:${p.pingMs}:${p.quickEmote?.text ?? ''}`).join(';');
    if (listKey !== this.lastLobbyListKey) {
      this.lastLobbyListKey = listKey;
      const focused = document.activeElement instanceof HTMLElement && list.contains(document.activeElement)
        ? document.activeElement.dataset : undefined;
      const participants = state.players.filter(player => !player.spectating);
      const viewers = state.players.filter(player => player.spectating);
      const rows = document.createDocumentFragment();
      const positions = Array.from({ length: Math.max(capacity, participants.length) }, (_, index) => participants[index]);
      for (const [slot, p] of [...positions, ...viewers].entries()) {
        const row = document.createElement('div');
        if (p) {
          const c = chars.find((ch) => ch.id === p.charId) ?? chars[0];
          const car = cars.find((x) => x.id === p.carId) ?? cars.find((x) => x.id === c.carId) ?? cars[0];
          const isMe = p.peerId === this.mp.localPeerId;
          row.className = `lobby-player-row${isMe ? ' is-me' : ''}${p.spectating ? ' spectator' : ''}`;
          const roleTag = p.isHost ? '<span class="lp-tag host">房主</span>' :
            p.spectating ? '' : '<span class="lp-tag">真人</span>';
          const emoteHtml = p.quickEmote
            ? `<span class="lp-emote-bubble">${escapeHtml(p.quickEmote.text)}</span>`
            : '';
          const stateTag = p.isHost
            ? '<span class="lp-ready ok">房主就绪</span>'
            : p.spectating
              ? '<span class="lp-ready spec">观战中</span>'
              : p.ready
                ? '<span class="lp-ready ok">已准备</span>'
                : '<span class="lp-ready">未准备</span>';
          const pingText = p.isHost ? '主机' : `${p.pingMs > 0 ? p.pingMs : '--'} ms`;
          const hostActions =
            this.mp.isHost && !p.isHost
              ? `${!state.inRace ? `<button type="button" class="lp-act-btn transfer" data-transfer="${escapeHtml(p.peerId)}">移交</button>` : ''}<button type="button" class="lp-act-btn kick" data-kick="${escapeHtml(p.peerId)}">踢出</button>`
              : '';

          row.innerHTML = `
            <img class="lp-portrait" src="${this.charIconPath(c)}" alt="${escapeHtml(c.name)}" />
            <div class="lp-info">
              <div class="lp-name">${escapeHtml(p.nickname)}${isMe ? ' (你)' : ''} ${roleTag}${emoteHtml}</div>
              <div class="lp-sub">${escapeHtml(c.name)} · ${escapeHtml(car.name)}</div>
            </div>
            <div class="lp-meta">
              ${hostActions}
              <span class="lp-ping">${pingText}</span>
              ${stateTag}
            </div>
          `;
        } else {
          row.className = 'lobby-player-row empty';
          row.innerHTML = `
            <div class="lp-empty-dot">${String(slot + 1).padStart(2, '0')}</div>
            <div class="lp-info">
              <div class="lp-name">${state.fillWithAi ? 'AI 车手补位' : '空余车位'}</div>
            </div>
          `;
        }
        rows.appendChild(row);
      }
      list.replaceChildren(rows);
      if (focused && (focused.kick || focused.transfer)) {
        [...list.querySelectorAll<HTMLButtonElement>('.lp-act-btn')].find(button =>
          focused.kick ? button.dataset.kick === focused.kick : button.dataset.transfer === focused.transfer
        )?.focus({ preventScroll: true });
      }
    }

    const me = state.players.find((p) => p.peerId === this.mp.localPeerId);
    document.querySelectorAll('.lobby-char-chip').forEach((el) => {
      const cel = el as HTMLElement;
      const isSel = me ? cel.dataset.id === String(me.charId) : false;
      cel.classList.toggle('selected', isSel);
      cel.setAttribute('aria-pressed', String(isSel));
      const img = cel.querySelector('img') as HTMLImageElement | null;
      const ck = cel.dataset.key;
      const chObj = ck ? chars.find((ch) => ch.key === ck) : undefined;
      if (img && ck) {
        const source = isSel ? this.charIconPath(chObj ?? ck) : (chObj ? this.charOffIconPath(chObj) : `assets/ui/sliced/char_${ck}_off.png`);
        if (img.getAttribute('src') !== source) img.src = source;
      }
    });

    const meCar = (me?.carId ? cars.find(candidate => candidate.id === me.carId) : undefined) ?? this.selectedCar;
    document.getElementById('lobby-kart-configuration')!.textContent =
      `${this.carBaseName(meCar)} · ${meCar.evo ? `出赛阶段 Lv.${meCar.tier ?? 1} · ` : ''}养成 Lv.${me?.carLevel ?? this.kartLevel(meCar)}`;
    const lobbyKartSelect = document.getElementById('lobby-kart-select') as HTMLSelectElement | null;
    if (lobbyKartSelect) {
      const gk = this.carGroupKey(meCar);
      if ([...lobbyKartSelect.options].some((o) => o.value === gk)) {
        lobbyKartSelect.value = gk;
      }
    }
    this.renderExternalTierBar(document.getElementById('lobby-evo-tiers'), meCar, (picked) => {
      this.selectedEvoTier = picked.tier ?? this.selectedEvoTier;
      this.selectCar(picked);
      this.mp.updateLocalPlayer({ carId: picked.id, carLevel: this.kartLevel(picked), accessories: this.selectedAccessories });
    });
    if (me && !this.engine.isRacing && this.screens.lobby.classList.contains('active')) {
      const viewport = document.getElementById('lobby-driver-preview')!;
      if (viewport.getClientRects().length > 0) {
        const driver = chars.find(char => char.id === me.charId) ?? this.selectedChar;
        void this.engine.showShowcaseCharacter(driver, meCar, me.livery, viewport, {
          worldBackdrop: true,
          fullScreen: false,
        });
      } else if (this.engine.isShowcase) {
        this.engine.hideShowcase();
      }
    }

    const track = this.engine.loader.config.tracks.find((t) => t.id === state.trackId) ?? this.engine.loader.config.tracks[0];
    this.selectedTrack = track;
    this.selectedMode = state.mode;
    const mystery = !state.inRace && (!!state.randomRace || !!state.cupRaces);
    const excludeCustom = state.cupRaces ? state.cupExcludeCustom : state.randomExcludeCustom;
    const difficulty = state.randomRace ? 'AI 难度抽签' : `AI ${AI_DIFFICULTY_LABELS[state.aiDifficulty || 'normal']}`;
    const mode = { prop: '道具赛', race: '普通竞速', timing: '计时赛' }[state.mode];
    document.getElementById('lobby-rule-readout')!.textContent = state.inRace ? `${track.name} · 比赛进行中` : [
      mode,
      state.cupRaces ? `${state.cupRaces} 站杯赛` : '单场',
      mystery ? '开赛时抽取赛道与圈数' : `${track.name} · 本场 ${raceLaps(track.id, state.laps || 3)} 圈`,
      mystery && excludeCustom ? '仅抽取一代和二代赛道' : '',
      difficulty,
      state.reverseTrack ? '反向' : '正向',
      state.mirrorTrack ? '镜像' : '',
      state.mode === 'prop' && state.crazyItems ? '疯狂道具' : '',
      state.randomWeather ? '随机天气' : '',
    ].filter(Boolean).join(' · ');
    const trackSelect = document.getElementById('lobby-track-select') as HTMLSelectElement;
    if (this.lobbyDisplayedTrackId !== track.id) {
      this.lobbyDisplayedTrackId = track.id;
      this.lobbyTrackCategory = track.custom ? 'custom' : track.edition === 'mk1' ? 'mk1' : 'mk2';
      this.renderLobbyTrackChoices(track.id);
    }
    if (mystery) {
      const prompt = [...trackSelect.options].find(option => option.value === '') ?? new Option('待抽取赛道', '');
      prompt.text = '待抽取赛道';
      prompt.disabled = true;
      if (!prompt.parentElement) trackSelect.prepend(prompt);
      trackSelect.value = '';
    } else if (trackSelect.value === '' && [...trackSelect.options].some(option => option.value === track.id)) {
      trackSelect.value = track.id;
    }
    trackSelect.disabled = !this.mp.isHost || !!state.cupRaces;
    const trackThumb = document.getElementById('lobby-track-thumb') as HTMLImageElement;
    if (!mystery) {
      const source = this.trackCoverPath(track);
      if (trackThumb.getAttribute('src') !== source) trackThumb.src = source;
      trackThumb.toggleAttribute('data-framed', source.startsWith('assets/ui/mk2/tracks/thumb_'));
    }
    trackThumb.alt = track.name;
    trackThumb.hidden = mystery;
    document.getElementById('lobby-mystery-cover')!.hidden = !mystery;

    const mk1TrBtn = document.getElementById('btn-lobby-tracks-mk1') as HTMLButtonElement | null;
    const mk2TrBtn = document.getElementById('btn-lobby-tracks-mk2') as HTMLButtonElement | null;
    const customBtn = document.getElementById('btn-lobby-tracks-custom') as HTMLButtonElement | null;
    if (mk1TrBtn) mk1TrBtn.disabled = !this.mp.isHost;
    if (mk2TrBtn) mk2TrBtn.disabled = !this.mp.isHost;
    if (customBtn) customBtn.disabled = !this.mp.isHost || this.trackChoices('custom').length === 0;
    const randomBtn = document.getElementById('btn-lobby-random') as HTMLButtonElement | null;
    if (randomBtn) {
      randomBtn.disabled = !this.mp.isHost;
      randomBtn.setAttribute('aria-pressed', String(!!state.randomRace));
    }

    const modeSelect = document.getElementById('lobby-mode-select') as HTMLSelectElement;
    modeSelect.value = state.mode;
    modeSelect.disabled = !this.mp.isHost;

    const cupSelect = document.getElementById('lobby-cup-select') as HTMLSelectElement | null;
    if (cupSelect) {
      cupSelect.value = String(state.cupRaces ?? 0);
      cupSelect.disabled = !this.mp.isHost;
    }
    for (const [id, key] of [['lobby-random-exclude-custom', 'randomExcludeCustom'], ['lobby-cup-exclude-custom', 'cupExcludeCustom']] as const) {
      const checkbox = document.getElementById(id) as HTMLInputElement;
      checkbox.checked = state[key] === true;
      checkbox.disabled = !this.mp.isHost || state.inRace;
    }

    const lapsSelect = document.getElementById('lobby-laps-select') as HTMLSelectElement;
    this.showDrawValue(lapsSelect, String(raceLaps(track.id, state.laps || 3)), mystery);
    lapsSelect.disabled = !this.mp.isHost || mystery || track.id === 'abyss';

    const aiDiffSelect = document.getElementById('lobby-ai-diff-select') as HTMLSelectElement;
    this.showDrawValue(aiDiffSelect, state.aiDifficulty || 'normal', !!state.randomRace);
    aiDiffSelect.disabled = !this.mp.isHost || !!state.randomRace;

    const mirrorToggle = document.getElementById('lobby-mirror-toggle') as HTMLInputElement | null;
    const reverseToggle = document.getElementById('lobby-reverse-toggle') as HTMLInputElement;
    reverseToggle.checked = !!state.reverseTrack;
    reverseToggle.disabled = !this.mp.isHost;
    if (mirrorToggle) {
      mirrorToggle.checked = !!state.mirrorTrack;
      mirrorToggle.disabled = !this.mp.isHost;
    }

    const crazyToggle = document.getElementById('lobby-crazy-toggle') as HTMLInputElement | null;
    if (crazyToggle) {
      crazyToggle.checked = !!state.crazyItems;
      crazyToggle.disabled = !this.mp.isHost;
    }
    const weatherToggle = document.getElementById('lobby-weather') as HTMLInputElement;
    weatherToggle.checked = !!state.randomWeather;
    weatherToggle.disabled = !this.mp.isHost || state.inRace;

    const aiCheck = document.getElementById('lobby-ai-fill') as HTMLInputElement;
    aiCheck.checked = state.fillWithAi;
    const capacitySelect = document.getElementById('lobby-capacity-select') as HTMLSelectElement;
    capacitySelect.value = String(capacity);
    capacitySelect.disabled = !this.mp.isHost || state.inRace;
    for (const option of capacitySelect.options) option.disabled = Number(option.value) < racers;
    aiCheck.disabled = !this.mp.isHost;

    const readyBtn = document.getElementById('btn-lobby-ready') as HTMLButtonElement;
    const startBtn = document.getElementById('btn-lobby-start') as HTMLButtonElement;
    const hint = document.getElementById('lobby-wait-hint')!;

    if (this.mp.isHost) {
      readyBtn.classList.add('hidden');
      startBtn.classList.remove('hidden');
      const guests = state.players.filter((p) => !p.isHost && !p.spectating);
      const allReady = guests.every((g) => g.ready);
      startBtn.disabled = !allReady || this.checkingHostTrack;
      hint.textContent =
        this.checkingHostTrack ? '正在核对赛道版本…' : guests.length === 0
          ? state.fillWithAi ? '可直接开始（将由 AI 陪跑），或复制房间码邀请好友加入' : '可直接开始单人比赛，或复制房间码邀请好友加入'
          : allReady
            ? `所有 ${racers} 名玩家均已就绪，可以发车！`
            : `等待 ${guests.filter(guest => !guest.ready).length} 名车手准备后即可发车`;
    } else {
      startBtn.classList.add('hidden');
      readyBtn.classList.toggle('hidden', !!me?.spectating);
      const isReady = !!me?.ready;
      readyBtn.setAttribute('aria-pressed', String(isReady));
      const readyText = document.getElementById('lobby-ready-text');
      const readyLabel = isReady ? '取消准备' : '准备比赛';
      if (readyText) readyText.textContent = readyLabel;
      else readyBtn.textContent = readyLabel;
      hint.textContent = me?.spectating ? '观赛席 · 有空位时可加入下一场' : isReady ? '已就绪，等待房主点击开始比赛...' : '请选择车手与座驾并点击准备';
    }
  }

  private setupMinimapFromEngine(): void {
    const setupData = this.engine.getMinimapSetupData();
    if (setupData) {
      this.minimapHud.setup(setupData);
    }
  }

  private clearMinimapHud(): void {
    this.minimapHud.clear();
    this.clearNameplates();
  }

  private clearNameplates(): void {
    const container = document.getElementById('hud-nameplates');
    if (container) container.replaceChildren();
    this.nameplateEls.clear();
  }

  private async loadRace(
    title: string,
    load: (progress: (fraction: number) => void) => Promise<void>,
    back: () => void,
    retry?: () => Promise<void>,
    buttonText = '返回',
  ): Promise<boolean> {
    const panel = document.getElementById('loading-error')!;
    const retryButton = document.getElementById('btn-load-retry') as HTMLButtonElement;
    const backButton = document.getElementById('btn-load-back') as HTMLButtonElement;
    const caption = document.getElementById('loading-track-name')!;
    const fill = document.getElementById('loading-bar-fill')!;
    const percent = document.getElementById('loading-percent')!;
    const bar = document.getElementById('loading-progress')!;
    let lastProgress = -1;
    const setProgress = (fraction: number) => {
      const value = Number.isFinite(fraction) ? Math.min(100, Math.max(0, Math.round(fraction * 100))) : 0;
      if (value === lastProgress) return;
      lastProgress = value;
      const progress = `${value}%`;
      fill.style.width = progress;
      percent.textContent = progress;
      bar.setAttribute('aria-valuenow', String(value));
    };
    const leave = () => {
      back();
      void this.engine.audio.playBgm(60002);
    };
    this.engine.audio.stopBgm();
    panel.classList.add('hidden');
    retryButton.onclick = null;
    backButton.onclick = null;
    caption.textContent = title;
    setProgress(0.05);
    this.showScreen('loading');
    try {
      await load(setProgress);
      if (this.screens.loading.classList.contains('active')) return true;
      this.engine.cleanupRace();
    } catch (error) {
      console.error('Race loading failed', error);
      void this.engine.audio.playSfx('ui-error', 0.75);
      this.engine.cleanupRace();
      this.clearMinimapHud();
      if (!this.screens.loading.classList.contains('active')) return false;
      caption.textContent = '加载失败';
      percent.textContent = '';
      retryButton.classList.toggle('hidden', !retry);
      retryButton.onclick = retry ? () => { void retry(); } : null;
      backButton.classList.remove('hidden');
      backButton.textContent = buttonText;
      backButton.onclick = leave;
      panel.classList.remove('hidden');
      (retry ? retryButton : backButton).focus();
    }
    return false;
  }

  private returnAfterOnlineLoadFailure(): void {
    if (this.mp.isHost) {
      this.mp.broadcastReturnToLobby();
    } else {
      this.mp.sendReturnToLobbyRequest();
      this.openLobby();
    }
  }

  private async launchOnlineRace(payload: NetRacePreparePayload): Promise<void> {
    this.pendingRaceGo = null;
    if (!await this.checkOnlineTrackVersion(payload)) return;
    this.activeChapterRunning = null;
    this.lastChapterResult = null;
    const track = this.engine.loader.config.tracks.find((t) => t.id === payload.trackId) ?? this.engine.loader.config.tracks[0];
    this.applyRaceEdition(track.edition === 'mk1' ? 'mk1' : track.edition === 'mk2' ? 'mk2' : this.currentEdition, true);
    this.selectedTrack = track;
    this.selectedMode = payload.mode;
    this.cupPointsAwardedForRace = -1;
    if (payload.cupRaces === 3 || payload.cupRaces === 4) {
      const idx = payload.cupRaceIndex ?? 0;
      if (!this.cupState || !this.cupState.enabled || this.cupState.totalRaces !== payload.cupRaces ||
        (idx === 0 && !this.mp.isHost)) {
        this.cupState = {
          enabled: true,
          totalRaces: payload.cupRaces,
          currentRaceIndex: idx,
          trackOrder: payload.cupTrackOrder ?? [track.id],
          scores: { ...(this.mp.lobbyState?.cupScores ?? {}) },
          rounds: this.mp.lobbyState?.cupRounds ?? [],
        };
      } else {
        this.cupState.currentRaceIndex = idx;
        if (payload.cupTrackOrder) this.cupState.trackOrder = payload.cupTrackOrder;
        if (this.mp.lobbyState?.cupScores) {
          this.cupState.scores = { ...this.mp.lobbyState.cupScores };
        }
        if (this.mp.lobbyState?.cupRounds) this.cupState.rounds = [...this.mp.lobbyState.cupRounds];
      }
    } else {
      this.cupState = null;
    }

    if (!await this.loadRace(
      `正在同步进入联机赛道：${track.name}${payload.reverseTrack ? ' (反向)' : ''}${payload.mirrorTrack ? ' (镜像)' : ''} · ${payload.laps} 圈 · ${AI_DIFFICULTY_LABELS[payload.aiDifficulty]}`,
      progress => this.engine.startMultiplayerRace(this.mp, payload, progress),
      () => this.returnAfterOnlineLoadFailure(), undefined, '返回房间',
    )) return;

    this.setupMinimapFromEngine();
    this.applyPendingRaceGo();
    this.showScreen('race');
    this.updateTouchVisibility();
    this.mp.notifyLoaded(payload.trackVersion!);
  }

  private applyPendingRaceGo(): void {
    const pending = this.pendingRaceGo;
    if (!pending) return;
    this.pendingRaceGo = null;
    this.engine.beginSyncedCountdown(pending.startAtHostMs, pending.volcanoClock);
  }

  private async checkOnlineTrackVersion(payload: NetRacePreparePayload): Promise<boolean> {
    const roomCode = this.mp.roomCode;
    try {
      const local = await this.engine.loader.getRaceTrackVersion(payload.trackId, !!payload.reverseTrack, !!payload.mirrorTrack);
      if (roomCode !== this.mp.roomCode) return false;
      if (local === payload.trackVersion) return !!this.mp.lobbyState?.inRace;
    } catch (error) {
      console.error('Could not verify online race track', error);
      if (roomCode !== this.mp.roomCode) return false;
    }
    const reason = '赛道版本校验失败。请和房主一起刷新页面，再加入比赛。';
    if (this.mp.isHost) this.mp.broadcastReturnToLobby(reason);
    else {
      this.mp.reportRaceVersionMismatch();
      this.engine.cleanupRace();
      this.clearMinimapHud();
      this.openLobby(undefined, reason, true);
    }
    return false;
  }

  private async launchSpectatorRace(msg: Extract<NetMessage, { type: 'race_spectate' }>): Promise<void> {
    if (!await this.checkOnlineTrackVersion(msg.payload)) return;
    this.activeChapterRunning = null;
    this.lastChapterResult = null;
    const track = this.engine.loader.config.tracks.find((t) => t.id === msg.payload.trackId) ?? this.engine.loader.config.tracks[0];
    this.applyRaceEdition(track.edition === 'mk1' ? 'mk1' : track.edition === 'mk2' ? 'mk2' : this.currentEdition, true);
    this.selectedTrack = track;
    this.selectedMode = msg.payload.mode;
    this.cupState = null;
    if (!await this.loadRace(
      `正在加入观战：${track.name}...`,
      progress => this.engine.startSpectatorRace(
        this.mp, msg.payload, msg.raceElapsed, msg.volcanoClock, msg.karts, msg.items,
        progress, msg.finishCountdown ?? -1, msg.firstFinisherName ?? '',
      ),
      () => this.returnAfterOnlineLoadFailure(), undefined, '返回房间',
    )) return;

    this.setupMinimapFromEngine();
    this.showScreen('race');
    this.updateTouchVisibility();
  }

  private populatePracticeStops(): void {
    const select = document.getElementById('practice-stop') as HTMLSelectElement;
    const stops = this.engine.getPracticeStops();
    const labels = { start: '起点', sector: '计时分段', turn: '弯道', jump: '起跳前' };
    select.replaceChildren(...stops.map((stop, index) =>
      new Option(`${labels[stop.kind]} · ${Math.round(stop.distance)} m`, String(index))));
    (document.getElementById('btn-practice-teleport') as HTMLButtonElement).disabled = !stops.length;
    this.updatePracticeCheckpointControls();
    document.getElementById('btn-practice-collision')?.setAttribute('aria-pressed', 'false');
    document.getElementById('practice-collision-legend')?.classList.add('hidden');
  }

  private updatePracticeCheckpointControls(message?: string): void {
    const key = this.engine.getPracticeCheckpointKey();
    const saved = key && this.storage.getPracticeCheckpoint(key);
    (document.getElementById('btn-practice-load') as HTMLButtonElement).disabled = !saved;
    document.getElementById('practice-checkpoint-status')!.textContent =
      message ?? (saved ? '当前赛道方向已有存档点' : '');
  }

  private openCharacterSelect(syncFromEdition = true): void {
    const label = this.practiceSelected ? '自由练习' : { prop: '道具竞速赛', race: '普通竞速', timing: '计时挑战赛' }[this.selectedMode];
    document.getElementById('char-mode-badge')!.textContent = label;
    document.getElementById('track-mode-badge')!.textContent = label;
    for (const id of ['sp-cup-wrap', 'sp-cup-exclude-wrap', 'offline-effects-options']) {
      document.getElementById(id)?.classList.toggle('hidden', this.selectedMode !== 'prop');
    }
    document.getElementById('btn-track-item-guide')?.classList.toggle('is-crazy', this.crazyItems);
    document.getElementById('sp-ai-diff-wrap')?.classList.toggle('hidden', this.selectedMode === 'timing');
    if (syncFromEdition) {
      const ed = this.currentEdition;
      this.charTabEdition = ed;
      this.kartTabEdition = ed;
      if (this.trackCategory !== 'custom') this.trackCategory = ed;

      const chars = this.engine.loader.config.characters;
      const cars = this.engine.loader.getCars();
      if ((this.selectedChar?.edition ?? 'mk1') !== ed) {
        const edChar = chars.find((c) => (c.edition ?? 'mk1') === ed);
        if (edChar) {
          this.selectedChar = edChar;
          this.storage.updatePreferences({ selectedCharId: edChar.id });
        }
      }
      if ((this.selectedCar?.edition ?? 'mk1') !== ed) {
        const charCar = cars.find((c) => c.id === this.selectedChar.carId && (c.edition ?? 'mk1') === ed);
        const edCar = charCar ?? cars.find((c) => (c.edition ?? 'mk1') === ed);
        if (edCar) {
          this.selectedCar = edCar;
          this.selectedEvoTier = edCar.tier ?? 1;
          this.storage.updatePreferences({ selectedCarId: edCar.id });
        }
      }
    }
    this.buildCharacterGrid();
    this.refreshKartPickerForEdition();
    this.showScreen('character');
    this.selectCharacter(this.selectedChar);
  }

  private carGroupKey(car: CarInfo): string {
    const edition = car.edition ?? (car.evo ? 'mk2' : 'mk1');
    return car.evo && car.series ? `${edition}:evo:${car.series}` : `${edition}:car:${car.id}`;
  }

  private kartLevel(car: CarInfo): number {
    return this.kartProgress.level(this.carGroupKey(car));
  }

  private unlockedCar(car: CarInfo): CarInfo {
    if ((car.tier ?? 1) <= this.kartLevel(car)) return car;
    return this.resolveCarForGroup(this.carGroupKey(car), this.kartLevel(car)) ?? car;
  }

  private carBaseName(car: CarInfo): string {
    return car.evo ? car.name.replace(/\s*Lv\.\d+$/i, '').trim() : car.name;
  }

  private getUniqueKartGroups(edition?: GameEdition): Array<{
    groupKey: string;
    baseName: string;
    category: string;
    edition: GameEdition;
    tiers: CarInfo[];
  }> {
    const cars = this.engine.loader.getCars();
    const groups: Array<{ groupKey: string; baseName: string; category: string; edition: GameEdition; tiers: CarInfo[] }> = [];
    const byKey = new Map<string, { groupKey: string; baseName: string; category: string; edition: GameEdition; tiers: CarInfo[] }>();
    for (const car of cars) {
      const ed: GameEdition = car.edition ?? (car.evo ? 'mk2' : 'mk1');
      if (edition && ed !== edition) continue;
      const gkey = this.carGroupKey(car);
      let entry = byKey.get(gkey);
      if (!entry) {
        entry = {
          groupKey: gkey,
          baseName: this.carBaseName(car),
          category: ed === 'mk2' ? '2代进化系卡丁车' : '1代经典原版车',
          edition: ed,
          tiers: [],
        };
        byKey.set(gkey, entry);
        groups.push(entry);
      }
      entry.tiers.push(car);
    }
    for (const g of groups) {
      g.tiers.sort((a, b) => (a.tier ?? 1) - (b.tier ?? 1));
    }
    return groups;
  }

  private resolveCarForGroup(groupKey: string, desiredTier: number, edition?: GameEdition): CarInfo | undefined {
    const groups = this.getUniqueKartGroups(edition);
    const grp = groups.find((g) => g.groupKey === groupKey);
    if (!grp || grp.tiers.length === 0) return undefined;
    const level = Math.min(desiredTier, this.kartProgress.level(groupKey));
    return grp.tiers.find((c) => (c.tier ?? 1) === level) ?? grp.tiers[0];
  }

  private populateDeduplicatedCarSelect(sel: HTMLSelectElement, edition?: GameEdition): void {
    const groups = this.getUniqueKartGroups(edition);
    sel.innerHTML = '';
    const byCat = new Map<string, typeof groups>();
    for (const g of groups) {
      const arr = byCat.get(g.category) ?? [];
      arr.push(g);
      byCat.set(g.category, arr);
    }
    for (const [cat, list] of byCat.entries()) {
      const og = document.createElement('optgroup');
      og.label = cat;
      for (const g of list) {
        const opt = document.createElement('option');
        opt.value = g.groupKey;
        opt.textContent = g.baseName;
        og.appendChild(opt);
      }
      sel.appendChild(og);
    }
  }

  private renderExternalTierBar(
    container: HTMLElement | null,
    car: CarInfo,
    onPick: (car: CarInfo) => void,
  ): void {
    if (!container) return;
    const grp = this.getUniqueKartGroups().find((g) => g.groupKey === this.carGroupKey(car));
    const tiers = grp?.tiers ?? [];
    const availableLevel = this.kartLevel(car);
    const selectable = tiers.length > 1;
    const renderKey = `${car.id}:${availableLevel}`;
    if (container.dataset.renderKey === renderKey) return;
    container.dataset.renderKey = renderKey;
    const focusedTier = document.activeElement instanceof HTMLElement && container.contains(document.activeElement)
      ? document.activeElement.dataset.tier : undefined;
    const displayTiers = selectable ? tiers.map(item => ({ item, level: item.tier ?? 1 }))
      : KART_LEVEL_XP.map((_, index) => ({ item: car, level: index + 1 }));
    container.classList.remove('hidden');
    container.innerHTML = '';
    const lbl = document.createElement('span');
    lbl.className = 'evo-tier-label';
    lbl.textContent = selectable ? '出赛阶段' : '养成等级';
    container.appendChild(lbl);
    for (const { item, level: tierNum } of displayTiers) {
      const locked = tierNum > availableLevel;
      const active = (selectable ? car.tier ?? 1 : availableLevel) === tierNum;
      const chip = document.createElement(selectable ? 'button' : 'span');
      chip.className = `evo-tier-btn${active ? ' active' : ''}${locked ? ' locked' : ''}`;
      chip.dataset.tier = String(tierNum);
      chip.innerHTML = `${locked ? LOCK_MARK : ''}Lv.${tierNum}`;
      chip.title = locked ? `需要 ${KART_LEVEL_XP[tierNum - 1]} 经验` : `${this.carBaseName(item)} Lv.${tierNum}`;
      if (active) chip.setAttribute('aria-current', 'true');
      if (locked) chip.setAttribute('aria-label', `Lv.${tierNum} 未解锁，${chip.title}`);
      if (chip instanceof HTMLButtonElement) {
        chip.type = 'button';
        chip.disabled = locked;
        chip.setAttribute('aria-pressed', String(active));
        chip.addEventListener('click', () => {
          onPick(item);
        });
      }
      container.appendChild(chip);
      if (chip.dataset.tier === focusedTier) chip.focus({ preventScroll: true });
    }
  }

  private refreshKartPickerForEdition(): void {
    document.getElementById('btn-karts-mk1')?.setAttribute('aria-pressed', String(this.kartTabEdition === 'mk1'));
    document.getElementById('btn-karts-mk2')?.setAttribute('aria-pressed', String(this.kartTabEdition === 'mk2'));
    const sel = document.getElementById('select-kart-override') as HTMLSelectElement | null;
    if (sel) {
      this.populateDeduplicatedCarSelect(sel, this.kartTabEdition);
      const search = (document.getElementById('kart-search') as HTMLInputElement).value.trim().toLocaleLowerCase();
      if (search) {
        for (const option of [...sel.options]) {
          if (!option.text.toLocaleLowerCase().includes(search)) option.remove();
        }
      }
      const gk = this.carGroupKey(this.selectedCar);
      if ([...sel.options].some((o) => o.value === gk)) {
        sel.value = gk;
      } else {
        const prompt = new Option(sel.options.length ? '从筛选结果中选择' : '未找到座驾', '');
        prompt.disabled = true;
        sel.prepend(prompt);
        sel.value = '';
      }
    }
  }

  private renderKartAccessories(): void {
    const wrap = document.getElementById('char-mk2-accessories');
    const grid = document.getElementById('mk2-accessories-grid');
    if (!wrap || !grid) return;
    wrap.classList.remove('hidden');
    const focusedPart = document.activeElement instanceof HTMLElement && grid.contains(document.activeElement)
      ? document.activeElement.dataset.part : undefined;
    const carKey = this.carGroupKey(this.selectedCar);
    const equipment = this.kartProgress.equipment(carKey);
    grid.replaceChildren();
    for (const s of ACCESSORY_SLOTS) {
      const curLvl = equipment[s.key];
      const row = document.createElement('div');
      row.className = 'acc-slot-row';
      const lbl = document.createElement('span');
      lbl.className = 'acc-slot-label';
      lbl.textContent = s.label;
      const btns = document.createElement('div');
      btns.className = 'acc-slot-btns';
      for (const lvl of [0, 1, 2, 3] as const) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const locked = lvl > this.kartProgress.unlocked(carKey, s.key);
        btn.className = `acc-lvl-btn${curLvl === lvl ? ' active' : ''}${locked ? ' locked' : ''}`;
        btn.title = lvl === 0 ? `${s.label} 原厂` : `${s.label} ${lvl}阶${locked ? ' · 从道具箱解锁' : ''}`;
        btn.disabled = locked;
        btn.dataset.part = `${s.key}:${lvl}`;
        btn.setAttribute('aria-pressed', String(curLvl === lvl));
        if (lvl === 0) {
          btn.textContent = '原厂';
        } else {
          btn.innerHTML = `<img src="assets/ui/mk2/equip/${s.key}_${lvl}.png" alt="${s.label}${lvl}" />`;
        }
        if (locked) {
          btn.setAttribute('aria-label', `${btn.title}，未解锁`);
          btn.insertAdjacentHTML('beforeend', `<span class="acc-lock">${LOCK_MARK}</span>`);
        }
        btn.addEventListener('click', () => {
          this.kartProgress.equip(carKey, s.key, lvl);
          this.mp.updateLocalPlayer({ accessories: this.selectedAccessories });
          this.updateCharacterPanelAndShowcase();
        });
        btns.appendChild(btn);
      }
      row.appendChild(lbl);
      row.appendChild(btns);
      grid.appendChild(row);
    }
    if (focusedPart) grid.querySelector<HTMLElement>(`[data-part="${focusedPart}"]`)?.focus({ preventScroll: true });
  }

  private initCharacterAndKartControls(): void {
    for (const [id, ed] of [['btn-chars-mk1', 'mk1'], ['btn-chars-mk2', 'mk2']] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.applyEdition(ed, true);
        if (this.screens.character.classList.contains('active')) {
          this.selectCharacter(this.selectedChar);
        }
      });
    }
    for (const [id, ed] of [['btn-karts-mk1', 'mk1'], ['btn-karts-mk2', 'mk2']] as const) {
      document.getElementById(id)?.addEventListener('click', () => {
        this.kartTabEdition = ed;
        this.refreshKartPickerForEdition();
        const groups = this.getUniqueKartGroups(ed);
        if ((this.selectedCar.edition ?? 'mk1') !== ed && groups.length > 0) {
          const picked = this.resolveCarForGroup(groups[0].groupKey, this.selectedEvoTier, ed);
          if (picked) this.selectCar(picked);
        }
      });
    }
    document.getElementById('btn-char-back')?.addEventListener('click', () => {
      this.engine.hideShowcase();
      this.showScreen('title');
    });
    document.getElementById('btn-char-next')?.addEventListener('click', () => {
      this.engine.hideShowcase();
      this.buildTrackGrid();
      this.showScreen('track');
    });
  }

  private initKartOverridePicker(): void {
    document.getElementById('kart-search')?.addEventListener('input', () => this.refreshKartPickerForEdition());
    const allGroups = this.getUniqueKartGroups();
    const pickerLabel = document.querySelector('#char-kart-picker .kart-picker-label');
    if (pickerLabel) {
      pickerLabel.textContent = `座驾混搭 (${this.engine.loader.config.characters.length * allGroups.length}种)`;
    }
    const sel = document.getElementById('select-kart-override') as HTMLSelectElement | null;
    if (sel) {
      this.refreshKartPickerForEdition();
      sel.addEventListener('change', () => {
        const picked = this.resolveCarForGroup(sel.value, this.selectedEvoTier, this.kartTabEdition);
        if (picked) {
          this.selectedEvoTier = picked.tier ?? this.selectedEvoTier;
          this.selectCar(picked);
        }
      });
    }

    const step = (delta: number) => {
      const groups = sel ? [...sel.options].map(option => option.value).filter(Boolean)
        : this.getUniqueKartGroups(this.kartTabEdition).map(group => group.groupKey);
      if (groups.length === 0) return;
      const curKey = this.carGroupKey(this.selectedCar);
      const idx = groups.indexOf(curKey);
      const nextIndex = idx < 0 ? (delta > 0 ? 0 : groups.length - 1) : (idx + delta + groups.length) % groups.length;
      const next = this.resolveCarForGroup(groups[nextIndex], this.selectedEvoTier, this.kartTabEdition);
      if (next) {
        this.selectedEvoTier = next.tier ?? this.selectedEvoTier;
        this.selectCar(next);
      }
    };
    document.getElementById('btn-kart-prev')?.addEventListener('click', () => step(-1));
    document.getElementById('btn-kart-next')?.addEventListener('click', () => step(1));
  }

  private buildCharacterGrid(): void {
    document.getElementById('btn-chars-mk1')?.setAttribute('aria-pressed', String(this.charTabEdition === 'mk1'));
    document.getElementById('btn-chars-mk2')?.setAttribute('aria-pressed', String(this.charTabEdition === 'mk2'));
    const grid = document.getElementById('char-grid')!;
    grid.classList.toggle('char-grid-mk2', this.charTabEdition === 'mk2');
    grid.innerHTML = '';
    const chars = this.engine.loader.config.characters.filter(
      (c) => (c.edition ?? 'mk1') === this.charTabEdition,
    );
    for (const c of chars) {
      const isSel = c.id === this.selectedChar?.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `char-card${isSel ? ' selected' : ''}`;
      btn.dataset.id = String(c.id);
      btn.dataset.key = c.key;
      btn.innerHTML = `<img src="${isSel ? this.charIconPath(c) : this.charOffIconPath(c)}" alt="${c.name}" /><span>${c.name}</span>`;
      btn.addEventListener('click', () => {
        void this.engine.audio.playSelectVoice(c.id, c.selectSound, c.voices, 0.88);
        this.selectCharacter(c);
      });
      grid.appendChild(btn);
    }
  }

  private bindLiveryWorkshop(): void {
    const body = document.getElementById('paint-body') as HTMLInputElement;
    const wheels = document.getElementById('paint-wheels') as HTMLInputElement;
    const metal = document.getElementById('paint-metal') as HTMLInputElement;
    const flame = document.getElementById('paint-flame') as HTMLInputElement;
    const code = document.getElementById('paint-code') as HTMLInputElement;
    const status = document.getElementById('paint-status')!;
    const show = (value: string) => {
      code.value = value;
      if (!value) return;
      body.value = `#${value.slice(0, 6)}`;
      wheels.value = `#${value.slice(6, 12)}`;
      metal.value = String(parseInt(value.slice(12, 14), 16));
      flame.value = `#${value.slice(14)}`;
    };
    const apply = (value: string) => {
      this.storage.updatePreferences({ livery: value });
      this.mp.updateLocalPlayer({ livery: value });
      show(value);
      status.textContent = value ? '涂装已保存' : '已恢复原配色';
      this.updateCharacterPanelAndShowcase();
    };
    show(this.storage.getPreferences().livery);
    const applyInputs = () => apply(
      body.value.slice(1) + wheels.value.slice(1) + Number(metal.value).toString(16).padStart(2, '0') + flame.value.slice(1),
    );
    for (const input of [body, wheels, metal, flame]) input.addEventListener('change', applyInputs);
    document.getElementById('btn-paint-apply')!.onclick = () => {
      const value = normalizeLivery(code.value.trim());
      if (value) apply(value);
      else status.textContent = '配色代码无效';
    };
    document.getElementById('btn-paint-reset')!.onclick = () => apply('');
  }

  private updateCharacterPanelAndShowcase(): void {
    const c = this.selectedChar;
    const car = this.selectedCar;

    const cardArt = document.getElementById('char-card-art') as HTMLImageElement | null;
    if (cardArt) {
      cardArt.src = this.charCardPath(c);
      cardArt.alt = `${c.name} 车辆性能`;
    }
    (document.getElementById('char-detail-portrait') as HTMLImageElement).src = this.charIconPath(c);
    document.getElementById('char-detail-name')!.textContent = c.name;
    document.getElementById('char-detail-car')!.textContent = this.carBaseName(car);
    document.getElementById('char-race-tier')!.textContent = car.evo ? `出赛阶段 Lv.${car.tier ?? 1}` : '经典车型';
    const confirmName = document.getElementById('char-confirm-name');
    const confirmCar = document.getElementById('char-confirm-car');
    if (confirmName) confirmName.textContent = c.name;
    if (confirmCar) confirmCar.textContent = car.evo ? `${this.carBaseName(car)} Lv.${car.tier ?? 1}` : this.carBaseName(car);

    const carEd: GameEdition = car.edition ?? (car.evo ? 'mk2' : 'mk1');
    if (this.kartTabEdition !== carEd) {
      this.kartTabEdition = carEd;
      this.refreshKartPickerForEdition();
    }
    const gKey = this.carGroupKey(car);
    const sel = document.getElementById('select-kart-override') as HTMLSelectElement | null;
    if (sel && [...sel.options].some((o) => o.value === gKey)) sel.value = gKey;
    const lobbySel = document.getElementById('lobby-kart-select') as HTMLSelectElement | null;
    if (lobbySel && [...lobbySel.options].some((o) => o.value === gKey)) lobbySel.value = gKey;

    this.renderExternalTierBar(document.getElementById('char-evo-tiers'), car, (item) => {
      this.selectedEvoTier = item.tier ?? this.selectedEvoTier;
      this.selectCar(item);
    });
    this.renderKartAccessories();
    const xp = this.kartProgress.xp(gKey);
    const level = this.kartLevel(car);
    const nextXp = KART_LEVEL_XP[level];
    document.getElementById('char-kart-growth')!.textContent =
      nextXp ? `养成等级 Lv.${level} · ${xp} / ${nextXp} 经验` : `养成等级 Lv.${level} · ${xp} 经验 · 已满级`;

    const effectiveCar = applyCarAccessories(car, this.selectedAccessories, level);
    const st = effectiveCar.stats;
    const comparison = getKartComparison(effectiveCar);
    const torque = st.motorForward[0]?.[0] ?? 0;
    for (const [id, value, scale, label, description] of [
      ['speed', st.maxSpeed, 44, comparison.speed.toFixed(1), '极速 km/h'],
      ['accel', torque, 2000, String(torque), '起步扭矩'],
      ['drift', st.shiftBoostSpeed1, 50, comparison.driftSpeed.toFixed(1), '大喷速度 km/h'],
      ['mass', st.mass, 6000, String(st.mass), '车辆重量参数'],
    ] as const) {
      document.getElementById(`stat-${id}`)!.style.width = `${Math.min(100, Math.max(0, value / scale * 100))}%`;
      const readout = document.getElementById(`stat-${id}-value`)!;
      readout.textContent = label;
      readout.title = `${description} ${label}`;
      readout.setAttribute('aria-label', readout.title);
    }
    this.renderKartComparison();

    if (this.screens.character.classList.contains('active')) {
      void this.engine.showShowcaseCharacter(c, car, this.storage.getPreferences().livery, this.characterShowcaseViewport(), {
        worldBackdrop: !this.thirdMenu,
        fullScreen: true,
      });
    }
  }

  private renderKartComparison(): void {
    const sel = document.getElementById('kart-compare-select') as HTMLSelectElement;
    const current = this.selectedCar;
    if (!current) return;
    const groups = this.getUniqueKartGroups(this.kartTabEdition);
    const previous = sel.value;
    const group = this.carGroupKey(current);
    sel.replaceChildren(...groups.filter(entry => entry.groupKey !== group)
      .map(entry => new Option(entry.baseName, entry.groupKey)));
    if ([...sel.options].some(option => option.value === previous)) sel.value = previous;
    const other = this.resolveCarForGroup(sel.value, 4, this.kartTabEdition);
    if (!other) return;
    const currentBase = this.resolveCarForGroup(group, 1, this.kartTabEdition) ?? current;
    const otherBase = this.resolveCarForGroup(this.carGroupKey(other), 1, this.kartTabEdition) ?? other;
    const before = [getKartComparison(currentBase), getKartComparison(otherBase)];
    const after = [getKartComparison(applyCarAccessories(current, this.selectedAccessories, this.kartLevel(current))),
      getKartComparison(applyCarAccessories(other, this.kartProgress.equipment(this.carGroupKey(other)), this.kartLevel(other)))];
    document.getElementById('kart-compare-current')!.textContent = current.name;
    document.getElementById('kart-compare-other')!.textContent = other.name;
    const tableRows = [
      ['极速（km/h）', 'speed'], ['起步加速度（m/s²）', 'acceleration'], ['路面抓地响应', 'grip'],
      ['小喷蓄力（秒）', 'drift'], ['大喷速度（km/h）', 'driftSpeed'],
    ] as const;
    const body = document.querySelector('#kart-compare tbody')!;
    body.innerHTML = tableRows.map(([label, key]) => `<tr><th scope="row">${label}</th>${before.map((base, index) =>
      `<td>${base[key].toFixed(2)} → <strong>${after[index][key].toFixed(2)}</strong></td>`).join('')}</tr>`).join('');
  }

  private characterShowcaseViewport(): HTMLElement | undefined {
    const preview = document.getElementById('char-driver-preview');
    return preview?.getClientRects().length ? preview : undefined;
  }

  private selectCharacter(c: CharacterInfo): void {
    this.selectedChar = c;
    this.storage.updatePreferences({ selectedCharId: c.id });
    const chars = this.engine.loader.config.characters;
    document.querySelectorAll('.char-card').forEach((el) => {
      const cel = el as HTMLElement;
      const isSel = cel.dataset.id === String(c.id);
      cel.classList.toggle('selected', isSel);
      const img = cel.querySelector('img') as HTMLImageElement | null;
      const ck = cel.dataset.key;
      const chObj = ck ? chars.find((x) => x.key === ck) : undefined;
      if (img && ck) {
        img.src = isSel ? this.charIconPath(chObj ?? ck) : (chObj ? this.charOffIconPath(chObj) : `assets/ui/sliced/char_${ck}_off.png`);
      }
    });
    this.updateCharacterPanelAndShowcase();
  }

  private selectCar(car: CarInfo): void {
    this.selectedCar = this.unlockedCar(car);
    this.storage.updatePreferences({ selectedCarId: this.selectedCar.id });
    this.mp.updateLocalPlayer({ carId: this.selectedCar.id, carLevel: this.kartLevel(this.selectedCar), accessories: this.selectedAccessories });
    this.updateCharacterPanelAndShowcase();
  }

  private renderStarsHtml(difficulty: number, edition: GameEdition = this.trackCategory === 'mk1' ? 'mk1' : 'mk2'): string {
    const count = Math.max(1, Math.min(5, difficulty));
    const starSrc = this.starIconPath(edition);
    let html = '';
    for (let i = 0; i < 5; i++) {
      html += `<img class="ui-star-icon${i < count ? '' : ' is-dim'}" src="${starSrc}" alt="" />`;
    }
    return html;
  }

  private async openGhostChallenge(
    code: string,
    fromDialog = false,
    options?: { legacyLayoutWarning?: boolean },
  ): Promise<void> {
    try {
      const challenge = await decodeGhostChallenge(code);
      const track = this.engine.loader.config.tracks.find(item => item.id === challenge.track);
      const hasCharacter = this.engine.loader.config.characters.some(item => item.key === challenge.record.charKey);
      const hasCar = this.engine.loader.getCars().some(item => item.key === challenge.record.carKey);
      if (!track || !hasCharacter || !hasCar) throw new Error('Unavailable ghost assets');
      if (!fromDialog && !this.screens.title.classList.contains('active')) return;
      this.ghostChallenge = challenge;
      this.selectedMode = 'timing';
      this.selectedTrack = track;
      this.trackCategory = track.custom ? 'custom' : track.edition === 'mk1' ? 'mk1' : 'mk2';
      this.reverseTrack = challenge.reversed;
      this.mirrorTrack = challenge.mirrored;
      this.customLaps = challenge.laps;
      (document.getElementById('sp-reverse-toggle') as HTMLInputElement).checked = challenge.reversed;
      (document.getElementById('sp-mirror-toggle') as HTMLInputElement).checked = challenge.mirrored;
      (document.getElementById('sp-laps-select') as HTMLSelectElement).value = String(challenge.laps);
      this.buildTrackGrid();
      if (options?.legacyLayoutWarning) {
        const status = document.getElementById('track-ghost-status')!;
        status.textContent = `注意：该影子录制于旧版赛道布局，路线可能与当前布局存在差异 · ${this.formatTime(challenge.record.totalTime)}`;
        status.classList.remove('hidden');
      }
      this.showScreen('track');
      history.replaceState(null, '', location.pathname + location.search);
    } catch {
      const status = document.getElementById('track-ghost-status')!;
      status.textContent = '此影子车链接无效或版本不兼容。';
      status.classList.remove('hidden');
      if (this.screens.title.classList.contains('active')) {
        this.selectedMode = 'timing';
        this.buildTrackGrid();
        this.showScreen('track');
        status.classList.remove('hidden');
      }
    }
  }

  private ghostMatches(trackId: string): boolean {
    const challenge = this.ghostChallenge;
    return !!challenge && !this.practiceSelected && this.selectedMode === 'timing' && challenge.track === trackId &&
      challenge.reversed === this.reverseTrack && challenge.mirrored === this.mirrorTrack &&
      challenge.laps === raceLaps(trackId, this.customLaps);
  }

  private async shareSelectedGhost(): Promise<void> {
    const status = document.getElementById('track-ghost-status')!;
    const laps = raceLaps(this.selectedTrack.id, this.customLaps);
    const record = GhostSystem.loadGhost(trackRecordId(this.selectedTrack.id, this.reverseTrack), this.mirrorTrack, laps);
    if (!record) return;
    try {
      const code = await encodeGhostChallenge({
        track: this.selectedTrack.id, mirrored: this.mirrorTrack, reversed: this.reverseTrack, laps, record,
      });
      const url = new URL(location.pathname, location.origin);
      url.hash = `ghost=${code}`;
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = '影子车挑战链接已复制。';
      } catch {
        const input = document.createElement('input');
        input.value = url.href;
        input.readOnly = true;
        input.setAttribute('aria-label', '影子车挑战链接');
        status.replaceChildren(input);
        status.classList.remove('hidden');
        input.select();
      }
    } catch {
      status.textContent = '无法生成影子车链接。';
    }
    status.classList.remove('hidden');
  }

  private selectedOfflineCup(): UIManager['offlineCupTier'] {
    if (this.thirdMenu) return null;
    const value = (document.getElementById('sp-cup') as HTMLSelectElement).value;
    return this.selectedMode === 'prop' && (value === 'bronze' || value === 'silver' || value === 'gold') ? value : null;
  }

  private offlineDifficulty(tier: UIManager['offlineCupTier']): AiDifficulty {
    return tier === 'gold' ? 'hard' : tier === 'silver' ? 'normal' : tier === 'bronze' ? 'easy' : this.aiDifficulty;
  }

  private updateTrackPreview(t: TrackInfo): void {
    this.selectedTrack = t;
    const cup = this.selectedOfflineCup();
    const cupDraw = cup !== null;
    const mystery = this.randomRace || cupDraw;
    const mode = this.practiceSelected ? '自由练习' : { prop: '道具赛', race: '普通竞速', timing: '计时赛' }[this.selectedMode];
    const effectiveDifficulty = this.offlineDifficulty(cup);
    const rulesText = [
      cup ? `${{ bronze: '青铜杯', silver: '白银杯', gold: '黄金杯' }[cup]} · ${cup === 'gold' ? 4 : 3} 站` : mode,
      mystery ? '开赛时抽取赛道与圈数' : `本场 ${raceLaps(t.id, this.customLaps)} 圈`,
      this.selectedMode === 'timing' || this.practiceSelected ? '' :
        this.randomRace ? 'AI 难度抽签' : `AI ${AI_DIFFICULTY_LABELS[effectiveDifficulty]}`,
      this.reverseTrack ? '反向' : '正向',
      this.mirrorTrack ? '镜像' : '',
      this.selectedMode === 'prop' && this.crazyItems ? '疯狂道具' : '',
      (document.getElementById('sp-weather') as HTMLInputElement).checked ? '随机天气' : '',
    ].filter(Boolean).join(' · ');
    document.getElementById('track-preview-rules')!.textContent = rulesText;
    const mobileSummary = document.getElementById('track-mobile-rules-summary');
    if (mobileSummary) mobileSummary.textContent = rulesText;
    const laps = document.getElementById('sp-laps-select') as HTMLSelectElement;
    const difficulty = document.getElementById('sp-ai-diff-select') as HTMLSelectElement;
    this.showDrawValue(laps, String(raceLaps(t.id, this.customLaps)), mystery);
    this.showDrawValue(difficulty, effectiveDifficulty, this.randomRace);
    laps.disabled = mystery || t.id === 'abyss';
    difficulty.disabled = mystery;
    document.getElementById('btn-track-random')!.setAttribute('aria-pressed', String(this.randomRace));
    document.getElementById('track-mystery-cover')!.hidden = !mystery;
    document.getElementById('track-preview-img')!.hidden = mystery;
    document.getElementById('track-preview-medal')!.hidden = mystery;
    if (mystery) {
      document.getElementById('track-preview-name')!.textContent = cupDraw ? '杯赛随机赛道' : '完全随机';
      document.getElementById('track-preview-stars')!.replaceChildren();
      const excludeCustom = cupDraw ? this.cupExcludeCustom : this.randomExcludeCustom;
      document.getElementById('track-preview-record')!.textContent = excludeCustom
        ? '仅抽取一代和二代赛道' : '候选赛道含一代、二代和自定义地图';
      document.getElementById('track-record-scope')!.textContent = '';
      document.getElementById('btn-ghost-share')!.classList.add('hidden');
      document.getElementById('track-ghost-status')!.classList.add('hidden');
      document.querySelectorAll('.track-card.selected').forEach(card => {
        card.classList.remove('selected');
        card.setAttribute('aria-pressed', 'false');
      });
      return;
    }
    const ghost = !this.practiceSelected && this.selectedMode === 'timing' &&
      GhostSystem.loadGhost(trackRecordId(t.id, this.reverseTrack), this.mirrorTrack, raceLaps(t.id, this.customLaps));
    document.getElementById('btn-ghost-share')!.classList.toggle('hidden', !ghost);
    const ghostStatus = document.getElementById('track-ghost-status')!;
    const challenge = this.ghostMatches(t.id) ? this.ghostChallenge : undefined;
    ghostStatus.classList.toggle('hidden', !challenge);
    if (challenge) ghostStatus.textContent = `好友影子车 · ${this.formatTime(challenge.record.totalTime)}`;
    document.querySelectorAll('.track-card').forEach((el) => {
      const tel = el as HTMLElement;
      const selected = tel.dataset.trackId === t.id;
      tel.classList.toggle('selected', selected);
      tel.setAttribute('aria-pressed', String(selected));
    });
    const recordId = trackRecordId(t.id, this.reverseTrack);
    const record = this.trackRecord(t);
    const imgEl = document.getElementById('track-preview-img') as HTMLImageElement | null;
    if (imgEl) {
      const source = this.trackCoverPath(t);
      if (imgEl.getAttribute('src') !== source) imgEl.src = source;
      imgEl.toggleAttribute('data-framed', source.startsWith('assets/ui/mk2/tracks/thumb_'));
      imgEl.alt = t.name;
    }
    const medalTier = this.storage.getBestMedalForTrack(recordId, t.medalTimes);
    const medalEl = document.getElementById('track-preview-medal') as HTMLImageElement | null;
    if (medalEl) {
      medalEl.src = medalTier === 'gold' ? 'assets/ui/sliced/medal_gold.png' : 'assets/ui/sliced/medal_silver.png';
      medalEl.style.opacity = medalTier === 'none' ? '0.45' : '1';
    }
    const nameEl = document.getElementById('track-preview-name');
    if (nameEl) nameEl.innerHTML = this.renderTrackTitle(t);
    const starsEl = document.getElementById('track-preview-stars');
    if (starsEl) starsEl.innerHTML = this.renderStarsHtml(t.difficulty, 'mk1');
    document.getElementById('track-preview-record')!.textContent = record.label;
    document.getElementById('track-record-scope')!.textContent = record.scope;
  }

  private trackRecord(track: TrackInfo): { label: string; scope: string } {
    const laps = raceLaps(track.id, this.customLaps);
    const id = trackRecordId(track.id, this.reverseTrack);
    if (this.practiceSelected) return { label: '自由练习不计比赛纪录', scope: '' };
    const ghost = this.selectedMode === 'timing' && GhostSystem.loadGhost(id, this.mirrorTrack, laps);
    if (ghost) return { label: `本配置最佳 ${laps} 圈 · ${this.formatTime(ghost.totalTime)}`, scope: '同圈数、方向与镜像状态的影子车纪录' };
    const best = this.storage.getRecord(id, this.selectedMode);
    if (!best) return { label: '尚无此模式纪录', scope: '' };
    const sameLaps = best.laps === laps;
    return {
      label: `${sameLaps ? '最佳纪录' : '历史纪录'} ${best.laps} 圈 · ${this.formatTime(best.time)}`,
      scope: '同模式、同方向。旧纪录合并镜像和特殊规则。',
    };
  }

  private refreshTrackRecords(): void {
    const tracks = this.soloTracks();
    document.querySelectorAll<HTMLButtonElement>('#track-grid .track-card').forEach(button => {
      const track = tracks.find(candidate => candidate.id === button.dataset.trackId);
      const label = button.querySelector('.track-record');
      if (track && label) label.textContent = this.trackRecord(track).label;
    });
    if (this.selectedTrack) this.updateTrackPreview(this.selectedTrack);
  }

  private showDrawValue(select: HTMLSelectElement, value: string, randomized: boolean): void {
    let placeholder = [...select.options].find(option => option.value === 'draw');
    if (randomized && !placeholder) {
      placeholder = new Option('随机', 'draw');
      placeholder.disabled = true;
      placeholder.hidden = true;
      select.prepend(placeholder);
    }
    select.value = randomized ? 'draw' : value;
  }

  private bindReleaseInfo(): void {
    const dialog = document.getElementById('dialog-release-info') as HTMLDialogElement;
    const select = document.getElementById('release-track') as HTMLSelectElement;
    const render = () => {
      const version = this.release?.layouts[select.value];
      document.getElementById('release-layouts')!.textContent = version
        ? `正向 ${version.forward} · 反向 ${version.reverse}` : '发布构建中可查赛道布局版本';
    };
    select.replaceChildren(...this.engine.loader.config.tracks.map(track => new Option(track.name, track.id)));
    select.onchange = render;
    document.getElementById('btn-release-info')!.onclick = () => {
      select.value = this.selectedTrack.id;
      document.getElementById('release-dialog-build')!.textContent = `构建编号 ${this.release?.build ?? '本地开发'}`;
      render();
      dialog.showModal();
    };
    if (!import.meta.env.PROD) return;
    void fetch(new URL('release-info.json', document.baseURI)).then(async response => {
      if (!response.ok) return;
      this.release = await response.json() as NonNullable<UIManager['release']>;
      const notes = document.getElementById('release-notes')!;
      notes.replaceChildren(...this.release.notes.map(note => {
        const section = document.createElement('section');
        const heading = document.createElement('h2');
        heading.textContent = note.date;
        const list = document.createElement('ul');
        for (const change of note.changes) {
          const item = document.createElement('li');
          item.textContent = change;
          list.append(item);
        }
        section.append(heading, list);
        return section;
      }));
      if (dialog.open) {
        document.getElementById('release-dialog-build')!.textContent = `构建编号 ${this.release.build}`;
        render();
      }
    }).catch(error => console.warn('Release information unavailable', error));
  }

  private async openItemAudit(): Promise<void> {
    const dialog = document.getElementById('dialog-item-audit') as HTMLDialogElement;
    if (!dialog.open) dialog.showModal();
    await this.runItemAudit(false);
  }

  private async runItemAudit(allTracks: boolean): Promise<void> {
    const button = document.getElementById('btn-item-audit-all') as HTMLButtonElement;
    const dialog = document.getElementById('dialog-item-audit') as HTMLDialogElement;
    const list = document.getElementById('item-audit-rows')!;
    const tracks = allTracks ? this.engine.loader.config.tracks : [this.selectedTrack];
    const mirrored = this.mirrorTrack, reversed = this.reverseTrack;
    list.replaceChildren();
    button.disabled = true;
    try {
      for (const track of tracks) {
        if (!dialog.open) break;
        const row = document.createElement('li');
        row.textContent = `${track.name} · 正在巡检…`;
        list.append(row);
        try {
          const points = await this.engine.auditItemBoxes(track.id, mirrored, reversed);
          const safe = points.filter(point => point.position).length;
          const moved = points.filter(point => point.moved).length;
          row.textContent = `${track.name} · 可达 ${safe}/${points.length} · 移位 ${moved} · 不可达 ${points.length - safe}`;
        } catch {
          row.textContent = `${track.name} · 巡检失败`;
        }
      }
    } finally { button.disabled = false; }
  }

  private renderTrackTitle(track: TrackInfo): string {
    if (track.titleArt) {
      const name = escapeHtml(track.name);
      return `<img class="track-title-art" src="assets/ui/${escapeHtml(track.titleArt)}" alt="${name}" />
        <span class="track-title-en">${name}</span>`;
    }
    const rows: Record<string, number> = {
      ice: 117, volcano: 161, sky: 205, mogu: 249, farm: 293,
      port: 337, maple: 381, manor: 425, factory: 469,
    };
    const y = (track.edition ?? 'mk1') === 'mk1' ? rows[baseTrackKey(track.id)] : undefined;
    if (y === undefined) return `<span class="track-title-lettering">${escapeHtml(track.name)}</span>`;
    return `<svg class="track-title-art" viewBox="0 ${y} 160 43" role="img" aria-label="${escapeHtml(track.name)}">
      <image href="assets/ui/Title.png" width="256" height="512" />
    </svg><span class="track-title-en">${escapeHtml(track.name)}</span>`;
  }

  private setHudDigits(target: string | HTMLElement, value: string): void {
    const element = typeof target === 'string' ? document.getElementById(target)! : target;
    if (element.getAttribute('aria-label') === value) return;
    element.setAttribute('aria-label', value);
    for (const node of [...element.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) node.remove();
    }
    while (element.children.length > value.length) element.lastElementChild?.remove();
    for (let index = 0; index < value.length; index++) {
      const character = value[index];
      const existing = element.children[index];
      if (character === ':') {
        if (existing?.textContent === ':') continue;
        const colon = document.createElement('span');
        colon.textContent = ':';
        colon.setAttribute('aria-hidden', 'true');
        if (existing) existing.replaceWith(colon);
        else element.append(colon);
        continue;
      }
      const digit = existing instanceof HTMLImageElement ? existing : document.createElement('img');
      const path = character === '.' ? 'assets/ui/time_point.png' : `assets/ui/time_num${character}.png`;
      digit.alt = '';
      if (digit.getAttribute('src') !== path) digit.src = path;
      if (digit !== existing) {
        if (existing) existing.replaceWith(digit);
        else element.append(digit);
      }
    }
  }

  private trackChoices(cat: TrackCategory): TrackInfo[] {
    const all = this.engine.loader.config.tracks;
    return all.filter(track => cat === 'custom' ? track.custom : !track.custom && (track.edition ?? 'mk1') === cat)
      .sort((a, b) => a.difficulty - b.difficulty);
  }

  private renderLobbyTrackChoices(selectedId?: string): void {
    const select = document.getElementById('lobby-track-select') as HTMLSelectElement;
    const tracks = this.trackChoices(this.lobbyTrackCategory);
    const options = tracks.map(track => new Option(track.name, track.id));
    const state = this.mp.lobbyState;
    const mystery = state && !state.inRace && (state.randomRace || state.cupRaces);
    if (mystery || selectedId && !tracks.some(track => track.id === selectedId)) {
      const prompt = new Option(mystery ? '待抽取赛道' : '选择地图', '');
      prompt.disabled = true;
      options.unshift(prompt);
    }
    select.replaceChildren(...options);
    if (selectedId || mystery) select.value = !mystery && tracks.some(track => track.id === selectedId) ? selectedId! : '';
    document.getElementById('btn-lobby-tracks-mk1')?.setAttribute('aria-pressed', String(this.lobbyTrackCategory === 'mk1'));
    document.getElementById('btn-lobby-tracks-mk2')?.setAttribute('aria-pressed', String(this.lobbyTrackCategory === 'mk2'));
    const customBtn = document.getElementById('btn-lobby-tracks-custom') as HTMLButtonElement | null;
    if (customBtn) {
      customBtn.disabled = !this.mp.isHost || this.trackChoices('custom').length === 0;
      customBtn.setAttribute('aria-pressed', String(this.lobbyTrackCategory === 'custom'));
    }
  }

  private buildTrackGrid(): void {
    const grid = document.getElementById('track-grid')!;
    grid.innerHTML = '';
    const hasCustom = this.trackChoices('custom').length > 0;
    if (this.trackCategory === 'custom' && !hasCustom) this.trackCategory = this.currentEdition;
    const customButton = document.getElementById('btn-tracks-custom') as HTMLButtonElement | null;
    if (customButton) {
      customButton.disabled = !hasCustom;
      customButton.setAttribute('aria-pressed', String(this.trackCategory === 'custom'));
    }
    document.getElementById('btn-tracks-mk1')?.setAttribute('aria-pressed', String(this.trackCategory === 'mk1'));
    document.getElementById('btn-tracks-mk2')?.setAttribute('aria-pressed', String(this.trackCategory === 'mk2'));
    const tracks = this.soloTracks();
    if (!this.selectedTrack || !tracks.some((x) => x.id === this.selectedTrack.id)) {
      this.selectedTrack = tracks[0] ?? this.engine.loader.config.tracks[0];
    }
    const cardStarEd: GameEdition = 'mk1';
    for (const t of tracks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `track-card${t.id === this.selectedTrack.id ? ' selected' : ''}`;
      btn.dataset.trackId = t.id;
      const recStr = this.trackRecord(t).label;
      const cardThumb = t.thumb;
      btn.innerHTML = `
        <img class="track-card-thumb" src="assets/ui/${cardThumb}" alt="" />
        <div class="track-card-body">
          <div class="track-card-title">
            ${this.renderTrackTitle(t)}
          </div>
          <div class="track-stars">${this.renderStarsHtml(t.difficulty, cardStarEd)}</div>
          <div class="track-record">${recStr}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        this.randomRace = false;
        this.updateTrackPreview(t);
      });
      btn.addEventListener('dblclick', () => {
        void this.launchRace(t);
      });
      grid.appendChild(btn);
    }

    this.updateTrackPreview(this.selectedTrack);

    document.getElementById('btn-track-back')!.onclick = () => {
      this.openCharacterSelect(false);
    };

    const startBtn = document.getElementById('btn-track-start') as HTMLButtonElement | null;
    if (startBtn) {
      startBtn.onclick = () => {
        void this.launchRace(this.selectedTrack || tracks[0]);
      };
    }
  }

  private async launchRace(track: TrackInfo, continueCup = false): Promise<void> {
    this.activeChapterRunning = null;
    this.lastChapterResult = null;
    if (!continueCup) {
      this.cupState = null;
      this.offlineCupTier = null;
      this.offlineRacePlan = undefined;
      this.cupPointsAwardedForRace = -1;
      const selection = this.selectedOfflineCup();
      if (selection) {
        this.offlineCupTier = selection;
        const totalRaces = selection === 'gold' ? 4 : 3;
        const selected = drawCupTracks(trackDrawPool(this.engine.loader.config.tracks, this.cupExcludeCustom), totalRaces);
        const trackOrder = selected.map(candidate => candidate.id);
        track = selected[0];
        this.cupState = { enabled: true, totalRaces, currentRaceIndex: 0, trackOrder, scores: {} };
      } else if (this.randomRace) {
        track = drawTrack(trackDrawPool(this.engine.loader.config.tracks, this.randomExcludeCustom), this.engine.currentTrackInfo?.id);
      }
    }
    this.selectedTrack = track;
    const raceEd: GameEdition = track.edition === 'mk1' ? 'mk1' : track.edition === 'mk2' ? 'mk2' : this.currentEdition;
    this.applyRaceEdition(raceEd);
    if (this.offlineRacePlan?.id !== track.id) {
      this.offlineRacePlan = {
        id: track.id,
        laps: this.randomRace || this.cupState ? drawLaps(track.id) : raceLaps(track.id, this.customLaps),
        difficulty: this.randomRace ? drawDifficulty() : this.offlineDifficulty(this.offlineCupTier),
      };
    }
    const plan = this.offlineRacePlan;
    if (!await this.loadRace(
      `正在加载赛道：${track.name}${this.reverseTrack ? ' (反向)' : ''}${this.mirrorTrack ? ' (镜像)' : ''} · ${plan.laps} 圈 · ${AI_DIFFICULTY_LABELS[plan.difficulty]}`,
      progress => this.engine.startRace(
        track, this.selectedChar, this.selectedMode, progress, plan.laps, plan.difficulty,
        {
          livery: this.storage.getPreferences().livery,
          weather: (document.getElementById('sp-weather') as HTMLInputElement).checked,
          playerCar: this.selectedCar,
          accessories: this.selectedAccessories,
          carLevel: this.kartLevel(this.selectedCar),
          challengeGhost: !this.randomRace && this.ghostMatches(track.id) ? this.ghostChallenge?.record : undefined,
          practice: this.practiceSelected,
          reverseTrack: this.reverseTrack,
          mirrorTrack: this.mirrorTrack,
          crazyItems: this.crazyItems && this.selectedMode === 'prop',
          cupEntrants: Boolean(this.cupState),
        },
      ),
      () => {
        this.cupState = null;
        this.offlineCupTier = null;
        this.buildTrackGrid();
        this.showScreen('track');
      },
      () => this.launchRace(track, true),
    )) return;

    const prefs = this.storage.getPreferences();
    if (prefs.tiltSteer) {
      void this.engine.setTiltSteerEnabled(true);
    }

    this.setupMinimapFromEngine();
    this.showScreen('race');
    this.updateTouchVisibility();
    this.populatePracticeStops();
  }

  private restartCurrentRace(): void {
    this.lastChapterResult = null;
    if (!this.activeChapterRunning && !this.practiceSelected && this.selectedMode !== 'timing' && this.engine.currentTrackInfo) {
      void this.launchRace(this.engine.currentTrackInfo, true);
      return;
    }
    this.growthAwarded = false;
    this.showScreen('race');
    this.engine.restartRace();
    this.setupMinimapFromEngine();
  }

  private bindHudEvents(): void {
    const panel = document.getElementById('practice-panel')!;
    const item = document.getElementById('practice-item') as HTMLSelectElement;
    const targetMode = document.getElementById('practice-target-mode') as HTMLSelectElement;
    const targetStatus = document.getElementById('practice-target-status')!;
    const grant = () => this.engine.grantPracticeItem(item.value as import('../types').PropType);
    document.getElementById('btn-practice-grant')!.onclick = grant;
    document.getElementById('btn-practice-target')!.onclick = async event => {
      const control = event.currentTarget as HTMLButtonElement;
      control.disabled = true;
      const mode = targetMode.value === 'moving' || targetMode.value === 'defense' ? targetMode.value : 'still';
      try {
        targetStatus.textContent = await this.engine.placePracticeTarget(mode)
          ? mode === 'defense' ? '已补充香蕉。按住道具键防御后方红龟壳。' : '靶车已放置'
          : '请到足够宽敞的赛段再放置靶车。';
      } catch {
        targetStatus.textContent = '靶车加载失败';
      } finally {
        control.disabled = false;
      }
    };
    document.getElementById('btn-practice-target-clear')!.onclick = () => {
      this.engine.removePracticeTarget();
      targetStatus.textContent = '';
    };
    document.getElementById('btn-practice-line')!.onclick = event => {
      (event.currentTarget as HTMLButtonElement).setAttribute('aria-pressed', String(this.engine.togglePracticeGuide()));
    };
    document.getElementById('btn-practice-teleport')!.onclick = () => {
      const select = document.getElementById('practice-stop') as HTMLSelectElement;
      if (select.selectedIndex >= 0) this.engine.teleportPractice(Number(select.value));
    };
    document.getElementById('btn-practice-save')!.onclick = () => {
      const key = this.engine.getPracticeCheckpointKey();
      const point = this.engine.capturePracticeCheckpoint();
      if (!key || !point) {
        this.updatePracticeCheckpointControls('请在平整、无障碍的赛道路面上保存。');
      } else {
        this.updatePracticeCheckpointControls(this.storage.savePracticeCheckpoint(key, point)
          ? '已保存存档点' : '浏览器无法保存存档点');
      }
    };
    const resumeCheckpoint = () => {
      const key = this.engine.getPracticeCheckpointKey();
      const point = key && this.storage.getPracticeCheckpoint(key);
      if (point) this.updatePracticeCheckpointControls(this.engine.restorePracticeCheckpoint(point)
        ? '已回到存档点' : '这个位置当前无法复位，可重新保存。');
    };
    document.getElementById('btn-practice-load')!.onclick = resumeCheckpoint;
    document.getElementById('btn-practice-collision')!.onclick = event => {
      const visible = this.engine.togglePracticeCollision();
      (event.currentTarget as HTMLButtonElement).setAttribute('aria-pressed', String(visible));
      document.getElementById('practice-collision-legend')?.classList.toggle('hidden', !visible);
    };
    window.addEventListener('keydown', event => {
      if (event.repeat || !this.screens.race.classList.contains('active') || panel.classList.contains('hidden') ||
        (event.target instanceof HTMLElement && !!event.target.closest('input, select, textarea, [contenteditable]'))) return;
      if (event.code === 'KeyV') grant();
      if (event.code === 'KeyU' && !Object.values(this.settingsCtrl.keyBindings).includes(event.code)) resumeCheckpoint();
    });
    document.getElementById('btn-pause')!.addEventListener('click', () => this.openPause());
    const switchCamera = () => {
      if (!this.engine.isRacing || this.engine.isFinished || this.settingsDialog.open || this.pauseDialog.open) return;
      const mode = this.storage.getPreferences().cameraMode === 'chase' ? 'first-person' : 'chase';
      this.storage.updatePreferences({ cameraMode: mode });
      this.settingsCtrl.applyCameraPreferences();
    };
    document.getElementById('btn-camera-hud')?.addEventListener('click', switchCamera);
    document.getElementById('btn-spec-prev')?.addEventListener('click', () => {
      this.engine.cycleSpectateTarget(-1);
      this.setupMinimapFromEngine();
    });
    document.getElementById('btn-spec-next')?.addEventListener('click', () => {
      this.engine.cycleSpectateTarget(1);
      this.setupMinimapFromEngine();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyB' && !e.repeat && !e.defaultPrevented && !Object.values(this.settingsCtrl.keyBindings).includes(e.code) &&
          !(e.target instanceof HTMLElement && e.target.matches('input, select, textarea, [contenteditable="true"]'))) switchCamera();
      if ((e.code === 'Escape' || e.code === 'KeyP') && this.engine.isRacing && !this.engine.isFinished) {
        if (!this.pauseDialog.open && !this.settingsDialog.open) {
          e.preventDefault();
          this.openPause();
        }
      }
    });

    document.getElementById('btn-cup-next')?.addEventListener('click', () => {
      if (!this.cupState || this.checkingHostTrack) return;
      const nextIdx = this.cupState.currentRaceIndex + 1;
      if (nextIdx >= this.cupState.totalRaces) return;
      if (!this.engine.isOnline) {
        const track = this.engine.loader.config.tracks.find(candidate => candidate.id === this.cupState?.trackOrder[nextIdx]);
        if (!track) return;
        this.cupState.currentRaceIndex = nextIdx;
        void this.launchRace(track, true);
        return;
      }
      if (!this.mp.isHost || !this.mp.lobbyState) return;
      this.cupState.currentRaceIndex = nextIdx;
      const nextTrackId = this.cupState.trackOrder[nextIdx] ?? this.mp.lobbyState.trackId;
      this.mp.updateHostSettings({
        trackId: nextTrackId,
        cupRaceIndex: nextIdx,
        cupScores: this.cupState.scores,
      });
      void this.startOnlineHostRaceFromLobby(this.mp.lobbyState, nextTrackId, nextIdx);
    });

    document.getElementById('btn-results-next-chapter')?.addEventListener('click', () => {
      const next = this.getNextChapter();
      if (!next) return;
      void this.launchChapter(next);
    });

    document.getElementById('btn-play-again')!.addEventListener('click', () => {
      if (this.engine.isOnline) {
        if (this.mp.isHost) {
          this.mp.broadcastReturnToLobby();
        } else {
          this.mp.sendReturnToLobbyRequest();
          this.engine.cleanupRace();
          this.clearMinimapHud();
          this.openLobby();
          void this.engine.audio.playBgm(60002);
        }
        return;
      }
      if (this.randomRace && !this.activeChapterRunning) void this.launchRace(this.selectedTrack);
      else this.restartCurrentRace();
    });
    document.getElementById('btn-change-track')!.addEventListener('click', () => {
      if (this.engine.isOnline) return;
      this.activeChapterRunning = null;
      this.lastChapterResult = null;
      this.engine.cleanupRace();
      this.clearMinimapHud();
      this.buildTrackGrid();
      this.showScreen('track');
      void this.engine.audio.playBgm(60002);
    });
    document.getElementById('btn-back-title')!.addEventListener('click', () => {
      const wasOnline = this.engine.isOnline;
      if (wasOnline) {
        this.mp.leaveRoom(true);
        this.cupState = null;
        this.stopIcePolling();
      }
      this.activeChapterRunning = null;
      this.lastChapterResult = null;
      this.engine.cleanupRace();
      this.clearMinimapHud();
      if (wasOnline) {
        this.openLobby(undefined, '已退出联机房间');
      } else {
        this.showScreen('title');
      }
      void this.engine.audio.playBgm(60002);
    });
  }

  private openPause(): void {
    if (!this.engine.isRacing || this.pauseDialog.open) return;
    this.releaseRearView();
    this.engine.setPaused(true);
    const lobbyBtn = this.pauseDialog.querySelector('button[value="lobby"]') as HTMLButtonElement | null;
    const restartBtn = this.pauseDialog.querySelector('button[value="restart"]') as HTMLButtonElement | null;
    const tracksBtn = this.pauseDialog.querySelector('button[value="tracks"]') as HTMLButtonElement | null;
    const quitBtn = this.pauseDialog.querySelector('button[value="quit"]') as HTMLButtonElement | null;
    if (lobbyBtn) lobbyBtn.classList.toggle('hidden', !this.engine.isOnline);
    if (restartBtn) restartBtn.classList.toggle('hidden', this.engine.isOnline);
    if (tracksBtn) tracksBtn.classList.toggle('hidden', this.engine.isOnline);
    if (quitBtn) quitBtn.textContent = this.engine.isOnline ? '退出联机房间' : '返回主菜单';
    this.pauseDialog.returnValue = '';
    this.pauseDialog.showModal();
  }

  private applyHudPreferences(): void {
    const { hudScale, hudOpacity } = this.storage.getPreferences();
    const hud = this.screens.race;
    hud.style.setProperty('--race-hud-scale', String(hudScale));
    hud.style.setProperty('--race-hud-opacity', String(hudOpacity));
  }

  private openItemPoolModal(): void {
    this.renderItemPoolModal();
    if (!this.itemPoolDialog.open) {
      this.itemPoolDialog.showModal();
    }
  }

  private renderItemPoolModal(): void {
    const grid = document.getElementById('item-pool-grid');
    const badge = document.getElementById('item-pool-mode-badge');
    const summary = document.getElementById('item-pool-summary');
    if (!grid || !badge || !summary) return;

    const weights = this.engine.loader.config?.propWeightsByRank ?? {};
    const entries = getItemPoolEntries(weights, this.crazyItems);
    badge.textContent = this.crazyItems ? '疯狂道具模式' : '标准道具模式';
    badge.classList.toggle('is-crazy', this.crazyItems);
    summary.textContent = this.crazyItems
      ? `疯狂道具已开启（共 ${entries.length} 种）：解锁双倍加速蘑菇，11 种高威道具掉率提升 2.6 倍，道具箱 2 秒极速刷新且轮盘更快。`
      : `当前标准道具池（共 ${entries.length} 种）：按实时名次动态配比，道具箱 4 秒刷新；勾选“疯狂道具”可查看解锁变化。`;

    grid.replaceChildren(...entries.map((entry) => {
      const card = document.createElement('div');
      card.className = 'item-pool-card';
      if (entry.crazyOnly) card.classList.add('is-crazy-only');
      else if (entry.boosted) card.classList.add('is-boosted');

      const img = document.createElement('img');
      img.className = 'item-pool-icon';
      img.src = getPropIconPath(entry.prop);
      img.alt = PROP_LABELS[entry.prop];

      const body = document.createElement('div');
      body.className = 'item-pool-body';

      const titleRow = document.createElement('div');
      titleRow.className = 'item-pool-title-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'item-pool-name';
      nameEl.textContent = PROP_LABELS[entry.prop];
      titleRow.appendChild(nameEl);

      if (entry.crazyOnly) {
        const tag = document.createElement('span');
        tag.className = 'item-pool-tag is-new';
        tag.textContent = '疯狂新增';
        titleRow.appendChild(tag);
      } else if (entry.boosted) {
        const tag = document.createElement('span');
        tag.className = 'item-pool-tag';
        tag.textContent = '2.6× 高频';
        titleRow.appendChild(tag);
      }

      const desc = document.createElement('div');
      desc.className = 'item-pool-desc';
      desc.textContent = PROP_DESCRIPTIONS[entry.prop] || '';

      const ranksEl = document.createElement('div');
      ranksEl.className = 'item-pool-ranks';
      ranksEl.textContent = entry.ranks.length === 6
        ? '可用名次：第 1–6 名'
        : `可用名次：第 ${entry.ranks.join(' / ')} 名`;

      body.append(titleRow, desc, ranksEl);
      card.append(img, body);
      return card;
    }));
  }

  private openSettings(): void {
    this.settingsCtrl.openSettings();
  }

  private openRecordsModal(): void {
    this.recordsCtrl.openModal('local');
  }

  private openCareerModal(): void {
    this.chaptersCtrl.openCareerModal();
  }

  private updateTitleEvoBadge(): void {
    this.chaptersCtrl.updateTitleEvoBadge();
  }

  private openChaptersModal(): void {
    this.chaptersCtrl.openChaptersModal();
  }

  private canStartChapter(chapter: ChapterLevelConfig, stars = this.storage.getChapterStarsMap()): boolean {
    return this.chaptersCtrl.canStartChapter(chapter, stars);
  }

  private getNextChapter(): ChapterLevelConfig | undefined {
    return this.chaptersCtrl.getNextChapter(this.activeChapterRunning);
  }

  private async launchChapter(chapter: ChapterLevelConfig): Promise<void> {
    if (!this.canStartChapter(chapter)) return;
    const track = this.engine.loader.config.tracks.find((t) => t.id === chapter.trackId) ?? this.engine.loader.config.tracks[0];
    this.applyRaceEdition('mk2');
    this.selectedTrack = track;
    this.selectedMode = chapter.allowItems ? 'prop' : 'timing';
    this.cupState = null;
    this.offlineCupTier = null;
    this.activeChapterRunning = chapter;
    this.lastChapterResult = null;

    const arcChar = this.engine.loader.config.characters.find((c) => c.id === chapter.arcCharId) ?? this.selectedChar;
    this.selectedChar = arcChar;

    if (!await this.loadRace(
      `正在进入关卡：${chapter.title}...`,
      progress => this.engine.startChapterRace(chapter, arcChar, progress, {
        playerCar: this.selectedCar,
        accessories: this.selectedAccessories,
        carLevel: this.kartLevel(this.selectedCar),
        livery: this.storage.getPreferences().livery,
      }),
      () => {
        this.activeChapterRunning = null;
        this.showScreen('title');
        this.openChaptersModal();
      },
      () => this.launchChapter(chapter),
    )) return;

    const prefs = this.storage.getPreferences();
    if (prefs.tiltSteer) {
      void this.engine.setTiltSteerEnabled(true);
    }

    this.setupMinimapFromEngine();
    this.showScreen('race');
    this.updateTouchVisibility();
  }

  private openLayoutEditor(): void {
    this.settingsCtrl.openLayoutEditor();
  }

  private bindDialogs(): void {
    this.pauseDialog.addEventListener('close', () => {
      const val = this.pauseDialog.returnValue;
      this.pauseDialog.returnValue = '';
      if (val === 'restart') {
        this.restartCurrentRace();
      } else if (val === 'lobby') {
        if (this.engine.isOnline) {
          if (this.mp.isHost) {
            this.mp.broadcastReturnToLobby();
          } else {
            this.mp.sendReturnToLobbyRequest();
            this.engine.cleanupRace();
            this.clearMinimapHud();
            this.openLobby();
            void this.engine.audio.playBgm(60002);
          }
        }
      } else if (val === 'layout') {
        this.openLayoutEditor();
      } else if (val === 'settings') {
        this.openSettings();
      } else if (val === 'tracks') {
        this.activeChapterRunning = null;
        this.lastChapterResult = null;
        this.engine.cleanupRace();
        this.clearMinimapHud();
        this.buildTrackGrid();
        this.showScreen('track');
        void this.engine.audio.playBgm(60002);
      } else if (val === 'quit') {
        const wasOnline = this.engine.isOnline;
        if (wasOnline) {
          this.mp.leaveRoom(true);
          this.cupState = null;
          this.stopIcePolling();
        }
        this.activeChapterRunning = null;
        this.lastChapterResult = null;
        this.engine.cleanupRace();
        this.clearMinimapHud();
        if (wasOnline) {
          this.openLobby(undefined, '已退出联机房间');
        } else {
          this.showScreen('title');
        }
        void this.engine.audio.playBgm(60002);
      } else {
        this.engine.setPaused(false);
      }
    });

    this.settingsCtrl.bindEvents();
    this.chaptersCtrl.bindEvents();
    this.recordsCtrl.bindEvents();
    this.bindMobileNavControls();
    document.getElementById('skip-race-intro')?.addEventListener('click', () => this.engine.skipIntro());
  }

  private setCharMobileTab(tab: 'drivers' | 'garage'): void {
    this.screens.character.dataset.mobileTab = tab;
    document.getElementById('btn-char-tab-drivers')?.setAttribute('aria-selected', String(tab === 'drivers'));
    document.getElementById('btn-char-tab-garage')?.setAttribute('aria-selected', String(tab === 'garage'));
  }

  private setTrackRulesOpen(open: boolean): void {
    this.screens.track.classList.toggle('rules-open', open);
    document.getElementById('btn-track-rules-toggle')?.setAttribute('aria-expanded', String(open));
  }

  private setLobbyMobileTab(tab: 'players' | 'rules' | 'garage'): void {
    const room = document.getElementById('lobby-room');
    if (!room) return;
    room.dataset.mobileTab = tab;
    document.getElementById('btn-lobby-tab-players')?.setAttribute('aria-selected', String(tab === 'players'));
    document.getElementById('btn-lobby-tab-rules')?.setAttribute('aria-selected', String(tab === 'rules'));
    document.getElementById('btn-lobby-tab-garage')?.setAttribute('aria-selected', String(tab === 'garage'));
    if (!this.engine.isRacing && this.screens.lobby.classList.contains('active')) {
      const viewport = document.getElementById('lobby-driver-preview');
      if (viewport && viewport.getClientRects().length > 0 && this.mp.lobbyState) {
        const me = this.mp.lobbyState.players.find(p => p.peerId === this.mp.localPeerId);
        const chars = this.engine.loader.config.characters;
        const cars = this.engine.loader.getCars();
        const driver = (me ? chars.find(c => c.id === me.charId) : undefined) ?? this.selectedChar;
        const meCar = (me?.carId ? cars.find(c => c.id === me.carId) : undefined) ?? this.selectedCar;
        void this.engine.showShowcaseCharacter(driver, meCar, me?.livery, viewport, {
          worldBackdrop: true,
          fullScreen: false,
        });
      } else if (this.engine.isShowcase) {
        this.engine.hideShowcase();
      }
    }
  }

  private bindMobileNavControls(): void {
    document.getElementById('btn-char-tab-drivers')?.addEventListener('click', () => this.setCharMobileTab('drivers'));
    document.getElementById('btn-char-tab-garage')?.addEventListener('click', () => this.setCharMobileTab('garage'));
    document.getElementById('btn-track-rules-toggle')?.addEventListener('click', () => {
      const next = !this.screens.track.classList.contains('rules-open');
      this.setTrackRulesOpen(next);
    });
    const trackRulesBar = document.getElementById('track-rules-bar');
    const trackRulesToggle = document.getElementById('btn-track-rules-toggle');
    this.screens.track.addEventListener('pointerdown', (ev) => {
      if (!this.screens.track.classList.contains('rules-open')) return;
      const target = ev.target;
      if (!(target instanceof Node)) return;
      if (trackRulesBar?.contains(target) || trackRulesToggle?.contains(target)) return;
      this.setTrackRulesOpen(false);
    });
    document.getElementById('btn-chapters-close-x')?.addEventListener('click', () => {
      if (this.chaptersDialog.open) this.chaptersDialog.close();
    });
    document.getElementById('char-driver-preview')?.addEventListener('pointerdown', () => {
      document.querySelector('.screen-character .char-drag-hint')?.classList.add('is-dismissed');
    });
    document.getElementById('btn-lobby-tab-players')?.addEventListener('click', () => this.setLobbyMobileTab('players'));
    document.getElementById('btn-lobby-tab-rules')?.addEventListener('click', () => this.setLobbyMobileTab('rules'));
    document.getElementById('btn-lobby-tab-garage')?.addEventListener('click', () => this.setLobbyMobileTab('garage'));
    document.getElementById('btn-lobby-emote-toggle')?.addEventListener('click', () => {
      const footer = document.querySelector('#lobby-room .lobby-room-footer');
      if (!footer) return;
      const open = footer.classList.toggle('emotes-open');
      document.getElementById('btn-lobby-emote-toggle')?.setAttribute('aria-expanded', String(open));
    });
  }

  private isMobileDevice(): boolean {
    return (
      this.isCoarsePointer ||
      navigator.maxTouchPoints > 0 ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    );
  }

  private updateOrientationLock(): void {
    const lockEl = document.getElementById('portrait-lock');
    if (!lockEl) return;
    const isPortraitMobile =
      this.isMobileDevice() && window.innerHeight > window.innerWidth && window.innerWidth <= 960;
    this.portraitLocked = isPortraitMobile && this.screens.race.classList.contains('active');
    lockEl.classList.toggle('hidden', !this.portraitLocked);

    if (this.portraitLocked) {
      this.releaseRearView();
      this.engine.touchInput.throttle = 0;
      this.engine.touchInput.steer = 0;
      this.engine.touchInput.drift = false;
      this.engine.touchInput.useItem = false;
      this.engine.touchInput.throwDir = 0;
      if (this.engine.isRacing && !this.engine.isPaused && !this.engine.isFinished) {
        this.engine.setPaused(true);
        this.pausedByPortrait = true;
      }
    } else if (this.pausedByPortrait) {
      this.pausedByPortrait = false;
      if (this.engine.isRacing && !this.pauseDialog.open && !this.settingsDialog.open && !this.settingsCtrl.pausedByLayoutEditor) {
        this.engine.setPaused(false);
      }
    }
  }

  private updateTouchVisibility(): void {
    this.lastTouchShown = null;
    const showTouch = this.touchForceShow || this.isCoarsePointer;
    if (!showTouch || this.engine.isSpectating) this.releaseRearView();
    this.engine.autoDrive = showTouch;
    const tc = document.getElementById('touch-controls')!;
    tc.classList.toggle('hidden', !showTouch || this.engine.isSpectating);
    const swipe = this.storage.getPreferences().swipeSteer;
    tc.classList.toggle('swipe-steer', swipe);
    const slider = document.getElementById('tc-swipe')!;
    slider.classList.toggle('hidden', !swipe);
    slider.style.setProperty('--swipe-x', `${(this.settingsCtrl.touchLayout['tc-left'].x + this.settingsCtrl.touchLayout['tc-right'].x) * 0.5}%`);
    slider.style.setProperty('--swipe-y', `${(this.settingsCtrl.touchLayout['tc-left'].y + this.settingsCtrl.touchLayout['tc-right'].y) * 0.5}%`);
    this.screens.race.classList.toggle('touch-active', showTouch && !this.engine.isSpectating);
  }

  private bindTouchControls(): void {
    const steerHeld = { left: false, right: false };
    const syncTouchSteer = () => {
      this.engine.touchInput.steer = Number(steerHeld.left) - Number(steerHeld.right);
    };
    const bindSteer = (id: string, side: 'left' | 'right') => {
      const el = document.getElementById(id)!;
      let activePtr: number | null = null;
      const release = (e: PointerEvent) => {
        if (activePtr !== e.pointerId) return;
        activePtr = null;
        if (el.hasPointerCapture(e.pointerId)) {
          try {
            el.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
        el.classList.remove('pressed');
        steerHeld[side] = false;
        syncTouchSteer();
      };
      el.addEventListener('pointerdown', (e) => {
        if (this.portraitLocked || activePtr !== null) return;
        e.preventDefault();
        activePtr = e.pointerId;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        el.classList.add('pressed');
        steerHeld[side] = true;
        syncTouchSteer();
      });
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);
    };
    bindSteer('tc-left', 'left');
    bindSteer('tc-right', 'right');
    const rearViewButton = document.getElementById('tc-lookback')!;
    rearViewButton.addEventListener('pointerdown', event => {
      if (event.button !== 0 || this.rearViewPointer !== null || this.portraitLocked ||
          !this.engine.isRacing || this.engine.isPaused || this.engine.isFinished || this.engine.isSpectating) return;
      event.preventDefault();
      rearViewButton.setPointerCapture(event.pointerId);
      this.rearViewPointer = event.pointerId;
      this.engine.touchInput.lookBack = true;
      rearViewButton.classList.add('pressed');
      rearViewButton.setAttribute('aria-pressed', 'true');
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      rearViewButton.addEventListener(type, event => {
        if (event.pointerId === this.rearViewPointer) this.releaseRearView();
      });
    }
    window.addEventListener('blur', () => this.releaseRearView());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseRearView();
    });
    const slider = document.getElementById('tc-swipe')!;
    let swipePointer: number | null = null;
    let startX = 0;
    slider.addEventListener('pointerdown', event => {
      if (this.portraitLocked || swipePointer !== null || !this.engine.isRacing || this.engine.isPaused) return;
      event.preventDefault();
      startX = event.clientX;
      swipePointer = event.pointerId;
      slider.setPointerCapture(event.pointerId);
    });
    slider.addEventListener('pointermove', event => {
      if (event.pointerId !== swipePointer || this.engine.isPaused || this.portraitLocked) return;
      const delta = event.clientX - startX;
      const radius = Math.max(26, slider.clientWidth * 0.33);
      const travel = Math.max(-1, Math.min(1, delta / radius));
      this.engine.touchInput.steer = Math.abs(delta) <= 4 ? 0 : -travel;
      slider.style.setProperty('--swipe-value', String(travel));
    });
    const releaseSwipe = (event: PointerEvent) => {
      if (event.pointerId !== swipePointer) return;
      swipePointer = null;
      this.engine.touchInput.steer = 0;
      slider.style.setProperty('--swipe-value', '0');
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      slider.addEventListener(type, releaseSwipe);
    }
    const driftButton = document.getElementById('tc-drift')!;
    let driftPointer: number | null = null;
    driftButton.addEventListener('pointerdown', (event) => {
      if (this.portraitLocked || driftPointer !== null) return;
      event.preventDefault();
      driftButton.setPointerCapture(event.pointerId);
      driftPointer = event.pointerId;
      this.engine.touchInput.drift = true;
      driftButton.classList.add('pressed');
    });
    const endDriftTouch = (event: PointerEvent) => {
      if (event.pointerId !== driftPointer) return;
      driftPointer = null;
      this.engine.touchInput.drift = false;
      driftButton.classList.remove('pressed');
      if (event.type !== 'pointerup') this.engine.getLocalKart()?.cancelDrift();
    };
    driftButton.addEventListener('pointerup', endDriftTouch);
    driftButton.addEventListener('pointercancel', endDriftTouch);
    driftButton.addEventListener('lostpointercapture', endDriftTouch);

    // #tc-item: use pointer capture + omit pointerleave cancel so vertical swipe up/down works reliably!
    const itemBtn = document.getElementById('tc-item')!;
    let itemPtrId: number | null = null;
    let itemStartY = 0;
    let swipeDir: -1 | 0 | 1 = 0;

    itemBtn.addEventListener('pointerdown', (e) => {
      if (this.portraitLocked) return;
      e.preventDefault();
      if (this.engine.isRacing && !this.engine.isOnline) {
        this.engine.skipIntro();
      }
      itemPtrId = e.pointerId;
      itemStartY = e.clientY;
      swipeDir = 0;
      try {
        itemBtn.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      itemBtn.classList.add('pressed');
      itemBtn.classList.remove('aim-fwd', 'aim-back');
      this.engine.touchInput.throwDir = 0;
      this.engine.touchInput.useItem = true;
    });

    itemBtn.addEventListener('pointermove', (e) => {
      if (itemPtrId !== e.pointerId) return;
      const dy = e.clientY - itemStartY;
      if (dy < -24) {
        swipeDir = 1;
        itemBtn.classList.add('aim-fwd');
        itemBtn.classList.remove('aim-back');
      } else if (dy > 24) {
        swipeDir = -1;
        itemBtn.classList.add('aim-back');
        itemBtn.classList.remove('aim-fwd');
      } else {
        swipeDir = 0;
        itemBtn.classList.remove('aim-fwd', 'aim-back');
      }
      this.engine.touchInput.throwDir = swipeDir;
    });

    const releaseItem = (e: PointerEvent) => {
      if (itemPtrId !== e.pointerId) return;
      itemPtrId = null;
      if (itemBtn.hasPointerCapture(e.pointerId)) {
        try {
          itemBtn.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      itemBtn.classList.remove('pressed', 'aim-fwd', 'aim-back');
      this.engine.touchInput.throwDir = swipeDir;
      this.engine.touchInput.useItem = false;
      window.setTimeout(() => {
        if (!this.engine.touchInput.useItem) {
          this.engine.touchInput.throwDir = 0;
        }
      }, 60);
    };
    itemBtn.addEventListener('pointerup', releaseItem);
    itemBtn.addEventListener('pointercancel', releaseItem);
    itemBtn.addEventListener('lostpointercapture', releaseItem);

    document.getElementById('tc-reset')!.addEventListener('click', (e) => {
      e.preventDefault();
      if (!this.portraitLocked) {
        this.engine.respawnPlayer();
      }
    });
    const onViewportChange = () => {
      this.updateTouchVisibility();
      this.updateOrientationLock();
      if (this.engine.isShowcase && this.screens.character.classList.contains('active')) {
        this.engine.setShowcaseViewport(this.characterShowcaseViewport(), true);
      } else {
        this.engine.resize();
      }
    };
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
  }

  private releaseRearView(): void {
    if (this.rearViewPointer === null) return;
    const button = document.getElementById('tc-lookback')!;
    const id = this.rearViewPointer;
    this.rearViewPointer = null;
    this.engine.touchInput.lookBack = false;
    button.classList.remove('pressed');
    button.setAttribute('aria-pressed', 'false');
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
  }

  private showHudBanner(text: string, kind: 'rocket' | 'lap' | 'final'): void {
    const el = document.getElementById('hud-banner');
    if (!el) return;
    el.textContent = text;
    el.className = `hud-banner ${kind}`;
    el.classList.remove('hidden');
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    const dur = kind === 'final' ? 2200 : 1800;
    this.bannerTimer = window.setTimeout(() => {
      el.classList.add('hidden');
    }, dur);
  }

  private lastHitFlash = -Infinity;

  private triggerHitFlash(kind: 'hit' | 'electric' | 'flat'): void {
    const el = document.getElementById('hud-hit-flash');
    const now = performance.now();
    if (!el || now - this.lastHitFlash < 280) return;
    this.lastHitFlash = now;
    el.dataset.hitKind = kind;
    if (typeof el.animate === 'function') {
      for (const anim of el.getAnimations?.() ?? []) anim.cancel();
      el.animate([{ opacity: 0.42 }, { opacity: 0 }], {
        duration: this.prefersReducedMotion ? 110 : 340,
        easing: 'ease-out',
        fill: 'forwards',
      });
    } else {
      el.classList.remove('active');
      requestAnimationFrame(() => el.classList.add('active'));
    }
  }

  private lastLightningFlash = -Infinity;

  private triggerLightningFlash(): void {
    const el = document.getElementById('hud-lightning-flash');
    const now = performance.now();
    if (!el || now - this.lastLightningFlash < 330) return;
    this.lastLightningFlash = now;
    if (typeof el.animate === 'function') {
      for (const anim of el.getAnimations?.() ?? []) anim.cancel();
      el.animate([{ opacity: 0.36 }, { opacity: 0 }], {
        duration: this.prefersReducedMotion ? 110 : 280,
        easing: 'ease-out',
        fill: 'forwards',
      });
    } else {
      el.classList.remove('active');
      requestAnimationFrame(() => el.classList.add('active'));
    }
  }

  private pushBattleToast(text: string, kind: 'hit' | 'overtake' | 'cup'): void {
    const feed = document.getElementById('hud-battle-feed');
    if (!feed) return;
    const toast = document.createElement('div');
    toast.className = `battle-toast ${kind}`;
    toast.textContent = text;
    feed.appendChild(toast);
    while (feed.children.length > 3) {
      feed.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      toast.remove();
    }, 3000);
  }

  private readonly seenNameplates = new Set<number>();
  private lastClawOpacity = '';
  private lastLapText = '';
  private lastFpsText = '';
  private lastBuffKey = '';
  private lastWarnKey = '';
  private lastPingText = '';
  private lastPingTier = '';
  private lastSpecText = '';
  private lastFinishSec = '';
  private lastFinishLabel = '';
  private lastDriftPct = -1;
  private lastDriftFirstPct = -1;
  private lastItemImgSrc = '';
  private lastTcItemImgSrc = '';
  private lastItemCount = '';
  private lastItemName = '';
  private lastTcCount = '';
  private lastTouchShown: boolean | null = null;
  private lastResetLocked: boolean | null = null;
  private lastLookbackDisabled: boolean | null = null;

  private cacheHudElements(): void {
    const driftFill = document.getElementById('hud-drift-fill')!;
    this.hudEls = {
      skipRaceIntro: document.getElementById('skip-race-intro'),
      clawFade: document.getElementById('hud-claw-fade'),
      ghostGap: document.getElementById('hud-ghost-sector'),
      practicePanel: document.getElementById('practice-panel'),
      practiceMetrics: document.getElementById('practice-metrics'),
      aiDebug: document.getElementById('hud-ai-debug'),
      aiReadout: document.getElementById('hud-ai-readout'),
      aiTarget: document.getElementById('hud-ai-target'),
      aiBrake: document.getElementById('hud-ai-brake'),
      rankImg: document.getElementById('hud-rank-img') as HTMLImageElement,
      rankNumber: document.getElementById('hud-rank-number')!,
      lapText: document.getElementById('hud-lap-text')!,
      timeText: document.getElementById('hud-time-text')!,
      chapterBar: document.getElementById('hud-chapter-bar'),
      speedNum: document.getElementById('hud-speed-num')!,
      speedo: document.getElementById('hud-speedo'),
      fps: document.getElementById('hud-fps'),
      ping: document.getElementById('hud-ping'),
      pingMs: document.getElementById('hud-ping-ms'),
      spectator: document.getElementById('hud-spectator'),
      specBadge: document.getElementById('spec-target-badge'),
      finishCountdown: document.getElementById('hud-finish-countdown'),
      finishLabel: document.getElementById('hud-finish-label'),
      finishSec: document.getElementById('hud-finish-sec'),
      touchControls: document.getElementById('touch-controls'),
      tcReset: document.getElementById('tc-reset') as HTMLButtonElement | null,
      tcLookback: document.getElementById('tc-lookback') as HTMLButtonElement,
      driftFill,
      driftBar: driftFill.parentElement,
      itemSlot: document.getElementById('hud-item-slot')!,
      itemImg: document.getElementById('hud-item-img') as HTMLImageElement,
      itemCount: document.getElementById('hud-item-count')!,
      itemName: document.getElementById('hud-item-name')!,
      tcItem: document.getElementById('tc-item'),
      tcItemSvg: document.getElementById('tc-item-svg'),
      tcItemEmpty: document.getElementById('tc-item-empty-img') as HTMLImageElement | null,
      tcItemImg: document.getElementById('tc-item-img') as HTMLImageElement | null,
      tcItemCount: document.getElementById('tc-item-count')!,
      countdownStage: document.getElementById('hud-countdown-stage'),
      countdownSprites: {
        3: document.getElementById('hud-countdown-3') as HTMLImageElement | null,
        2: document.getElementById('hud-countdown-2') as HTMLImageElement | null,
        1: document.getElementById('hud-countdown-1') as HTMLImageElement | null,
        0: document.getElementById('hud-countdown-0') as HTMLImageElement | null,
      },
      wrongWay: document.getElementById('hud-wrong-way')!,
      inkOverlay: document.getElementById('hud-ink-overlay')!,
      speedLines: document.getElementById('hud-speed-lines'),
      buffBar: document.getElementById('hud-buff-bar'),
      buffLabel: document.getElementById('hud-buff-label'),
      buffFill: document.getElementById('hud-buff-fill'),
      turnHint: document.getElementById('hud-turn-hint'),
      turnArrow: document.getElementById('hud-turn-arrow'),
      shellWarning: document.getElementById('hud-shell-warning'),
      shellWarnImg: document.getElementById('hud-shell-warn-img') as HTMLImageElement | null,
      shellWarnText: document.getElementById('hud-shell-warn-text'),
      gapBar: document.getElementById('hud-gap-bar'),
      nameplates: document.getElementById('hud-nameplates'),
      courseGuide: document.getElementById('hud-course-guide')!,
      rearAssist: document.getElementById('hud-rear-assist')!,
      landingGuide: document.getElementById('hud-landing-guide')!,
      trainingGuide: document.getElementById('hud-training-guide')!,
    };
  }

  private updateHud(snap: HudSnapshot): void {
    const hud = this.hudEls;
    hud.skipRaceIntro?.classList.toggle('hidden', !this.engine.canSkipIntro);
    const nextClawOpacity = String(this.engine.getLocalKart()?.clawFade ?? 0);
    if (nextClawOpacity !== this.lastClawOpacity && hud.clawFade) {
      this.lastClawOpacity = nextClawOpacity;
      hud.clawFade.style.opacity = nextClawOpacity;
    }
    const ghostGap = hud.ghostGap;
    if (ghostGap) {
      ghostGap.classList.toggle('hidden', !snap.ghostSector);
      if (snap.ghostSector) {
        const { index, delta } = snap.ghostSector;
        ghostGap.classList.toggle('leading', delta <= 0);
        const text = `影子车 · 第 ${Math.ceil(index / 3)} 圈第 ${(index - 1) % 3 + 1} 段 · ${delta <= 0 ? '领先' : '落后'} ${Math.abs(delta).toFixed(2)}s`;
        if (ghostGap.textContent !== text) ghostGap.textContent = text;
      }
    }
    hud.practicePanel?.classList.toggle('hidden', !snap.practice);
    if (snap.practice && hud.practiceMetrics) {
      const { angle, boosts, distance, combo, score, hits, blocks } = snap.practice;
      const text = `漂移角 ${angle.toFixed(1)}° · 小喷 ${boosts} 次 · 滑行 ${distance.toFixed(0)} 米 · 连段 ${combo} · ${score} 分 · 靶车命中 ${hits} · 防守 ${blocks}`;
      if (hud.practiceMetrics.textContent !== text) hud.practiceMetrics.textContent = text;
    }
    hud.aiDebug?.classList.toggle('hidden', !snap.aiDebug);
    if (snap.aiDebug) {
      const debug = snap.aiDebug;
      const actions = { racing: '走线', box: '抢道具箱', merge: '并线', jump: '起跳' };
      const readout = hud.aiReadout;
      if (readout) {
        const label = `${debug.name} · ${actions[debug.action]} · 复位 ${debug.recoveries}`;
        if (readout.dataset.text !== label) {
          readout.dataset.text = label;
          readout.textContent = label;
        }
      }
      for (const [el, point] of [[hud.aiTarget, debug.target], [hud.aiBrake, debug.brake]] as const) {
        if (!el) continue;
        el.hidden = !point;
        if (point) {
          el.style.left = `${point.x}%`;
          el.style.top = `${point.y}%`;
        }
      }
    }
    if (!this.seenRaceControlsTip && !snap.isOnline && !snap.isIntro && snap.countdownPhase >= 0) {
      this.seenRaceControlsTip = true;
      let seen = false;
      try {
        seen = localStorage.getItem('mole_kart_race_controls_seen') === '1';
        localStorage.setItem('mole_kart_race_controls_seen', '1');
      } catch {
        // The in-memory flag covers the session when storage is disabled.
      }
      if (!seen) {
        const tip = document.getElementById('race-controls-tip')!;
        const text = document.getElementById('race-controls-tip-text')!;
        text.textContent = this.screens.race.classList.contains('touch-active')
          ? '赛车自动起步。按住漂移并转向，蓄力后松手小喷。'
          : '按油门起步。转向时按住漂移键，蓄力后松手小喷。';
        tip.classList.remove('hidden');
        const dismiss = () => tip.classList.add('hidden');
        document.getElementById('race-controls-tip-dismiss')!.onclick = dismiss;
        window.setTimeout(dismiss, 3000);
      }
    }
    const rankImg = hud.rankImg;
    const showRankIcon = snap.rank >= 1 && snap.rank <= (this.engine.isOnline ? 10 : 6);
    rankImg.classList.toggle('hidden', !showRankIcon);
    if (showRankIcon) {
      const path = this.rankIconPath(snap.rank, this.activeRaceEdition);
      if (rankImg.getAttribute('src') !== path) {
        rankImg.src = path;
        rankImg.alt = `#${snap.rank}`;
      }
    }
    const rankNumber = hud.rankNumber;
    rankNumber.classList.toggle('hidden', showRankIcon);
    if (!showRankIcon) {
      const rankLabel = `${snap.rank}/${snap.totalRacers}`;
      if (rankNumber.textContent !== rankLabel) rankNumber.textContent = rankLabel;
    }

    const lapText = snap.practice ? '练习' : `${snap.lap} / ${snap.totalLaps}`;
    if (lapText !== this.lastLapText) {
      this.lastLapText = lapText;
      hud.lapText.textContent = lapText;
    }
    this.setHudDigits(hud.timeText, this.formatTime(snap.timeSec));
    const chapterBar = hud.chapterBar;
    if (chapterBar) {
      const obj = snap.chapterObjective;
      chapterBar.classList.toggle('hidden', !obj);
      if (obj) {
        const starIcons = `${obj.stars}/3星`;
        const remSec = Math.ceil(obj.timeRemainingSec);
        const chapterKey = `${obj.modeTag}|${obj.progressLabel}|${starIcons}|${remSec}`;
        if (chapterBar.dataset.lastKey !== chapterKey) {
          chapterBar.dataset.lastKey = chapterKey;
          let tag = chapterBar.children[0] as HTMLSpanElement | undefined;
          let prog = chapterBar.children[1] as HTMLSpanElement | undefined;
          let stars = chapterBar.children[2] as HTMLSpanElement | undefined;
          let timeEl = chapterBar.children[3] as HTMLSpanElement | undefined;
          if (!tag || !prog || !stars || !timeEl) {
            tag = document.createElement('span');
            tag.className = 'hud-ch-tag';
            prog = document.createElement('span');
            stars = document.createElement('span');
            stars.className = 'hud-ch-stars mono';
            timeEl = document.createElement('span');
            timeEl.className = 'mono';
            chapterBar.replaceChildren(tag, prog, stars, timeEl);
          }
          tag.textContent = obj.modeTag;
          prog.textContent = obj.progressLabel;
          stars.textContent = starIcons;
          timeEl.textContent = `剩余 ${remSec}s`;
        }
      }
    }
    this.setHudDigits(hud.speedNum, String(snap.speedKmh));
    hud.speedo?.classList.toggle('boosting', snap.speedKmh >= 135 || snap.speedLinesActive);

    const fpsEl = hud.fps;
    if (fpsEl) {
      fpsEl.classList.toggle('hidden', !this.showFps);
      if (this.showFps) {
        const fpsText = `${snap.fps} FPS`;
        if (fpsText !== this.lastFpsText) {
          this.lastFpsText = fpsText;
          fpsEl.textContent = fpsText;
        }
      }
    }

    const pingEl = hud.ping;
    const pingText = hud.pingMs;
    if (pingEl && pingText) {
      pingEl.classList.toggle('hidden', !snap.isOnline);
      if (snap.isOnline) {
        const ms = snap.netPingMs ?? 0;
        const nextText = this.mp.isHost ? '主机' : `${ms > 0 ? ms : '--'} ms`;
        if (this.lastPingText !== nextText) {
          this.lastPingText = nextText;
          pingText.textContent = nextText;
        }
        const nextTier = ms <= 80 ? 'good' : ms <= 160 ? 'warn' : 'bad';
        if (this.lastPingTier !== nextTier) {
          this.lastPingTier = nextTier;
          pingEl.classList.remove('good', 'warn', 'bad');
          pingEl.classList.add(nextTier);
        }
      }
    }

    const specBar = hud.spectator;
    const specBadge = hud.specBadge;
    if (specBar && specBadge) {
      specBar.classList.toggle('hidden', !snap.isSpectating);
      if (snap.isSpectating) {
        const specText = `观战中 · #${snap.spectateRank ?? 1} ${snap.spectateName ?? '--'} (${snap.spectateSpeedKmh ?? 0} km/h)`;
        if (this.lastSpecText !== specText) {
          this.lastSpecText = specText;
          specBadge.textContent = specText;
        }
      }
    }

    const finEl = hud.finishCountdown;
    const finLabel = hud.finishLabel;
    const finSec = hud.finishSec;
    if (finEl && finLabel && finSec) {
      const active = snap.finishCountdownSec >= 0 && !this.engine.isFinished;
      finEl.classList.toggle('hidden', !active);
      finEl.classList.toggle('with-spec', active && snap.isSpectating);
      if (active) {
        const sec = Math.max(0, Math.ceil(snap.finishCountdownSec));
        const secStr = String(sec);
        if (this.lastFinishSec !== secStr) {
          this.lastFinishSec = secStr;
          finSec.textContent = secStr;
        }
        finEl.classList.toggle('urgent', sec <= 5);
        const label = snap.localFinishedWaiting
          ? '已冲线 · 结算倒计时'
          : `${snap.firstFinisherName || '领先车手'} 已冲线 · 结束倒计时`;
        if (this.lastFinishLabel !== label) {
          this.lastFinishLabel = label;
          finLabel.textContent = label;
        }
      }
    }

    const tcEl = hud.touchControls;
    if (tcEl) {
      const showTouch = (this.touchForceShow || this.isCoarsePointer) && !snap.isSpectating && !snap.localFinishedWaiting;
      if (this.lastTouchShown !== showTouch) {
        this.lastTouchShown = showTouch;
        if (!showTouch) this.releaseRearView();
        tcEl.classList.toggle('hidden', !showTouch);
        this.screens.race.classList.toggle('touch-active', showTouch);
      }
    }

    const locked = snap.countdownPhase >= 1 || snap.isIntro;
    const tcReset = hud.tcReset;
    if (tcReset && this.lastResetLocked !== locked) {
      this.lastResetLocked = locked;
      tcReset.disabled = locked;
      tcReset.classList.toggle('is-disabled', locked);
    }
    const rearViewButton = hud.tcLookback;
    if (this.lastLookbackDisabled !== locked) {
      this.lastLookbackDisabled = locked;
      rearViewButton.disabled = locked;
      if (locked) this.releaseRearView();
    }

    const driftFill = hud.driftFill;
    const driftPct = Math.round(snap.driftCharge * 100);
    if (this.lastDriftPct !== driftPct) {
      this.lastDriftPct = driftPct;
      driftFill.style.width = `${driftPct}%`;
    }
    driftFill.classList.toggle('stage1', snap.driftLevel === 1);
    driftFill.classList.toggle('stage2', snap.driftLevel >= 2);
    const firstPct = Math.round(snap.driftFirstThreshold * 100);
    if (this.lastDriftFirstPct !== firstPct) {
      this.lastDriftFirstPct = firstPct;
      hud.driftBar?.style.setProperty('--first-charge', `${firstPct}%`);
    }

    // Item slot & touch item button icon sync
    const slot = hud.itemSlot;
    const tcItem = hud.tcItem;
    const tcItemSvg = hud.tcItemSvg;
    const tcItemEmpty = hud.tcItemEmpty;
    const tcItemImg = hud.tcItemImg;
    const tcCount = hud.tcItemCount;
    const touchHud = this.screens.race.classList.contains('touch-active');
    const count = snap.heldCount > 1 && !snap.isRoulette ? `×${snap.heldCount}` : '';
    if (this.lastTcCount !== count) {
      this.lastTcCount = count;
      tcCount.textContent = count;
    }
    tcCount.classList.toggle('hidden', !count);
    tcItem?.classList.toggle('roulette', snap.isRoulette);
    if (snap.heldProp === 'NONE' && !snap.isRoulette) {
      slot.classList.add('hidden');
      tcItem?.classList.remove('has-item');
      tcItemSvg?.classList.add('hidden');
      tcItemEmpty?.classList.remove('hidden');
      tcItemImg?.classList.add('hidden');
    } else {
      slot.classList.toggle('hidden', touchHud);
      slot.classList.toggle('roulette', snap.isRoulette);
      const showProp = snap.displayProp === 'NONE' ? 'MUSHROOM_ONE' : snap.displayProp;
      const iconPath = getPropIconPath(showProp);
      if (this.lastItemImgSrc !== iconPath) {
        this.lastItemImgSrc = iconPath;
        hud.itemImg.src = iconPath;
      }
      if (this.lastItemCount !== count) {
        this.lastItemCount = count;
        hud.itemCount.textContent = count;
      }
      const itemName = snap.isRoulette ? '抽取中...' : PROP_LABELS[snap.heldProp];
      if (this.lastItemName !== itemName) {
        this.lastItemName = itemName;
        hud.itemName.textContent = itemName;
      }
      tcItem?.classList.add('has-item');
      tcItemSvg?.classList.add('hidden');
      tcItemEmpty?.classList.add('hidden');
      if (tcItemImg) {
        if (this.lastTcItemImgSrc !== iconPath) {
          this.lastTcItemImgSrc = iconPath;
          tcItemImg.src = iconPath;
        }
        tcItemImg.classList.remove('hidden');
      }
    }

    // Countdown (pre-trimmed preloaded stage avoids vertical bounce or size jump)
    const cdStage = hud.countdownStage;
    const cdSprites = hud.countdownSprites;
    if (cdStage) {
      if (snap.countdownPhase >= 0) {
        const spriteSet: 'mk1' | 'mk2' = !this.engine.isOnline && this.activeRaceEdition === 'mk1' ? 'mk1' : 'mk2';
        if (this.preparedCountdownSet !== spriteSet) {
          this.prepareCountdownSprites(spriteSet);
        }
        cdStage.classList.remove('hidden');
        const phaseKey = Math.max(0, Math.min(3, Math.round(snap.countdownPhase))) as 0 | 1 | 2 | 3;
        if (this.lastCdPhase !== phaseKey) {
          this.lastCdPhase = phaseKey;
          for (const p of [3, 2, 1, 0] as const) {
            const sp = cdSprites[p];
            if (sp) sp.classList.remove('is-active');
          }
          const activeSprite = cdSprites[phaseKey];
          if (activeSprite) {
            void activeSprite.offsetWidth;
            activeSprite.classList.add('is-active');
          }
        }
      } else {
        if (this.lastCdPhase !== -1) {
          this.lastCdPhase = -1;
          for (const p of [3, 2, 1, 0] as const) {
            cdSprites[p]?.classList.remove('is-active');
          }
        }
        cdStage.classList.add('hidden');
      }
    }

    hud.wrongWay.classList.toggle('hidden', !snap.wrongWay);
    hud.inkOverlay.classList.toggle('hidden', !snap.inked);
    hud.speedLines?.classList.toggle('hidden', !snap.speedLinesActive);

    const buffEl = hud.buffBar;
    const buffLabel = hud.buffLabel;
    const buffFill = hud.buffFill;
    const buff = snap.thunderTime > 0 ? {
      label: `雷云 ${snap.thunderTime.toFixed(1)}s · 碰撞转移`,
      ratio: Math.min(1, snap.thunderTime / 8),
      color: '#b46bff',
    } : snap.buffBar;
    if (buffEl && buffLabel && buffFill) {
      buffEl.classList.toggle('hidden', !buff);
      if (buff) {
        const pct = `${Math.round(buff.ratio * 100)}%`;
        const buffKey = `${buff.label}|${pct}|${buff.color}`;
        if (buffKey !== this.lastBuffKey) {
          this.lastBuffKey = buffKey;
          if (buffLabel.textContent !== buff.label) buffLabel.textContent = buff.label;
          if (buffFill.style.width !== pct) buffFill.style.width = pct;
          if (buffFill.style.background !== buff.color) buffFill.style.background = buff.color;
        }
      }
    }

    // Turn hint
    const turnEl = hud.turnHint;
    const turnArrow = hud.turnArrow;
    if (turnEl && turnArrow) {
      turnEl.classList.toggle('hidden', !snap.turnHint);
      if (snap.turnHint) {
        const arrow = snap.turnHint.dir === 'left' ? '↰' : '↱';
        if (turnArrow.textContent !== arrow) turnArrow.textContent = arrow;
      }
    }

    // Incoming red/blue shell warning
    const warnEl = hud.shellWarning;
    const warnImg = hud.shellWarnImg;
    const warnTxt = hud.shellWarnText;
    if (warnEl && warnImg && warnTxt) {
      warnEl.classList.toggle('hidden', !snap.shellWarning);
      if (snap.shellWarning) {
        const dist = Math.round(snap.shellWarning.distance);
        const warnKey = `${snap.shellWarning.kind}:${dist}`;
        if (warnKey !== this.lastWarnKey) {
          this.lastWarnKey = warnKey;
          const icon = getPropIconPath(snap.shellWarning.kind === 'blue' ? 'TORTOISE_BLUE' : 'TORTOISE_RED');
          if (warnImg.getAttribute('src') !== icon) warnImg.src = icon;
          warnTxt.textContent =
            snap.shellWarning.kind === 'blue'
              ? `飞翼蓝球逼近 (${dist}m)`
              : `追踪红萝卜逼近 (${dist}m)`;
        }
      }
    }

    // Split-time gap bar
    const gapEl = hud.gapBar;
    if (gapEl) {
      const hasGap = !!snap.gapBar && (!!snap.gapBar.ahead || !!snap.gapBar.behind);
      gapEl.classList.toggle('hidden', !hasGap);
      if (hasGap && snap.gapBar) {
        const aText = snap.gapBar.ahead ? `▲ ${snap.gapBar.ahead.name} -${snap.gapBar.ahead.sec.toFixed(1)}s` : '';
        const bText = snap.gapBar.behind ? `▼ ${snap.gapBar.behind.name} +${snap.gapBar.behind.sec.toFixed(1)}s` : '';
        const gapKey = `${aText}|${bText}`;
        if (gapEl.dataset.lastKey !== gapKey) {
          gapEl.dataset.lastKey = gapKey;
          let aheadSpan = gapEl.children[0] as HTMLSpanElement | undefined;
          let sepSpan = gapEl.children[1] as HTMLSpanElement | undefined;
          let behindSpan = gapEl.children[2] as HTMLSpanElement | undefined;
          if (!aheadSpan || !sepSpan || !behindSpan) {
            aheadSpan = document.createElement('span');
            aheadSpan.className = 'hud-gap-ahead';
            sepSpan = document.createElement('span');
            sepSpan.textContent = '|';
            behindSpan = document.createElement('span');
            behindSpan.className = 'hud-gap-behind';
            gapEl.replaceChildren(aheadSpan, sepSpan, behindSpan);
          }
          aheadSpan.hidden = !aText;
          if (aText) aheadSpan.textContent = aText;
          sepSpan.hidden = !(aText && bText);
          behindSpan.hidden = !bText;
          if (bText) behindSpan.textContent = bText;
        }
      }
    }

    // 3D overhead nameplates
    const npContainer = hud.nameplates;
    if (npContainer) {
      const seen = this.seenNameplates;
      seen.clear();
      for (const np of snap.nameplates) {
        seen.add(np.id);
        let el = this.nameplateEls.get(np.id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'hud-nameplate';
          npContainer.appendChild(el);
          this.nameplateEls.set(np.id, el);
        }
        if (el.style.display === 'none') el.style.display = '';
        const text = `#${np.rank} ${np.name}`;
        if (el.dataset.label !== text) {
          el.dataset.label = text;
          el.textContent = text;
        }
        const tx = `translate3d(${np.x}px, ${np.y}px, 0) translate(-50%, -100%)`;
        if (el.dataset.tx !== tx) {
          el.dataset.tx = tx;
          el.style.transform = tx;
        }
      }
      for (const [id, el] of this.nameplateEls) {
        if (!seen.has(id) && el.style.display !== 'none') {
          el.style.display = 'none';
        }
      }
    }

    if (snap.minimapUpdate) {
      this.minimapHud.update(snap.minimapUpdate);
    }
    const courseGuide = hud.courseGuide;
    const rear = hud.rearAssist;
    const landing = hud.landingGuide;
    rear.hidden = !snap.rearStartAssist;
    landing.hidden = !snap.landingCue;
    if (snap.landingCue) {
      const label = snap.landingCue.kind === 'landing' ? '落点已标记 · 距起跳' : '坡顶后路线已标记 · 前方';
      const distance = Math.ceil(snap.landingCue.distance / 5) * 5;
      const message = `${label} ${distance} m`;
      if (landing.dataset.cue !== message) {
        landing.dataset.cue = message;
        landing.textContent = message;
      }
    }
    const training = hud.trainingGuide;
    training.hidden = !snap.trainingCue || !!snap.landingCue;
    if (snap.trainingCue && training.textContent !== snap.trainingCue) training.textContent = snap.trainingCue;
    courseGuide.classList.toggle('hidden', !snap.rearStartAssist && !snap.landingCue && !snap.trainingCue);
  }

  private renderResultsRows(results: RacerResult[]): void {
    this.resultsCtrl.renderResultsRows(results);
  }

  private showResults(results: RacerResult[]): void {
    this.resultsCtrl.showResults(results);
  }

  private formatTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec * 100) % 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }
}
/*! nk-origin:NyxKy */
