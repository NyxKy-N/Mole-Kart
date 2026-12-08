import { expandStartingGrid, shuffled } from './RaceStartingGrid';
import { drawAiRoster, raceLaps } from './RaceDraw';
import { HitReplay } from './HitReplay';
import * as THREE from 'three';
import { AssetLoader, type AnimatedUvMat, type LoadedTrack } from '../assets/AssetLoader';
import { fitSkyBalloonDome } from '../assets/TrackGapPads';
import type { TrackPlacementLayout } from '../assets/TrackPlacementLayout';
import type { MultiplayerManager } from '../net/MultiplayerManager';
import {
  baseTrackKey,
  isGlacierTrack,
  trackRecordId,
  DEFAULT_KEY_BINDINGS,
  type AiDifficulty,
  type AssembledKart,
  type CameraMode,
  type CarAccessoriesConfig,
  type CarInfo,
  type ChapterCompletionResult,
  type ChapterLevelConfig,
  type ChapterObjectiveSnapshot,
  type CharacterInfo,
  type ControlMode,
  type GameEdition,
  type HandlingPreset,
  type KeyBindings,
  type MinimapSetupData,
  type MinimapUpdateData,
  type NetCompactKartTuple,
  type NetItemEffectEvent,
  type NetItemSnapshot,
  type NetKartState,
  type NetMessage,
  type NetRacePreparePayload,
  type PropType,
  type QualityLevel,
  type RaceMode,
  type RacerResult,
  type TrackInfo,
} from '../types';
import { Haptics, TiltSteerController, WakeLockManager } from '../ui/MobileSensors';
import { AudioManager } from './AudioManager';
import { TrackAmbientAudio } from './TrackAmbientAudio';
import { TrackSurfaceAudio } from './TrackSurfaceAudio';
import { DrivingFeedback } from './DrivingFeedback';
import { IceCrushers } from './IceCrushers';
import { ColdFountains } from './ColdFountains';
import { CameraController } from './CameraController';
import { ONLINE_COUNTDOWN_SECONDS, ONLINE_INTRO_SECONDS, RaceIntro, type RaceIntroMode } from './RaceIntro';
import { DEFAULT_ULTRA_OPTIONS, UltraRaceRenderer } from './UltraRaceRenderer';
import { FunMaker } from './FunMaker';
import { RacePodium } from './RacePodium';
import { RaceWeather } from './RaceWeather';
import { CourseHazards } from './CourseHazards';
import { RaceTelemetry } from './RaceTelemetry';
import { GhostSystem, type GhostRecord } from './GhostSystem';
import { ItemSystem } from './ItemSystem';
import { KartAI } from './KartAI';
import { LandingGuide, type LandingCue } from './LandingGuide';
import { applyCarAccessories, KartEntity, resolveKartCollisions, type KartInput } from './KartPhysics';
import { RaceGraph } from './RaceGraph';
import { TrackActors, tentacleHitsKart } from './TrackActors';
import { VolcanoEruption } from './VolcanoEruption';
import { DragonFire } from './DragonFire';
import { PirateCannons } from './PirateCannons';
import { TrackCollision } from './TrackCollision';
import { addPracticeJumpMarkers, getPracticeStops, resolvePracticeCheckpoint, stagedApproach, type PracticeCheckpoint, type PracticeStop } from './PracticeTrackTools';
import { VfxSystem } from './VfxSystem';

export interface HudBuffInfo {
  label: string;
  ratio: number;
  color: string;
}

export interface HudGapInfo {
  ahead: { name: string; sec: number } | null;
  behind: { name: string; sec: number } | null;
}

export interface HudNameplate {
  id: number;
  name: string;
  rank: number;
  x: number;
  y: number;
  isHero: boolean;
}

export interface HudSnapshot {
  ghostSector?: { index: number; delta: number };
  practice?: { angle: number; boosts: number; distance: number; combo: number; score: number; hits: number; blocks: number };
  aiDebug?: { name: string; action: 'racing' | 'box' | 'merge' | 'jump'; recoveries: number;
    target?: { x: number; y: number }; brake?: { x: number; y: number } };
  rank: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  timeSec: number;
  speedKmh: number;
  driftLevel: number;
  driftCharge: number;
  driftFirstThreshold: number;
  heldProp: PropType;
  displayProp: PropType;
  heldCount: number;
  isRoulette: boolean;
  wrongWay: boolean;
  inked: boolean;
  thunderTime: number;
  countdownPhase: number; // 3, 2, 1, 0(GO!), -1(hidden)
  isIntro: boolean;
  minimapUpdate: MinimapUpdateData | null;
  isOnline: boolean;
  netPingMs: number | null;
  isSpectating: boolean;
  spectateName?: string;
  spectateRank?: number;
  spectateSpeedKmh?: number;
  spectateIndex?: number;
  finishCountdownSec: number;
  firstFinisherName: string;
  localFinishedWaiting: boolean;
  buffBar: HudBuffInfo | null;
  turnHint: { dir: 'left' | 'right'; angleDeg: number } | null;
  rearStartAssist: boolean;
  landingCue: LandingCue | null;
  trainingCue?: string;
  shellWarning: { kind: 'red' | 'blue'; distance: number } | null;
  gapBar: HudGapInfo | null;
  speedLinesActive: boolean;
  slipstreamActive: boolean;
  chapterObjective?: ChapterObjectiveSnapshot | null;
  fps: number;
  nameplates: HudNameplate[];
}

const NOVICE_TRAINING_CUES = [
  '控车练习 · 加速后沿内外线转弯',
  '漂移练习 · 入弯按住漂移，蓄力后松开',
  '加速练习 · 对准并驶过加速带',
  '飞跃练习 · 对准跳台，留足助跑',
  '道具练习 · 拾取道具箱，抽取结束后使用',
] as const;


const AI_PERFECT_START_CHANCE: Record<AiDifficulty, number> = {
  beginner: 0.05, easy: 0.10, normal: 0.20, hard: 0.32, expert: 0.44, master: 0.56, legend: 0.68,
};

export class GameEngine {
  public renderer: THREE.WebGLRenderer;
  public scene = new THREE.Scene();
  public camera: THREE.PerspectiveCamera;

  public audio = new AudioManager();
  public tiltCtrl = new TiltSteerController();
  public wakeLock = new WakeLockManager();

  private showcaseStageRoot = new THREE.Group();
  private showcaseGroup = new THREE.Group();
  private showcaseAssembled: AssembledKart | null = null;
  private showcaseViewport?: HTMLElement;
  private showcaseWorldMode = false;
  private showcaseFullScreen = false;
  private showcaseBackdropReady = false;
  private showcaseTrack: LoadedTrack | null = null;
  private showcaseTrackId: string | null = null;
  private lastShowcaseTrackId: string | null = null;
  private showcaseGraph: RaceGraph | null = null;
  private showcaseTrackToken = 0;
  private showcaseCharToken = 0;
  private showcasePreloadTimer: number | null = null;
  private showcasePreloadIdleId: number | null = null;
  private showcasePreloadToken = 0;
  private loadingRaceToken: number | null = null;
  private prefetchedShowcase: {
    track: TrackInfo;
    promise: Promise<LoadedTrack | null>;
    loaded?: LoadedTrack;
    graph?: RaceGraph;
    stage?: { pos: THREE.Vector3; rotY: number; maxCamDist: number };
    texturesUploaded?: boolean;
  } | null = null;
  private showcaseMaxCameraDistance = 14;
  private showcaseResizeObserver?: ResizeObserver;
  private showcaseScrollHost: HTMLElement | null = null;
  private readonly showcaseMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private showcaseKey = '';
  private showcaseDisc: THREE.Mesh | null = null;
  private showcaseContactShadow?: { geometry: THREE.PlaneGeometry; material: THREE.MeshBasicMaterial; map: THREE.CanvasTexture };
  private showcaseAngle = 0;
  private showcaseFitRadius = 2.1;
  private showcaseFitHeight = 1.8;
  private showcaseDragging = false;
  private showcaseDragX = 0;
  private showcaseAutoResumeMs = 0;
  private readonly showcaseStageRaycaster = new THREE.Raycaster();
  private readonly onShowcaseViewportScroll = (): void => {
    if (this.isShowcase && this.showcaseWorldMode) this.frameShowcaseCamera();
  };
  private readonly tmpShowcaseCamLocal = new THREE.Vector3();
  private readonly tmpShowcaseLookLocal = new THREE.Vector3();
  private readonly tmpShowcaseCamWorld = new THREE.Vector3();
  private readonly tmpShowcaseLookWorld = new THREE.Vector3();

  private activeTrack: LoadedTrack | null = null;
  private collision: TrackCollision | null = null;
  private graph: RaceGraph | null = null;
  private itemSystem: ItemSystem | null = null;
  private vfx: VfxSystem | null = null;
  private trackActors: TrackActors | null = null;
  private readonly avoidClawRecovery = (pos: THREE.Vector3): boolean =>
    this.trackActors?.blocksClawRecoveryAt(pos) ?? false;
  private funMaker: FunMaker | null = null;
  private ghostSystem: GhostSystem | null = null;
  public readonly hitReplay = new HitReplay();

  public async auditItemBoxes(trackId: string, mirrored: boolean, reversed: boolean) {
    const loaded = await this.loader.loadTrack(trackId, undefined, mirrored, reversed);
    const graph = new RaceGraph(loaded.meta);
    const collision = new TrackCollision(loaded.collisionScene, loaded.meta, graph);
    try {
      return ItemSystem.planBoxPlacements(loaded.meta.propBoxes, collision, graph, loaded.meta.propBoxHeightOffsets);
    } finally {
      collision.dispose();
    }
  }

  public getGhostSectorTime(index: number): number | undefined {
    if (!this.graph || !this.ghostSystem) return undefined;
    return index === 0 ? 0 : this.ghostSystem.getSectorTime(this.graph, index);
  }

  private aiCourseLaunches?: { pos: [number, number, number]; distance: number }[];
  private aiJumpPlatforms: TrackInfo extends never ? never : import('../types').TrackTriggerBox[] = [];

  private setupAiCourseLaunches(): void {
    const graph = this.graph;
    const meta = this.activeTrack?.meta;
    this.aiCourseLaunches = undefined;
    this.aiJumpPlatforms = meta ? meta.jumpPlatforms.filter(pad => !pad.approachOnly) : [];
    if (!graph || !meta) return;
    if (!this.isReversedTrack && meta.id !== 'pirate_ship' && meta.id !== 'volcano') return;
    const pads = !this.isReversedTrack && meta.id === 'volcano'
      ? meta.jumpPlatforms.filter(pad => pad.direction === 'forward' && pad.landing)
      : [...meta.jumpPlatforms.filter(pad => !pad.approachOnly || pad.landing),
        ...meta.bouncePads.filter(pad => baseTrackKey(meta.id) === 'volcano' || pad.size[0] >= 12)];
    this.aiCourseLaunches = pads.flatMap(pad => {
      const [x, y, z] = pad.pos;
      const distance = graph.projectPosition(x, z, y, true).s;
      const main = graph.getMainLoopPointAtS(distance).pos;
      // Some old trigger markers belong to a shortcut above or beside the primary course.
      if ((!pad.landing || baseTrackKey(meta.id) === 'maple') && (Math.hypot(x - main.x, z - main.z) > 11 ||
        (graph.hasElevation && Math.abs(y - main.y) > 8))) return [];
      return [{ pos: pad.pos, distance }];
    });
  }
  private challengeGhost?: GhostRecord;
  private practice = false;
  private practiceCombo = 0;
  private practiceScore = 0;
  private lastPracticeBoostAt = -Infinity;
  private practiceGuide?: THREE.Line;
  private practiceCollision?: THREE.Group;
  private practiceStops: PracticeStop[] = [];
  private practiceTarget?: KartEntity;
  private previousOfflineAi = new Set<number>();
  private practiceTargetMode: 'still' | 'moving' | 'defense' = 'still';
  private practiceTargetTicket = 0;
  private practiceShellDelay = 0;
  private practiceHits = 0;
  public aiDebugEnabled = false;
  private landingGuide?: LandingGuide;

  public getPracticeStops(): ReadonlyArray<Pick<PracticeStop, 'kind' | 'distance'>> {
    if (!this.practice || !this.activeTrack || !this.graph || !this.collision) return [];
    if (!this.practiceStops.length) this.practiceStops = getPracticeStops(this.activeTrack.meta, this.graph, this.collision);
    return this.practiceStops;
  }

  public teleportPractice(index: number): boolean {
    if (!this.practice || this.isPaused || !Number.isInteger(index)) return false;
    const stop = this.practiceStops[index];
    return !!stop && this.movePracticeKart(stop.pos, stop.forward);
  }

  public getPracticeCheckpointKey(): string | undefined {
    if (!this.practice || !this.currentTrackInfo) return;
    return `${this.currentTrackInfo.id}:${Number(this.isReversedTrack)}:${Number(this.isMirroredTrack)}`;
  }

  public capturePracticeCheckpoint(): PracticeCheckpoint | undefined {
    const kart = this.getLocalKart();
    if (!this.practice || this.isPaused || !kart?.grounded || !this.graph || !this.collision ||
        (kart.surface !== 'road' && kart.surface !== 'boost')) return;
    const route = this.graph.projectPosition(kart.pos.x, kart.pos.z, kart.pos.y);
    const checkpoint = { pos: kart.pos.toArray(), yaw: Math.atan2(route.tangentX, route.tangentZ) };
    if (resolvePracticeCheckpoint(checkpoint, this.collision)) return checkpoint;
  }

  public restorePracticeCheckpoint(checkpoint: PracticeCheckpoint): boolean {
    if (!this.practice || this.isPaused || !this.collision) return false;
    const stop = resolvePracticeCheckpoint(checkpoint, this.collision);
    return !!stop && this.movePracticeKart(stop.pos, stop.forward);
  }

  private movePracticeKart(pos: THREE.Vector3, forward: THREE.Vector3): boolean {
    const kart = this.getLocalKart();
    if (!kart) return false;
    this.itemSystem?.cancelDragItem(kart);
    kart.reset(pos, forward);
    this.introTimer = 0;
    this.countdownTimer = 0;
    this.rocketArmed = false;
    this.practiceCombo = 0;
    this.lastPracticeBoostAt = -Infinity;
    this.cameraCtrl.reset(kart, this.camera);
    return true;
  }

  public togglePracticeCollision(): boolean {
    if (!this.practice || !this.activeTrack || !this.collision) return false;
    if (!this.practiceCollision) {
      this.practiceCollision = this.collision.createPracticeWireframe();
      addPracticeJumpMarkers(this.practiceCollision, this.activeTrack.meta);
      this.scene.add(this.practiceCollision);
      return true;
    }
    this.practiceCollision.visible = !this.practiceCollision.visible;
    return this.practiceCollision.visible;
  }

  public grantPracticeItem(item: PropType): void {
    if (!this.practice || this.isPaused || item === 'NONE') return;
    const kart = this.getLocalKart();
    if (!kart) return;
    this.itemSystem?.cancelDragItem(kart);
    kart.heldProp = item;
    kart.heldCount = 1;
    kart.goldenMushroomTimer = 0;
    kart.rouletteTimer = 0;
  }

  public async placePracticeTarget(mode: 'still' | 'moving' | 'defense'): Promise<boolean> {
    const kart = this.getLocalKart(), graph = this.graph, collision = this.collision;
    if (!this.practice || this.isPaused || !kart?.grounded || !graph || !collision) return false;
    const sample = graph.projectPosition(kart.pos.x, kart.pos.z, kart.pos.y);
    let setup: ReturnType<typeof graph.getMainLoopPointAtS> | undefined;
    for (const distance of mode === 'defense' ? [-18, -24, -12] : [18, 24, 12]) {
      const point = graph.getMainLoopPointAtS(sample.s + distance);
      const floor = collision.raycastRoadColumn(point.pos.x, point.pos.z, kart.pos.y);
      point.pos.y = floor.y + 0.08;
      if (floor.hit && Math.abs(floor.y - kart.pos.y) < 3.2 &&
        collision.isClearOfPlacedModels(point.pos) && !collision.resolveWalls(point.pos.clone(), new THREE.Vector3(), 1.2) &&
        Math.hypot(point.pos.x - kart.pos.x, point.pos.z - kart.pos.z) > 8) {
        setup = point;
        break;
      }
    }
    if (!setup) return false;
    this.removePracticeTarget();
    const ticket = this.practiceTargetTicket;
    const visual = await this.loader.createAssembledKart(kart.character.key, kart.car.key);
    if (ticket !== this.practiceTargetTicket || !this.practice) {
      this.disposeAssembledKart(visual);
      return false;
    }
    const id = 100 + ticket;
    const target = new KartEntity(id, false, kart.character, visual, 'ai', '道具练习靶', null, kart.car);
    target.reset(setup.pos, new THREE.Vector3(setup.tangentX, 0, setup.tangentZ));
    this.scene.add(visual.root);
    this.karts.push(target);
    this.aiControllers.set(id, new KartAI(id, 'easy', this.isMirroredTrack));
    this.practiceTarget = target;
    this.practiceTargetMode = mode;
    this.practiceShellDelay = mode === 'defense' ? 0.9 : 0;
    if (mode === 'defense') this.grantPracticeItem('BANANA');
    return true;
  }

  public removePracticeTarget(): void {
    this.practiceTargetTicket++;
    const target = this.practiceTarget;
    if (!target) return;
    this.practiceTarget = undefined;
    this.practiceShellDelay = 0;
    this.aiControllers.delete(target.id);
    this.karts = this.karts.filter(entry => entry !== target);
    this.scene.remove(target.visual.root);
    this.disposeAssembledKart(target.visual);
  }

  public togglePracticeGuide(): boolean {
    if (!this.practiceGuide) return false;
    this.practiceGuide.visible = !this.practiceGuide.visible;
    return this.practiceGuide.visible;
  }

