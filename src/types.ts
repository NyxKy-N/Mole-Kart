import type * as THREE from 'three';

export type PropType =
  | 'NONE'
  | 'MISSILE'
  | 'BANANA'
  | 'BANANA_THREE'
  | 'TORTOISE_RED'
  | 'TORTOISE_RED_THREE'
  | 'TORTOISE_GREEN'
  | 'TORTOISE_GREEN_THREE'
  | 'MUSHROOM_ONE'
  | 'MUSHROOM_TWO'
  | 'MUSHROOM_THREE'
  | 'MUSHROOM_GOLDERN'
  | 'LUCKY_STAR'
  | 'TORTOISE_BLUE'
  | 'BOMB'
  | 'LIGHTNING'
  | 'CHEAT_BOX'
  | 'CUTTLE_FISH'
  | 'MUSHROOM_BIG'
  | 'QUAKE'
  | 'THUNDER_CLOUD';

export const PROP_LABELS: Record<PropType, string> = {
  NONE: '',
  MISSILE: '超级导弹',
  BANANA: '香蕉皮',
  BANANA_THREE: '三连香蕉皮',
  TORTOISE_RED: '追踪红萝卜',
  TORTOISE_RED_THREE: '三连追踪萝卜',
  TORTOISE_GREEN: '弹射刺球',
  TORTOISE_GREEN_THREE: '三连刺球',
  MUSHROOM_ONE: '加速金刺',
  MUSHROOM_TWO: '双倍加速蘑菇',
  MUSHROOM_THREE: '三连加速',
  MUSHROOM_GOLDERN: '黄金拉姆币',
  LUCKY_STAR: '幸运星',
  TORTOISE_BLUE: '飞翼追击球',
  BOMB: '定时炸弹',
  LIGHTNING: '闪电风暴',
  CHEAT_BOX: '伪装道具箱',
  CUTTLE_FISH: '树叶遮挡',
  MUSHROOM_BIG: '巨大化蘑菇',
  QUAKE: '地震石怪',
  THUNDER_CLOUD: '雷电乌云',
};

export const PROP_ORDER: PropType[] = [
  'NONE',
  'MISSILE',
  'BANANA',
  'BANANA_THREE',
  'TORTOISE_RED',
  'TORTOISE_RED_THREE',
  'TORTOISE_GREEN',
  'TORTOISE_GREEN_THREE',
  'MUSHROOM_ONE',
  'MUSHROOM_TWO',
  'MUSHROOM_THREE',
  'MUSHROOM_GOLDERN',
  'LUCKY_STAR',
  'TORTOISE_BLUE',
  'BOMB',
  'LIGHTNING',
  'CHEAT_BOX',
  'CUTTLE_FISH',
  'MUSHROOM_BIG',
  'QUAKE',
  'THUNDER_CLOUD',
];

export type ControlMode = 'manual' | 'auto';
export type HandlingPreset = 'grip' | 'classic' | 'slide';
export type CameraMode = 'chase' | 'first-person';

export type QualityLevel = 'ultra' | 'high' | 'medium' | 'low';

export interface CarStats {
  desp: string;
  lowMode: string;
  mass: number;
  maxSpeed: number;
  shiftMaxSpeed: number;
  shiftMinSteer: number;
  shiftMaxSteer: number;
  shiftBoostSpeed0: number;
  shiftBoostSpeed1: number;
  shiftBoostTime0: number;
  shiftBoostTime1: number;
  shiftBoostSmallTime: number;
  shiftBoostBigTime: number;
  shiftStiffnessFactor: number;
  steering: [number, number][];
  motorForward: [number, number][];
}

export type GameEdition = 'mk1' | 'mk2';
export type TrackCategory = 'mk1' | 'mk2' | 'custom';

export function baseTrackKey(trackId: string): string {
  return trackId.replace(/^mk1_/, '');
}

export function isGlacierTrack(trackId: string): boolean {
  return /^(?:(?:mk1|apk)_)?ice$/.test(trackId);
}

export interface CarAccessoriesConfig {
  body: number;
  engine: number;
  hang: number;
  nitro: number;
  wheel: number;
}

export const DEFAULT_CAR_ACCESSORIES: CarAccessoriesConfig = {
  body: 0,
  engine: 0,
  hang: 0,
  nitro: 0,
  wheel: 0,
};

export function normalizeAccessories(raw?: Partial<CarAccessoriesConfig> | null): CarAccessoriesConfig {
  const clamp = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(3, Math.round(v))) : 0;
  return {
    body: clamp(raw?.body),
    engine: clamp(raw?.engine),
    hang: clamp(raw?.hang),
    nitro: clamp(raw?.nitro),
    wheel: clamp(raw?.wheel),
  };
}

export interface CarInfo {
  id: number;
  key: string;
  name: string;
  edition?: GameEdition;
  series?: string;
  tier?: number;
  evo?: boolean;
  stats: CarStats;
}

export interface SmallMapTransform {
  posX: number;
  posY: number;
  scaleX: number;
  scaleY: number;
  mapScale: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface MedalThresholds {
  gold: number;
  silver: number;
  bronze: number;
}

export interface RoleVoiceMap {
  select: number;
  screamLow: number;
  screamHigh: number;
  success: number;
  fail: number;
  happy: number[];
  throwProp: number;
}

export interface FunMakerConfig {
  refreshTimeLength: number;
  visibleInterval: [number, number];
  checkPointRatio: number;
  finalRushDistance: number;
  finalRushSpeedDelta: number;
  visibleSpeed: Record<string, [number, number]>;
  invisibleSpeed: Record<string, [number, number]>;
}

export interface SoundMetaEntry {
  volume: number;
  loop: boolean;
  type: number;
}

export interface CharacterInfo {
  id: number;
  key: string;
  name: string;
  edition?: GameEdition;
  carId: number;
  carKey: string;
  carName: string;
  color: string;
  selectSound: number;
  stats: CarStats;
  voices?: RoleVoiceMap;
}

export interface TrackInfo {
  id: string;
  levelId: number;
  levelFile: string;
  name: string;
  edition?: GameEdition;
  difficulty: number;
  laps: number;
  totalTime: number;
  bgmId: number;
  thumb: string;
  cover?: string;
  titleArt?: string;
  custom?: boolean;
  assetRevision?: string;
  /** Approved files in assets/tracks/<trackId>/, one per edited direction. */
  placementLayouts?: { forward?: string; reverse?: string };
  minimap: string;
  waypoint: string;
  minimapTransform?: SmallMapTransform;
  medalTimes?: MedalThresholds;
}

/* @module-meta NyxKy:rev1 */
export interface Mk1MilestonesConfig {
  characters: Record<string, number>;
  tracks: Record<string, number>;
}

export interface GameConfig {
  characters: CharacterInfo[];
  tracks: TrackInfo[];
  propWeightsByRank: Record<string, Record<string, number>>;
  cars?: CarInfo[];
  funmaker?: FunMakerConfig;
  funmakerMk1?: FunMakerConfig;
  funmakerMk2?: FunMakerConfig;
  mk1Milestones?: Mk1MilestonesConfig;
  soundsMeta?: Record<string, SoundMetaEntry>;
}

export interface MaterialColorBackup {
  mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  baseColor: THREE.Color;
  baseEmissive?: THREE.Color;
}

export interface AssembledKart {
  flameColor?: number;
  root: THREE.Group;
  chassisGroup: THREE.Group;
  driverGroup: THREE.Group;
  driverAnimator: import('./game/DriverAnimator').DriverAnimator;
  cockpitEye: THREE.Vector3;
  cockpitNose: THREE.Vector3;
  frontWheels: THREE.Object3D[];
  rearWheels: THREE.Object3D[];
  steeringWheel: THREE.Object3D | null;
  steeringWheelBaseQuat: THREE.Quaternion | null;
  bodyMeshes: THREE.Mesh[];
  tailL: THREE.Object3D | null;
  tailR: THREE.Object3D | null;
  missileMesh: THREE.Object3D | null;
  cloudMesh: THREE.Object3D | null;
  flameL: THREE.Mesh | null;
  flameR: THREE.Mesh | null;
  matColors: MaterialColorBackup[];
}

export interface KartInput {
  throttle: number;
  steer: number;
  drift: boolean;
  useItem: boolean;
  throwDir?: -1 | 0 | 1;
}

export interface MinimapRacerDot {
  id: number;
  charId: number;
  isHero: boolean;
  x: number;
  z: number;
  yaw: number;
  edgeIndex?: number;
}

export interface MinimapSetupData {
  trackId: string;
  route: Array<{ ax: number; ay?: number; az: number; bx: number; by?: number; bz: number; width: number }>;
  startLine: { x: number; z: number; tangentX: number; tangentZ: number };
  racers: Array<{ id: number; charId: number; isHero: boolean; name: string }>;
}

export interface MinimapUpdateData {
  racers: MinimapRacerDot[];
  itemBoxes: Array<{ x: number; z: number; active: boolean }>;
  blueShells: Array<{ x: number; z: number }>;
}

export interface TrackRecordEntry {
  time: number;
  laps: number;
}

export type GhostSample = [number, number, number, number, number];

export interface CareerStats {
  totalRaces: number;
  totalWins: number;
  totalPodiums: number;
  bestLapsByTrack: Record<string, number>;
  charUseCounts: Record<string, number>;
}

export interface CupState {
  enabled: boolean;
  totalRaces: 3 | 4;
  currentRaceIndex: number;
  trackOrder: string[];
  scores: Record<string, number>;
  rounds?: CupRoundSummary[];
}

export interface CupRoundSummary {
  index: number;
  trackId: string;
  standings: { name: string; gained: number; total: number; rank: number }[];
}

export interface IceConnectionStatus {
  mode: 'unknown' | 'direct' | 'stun' | 'turn_relay';
  rttMs: number | null;
  candidateType: string;
}

export interface RaceNodeData {
  index: number;
  x: number;
  y?: number;
  z: number;
  lwidth: number;
  rwidth: number;
  maxSpeed: number | null;
}

export interface TrackTriggerBox {
  landing?: [number, number, number];
  flightArc?: number;
  fixedLaunchSpeed?: boolean;
  placementId?: string;
  sphereRadius?: number;
  footprint?: { width: number; length: number };
  approachOnly?: boolean;
  direction?: 'forward' | 'reverse';
  isCannon?: boolean;
  cannonMuzzle?: [number, number, number];
  pos: [number, number, number];
  size: [number, number, number];
  forward?: [number, number, number];
  hSpeed?: number;
  vSpeed?: number;
}

export interface TrackStunNpc {
  name: string;
  kind: string;
  pos: [number, number, number];
  yaw?: number;
  placedScale?: number;
  pitch?: number;
  roll?: number;
  placementHeightOffset?: number;
  radius: number;
  height: number;
}

export interface TrackPlacedSolid {
  id: string;
  center: [number, number, number];
  half: [number, number, number];
  yaw: number;
  pitch: number;
  roll?: number;
}

export interface TrackMeta {
  id: string;
  levelId: number;
  name: string;
  laps: number;
  totalTime: number;
  bgmId: number;
  raceGraph: {
    nodes: RaceNodeData[];
    edges: [number, number][];
    crossOver: { p1: [number, number]; p2: [number, number] } | null;
    time1: number[];
    time2: number[];
  };
  propBoxes: [number, number, number][];
  propBoxHeightOffsets?: number[];
  waypoints: [number, number, number][];
  startGrid: { slot: string; pos: [number, number, number]; forward: [number, number, number] }[];
  centeredPlacementStart?: boolean;
  recoverPoints: { name: string; pos: [number, number, number]; forward: [number, number, number] }[];
  speedUps: TrackTriggerBox[];
  jumpPlatforms: TrackTriggerBox[];
  bouncePads: TrackTriggerBox[];
  hazards: { type: string; name: string; pos: [number, number, number] }[];
  stunNpcs?: TrackStunNpc[];
  placedSolids?: TrackPlacedSolid[];
  renderSettings: {
    ambient: [number, number, number];
    fog: boolean;
    fogColor: [number, number, number];
    backgroundColor?: [number, number, number];
    fogDensity: number;
    fogStart: number;
    fogEnd: number;
    skybox: Record<string, string> | null;
  };
}

export function trackRecordId(trackId: string, reversed: boolean): string {
  return reversed ? `${trackId}:reverse` : trackId;
}

export type RaceMode = 'prop' | 'race' | 'timing';

export interface ChapterNpcSpec {
  role: string;
  kartTier: number;
  aiLevel: number;
  headStart: number;
  aggression: number;
}

export interface ChapterLevelConfig {
  id: number;
  arcKey: string;
  arcName: string;
  arcCharId: number;
  stageIndex: number;
  chapterType: number;
  modeTag: string;
  title: string;
  description: string;
  trackId: string;
  laps: number;
  timeLimitSec: number;
  allowItems: boolean;
  neutralNpcs: ChapterNpcSpec[];
  hostileNpcs: ChapterNpcSpec[];
  starReq: [number, number, number];
  releasePrev: number | null;
}

export interface ChapterArcConfig {
  key: string;
  name: string;
  charId: number;
  count: number;
}

export interface ChapterObjectiveSnapshot {
  chapterId: number;
  title: string;
  modeTag: string;
  progressLabel: string;
  current: number;
  stars: 0 | 1 | 2 | 3;
  starReq: [number, number, number];
  timeRemainingSec: number;
}

export interface ChapterCompletionResult {
  chapter: ChapterLevelConfig;
  stars: 0 | 1 | 2 | 3;
  cleared: boolean;
  metricValue: number;
  metricLabel: string;
}

export type AiDifficulty = 'beginner' | 'easy' | 'normal' | 'hard' | 'expert' | 'master' | 'legend';

export const AI_DIFFICULTY_LABELS: Record<AiDifficulty, string> = {
  beginner: '新手',
  easy: '简单',
  normal: '普通',
  hard: '困难',
  expert: '专家',
  master: '大师',
  legend: '传奇',
};

export type GameScreen = 'title' | 'character' | 'track' | 'lobby' | 'loading' | 'race' | 'results';

export type RacerControlType = 'local' | 'remote' | 'ai';

export type SurfaceType = 'road' | 'offroad' | 'water_shallow' | 'water_deep' | 'death' | 'boost' | 'air';

export const TOUCH_BUTTON_IDS = ['tc-left', 'tc-right', 'tc-reset', 'tc-item', 'tc-drift', 'tc-lookback'] as const;
export type TouchButtonId = typeof TOUCH_BUTTON_IDS[number];

export interface TouchButtonConfig {
  x: number; // percentage [0..100]
  y: number; // percentage [0..100]
  scale: number;
  opacity: number;
  rimOpacity?: number;
  iconOpacity?: number;
  highContrast?: boolean;
}

export type TouchLayoutConfig = Record<TouchButtonId, TouchButtonConfig>;

export interface KeyBindings {
  gas: string;
  brake: string;
  left: string;
  right: string;
  drift: string;
  item: string;
  lookBack: string;
  reset: string;
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  gas: 'KeyW',
  brake: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  drift: 'ShiftLeft',
  item: 'Space',
  lookBack: 'KeyC',
  reset: 'KeyR',
};

export interface RacerResult {
  id: number;
  name: string;
  charKey: string;
  carName: string;
  color: string;
  isPlayer: boolean;
  isAi?: boolean;
  rank: number;
  finishTime: number;
  finished: boolean;
}

export function normalizeLivery(value: unknown): string {
  return typeof value === 'string' && /^[a-f0-9]{20}$/i.test(value) && parseInt(value.slice(12, 14), 16) <= 100
    ? value.toLowerCase() : '';
}

export interface LobbyPlayer {
  livery?: string;
  accessories?: CarAccessoriesConfig;
  carLevel?: number;
  peerId: string;
  nickname: string;
  charId: number;
  carId?: number;
  ready: boolean;
  isHost: boolean;
  pingMs: number;
  slotIndex: number;
  spectating?: boolean;
  quickEmote?: { text: string; atMs: number };
}

export type RaceCapacity = 6 | 8 | 10;

export function raceCapacity(value: unknown): RaceCapacity {
  return value === 8 || value === 10 ? value : 6;
}

export interface LobbyState {
  roomCode: string;
  hostPeerId: string;
  trackId: string;
  mode: RaceMode;
  laps: number;
  aiDifficulty: AiDifficulty;
  fillWithAi: boolean;
  raceCapacity?: RaceCapacity;
  inRace: boolean;
  reverseTrack?: boolean;
  mirrorTrack?: boolean;
  crazyItems?: boolean;
  cupRaces?: 0 | 3 | 4;
  cupRaceIndex?: number;
  cupScores?: Record<string, number>;
  cupRounds?: CupRoundSummary[];
  randomRace?: boolean;
  randomExcludeCustom?: boolean;
  cupExcludeCustom?: boolean;
  randomWeather?: boolean;
  players: LobbyPlayer[];
}

export interface NetRaceSlot {
  livery?: string;
  accessories?: CarAccessoriesConfig;
  carLevel?: number;
  slotIndex: number;
  controlType: 'human' | 'ai';
  peerId: string | null;
  nickname: string;
  charId: number;
  carId?: number;
}

export interface NetRacePreparePayload {
  trackId: string;
  trackVersion?: string;
  mode: RaceMode;
  laps: number;
  aiDifficulty: AiDifficulty;
  reverseTrack?: boolean;
  mirrorTrack?: boolean;
  crazyItems?: boolean;
  weatherSeed?: number;
  cupRaces?: 0 | 3 | 4;
  cupRaceIndex?: number;
  rejoinSlotIndex?: number;
  slots: NetRaceSlot[];
  cupTrackOrder?: string[];
}

export interface NetKartState {
  id: number;
  carId?: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vy: number;
  vz: number;
  forwardSpeed: number;
  steerVisual: number;
  driftDir: number;
  driftLevel: number;
  hopOffset: number;
  grounded: boolean;
  boostTimer: number;
  spinoutTimer: number;
  launchTimer: number;
  invincibleTimer: number;
  scaleBigTimer: number;
  scaleSmallTimer: number;
  scaleFlatTimer: number;
  thunderCloudTimer: number;
  inkedTimer: number;
  autopilotTimer: number;
  heldProp: PropType;
  heldCount: number;
  rouletteTimer: number;
  lap: number;
  trackS: number;
  totalProgress: number;
  rank: number;
  finished: boolean;
  finishTime: number;
  wrongWay: boolean;
  draggingKind?: 0 | 1 | 2;
  slipstreamActive?: boolean;
  airTrickActive?: boolean;
}

export type NetCompactKartTuple = [
  number, // 0: id
  number, // 1: x
  number, // 2: y
  number, // 3: z
  number, // 4: yaw
  number, // 5: vx
  number, // 6: vy
  number, // 7: vz
  number, // 8: forwardSpeed
  number, // 9: steerVisual
  number, // 10: driftDir
  number, // 11: driftLevel
  number, // 12: hopOffset
  number, // 13: flagsBitmask (grounded 1 | finished 2 | wrongWay 4 | slipstreamActive 8 | airTrickActive 16)
  number, // 14: boostTimer
  number, // 15: spinoutTimer
  number, // 16: launchTimer
  number, // 17: invincibleTimer
  number, // 18: scaleBigTimer
  number, // 19: scaleSmallTimer
  number, // 20: scaleFlatTimer
  number, // 21: thunderCloudTimer
  number, // 22: inkedTimer
  number, // 23: autopilotTimer
  number, // 24: heldPropIdx
  number, // 25: heldCount
  number, // 26: rouletteTimer
  number, // 27: lap
  number, // 28: trackS
  number, // 29: totalProgress
  number, // 30: rank
  number, // 31: finishTime
  number, // 32: draggingKind (0=none, 1=banana, 2=green_shell)
];

export interface NetHazardState {
  uid: number;
  kind: 'banana' | 'cheat_box';
  x: number;
  y: number;
  z: number;
}

export interface NetProjectileState {
  uid: number;
  targetId?: number;
  ownerId?: number;
  kind: 'green' | 'red' | 'blue' | 'bomb';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse?: number;
}

export interface NetItemSnapshot {
  inactiveBoxIndices: number[];
  hazards: NetHazardState[];
  projectiles: NetProjectileState[];
}

export type NetItemEffectEvent =
  | { kind: 'driver_throw'; kartId: number; forward: boolean }
  | { kind: 'volcano_launch'; clock: number; from: [number, number, number]; to: [number, number, number]; duration: number }
  | { kind: 'volcano_impact'; at: [number, number, number] }
  | { kind: 'dragon_fire_launch'; shot: number; shooter: number; clock: number; from: [number, number, number]; to: [number, number, number]; arc: number; duration: number }
  | { kind: 'dragon_fire_impact'; shot: number; at: [number, number, number] }
  | { kind: 'shark_leap'; clock: number; direction?: 1 | -1 }
  | { kind: 'kart_bump'; kartId: number; vx: number; vz: number; dx: number; dz: number }
  | { kind: 'pickup_sfx'; kartId: number; stage: 'roll' | 'done' }
  | { kind: 'boost'; kartId: number; duration: number; speedBonus: number; sfxId: number; goldenSec?: number; autopilotSec?: number; invincibleSec?: number; bigSec?: number }
  | { kind: 'lightning'; attackerId: number; victimIds: number[] }
  | { kind: 'cuttlefish'; attackerId: number; victimIds: number[] }
  | { kind: 'quake'; attackerId: number; victimIds: number[] }
  | { kind: 'thunder_start' | 'thunder_expired'; kartId: number }
  | { kind: 'banana_block_credit'; kartId: number }
  | { kind: 'item_hit_credit'; kartId: number; victimId?: number; item?: string }
  | { kind: 'hit_spinout'; kartId: number; duration: number; sfxId: number; x?: number; y?: number; z?: number; soft?: boolean }
  | { kind: 'hit_launch'; kartId: number; duration: number; vy: number; sfxId: number; x?: number; y?: number; z?: number }
  | { kind: 'hit_flat'; kartId: number; duration: number; sfxId: number }
  | { kind: 'explosion'; x: number; y: number; z: number; color: number; sfxId: number }
  | { kind: 'sfx'; kartId: number; sfxId: number; volume: number };

export type NetMessage =
  | { type: 'join_req'; nickname: string; charId: number; carId?: number; reconnectToken?: string }
  | { type: 'rejoin_req'; nickname: string; charId: number; carId?: number; reconnectToken: string }
  | { type: 'join_reject'; reason: string }
  | { type: 'lobby_state'; state: LobbyState }
  | {
      type: 'player_update';
      charId?: number;
      carId?: number;
      ready?: boolean;
      nickname?: string;
      livery?: string;
      accessories?: CarAccessoriesConfig;
      carLevel?: number;
    }
  | { type: 'race_prepare'; payload: NetRacePreparePayload }
  | {
      type: 'race_spectate';
      payload: NetRacePreparePayload;
      raceElapsed: number;
      volcanoClock: number;
      finishCountdown?: number;
      firstFinisherName?: string;
      karts: NetKartState[];
      items: NetItemSnapshot;
    }
  | { type: 'race_loaded'; trackVersion?: string }
  | { type: 'race_version_mismatch' }
  | { type: 'race_go'; startAtHostMs: number; volcanoClock: number }
  | { type: 'kart_state'; state: NetKartState; compact?: NetCompactKartTuple }
  | {
      type: 'world_snapshot';
      hostTimeMs: number;
      raceElapsed: number;
      volcanoClock: number;
      finishCountdown: number;
      firstFinisherName?: string;
      karts: NetKartState[];
      kartsCompact?: NetCompactKartTuple[];
      items: NetItemSnapshot;
    }
  | { type: 'item_use_req'; kartId: number; throwForward?: boolean; action?: 'drag_start' | 'drag_cancel' | 'use' }
  | { type: 'item_effect'; effect: NetItemEffectEvent }
  | { type: 'race_results'; results: RacerResult[]; raceEnded?: boolean }
  | { type: 'player_return_lobby' }
  | { type: 'return_lobby'; reason?: string }
  | { type: 'lobby_emote'; peerId: string; text: string }
  | { type: 'kick_player'; targetPeerId: string }
  | { type: 'kicked'; reason: string }
  | { type: 'transfer_host'; newHostPeerId: string; nextHostPeerJsId: string }
  | { type: 'battle_feed'; text: string; kind: 'hit' | 'overtake' | 'cup' }
  | { type: 'ping'; sentAt: number; hostTimeMs: number }
  | { type: 'pong'; sentAt: number; responderTimeMs: number; rttMs?: number }
  | { type: 'host_left'; reason: string };
/*! nk-origin:NyxKy */