  private buildPracticeGuide(graph: RaceGraph, collision: TrackCollision): THREE.Line {
    const points: THREE.Vector3[] = [];
    let elevation = this.karts[0]?.pos.y ?? 0;
    for (let distance = 0; distance <= graph.lapLength; distance += 3) {
      const current = graph.getMainLoopPointAtS(distance);
      const ahead = graph.getMainLoopPointAtS(distance + 14);
      const turn = current.tangentX * ahead.tangentZ - current.tangentZ * ahead.tangentX;
      const offset = THREE.MathUtils.clamp(turn * 5, -4, 4);
      const x = current.pos.x - offset * current.tangentZ;
      const z = current.pos.z + offset * current.tangentX;
      const ground = collision.raycastRoadColumn(x, z, elevation);
      if (ground.hit) {
        elevation = ground.y;
        points.push(new THREE.Vector3(x, elevation + 0.12, z));
      }
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const guide = new THREE.LineLoop(geometry, new THREE.LineBasicMaterial({ color: 0x66edff, transparent: true, opacity: 0.75 }));
    guide.visible = false;
    this.scene.add(guide);
    return guide;
  }
  private cameraCtrl = new CameraController();

  private karts: KartEntity[] = [];
  private aiControllers = new Map<number, KartAI>();
  private animatedMats: AnimatedUvMat[] = [];
  private volcanoShadowGeometry?: THREE.PlaneGeometry;
  private volcanoShadowMaterial?: THREE.MeshBasicMaterial;
  private volcanoTraps: {
    obj: THREE.Object3D;
    shadow?: THREE.Mesh;
    center: THREE.Vector3;
    groundY: number;
    axisX: THREE.Vector2;
    axisZ: THREE.Vector2;
    halfX: number;
    halfZ: number;
    baseY: number;
    phase: number;
    lift: number;
    prevLift: number;
  }[] = [];
  private skyBalls: {
    obj: THREE.Object3D;
    baseScale: THREE.Vector3;
    center: THREE.Vector3;
    radius: number;
    squish: number;
  }[] = [];

  private keys = new Set<string>();
  public touchInput: {
    throttle: number;
    steer: number;
    drift: boolean;
    useItem: boolean;
    lookBack: boolean;
    throwDir: -1 | 0 | 1;
  } = { throttle: 0, steer: 0, drift: false, useItem: false, lookBack: false, throwDir: 0 };
  public keyBindings: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  private boundKeys = new Set<string>(Object.values(DEFAULT_KEY_BINDINGS));

  public setKeyBindings(kb: KeyBindings): void {
    this.keyBindings = { ...kb };
    this.boundKeys = new Set<string>(Object.values(kb));
  }

  public isShowcase = false;
  public isRacing = false;
  public isPaused = false;
  public isFinished = false;
  public isOnline = false;
  public isOnlineHost = false;
  public isSpectating = false;
  public autoDrive = false;
  public raceMode: RaceMode = 'prop';
  public raceTotalLaps = 3;
  public aiDifficulty: AiDifficulty = 'normal';
  public isReversedTrack = false;
  public isMirroredTrack = false;
  public isCrazyItems = false;
  public controlMode: ControlMode = 'manual';
  private handlingPreset: HandlingPreset = 'classic';
  public qualityLevel: QualityLevel = 'high';
  public introMode: RaceIntroMode = 'full';
  private raceIntro?: RaceIntro;
  private introSkipped = false;
  private ultraOptions = DEFAULT_ULTRA_OPTIONS;
  private readonly ultraRenderer: UltraRaceRenderer;
  public turnHintEnabled = true;

  public currentTrackInfo: TrackInfo | null = null;
  public currentCharInfo: CharacterInfo | null = null;
  public currentCarInfo: CarInfo | null = null;

  private mp: MultiplayerManager | null = null;
  private localKartIndex = 0;
  private spectateIndex = 0;
  private waitingForRaceGo = false;
  private pendingRejoinSnapshot = false;
  private isRejoiningRace = false;
  private localDragHoldGuardUntil = 0;
  private syncedCountdownPhase = 4;
  private itemReqCooldown = 0;
  private announcedFinishedKarts = new Set<number>();
  private npcStunCooldowns = new Map<number, number>();
  private raceLoadToken = 0;
  private activeRaceLoadAborts = new Set<() => void>();
  private sortedKarts: KartEntity[] = [];
  private lastSavedNewRecord = false;
  private volcanoClock = 0;
  private volcanoEruption: VolcanoEruption | null = null;
  private dragonFire: DragonFire | null = null;
  private trackAmbientAudio: TrackAmbientAudio | null = null;
  private trackSurfaceAudio: TrackSurfaceAudio | null = null;
  private drivingFeedback = new DrivingFeedback();
  private nextCollisionFx = 0;
  private iceCrushers: IceCrushers | null = null;
  private coldFountains: ColdFountains | null = null;
  private pirateCannons: PirateCannons | null = null;
  private activeChapter: ChapterLevelConfig | null = null;
  private chapterLeadSec = 0;
  private chapterCollisionCount = 0;
  private finishCountdown = -1;
  private firstFinisherName = '';
  private minimapRacers: MinimapUpdateData['racers'] = [];
  private minimapBoxes: MinimapUpdateData['itemBoxes'] = [];
  private minimapShells: MinimapUpdateData['blueShells'] = [];
  private readonly minimapUpdate: MinimapUpdateData = {
    racers: this.minimapRacers,
    itemBoxes: this.minimapBoxes,
    blueShells: this.minimapShells,
  };
  private turnHintCacheKey = '';
  private turnHintCacheValue: ReturnType<RaceGraph['getUpcomingTurnHint']> = null;
  private lastFinishWarnSec = 16;
  private localFinishNotified = false;

  private introTimer = 0;
  private countdownTimer = 0;
  private prevCountdownNum = 4;
  private rocketArmed = false;
  private onlineStartAtLocalMs = 0;
  private raceElapsed = 0;
  private totalElapsed = 0;
  private physicsAccum = 0;
  private rafId = 0;
  private lastFrameMs = 0;
  private contextLost = false;
  private consecutiveRenderErrors = 0;

  // Audio, VFX, Telemetry & State trackers
  private activePowerBgm: 52001 | 52702 | null = null;
  private prevHeroLap = 1;
  private prevHeroRank = 0;
  private rankChimeCooldown = 0;
  private prevHeroStunned = false;
  private prevHeroSpinout = false;
  private prevHeroBig = false;
  private prevHeroSmall = false;
  private prevHeroInkedTimer = 0;
  private prevHeroBoost = false;
  private prevHeroDriftLevel = 0;
  private prevHeroSpeed = 0;
  private prevLeaderId = -1;
  private lapStartSec = 0;
  public readonly raceTelemetry = new RaceTelemetry();
  public bananaBlockCount = 0;
  private podium?: RacePodium;
  private readonly tmpPodiumCenter = new THREE.Vector3();
  private raceWeather?: RaceWeather;
  private courseHazards?: CourseHazards;

  public showResultsPodium(results: RacerResult[]): void {
    this.podium?.dispose();
    this.podium = undefined;
    const viewport = document.getElementById('results-podium');
    const winners = results.filter(result => result.finished).slice(0, 3)
      .map(result => this.karts.find(kart => kart.id === result.id))
      .filter((kart): kart is KartEntity => !!kart);
    if (viewport && winners.length) {
      const hiddenKarts = new Map<KartEntity, boolean>();
      for (const kart of this.karts) {
        hiddenKarts.set(kart, kart.visual.root.visible);
        kart.visual.root.visible = false;
      }
      this.itemSystem?.setVisible(false);
      this.vfx?.setVisible(false);
      this.landingGuide?.setVisible(false);
      this.podium = new RacePodium(viewport, winners, {
        scene: this.scene,
        graph: this.graph,
        collision: this.collision,
        useUltraShadows: this.qualityLevel === 'ultra' && this.ultraOptions.shadows,
        onDispose: () => {
          for (const [kart, visible] of hiddenKarts) {
            if (this.karts.includes(kart)) kart.visual.root.visible = visible;
          }
          this.itemSystem?.setVisible(true);
          this.vfx?.setVisible(true);
        },
      });
    }
    if (this.podium) void this.audio.playSfx('race-podium', 0.78);
    const winner = winners[0];
    const local = this.getLocalKart();
    if (winner && (!local || !results.some(result => result.id === local.id && result.rank <= 3))) {
      this.audio.playVoice(winner.character.id, 'success', winner.character.voices);
    }
  }
  private bestLocalLapSec: number | null = null;
  private prevKartBoosts = new Map<number, boolean>();
  private shellFlybyCooldowns = new Map<number, number>();
  private battleFeedCooldown = 0;

  // FPS measurement
  private fpsFrames = 0;
  private fpsTimer = 0;
  private currentFps = 60;

  // Scratch vectors
  private tmpListenerRight = new THREE.Vector3(1, 0, 0);
  private tmpProj = new THREE.Vector3();
  private tmpWorldPos = new THREE.Vector3();

  public onHudUpdate?: (snap: HudSnapshot) => void;
  public onRaceFinish?: (results: RacerResult[]) => void;
  public onLocalItemBoxPickup?: () => void;
  public onBanner?: (text: string, kind: 'rocket' | 'lap' | 'final') => void;
  public onLightningFlash?: () => void;
  public onLocalHitFlash?: (kind: 'hit' | 'electric' | 'flat') => void;
  public onLocalBattleFeed?: (text: string, kind: 'hit' | 'overtake' | 'cup') => void;
  public onChapterFinish?: (res: ChapterCompletionResult) => void;

  constructor(private canvas: HTMLCanvasElement, public loader = new AssetLoader()) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.ultraRenderer = new UltraRaceRenderer(this.renderer, this.scene);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.loader.setMaxAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 1400);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);

    this.canvas.addEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
    window.addEventListener('pointermove', this.handleCanvasPointerMove);
    window.addEventListener('pointerup', this.handleCanvasPointerUp);
    window.addEventListener('pointercancel', this.handleCanvasPointerUp);
  }

  async init(): Promise<void> {
    if (!this.loader.config) await this.loader.init();
    this.audio.setManifest(this.loader.audioManifest, this.loader.config.soundsMeta);
    this.audio.setSoundsMeta(this.loader.config.soundsMeta);
    this.audio.setCharacterVoices(this.loader.config.characters);
    this.setupDefaultLights();
    this.startLoop();
  }

  public setHandlingPreset(preset: HandlingPreset): void {
    this.handlingPreset = preset;
    const localKart = this.getLocalKart();
    if (localKart) localKart.handlingPreset = preset;
  }

  public setCameraPreferences(mode: CameraMode, followSlope: boolean, shakeStrength = 1): void {
    this.cameraCtrl.setMode(mode);
    this.cameraCtrl.followSlope = followSlope;
    this.cameraCtrl.shakeStrength = shakeStrength;
  }

  public setControlMode(mode: ControlMode): void {
    this.controlMode = mode;
    const localKart = this.getLocalKart();
    if (localKart) {
      localKart.controlMode = mode;
    }
  }

  public setQuality(level: QualityLevel, options = this.ultraOptions): void {
    this.qualityLevel = level;
    this.ultraOptions = options;
    const nativeDpr = window.devicePixelRatio || 1;
    const dpr = level === 'ultra' || level === 'high' ? Math.min(nativeDpr, 2) : level === 'medium' ? Math.min(nativeDpr, 1.35) : 1.0;
    this.renderer.setPixelRatio(dpr);
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const targetAniso = level === 'ultra' ? 16 : level === 'high' ? 8 : level === 'medium' ? 4 : 1;
    this.loader.setMaxAnisotropy(Math.min(targetAniso, maxAniso));
    this.vfx?.setQuality(level);
    this.raceWeather?.setQuality(level);
    this.courseHazards?.setLowQuality(level === 'low');
    const showcaseMode = this.isShowcase && this.showcaseWorldMode;
    this.ultraRenderer.configure(this.activeTrack ?? this.showcaseTrack, level === 'ultra', options, showcaseMode);
    if (showcaseMode && this.showcaseAssembled) {
      this.applyShowcaseShadowFlags(this.showcaseAssembled, level === 'ultra' && options.shadows);
    }
  }

  public setTurnHintEnabled(enabled: boolean): void {
    this.turnHintEnabled = enabled;
  }

  public async setTiltSteerEnabled(enabled: boolean): Promise<boolean> {
    return this.tiltCtrl.setEnabled(enabled);
  }

  public setWakeLockActive(active: boolean): void {
    if (active) {
      void this.wakeLock.acquire();
    } else {
      void this.wakeLock.release();
    }
  }

  public getBestLocalLapSec(): number | null {
    return this.bestLocalLapSec;
  }

  private resolveCarInfo(char: CharacterInfo, car?: CarInfo): CarInfo {
    if (car) return car;
    const cars = this.loader.getCars();
    return (
      cars.find((c) => c.id === char.carId) ?? {
        id: char.carId,
        key: char.carKey,
        name: char.carName,
        stats: char.stats,
      }
    );
  }

  private setupDefaultLights(): void {
    this.scene.clear();
    const hemi = new THREE.HemisphereLight(0xfff8e7, 0x4b6378, 1.45);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(80, 140, 60);
    this.scene.add(dir);
    const rim = new THREE.DirectionalLight(0xcbe6ff, 0.55);
    rim.position.set(-70, 60, -80);
    this.scene.add(rim);
    const amb = new THREE.AmbientLight(0xffffff, 0.55);
    this.scene.add(amb);
  }

  private disposeAssembledKart(visual: AssembledKart): void {
    visual.root.removeFromParent();
    visual.driverAnimator.dispose();
    const skeletons = new Set<THREE.Skeleton>();
    visual.root.traverse((obj) => {
      const skinned = obj as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh && skinned.skeleton) {
        skeletons.add(skinned.skeleton);
      }
    });
    for (const skeleton of skeletons) {
      skeleton.dispose();
    }
    for (const mc of visual.matColors) {
      mc.mat.dispose();
    }
    const disposedMats = new Set<THREE.Material>();
    for (const flame of [visual.flameL, visual.flameR]) {
      if (!flame) continue;
      const mats = Array.isArray(flame.material) ? flame.material : [flame.material];
      for (const m of mats) {
        if (m && !disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
    }
    if (visual.missileMesh) {
      visual.missileMesh.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.userData.ownedGeometry) mesh.geometry.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
    }
  }

  public getShowcaseTrackId(): string | null {
    return this.showcaseWorldMode ? this.showcaseTrackId : null;
  }

  private applyShowcaseShadowFlags(assembled: AssembledKart, enabled: boolean): void {
    for (const root of [assembled.root, assembled.driverGroup]) {
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          m.castShadow = enabled && !mats.some((mat) => mat?.transparent);
          m.receiveShadow = enabled;
        }
      });
    }
  }

  private nextAnimationFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }

  private async preuploadTrackTextures(loaded: LoadedTrack, isAborted: () => boolean, budgetMs = 6): Promise<boolean> {
    const textures = new Set<THREE.Texture>();
    if (loaded.skyboxTex) textures.add(loaded.skyboxTex);
    loaded.visualScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mats = Array.isArray((obj as THREE.Mesh).material)
        ? ((obj as THREE.Mesh).material as THREE.Material[])
        : [(obj as THREE.Mesh).material as THREE.Material];
      for (const mat of mats) {
        if (!mat) continue;
        const std = mat as THREE.MeshStandardMaterial;
        for (const tex of [std.map, std.alphaMap, std.emissiveMap, std.bumpMap, std.roughnessMap, std.metalnessMap]) {
          if (tex) textures.add(tex);
        }
      }
    });
    const list = Array.from(textures);
    let sliceStart = performance.now();
    for (let i = 0; i < list.length; i++) {
      this.renderer.initTexture(list[i]);
      if (i + 1 < list.length && performance.now() - sliceStart >= budgetMs) {
        await this.nextAnimationFrame();
        if (isAborted()) return false;
        sliceStart = performance.now();
      }
    }
    return true;
  }

  private async preuploadShowcaseTextures(loaded: LoadedTrack, token: number, budgetMs = 6): Promise<boolean> {
    return this.preuploadTrackTextures(
      loaded,
      () => token !== this.showcaseTrackToken || !this.isShowcase || !this.showcaseWorldMode,
      budgetMs,
    );
  }

  private resolveShowcaseStageTransformFromScene(
    graph: RaceGraph,
    collisionScene: THREE.Group,
    meta: LoadedTrack['meta'],
  ): { pos: THREE.Vector3; rotY: number; maxCamDist: number } {
    const startGrid = meta.startGrid?.[0];
    const fallbackOrigin = startGrid
      ? new THREE.Vector3(startGrid.pos[0], startGrid.pos[1] + 0.10, startGrid.pos[2])
      : new THREE.Vector3(0, 0.10, 0);
    const fallbackRotY = startGrid
      ? Math.atan2(-startGrid.forward[0], -startGrid.forward[2])
      : 0;
    if (graph.lapLength <= 0) {
      return { pos: fallbackOrigin, rotY: fallbackRotY, maxCamDist: 14 };
    }

    const candidates = [0, 14, -14, 28, -28, 42];
    const routePt = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
    const regionBox = new THREE.Box3();
    for (const offsetS of candidates) {
      const s = ((offsetS % graph.lapLength) + graph.lapLength) % graph.lapLength;
      graph.getMainLoopPointAtS(s, routePt);
      regionBox.expandByPoint(routePt.pos);
    }
    regionBox.expandByVector(new THREE.Vector3(24, 0, 24));
    // Route graph nodes may omit Y (null -> 0) on elevated tracks such as Sky or Pirate Ship.
    regionBox.min.y = -1e5;
    regionBox.max.y = 1e5;

    collisionScene.updateMatrixWorld(true);
    const roadMeshes: THREE.Mesh[] = [];
    const obstacleMeshes: THREE.Mesh[] = [];
    const meshBox = new THREE.Box3();
    let colMinY = Infinity;
    let colMaxY = -Infinity;
    collisionScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      if (!meshBox.intersectsBox(regionBox)) return;
      const cat = (mesh.name.split('__')[0] || 'road').toLowerCase();
      if (cat === 'road' || cat === 'boost') {
        roadMeshes.push(mesh);
        obstacleMeshes.push(mesh);
        colMinY = Math.min(colMinY, meshBox.min.y);
        colMaxY = Math.max(colMaxY, meshBox.max.y);
      } else if (cat === 'wall' || cat === 'guardrail' || cat === 'propwall' || cat === 'offroad') {
        obstacleMeshes.push(mesh);
      }
    });
    if (!Number.isFinite(colMinY) || !Number.isFinite(colMaxY)) {
      colMinY = -100;
      colMaxY = 300;
    }

    const rayOrigin = new THREE.Vector3();
    const downDir = new THREE.Vector3(0, -1, 0);
    const hitNormal = new THREE.Vector3();
    const rayHits: THREE.Intersection[] = [];
    const rc = this.showcaseStageRaycaster as THREE.Raycaster & { firstHitOnly: boolean };

    const raycastLocalRoad = (x: number, z: number, preferredY: number): { hit: boolean; y: number; normalY: number } => {
      if (roadMeshes.length === 0) return { hit: false, y: preferredY, normalY: 1 };
      const topY = Math.max(colMaxY, preferredY) + 30;
      const botY = Math.min(colMinY, preferredY) - 30;
      rayOrigin.set(x, topY, z);
      this.showcaseStageRaycaster.set(rayOrigin, downDir);
      this.showcaseStageRaycaster.near = 0;
      this.showcaseStageRaycaster.far = Math.max(120, topY - botY);
      rc.firstHitOnly = false;
      rayHits.length = 0;
      this.showcaseStageRaycaster.intersectObjects(roadMeshes, false, rayHits);
      let bestHit: THREE.Intersection | undefined;
      let bestScore = Infinity;
      for (const h of rayHits) {
        const score = Math.abs(h.point.y - preferredY);
        if (!bestHit || score < bestScore) {
          bestHit = h;
          bestScore = score;
        }
      }
      if (!bestHit) return { hit: false, y: preferredY, normalY: 1 };
      let normalY = 1;
      if (bestHit.face) {
        hitNormal.copy(bestHit.face.normal).transformDirection(bestHit.object.matrixWorld);
        if (hitNormal.y < 0) hitNormal.negate();
        normalY = hitNormal.y;
      }
      return { hit: true, y: bestHit.point.y, normalY };
    };

    const raycastLocalObstacles = (origin: THREE.Vector3, dir: THREE.Vector3, distance: number): number => {
      if (obstacleMeshes.length === 0) return distance;
      this.showcaseStageRaycaster.set(origin, dir);
      this.showcaseStageRaycaster.near = 0.015;
      this.showcaseStageRaycaster.far = distance;
      rc.firstHitOnly = true;
      rayHits.length = 0;
      this.showcaseStageRaycaster.intersectObjects(obstacleMeshes, false, rayHits);
      return rayHits.length > 0 ? Math.min(distance, rayHits[0].distance) : distance;
    };

    const startGridY = startGrid?.pos?.[1];
    const originCheck = new THREE.Vector3();
    const dirCheck = new THREE.Vector3();
    let bestScore = -Infinity;
    const bestPos = new THREE.Vector3();
    const bestCamDir = new THREE.Vector3(0, 0, 1);
    let bestClearance = 14;
    let foundRoadHit = false;

    for (const offsetS of candidates) {
      const s = ((offsetS % graph.lapLength) + graph.lapLength) % graph.lapLength;
      graph.getMainLoopPointAtS(s, routePt);
      const hintY = (Math.abs(routePt.pos.y) < 1e-4 && startGridY !== undefined) ? startGridY : routePt.pos.y;
      let y = hintY;
      let flatScore = -10;
      const ground = raycastLocalRoad(routePt.pos.x, routePt.pos.z, hintY);
      if (ground.hit) {
        foundRoadHit = true;
        y = ground.y;
        flatScore = ground.normalY >= 0.85 ? 2 : ground.normalY >= 0.7 ? 0.5 : -2;
      }
      let highestRoadY = y;
      for (const radius of [1.2, 2.5]) {
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          const road = raycastLocalRoad(
            routePt.pos.x + Math.cos(angle) * radius,
            routePt.pos.z + Math.sin(angle) * radius,
            y,
          );
          if (road.hit && road.normalY >= 0.7 && Math.abs(road.y - y) <= 0.8) {
            highestRoadY = Math.max(highestRoadY, road.y);
          }
        }
      }
      const stageY = highestRoadY + 0.10;
      for (const sign of [-1, 1] as const) {
        dirCheck.set(routePt.tangentX * sign, 0, routePt.tangentZ * sign).normalize();
        originCheck.set(routePt.pos.x, stageY + 2.2, routePt.pos.z);
        const clearance = raycastLocalObstacles(originCheck, dirCheck, 16);
        const forwardBias = sign === -1 ? 1.5 : 0;
        const startBias = offsetS === 0 ? 1.2 : 0;
        const score = Math.min(clearance, 15) + flatScore * 3 + forwardBias + startBias;
        if (score > bestScore) {
          bestScore = score;
          bestPos.set(routePt.pos.x, stageY, routePt.pos.z);
          bestCamDir.copy(dirCheck);
          bestClearance = clearance;
        }
        if (offsetS === 0 && sign === -1 && ground.hit && flatScore >= 2 && clearance >= 14) {
          return {
            pos: bestPos,
            rotY: Math.atan2(bestCamDir.x, bestCamDir.z),
            maxCamDist: Math.max(5.5, bestClearance - 1.2),
          };
        }
      }
    }

    if (!foundRoadHit && startGrid) {
      return { pos: fallbackOrigin, rotY: fallbackRotY, maxCamDist: 14 };
    }

    return {
      pos: bestPos,
      rotY: Math.atan2(bestCamDir.x, bestCamDir.z),
      maxCamDist: Math.max(5.5, bestClearance - 1.2),
    };
  }

  private pickRandomShowcaseTrack(): TrackInfo | undefined {
    const tracks = this.loader.config?.tracks;
    if (!tracks?.length) return undefined;
    const candidates = tracks.filter((t) => !t.custom);
    const pool = candidates.filter((t) => t.id !== this.lastShowcaseTrackId);
    const pickFrom = pool.length > 0 ? pool : candidates;
    return pickFrom.length > 0 ? pickFrom[Math.floor(Math.random() * pickFrom.length)] : undefined;
  }

  public cancelShowcasePreload(): void {
    this.showcasePreloadToken++;
    if (this.showcasePreloadTimer !== null) {
      window.clearTimeout(this.showcasePreloadTimer);
      this.showcasePreloadTimer = null;
    }
    if (this.showcasePreloadIdleId !== null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(this.showcasePreloadIdleId);
      this.showcasePreloadIdleId = null;
    } else {
      this.showcasePreloadIdleId = null;
    }
  }

  private canRunShowcasePreload(): boolean {
    return Boolean(
      this.loader.config?.tracks?.length &&
      !this.isRacing &&
      !this.isShowcase &&
      !this.podium &&
      this.loadingRaceToken === null &&
      (typeof navigator === 'undefined' || navigator.onLine !== false),
    );
  }

  public prefetchShowcaseBackdrop(charKey?: string, carKey?: string): void {
    if (!this.canRunShowcasePreload()) return;
    this.loader.preloadShowcaseAssets(charKey, carKey);
    const candidates = this.loader.config.tracks.filter((t) => !t.custom);
    const hasDifferent = candidates.some((t) => t.id !== this.lastShowcaseTrackId);
    if (
      this.prefetchedShowcase &&
      candidates.some((t) => t.id === this.prefetchedShowcase!.track.id) &&
      (!hasDifferent || this.prefetchedShowcase.track.id !== this.lastShowcaseTrackId)
    ) {
      return;
    }

    const picked = this.pickRandomShowcaseTrack();
    if (!picked) return;
    this.cancelShowcasePreload();
    const token = this.showcasePreloadToken;
    const entry: NonNullable<GameEngine['prefetchedShowcase']> = {
      track: picked,
      promise: Promise.resolve(null),
    };
    this.prefetchedShowcase = entry;

    entry.promise = this.loader
      .loadTrack(picked.id, undefined, false, false, undefined, { skipCollisionBvh: true })
      .then(async (loaded) => {
        entry.loaded = loaded;
        if (token !== this.showcasePreloadToken || !this.canRunShowcasePreload()) {
          return loaded;
        }
        await this.nextAnimationFrame();
        if (token !== this.showcasePreloadToken || !this.canRunShowcasePreload()) {
          return loaded;
        }
        const graph = new RaceGraph(loaded.meta);
        const stage = this.resolveShowcaseStageTransformFromScene(graph, loaded.collisionScene, loaded.meta);
        entry.graph = graph;
        entry.stage = stage;
        const uploaded = await this.preuploadTrackTextures(
          loaded,
          () => token !== this.showcasePreloadToken || !this.canRunShowcasePreload(),
          3,
        );
        if (uploaded) entry.texturesUploaded = true;
        return loaded;
      })
      .catch(() => {
        if (this.prefetchedShowcase === entry) this.prefetchedShowcase = null;
        return null;
      });
  }

  public scheduleShowcasePreload(charKey?: string, carKey?: string, delayMs = 1100): void {
    this.cancelShowcasePreload();
    if (!this.canRunShowcasePreload()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const token = this.showcasePreloadToken;
    this.showcasePreloadTimer = window.setTimeout(() => {
      this.showcasePreloadTimer = null;
      if (token !== this.showcasePreloadToken || !this.canRunShowcasePreload()) return;
      const run = () => {
        this.showcasePreloadIdleId = null;
        if (token !== this.showcasePreloadToken) return;
        this.prefetchShowcaseBackdrop(charKey, carKey);
      };
      if (typeof requestIdleCallback === 'function') {
        this.showcasePreloadIdleId = requestIdleCallback(run, { timeout: 1500 });
      } else {
        run();
      }
    }, Math.max(0, delayMs));
  }

  private async loadShowcaseBackdropTrack(
    track: TrackInfo,
    token: number,
    prefetched?: NonNullable<GameEngine['prefetchedShowcase']> | null,
  ): Promise<void> {
    try {
      const wasPreloaded = Boolean(prefetched?.loaded);
      const loaded = prefetched?.loaded ??
        (await prefetched?.promise) ??
        (await this.loader.loadTrack(track.id, undefined, false, false, undefined, { skipCollisionBvh: true }));
      const isStale = () => token !== this.showcaseTrackToken || !this.isShowcase || !this.showcaseWorldMode;
      const cleanupLoaded = () => {
        if (loaded.transient) this.loader.disposeTrackData(loaded);
      };
      if (isStale()) {
        cleanupLoaded();
        return;
      }

      if (!wasPreloaded) {
        await this.nextAnimationFrame();
        if (isStale()) {
          cleanupLoaded();
          return;
        }
      }

      const graph = prefetched?.graph ?? new RaceGraph(loaded.meta);
      const stage = prefetched?.stage ?? this.resolveShowcaseStageTransformFromScene(graph, loaded.collisionScene, loaded.meta);

      this.applyTrackFog(loaded);
      const useUltra = this.qualityLevel === 'ultra';
      if (useUltra) {
        this.ultraRenderer.configure(loaded, true, this.ultraOptions, true);
        this.ultraRenderer.prepareShowcaseLights(this.camera, stage.pos);
        await this.nextAnimationFrame();
        if (isStale()) {
          this.ultraRenderer.detach();
          cleanupLoaded();
          return;
        }
      }

      if (!prefetched?.texturesUploaded) {
        const uploaded = await this.preuploadShowcaseTextures(loaded, token);
        if (!uploaded) {
          if (useUltra) this.ultraRenderer.detach();
          cleanupLoaded();
          return;
        }

        await this.nextAnimationFrame();
        if (isStale()) {
          if (useUltra) this.ultraRenderer.detach();
          cleanupLoaded();
          return;
        }
      }

      try {
        await this.renderer.compileAsync(loaded.visualScene, this.camera, this.scene);
      } catch {
        // Ignore headless shader precompile errors and allow normal render path.
      }
      if (isStale()) {
        if (useUltra) this.ultraRenderer.detach();
        cleanupLoaded();
        return;
      }

      this.showcaseStageRoot.position.copy(stage.pos);
      this.showcaseStageRoot.rotation.set(0, stage.rotY, 0);
      this.showcaseMaxCameraDistance = stage.maxCamDist;
      this.showcaseStageRoot.updateMatrixWorld(true);

      this.showcaseTrack = loaded;
      this.showcaseGraph = graph;
      this.animatedMats = loaded.animatedMats;
      const rs = loaded.meta.renderSettings;
      this.scene.background = loaded.skyboxTex ??
        (rs.backgroundColor ? new THREE.Color(...rs.backgroundColor) : new THREE.Color(0x6ec3f8));
      if (/^(?:(?:mk1|apk)_)?(?:manor|port)$/.test(loaded.meta.id)) {
        this.coldFountains = new ColdFountains(loaded.visualScene, this.scene);
      }
      this.freezeStaticTrackMatrices(loaded.visualScene);
      this.scene.add(loaded.visualScene);
      if (this.showcaseAssembled && useUltra && this.ultraOptions.shadows) {
        this.applyShowcaseShadowFlags(this.showcaseAssembled, true);
      }
      this.showcaseBackdropReady = true;
      if (this.showcaseViewport) this.showcaseViewport.dataset.showcaseReady = 'true';
      this.frameShowcaseCamera();
      this.camera.updateProjectionMatrix();
    } catch (error) {
      console.warn('Unable to load showcase backdrop track', error);
    }
  }

  async showShowcaseCharacter(
    char: CharacterInfo,
    car?: CarInfo,
    livery?: string,
    viewport?: HTMLElement,
    options?: { worldBackdrop?: boolean; fullScreen?: boolean; refreshBackdrop?: boolean },
  ): Promise<void> {
    const worldMode = Boolean(options?.worldBackdrop);
    const fullScreen = options?.fullScreen ?? worldMode;
    const resolvedCar = this.resolveCarInfo(char, car);
    const key = `${char.key}:${resolvedCar.key}:${livery ?? ''}`;
    if (
      this.isShowcase &&
      this.showcaseWorldMode === worldMode &&
      this.showcaseFullScreen === fullScreen &&
      !options?.refreshBackdrop &&
      this.showcaseKey === key &&
      this.showcaseViewport === viewport
    ) {
      return;
    }
    const keepWorld =
      this.isShowcase &&
      this.showcaseWorldMode &&
      worldMode &&
      this.showcaseFullScreen === fullScreen &&
      this.showcaseViewport === viewport &&
      !options?.refreshBackdrop;
    const resetFacing = this.showcaseKey !== key;

    if (!keepWorld) {
      if (!this.isShowcase) this.cleanupRace();
      this.hideShowcase();
      this.isShowcase = true;
      this.showcaseWorldMode = worldMode;
      this.showcaseFullScreen = Boolean(viewport && fullScreen);
      this.showcaseMaxCameraDistance = 14;
      this.setupDefaultLights();
      this.scene.background = new THREE.Color(worldMode ? 0x10213d : 0x162646);
      this.scene.fog = null;

      this.showcaseStageRoot.position.set(0, 0, 0);
      this.showcaseStageRoot.rotation.set(0, 0, 0);
      this.showcaseStageRoot.clear();
      this.scene.add(this.showcaseStageRoot);

      this.showcaseGroup = new THREE.Group();
      this.showcaseStageRoot.add(this.showcaseGroup);
      this.setShowcaseViewport(viewport, fullScreen);

      if (!worldMode) {
        const discGeo = new THREE.CylinderGeometry(2.8, 2.95, 0.25, 40);
        const discMat = new THREE.MeshStandardMaterial({ color: 0x264170, roughness: 0.35, metalness: 0.3 });
        const disc = new THREE.Mesh(discGeo, discMat);
        disc.position.y = -0.15;
        this.showcaseDisc = disc;
        this.showcaseGroup.add(disc);
      }
      this.addShowcaseContactShadows();

      if (worldMode) {
        const pre = this.prefetchedShowcase;
        this.prefetchedShowcase = null;
        this.cancelShowcasePreload();
        const candidates = this.loader.config.tracks.filter((t) => !t.custom);
        const hasDifferent = candidates.some((t) => t.id !== this.lastShowcaseTrackId);
        const usePrefetched = pre &&
          candidates.some((t) => t.id === pre.track.id) &&
          (!hasDifferent || pre.track.id !== this.lastShowcaseTrackId);
        const picked = usePrefetched ? pre.track : this.pickRandomShowcaseTrack();
        if (picked) {
          this.showcaseTrackId = picked.id;
          this.lastShowcaseTrackId = picked.id;
          if (viewport) viewport.dataset.showcaseTrack = picked.id;
          const trackToken = ++this.showcaseTrackToken;
          void this.loadShowcaseBackdropTrack(picked, trackToken, usePrefetched ? pre : null);
        }
      }
    } else {
      if (viewport !== this.showcaseViewport) {
        this.setShowcaseViewport(viewport, true);
      } else if (viewport && this.showcaseTrackId) {
        viewport.dataset.showcaseTrack = this.showcaseTrackId;
      }
      if (this.showcaseAssembled) {
        this.showcaseAssembled.driverGroup.removeFromParent();
        this.disposeAssembledKart(this.showcaseAssembled);
        this.showcaseAssembled = null;
      }
    }

    const charToken = ++this.showcaseCharToken;
    this.showcaseKey = key;
    this.showcaseFitRadius = 2.1;
    this.showcaseFitHeight = 1.8;
    this.showcaseDragging = false;
    if (resetFacing) {
      this.showcaseAngle = -0.18;
    }
    this.showcaseAutoResumeMs = performance.now() + 2600;
    this.showcaseGroup.rotation.y = this.showcaseAngle;

    const showcase = this.showcaseGroup;
    if (viewport) {
      viewport.dataset.previewState = 'loading';
      viewport.setAttribute('aria-busy', 'true');
    }
    let assembled: AssembledKart;
    try {
      assembled = await this.loader.createAssembledKart(char.key, resolvedCar.key);
    } catch (error) {
      if (this.isShowcase && this.showcaseGroup === showcase && charToken === this.showcaseCharToken && viewport) {
        viewport.dataset.previewState = 'error';
        viewport.removeAttribute('aria-busy');
        this.showcaseKey = '';
      }
      console.warn('Unable to load the kart showcase', error);
      return;
    }
    if (!this.isShowcase || this.showcaseGroup !== showcase || charToken !== this.showcaseCharToken) {
      this.disposeAssembledKart(assembled);
      return;
    }
    this.loader.applyKartLivery(assembled, livery);
    if (viewport) {
      delete viewport.dataset.previewState;
      viewport.removeAttribute('aria-busy');
    }
    this.showcaseAssembled = assembled;
    this.showcaseGroup.add(assembled.root, assembled.driverGroup);
    assembled.root.position.x = 0.62;
    assembled.driverGroup.rotation.set(0, -0.07, 0);
    assembled.driverGroup.position.set(-1.3, 0, 0.34);
    assembled.driverAnimator.startPreview(true);

    // Compute local bounds at identity stage transform so ground snap and fit math match boxed mode.
    const savedStagePos = this.showcaseStageRoot.position.clone();
    const savedStageRotY = this.showcaseStageRoot.rotation.y;
    const savedGroupRotY = this.showcaseGroup.rotation.y;
    this.showcaseStageRoot.position.set(0, 0, 0);
    this.showcaseStageRoot.rotation.y = 0;
    this.showcaseGroup.rotation.y = 0;
    this.showcaseStageRoot.updateMatrixWorld(true);
    const feet = new THREE.Box3().setFromObject(assembled.driverGroup, true).min.y;
    if (Number.isFinite(feet)) assembled.driverGroup.position.y = (worldMode ? -0.005 : -0.025) - feet;
    const subjects = new THREE.Box3().setFromObject(assembled.root);
    subjects.union(new THREE.Box3().setFromObject(assembled.driverGroup));
    if (!subjects.isEmpty()) {
      const x = Math.max(Math.abs(subjects.min.x), Math.abs(subjects.max.x));
      const z = Math.max(Math.abs(subjects.min.z), Math.abs(subjects.max.z));
      this.showcaseFitRadius = Math.max(1.6, Math.hypot(x, z));
      this.showcaseFitHeight = Math.max(1.5, subjects.max.y);
    }
    this.showcaseStageRoot.position.copy(savedStagePos);
    this.showcaseStageRoot.rotation.y = savedStageRotY;
    this.showcaseGroup.rotation.y = savedGroupRotY;
    this.showcaseStageRoot.updateMatrixWorld(true);

    if (worldMode && this.qualityLevel === 'ultra' && this.ultraOptions.shadows) {
      this.applyShowcaseShadowFlags(assembled, true);
    }
    this.frameShowcaseCamera();
    this.camera.updateProjectionMatrix();
  }

  private addShowcaseContactShadows(): void {
    if (!this.showcaseContactShadow) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
      gradient.addColorStop(0, '#081224b0');
      gradient.addColorStop(1, '#08122400');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
      const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
      this.showcaseContactShadow = { geometry, material, map };
    }
    const { geometry, material } = this.showcaseContactShadow;
    for (const [x, z, width, length] of [[.62, 0, 2.8, 3.4], [-1.3, .34, 1.2, 1.2]]) {
      const patch = new THREE.Mesh(geometry, material);
      patch.position.set(x, -.02, z);
      patch.scale.set(width, 1, length);
      this.showcaseGroup.add(patch);
    }
  }

  hideShowcase(): void {
    this.audio.stopSelectVoice(0.02);
    this.showcaseTrackToken++;
    this.showcaseCharToken++;
    this.isShowcase = false;
    this.showcaseWorldMode = false;
    this.showcaseFullScreen = false;
    this.showcaseBackdropReady = false;
    this.showcaseKey = '';
    this.showcaseTrackId = null;
    if (this.showcaseViewport) this.setShowcaseViewport();
    this.camera.clearViewOffset();
    this.showcaseDragging = false;
    this.ultraRenderer.detach();
    this.coldFountains?.dispose();
    this.coldFountains = null;
    this.trackSurfaceAudio = null;
    this.animatedMats = [];
    if (this.showcaseTrack) {
      this.showcaseTrack.visualScene.traverse((obj) => { obj.matrixAutoUpdate = true; });
      this.scene.remove(this.showcaseTrack.visualScene);
      if (this.showcaseTrack.transient) this.loader.disposeTrackData(this.showcaseTrack);
      this.showcaseTrack = null;
    }
    this.showcaseGraph = null;
    if (this.showcaseDisc) {
      this.showcaseDisc.geometry.dispose();
      const mats = Array.isArray(this.showcaseDisc.material)
        ? this.showcaseDisc.material
        : [this.showcaseDisc.material];
      for (const m of mats) m?.dispose();
      this.showcaseDisc = null;
    }
    if (this.showcaseAssembled) {
      this.showcaseAssembled.driverGroup.removeFromParent();
      this.disposeAssembledKart(this.showcaseAssembled);
      this.showcaseAssembled = null;
    }
    this.scene.remove(this.showcaseStageRoot);
    this.scene.remove(this.showcaseGroup);
    this.showcaseGroup.clear();
    this.showcaseStageRoot.clear();
    this.showcaseStageRoot.position.set(0, 0, 0);
    this.showcaseStageRoot.rotation.set(0, 0, 0);
    this.scene.background = new THREE.Color(0x0e1a36);
    this.scene.fog = null;
    this.handleResize();
  }

  setShowcaseViewport(viewport?: HTMLElement, fullScreen = this.showcaseFullScreen): void {
    const oldViewport = this.showcaseViewport;
    if (oldViewport && (oldViewport !== viewport || !viewport || !fullScreen)) {
      oldViewport.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    }
    if (oldViewport && oldViewport !== viewport) {
      this.showcaseResizeObserver?.disconnect();
      delete oldViewport.dataset.previewState;
      delete oldViewport.dataset.showcaseTrack;
      delete oldViewport.dataset.showcaseReady;
      oldViewport.removeAttribute('aria-busy');
    }
    if (!viewport || !fullScreen || oldViewport !== viewport) {
      this.showcaseScrollHost?.removeEventListener('scroll', this.onShowcaseViewportScroll);
      this.showcaseScrollHost = null;
    }
    this.showcaseFullScreen = Boolean(viewport && fullScreen);
    if (viewport) {
      if (typeof ResizeObserver !== 'undefined') {
        this.showcaseResizeObserver ??= new ResizeObserver(() => this.handleResize());
        this.showcaseResizeObserver.observe(viewport);
      }
      if (this.showcaseTrackId) viewport.dataset.showcaseTrack = this.showcaseTrackId;
      if (this.showcaseBackdropReady) viewport.dataset.showcaseReady = 'true';
      if (fullScreen) {
        if (this.canvas.parentElement !== document.body) document.body.prepend(this.canvas);
        viewport.removeEventListener('pointerdown', this.handleCanvasPointerDown);
        viewport.addEventListener('pointerdown', this.handleCanvasPointerDown);
        const scrollHost = viewport.closest('.screen') as HTMLElement | null;
        if (scrollHost && scrollHost !== this.showcaseScrollHost) {
          scrollHost.addEventListener('scroll', this.onShowcaseViewportScroll, { passive: true });
          this.showcaseScrollHost = scrollHost;
        }
      } else if (this.canvas.parentElement !== viewport) {
        viewport.appendChild(this.canvas);
      }
    } else if (this.canvas.parentElement !== document.body) {
      document.body.prepend(this.canvas);
    }
    this.showcaseViewport = viewport;
    this.handleResize();
  }

  private disposeVolcanoShadows(): void {
    for (const trap of this.volcanoTraps) trap.shadow?.removeFromParent();
    this.volcanoShadowGeometry?.dispose();
    this.volcanoShadowMaterial?.map?.dispose();
    this.volcanoShadowMaterial?.dispose();
    this.volcanoShadowGeometry = undefined;
    this.volcanoShadowMaterial = undefined;
  }

  private applyTrackStun(
    kart: KartEntity,
    duration: number,
    sfxId: number,
    impactStyle: 'banana' | 'electric' = 'banana',
  ): void {
    kart.triggerNpcStun(duration);
    this.vfx?.spawnHitImpact(kart.pos, impactStyle);
    this.vfx?.spawnStunSparks(kart.pos);
    if (kart.isPlayer) {
      this.onLocalHitFlash?.(impactStyle === 'electric' ? 'electric' : 'hit');
      void this.audio.playSfx(sfxId, 0.85);
      this.cameraCtrl.triggerShake(0.28, 0.25);
    }
    if (this.isOnlineHost && kart.controlType === 'remote') {
      const { x, y, z } = kart.pos;
      this.mp?.broadcastItemEffect({ kind: 'hit_spinout', kartId: kart.id, duration, sfxId, x, y, z, soft: true });
    }
  }

  private playEruptionCue(effect: Extract<NetItemEffectEvent, { kind: 'volcano_launch' | 'volcano_impact' }>): void {
    const observer = this.getCameraTargetKart();
    if (!observer || this.isPaused) return;
    const point = effect.kind === 'volcano_launch' ? effect.from : effect.at;
    const right = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    void this.audio.playSpatialSfx(effect.kind === 'volcano_launch' ? 52301 : 51602,
      this.tmpWorldPos.set(...point), observer.pos, right, 0.82, 105);
  }

  private freezeStaticTrackMatrices(visualScene: THREE.Group): void {
    visualScene.updateMatrixWorld(true);
    const dynamicRoots = new Set<THREE.Object3D>();
    if (this.trackActors) {
      for (const n of this.trackActors.getDynamicNodes()) dynamicRoots.add(n);
    }
    if (this.iceCrushers) {
      for (const n of this.iceCrushers.getDynamicNodes()) dynamicRoots.add(n);
    }
    for (const trap of this.volcanoTraps) dynamicRoots.add(trap.obj);
    for (const ball of this.skyBalls) dynamicRoots.add(ball.obj);

    const walk = (obj: THREE.Object3D, underDynamic: boolean) => {
      const isDyn = underDynamic || dynamicRoots.has(obj) || obj instanceof THREE.SkinnedMesh || obj instanceof THREE.Bone;
      obj.matrixAutoUpdate = obj === visualScene || isDyn;
      for (const child of obj.children) walk(child, isDyn);
    };
    walk(visualScene, false);
  }

  private initTrackActors(loaded: LoadedTrack, collision: TrackCollision, graph: RaceGraph): void {
    this.trackActors = new TrackActors(loaded.visualScene, loaded.meta, collision, graph);
    this.courseHazards = CourseHazards.create(this.scene, loaded.meta.id, this.isMirroredTrack, collision);
    this.courseHazards?.setLowQuality(this.qualityLevel === 'low');
    this.courseHazards?.resize(this.renderer.domElement.clientHeight || 760);
    if (this.trackActors.dragonMouths.length) {
      this.dragonFire = new DragonFire(this.scene, this.trackActors.dragonMouths, collision,
        (index, x, z, lockTime) => this.trackActors?.playDragonAttack(index, x, z, lockTime));
    }
  }

  private initRaceWeather(trackId: string, seed?: number): void {
    this.raceWeather = RaceWeather.create(this.scene, trackId, this.loader, seed);
    this.raceWeather.setQuality(this.qualityLevel);
    this.raceWeather.resize(this.renderer.domElement.clientHeight || 760);
  }

  private initVolcanoTraps(visualScene: THREE.Group): void {
    this.volcanoEruption?.dispose();
    this.volcanoEruption = null;
    this.disposeVolcanoShadows();
    for (const trap of this.volcanoTraps) trap.obj.position.y = trap.baseY;
    this.volcanoTraps = [];
    for (const ball of this.skyBalls) ball.obj.scale.copy(ball.baseScale);
    this.skyBalls = [];
    const trackKey = baseTrackKey(this.activeTrack?.meta.id ?? '');
    if (!this.collision || !this.graph) return;
    if (trackKey === 'sky') {
      visualScene.updateMatrixWorld(true);
      visualScene.traverse((obj) => {
        const nm = obj.name.toLowerCase();
        let hasCloudMat = false;
        if ((obj as THREE.Mesh).isMesh) {
          const mats = Array.isArray((obj as THREE.Mesh).material)
            ? ((obj as THREE.Mesh).material as THREE.Material[])
            : [(obj as THREE.Mesh).material as THREE.Material];
          hasCloudMat = mats.some((m) => m?.name?.toLowerCase().includes('cloud_mov'));
        }
        if (!nm.startsWith('sphere02') && !hasCloudMat) return;
        const fitted = fitSkyBalloonDome(obj as THREE.Mesh);
        if (!fitted) return;
        if (this.skyBalls.some((b) => Math.hypot(b.center.x - fitted.ctr.x, b.center.z - fitted.ctr.z) < 4)) return;
        this.skyBalls.push({
          obj,
          baseScale: obj.scale.clone(),
          center: fitted.ctr,
          radius: fitted.radius,
          squish: 0,
        });
      });
    }
    const volcanic = trackKey === 'volcano' || trackKey === 'apk_volcano';
    if (!volcanic) return;
    this.volcanoEruption = new VolcanoEruption(this.scene, visualScene, this.collision, this.graph);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const fade = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    fade.addColorStop(0, '#241a30bb');
    fade.addColorStop(0.55, '#241a3070');
    fade.addColorStop(1, '#241a3000');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    this.volcanoShadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.volcanoShadowMaterial = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    visualScene.updateMatrixWorld(true);
    let trapIdx = 0;
    const vTmp = new THREE.Vector3();
    visualScene.traverse((obj) => {
      const nm = obj.name.toLowerCase();
      const parentNm = obj.parent?.name.toLowerCase() ?? '';
      if (nm.startsWith('trap_int') && !parentNm.startsWith('trap_int')) {
        let moveObj: THREE.Object3D = obj;
        for (const ch of obj.children) {
          if (ch.name.toLowerCase() === 'trap_int') {
            moveObj = ch;
            break;
          }
        }
        obj.traverse(child => {
          if (/^shadow/i.test(child.name)) child.visible = false;
        });
          const box = new THREE.Box3().setFromObject(moveObj);
          if (!box.isEmpty()) {
            const center = new THREE.Vector3();
            box.getCenter(center);
            const road = this.collision?.raycastRoadColumn(center.x, center.z, box.min.y);
            const groundY = road?.hit && Math.abs(road.y - box.min.y) < 12 ? road.y : box.min.y;
            center.y = groundY;
            const groundedBaseY = moveObj.position.y - (box.min.y - groundY);

            const e = obj.matrixWorld.elements;
            const axisX = new THREE.Vector2(e[0], e[2]);
            if (axisX.lengthSq() < 1e-6) axisX.set(1, 0);
            else axisX.normalize();
            const axisZ = new THREE.Vector2(-axisX.y, axisX.x);

            let maxAbsX = 0;
            let maxAbsZ = 0;
            moveObj.traverse((sub) => {
              const mesh = sub as THREE.Mesh;
              if (!mesh.isMesh || !mesh.geometry) return;
              const posAttr = mesh.geometry.getAttribute('position');
              if (!posAttr) return;
              for (let i = 0; i < posAttr.count; i++) {
                vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
                const dx = vTmp.x - center.x;
                const dz = vTmp.z - center.z;
                maxAbsX = Math.max(maxAbsX, Math.abs(dx * axisX.x + dz * axisX.y));
                maxAbsZ = Math.max(maxAbsZ, Math.abs(dx * axisZ.x + dz * axisZ.y));
              }
            });

            let shadow: THREE.Mesh | undefined;
            if (road?.hit && Math.abs(road.y - groundY) < 7 && this.volcanoShadowGeometry && this.volcanoShadowMaterial) {
              shadow = new THREE.Mesh(this.volcanoShadowGeometry, this.volcanoShadowMaterial);
              shadow.position.set(center.x, road.y + 0.06, center.z);
              shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), road.normal);
              shadow.scale.set(Math.max(4, maxAbsX * 2.4), 1, Math.max(4, maxAbsZ * 2.4));
              this.scene.add(shadow);
            }
            this.volcanoTraps.push({
              obj: moveObj,
              shadow,
              center,
              groundY,
              axisX,
              axisZ,
              halfX: Math.max(1.6, maxAbsX),
              halfZ: Math.max(1.6, maxAbsZ),
              baseY: groundedBaseY,
              phase: (trapIdx % 2) * 2.0 + Math.floor(trapIdx / 2) * 0.45,
              lift: 7.5,
              prevLift: 7.5,
            });
            trapIdx += 1;
          }
      }
    });
  }

  private initIceCrushers(loaded: LoadedTrack): void {
    if (this.collision && isGlacierTrack(loaded.meta.id) && loaded.meta.id !== 'apk_ice')
      this.iceCrushers = new IceCrushers(loaded.visualScene, this.scene, this.collision);
  }

  private applyTrackFog(loaded: LoadedTrack): void {
    const rs = loaded.meta.renderSettings;
    if (baseTrackKey(loaded.meta.id) === 'volcano') {
      this.scene.fog = new THREE.FogExp2(0x363438, 0.0044);
    } else if (rs.fog) {
      const fogHex = new THREE.Color(rs.fogColor[0], rs.fogColor[1], rs.fogColor[2]).getHex();
      if (rs.fogDensity >= 0.005) {
        // Use far linear haze when authored fogDensity is overly milky (e.g. Pirate Ship / Remains)
        this.scene.fog = new THREE.Fog(fogHex, Math.max(180, rs.fogStart || 0), Math.max(780, (rs.fogEnd || 300) * 2.5));
      } else {
        this.scene.fog = new THREE.FogExp2(fogHex, Math.min(0.004, rs.fogDensity));
      }
    } else {
      this.scene.fog = null;
    }
  }

  private applyTrackEnvironment(loaded: LoadedTrack, options?: { forShowcase?: boolean }): void {
    if (!options?.forShowcase) {
      this.trackSurfaceAudio = new TrackSurfaceAudio(loaded.visualScene, loaded.meta.id);
      this.trackAmbientAudio = new TrackAmbientAudio(loaded.meta.id, loaded.visualScene);
    }
    if (/^(?:(?:mk1|apk)_)?(?:manor|port)$/.test(loaded.meta.id)) {
      this.coldFountains = new ColdFountains(loaded.visualScene, this.scene);
    }
    const rs = loaded.meta.renderSettings;
    this.scene.background = loaded.skyboxTex ??
      (rs.backgroundColor ? new THREE.Color(...rs.backgroundColor) : new THREE.Color(0x6ec3f8));
    this.applyTrackFog(loaded);
    this.ultraRenderer.configure(loaded, this.qualityLevel === 'ultra', this.ultraOptions, Boolean(options?.forShowcase));
  }

  private prepareRaceIntro(hero: KartEntity, mode: RaceIntroMode): number {
    this.introSkipped = false;
    this.raceIntro = mode !== 'off' && this.activeTrack && this.graph && this.collision
      ? new RaceIntro(this.activeTrack.meta.id, mode, this.graph, this.collision,
        this.activeTrack.visualScene, hero, this.isMirroredTrack)
      : undefined;
    return this.raceIntro?.seconds ?? 0;
  }

  private resolveFunMakerConfig(track: TrackInfo) {
    return (track.edition === 'mk1' ? this.loader.config.funmakerMk1 : this.loader.config.funmakerMk2)
      ?? this.loader.config.funmaker;
  }

  private snapGridPosition(pos: THREE.Vector3): void {
    if (!this.collision) return;
    const gh = this.collision.raycastRoadColumn(pos.x, pos.z, pos.y);
    if (gh.hit) {
      pos.y = gh.y + 0.08;
    } else {
      const ghAny = this.collision.raycastGround(pos.x, pos.y + 3, pos.z, 20);
      if (ghAny.hit) pos.y = ghAny.y + 0.08;
    }
  }

  private wireKartItemCallback(kart: KartEntity): void {
    kart.onCannonLaunch = (pos) => {
      this.vfx?.spawnExplosion(pos, 0xff7722);
      const obs = this.getCameraTargetKart();
      if (obs) {
        const right = this.tmpListenerRight.set(-Math.cos(obs.yaw), 0, Math.sin(obs.yaw));
        void this.audio.playSpatialSfx(52301, pos, obs.pos, right, 0.95, 95);
      }
      if (kart === obs) {
        this.cameraCtrl.triggerShake(0.35, 0.35);
      }
    };
    kart.onItemRequest = (k, throwDir) => {
      if (!this.itemSystem || !this.graph) return;
      const throwForward = throwDir === 1 ? true : throwDir === -1 ? false : undefined;

      const isDraggable =
        k.heldProp === 'BANANA' ||
        k.heldProp === 'BANANA_THREE' ||
        k.heldProp === 'TORTOISE_GREEN' ||
        k.heldProp === 'TORTOISE_GREEN_THREE';

      if (!this.isOnline || this.isOnlineHost) {
        if (k.controlType === 'local' && isDraggable) {
          this.itemSystem.startDragItem(k);
          return;
        }
        this.itemSystem.useItem(k, this.karts, throwForward);
        if (k.controlType === 'local') {
          this.audio.playVoice(k.character.id, 'throw', k.character.voices);
        }
      } else if (k.controlType === 'local') {
        if (isDraggable) {
          if (this.itemSystem.startDragItem(k)) {
            this.localDragHoldGuardUntil = performance.now() + 450;
            this.mp?.sendItemUseRequest(k.id, undefined, 'drag_start');
          }
        } else if (this.itemReqCooldown <= 0) {
          this.itemReqCooldown = 0.16;
          this.mp?.sendItemUseRequest(k.id, throwForward, 'use');
          this.audio.playVoice(k.character.id, 'throw', k.character.voices);
        }
      }
    };
  }

  private assembleKartsForLoad(
    specs: ReadonlyArray<{ charKey: string; carKey: string }>,
    loadToken: number,
  ): Promise<AssembledKart[] | null> {
    if (specs.length === 0) {
      return Promise.resolve(loadToken === this.raceLoadToken ? [] : null);
    }
    return new Promise((resolve, reject) => {
      const assembledList: Array<AssembledKart | undefined> = new Array(specs.length);
      let remaining = specs.length;
      let aborted = false;
      let settled = false;

      const disposeCollected = () => {
        for (let i = 0; i < assembledList.length; i++) {
          const item = assembledList[i];
          if (item) {
            assembledList[i] = undefined;
            this.disposeAssembledKart(item);
          }
        }
      };

      const abortLoad = () => {
        this.activeRaceLoadAborts.delete(abortLoad);
        aborted = true;
        disposeCollected();
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };
      this.activeRaceLoadAborts.add(abortLoad);

      specs.forEach(({ charKey, carKey }, index) => {
        let task: Promise<AssembledKart>;
        try {
          task = this.loader.createAssembledKart(charKey, carKey);
        } catch (syncErr) {
          task = Promise.reject(syncErr);
        }
        task.then(
          (assembled) => {
            if (aborted || loadToken !== this.raceLoadToken) {
              this.disposeAssembledKart(assembled);
              if (loadToken !== this.raceLoadToken) {
                abortLoad();
              }
              return;
            }
            assembledList[index] = assembled;
            remaining--;
            if (remaining === 0 && !settled) {
              this.activeRaceLoadAborts.delete(abortLoad);
              settled = true;
              resolve(assembledList as AssembledKart[]);
            }
          },
          (err) => {
            this.activeRaceLoadAborts.delete(abortLoad);
            aborted = true;
            disposeCollected();
            if (!settled) {
              settled = true;
              if (loadToken !== this.raceLoadToken) {
                resolve(null);
              } else {
                reject(err);
              }
            }
          },
        );
      });
    });
  }

  private attachAssembledKarts(
    assembledList: AssembledKart[],
    attachOne: (assembled: AssembledKart, index: number) => void,
  ): void {
    for (let i = 0; i < assembledList.length; i++) {
      try {
        attachOne(assembledList[i], i);
      } catch (err) {
        for (let j = i; j < assembledList.length; j++) {
          this.disposeAssembledKart(assembledList[j]);
        }
        throw err;
      }
    }
  }

  async startRace(
    track: TrackInfo,
    playerChar: CharacterInfo,
    mode: RaceMode,
    onProgress?: (p: number) => void,
    customLaps = 3,
    aiDifficulty: AiDifficulty = 'normal',
    options?: {
      playerCar?: CarInfo;
      accessories?: CarAccessoriesConfig;
      carLevel?: number;
      reverseTrack?: boolean;
      mirrorTrack?: boolean;
      crazyItems?: boolean;
      challengeGhost?: GhostRecord;
      practice?: boolean;
      draftTrial?: { layout: TrackPlacementLayout; rampId?: string };
      weather?: boolean;
      livery?: string;
      cupEntrants?: boolean;
    },
  ): Promise<void> {
    this.cleanupRace();
    this.cancelShowcasePreload();
    const loadToken = this.raceLoadToken;
    this.loadingRaceToken = loadToken;
    this.hideShowcase();
    this.raceMode = mode;
    this.challengeGhost = options?.challengeGhost;
    const trial = options?.draftTrial;
    this.practice = Boolean(options?.practice || trial);
    this.raceTotalLaps = raceLaps(track.id, customLaps);
    this.aiDifficulty = aiDifficulty;
    this.isReversedTrack = !!options?.reverseTrack;
    this.isMirroredTrack = !!options?.mirrorTrack;
    this.isCrazyItems = !!options?.crazyItems;
    const basePlayerCar = this.resolveCarInfo(playerChar, options?.playerCar);
    const playerCar = applyCarAccessories(basePlayerCar, options?.accessories, options?.carLevel);
    const trackEd: GameEdition = track.edition === 'mk1' ? 'mk1' : 'mk2';
    this.audio.setEngineVehicle(playerCar, playerCar.edition ?? trackEd);
    this.currentTrackInfo = track;
    this.currentCharInfo = playerChar;
    this.currentCarInfo = playerCar;

    try {
      this.setupDefaultLights();
      const loaded = await this.loader.loadTrack(track.id, onProgress, this.isMirroredTrack, this.isReversedTrack, trial?.layout);
      if (loadToken !== this.raceLoadToken) {
        if (loaded.transient) this.loader.disposeTrackData(loaded);
        return;
      }
      this.activeTrack = loaded;
      this.animatedMats = loaded.animatedMats;
      this.applyTrackEnvironment(loaded);
      if (options?.weather) this.initRaceWeather(track.id);

      this.scene.add(loaded.visualScene);
      this.graph = new RaceGraph(loaded.meta);
      this.setupAiCourseLaunches();
      this.collision = new TrackCollision(loaded.collisionScene, loaded.meta, this.graph);
      this.landingGuide = new LandingGuide(this.scene, loaded.meta, this.graph, this.collision);
      this.initTrackActors(loaded, this.collision, this.graph);
      this.initIceCrushers(loaded);
      this.initVolcanoTraps(loaded.visualScene);
      this.freezeStaticTrackMatrices(loaded.visualScene);
      this.pirateCannons = !trial && loaded.meta.id === 'pirate_ship'
        ? new PirateCannons(this.scene, this.loader, this.collision, this.graph)
        : null;

      // Choose racers: 1 player + 5 AI (prop mode), or 1 player (timing mode)
      const cars = this.loader.getCars();
      const roster: Array<{ char: CharacterInfo; car: CarInfo; name: string }> = [{ char: playerChar, car: playerCar, name: playerChar.name }];
      if (!trial && mode !== 'timing') {
        const opponents = drawAiRoster(this.loader.config.characters, cars, 5, aiDifficulty,
          new Set([playerChar.id]), this.previousOfflineAi);
        this.previousOfflineAi = new Set(opponents.map(entry => entry.character.id));
        roster.push(...opponents.map(({ character, car, level, accessories }, i) => ({
          char: character, car: applyCarAccessories(car, accessories, level),
          name: options?.cupEntrants ? `AI ${i + 1}` : character.name,
        })));
      }

      this.vfx = new VfxSystem(this.scene, this.loader, roster.length + (this.practice ? 1 : 0));
      this.vfx.setQuality(this.qualityLevel);
      this.itemSystem = new ItemSystem(this.scene, this.loader, this.loader.config, this.audio, this.vfx);
      this.itemSystem.setCrazyItems(this.isCrazyItems);
      this.itemSystem.onEffect = (eff) => this.handleLocalEffectFeedback(eff);

      if (mode === 'prop') {
        await this.itemSystem.spawnBoxes(loaded.meta.propBoxes, this.collision, this.graph, loaded.meta.propBoxHeightOffsets);
        if (loadToken !== this.raceLoadToken) return;
      }

      this.karts = [];
      this.aiControllers.clear();
      const grid = expandStartingGrid(loaded.meta, roster.length, this.graph, this.collision);
      const slots = roster.length > 1 ? shuffled(roster.map((_, index) => index)) : [0];
      let trialStart: PracticeStop | undefined;
      if (trial?.rampId) {
        const pad = loaded.meta.jumpPlatforms.find(candidate => candidate.placementId === trial.rampId);
        const source = trial.layout.parts.find(part => part.id === trial.rampId);
        if (pad && source?.kind === 'ramp') {
          const [x, y, z] = source.anchor;
          const anchor: [number, number, number] = [trial.layout.mirrored === this.isMirroredTrack ? x : -x, y, z];
          trialStart = stagedApproach(pad, this.graph, this.collision, { anchor });
        }
        if (!trialStart) throw new Error('跳台前没有连续且无障碍的助跑路面。可调整跳台，或从起点出发。');
      }

      const assembledList = await this.assembleKartsForLoad(
        roster.map(({ char: c, car }) => ({ charKey: c.key, carKey: car.key })),
        loadToken,
      );
      if (!assembledList || loadToken !== this.raceLoadToken) {
        if (assembledList) {
          for (const assembled of assembledList) this.disposeAssembledKart(assembled);
        }
        return;
      }

      this.attachAssembledKarts(assembledList, (assembled, i) => {
        const { char: c, car, name } = roster[i];
        if (i === 0) this.loader.applyKartLivery(assembled, options?.livery);
        this.scene.add(assembled.root);
        const kart = new KartEntity(i, i === 0, c, assembled, i === 0 ? 'local' : 'ai', name, null, car);
        if (i === 0) {
          kart.controlMode = this.controlMode;
          kart.handlingPreset = this.handlingPreset;
        }

        const slotIndex = slots[i];
        const slot = grid[slotIndex] ?? grid[0];
        const startPos = slot
          ? new THREE.Vector3(slot.pos[0], slot.pos[1], slot.pos[2])
          : new THREE.Vector3(0, 2, 0);
        const startFwd = slot
          ? new THREE.Vector3(slot.forward[0], slot.forward[1], slot.forward[2]).normalize()
          : new THREE.Vector3(0, 0, -1);

        this.snapGridPosition(startPos);

        kart.reset(trialStart?.pos ?? startPos, trialStart?.forward ?? startFwd);
        kart.rank = slotIndex + 1;
        if (slot?.row) kart.armRearGridStart();
        this.wireKartItemCallback(kart);
        this.karts.push(kart);
        if (i > 0) {
          this.aiControllers.set(kart.id, new KartAI(i - 1, this.aiDifficulty, this.isMirroredTrack));
        }
      });

      if (this.aiControllers.size > 0) {
        this.funMaker = new FunMaker(
          this.resolveFunMakerConfig(track),
          this.aiDifficulty,
          this.raceTotalLaps,
          this.graph.lapLength,
        );
        this.funMaker.initRacers(this.karts);
      }

      if (this.practice && !trial) this.practiceGuide = this.buildPracticeGuide(this.graph, this.collision);
      if (mode === 'timing' && !this.practice) {
        this.ghostSystem = new GhostSystem(this.scene, this.loader);
        this.ghostSystem.startRecording(trackRecordId(track.id, this.isReversedTrack), this.isMirroredTrack, this.raceTotalLaps, playerChar.key, playerCar.key);
        void this.ghostSystem.spawnPlayback(trackRecordId(track.id, this.isReversedTrack), this.isMirroredTrack, this.raceTotalLaps, this.challengeGhost);
      }

      this.localKartIndex = 0;
      this.isOnline = false;
      this.isOnlineHost = false;
      this.isSpectating = false;
      this.spectateIndex = 0;
      this.mp = null;
      this.waitingForRaceGo = false;
      this.pendingRejoinSnapshot = false;
      this.isRejoiningRace = false;
      this.localDragHoldGuardUntil = 0;
      this.volcanoClock = 0;
      this.finishCountdown = -1;
      this.firstFinisherName = '';
      this.lastFinishWarnSec = 16;
      this.localFinishNotified = false;
      this.resetRaceTrackers();
      this.handleResize();
      this.cameraCtrl.reset(this.karts[0], this.camera);
      this.introTimer = this.prepareRaceIntro(this.karts[0],
        trial ? 'off' : mode === 'timing' && this.introMode === 'full' ? 'short' : this.introMode);
      this.countdownTimer = trial ? 0 : 3.4;
      this.prevCountdownNum = 4;
      this.syncedCountdownPhase = -1;
      this.raceElapsed = 0;
      this.physicsAccum = 0;
      this.camera.clearViewOffset();
    this.isPaused = false;
      this.isFinished = false;
      await this.prewarmBeforeRaceStart(this.karts[0], loadToken);
      if (loadToken !== this.raceLoadToken) return;
      this.loadingRaceToken = null;
      this.isRacing = true;

      this.audio.startEngine();
    } catch (err) {
      if (loadToken === this.raceLoadToken) this.cleanupRace();
      throw err;
    }
  }

  private resolveChapterNpcChar(role: string): CharacterInfo {
    const mapKey: Record<string, string> = {
      lele: 'evo_lele',
      momo: 'evo_momo',
      rk: 'evo_rk',
      kula: 'evo_kula',
      puti: 'evo_puti',
      yali: 'evo_yali',
      xiaoen: 'xiaoen',
      ben: 'ben',
      heidi: 'heidi',
      santa: 'santa',
      nikola: 'nikola',
    };
    const key = mapKey[role.toLowerCase()] ?? role.toLowerCase();
    return this.loader.config.characters.find((c) => c.key === key) ?? this.loader.config.characters[0];
  }

  private resolveChapterNpcCar(role: string, tier: number): CarInfo {
    const cars = this.loader.getCars();
    const clampedTier = Math.max(1, Math.min(4, tier || 1));
    const evoKey = `car_${role.toLowerCase()}_${clampedTier}`;
    return cars.find((c) => c.key === evoKey)
      ?? cars.find((c) => c.series === `${role.toLowerCase()}_evo`)
      ?? cars[0];
  }

  async startChapterRace(
    chapter: ChapterLevelConfig,
    playerChar: CharacterInfo,
    onProgress?: (p: number) => void,
    options?: {
      playerCar?: CarInfo;
      accessories?: CarAccessoriesConfig;
      carLevel?: number;
      livery?: string;
    },
  ): Promise<void> {
    const track = this.loader.config.tracks.find((t) => t.id === chapter.trackId) ?? this.loader.config.tracks[0];
    this.cleanupRace();
    this.cancelShowcasePreload();
    const loadToken = this.raceLoadToken;
    this.loadingRaceToken = loadToken;
    this.hideShowcase();
    this.activeChapter = chapter;
    this.chapterLeadSec = 0;
    this.chapterCollisionCount = 0;
    this.raceMode = chapter.allowItems ? 'prop' : 'timing';
    this.raceTotalLaps = raceLaps(track.id, chapter.laps || 2);
    this.aiDifficulty = chapter.hostileNpcs.length > 0 ? 'hard' : 'normal';
    this.isReversedTrack = false;
    this.isMirroredTrack = false;
    this.isCrazyItems = false;
    const basePlayerCar = this.resolveCarInfo(playerChar, options?.playerCar);
    const playerCar = applyCarAccessories(basePlayerCar, options?.accessories, options?.carLevel);
    this.audio.setEngineVehicle(playerCar, playerCar.edition ?? 'mk2');
    this.currentTrackInfo = track;
    this.currentCharInfo = playerChar;
    this.currentCarInfo = playerCar;

    try {
      this.setupDefaultLights();
      const loaded = await this.loader.loadTrack(track.id, onProgress, false, false);
      if (loadToken !== this.raceLoadToken) {
        if (loaded.transient) this.loader.disposeTrackData(loaded);
        return;
      }
      this.activeTrack = loaded;
      this.animatedMats = loaded.animatedMats;
      this.applyTrackEnvironment(loaded);

      this.scene.add(loaded.visualScene);
      this.graph = new RaceGraph(loaded.meta);
      this.setupAiCourseLaunches();
      this.collision = new TrackCollision(loaded.collisionScene, loaded.meta, this.graph);
      this.landingGuide = new LandingGuide(this.scene, loaded.meta, this.graph, this.collision);
      this.initTrackActors(loaded, this.collision, this.graph);
      this.initIceCrushers(loaded);
      this.initVolcanoTraps(loaded.visualScene);
      this.freezeStaticTrackMatrices(loaded.visualScene);
      this.pirateCannons = loaded.meta.id === 'pirate_ship'
        ? new PirateCannons(this.scene, this.loader, this.collision, this.graph)
        : null;

      const npcSpecs = [...chapter.hostileNpcs, ...chapter.neutralNpcs].slice(0, 5);
      const roster: Array<{ char: CharacterInfo; car: CarInfo }> = [{ char: playerChar, car: playerCar }];
      for (const spec of npcSpecs) {
        const nc = this.resolveChapterNpcChar(spec.role);
        const ncar = this.resolveCarInfo(nc, this.resolveChapterNpcCar(spec.role, spec.kartTier));
        roster.push({ char: nc, car: ncar });
      }

      this.vfx = new VfxSystem(this.scene, this.loader, roster.length);
      this.vfx.setQuality(this.qualityLevel);
      this.itemSystem = new ItemSystem(this.scene, this.loader, this.loader.config, this.audio, this.vfx);
      this.itemSystem.onEffect = (eff) => this.handleLocalEffectFeedback(eff);
      if (chapter.allowItems) {
        await this.itemSystem.spawnBoxes(loaded.meta.propBoxes, this.collision, this.graph, loaded.meta.propBoxHeightOffsets);
        if (loadToken !== this.raceLoadToken) return;
      }

      this.karts = [];
      this.aiControllers.clear();
      const grid = expandStartingGrid(loaded.meta, roster.length, this.graph, this.collision);
      const slots = shuffled(roster.map((_, index) => index));

      const assembledList = await this.assembleKartsForLoad(
        roster.map(({ char: c, car }) => ({ charKey: c.key, carKey: car.key })),
        loadToken,
      );
      if (!assembledList || loadToken !== this.raceLoadToken) {
        if (assembledList) {
          for (const assembled of assembledList) this.disposeAssembledKart(assembled);
        }
        return;
      }

      this.attachAssembledKarts(assembledList, (assembled, i) => {
        const { char: c, car } = roster[i];
        if (i === 0) this.loader.applyKartLivery(assembled, options?.livery);
        this.scene.add(assembled.root);
        const kart = new KartEntity(i, i === 0, c, assembled, i === 0 ? 'local' : 'ai', c.name, null, car);
        if (i === 0) {
          kart.controlMode = this.controlMode;
          kart.handlingPreset = this.handlingPreset;
        }
        const slotIndex = slots[i];
        const slot = grid[slotIndex] ?? grid[0];
        const startPos = slot ? new THREE.Vector3(...slot.pos) : new THREE.Vector3(0, 2, 0);
        const startFwd = slot ? new THREE.Vector3(...slot.forward).normalize() : new THREE.Vector3(0, 0, -1);
        this.snapGridPosition(startPos);
        kart.reset(startPos, startFwd);
        kart.rank = slotIndex + 1;
        if (slot?.row) kart.armRearGridStart();
        this.wireKartItemCallback(kart);
        this.karts.push(kart);
        if (i > 0) {
          const spec = npcSpecs[i - 1];
          const diff: AiDifficulty = spec && spec.aiLevel >= 3 ? 'hard' : 'normal';
          this.aiControllers.set(kart.id, new KartAI(i - 1, diff, this.isMirroredTrack));
        }
      });

      if (this.aiControllers.size > 0) {
        this.funMaker = new FunMaker(this.resolveFunMakerConfig(track), this.aiDifficulty, this.raceTotalLaps, this.graph.lapLength);
        this.funMaker.initRacers(this.karts);
      }

      this.localKartIndex = 0;
      this.isOnline = false;
      this.isOnlineHost = false;
      this.isSpectating = false;
      this.mp = null;
      this.waitingForRaceGo = false;
      this.volcanoClock = 0;
      this.finishCountdown = -1;
      this.firstFinisherName = '';
      this.lastFinishWarnSec = 16;
      this.localFinishNotified = false;
      this.resetRaceTrackers();
      this.handleResize();
      this.cameraCtrl.reset(this.karts[0], this.camera);
      this.introTimer = this.prepareRaceIntro(this.karts[0], this.introMode);
      this.countdownTimer = 3.4;
      this.prevCountdownNum = 4;
      this.syncedCountdownPhase = -1;
      this.raceElapsed = 0;
      this.physicsAccum = 0;
      this.camera.clearViewOffset();
    this.isPaused = false;
      this.isFinished = false;
      await this.prewarmBeforeRaceStart(this.karts[0], loadToken);
      if (loadToken !== this.raceLoadToken) return;
      this.loadingRaceToken = null;
      this.isRacing = true;
      this.audio.startEngine();
    } catch (err) {
      if (loadToken === this.raceLoadToken) this.cleanupRace();
      throw err;
    }
  }

  private getChapterMetric(chapter: ChapterLevelConfig, kart: KartEntity): { current: number; label: string } {
    switch (chapter.chapterType) {
      case 1:
      case 5:
        return { current: kart.rank, label: `当前排名 第${kart.rank}名` };
      case 2:
      case 11: {
        const val = Math.round(this.chapterLeadSec);
        return { current: val, label: `领跑 ${val}s` };
      }
      case 3:
        return { current: kart.propHitsLanded, label: `道具命中 ${kart.propHitsLanded}` };
      case 6: {
        const boosts = kart.boostCount;
        return { current: boosts, label: `冲刺触发 ${boosts}` };
      }
      case 7: {
        const hits = this.chapterCollisionCount + kart.propHitsLanded;
        return { current: hits, label: `撞击对抗 ${hits}` };
      }
      case 8:
        return { current: kart.driftBoostCount, label: `漂移小喷 ${kart.driftBoostCount}` };
      case 9:
        return { current: kart.boostCount, label: `加速触发 ${kart.boostCount}` };
      case 10: {
        const jumps = kart.jumpPadCount + kart.completedAirTricks;
        return { current: jumps, label: `跳台腾空 ${jumps}` };
      }
      case 4:
      default: {
        const score = Math.round(kart.totalProgress / 40 + kart.driftBoostCount * 4);
        return { current: score, label: `疾驰积分 ${score}` };
      }
    }
  }

  private scoreChapterStars(chapter: ChapterLevelConfig, current: number, finished: boolean): 0 | 1 | 2 | 3 {
    const [s1, s2, s3] = chapter.starReq;
    if (chapter.chapterType === 1 || chapter.chapterType === 5) {
      if (!finished) return 0;
      if (current <= s3) return 3;
      if (current <= s2) return 2;
      if (current <= s1) return 1;
      return 0;
    }
    if (current >= s3) return 3;
    if (current >= s2) return 2;
    if (s1 === 0 ? finished || current > 0 : current >= s1) return 1;
    return 0;
  }

  private computeChapterObjective(kart: KartEntity): ChapterObjectiveSnapshot | null {
    const ch = this.activeChapter;
    if (!ch) return null;
    const { current, label } = this.getChapterMetric(ch, kart);
    const stars = this.scoreChapterStars(ch, current, kart.finished);
    return {
      chapterId: ch.id,
      title: ch.title,
      modeTag: ch.modeTag,
      progressLabel: label,
      current,
      stars,
      starReq: ch.starReq,
      timeRemainingSec: Math.max(0, ch.timeLimitSec - this.raceElapsed),
    };
  }

  private evaluateChapterCompletion(chapter: ChapterLevelConfig, kart: KartEntity): ChapterCompletionResult {
    const { current, label } = this.getChapterMetric(chapter, kart);
    const stars = this.scoreChapterStars(chapter, current, kart.finished);
    return {
      chapter,
      stars,
      cleared: stars >= 1,
      metricValue: current,
      metricLabel: label,
    };
  }

  async startMultiplayerRace(
    mp: MultiplayerManager,
    payload: NetRacePreparePayload,
    onProgress?: (p: number) => void,
  ): Promise<void> {
    const track = this.loader.config.tracks.find((t) => t.id === payload.trackId) ?? this.loader.config.tracks[0];
    this.cleanupRace();
    this.cancelShowcasePreload();
    const loadToken = this.raceLoadToken;
    this.loadingRaceToken = loadToken;
    this.hideShowcase();
    this.isOnline = true;
    this.isOnlineHost = mp.isHost;
    this.isSpectating = false;
    this.spectateIndex = 0;
    this.mp = mp;
    this.raceMode = payload.mode;
    this.raceTotalLaps = raceLaps(track.id, payload.laps || track.laps || 3);
    this.aiDifficulty = payload.aiDifficulty || 'normal';
    this.isReversedTrack = !!payload.reverseTrack;
    this.isMirroredTrack = !!payload.mirrorTrack;
    this.isCrazyItems = !!payload.crazyItems;
    this.currentTrackInfo = track;

    try {
      this.setupDefaultLights();
      const loaded = await this.loader.loadTrack(track.id, onProgress, this.isMirroredTrack, this.isReversedTrack);
      if (loadToken !== this.raceLoadToken) {
        if (loaded.transient) this.loader.disposeTrackData(loaded);
        return;
      }
      this.activeTrack = loaded;
      this.animatedMats = loaded.animatedMats;
      this.applyTrackEnvironment(loaded);
      if (payload.weatherSeed !== undefined) this.initRaceWeather(track.id, payload.weatherSeed);

      this.scene.add(loaded.visualScene);
      this.graph = new RaceGraph(loaded.meta);
      this.setupAiCourseLaunches();
      this.collision = new TrackCollision(loaded.collisionScene, loaded.meta, this.graph);
      this.landingGuide = new LandingGuide(this.scene, loaded.meta, this.graph, this.collision);
      this.initTrackActors(loaded, this.collision, this.graph);
      this.initIceCrushers(loaded);
      this.initVolcanoTraps(loaded.visualScene);
      this.freezeStaticTrackMatrices(loaded.visualScene);
      this.pirateCannons = loaded.meta.id === 'pirate_ship'
        ? new PirateCannons(this.scene, this.loader, this.collision, this.graph)
        : null;

      this.vfx = new VfxSystem(this.scene, this.loader, payload.slots.length);
      this.vfx.setQuality(this.qualityLevel);
      this.itemSystem = new ItemSystem(this.scene, this.loader, this.loader.config, this.audio, this.vfx);
      this.itemSystem.isGuestMode = !mp.isHost;
      this.itemSystem.setCrazyItems(this.isCrazyItems);
      this.itemSystem.onEffect = (eff) => {
        if (mp.isHost) mp.broadcastItemEffect(eff);
        this.handleLocalEffectFeedback(eff);
      };

      if (payload.mode === 'prop') {
        await this.itemSystem.spawnBoxes(loaded.meta.propBoxes, this.collision, this.graph, loaded.meta.propBoxHeightOffsets);
        if (loadToken !== this.raceLoadToken) return;
      }

      this.karts = [];
      this.aiControllers.clear();
      this.localKartIndex = 0;
      const grid = expandStartingGrid(loaded.meta, payload.slots.length, this.graph, this.collision);
      const cars = this.loader.getCars();
      const isRejoin = typeof payload.rejoinSlotIndex === 'number' && payload.rejoinSlotIndex >= 0;

      const resolvedSlots = payload.slots.map((s) => {
        const charInfo = this.loader.config.characters.find((c) => c.id === s.charId) ?? this.loader.config.characters[0];
        const baseCarInfo = this.resolveCarInfo(charInfo, cars.find((c) => c.id === s.carId));
        const carInfo = applyCarAccessories(baseCarInfo, s.accessories, s.carLevel);
        return { s, charInfo, carInfo };
      });
      const assembledList = await this.assembleKartsForLoad(
        resolvedSlots.map(({ charInfo, carInfo }) => ({ charKey: charInfo.key, carKey: carInfo.key })),
        loadToken,
      );
      if (!assembledList || loadToken !== this.raceLoadToken) {
        if (assembledList) {
          for (const assembled of assembledList) this.disposeAssembledKart(assembled);
        }
        return;
      }

      this.attachAssembledKarts(assembledList, (assembled, i) => {
        const { s, charInfo, carInfo } = resolvedSlots[i];
        this.loader.applyKartLivery(assembled, s.livery);
        this.scene.add(assembled.root);

        const isLocal = isRejoin
          ? i === payload.rejoinSlotIndex
          : s.controlType === 'human' && s.peerId === mp.localPeerId;
        const ctrlType = isLocal ? 'local' : s.controlType === 'human' ? 'remote' : 'ai';
        if (isLocal) {
          this.localKartIndex = i;
          this.currentCharInfo = charInfo;
          this.currentCarInfo = carInfo;
          this.audio.setEngineVehicle(carInfo, carInfo.edition ?? (track.edition === 'mk1' ? 'mk1' : 'mk2'));
        }

        const kart = new KartEntity(i, isLocal, charInfo, assembled, ctrlType, s.nickname, s.peerId, carInfo);
        if (isLocal) {
          kart.controlMode = this.controlMode;
          kart.handlingPreset = this.handlingPreset;
        }
        const gridSlot = grid[i] ?? grid[0];
        const startPos = gridSlot
          ? new THREE.Vector3(gridSlot.pos[0], gridSlot.pos[1], gridSlot.pos[2])
          : new THREE.Vector3(0, 2, 0);
        const startFwd = gridSlot
          ? new THREE.Vector3(gridSlot.forward[0], gridSlot.forward[1], gridSlot.forward[2]).normalize()
          : new THREE.Vector3(0, 0, -1);

        this.snapGridPosition(startPos);

        kart.reset(startPos, startFwd);
        if (!isRejoin && ctrlType !== 'remote' && gridSlot?.row) {
          kart.armRearGridStart();
        }
        kart.rank = i + 1;
        this.wireKartItemCallback(kart);

        this.karts.push(kart);
        if (ctrlType === 'ai') {
          this.aiControllers.set(kart.id, new KartAI(i, this.aiDifficulty, this.isMirroredTrack));
        }
      });

      if (mp.isHost && this.aiControllers.size > 0) {
        this.funMaker = new FunMaker(
          this.resolveFunMakerConfig(track),
          this.aiDifficulty,
          this.raceTotalLaps,
          this.graph.lapLength,
        );
        this.funMaker.initRacers(this.karts);
      }

      const localKart = this.getLocalKart() ?? this.karts[0];
      this.handleResize();
      this.cameraCtrl.reset(localKart, this.camera);
      this.introTimer = 0;
      this.onlineStartAtLocalMs = 0;
      this.prepareRaceIntro(localKart, isRejoin ? 'off' : this.introMode);
      this.waitingForRaceGo = !isRejoin;
      this.pendingRejoinSnapshot = isRejoin;
      this.isRejoiningRace = isRejoin;
      this.localDragHoldGuardUntil = 0;
      this.countdownTimer = isRejoin ? 0 : 3.4;
      this.prevCountdownNum = isRejoin ? -1 : 4;
      this.syncedCountdownPhase = isRejoin ? -1 : 4;
      this.raceElapsed = 0;
      this.volcanoClock = 0;
      this.finishCountdown = -1;
      this.firstFinisherName = '';
      this.lastFinishWarnSec = 16;
      this.localFinishNotified = false;
      this.resetRaceTrackers();
      this.physicsAccum = 0;
      this.itemReqCooldown = 0;
      this.announcedFinishedKarts.clear();
      this.camera.clearViewOffset();
    this.isPaused = false;
      this.isFinished = false;
      await this.prewarmBeforeRaceStart(localKart, loadToken);
      if (loadToken !== this.raceLoadToken) return;
      this.loadingRaceToken = null;
      this.isRacing = true;
      this.audio.startEngine();
      if (isRejoin) {
        void this.audio.playBgm(track.bgmId);
      }
    } catch (err) {
      if (loadToken === this.raceLoadToken) this.cleanupRace();
      throw err;
    }
  }

  async startSpectatorRace(
    mp: MultiplayerManager,
    payload: NetRacePreparePayload,
    raceElapsed: number,
    volcanoClock: number,
    initialKarts: NetKartState[],
    initialItems: NetItemSnapshot,
    onProgress?: (p: number) => void,
    finishCountdown = -1,
    firstFinisherName = '',
  ): Promise<void> {
    const track = this.loader.config.tracks.find((t) => t.id === payload.trackId) ?? this.loader.config.tracks[0];
    this.cleanupRace();
    this.cancelShowcasePreload();
    const loadToken = this.raceLoadToken;
    this.loadingRaceToken = loadToken;
    this.hideShowcase();
    this.isOnline = true;
    this.isOnlineHost = false;
    this.isSpectating = true;
    this.spectateIndex = 0;
    this.mp = mp;
    this.raceMode = payload.mode;
    this.raceTotalLaps = raceLaps(track.id, payload.laps || track.laps || 3);
    this.aiDifficulty = payload.aiDifficulty || 'normal';
    this.isReversedTrack = !!payload.reverseTrack;
    this.isMirroredTrack = !!payload.mirrorTrack;
    this.isCrazyItems = !!payload.crazyItems;
    this.currentTrackInfo = track;
    this.currentCharInfo = null;
    this.currentCarInfo = null;

    try {
      this.setupDefaultLights();
      const loaded = await this.loader.loadTrack(track.id, onProgress, this.isMirroredTrack, this.isReversedTrack);
      if (loadToken !== this.raceLoadToken) {
        if (loaded.transient) this.loader.disposeTrackData(loaded);
        return;
      }
      this.activeTrack = loaded;
      this.animatedMats = loaded.animatedMats;
      this.applyTrackEnvironment(loaded);
      if (payload.weatherSeed !== undefined) this.initRaceWeather(track.id, payload.weatherSeed);

      this.scene.add(loaded.visualScene);
      this.graph = new RaceGraph(loaded.meta);
      this.setupAiCourseLaunches();
      this.collision = new TrackCollision(loaded.collisionScene, loaded.meta, this.graph);
      this.landingGuide = new LandingGuide(this.scene, loaded.meta, this.graph, this.collision);
      this.initTrackActors(loaded, this.collision, this.graph);
      this.initIceCrushers(loaded);
      this.initVolcanoTraps(loaded.visualScene);
      this.freezeStaticTrackMatrices(loaded.visualScene);
      this.pirateCannons = loaded.meta.id === 'pirate_ship'
        ? new PirateCannons(this.scene, this.loader, this.collision, this.graph)
        : null;

      this.vfx = new VfxSystem(this.scene, this.loader, payload.slots.length);
      this.vfx.setQuality(this.qualityLevel);
      this.itemSystem = new ItemSystem(this.scene, this.loader, this.loader.config, this.audio, this.vfx);
      this.itemSystem.isGuestMode = true;
      this.itemSystem.setCrazyItems(this.isCrazyItems);
      if (payload.mode === 'prop') {
        await this.itemSystem.spawnBoxes(loaded.meta.propBoxes, this.collision, this.graph, loaded.meta.propBoxHeightOffsets);
        if (loadToken !== this.raceLoadToken) return;
      }
      this.itemSystem.applyNetSnapshot(initialItems);

      this.karts = [];
      this.aiControllers.clear();
      const grid = expandStartingGrid(loaded.meta, payload.slots.length, this.graph, this.collision);
      const cars = this.loader.getCars();

      const resolvedSlots = payload.slots.map((s) => {
        const charInfo = this.loader.config.characters.find((c) => c.id === s.charId) ?? this.loader.config.characters[0];
        const baseCarInfo = this.resolveCarInfo(charInfo, cars.find((c) => c.id === s.carId));
        const carInfo = applyCarAccessories(baseCarInfo, s.accessories, s.carLevel);
        return { s, charInfo, carInfo };
      });
      const assembledList = await this.assembleKartsForLoad(
        resolvedSlots.map(({ charInfo, carInfo }) => ({ charKey: charInfo.key, carKey: carInfo.key })),
        loadToken,
      );
      if (!assembledList || loadToken !== this.raceLoadToken) {
        if (assembledList) {
          for (const assembled of assembledList) this.disposeAssembledKart(assembled);
        }
        return;
      }

      this.attachAssembledKarts(assembledList, (assembled, i) => {
        const { s, charInfo, carInfo } = resolvedSlots[i];
        this.loader.applyKartLivery(assembled, s.livery);
        this.scene.add(assembled.root);
        const kart = new KartEntity(i, false, charInfo, assembled, 'remote', s.nickname, s.peerId, carInfo);
        const gridSlot = grid[i] ?? grid[0];
        const startPos = gridSlot
          ? new THREE.Vector3(gridSlot.pos[0], gridSlot.pos[1], gridSlot.pos[2])
          : new THREE.Vector3(0, 2, 0);
        const startFwd = gridSlot
          ? new THREE.Vector3(gridSlot.forward[0], gridSlot.forward[1], gridSlot.forward[2]).normalize()
          : new THREE.Vector3(0, 0, -1);
        this.snapGridPosition(startPos);
        kart.reset(startPos, startFwd);
        const liveSt = initialKarts.find((st) => st.id === i);
        if (liveSt) {
          kart.applyRemoteState(liveSt, true);
        }
        kart.syncVisual(0, 1);
        this.karts.push(kart);
      });

      const firstKart = this.getCameraTargetKart();
      this.handleResize();
      if (firstKart) this.cameraCtrl.reset(firstKart, this.camera);
      this.introTimer = 0;
      this.waitingForRaceGo = false;
      this.pendingRejoinSnapshot = false;
      this.isRejoiningRace = false;
      this.localDragHoldGuardUntil = 0;
      this.countdownTimer = 0;
      this.prevCountdownNum = -1;
      this.syncedCountdownPhase = -1;
      this.raceElapsed = raceElapsed;
      this.volcanoClock = volcanoClock;
      this.finishCountdown = finishCountdown;
      this.firstFinisherName = firstFinisherName;
      this.lastFinishWarnSec = 16;
      this.localFinishNotified = false;
      this.resetRaceTrackers();
      this.physicsAccum = 0;
      this.camera.clearViewOffset();
    this.isPaused = false;
      this.isFinished = false;
      await this.prewarmBeforeRaceStart(firstKart, loadToken);
      if (loadToken !== this.raceLoadToken) return;
      this.loadingRaceToken = null;
      this.isRacing = true;
      void this.audio.playBgm(track.bgmId);
    } catch (err) {
      if (loadToken === this.raceLoadToken) this.cleanupRace();
      throw err;
    }
  }

  private async prewarmBeforeRaceStart(hero: KartEntity | undefined, loadToken: number): Promise<void> {
    this.audio.prewarmRaceCues();
    await this.audio.preloadCountdown();
    if (loadToken !== this.raceLoadToken) return;
    if (this.activeTrack) {
      await this.preuploadTrackTextures(this.activeTrack, () => loadToken !== this.raceLoadToken, 8);
      if (loadToken !== this.raceLoadToken) return;
    }
    if (this.qualityLevel === 'ultra' && this.collision) {
      await this.ultraRenderer.prewarmAsync(this.camera, this.karts, hero, this.collision, this.graph ?? undefined);
      return;
    }
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      // Ignore WebGL compile prewarm failures on constrained headless contexts.
    }
  }

  private resetRaceTrackers(): void {
    this.ultraRenderer.resetTemporal();
    this.drivingFeedback = new DrivingFeedback();
    this.nextCollisionFx = 0;
    this.raceTelemetry.reset();
    this.raceTelemetry.setCourse(this.graph ?? undefined);
    this.raceTelemetry.sectorFractions = this.graph?.sectorFractions ?? [1 / 3, 2 / 3];
    this.hitReplay.reset();
    this.bananaBlockCount = 0;
    this.practiceCombo = 0;
    this.practiceScore = 0;
    this.practiceHits = 0;
    this.lastPracticeBoostAt = -Infinity;
    this.activePowerBgm = null;
    this.audio.setBgmPlaybackRate(1.0);
    this.prevHeroLap = 1;
    this.prevHeroRank = 0;
    this.rankChimeCooldown = 0;
    this.prevHeroStunned = false;
    this.prevHeroSpinout = false;
    this.prevHeroBig = false;
    this.prevHeroSmall = false;
    this.prevHeroInkedTimer = 0;
    this.prevHeroBoost = false;
    this.prevHeroDriftLevel = 0;
    this.prevHeroSpeed = 0;
    this.prevLeaderId = -1;
    this.trackAmbientAudio?.reset();
    this.lapStartSec = 0;
    this.bestLocalLapSec = null;
    this.rocketArmed = false;
    this.prevKartBoosts.clear();
    this.shellFlybyCooldowns.clear();
    this.battleFeedCooldown = 0;
    this.turnHintCacheKey = '';
    this.turnHintCacheValue = null;
  }

  public getMinimapSetupData(): MinimapSetupData | null {
    if (!this.currentTrackInfo || !this.graph) return null;
    const t = this.currentTrackInfo;
    const start = this.graph.getMainLoopPointAtS(0);
    const line = this.graph.crossOver;
    const viewKart = this.getCameraTargetKart();
    const heroId = viewKart?.id ?? -1;

    return {
      trackId: t.id,
      route: this.graph.edges,
      startLine: {
        x: line ? (line.p1[0] + line.p2[0]) * 0.5 : start.pos.x,
        z: line ? (line.p1[1] + line.p2[1]) * 0.5 : start.pos.z,
        tangentX: start.tangentX,
        tangentZ: start.tangentZ,
      },
      racers: this.karts.map((k) => ({
        id: k.id,
        charId: k.character.id,
        isHero: k.id === heroId,
        name: k.nickname,
      })),
    };
  }

  public cycleSpectateTarget(delta: number): void {
    if (!this.isSpectating || this.karts.length === 0) return;
    const n = this.karts.length;
    this.spectateIndex = ((this.spectateIndex + delta) % n + n) % n;
    const target = this.getCameraTargetKart();
    if (target) {
      this.cameraCtrl.reset(target, this.camera);
    }
  }

  public getLiveRaceSnapshot(): {
    raceElapsed: number;
    volcanoClock: number;
    finishCountdown: number;
    firstFinisherName: string;
    karts: NetKartState[];
    items: NetItemSnapshot;
  } | null {
    if (!this.isRacing || !this.isOnlineHost) return null;
    return {
      raceElapsed: this.raceElapsed,
      volcanoClock: this.volcanoClock,
      finishCountdown: this.finishCountdown,
      firstFinisherName: this.firstFinisherName,
      karts: this.karts.map((k) => k.toNetState()),
      items: this.itemSystem?.getNetSnapshot() ?? { inactiveBoxIndices: [], hazards: [], projectiles: [] },
    };
  }

  public getCameraTargetKart(): KartEntity | undefined {
    if (this.isSpectating) {
      return this.karts[this.spectateIndex] ?? this.karts[0];
    }
    return this.getLocalKart();
  }

  public beginSyncedCountdown(startAtHostMs: number, volcanoClock: number): void {
    if (!this.isRacing) return;
    if (this.isRejoiningRace || (!this.waitingForRaceGo && this.countdownTimer <= 0 && this.raceElapsed > 1)) {
      this.waitingForRaceGo = false;
      this.countdownTimer = 0;
      this.volcanoClock = volcanoClock;
      this.isRejoiningRace = false;
      return;
    }
    this.onlineStartAtLocalMs = startAtHostMs - (this.mp && !this.mp.isHost ? this.mp.hostClockOffsetMs : 0);
    this.countdownTimer = Math.max(0, (this.onlineStartAtLocalMs - Date.now()) / 1000 + .35);
    this.volcanoClock = volcanoClock;
    this.waitingForRaceGo = false;
    this.prevCountdownNum = 4;
  }

  public handlePlayerRejoin(newPeerId: string, slotIndex: number, oldPeerId: string): void {
    if (!this.isRacing || !this.isOnlineHost) return;
    const k = this.karts[slotIndex] ?? this.karts.find((x) => x.peerId === oldPeerId);
    if (!k) return;
    k.controlType = 'remote';
    k.peerId = newPeerId;
    k.isPlayer = false;
    if (k.nickname.endsWith(' (AI)')) {
      k.nickname = k.nickname.slice(0, -5);
    }
    this.aiControllers.delete(k.id);
    this.mp?.broadcastBattleFeed(`🔄 ${k.nickname} 重连回到比赛！`, 'cup');
  }

  public applyGuestKartState(peerId: string, state: NetKartState): void {
    if (!this.isRacing || !this.isOnlineHost) return;
    const k = this.karts.find((x) => x.peerId === peerId && x.id === state.id);
    if (!k || k.controlType !== 'remote') return;
    const prevProp = k.heldProp;
    const prevCount = k.heldCount;
    const prevRoulette = k.rouletteTimer;
    const prevRank = k.rank;
    const prevSpin = k.spinoutTimer;
    const prevLaunch = k.launchTimer;
    const prevSmall = k.scaleSmallTimer;
    const prevFlat = k.scaleFlatTimer;
    const prevInk = k.inkedTimer;
    const prevThunder = k.thunderCloudTimer;
    const prevAuto = k.autopilotTimer;
    const prevInv = k.invincibleTimer;
    const prevBig = k.scaleBigTimer;
    const prevBoost = k.boostTimer;
    const prevFinished = k.finished;
    const prevFinishTime = k.finishTime;
    const prevDragging = k.draggingProp;

    k.applyRemoteState(state);

    if (prevFinished) {
      k.finished = true;
      k.finishTime = prevFinishTime;
    }

    k.heldProp = prevProp;
    k.heldCount = prevCount;
    k.rouletteTimer = prevRoulette;
    k.rank = prevRank;
    k.draggingProp = prevDragging;
    k.spinoutTimer = Math.max(prevSpin, state.spinoutTimer);
    k.launchTimer = Math.max(prevLaunch, state.launchTimer);
    k.scaleSmallTimer = prevSmall;
    k.scaleFlatTimer = prevFlat;
    k.inkedTimer = prevInk;
    k.thunderCloudTimer = prevThunder;
    k.autopilotTimer = prevAuto;
    k.invincibleTimer = prevInv;
    k.scaleBigTimer = prevBig;
    k.boostTimer = Math.max(prevBoost, state.boostTimer);
  }

  public applyWorldSnapshot(msg: Extract<NetMessage, { type: 'world_snapshot' }>): void {
    if (!this.isRacing || this.isOnlineHost) return;
    const localKart = this.getLocalKart();
    if (Math.abs(msg.volcanoClock - this.volcanoClock) > 0.25) {
      this.volcanoClock = msg.volcanoClock;
    }
    if (this.waitingForRaceGo && !this.isRejoiningRace && Number.isFinite(msg.raceElapsed) && msg.raceElapsed > 0.25) {
      this.waitingForRaceGo = false;
      this.countdownTimer = 0;
      this.raceElapsed = msg.raceElapsed;
      this.volcanoClock = msg.volcanoClock;
    } else if (!this.waitingForRaceGo && this.countdownTimer <= 0.35 && Math.abs(msg.raceElapsed - this.raceElapsed) > 0.3) {
      this.raceElapsed = msg.raceElapsed;
    }
    if (msg.finishCountdown !== undefined) {
      const prevCd = this.finishCountdown;
      this.finishCountdown = msg.finishCountdown;
      if (msg.firstFinisherName) this.firstFinisherName = msg.firstFinisherName;
      if (prevCd < 0 && msg.finishCountdown >= 0) {
        this.lastFinishWarnSec = 16;
        void this.audio.playSfx(60007, 0.85);
      }
      if (msg.finishCountdown >= 0) {
        const secCeil = Math.ceil(msg.finishCountdown);
        if (secCeil >= 1 && secCeil <= 5 && secCeil < this.lastFinishWarnSec) {
          this.lastFinishWarnSec = secCeil;
          void this.audio.playSfx(60003, 0.75);
        }
      }
    }

    const states = msg.karts ?? [];
    for (const st of states) {
      const k = this.karts.find((x) => x.id === st.id);
      if (!k) continue;
      if (localKart && k.id === localKart.id) {
        if (this.pendingRejoinSnapshot) {
          this.pendingRejoinSnapshot = false;
          this.raceElapsed = msg.raceElapsed;
          this.volcanoClock = msg.volcanoClock;
          k.applyRemoteState(st, true);
          k.renderPos.copy(k.pos);
          k.renderYaw = k.yaw;
          k.renderHopOffset = k.hopOffset;
          k.renderGroundNormal.copy(k.groundNormal);
          k.resetRecoveryHistory();
          if (this.graph) {
            const sample = this.graph.projectPosition(k.pos.x, k.pos.z, k.pos.y);
            k.currentEdge = sample.edgeIndex;
            const lapLen = this.graph.lapLength || 500;
            const preStartGrid = k.lap === 1 && k.totalProgress < 0;
            k.passedHalf = !preStartGrid && k.trackS > lapLen * 0.28;
            k.passedLate = !preStartGrid && k.trackS > lapLen * 0.72;
          }
          this.prevHeroLap = k.lap;
          this.raceTelemetry.reset(k.lap, this.raceElapsed);
          this.prevHeroRank = k.rank;
          this.localFinishNotified = k.finished;
          k.syncVisual(0, 1);
          this.cameraCtrl.reset(k, this.camera);
        } else {
          if (k.rouletteTimer <= 0 && st.rouletteTimer > 0) {
            k.rouletteTimer = st.rouletteTimer;
          }
          k.heldProp = st.heldProp;
          k.heldCount = st.heldCount;
          if (st.rouletteTimer === 0) k.rouletteTimer = 0;
          k.rank = st.rank;
          k.thunderCloudTimer = st.thunderCloudTimer;
          if (st.draggingKind !== undefined) {
            const remoteDrag = st.draggingKind === 1 ? 'banana' : st.draggingKind === 2 ? 'green_shell' : null;
            if (remoteDrag !== null) {
              k.draggingProp = remoteDrag;
              this.localDragHoldGuardUntil = 0;
            } else if (performance.now() >= this.localDragHoldGuardUntil) {
              k.draggingProp = null;
            }
          }
          if (st.scaleFlatTimer > k.scaleFlatTimer) k.scaleFlatTimer = st.scaleFlatTimer;
          if (st.scaleSmallTimer > k.scaleSmallTimer) k.scaleSmallTimer = st.scaleSmallTimer;
          k.inkedTimer = st.inkedTimer;
        }
      } else {
        k.applyRemoteState(st);
      }
    }
    this.itemSystem?.applyNetSnapshot(msg.items);
  }

  public handleRemoteItemUseRequest(
    peerId: string,
    kartId: number,
    throwForward?: boolean,
    action?: 'drag_start' | 'drag_cancel' | 'use',
  ): void {
    if (!this.isRacing || !this.isOnlineHost || !this.itemSystem || !this.graph) return;
    const k = this.karts.find((x) => x.peerId === peerId && x.id === kartId);
    if (!k || k.controlType !== 'remote' || k.finished) return;
    if (action === 'drag_start') {
      this.itemSystem.startDragItem(k);
      return;
    }
    if (action === 'drag_cancel') {
      this.itemSystem.cancelDragItem(k);
      return;
    }
    if (k.draggingProp !== null) {
      this.itemSystem.releaseDragItem(k, this.karts, throwForward);
    } else if (k.rouletteTimer <= 0 && k.heldProp !== 'NONE') {
      this.itemSystem.useItem(k, this.karts, throwForward);
    }
  }

  private recordItemHit(effect: Extract<NetItemEffectEvent, { kind: 'item_hit_credit' }>): void {
    const localKart = this.getLocalKart();
    if (localKart && effect.kartId === localKart.id) {
      if (this.practiceTarget?.id === effect.victimId) this.practiceHits++;
      this.raceTelemetry.addHit();
      localKart.propHitsLanded++;
    }
    if (effect.victimId !== undefined && effect.item) {
      this.hitReplay.mark(this.totalElapsed, effect.kartId, effect.victimId, effect.item, this.karts);
    }
  }

  private creditItemBox(kartId: number): void {
    if (this.raceMode === 'prop' && !this.practice && !this.activeChapter && this.getLocalKart()?.id === kartId) {
      this.onLocalItemBoxPickup?.();
    }
  }

  private handleLocalEffectFeedback(effect: NetItemEffectEvent): void {
    this.showItemFeedback(effect);
    if (effect.kind === 'pickup_sfx' && effect.stage === 'roll') this.creditItemBox(effect.kartId);
    if (effect.kind === 'driver_throw') {
      this.karts.find(kart => kart.id === effect.kartId)?.visual.driverAnimator.throwItem(effect.forward);
      return;
    }
    if (effect.kind === 'banana_block_credit' && effect.kartId === this.getLocalKart()?.id) this.bananaBlockCount++;
    if (effect.kind === 'item_hit_credit') this.recordItemHit(effect);
    const viewKart = this.getCameraTargetKart();
    const camRight = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();

    if (effect.kind === 'explosion') {
      const pos = this.tmpWorldPos.set(effect.x, effect.y, effect.z);
      if (viewKart) {
        const d = pos.distanceTo(viewKart.pos);
        if (d < 26) {
          this.cameraCtrl.triggerShake(0.4, Math.max(0.14, 0.42 * (1 - d / 26)));
        }
        if (d > 2 && d < 75) {
          void this.audio.playSpatialSfx(effect.sfxId, pos, viewKart.pos, camRight, 0.9, 75);
        }
      }
    } else if (effect.kind === 'lightning') {
      this.onLightningFlash?.();
      this.cameraCtrl.triggerShake(0.45, 0.35);
      if (this.isOnlineHost && this.mp) {
        const atk = this.karts.find((k) => k.id === effect.attackerId);
        if (atk) this.mp.broadcastBattleFeed(`⚡ ${atk.nickname} 释放了闪电风暴！`, 'hit');
      }
    } else if (effect.kind === 'quake') {
      const attacker = this.karts.find(kart => kart.id === effect.attackerId);
      if (attacker) this.vfx?.spawnShockwave(attacker.pos);
      this.cameraCtrl.triggerShake(0.55, 0.45);
      const localKart = this.getLocalKart();
      if (localKart && effect.victimIds.includes(localKart.id)) {
        this.onLocalHitFlash?.('hit');
      }
      if (this.isOnlineHost && this.mp) {
        const atk = this.karts.find((k) => k.id === effect.attackerId);
        if (atk) this.mp.broadcastBattleFeed(`🌋 ${atk.nickname} 引发了地震石怪！`, 'hit');
      }
    } else if (effect.kind === 'hit_spinout' || effect.kind === 'hit_launch') {
      const localKart = this.getLocalKart();
      if (localKart && localKart.id === effect.kartId) {
        this.onLocalHitFlash?.('hit');
      }
      if (this.isOnlineHost && this.mp && this.battleFeedCooldown <= 0) {
        const victim = this.karts.find((k) => k.id === effect.kartId);
        if (victim) {
          this.battleFeedCooldown = 1.6;
          this.mp.broadcastBattleFeed(`💥 ${victim.nickname} 被道具击中！`, 'hit');
        }
      }
    } else if (effect.kind === 'hit_flat') {
      const localKart = this.getLocalKart();
      if (localKart && localKart.id === effect.kartId) {
        this.onLocalHitFlash?.('flat');
      }
      const victim = this.karts.find((k) => k.id === effect.kartId);
      if (victim) this.vfx?.spawnHitImpact(victim.pos, 'flat');
    } else if (effect.kind === 'thunder_expired') {
      const localKart = this.getLocalKart();
      if (localKart && localKart.id === effect.kartId) {
        this.onLocalHitFlash?.('electric');
      }
      const victim = this.karts.find((k) => k.id === effect.kartId);
      if (victim) {
        this.vfx?.spawnLightningBolt(victim.pos);
        this.vfx?.spawnHitImpact(victim.pos, 'electric');
      }
    } else if (effect.kind === 'pickup_sfx' && effect.stage === 'done') {
      const localKart = this.getLocalKart();
      if (localKart && localKart.id === effect.kartId) {
        this.audio.playVoice(localKart.character.id, 'happy', localKart.character.voices);
      }
    }
  }

  private showItemFeedback(effect: NetItemEffectEvent): void {
    const vfx = this.vfx;
    if (!vfx) return;
    if (effect.kind === 'explosion' && effect.sfxId === 51204) {
      vfx.emitItemFeedback(this.tmpWorldPos.set(effect.x, effect.y, effect.z), 'block');
    } else if (effect.kind === 'lightning' || effect.kind === 'cuttlefish') {
      for (const id of effect.victimIds) {
        const kart = this.karts.find(candidate => candidate.id === id);
        if (kart) {
          vfx.emitItemFeedback(kart.pos, effect.kind === 'lightning' ? 'lightning' : 'ink');
          if (effect.kind === 'lightning') vfx.spawnLightningBolt(kart.pos);
        }
      }
    } else if (effect.kind === 'pickup_sfx' || effect.kind === 'boost' || effect.kind === 'thunder_start' || effect.kind === 'sfx') {
      const kart = this.karts.find(candidate => candidate.id === effect.kartId);
      if (!kart) return;
      if (effect.kind === 'pickup_sfx' && effect.stage === 'roll') vfx.emitItemFeedback(kart.pos, 'pickup');
      else if (effect.kind === 'boost') vfx.emitItemFeedback(kart.pos, effect.invincibleSec && !effect.autopilotSec ? 'star' : 'boost');
      else if (effect.kind === 'thunder_start') vfx.emitItemFeedback(kart.pos, 'lightning');
      else if (effect.kind === 'sfx' && (effect.sfxId === 51001 || effect.sfxId === 51603 || effect.sfxId === 52601)) vfx.emitItemFeedback(kart.pos, 'trap');
    }
  }

  public applyItemEffect(effect: NetItemEffectEvent): void {
    if (!this.isRacing) return;
    this.showItemFeedback(effect);
    const localKart = this.getLocalKart();
    const viewKart = this.getCameraTargetKart();
    const camRight = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();

    switch (effect.kind) {
      case 'driver_throw':
        this.karts.find(kart => kart.id === effect.kartId)?.visual.driverAnimator.throwItem(effect.forward);
        break;

      case 'dragon_fire_launch':
      case 'dragon_fire_impact':
        this.dragonFire?.receive(effect, this.volcanoClock, this.vfx);
        break;
      case 'shark_leap':
        this.trackActors?.receiveSharkLeap(effect.clock, effect.direction);
        break;

      case 'volcano_launch':
      case 'volcano_impact':
        this.volcanoEruption?.receive(effect, this.vfx);
        this.playEruptionCue(effect);
        break;

      case 'kart_bump':
        if (localKart?.id === effect.kartId && !localKart.finished) {
          localKart.vel.x += effect.vx;
          localKart.vel.z += effect.vz;
          localKart.pos.x += effect.dx;
          localKart.pos.z += effect.dz;
          localKart.forwardSpeed = Math.max(0, Math.sin(localKart.yaw) * localKart.vel.x + Math.cos(localKart.yaw) * localKart.vel.z);
        }
        break;

      case 'banana_block_credit':
        if (effect.kartId === localKart?.id) this.bananaBlockCount++;
        break;

      case 'item_hit_credit':
        this.recordItemHit(effect);
        break;

      case 'pickup_sfx':
        if (localKart && localKart.id === effect.kartId) {
          if (effect.stage === 'roll') {
            this.creditItemBox(effect.kartId);
            this.itemSystem?.queueRouletteSound();
          } else {
            this.itemSystem?.finishRouletteSound();
            this.audio.playVoice(localKart.character.id, 'happy', localKart.character.voices);
          }
        }
        break;

      case 'boost': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k && k.controlType === 'local') {
          k.triggerBoost(effect.duration, effect.speedBonus);
          if (effect.goldenSec) k.goldenMushroomTimer = effect.goldenSec;
          if (effect.bigSec) k.scaleBigTimer = effect.bigSec;
          if (effect.invincibleSec) k.invincibleTimer = Math.max(k.invincibleTimer, effect.invincibleSec);
          if (effect.autopilotSec) k.autopilotTimer = effect.autopilotSec;
          if (!effect.autopilotSec) void this.audio.playSfx(effect.sfxId, 0.88);
        } else if (k && viewKart && !effect.autopilotSec) {
          void this.audio.playSpatialSfx(effect.sfxId, k.pos, viewKart.pos, camRight, 0.75, 65);
        }
        break;
      }

      case 'thunder_expired': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k) {
          this.vfx?.spawnLightningBolt(k.pos);
          this.vfx?.spawnHitImpact(k.pos, 'electric');
        }
        if (localKart?.id === effect.kartId) {
          const hadCloud = localKart.thunderCloudTimer > 0;
          localKart.thunderCloudTimer = 0;
          localKart.scaleSmallTimer = 4.5;
          localKart.triggerSpinout(1.0);
          this.onLocalHitFlash?.('electric');
          if (hadCloud) void this.audio.playSfx(52901, 0.9);
        }
        break;
      }

      case 'thunder_start': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k) {
          k.thunderCloudTimer = 8.0;
          if (k.controlType === 'local') void this.audio.playSfx(52901, 0.8);
        }
        break;
      }

      case 'lightning':
        void this.audio.playSfx(51701, 0.85);
        this.onLightningFlash?.();
        this.cameraCtrl.triggerShake(0.45, 0.35);
        for (const vid of effect.victimIds) {
          const v = this.karts.find((x) => x.id === vid);
          if (v && v.controlType === 'local') {
            v.scaleSmallTimer = 5.5;
            v.triggerSpinout(0.95);
          }
        }
        break;

      case 'cuttlefish':
        for (const vid of effect.victimIds) {
          const v = this.karts.find((x) => x.id === vid);
          if (v && v.controlType === 'local') {
            v.inkedTimer = 5.5;
            void this.audio.playSfx(52401, 0.85);
          }
        }
        break;

      case 'quake': {
        const attacker = this.karts.find(kart => kart.id === effect.attackerId);
        if (attacker) this.vfx?.spawnShockwave(attacker.pos);
        void this.audio.playSfx(52801, 0.85);
        this.cameraCtrl.triggerShake(0.55, 0.45);
        for (const vid of effect.victimIds) {
          const v = this.karts.find((x) => x.id === vid);
          if (v && v.controlType === 'local') {
            v.triggerLaunch(1.2, 9.5);
            this.onLocalHitFlash?.('hit');
          }
        }
        break;
      }

      case 'hit_spinout': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k && k.controlType === 'local') {
          if (effect.soft) {
            k.triggerNpcStun(effect.duration);
          } else {
            k.triggerSpinout(effect.duration);
          }
          this.onLocalHitFlash?.('hit');
          void this.audio.playSfx(effect.sfxId, 0.85);
          this.cameraCtrl.triggerShake(0.35, 0.32);
        }
        if (effect.x !== undefined && effect.y !== undefined && effect.z !== undefined) {
          const pos = new THREE.Vector3(effect.x, effect.y, effect.z);
          if (effect.soft) {
            this.vfx?.spawnStunSparks(pos);
          } else {
            this.vfx?.spawnHitImpact(pos, effect.sfxId === 51002 ? 'banana' : effect.sfxId === 52601 ? 'cheat_box' : 'shell_red');
            this.vfx?.spawnExplosion(pos);
          }
          if (viewKart && (!k || k.id !== viewKart.id)) {
            void this.audio.playSpatialSfx(effect.sfxId, pos, viewKart.pos, camRight, 0.85, 70);
          }
        }
        break;
      }

      case 'hit_launch': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k) this.vfx?.spawnHitImpact(k.pos, 'launch');
        if (k && k.controlType === 'local') {
          k.triggerLaunch(effect.duration, effect.vy);
          this.onLocalHitFlash?.('hit');
          void this.audio.playSfx(effect.sfxId, 0.85);
          this.cameraCtrl.triggerShake(0.45, 0.4);
        }
        if (effect.x !== undefined && effect.y !== undefined && effect.z !== undefined) {
          const pos = new THREE.Vector3(effect.x, effect.y, effect.z);
          this.vfx?.spawnExplosion(pos);
          if (viewKart && (!k || k.id !== viewKart.id)) {
            void this.audio.playSpatialSfx(effect.sfxId, pos, viewKart.pos, camRight, 0.85, 70);
          }
        }
        break;
      }

      case 'hit_flat': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k) this.vfx?.spawnHitImpact(k.pos, 'flat');
        if (k && k.controlType === 'local') {
          k.scaleFlatTimer = effect.duration;
          k.forwardSpeed *= 0.4;
          this.onLocalHitFlash?.('flat');
          void this.audio.playSfx(effect.sfxId, 0.85);
          this.cameraCtrl.triggerShake(0.35, 0.35);
        }
        break;
      }

      case 'explosion': {
        const pos = new THREE.Vector3(effect.x, effect.y, effect.z);
        this.vfx?.spawnExplosion(pos, effect.color);
        if (viewKart) {
          const d = pos.distanceTo(viewKart.pos);
          if (d < 26) {
            this.cameraCtrl.triggerShake(0.4, Math.max(0.14, 0.42 * (1 - d / 26)));
          }
          void this.audio.playSpatialSfx(effect.sfxId, pos, viewKart.pos, camRight, 0.9, 75);
        } else {
          void this.audio.playSfx(effect.sfxId, 0.85);
        }
        break;
      }

      case 'sfx': {
        const k = this.karts.find((x) => x.id === effect.kartId);
        if (k && k.controlType === 'local') {
          void this.audio.playSfx(effect.sfxId, effect.volume);
        } else if (k && viewKart) {
          void this.audio.playSpatialSfx(effect.sfxId, k.pos, viewKart.pos, camRight, effect.volume, 65);
        }
        break;
      }
    }
  }

  public convertRemotePeerToAi(peerId: string): void {
    if (!this.isRacing || !this.isOnlineHost) return;
    const k = this.karts.find((x) => x.peerId === peerId);
    if (!k) return;
    k.controlType = 'ai';
    k.peerId = null;
    k.isPlayer = false;
    if (!k.nickname.endsWith('[AI]') && !k.nickname.endsWith(' (AI)')) {
      k.nickname = `${k.nickname} (AI)`;
    }
    this.aiControllers.set(k.id, new KartAI(k.id, this.aiDifficulty, this.isMirroredTrack));
    if (!this.funMaker && this.graph && this.currentTrackInfo) {
      this.funMaker = new FunMaker(
        this.resolveFunMakerConfig(this.currentTrackInfo),
        this.aiDifficulty,
        this.raceTotalLaps,
        this.graph.lapLength,
      );
      this.funMaker.initRacers(this.karts);
    }
  }

  public getLocalKart(): KartEntity | undefined {
    if (this.isSpectating) return undefined;
    return this.karts[this.localKartIndex] ?? this.karts[0];
  }

  public restartRace(): void {
    this.podium?.dispose();
    this.podium = undefined;
    if (!this.activeTrack || !this.collision || !this.graph) return;
    this.removePracticeTarget();
    this.audio.stopDrift();
    this.audio.setDrillVolume(0);
    const grid = expandStartingGrid(this.activeTrack.meta, this.karts.length, this.graph, this.collision);
    const authoredSlots = this.karts.map((_, index) => index);
    const slots = this.isOnline || this.practice ? authoredSlots : shuffled(authoredSlots);
    for (let i = 0; i < this.karts.length; i++) {
      const k = this.karts[i];
      const slotIndex = slots[i];
      const slot = grid[slotIndex] ?? grid[0];
      const startPos = slot ? new THREE.Vector3(...slot.pos) : new THREE.Vector3(0, 2, 0);
      const startFwd = slot ? new THREE.Vector3(...slot.forward).normalize() : new THREE.Vector3(0, 0, -1);
      const gh = this.collision.raycastRoadColumn(startPos.x, startPos.z, startPos.y);
      if (gh.hit) {
        startPos.y = gh.y + 0.08;
      } else {
        const ghAny = this.collision.raycastGround(startPos.x, startPos.y + 3, startPos.z, 20);
        if (ghAny.hit) startPos.y = ghAny.y + 0.08;
      }
      k.reset(startPos, startFwd);
      if (k.controlType !== 'remote' && slot?.row) {
        k.armRearGridStart();
      }
      k.rank = slotIndex + 1;
    }
    for (const ai of this.aiControllers.values()) {
      ai.reset();
    }
    this.trackActors?.reset();
    this.dragonFire?.reset();
    this.funMaker?.reset(this.karts);
    this.itemSystem?.reset();
    this.vfx?.reset(this.karts);
    this.volcanoEruption?.reset();
    this.iceCrushers?.reset();
    this.courseHazards?.reset();
    this.pirateCannons?.reset();
    this.chapterLeadSec = 0;
    this.chapterCollisionCount = 0;
    this.volcanoClock = 0;
    for (const trap of this.volcanoTraps) {
      const lift = this.computeVolcanoTrapLift(0, trap.phase);
      trap.obj.position.y = trap.baseY + lift;
      trap.lift = lift;
      trap.prevLift = lift;
    }
    for (const ball of this.skyBalls) {
      ball.squish = 0;
      ball.obj.scale.copy(ball.baseScale);
    }
    this.localDragHoldGuardUntil = 0;
    if (!this.activeChapter && !this.practice && this.raceMode === 'timing' && this.currentTrackInfo && this.currentCharInfo && this.currentCarInfo) {
      if (!this.ghostSystem) {
        this.ghostSystem = new GhostSystem(this.scene, this.loader);
      }
      this.ghostSystem.startRecording(
        trackRecordId(this.currentTrackInfo.id, this.isReversedTrack),
        this.isMirroredTrack,
        this.raceTotalLaps,
        this.currentCharInfo.key,
        this.currentCarInfo.key,
      );
      if (this.lastSavedNewRecord || !this.ghostSystem.hasPlayback()) {
        this.lastSavedNewRecord = false;
        void this.ghostSystem.spawnPlayback(trackRecordId(this.currentTrackInfo.id, this.isReversedTrack), this.isMirroredTrack, this.raceTotalLaps, this.challengeGhost);
      } else {
        this.ghostSystem.resetPlayback();
      }
    }
    this.raceIntro = undefined;
    this.introSkipped = false;
    this.onlineStartAtLocalMs = 0;
    this.introTimer = 0;
    this.countdownTimer = 3.4;
    this.prevCountdownNum = 4;
    this.raceElapsed = 0;
    this.physicsAccum = 0;
    this.finishCountdown = -1;
    this.firstFinisherName = '';
    this.lastFinishWarnSec = 16;
    this.localFinishNotified = false;
    this.announcedFinishedKarts.clear();
    this.npcStunCooldowns.clear();
    this.resetRaceTrackers();
    this.camera.clearViewOffset();
    this.isPaused = false;
    this.isFinished = false;
    const localKart = this.getLocalKart();
    if (localKart) this.cameraCtrl.reset(localKart, this.camera);
    this.audio.stopCountdownCue();
    if (this.currentTrackInfo) {
      void this.audio.playBgm(this.currentTrackInfo.bgmId);
    }
    this.audio.startEngine();
  }

  public cleanupRace(): void {
    this.raceLoadToken++;
    this.loadingRaceToken = null;
    for (const abort of [...this.activeRaceLoadAborts]) abort();
    this.activeRaceLoadAborts.clear();
    this.sortedKarts = [];
    this.aiJumpPlatforms = [];
    this.lastSavedNewRecord = false;
    this.ultraRenderer.detach();
    this.raceIntro = undefined;
    this.introSkipped = false;
    this.onlineStartAtLocalMs = 0;
    this.isRacing = false;
    this.camera.clearViewOffset();
    this.isPaused = false;
    this.isFinished = false;
    this.isOnline = false;
    this.isOnlineHost = false;
    this.isSpectating = false;
    this.spectateIndex = 0;
    this.mp = null;
    this.waitingForRaceGo = false;
    this.pendingRejoinSnapshot = false;
    this.isRejoiningRace = false;
    this.localDragHoldGuardUntil = 0;
    this.introTimer = 0;
    this.localKartIndex = 0;
    this.announcedFinishedKarts.clear();
    this.npcStunCooldowns.clear();
    this.finishCountdown = -1;
    this.firstFinisherName = '';
    this.lastFinishWarnSec = 16;
    this.localFinishNotified = false;
    this.resetRaceTrackers();
    this.audio.stopCountdownCue();
    this.audio.stopEngine();
    this.audio.setPowerBGM(null);
    this.audio.setBgmPlaybackRate(1.0);
    this.tiltCtrl.stop();

    for (const k of this.karts) {
      this.scene.remove(k.visual.root);
      this.disposeAssembledKart(k.visual);
    }
    this.karts = [];
    this.aiControllers.clear();

    this.dragonFire?.dispose();
    this.dragonFire = null;
    this.trackActors?.dispose();
    this.trackActors = null;

    this.pirateCannons?.dispose();
    this.pirateCannons = null;

    this.activeChapter = null;
    this.chapterLeadSec = 0;
    this.chapterCollisionCount = 0;

    this.ghostSystem?.dispose();
    this.ghostSystem = null;
    this.challengeGhost = undefined;
    this.podium?.dispose();
    this.podium = undefined;
    this.raceWeather?.dispose();
    this.raceWeather = undefined;
    this.courseHazards?.dispose();
    this.courseHazards = undefined;
    this.practice = false;
    this.practiceStops = [];
    this.practiceTarget = undefined;
    this.practiceTargetTicket++;
    this.practiceShellDelay = 0;
    this.practiceHits = 0;
    this.landingGuide?.dispose();
    this.landingGuide = undefined;
    if (this.practiceCollision) {
      this.practiceCollision.removeFromParent();
      for (const object of this.practiceCollision.children) {
        if (!(object instanceof THREE.LineSegments)) continue;
        object.geometry.dispose();
        (object.material as THREE.Material).dispose();
      }
      this.practiceCollision = undefined;
    }
    if (this.practiceGuide) {
      this.scene.remove(this.practiceGuide);
      this.practiceGuide.geometry.dispose();
      (this.practiceGuide.material as THREE.LineBasicMaterial).dispose();
      this.practiceGuide = undefined;
    }

    this.funMaker = null;

    this.itemSystem?.dispose();
    this.itemSystem = null;

    this.vfx?.dispose();
    this.vfx = null;

    this.iceCrushers?.dispose();
    this.iceCrushers = null;
    this.coldFountains?.dispose();
    this.coldFountains = null;
    // AssetLoader owns the 2-track LRU cache and disposes tracks only on eviction!
    if (this.activeTrack) {
      this.scene.remove(this.activeTrack.visualScene);
      if (this.activeTrack.transient) this.loader.disposeTrackData(this.activeTrack);
      this.activeTrack = null;
    }

    this.collision?.dispose();
    this.collision = null;
    this.trackAmbientAudio = null;
    this.trackSurfaceAudio = null;
    this.graph = null;
    this.animatedMats = [];
    this.disposeVolcanoShadows();
    this.volcanoEruption?.dispose();
    this.volcanoEruption = null;
    for (const trap of this.volcanoTraps) {
      trap.obj.position.y = trap.baseY;
    }
    this.volcanoTraps = [];
    for (const ball of this.skyBalls) ball.obj.scale.copy(ball.baseScale);
    this.skyBalls = [];
    this.scene.background = new THREE.Color(0x0e1a36);
    this.scene.fog = null;
  }

  public respawnPlayer(): void {
    if (
      this.isRacing &&
      !this.isPaused &&
      !this.isFinished &&
      !this.isSpectating &&
      !this.waitingForRaceGo &&
      this.introTimer <= 0 &&
      this.countdownTimer <= 0.35 &&
      this.graph &&
      this.collision
    ) {
      this.getLocalKart()?.respawnOnTrack(this.graph, this.collision, this.avoidClawRecovery);
    }
  }

  public setPaused(p: boolean): void {
    this.isPaused = p;
    if (p) {
      this.getLocalKart()?.cancelDrift();
      this.itemSystem?.pauseRouletteSound();
      this.audio.stopDrift();
      this.audio.setDrillVolume(0);
      this.audio.updateEngine(0, false, true);
    }
  }

  private readPlayerInput(): KartInput {
    let throttle = this.touchInput.throttle || (this.autoDrive ? 1 : 0);
    let steer = this.touchInput.steer + (this.tiltCtrl.isEnabled() ? this.tiltCtrl.getSteer() : 0);
    let drift = this.touchInput.drift;
    let useItem = this.touchInput.useItem;
    let throwDir: -1 | 0 | 1 = this.touchInput.throwDir;

    if (this.autoDrive && !this.touchInput.throttle && drift && Math.abs(steer) < 0.15 && !this.getLocalKart()?.drifting) {
      throttle = -0.5;
    }

    const kb = this.keyBindings;
    const bound = this.boundKeys;
    if (this.keys.has(kb.gas) || (!bound.has('ArrowUp') && this.keys.has('ArrowUp'))) throttle = 1;
    if (this.keys.has(kb.brake) || (!bound.has('ArrowDown') && this.keys.has('ArrowDown'))) throttle = -1;
    if (this.keys.has(kb.left) || (!bound.has('ArrowLeft') && this.keys.has('ArrowLeft'))) steer += 1;
    if (this.keys.has(kb.right) || (!bound.has('ArrowRight') && this.keys.has('ArrowRight'))) steer -= 1;
    if (
      this.keys.has(kb.drift) ||
      (!bound.has('ShiftRight') && this.keys.has('ShiftRight')) ||
      (!bound.has('KeyK') && this.keys.has('KeyK'))
    ) {
      drift = true;
    }
    if (
      this.keys.has(kb.item) ||
      (!bound.has('KeyJ') && this.keys.has('KeyJ')) ||
      (!bound.has('KeyE') && this.keys.has('KeyE'))
    ) {
      useItem = true;
    }

    // Forward/backward throw modifier without interfering with regular W gas holding:
    // Brake (S/ArrowDown) aims backward; ArrowUp (when gas!=ArrowUp) or W (when gas!=KeyW) aims forward.
    if (throwDir === 0) {
      if (this.keys.has(kb.brake) || (!bound.has('ArrowDown') && this.keys.has('ArrowDown'))) {
        throwDir = -1;
      } else if (
        (kb.gas !== 'ArrowUp' && this.keys.has('ArrowUp')) ||
        (kb.gas !== 'KeyW' && this.keys.has('KeyW'))
      ) {
        throwDir = 1;
      }
    }

    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = gps[0];
    if (gp) {
      const ax = gp.axes[0] ?? 0;
      if (Math.abs(ax) > 0.15) steer -= ax;
      const ay = gp.axes[1] ?? 0;
      if (throwDir === 0 && Math.abs(ay) > 0.55) {
        throwDir = ay < 0 ? 1 : -1;
      }
      if (gp.buttons[0]?.pressed || gp.buttons[7]?.pressed) throttle = 1;
      if (gp.buttons[1]?.pressed || gp.buttons[6]?.pressed) throttle = -1;
      if (gp.buttons[5]?.pressed) drift = true;
      if (gp.buttons[2]?.pressed || gp.buttons[4]?.pressed) useItem = true;
    }

    return {
      throttle: Math.max(-1, Math.min(1, throttle)),
      steer: Math.max(-1, Math.min(1, steer)),
      drift,
      useItem,
      throwDir,
    };
  }

  private computeBuffBar(kart: KartEntity): HudBuffInfo | null {
    if (kart.autopilotTimer > 0) {
      return { label: '超级导弹导航', ratio: Math.min(1, kart.autopilotTimer / 5.0), color: '#ff5232' };
    }
    if (kart.invincibleTimer > 0) {
      return { label: '幸运星无敌', ratio: Math.min(1, kart.invincibleTimer / 7.5), color: '#ffe44d' };
    }
    if (kart.scaleBigTimer > 0) {
      return { label: '巨大化冲撞', ratio: Math.min(1, kart.scaleBigTimer / 7.5), color: '#ff8a24' };
    }
    if (kart.goldenMushroomTimer > 0) {
      return { label: '黄金无限加速', ratio: Math.min(1, kart.goldenMushroomTimer / 6.5), color: '#ffd428' };
    }
    if (kart.thunderCloudTimer > 0) {
      return { label: '雷电乌云', ratio: Math.min(1, kart.thunderCloudTimer / 8.0), color: '#b46bff' };
    }
    return null;
  }

  private computeGapBar(viewKart: KartEntity): HudGapInfo | null {
    if (this.karts.length < 2) return null;
    const sorted = this.sortedKarts.length === this.karts.length
      ? this.sortedKarts
      : (this.sortedKarts = [...this.karts].sort((a, b) => a.rank - b.rank));
    const idx = sorted.findIndex((k) => k.id === viewKart.id);
    if (idx < 0) return null;
    const refSpeed = Math.max(20, viewKart.car.stats.maxSpeed);

    let ahead: { name: string; sec: number } | null = null;
    if (idx > 0) {
      const ak = sorted[idx - 1];
      const sec = ak.finished && viewKart.finished
        ? Math.max(0.05, viewKart.finishTime - ak.finishTime)
        : Math.max(0.05, (ak.totalProgress - viewKart.totalProgress) / refSpeed);
      ahead = { name: ak.nickname, sec: Math.min(99.9, Math.round(sec * 10) / 10) };
    }

    let behind: { name: string; sec: number } | null = null;
    if (idx < sorted.length - 1) {
      const bk = sorted[idx + 1];
      const sec = bk.finished && viewKart.finished
        ? Math.max(0.05, bk.finishTime - viewKart.finishTime)
        : Math.max(0.05, (viewKart.totalProgress - bk.totalProgress) / refSpeed);
      behind = { name: bk.nickname, sec: Math.min(99.9, Math.round(sec * 10) / 10) };
    }

    return { ahead, behind };
  }

  private computeNameplates(localKart: KartEntity | undefined): HudNameplate[] {
    if (!this.isOnline || this.karts.length <= 1) return [];
    const w = window.innerWidth;
    const h = window.innerHeight;
    const out: HudNameplate[] = [];
    for (const k of this.karts) {
      if (localKart && k.id === localKart.id) continue;
      this.tmpWorldPos.set(k.renderPos.x, k.renderPos.y + 2.1, k.renderPos.z);
      const dist = this.camera.position.distanceTo(this.tmpWorldPos);
      if (dist > 90 || dist < 1.2) continue;
      this.tmpProj.copy(this.tmpWorldPos).project(this.camera);
      if (this.tmpProj.z > 1 || this.tmpProj.z < -1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * w;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * h;
      if (sx < -40 || sx > w + 40 || sy < -30 || sy > h + 30) continue;
      out.push({
        id: k.id,
        name: k.nickname,
        rank: k.rank,
        x: Math.round(sx),
        y: Math.round(sy),
        isHero: false,
      });
    }
    return out;
  }

  private getAiDebug(view: KartEntity): HudSnapshot['aiDebug'] {
    if (!this.aiDebugEnabled || !this.collision || (this.isOnline && !this.isOnlineHost)) return;
    let subject: KartEntity | undefined;
    let best = Infinity;
    for (const kart of this.karts) {
      if (kart.finished || !this.aiControllers.get(kart.id)?.drivingDebug) continue;
      const distance = kart.pos.distanceToSquared(view.pos);
      if (distance < best) {
        subject = kart;
        best = distance;
      }
    }
    if (!subject) return;
    const frame = this.aiControllers.get(subject.id)!.drivingDebug!;
    const project = (x: number, y: number, z: number) => {
      const point = this.tmpProj.set(x, y, z).project(this.camera);
      if (Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1) {
        return { x: (point.x + 1) * 50, y: (1 - point.y) * 50 };
      }
    };
    const floor = this.collision.raycastRoadColumn(frame.target.x, frame.target.z, subject.pos.y);
    return {
      name: subject.nickname, action: frame.action, recoveries: subject.recoveryCount,
      target: floor.hit ? project(frame.target.x, floor.y + 0.6, frame.target.z) : undefined,
      brake: frame.brake ? project(frame.brake.x, frame.brake.y + 0.65, frame.brake.z) : undefined,
    };
  }

  private startLoop(): void {
    this.lastFrameMs = performance.now();
    let firstPersonKart: KartEntity | undefined;
    let prevFirstPersonKart: KartEntity | undefined;
    const tick = (nowMs: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.contextLost) return;
      const presentationDt = Math.max(0, (nowMs - this.lastFrameMs) / 1000);
      const rawDt = Math.min(0.05, Math.max(0.001, presentationDt));
      this.lastFrameMs = nowMs;
      this.totalElapsed += rawDt;

      this.fpsFrames += 1;
      this.fpsTimer += rawDt;
      if (this.fpsTimer >= 0.5) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsTimer);
        this.fpsFrames = 0;
        this.fpsTimer = 0;
      }

      if (this.podium) {
        for (const am of this.animatedMats) {
          am.map.offset.x = (am.map.offset.x + am.speedX * rawDt) % 1;
          am.map.offset.y = (am.map.offset.y + am.speedY * rawDt) % 1;
        }
        this.podium.getWorldCenter(this.tmpPodiumCenter);
        this.coldFountains?.update(this.totalElapsed, this.tmpPodiumCenter, this.qualityLevel === 'low');
        this.raceWeather?.update(this.tmpPodiumCenter, this.volcanoClock);
        if (this.podium.update(rawDt)) {
          if (this.qualityLevel === 'ultra' && this.activeTrack && this.collision) {
            this.ultraRenderer.render(
              this.podium.getCamera(),
              [],
              undefined,
              this.collision,
              this.graph ?? undefined,
              true,
              this.tmpPodiumCenter,
            );
          } else {
            this.renderer.render(this.scene, this.podium.getCamera());
          }
        }
        return;
      }

      if (this.isShowcase) {
        if (this.showcaseWorldMode) {
          for (const am of this.animatedMats) {
            am.map.offset.x = (am.map.offset.x + am.speedX * rawDt) % 1;
            am.map.offset.y = (am.map.offset.y + am.speedY * rawDt) % 1;
          }
          this.coldFountains?.update(this.totalElapsed, this.showcaseStageRoot.position, this.qualityLevel === 'low');
        }
        if (!this.showcaseMotion.matches && !this.showcaseDragging && performance.now() >= this.showcaseAutoResumeMs) {
          this.showcaseAngle += rawDt * 0.46;
        }
        this.showcaseGroup.rotation.y = this.showcaseAngle;
        this.showcaseAssembled?.driverAnimator.updatePreview(rawDt);
        if (this.showcaseWorldMode && this.showcaseBackdropReady && this.qualityLevel === 'ultra' && this.showcaseTrack) {
          this.ultraRenderer.render(
            this.camera,
            [],
            undefined,
            undefined,
            this.showcaseGraph ?? undefined,
            true,
            this.showcaseStageRoot.position,
          );
        } else {
          this.renderer.render(this.scene, this.camera);
        }
        return;
      }

      if (!this.isRacing || !this.activeTrack || !this.collision || !this.graph) {
        firstPersonKart = undefined;
        prevFirstPersonKart = undefined;
        this.renderer.render(this.scene, this.camera);
        return;
      }

      const simActive = !this.isPaused || this.isOnline;
      if (simActive) {
        firstPersonKart = undefined;
        if (this.itemReqCooldown > 0) this.itemReqCooldown = Math.max(0, this.itemReqCooldown - rawDt);
        if (this.battleFeedCooldown > 0) this.battleFeedCooldown = Math.max(0, this.battleFeedCooldown - rawDt);
        this.volcanoClock += rawDt;

        for (const am of this.animatedMats) {
          am.map.offset.x = (am.map.offset.x + am.speedX * rawDt) % 1;
          am.map.offset.y = (am.map.offset.y + am.speedY * rawDt) % 1;
        }

        // Intro flyover + Countdown progression
        const localKart = this.getLocalKart();
        let canMove = true;
        let cdPhase = -1;
        let isIntroActive = false;

        if (this.waitingForRaceGo) {
          canMove = false;
          cdPhase = -1;
          isIntroActive = true;
        } else if (this.introTimer > 0) {
          this.introTimer = Math.max(0, this.introTimer - presentationDt);
          canMove = false;
          cdPhase = -1;
          isIntroActive = true;
        } else if (this.countdownTimer > 0) {
          const prev = this.countdownTimer;
          this.countdownTimer = Math.max(0, this.onlineStartAtLocalMs
            ? (this.onlineStartAtLocalMs - Date.now()) / 1000 + .35
            : this.countdownTimer - presentationDt);
          const ceilNum = Math.ceil(this.countdownTimer - 0.35);
          isIntroActive = this.isOnline && this.countdownTimer > ONLINE_COUNTDOWN_SECONDS + .35;
          cdPhase = isIntroActive ? -1 : ceilNum >= 1 ? Math.min(3, ceilNum) : 0;
          if (cdPhase > 0 && cdPhase !== this.prevCountdownNum && !this.isPaused) {
            void this.audio.playCountdownCue(cdPhase as 1 | 2 | 3, 0.9);
          }

          const pinNow = this.isPaused ? { throttle: 0, steer: 0, drift: false, useItem: false } : this.readPlayerInput();
          if (this.countdownTimer > 0.35 && this.countdownTimer <= 1.15 && pinNow.throttle > 0.2) {
            this.rocketArmed = true;
          }

          if (cdPhase === 0 && prev > 0.35) {
            if (!this.isPaused) void this.audio.playCountdownCue(0, 0.95);
            if (this.currentTrackInfo) {
              void this.audio.playBgm(this.currentTrackInfo.bgmId);
            }
            if ((this.rocketArmed || pinNow.throttle > 0.2) && localKart) {
              localKart.triggerBoost(1.1, 10.5);
              void this.audio.playSfx(40002, 0.9);
              Haptics.boost();
              this.onBanner?.('超级起步! 火箭加速!', 'rocket');
            }
            if (!this.isOnline || this.isOnlineHost) {
              const chance = AI_PERFECT_START_CHANCE[this.aiDifficulty];
              for (const kart of this.karts) {
                if (kart.controlType === 'ai' && Math.random() < chance) kart.triggerBoost(1.1, 10.5);
              }
            }
            this.rocketArmed = false;
          }
          canMove = this.countdownTimer <= 0.35;
          if (this.countdownTimer <= 0) cdPhase = -1;
          this.prevCountdownNum = cdPhase;
        }
        this.syncedCountdownPhase = cdPhase;

        // Dynamic creatures, Factory claws & Maple tollgate barriers
        const authoritative = !this.isOnline || this.isOnlineHost;
        this.trackActors?.update(
          this.volcanoClock,
          this.karts,
          rawDt,
          canMove,
          (gatePos) => {
            const obs = this.getCameraTargetKart();
            if (obs) {
              const right = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
              void this.audio.playSpatialSfx(20802, gatePos, obs.renderPos, right, 0.72, 65);
            }
          },
          (kart, clawPos) => {
            this.vfx?.spawnHitImpact(clawPos, 'flat');
            const obs = this.getCameraTargetKart();
            if (kart === obs) {
              void this.audio.playSfx(51202, 0.9);
              this.cameraCtrl.triggerShake(0.35, 0.35);
            } else if (obs) {
              const right = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
              void this.audio.playSpatialSfx(51202, clawPos, obs.renderPos, right, 0.72, 65);
            }
          },
          authoritative ? (clock, direction) => this.mp?.broadcastItemEffect({ kind: 'shark_leap', clock, direction }) : null,
        );
        if (canMove && !this.isPaused && this.trackAmbientAudio) {
          const obs = this.getCameraTargetKart();
          if (obs) {
            const right = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
            this.trackAmbientAudio.update(rawDt, obs.renderPos, right, this.audio);
          }
        }

        for (let bi = 0; bi < this.skyBalls.length; bi++) {
          const ball = this.skyBalls[bi];
          for (const k of this.karts) {
            if (k.vel.y > 8 && k.pos.distanceTo(ball.center) < ball.radius + 2.8) {
              ball.squish = Math.max(ball.squish, 1.0);
            }
          }
          if (ball.squish > 0.001) {
            ball.squish = Math.max(0, ball.squish - rawDt * 2.2);
            const wave = Math.sin((1 - ball.squish) * Math.PI * 3.5) * ball.squish * 0.16;
            const sxz = 1 + wave;
            const sy = 1 / Math.max(0.72, sxz * sxz * 0.85 + 0.15);
            ball.obj.scale.set(
              ball.baseScale.x * sxz,
              ball.baseScale.y * sy,
              ball.baseScale.z * sxz,
            );
          } else {
            const breathe = 1 + Math.sin(this.totalElapsed * 1.8 + bi * 1.9) * 0.012;
            ball.obj.scale.set(
              ball.baseScale.x * breathe,
              ball.baseScale.y / Math.sqrt(breathe),
              ball.baseScale.z * breathe,
            );
          }
        }

        const trapCameraTarget = this.getCameraTargetKart();
        const fixedDt = 1 / 60;
        this.physicsAccum += rawDt;
        this.courseHazards?.update(this.volcanoClock, canMove && !this.isFinished, this.karts, authoritative,
          (kart, fire) => this.applyTrackStun(kart, fire ? 1.05 : 0.65, fire ? 51002 : 20702));
        this.dragonFire?.update(this.volcanoClock, rawDt, canMove && !this.isFinished,
          authoritative, this.karts, this.vfx,
          effect => this.mp?.broadcastItemEffect(effect),
          kart => this.applyTrackStun(kart, 1.05, 51002));
        this.volcanoEruption?.update(this.volcanoClock, this.raceElapsed, canMove && !this.isFinished,
          authoritative, this.karts, trapCameraTarget, this.vfx,
          effect => { this.playEruptionCue(effect); this.mp?.broadcastItemEffect(effect); },
          kart => this.applyTrackStun(kart, 1.25, 51002));
        this.pirateCannons?.update(this.volcanoClock, this.raceElapsed, canMove && !this.isFinished,
          authoritative, this.karts, trapCameraTarget, this.vfx, this.audio,
          kart => this.applyTrackStun(kart, 1.0, 52301));
        while (this.physicsAccum >= fixedDt) {
          this.physicsAccum -= fixedDt;
          const stepClock = this.volcanoClock - this.physicsAccum;
          for (const trap of this.volcanoTraps) {
            trap.prevLift = trap.lift;
            const lift = this.computeVolcanoTrapLift(stepClock, trap.phase);
            trap.obj.position.y = trap.baseY + lift;
            trap.lift = lift;
            if (trap.prevLift > 0.2 && lift <= 0.2) {
              this.vfx?.spawnVolcanoImpactSmoke(trap.center);
              if (trapCameraTarget && trapCameraTarget.pos.distanceToSquared(trap.center) < 36 * 36) {
                this.cameraCtrl.triggerShake(0.22, 0.18);
              }
              if (trapCameraTarget && trapCameraTarget.pos.distanceToSquared(trap.center) < 65 * 65) {
                const right = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
                void this.audio.playSpatialSfx(20502, trap.center, trapCameraTarget.pos, right, 0.65, 70);
              }
            }
          }
          this.iceCrushers?.update(stepClock, canMove ? this.karts : [], authoritative,
            point => {
              this.vfx?.spawnIceSlamPuff(point);
              if (trapCameraTarget && trapCameraTarget.pos.distanceToSquared(point) < 30 ** 2) this.cameraCtrl.triggerShake(0.2, 0.26);
            }, kart => this.applyTrackStun(kart, 1.15, 51202));
          if (canMove && (!this.isFinished || (this.isOnlineHost && this.karts.some((k) => !k.finished)))) {
            this.raceElapsed += fixedDt;
          }

          const totalLaps = this.practice ? Infinity : this.raceTotalLaps;
          if (authoritative && canMove && this.funMaker) {
            this.funMaker.update(fixedDt, this.karts);
          }

          const aiHazards = this.aiControllers.size > 0 ? this.itemSystem?.getActiveHazards() : undefined;
          const aiStunNpcs = this.aiControllers.size > 0 ? this.activeTrack.meta.stunNpcs : undefined;
          const aiSpeedUps = this.aiControllers.size > 0 ? this.activeTrack.meta.speedUps : undefined;
          const aiJumps = this.aiControllers.size > 0 ? this.aiJumpPlatforms : undefined;

          for (let i = 0; i < this.karts.length; i++) {
            const k = this.karts[i];
            if (k.controlType === 'remote') {
              const thunderExpired = k.stepRemote(fixedDt, this.collision);
              if (thunderExpired && this.isOnlineHost) {
                k.scaleSmallTimer = 4.5;
                k.triggerSpinout(1.0);
                this.mp?.broadcastItemEffect({ kind: 'thunder_expired', kartId: k.id });
              }
              continue;
            }
            let inp: KartInput;
            if (k.controlType === 'local' && !this.isFinished && !k.finished && !this.isPaused) {
              inp = this.readPlayerInput();
            } else if (k.controlType === 'ai') {
              const ai = this.aiControllers.get(k.id);
              const threat = this.itemSystem?.getIncomingShellWarning(k.id, k.pos);
              inp = ai
                ? ai.computeInput(
                    k,
                    localKart ?? this.karts[0],
                    this.graph,
                    fixedDt,
                    this.itemSystem?.boxes || [],
                    this.collision,
                    canMove,
                    {
                      hazards: aiHazards,
                      stunNpcs: aiStunNpcs,
                      speedUps: aiSpeedUps,
                      jumpPlatforms: aiJumps,
                      courseLaunches: this.aiCourseLaunches,
                      allKarts: this.karts,
                      funMaker: this.funMaker ?? undefined,
                      incomingThreatDist: threat?.distance ?? null,
                      debug: this.aiDebugEnabled && (!this.isOnline || this.isOnlineHost),
                    },
                  )
                : { throttle: 0.9, steer: 0, drift: false, useItem: false };
            } else {
              inp = { throttle: 0, steer: 0, drift: false, useItem: false };
            }
            if (k === this.practiceTarget) {
              const limit = this.practiceTargetMode === 'moving' ? 9 : this.practiceTargetMode === 'defense' ? 16 : 0;
              inp = limit > 0
                ? { ...inp, throttle: k.forwardSpeed < limit ? inp.throttle : -0.25, drift: false, useItem: false }
                : { throttle: 0, steer: 0, drift: false, useItem: false };
              if (canMove && localKart && this.practiceShellDelay > 0) {
                this.practiceShellDelay -= fixedDt;
                if (this.practiceShellDelay <= 0) this.itemSystem?.throwTrainingShell(k, localKart);
              }
            }

            if (canMove) {
              k.updateSlipstream(fixedDt, this.karts);
            }
            const previousDriftBoosts = k.driftBoostCount;
            const previousCharge = k.driftLevel;
            k.update(fixedDt, inp, this.collision, this.graph, totalLaps, this.raceElapsed, this.audio, canMove,
              this.avoidClawRecovery);
            if (canMove && !this.practice && k.controlType === 'local') {
              this.raceTelemetry.update(
                k.finished ? k.finishTime : this.raceElapsed,
                k.lap,
                Math.max(0, k.totalProgress / this.graph.lapLength - (k.lap - 1)),
                Math.abs(k.forwardSpeed),
                k.driftBoostCount - previousDriftBoosts,
                k.finished,
                k.trackS,
              );
            }
            if (this.practice && k.controlType === 'local') {
              if (this.raceElapsed - this.lastPracticeBoostAt > 5 || k.spinoutTimer > 0) this.practiceCombo = 0;
              if (k.driftBoostCount > previousDriftBoosts) {
                this.practiceCombo++;
                this.practiceScore += 100 * previousCharge * this.practiceCombo;
                this.lastPracticeBoostAt = this.raceElapsed;
              }
            }

            // Release held tail-dragged item when player releases item button
            if (canMove && k.controlType === 'local' && k.draggingProp !== null && !inp.useItem) {
              const throwForward = inp.throwDir === 1 ? true : inp.throwDir === -1 ? false : undefined;
              this.localDragHoldGuardUntil = 0;
              if (authoritative) {
                this.itemSystem?.releaseDragItem(k, this.karts, throwForward);
                this.audio.playVoice(k.character.id, 'throw', k.character.voices);
              } else {
                this.itemSystem?.cancelDragItem(k);
                this.mp?.sendItemUseRequest(k.id, throwForward, 'use');
                this.audio.playVoice(k.character.id, 'throw', k.character.voices);
              }
            }
          }

          if (canMove && localKart && this.raceMode === 'timing' && !localKart.finished) {
            this.ghostSystem?.recordFrame(this.raceElapsed, localKart);
          }

          if (canMove) {
            if (authoritative) {
              const flatBefore = this.isOnlineHost ? this.karts.map((k) => k.scaleFlatTimer) : [];
              resolveKartCollisions(this.karts, this.audio, (kart, vx, vz, dx, dz) => {
                if (Math.hypot(vx, vz) > 2.2 && this.totalElapsed > this.nextCollisionFx) {
                  this.nextCollisionFx = this.totalElapsed + .14;
                  this.vfx?.emitDrivingFeedback(kart, 'bump');
                }
                if (this.activeChapter && kart.isPlayer && Math.hypot(vx, vz) > 2.2) {
                  this.chapterCollisionCount++;
                }
                if (this.isOnlineHost) {
                  this.mp?.broadcastItemEffect({ kind: 'kart_bump', kartId: kart.id, vx, vz, dx, dz });
                }
              });
              if (this.isOnlineHost && this.mp) {
                for (let i = 0; i < this.karts.length; i++) {
                  const k = this.karts[i];
                  if (k.controlType === 'remote' && k.scaleFlatTimer > flatBefore[i] + 0.5) {
                    this.mp.broadcastItemEffect({ kind: 'hit_flat', kartId: k.id, duration: k.scaleFlatTimer, sfxId: 52701 });
                  }
                }
              }
            }
            this.hitReplay.record(this.totalElapsed, this.karts);
            if (localKart && !this.practice && !localKart.finished) this.hitReplay.recordDriving(this.totalElapsed, localKart);
            this.itemSystem?.update(fixedDt, this.totalElapsed - this.physicsAccum, this.karts, this.collision, this.graph);

            for (const trap of this.volcanoTraps) {
              if (trap.lift >= 2.6) continue;
              const kartR = 1.05;
              const ex = trap.halfX + kartR;
              const ez = trap.halfZ + kartR;
              for (const k of this.karts) {
                if (k.pos.y < trap.groundY - 1.5 || k.pos.y > trap.groundY + 4.5) continue;
                const dx = k.pos.x - trap.center.x;
                const dz = k.pos.z - trap.center.z;
                const lx = dx * trap.axisX.x + dz * trap.axisX.y;
                const lz = dx * trap.axisZ.x + dz * trap.axisZ.y;

                if (
                  authoritative &&
                  trap.lift < 1.8 &&
                  trap.prevLift >= 0.25 &&
                  Math.abs(lx) < trap.halfX + 0.45 &&
                  Math.abs(lz) < trap.halfZ + 0.45 &&
                  k.scaleFlatTimer <= 0 &&
                  k.invincibleTimer <= 0 &&
                  k.scaleBigTimer <= 0
                ) {
                  k.scaleFlatTimer = 2.2;
                  k.forwardSpeed *= 0.35;
                  if (k.isPlayer) {
                    void this.audio.playSfx(51202, 0.85);
                    this.cameraCtrl.triggerShake(0.35, 0.35);
                  }
                  if (this.isOnlineHost && this.mp && k.controlType === 'remote') {
                    this.mp.broadcastItemEffect({ kind: 'hit_flat', kartId: k.id, duration: 2.2, sfxId: 51202 });
                  }
                }

                if (k.controlType !== 'remote' && Math.abs(lx) < ex && Math.abs(lz) < ez) {
                  const penX = ex - Math.abs(lx);
                  const penZ = ez - Math.abs(lz);
                  let nx = 0;
                  let nz = 0;
                  let pen = 0;
                  if (penX < penZ) {
                    const s = lx >= 0 ? 1 : -1;
                    nx = s * trap.axisX.x;
                    nz = s * trap.axisX.y;
                    pen = penX;
                  } else {
                    const s = lz >= 0 ? 1 : -1;
                    nx = s * trap.axisZ.x;
                    nz = s * trap.axisZ.y;
                    pen = penZ;
                  }
                  k.pos.x += nx * pen;
                  k.pos.z += nz * pen;
                  const vn = k.vel.x * nx + k.vel.z * nz;
                  if (vn < 0) {
                    k.vel.x -= 1.35 * vn * nx;
                    k.vel.z -= 1.35 * vn * nz;
                    k.vel.x *= 0.72;
                    k.vel.z *= 0.72;
                    const speedProj = k.vel.x * Math.sin(k.yaw) + k.vel.z * Math.cos(k.yaw);
                    k.forwardSpeed = Math.max(0, Math.min(k.forwardSpeed, speedProj));
                    if (
                      trap.lift < 0.9 &&
                      vn < -12 &&
                      k.invincibleTimer <= 0 &&
                      k.scaleBigTimer <= 0 &&
                      k.scaleFlatTimer <= 0 &&
                      k.spinoutTimer <= 0
                    ) {
                      k.spinoutTimer = 0.75;
                      k.forwardSpeed = -Math.min(9, Math.abs(k.forwardSpeed) * 0.35);
                      this.vfx?.spawnStunSparks(k.pos);
                      if (k.isPlayer) {
                        void this.audio.playSfx(51202, 0.72);
                        this.cameraCtrl.triggerShake(0.28, 0.25);
                      }
                    }
                  }
                }
              }
            }

            const stunNpcs = this.activeTrack?.meta.stunNpcs;
            if (authoritative && stunNpcs && stunNpcs.length > 0) {
              for (const k of this.karts) {
                if (
                  k.finished ||
                  k.invincibleTimer > 0 ||
                  k.scaleBigTimer > 0 ||
                  k.autopilotTimer > 0 ||
                  k.respawnBlinkTimer > 0
                ) {
                  continue;
                }
                for (let idx = 0; idx < stunNpcs.length; idx++) {
                  const npc = stunNpcs[idx];
                  const spec = this.trackActors?.getNpcHitSpec(idx);
                  if (spec ? !spec.active : npc.kind !== 'barrier') continue;
                  if (spec?.tentaclePoints) {
                    if (!tentacleHitsKart(spec.tentaclePoints, k.pos, spec.hitRadius)) continue;
                  } else {
                    const dx = k.pos.x - npc.pos[0];
                    const dz = k.pos.z - npc.pos[2];
                    const hr = spec ? spec.hitRadius : npc.radius + 0.85;
                    const hh = spec ? spec.hitHeight : npc.height + 1.1;
                    const distanceSq = dx * dx + dz * dz;
                    if (distanceSq > hr * hr) continue;
                    if (spec?.forwardX !== undefined && spec.forwardZ !== undefined &&
                      dx * spec.forwardX + dz * spec.forwardZ < Math.sqrt(distanceSq) * 0.28) continue;
                    if (k.pos.y < npc.pos[1] - 2.2 || k.pos.y > npc.pos[1] + hh) continue;
                  }
                  const ckey = (k.id << 10) | idx;
                  if (this.totalElapsed < (this.npcStunCooldowns.get(ckey) ?? 0)) continue;
                  this.npcStunCooldowns.set(ckey, this.totalElapsed + 2.4);
                  this.trackActors?.notifyHit(idx);
                  const stunSec = spec ? spec.stunSec : (npc.kind === 'dog' ? 1.05 : 0.85);
                  const sfxId = spec ? spec.sfxId : (npc.kind === 'cow' ? 20202 : 51002);
                  const style = npc.kind === 'robot' || npc.kind === 'ghost' ? 'electric' : 'banana';
                  this.applyTrackStun(k, stunSec, sfxId, style);
                }
              }
            }
          }

          // Compute live standings
          if (this.sortedKarts.length !== this.karts.length) {
            this.sortedKarts = [...this.karts];
          } else {
            for (let i = 0; i < this.karts.length; i++) this.sortedKarts[i] = this.karts[i];
          }
          const sorted = this.sortedKarts.sort((a, b) => {
            if (a.finished && b.finished) return a.finishTime - b.finishTime;
            if (a.finished) return -1;
            if (b.finished) return 1;
            return b.totalProgress - a.totalProgress;
          });
          for (let idx = 0; idx < sorted.length; idx++) {
            sorted[idx].rank = idx + 1;
          }

          // Announce lead changes in online races
          if (this.isOnlineHost && this.mp && this.raceElapsed > 3 && sorted.length > 1) {
            const leader = sorted[0];
            if (this.prevLeaderId >= 0 && leader.id !== this.prevLeaderId && this.battleFeedCooldown <= 0) {
              this.battleFeedCooldown = 2.0;
              this.mp.broadcastBattleFeed(`🏁 ${leader.nickname} 超车抢占第一！`, 'overtake');
            }
            this.prevLeaderId = leader.id;
          }

          if (authoritative) {
            if (!this.isFinished) {
              const firstFin = sorted.find((k) => k.finished);
              const allFinished = sorted.length > 0 && sorted.every((k) => k.finished);
              if (allFinished) {
                if (firstFin && this.finishCountdown < 0) {
                  this.firstFinisherName = firstFin.nickname;
                  void this.audio.playSfx(60007, 0.85);
                }
                this.finishCountdown = 0;
              } else if (firstFin && this.finishCountdown < 0) {
                this.finishCountdown = 15.0;
                this.firstFinisherName = firstFin.nickname;
                this.lastFinishWarnSec = 16;
                void this.audio.playSfx(60007, 0.85);
              } else if (this.finishCountdown >= 0) {
                this.finishCountdown = Math.max(0, this.finishCountdown - fixedDt);
                const secCeil = Math.ceil(this.finishCountdown);
                if (secCeil >= 1 && secCeil <= 5 && secCeil < this.lastFinishWarnSec) {
                  this.lastFinishWarnSec = secCeil;
                  void this.audio.playSfx(60005, 0.78);
                }
              }

              if (this.activeChapter && localKart && localKart.rank === 1 && !localKart.finished && canMove) {
                this.chapterLeadSec += fixedDt;
              }
              const chapterTimedOut =
                this.activeChapter &&
                this.activeChapter.timeLimitSec > 0 &&
                this.raceElapsed >= this.activeChapter.timeLimitSec;
              if (this.finishCountdown === 0 || (chapterTimedOut && !localKart?.finished)) {
                this.finishRace(sorted);
              } else if (this.isOnlineHost && this.mp) {
                let changed = false;
                for (const k of sorted) {
                  if (k.finished && !this.announcedFinishedKarts.has(k.id)) {
                    this.announcedFinishedKarts.add(k.id);
                    changed = true;
                  }
                }
                if (changed) {
                  this.mp.broadcastRaceResults(this.buildResultsList(sorted), false);
                }
              }
            }
          } else if (this.isOnline && this.mp && localKart && localKart.finished && !this.localFinishNotified) {
            this.localFinishNotified = true;
            void this.audio.playSfx(60007, 0.9);
            this.audio.playVoice(localKart.character.id, localKart.rank <= 3 ? 'success' : 'fail', localKart.character.voices);
            const finalLap = (localKart.finishTime > 0 ? localKart.finishTime : this.raceElapsed) - this.lapStartSec;
            if (finalLap > 1) {
              this.bestLocalLapSec = this.bestLocalLapSec === null ? finalLap : Math.min(this.bestLocalLapSec, finalLap);
            }
            this.vfx?.spawnFinishConfetti(localKart.pos);
            this.mp.sendGuestKartState(localKart.toNetState(), true);
          }
        }

        // Compact 20 Hz Network State Sync
        if (this.isOnline && this.mp && this.mp.shouldSendState()) {
          if (this.isOnlineHost) {
            const compactKarts: NetCompactKartTuple[] = this.karts.map((k) => k.toCompactNetTuple());
            this.mp.broadcastWorldSnapshot(
              this.raceElapsed,
              this.volcanoClock,
              [],
              this.itemSystem?.getNetSnapshot() ?? { inactiveBoxIndices: [], hazards: [], projectiles: [] },
              this.finishCountdown,
              this.firstFinisherName,
              false,
              compactKarts,
            );
          } else if (localKart && !this.pendingRejoinSnapshot) {
            this.mp.sendGuestKartState(localKart.toNetState(), false, localKart.toCompactNetTuple());
          }
        }

        const alpha = canMove ? Math.min(1, this.physicsAccum / fixedDt) : 1;
        for (const k of this.karts) {
          const skipDriver = k === prevFirstPersonKart;
          const throttleDriver = !k.isPlayer && k.renderPos.distanceToSquared(this.camera.position) > 55 * 55;
          k.syncVisual(rawDt, alpha, skipDriver, throttleDriver);
          if (!canMove || this.isPaused) continue;
          this.drivingFeedback.sample(k, this.totalElapsed, effect => {
            this.vfx?.emitDrivingFeedback(k, effect);
            if (k === localKart) void this.audio.playSfx(`kart-${effect}`, effect === 'land' || effect === 'brake' ? .50 : .70);
          }, effect => {
            if (k === localKart) {
              const id = effect === 'missile' && this.audio.settings.audioStyle === 'original'
                ? 52102
                : `item-${effect}-end`;
              void this.audio.playSfx(id, effect === 'missile' ? 0.72 : 0.54);
            }
          });
        }
        const tireContacts = localKart ? this.trackSurfaceAudio?.sampleContacts(localKart, this.collision, performance.now()) ?? [] : [];
        const primaryTire = tireContacts.reduce<(typeof tireContacts)[number] | undefined>(
          (best, hit) => !best || hit.weight > best.weight ? hit : best, undefined);
        this.vfx?.update(this.karts, rawDt, this.totalElapsed, this.camera, this.currentTrackInfo?.id,
          primaryTire && localKart ? { kart: localKart, material: primaryTire.material } : undefined);
        this.coldFountains?.update(this.totalElapsed, this.camera.position, this.qualityLevel === 'low');
        const weatherKart = this.getCameraTargetKart();
        if (weatherKart) this.raceWeather?.update(weatherKart.renderPos, this.volcanoClock);
        if (canMove && this.raceMode === 'timing') {
          this.ghostSystem?.updatePlayback(this.raceElapsed, rawDt);
        }

        // Local hero audio/voice/haptics/lap/power-BGM transitions
        if (localKart && !this.isSpectating) {
          // Power BGM transition (Lucky Star / Big Mushroom)
          const desiredPower: 52001 | 52702 | null =
            localKart.invincibleTimer > localKart.autopilotTimer ? 52001 : localKart.scaleBigTimer > 0 ? 52702 : null;
          if (desiredPower !== this.activePowerBgm) {
            this.activePowerBgm = desiredPower;
            this.audio.setPowerBGM(desiredPower);
          }

          if (this.rankChimeCooldown > 0) this.rankChimeCooldown = Math.max(0, this.rankChimeCooldown - rawDt);

          // Lap transition & 1.12x Final Lap Tempo (local hero ONLY!)
          if (localKart.lap > this.prevHeroLap) {
            const lapDur = this.raceElapsed - this.lapStartSec;
            if (lapDur > 1) {
              this.bestLocalLapSec = this.bestLocalLapSec === null ? lapDur : Math.min(this.bestLocalLapSec, lapDur);
            }
            this.lapStartSec = this.raceElapsed;
            this.prevHeroLap = localKart.lap;
            if (localKart.lap >= this.raceTotalLaps) {
              this.audio.setBgmPlaybackRate(1.12);
              void this.audio.playSfx('race-final', 0.9);
              this.onBanner?.('最后一圈 FINAL LAP!', 'final');
            } else {
              void this.audio.playSfx(this.audio.settings.audioStyle === 'original' ? 60006 : 'race-lap', 0.76);
              this.onBanner?.(`第 ${localKart.lap} 圈`, 'lap');
            }
          }

          // Bright rank-up chime + overtake happy voice (avoid sub-300 Hz rank drops mid-race)
          if (this.raceElapsed > 1.5 && this.prevHeroRank > 0 && localKart.rank < this.prevHeroRank && !localKart.finished) {
            if (this.rankChimeCooldown <= 0) {
              this.rankChimeCooldown = 1.25;
              const rankSfx = localKart.rank === 1 ? 60006 : localKart.rank <= 3 ? 60008 : 60010;
              void this.audio.playSfx(rankSfx, 0.56);
            }
            this.audio.playVoice(localKart.character.id, 'happy', localKart.character.voices);
            if (!this.isOnline && this.battleFeedCooldown <= 0) {
              this.battleFeedCooldown = 2.2;
              this.onLocalBattleFeed?.(`🚀 你超越到了第 ${localKart.rank} 名！`, 'overtake');
            }
          }
          this.prevHeroRank = localKart.rank;

          // Original 52402 ink/leaf clear wipe, 51003 spinout squeal, 52703 big end, 51702 shrink end
          if ((this.prevHeroInkedTimer > 1.2 && localKart.inkedTimer <= 1.2) ||
              (this.prevHeroInkedTimer > 0 && this.prevHeroInkedTimer <= 1.2 && localKart.inkedTimer <= 0)) {
            void this.audio.playSfx(52402, 0.78);
          }
          this.prevHeroInkedTimer = localKart.inkedTimer;

          const isSpinoutNow = localKart.spinoutTimer > 0;
          if (isSpinoutNow && !this.prevHeroSpinout) {
            void this.audio.playSfx(51003, 0.58);
          }
          this.prevHeroSpinout = isSpinoutNow;

          const isBigNow = localKart.scaleBigTimer > 0;
          if (!isBigNow && this.prevHeroBig) {
            void this.audio.playSfx(52703, 0.68);
          }
          this.prevHeroBig = isBigNow;

          const isSmallNow = localKart.scaleSmallTimer > 0;
          if (!isSmallNow && this.prevHeroSmall) {
            void this.audio.playSfx(51702, 0.65);
          }
          this.prevHeroSmall = isSmallNow;

          // Hit scream + haptics + heavy impact shake
          const isStunned = localKart.spinoutTimer > 0 || localKart.launchTimer > 0 || localKart.scaleFlatTimer > 0;
          if (isStunned && !this.prevHeroStunned) {
            this.audio.playVoice(localKart.character.id, 'scream', localKart.character.voices);
            Haptics.hit();
          }
          this.prevHeroStunned = isStunned;

          const speedDrop = this.prevHeroSpeed - localKart.forwardSpeed;
          if (canMove && speedDrop > 15 && localKart.respawnBlinkTimer <= 0) {
            this.cameraCtrl.triggerShake(0.32, 0.32);
            Haptics.hit();
          }
          this.prevHeroSpeed = localKart.forwardSpeed;

          const isBoosting = localKart.boostTimer > 0;
          if (isBoosting && !this.prevHeroBoost) {
            Haptics.boost();
          }
          this.prevHeroBoost = isBoosting;

          if (localKart.driftLevel > this.prevHeroDriftLevel && localKart.driftLevel > 0) {
            Haptics.boost();
          }
          this.prevHeroDriftLevel = localKart.driftLevel;
        }

        const viewKart = this.getCameraTargetKart();
        if (viewKart) {
          const camRight = this.tmpListenerRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();

          let drillVolume = 0;
          // Spatial SFX for opponent boost bursts
          for (const k of this.karts) {
            if (canMove && !this.isPaused && !this.isFinished && !viewKart.finished && !k.finished && k.autopilotTimer > 0) {
              const volume = k === viewKart ? 1 : 0.45 * Math.max(0, 1 - k.pos.distanceTo(viewKart.pos) / 55) ** 2;
              drillVolume = Math.max(drillVolume, volume);
            }
            const boosting = k.boostTimer > 0;
            const prevB = this.prevKartBoosts.get(k.id) ?? false;
            if (boosting && !prevB && k.id !== viewKart.id && canMove) {
              void this.audio.playSpatialSfx(40002, k.pos, viewKart.pos, camRight, 0.65, 55);
            }
            this.prevKartBoosts.set(k.id, boosting);
          }

          const sliding = canMove && !this.isPaused && !this.isFinished && !this.isSpectating &&
            !viewKart.finished && viewKart.drifting && viewKart.grounded;
          this.audio.setDriftSurface(sliding && Math.abs(viewKart.forwardSpeed) > 7
            ? (viewKart.surface === 'offroad' ? 'grass' : 'road') : null, !sliding && viewKart.boostTimer > 0);
          this.audio.setDrillVolume(drillVolume);

          // Spatial SFX for nearby shell flyby warning
          const shellWarn = this.itemSystem?.getIncomingShellWarning(viewKart.id, viewKart.pos) ?? null;
          if (shellWarn && shellWarn.distance < 22) {
            const lastFlyby = this.shellFlybyCooldowns.get(viewKart.id) ?? 0;
            if (this.totalElapsed - lastFlyby > 1.35) {
              this.shellFlybyCooldowns.set(viewKart.id, this.totalElapsed);
              void this.audio.playSfx('item-warning', 0.62, shellWarn.kind === 'blue' ? 0.83 : 1.05);
            }
          }

          const lookBack = !this.isSpectating && (this.keys.has(this.keyBindings.lookBack) || this.touchInput.lookBack);
          const intro = this.raceIntro;
          const cinematic = this.canSkipIntro && !!intro && intro.apply(this.camera, viewKart,
            this.getIntroElapsed(), this.isMirroredTrack);
          if (!cinematic) {
            const firstPerson = this.cameraCtrl.updateRace(
              viewKart,
              this.camera,
              rawDt,
              canMove && lookBack,
              this.isFinished || viewKart.finished,
              this.totalElapsed,
              this.collision,
            );
            if (firstPerson) firstPersonKart = viewKart;
          }
          prevFirstPersonKart = firstPersonKart;

          if (!this.isSpectating && !viewKart.finished) {
            const speedRatio = Math.abs(viewKart.forwardSpeed) / Math.max(1, viewKart.car.stats.maxSpeed);
            this.audio.updateEngine(speedRatio, viewKart.boostTimer > 0, this.isPaused);
          } else {
            this.audio.updateEngine(0, false, true);
          }

          const speedKmh = Math.round(Math.abs(viewKart.forwardSpeed) * 4.2);
          const minimapRacers = this.minimapRacers;
          const karts = this.karts;
          const graph = this.graph!;
          const hasElev = graph.hasElevation;
          for (let i = 0; i < karts.length; i++) {
            const k = karts[i];
            const edgeIndex = hasElev && k.controlType === 'remote'
              ? graph.projectPosition(k.renderPos.x, k.renderPos.z, k.renderPos.y).edgeIndex
              : k.currentEdge;
            let entry = minimapRacers[i];
            if (!entry) {
              entry = {
                id: k.id,
                charId: k.character.id,
                isHero: k.id === viewKart.id,
                x: k.renderPos.x,
                z: k.renderPos.z,
                yaw: k.renderYaw,
                edgeIndex,
              };
              minimapRacers.push(entry);
            } else {
              entry.id = k.id;
              entry.charId = k.character.id;
              entry.isHero = k.id === viewKart.id;
              entry.x = k.renderPos.x;
              entry.z = k.renderPos.z;
              entry.yaw = k.renderYaw;
              entry.edgeIndex = edgeIndex;
            }
          }
          minimapRacers.length = karts.length;
          if (this.itemSystem) {
            this.itemSystem.fillActiveItemBoxPositions(this.minimapBoxes);
            this.itemSystem.fillActiveBlueShellPositions(this.minimapShells);
          } else {
            this.minimapBoxes.length = 0;
            this.minimapShells.length = 0;
          }
          const minimapUpdate = this.minimapUpdate;

          let turnHint: ReturnType<RaceGraph['getUpcomingTurnHint']> = null;
          if (this.turnHintEnabled && !this.isSpectating && canMove) {
            const hintKey = `${viewKart.currentEdge}:${Math.floor(viewKart.pos.x / 3)}:${Math.floor(viewKart.pos.z / 3)}`;
            if (hintKey !== this.turnHintCacheKey) {
              this.turnHintCacheKey = hintKey;
              this.turnHintCacheValue = this.graph.getUpcomingTurnHint(viewKart.currentEdge, viewKart.pos.x, viewKart.pos.z);
            }
            turnHint = this.turnHintCacheValue;
          } else if (this.turnHintCacheKey) {
            this.turnHintCacheKey = '';
            this.turnHintCacheValue = null;
          }
          this.landingGuide ??= new LandingGuide(this.scene, this.activeTrack.meta, this.graph, this.collision);
          const landingCue = this.landingGuide.update(viewKart,
            this.turnHintEnabled && !this.isSpectating && !this.isPaused && !this.isFinished && canMove, this.totalElapsed);
          let trainingCue: string | undefined;
          if (this.practice && canMove && this.activeTrack.meta.id === 'novice') {
            const progress = Math.max(0, viewKart.totalProgress % this.graph.lapLength) / this.graph.lapLength;
            trainingCue = NOVICE_TRAINING_CUES[Math.floor(progress * NOVICE_TRAINING_CUES.length)];
          }

          const sector = this.raceTelemetry.lastSector;
          const ghostTime = sector && !this.isOnline && this.raceElapsed - sector.elapsed <= 5
            ? this.getGhostSectorTime(sector.index) : undefined;
          try {
            this.onHudUpdate?.({
              ghostSector: sector && ghostTime !== undefined ? { index: sector.index, delta: sector.elapsed - ghostTime } : undefined,
              practice: this.practice ? {
                angle: viewKart.driftAngleDeg,
                boosts: viewKart.driftBoostCount,
                distance: viewKart.driftExitDistance,
                combo: this.practiceCombo,
                score: this.practiceScore,
                hits: this.practiceHits,
                blocks: this.bananaBlockCount,
              } : undefined,
              aiDebug: this.getAiDebug(viewKart),
              rank: viewKart.rank,
              totalRacers: this.karts.length,
              lap: Math.min(viewKart.lap, this.raceTotalLaps),
              totalLaps: this.raceTotalLaps,
              timeSec: this.raceElapsed,
              speedKmh,
              driftLevel: viewKart.driftLevel,
              driftCharge: viewKart.driftCharge,
              driftFirstThreshold: Math.min(1, viewKart.car.stats.shiftBoostSmallTime / Math.max(0.01, viewKart.car.stats.shiftBoostBigTime)),
              heldProp: this.isSpectating ? 'NONE' : viewKart.heldProp,
              displayProp: this.isSpectating
                ? 'NONE'
                : viewKart.rouletteTimer > 0
                  ? viewKart.rouletteDisplayProp
                  : viewKart.heldProp,
              heldCount: this.isSpectating ? 0 : viewKart.heldCount,
              isRoulette: !this.isSpectating && viewKart.rouletteTimer > 0,
              wrongWay: !this.isSpectating && !viewKart.finished && viewKart.wrongWay,
              inked: !this.isSpectating && viewKart.inkedTimer > 0,
              thunderTime: this.isSpectating ? 0 : viewKart.thunderCloudTimer,
              countdownPhase: this.waitingForRaceGo ? -1 : this.syncedCountdownPhase,
              isIntro: isIntroActive,
              minimapUpdate,
              isOnline: this.isOnline,
              netPingMs: this.isOnline && this.mp ? (this.isOnlineHost ? 0 : this.mp.localPingMs) : null,
              isSpectating: this.isSpectating,
              spectateName: this.isSpectating ? viewKart.nickname : undefined,
              spectateRank: this.isSpectating ? viewKart.rank : undefined,
              spectateSpeedKmh: this.isSpectating ? speedKmh : undefined,
              spectateIndex: this.isSpectating ? this.spectateIndex : undefined,
              finishCountdownSec: !this.isFinished && this.finishCountdown >= 0 ? this.finishCountdown : -1,
              firstFinisherName: this.firstFinisherName,
              localFinishedWaiting: !!(localKart && localKart.finished && !this.isFinished),
              buffBar: this.isSpectating ? null : this.computeBuffBar(viewKart),
              turnHint,
              rearStartAssist: !this.isSpectating && !this.isFinished && viewKart.hasRearGridAssist(),
              landingCue,
              trainingCue,
              shellWarning: !this.isSpectating && canMove ? shellWarn : null,
              gapBar: this.karts.length > 1 ? this.computeGapBar(viewKart) : null,
              speedLinesActive:
                canMove &&
                (viewKart.boostTimer > 0 ||
                  viewKart.slipstreamActive ||
                  viewKart.autopilotTimer > 0 ||
                  viewKart.invincibleTimer > 0),
              slipstreamActive: canMove && viewKart.slipstreamActive,
              chapterObjective: this.activeChapter && !this.isSpectating && localKart ? this.computeChapterObjective(localKart) : null,
              fps: this.currentFps,
              nameplates: this.computeNameplates(localKart),
            });
          } catch (err) {
            console.error('HUD update error', err);
          }
        }
      }

      const cockpit = firstPersonKart && this.karts.includes(firstPersonKart) ? firstPersonKart.visual : undefined;
      const kartWasVisible = cockpit?.root.visible;
      const driverWasVisible = cockpit?.driverGroup.visible;
      if (cockpit) {
        cockpit.root.visible = true;
        cockpit.driverGroup.visible = false;
      }
      try {
        const observer = this.getCameraTargetKart();
        const cinematic = this.canSkipIntro;
        const nextFocus = cinematic && observer && this.raceIntro ? this.raceIntro.upcomingShadowFocus(
          this.getIntroElapsed(), observer.renderPos) : undefined;
        this.ultraRenderer.render(this.camera, this.karts, observer, this.collision, this.graph, cinematic, nextFocus);
        this.consecutiveRenderErrors = 0;
      } catch (err) {
        this.consecutiveRenderErrors++;
        console.error('Render loop error', err);
        if (this.consecutiveRenderErrors >= 3) {
          this.ultraRenderer.detach();
          this.consecutiveRenderErrors = 0;
          try {
            this.renderer.render(this.scene, this.camera);
          } catch {
            // Keep animation loop alive until GPU state recovers
          }
        }
      } finally {
        if (cockpit) {
          cockpit.root.visible = kartWasVisible ?? true;
          cockpit.driverGroup.visible = driverWasVisible ?? true;
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private buildResultsList(sorted: KartEntity[]): RacerResult[] {
    const lapLen = this.graph?.lapLength || 500;
    const totalLaps = this.raceTotalLaps || this.activeTrack?.meta.laps || 3;
    const targetDist = lapLen * totalLaps;

    return sorted.map((k, idx) => {
      let t = k.finishTime;
      if (!k.finished) {
        const rem = Math.max(5, targetDist - k.totalProgress);
        t = this.raceElapsed + rem / Math.max(15, k.car.stats.maxSpeed * 0.85) + idx * 0.35;
      }
      return {
        id: k.id,
        name: k.nickname,
        charKey: k.character.key,
        carName: k.car.name,
        color: k.character.color,
        isPlayer: k.isPlayer,
        isAi: k.controlType === 'ai',
        rank: idx + 1,
        finishTime: t,
        finished: k.finished,
      };
    });
  }

  private finishRace(sorted: KartEntity[]): void {
    if (this.practice) return;
    this.isFinished = true;
    this.audio.stopCountdownCue();
    this.audio.stopEngine();
    this.audio.setPowerBGM(null);
    const player = this.getLocalKart() ?? this.karts[0];
    if (player) {
      if (player.finished) {
        const finalLap = (player.finishTime > 0 ? player.finishTime : this.raceElapsed) - this.lapStartSec;
        if (finalLap > 1) {
          this.bestLocalLapSec = this.bestLocalLapSec === null ? finalLap : Math.min(this.bestLocalLapSec, finalLap);
        }
      }
      if (this.raceMode === 'timing' && player.finished) {
        this.lastSavedNewRecord = !!this.ghostSystem?.finishRecording(player.finishTime, player, this.raceTelemetry.sectorCheckpoints);
      }
      this.vfx?.spawnFinishConfetti(player.pos);
      if (player.rank <= 3) {
        void this.audio.playSfx(60014, 0.9);
        if (this.lastSavedNewRecord || player.rank === 1) {
          window.setTimeout(() => {
            if (this.isFinished) void this.audio.playSfx(60017, 0.78);
          }, 420);
        }
        this.audio.playVoice(player.character.id, 'success', player.character.voices);
      } else {
        void this.audio.playSfx(60015, 0.85);
        void this.audio.playSfx(60016, 0.68);
        this.audio.playVoice(player.character.id, 'fail', player.character.voices);
      }
    }

    const results = this.buildResultsList(sorted);
    if (this.activeChapter && player) {
      const chapRes = this.evaluateChapterCompletion(this.activeChapter, player);
      this.onChapterFinish?.(chapRes);
    }
    if (this.isOnlineHost && this.mp) {
      for (const k of sorted) {
        if (k.finished) this.announcedFinishedKarts.add(k.id);
      }
      this.mp.broadcastRaceResults(results, true);
    } else if (this.isOnline && this.mp && player && player.controlType === 'local') {
      this.mp.sendGuestKartState(player.toNetState(), true, player.toCompactNetTuple());
    }
    this.onRaceFinish?.(results);
  }

  public finishFromRemote(results: RacerResult[]): void {
    if (this.isFinished) return;
    this.isFinished = true;
    this.audio.stopCountdownCue();
    this.audio.stopEngine();
    this.audio.setPowerBGM(null);
    const localKart = this.getLocalKart();
    if (localKart) {
      this.vfx?.spawnFinishConfetti(localKart.pos);
    }
    const myRes = localKart ? results.find((r) => r.id === localKart.id) : results[0];
    if (myRes && myRes.rank <= 3) {
      void this.audio.playSfx(60014, 0.9);
      if (myRes.rank === 1) {
        window.setTimeout(() => {
          if (this.isFinished) void this.audio.playSfx(60017, 0.78);
        }, 420);
      }
      if (localKart) this.audio.playVoice(localKart.character.id, 'success', localKart.character.voices);
    } else {
      void this.audio.playSfx(60015, 0.85);
      void this.audio.playSfx(60016, 0.68);
      if (localKart) this.audio.playVoice(localKart.character.id, 'fail', localKart.character.voices);
    }
  }

  private computeVolcanoTrapLift(clock: number, phase: number): number {
    const cycle = 4.0;
    const u = ((clock + phase) % cycle) / cycle;
    if (u < 0.46) {
      let lift = 7.5 + Math.sin(u * 16) * 0.12;
      if (u >= 0.38) lift += Math.sin(clock * 42 + phase) * 0.24;
      return lift;
    }
    if (u < 0.56) {
      const p = (u - 0.46) / 0.10;
      return 7.5 * (1 - p * p * p);
    }
    if (u < 0.78) return 0;
    return 7.5 * ((u - 0.78) / 0.22);
  }

  private getIntroElapsed(): number {
    if (!this.raceIntro) return 0;
    return this.isOnline
      ? ONLINE_INTRO_SECONDS - (this.countdownTimer - ONLINE_COUNTDOWN_SECONDS - 0.35)
      : this.raceIntro.seconds - this.introTimer;
  }

  public get canSkipIntro(): boolean {
    if (!this.isRacing || this.introSkipped || !this.raceIntro) return false;
    if (!this.isOnline) return this.introTimer > 0;
    const introRemaining = this.countdownTimer - ONLINE_COUNTDOWN_SECONDS - 0.35;
    const elapsed = ONLINE_INTRO_SECONDS - introRemaining;
    return !this.waitingForRaceGo && introRemaining > 0 && elapsed >= 0 && elapsed < this.raceIntro.seconds;
  }

  public skipIntro(): void {
    if (!this.canSkipIntro) return;
    this.introSkipped = true;
    if (this.isOnline) return;
    this.introTimer = 0;
  }

  public resize(): void {
    this.handleResize();
  }

  private frameShowcaseCamera(): void {
    this.camera.fov = this.showcaseWorldMode ? 44 : 46;
    const halfHeightAtUnit = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    if (!this.showcaseWorldMode) {
      this.camera.clearViewOffset();
      const aimY = this.showcaseFitHeight * 0.22;
      const horizontalFit = this.showcaseFitRadius * 0.84 / (halfHeightAtUnit * this.camera.aspect);
      const verticalFit = this.showcaseFitHeight * 0.73 / halfHeightAtUnit;
      const distance = Math.max(3.65, horizontalFit, verticalFit) + this.showcaseFitRadius * 0.18;
      this.camera.position.set(0.9, aimY + distance * 0.32, distance);
      this.camera.lookAt(0, aimY, 0);
      return;
    }

    if (!this.showcaseFullScreen) {
      this.camera.clearViewOffset();
      const aimY = this.showcaseFitHeight * 0.34;
      const aspect = Math.max(0.4, this.camera.aspect);
      const horizontalFit = (this.showcaseFitRadius * 0.88) / (halfHeightAtUnit * aspect);
      const verticalFit = (this.showcaseFitHeight * 0.85) / halfHeightAtUnit;
      const desiredDistance = Math.max(3.8, horizontalFit, verticalFit) + this.showcaseFitRadius * 0.14;
      const distance = Math.min(desiredDistance, this.showcaseMaxCameraDistance);
      this.tmpShowcaseCamLocal.set(0.45, aimY + distance * 0.25, distance);
      this.tmpShowcaseLookLocal.set(0, aimY, 0);
      this.showcaseStageRoot.updateMatrixWorld(true);
      this.tmpShowcaseCamWorld.copy(this.tmpShowcaseCamLocal);
      this.tmpShowcaseLookWorld.copy(this.tmpShowcaseLookLocal);
      this.showcaseStageRoot.localToWorld(this.tmpShowcaseCamWorld);
      this.showcaseStageRoot.localToWorld(this.tmpShowcaseLookWorld);
      this.camera.position.copy(this.tmpShowcaseCamWorld);
      this.camera.lookAt(this.tmpShowcaseLookWorld);
      return;
    }

    const fullW = window.innerWidth || 1;
    const fullH = window.innerHeight || 1;
    const aspect = fullW / fullH;
    this.camera.aspect = aspect;

    const rect = this.showcaseViewport?.getBoundingClientRect();
    let wFrac = 0.5;
    let hFrac = 0.6;
    if (rect && rect.width >= 1 && rect.height >= 1) {
      const targetCx = rect.left + rect.width * 0.5;
      const targetCy = rect.top + rect.height * 0.5;
      const shiftX = fullW * 0.5 - targetCx;
      const shiftY = fullH * 0.5 - targetCy;
      this.camera.setViewOffset(fullW, fullH, shiftX, shiftY, fullW, fullH);
      wFrac = Math.max(0.28, Math.min(1, rect.width / fullW));
      hFrac = Math.max(0.24, Math.min(1, rect.height / fullH));
    } else {
      this.camera.clearViewOffset();
    }

    const aimY = this.showcaseFitHeight * 0.36;
    const horizontalFit = (this.showcaseFitRadius * 0.72) / (halfHeightAtUnit * aspect * wFrac);
    const verticalFit = (this.showcaseFitHeight * 0.85) / (halfHeightAtUnit * hFrac);
    const desiredDistance = Math.max(4.1, horizontalFit, verticalFit) + this.showcaseFitRadius * 0.12;
    const distance = Math.min(desiredDistance, this.showcaseMaxCameraDistance);

    this.tmpShowcaseCamLocal.set(0.45, aimY + distance * 0.25, distance);
    this.tmpShowcaseLookLocal.set(0, aimY, 0);
    this.showcaseStageRoot.updateMatrixWorld(true);
    this.tmpShowcaseCamWorld.copy(this.tmpShowcaseCamLocal);
    this.tmpShowcaseLookWorld.copy(this.tmpShowcaseLookLocal);
    this.showcaseStageRoot.localToWorld(this.tmpShowcaseCamWorld);
    this.showcaseStageRoot.localToWorld(this.tmpShowcaseLookWorld);
    this.camera.position.copy(this.tmpShowcaseCamWorld);
    this.camera.lookAt(this.tmpShowcaseLookWorld);
  }

  private handleResize = () => {
    const useBox = Boolean(this.showcaseViewport && !this.showcaseFullScreen);
    const w = useBox ? (this.showcaseViewport?.clientWidth || window.innerWidth) : window.innerWidth;
    const h = useBox ? (this.showcaseViewport?.clientHeight || window.innerHeight) : window.innerHeight;
    this.camera.aspect = w / h;
    if (this.isShowcase) {
      this.frameShowcaseCamera();
    } else if (!this.podium) {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.ultraRenderer.resize(w, h);
    this.raceWeather?.resize(h);
    this.courseHazards?.resize(h);
  };

  private handleCanvasPointerDown = (e: PointerEvent) => {
    if (this.isShowcase) {
      if (!e.isPrimary || e.button !== 0) return;
      this.showcaseDragging = true;
      this.showcaseDragX = e.clientX;
      this.showcaseAutoResumeMs = Infinity;
      return;
    }
    if (this.canSkipIntro) this.skipIntro();
  };

  private handleCanvasPointerMove = (e: PointerEvent) => {
    if (!this.isShowcase || !this.showcaseDragging || !e.isPrimary) return;
    const dx = e.clientX - this.showcaseDragX;
    this.showcaseDragX = e.clientX;
    this.showcaseAngle += dx * 0.012;
  };

  private handleCanvasPointerUp = () => {
    if (!this.showcaseDragging) return;
    this.showcaseDragging = false;
    this.showcaseAutoResumeMs = performance.now() + 1500;
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
    if (this.canSkipIntro && (e.code === 'Space' || e.code === 'Enter')) {
      this.skipIntro();
      return;
    }
    this.keys.add(e.code);
    if (this.isSpectating && this.isRacing && !this.isPaused) {
      if (e.code === this.keyBindings.left || e.code === 'ArrowLeft') {
        this.cycleSpectateTarget(-1);
      } else if (e.code === this.keyBindings.right || e.code === 'ArrowRight') {
        this.cycleSpectateTarget(1);
      }
      return;
    }
    if (e.code === this.keyBindings.reset) {
      this.respawnPlayer();
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private handleWindowBlur = () => {
    this.keys.clear();
    this.showcaseDragging = false;
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.audio.stopCountdownCue();
    this.audio.stopEngine();
  };

  private handleContextRestored = () => {
    this.contextLost = false;
    this.consecutiveRenderErrors = 0;
    this.handleResize();
    this.ultraRenderer.resetAfterContextRestore(
      this.activeTrack ?? this.showcaseTrack,
      this.qualityLevel === 'ultra',
      this.ultraOptions,
      this.isShowcase && this.showcaseWorldMode,
    );
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.showcaseResizeObserver?.disconnect();
    this.showcaseContactShadow?.geometry.dispose();
    this.showcaseContactShadow?.material.dispose();
    this.showcaseContactShadow?.map.dispose();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    window.removeEventListener('pointermove', this.handleCanvasPointerMove);
    window.removeEventListener('pointerup', this.handleCanvasPointerUp);
    window.removeEventListener('pointercancel', this.handleCanvasPointerUp);
    this.wakeLock.dispose();
    this.tiltCtrl.dispose();
    this.cancelShowcasePreload();
    this.prefetchedShowcase = null;
    this.cleanupRace();
    this.hideShowcase();
    this.ultraRenderer.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
