// @origin NyxKy
import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import type { GameConfig, NetItemEffectEvent, NetItemSnapshot, PropType } from '../types';
import { PROP_ORDER } from '../types';
import type { AudioManager } from './AudioManager';
import {
  ROULETTE_DURATION_CRAZY,
  ROULETTE_DURATION_NORMAL,
  ROULETTE_SOUND_DURATION_CRAZY,
  ROULETTE_SOUND_DURATION_NORMAL,
} from './RaceSfx';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { GroundHit, TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';

export interface ItemBox {
  pos: THREE.Vector3;
  mesh: THREE.Group;
  halo?: THREE.Sprite;
  active: boolean;
  respawnTimer: number;
  appear?: number;
}

interface WorldHazard {
  uid: number;
  kind: 'banana' | 'cheat_box';
  groundClearance: number;
  radius: number;
  settled: boolean;
  bounceTimer?: number;
  ownerId: number;
  pos: THREE.Vector3;
  vel?: THREE.Vector3;
  mesh: THREE.Group;
  ttl: number;
  graceTimer: number;
  ownedMaterials?: THREE.Material[];
}

interface Projectile {
  uid: number;
  kind: 'green' | 'red' | 'blue' | 'bomb';
  ownerId: number;
  targetId: number | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  mesh: THREE.Group;
  ring?: THREE.Mesh;
  fuseSpark?: THREE.Mesh;
  bouncesLeft: number;
  ttl: number;
  graceTimer: number;
  edgeIndex: number;
  warning?: THREE.Mesh;
}

const ALL_ROULETTE_PROPS: PropType[] = [
  'MUSHROOM_ONE', 'MUSHROOM_TWO', 'MUSHROOM_THREE', 'MUSHROOM_GOLDERN', 'MUSHROOM_BIG',
  'BANANA', 'BANANA_THREE', 'TORTOISE_GREEN', 'TORTOISE_GREEN_THREE',
  'TORTOISE_RED', 'TORTOISE_RED_THREE', 'TORTOISE_BLUE', 'BOMB', 'MISSILE',
  'LUCKY_STAR', 'LIGHTNING', 'CUTTLE_FISH', 'CHEAT_BOX', 'QUAKE', 'THUNDER_CLOUD',
];

export const CRAZY_HIGH_IMPACT_PROPS = new Set<PropType>([
  'LUCKY_STAR',
  'MISSILE',
  'TORTOISE_BLUE',
  'MUSHROOM_GOLDERN',
  'MUSHROOM_THREE',
  'MUSHROOM_TWO',
  'TORTOISE_RED_THREE',
  'LIGHTNING',
  'BOMB',
  'MUSHROOM_BIG',
  'QUAKE',
]);

export const CRAZY_EXTRA_PROPS: ReadonlyArray<readonly [PropType, number]> = [
  ['MUSHROOM_TWO', 14],
  ['MUSHROOM_THREE', 12],
  ['TORTOISE_RED_THREE', 10],
  ['LUCKY_STAR', 8],
  ['BOMB', 10],
  ['MISSILE', 6],
  ['TORTOISE_BLUE', 6],
];

export interface ItemPoolEntry {
  prop: Exclude<PropType, 'NONE'>;
  ranks: number[];
  highImpact: boolean;
  crazyOnly: boolean;
  boosted: boolean;
}

export function getItemPoolEntries(
  propWeightsByRank: Record<string, Record<string, number>>,
  crazyItems: boolean,
): ItemPoolEntry[] {
  const rankMap = new Map<PropType, Set<number>>();
  const standardSet = new Set<PropType>();
  for (let r = 1; r <= 6; r++) {
    const tbl = propWeightsByRank[String(r)];
    if (!tbl) continue;
    for (const [key, weight] of Object.entries(tbl)) {
      if (weight <= 0) continue;
      const prop = key as PropType;
      standardSet.add(prop);
      let s = rankMap.get(prop);
      if (!s) {
        s = new Set<number>();
        rankMap.set(prop, s);
      }
      s.add(r);
    }
  }
  if (crazyItems) {
    for (const [extra] of CRAZY_EXTRA_PROPS) {
      let s = rankMap.get(extra);
      if (!s) {
        s = new Set<number>([1, 2, 3, 4, 5, 6]);
        rankMap.set(extra, s);
      }
    }
  }
  const out: ItemPoolEntry[] = [];
  for (const prop of PROP_ORDER) {
    if (prop === 'NONE') continue;
    const ranksSet = rankMap.get(prop);
    if (!ranksSet || ranksSet.size === 0) continue;
    const highImpact = CRAZY_HIGH_IMPACT_PROPS.has(prop);
    const crazyOnly = !standardSet.has(prop);
    out.push({
      prop: prop as Exclude<PropType, 'NONE'>,
      ranks: Array.from(ranksSet).sort((a, b) => a - b),
      highImpact,
      crazyOnly,
      boosted: crazyItems && (highImpact || crazyOnly),
    });
  }
  return out;
}

export class ItemSystem {
  private group = new THREE.Group();
  private readonly warningGeo = new THREE.RingGeometry(.945, 1, 36).rotateX(-Math.PI / 2);
  private readonly warningOrange = new THREE.MeshBasicMaterial({ color: 0xff782b, transparent: true, opacity: .67, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  private readonly warningBlue = new THREE.MeshBasicMaterial({ color: 0x72d7ff, transparent: true, opacity: .65, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  public boxes: ItemBox[] = [];
  private hazards: WorldHazard[] = [];
  private projectiles: Projectile[] = [];
  private nextUid = 1;
  private pendingHazardUids = new Set<number>();
  private pendingProjUids = new Set<number>();
  private dragVisuals = new Map<number, { kind: 'banana' | 'green_shell'; mesh: THREE.Group; ownerRoot: THREE.Object3D }>();
  private pendingDragKarts = new Set<number>();
  private orbitVisuals = new Map<number, {
    prop: PropType;
    count: number;
    group: THREE.Group;
    items: THREE.Object3D[];
    ownerRoot: THREE.Object3D;
  }>();
  private pendingOrbitKarts = new Set<number>();
  private rouletteAudioRemaining = 0;
  private rouletteAudioSoundDuration = ROULETTE_SOUND_DURATION_NORMAL;
  private rouletteAudioCue = 'item-roulette';
  private rouletteAudio?: AbortController;

  public isGuestMode = false;
  public crazyItems = false;
  public onEffect?: (effect: NetItemEffectEvent) => void;

  private questionTex: THREE.CanvasTexture | null = null;
  private qMat: THREE.SpriteMaterial | null = null;
  private boxHaloTex: THREE.CanvasTexture | null = null;
  private boxHaloMat: THREE.SpriteMaterial | null = null;
  private cheatQTex: THREE.CanvasTexture | null = null;
  private cheatQMat: THREE.SpriteMaterial | null = null;
  private readonly shellRingGeo = new THREE.TorusGeometry(0.74, 0.05, 6, 24).rotateX(Math.PI / 2);
  private readonly greenRingMat = new THREE.MeshBasicMaterial({ color: 0x52ff88, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly redRingMat = new THREE.MeshBasicMaterial({ color: 0xff5a36, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly blueRingMat = new THREE.MeshBasicMaterial({ color: 0x4ad6ff, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly fuseGeo = new THREE.SphereGeometry(0.13, 8, 6);
  private readonly fuseMat = new THREE.MeshBasicMaterial({ color: 0xffd24d, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly bananaShadowGeo = new THREE.CircleGeometry(0.68, 16).rotateX(-Math.PI / 2);
  private readonly bananaShadowMat = new THREE.MeshBasicMaterial({ color: 0x0b1020, transparent: true, opacity: 0.34, depthWrite: false });
  private resetEpoch = 0;
  private readonly cheatBoxMaterials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private readonly hazardMetrics = new Map<'banana' | 'cheat_box', {
    cx: number; cy: number; cz: number; groundClearance: number; radius: number;
  }>();
  private readonly scratchLookahead = { x: 0, z: 0, tangentX: 0, tangentZ: 0, maxSpeed: null as number | null };
  private readonly scratchGroundHit: GroundHit = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private quakeAftershockTimer = 0;
  private disposed = false;

  public scheduleQuakeAftershock(delay = 0.34): void {
    this.quakeAftershockTimer = Math.max(this.quakeAftershockTimer, delay);
  }

  constructor(
    private scene: THREE.Scene,
    private loader: AssetLoader,
    private config: GameConfig,
    private audio: AudioManager,
    private vfx: VfxSystem,
  ) {
    this.scene.add(this.group);
  }

  public setCrazyItems(enabled: boolean): void {
    this.crazyItems = enabled;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  private rouletteDuration(): number {
    return this.crazyItems ? ROULETTE_DURATION_CRAZY : ROULETTE_DURATION_NORMAL;
  }

  private rouletteSoundDuration(): number {
    return this.crazyItems ? ROULETTE_SOUND_DURATION_CRAZY : ROULETTE_SOUND_DURATION_NORMAL;
  }

  queueRouletteSound(): void {
    this.pauseRouletteSound();
    this.rouletteAudioRemaining = this.rouletteDuration();
    this.rouletteAudioSoundDuration = this.rouletteSoundDuration();
    this.rouletteAudioCue = this.crazyItems ? 'item-roulette-crazy' : 'item-roulette';
    void this.audio.playSfx('item-box-pickup', 0.7);
  }

  pauseRouletteSound(): void {
    this.rouletteAudio?.abort();
    this.rouletteAudio = undefined;
  }

  finishRouletteSound(): void {
    this.pauseRouletteSound();
    this.rouletteAudioRemaining = 0;
    void this.audio.playSfx('item-roulette-done', 0.8);
  }

  private getQuestionTexture(): THREE.CanvasTexture {
    if (this.questionTex) return this.questionTex;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 128);
    // Soft golden radial halo
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    grad.addColorStop(0, 'rgba(255, 248, 160, 0.95)');
    grad.addColorStop(0.55, 'rgba(255, 196, 40, 0.45)');
    grad.addColorStop(1, 'rgba(255, 180, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    ctx.font = '900 78px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#7a3300';
    ctx.strokeText('?', 64, 68);
    ctx.fillStyle = '#fff9c4';
    ctx.fillText('?', 64, 68);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.questionTex = tex;
    return tex;
  }

  private getBoxHaloTexture(): THREE.CanvasTexture {
    if (this.boxHaloTex) return this.boxHaloTex;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 252, 205, 0.78)');
    grad.addColorStop(0.4, 'rgba(130, 232, 255, 0.42)');
    grad.addColorStop(0.72, 'rgba(255, 175, 70, 0.20)');
    grad.addColorStop(1, 'rgba(255, 180, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.boxHaloTex = tex;
    return tex;
  }

  private getCheatQuestionTexture(): THREE.CanvasTexture {
    if (this.cheatQTex) return this.cheatQTex;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 56);
    grad.addColorStop(0, 'rgba(255, 110, 120, 0.92)');
    grad.addColorStop(0.6, 'rgba(200, 20, 45, 0.35)');
    grad.addColorStop(1, 'rgba(180, 0, 30, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    ctx.save();
    ctx.translate(64, 64);
    ctx.rotate(Math.PI);
    ctx.font = '900 78px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#4c0010';
    ctx.strokeText('?', 0, 4);
    ctx.fillStyle = '#ffd0d8';
    ctx.fillText('?', 0, 4);
    ctx.restore();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cheatQTex = tex;
    return tex;
  }

  async spawnBoxes(positions: [number, number, number][], collision: TrackCollision, graph: RaceGraph, heightOffsets?: number[]): Promise<void> {
    if (this.disposed) return;
    if (!this.qMat) {
      this.qMat = new THREE.SpriteMaterial({
        map: this.getQuestionTexture(),
        transparent: true,
        depthWrite: false,
      });
    }
    if (!this.boxHaloMat) {
      this.boxHaloMat = new THREE.SpriteMaterial({
        map: this.getBoxHaloTexture(),
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
    }
    const qMat = this.qMat;
    const haloMat = this.boxHaloMat;
    const placements = ItemSystem.planBoxPlacements(positions, collision, graph, heightOffsets);
    if (!placements.some((p) => p.position)) return;
    const proto = await this.loader.loadPropClone('prop_box');
    if (this.disposed) return;
    await Promise.allSettled(
      ['prop_banana', 'prop_cheat_box', 'prop_green_tortoise', 'prop_red_tortoise', 'prop_blue_tortoise', 'prop_bomb']
        .map((propFile) => this.loader.loadPropClone(propFile)),
    );
    if (this.disposed) return;
    for (const placement of placements) {
      if (!placement.position) continue;
      const position = placement.position;
      const mesh = proto.clone(true);

      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(1.75, 1.75, 1.75);
      mesh.add(halo);
      const qSprite = new THREE.Sprite(qMat);
      qSprite.scale.set(0.95, 0.95, 0.95);
      mesh.add(qSprite);
      mesh.scale.setScalar(0.96);
      mesh.rotation.set(0.28, 0, 0.22);
      mesh.position.copy(position);
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.boxes.push({
        pos: position,
        mesh,
        halo,
        active: true,
        respawnTimer: 0,
      });
    }
  }

  static planBoxPlacements(positions: [number, number, number][], collision: TrackCollision, graph: RaceGraph, heightOffsets?: number[]) {
    const reserved: THREE.Vector3[] = [];
    return positions.map(([x, y, z], index) => {
      const position = ItemSystem.findBoxPosition(x, y, z, collision, graph, reserved);
      if (position) {
        reserved.push(position.clone());
        position.y += heightOffsets?.[index] ?? 0;
      }
      return { position, moved: !!position && Math.hypot(position.x - x, position.z - z) > 0.5 };
    });
  }

  private static findBoxPosition(
    x: number, y: number, z: number, collision: TrackCollision, graph: RaceGraph, reserved: THREE.Vector3[],
  ): THREE.Vector3 | undefined {
    const candidate = new THREE.Vector3();
    const ray = new THREE.Vector3();
    const D = Math.SQRT1_2;
    const wallDirections = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [D, D], [-D, D], [D, -D], [-D, -D],
    ] as const;
    const edgeDirections = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    const tryPoint = (px: number, pz: number, maxHeightDiff: number, minWallClearance = 2.25) => {
      const road = collision.raycastRoadColumn(px, pz, y - 1.45);
      if (!road.hit || road.normal.y < 0.65 || Math.abs(road.y - y + 1.45) > maxHeightDiff) return undefined;
      const floor = collision.raycastGround(px, road.y + 0.3, pz, 4);
      if (!floor.hit || (floor.surface !== 'road' && floor.surface !== 'boost') ||
          Math.abs(floor.y - road.y) > 0.35) return undefined;
      candidate.set(px, road.y + 1.3, pz);
      if (reserved.some(box => box.distanceToSquared(candidate) < 4)) return undefined;
      for (const [dx, dz] of wallDirections) {
        ray.set(dx, 0, dz);
        if (collision.raycastWall(candidate, ray, minWallClearance + 0.05) < minWallClearance) return undefined;
      }
      for (const [dx, dz] of edgeDirections) {
        const edge = collision.raycastGround(px + 1.05 * dx, road.y + 0.4, pz + 1.05 * dz, 4);
        if (!edge.hit || (edge.surface !== 'road' && edge.surface !== 'boost') || Math.abs(edge.y - road.y) > 1) return undefined;
      }
      return candidate.clone();
    };

    let point = tryPoint(x, z, 3.5, 2.25);
    if (point) return point;
    for (const radius of [1.2, 2.4, 4, 6]) {
      for (let lane = 0; lane < 12; lane++) {
        const angle = lane * Math.PI / 6;
        point = tryPoint(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius, 4.5, 2.25);
        if (point) return point;
      }
    }
    point = tryPoint(x, z, 3.5, 1.55);
    if (point) return point;
    for (const radius of [2, 4, 6, 9, 13, 18]) {
      for (let lane = 0; lane < 12; lane++) {
        const angle = lane * Math.PI / 6;
        point = tryPoint(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius, 6, 1.55);
        if (point) return point;
      }
    }
    const route = graph.projectPosition(x, z, y - 1.45);
    const offsets = [0, 4, -4, 8, -8, 14, -14, 22, -22, 32, -32, 45, -45];
    const sample = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
    for (let distance = 55; distance < graph.lapLength * 0.5; distance += 9) offsets.push(distance, -distance);
    for (const distance of offsets) {
      graph.getMainLoopPointAtS(route.s + distance, sample);
      for (const lane of [0, -2.6, 2.6, -5, 5]) {
        point = tryPoint(sample.pos.x + lane * sample.tangentZ, sample.pos.z - lane * sample.tangentX, graph.hasElevation ? 6 : Infinity, 1.55);
        if (point) return point;
      }
    }
  }

  private rollProp(rank: number): PropType {
    const table = this.config.propWeightsByRank[String(Math.max(1, Math.min(6, rank)))];
    if (!table) return 'MUSHROOM_ONE';
    const entries: Array<[string, number]> = [];
    if (this.crazyItems) {
      const seen = new Set<string>();
      for (const [k, w] of Object.entries(table)) {
        seen.add(k);
        const mult = CRAZY_HIGH_IMPACT_PROPS.has(k as PropType) ? 2.6 : 0.75;
        entries.push([k, w * mult]);
      }
      for (const [ep, ew] of CRAZY_EXTRA_PROPS) {
        if (!seen.has(ep)) entries.push([ep, ew]);
      }
    } else {
      for (const [k, w] of Object.entries(table)) {
        entries.push([k, w]);
      }
    }
    let total = 0;
    for (const [, w] of entries) total += w;
    if (total <= 0) return 'MUSHROOM_ONE';
    let r = Math.random() * total;
    for (const [k, w] of entries) {
      r -= w;
      if (r <= 0) return k as PropType;
    }
    return 'MUSHROOM_ONE';
  }

  private initialCount(p: PropType): number {
    if (p === 'BANANA_THREE' || p === 'TORTOISE_RED_THREE' || p === 'TORTOISE_GREEN_THREE' || p === 'MUSHROOM_THREE') {
      return 3;
    }
    if (p === 'MUSHROOM_TWO') {
      return 2;
    }
    return 1;
  }

  private clearDragVisual(kart: KartEntity): void {
    const existing = this.dragVisuals.get(kart.id);
    if (existing) {
      existing.ownerRoot.remove(existing.mesh);
      this.dragVisuals.delete(kart.id);
    }
  }

  private clearOrbitVisual(kartId: number): void {
    const existing = this.orbitVisuals.get(kartId);
    if (existing) {
      existing.ownerRoot.remove(existing.group);
      this.orbitVisuals.delete(kartId);
    }
  }

  private syncOrbitVisuals(kart: KartEntity, elapsed: number): void {
    const p = kart.heldProp;
    const isTriple = p === 'TORTOISE_GREEN_THREE' || p === 'TORTOISE_RED_THREE' || p === 'BANANA_THREE';
    const active = isTriple &&
      kart.rouletteTimer <= 0 &&
      kart.heldCount > 0 &&
      kart.draggingProp === null &&
      kart.autopilotTimer <= 0 &&
      !kart.finished;

    if (!active) {
      this.clearOrbitVisual(kart.id);
      return;
    }

    const count = Math.min(3, kart.heldCount);
    const existing = this.orbitVisuals.get(kart.id);
    if (existing) {
      if (existing.prop !== p || existing.count !== count || existing.ownerRoot !== kart.visual.root) {
        this.clearOrbitVisual(kart.id);
      } else {
        this.positionOrbitItems(existing.prop, existing.items, elapsed);
        return;
      }
    }

    if (this.pendingOrbitKarts.has(kart.id)) return;
    this.pendingOrbitKarts.add(kart.id);
    const epoch = this.resetEpoch;
    const file = p === 'BANANA_THREE'
      ? 'prop_banana'
      : p === 'TORTOISE_RED_THREE'
        ? 'prop_red_tortoise'
        : 'prop_green_tortoise';

    void Promise.all(Array.from({ length: count }, () => this.loader.loadPropClone(file)))
      .then((items) => {
        if (
          this.disposed ||
          epoch !== this.resetEpoch ||
          kart.heldProp !== p ||
          Math.min(3, kart.heldCount) !== count ||
          kart.draggingProp !== null ||
          kart.autopilotTimer > 0 ||
          kart.finished
        ) {
          return;
        }
        const group = new THREE.Group();
        for (const item of items) {
          item.scale.setScalar(p === 'BANANA_THREE' ? 0.72 : 0.78);
          group.add(item);
        }
        this.positionOrbitItems(p, items, elapsed);
        kart.visual.root.add(group);
        this.orbitVisuals.set(kart.id, { prop: p, count, group, items, ownerRoot: kart.visual.root });
      })
      .catch(() => {
        // Ignore transient prop load cancellation.
      })
      .finally(() => {
        if (epoch === this.resetEpoch) this.pendingOrbitKarts.delete(kart.id);
      });
  }

  private positionOrbitItems(prop: PropType, items: THREE.Object3D[], elapsed: number): void {
    const count = items.length;
    if (prop === 'BANANA_THREE') {
      for (let i = 0; i < count; i++) {
        items[i].position.set(0, 0.42 + Math.sin(elapsed * 5 + i) * 0.05, -1.55 - i * 0.88);
        items[i].rotation.y = elapsed * 2.2 + i;
      }
      return;
    }
    const radius = 1.62;
    for (let i = 0; i < count; i++) {
      const ang = elapsed * 3.4 + (i / count) * Math.PI * 2;
      items[i].position.set(Math.sin(ang) * radius, 0.48, Math.cos(ang) * radius);
      items[i].rotation.y = -ang + elapsed * 4.5;
    }
  }

  private syncDragVisual(kart: KartEntity): void {
    const kind = kart.draggingProp;
    if (!kind) {
      this.clearDragVisual(kart);
      return;
    }
    const existing = this.dragVisuals.get(kart.id);
    if (existing) {
      if (existing.kind === kind) return;
      this.clearDragVisual(kart);
    }
    if (this.pendingDragKarts.has(kart.id)) return;
    this.pendingDragKarts.add(kart.id);
    const epoch = this.resetEpoch;
    const file = kind === 'banana' ? 'prop_banana' : 'prop_green_tortoise';
    void this.loader.loadPropClone(file).then((mesh) => {
      if (this.disposed || epoch !== this.resetEpoch || kart.draggingProp !== kind) return;
      mesh.position.set(0, 0.45, -1.65);
      mesh.scale.setScalar(0.95);
      kart.visual.root.add(mesh);
      this.dragVisuals.set(kart.id, { kind, mesh, ownerRoot: kart.visual.root });
    }).catch(() => {
      // Ignore canceled or transient prop load errors; pending state clears in finally.
    }).finally(() => {
      if (epoch === this.resetEpoch) this.pendingDragKarts.delete(kart.id);
    });
  }

  public startDragItem(kart: KartEntity): boolean {
    if (kart.rouletteTimer > 0 || kart.heldCount <= 0 || kart.finished) return false;
    if (
      kart.heldProp !== 'BANANA' &&
      kart.heldProp !== 'BANANA_THREE' &&
      kart.heldProp !== 'TORTOISE_GREEN' &&
      kart.heldProp !== 'TORTOISE_GREEN_THREE'
    ) {
      return false;
    }
    kart.draggingProp =
      kart.heldProp === 'BANANA' || kart.heldProp === 'BANANA_THREE'
        ? 'banana'
        : 'green_shell';
    this.syncDragVisual(kart);
    return true;
  }

  public releaseDragItem(
    kart: KartEntity,
    allKarts: KartEntity[],
    throwForward?: boolean,
  ): void {
    const wasDragging = kart.draggingProp;
    kart.draggingProp = null;
    this.clearDragVisual(kart);
    if (wasDragging !== null && kart.heldProp !== 'NONE' && kart.rouletteTimer <= 0) {
      this.useItem(kart, allKarts, throwForward);
    }
  }

  public cancelDragItem(kart: KartEntity): void {
    kart.draggingProp = null;
    this.clearDragVisual(kart);
  }

  private creditHit(ownerId: number, victim: KartEntity, item: string): void {
    if (ownerId === victim.id || ownerId < 0 || victim.finished ||
        victim.invincibleTimer > 0 || victim.scaleBigTimer > 0 || victim.autopilotTimer > 0) return;
    this.onEffect?.({ kind: 'item_hit_credit', kartId: ownerId, victimId: victim.id, item });
  }

  private findRedTarget(ownerId: number, progress: number, karts: KartEntity[]): KartEntity | null {
    let target: KartEntity | null = null;
    for (const kart of karts) {
      if (kart.id === ownerId || kart.finished || kart.totalProgress <= progress) continue;
      if (!target || kart.totalProgress < target.totalProgress) target = kart;
    }
    return target;
  }

  private findBlueTarget(ownerId: number, karts: KartEntity[]): KartEntity | null {
    let target: KartEntity | null = null;
    for (const kart of karts) {
      if (kart.id === ownerId || kart.finished) continue;
      if (!target || kart.totalProgress > target.totalProgress) target = kart;
    }
    return target;
  }

  public throwTrainingShell(source: KartEntity, target: KartEntity): void {
    const forward = new THREE.Vector3(Math.sin(source.yaw), 0, Math.cos(source.yaw));
    const spawn = source.pos.clone().addScaledVector(forward, 2);
    spawn.y += 0.45;
    void this.spawnProjectile('red', source.id, target.id, spawn, forward.multiplyScalar(50), source.currentEdge);
    source.visual.driverAnimator.throwItem(true);
  }

  private guideShell(pr: Projectile, karts: KartEntity[], graph: RaceGraph, collision: TrackCollision, dt: number): void {
    const blue = pr.kind === 'blue';
    const speed = blue ? 62 : 50;
    const owner = karts.find(k => k.id === pr.ownerId);
    let target = karts.find(k => k.id === pr.targetId && !k.finished);
    if (!target && pr.targetId !== null) {
      target = (blue
        ? this.findBlueTarget(pr.ownerId, karts)
        : this.findRedTarget(pr.ownerId, owner?.totalProgress ?? 0, karts)) ?? undefined;
      pr.targetId = target?.id ?? null;
    }
    if (!blue && !target) return;

    const route = graph.projectPosition(pr.pos.x, pr.pos.z, pr.pos.y);
    pr.edgeIndex = route.edgeIndex;
    const look = graph.getLookaheadTarget(pr.edgeIndex, pr.pos.x, pr.pos.z, blue ? 16 : 11, 0, false, this.scratchLookahead);
    const heading = new THREE.Vector3(look.x - pr.pos.x, 0, look.z - pr.pos.z);
    if (target) {
      const aim = target.pos.clone().addScaledVector(target.vel, blue ? 0.1 : 0.16).sub(pr.pos);
      const verticalGap = Math.abs(aim.y);
      aim.y = 0;
      const distance = aim.length();
      if (verticalGap < 4 && distance > 0.01 && distance < (blue ? 22 : 32) &&
          aim.dot(heading) > 0 && collision.raycastWall(pr.pos, aim, distance) >= distance - 0.1) {
        heading.copy(aim);
      }
    }
    if (heading.lengthSq() < 0.01) return;
    pr.vel.lerp(heading.normalize().multiplyScalar(speed), Math.min(1, (blue ? 8 : 6) * dt));
    const horizontalSpeed = Math.hypot(pr.vel.x, pr.vel.z);
    if (horizontalSpeed > 0.1) pr.vel.multiplyScalar(speed / horizontalSpeed);
  }

  useItem(kart: KartEntity, allKarts: KartEntity[], throwForward?: boolean): void {
    if (kart.heldProp !== 'NONE' && kart.rouletteTimer > 0 && kart.rouletteTimer < 0.9 && !kart.finished) {
      kart.rouletteTimer = 0;
      kart.rouletteDisplayProp = kart.heldProp;
      if (kart.isPlayer) this.finishRouletteSound();
      this.onEffect?.({ kind: 'pickup_sfx', kartId: kart.id, stage: 'done' });
    }
    const p = kart.heldProp;
    kart.draggingProp = null;
    this.clearDragVisual(kart);
    if (p === 'NONE' || kart.heldCount <= 0 || kart.finished || kart.rouletteTimer > 0) return;

    const consume = () => {
      kart.heldCount -= 1;
      if (kart.heldCount <= 0) {
        kart.heldProp = 'NONE';
        kart.heldCount = 0;
      }
    };

    const fwd = new THREE.Vector3(Math.sin(kart.yaw), 0, Math.cos(kart.yaw));

    switch (p) {
      case 'MUSHROOM_ONE':
      case 'MUSHROOM_TWO':
      case 'MUSHROOM_THREE':
        kart.triggerBoost(1.4, 9.5);
        if (kart.isPlayer) void this.audio.playSfx(40002, 0.85);
        this.onEffect?.({ kind: 'boost', kartId: kart.id, duration: 1.4, speedBonus: 9.5, sfxId: 40002 });
        consume();
        break;

      case 'MUSHROOM_GOLDERN':
        if (kart.goldenMushroomTimer <= 0) {
          kart.goldenMushroomTimer = 6.5;
        }
        kart.triggerBoost(1.1, 9.5);
        if (kart.isPlayer) void this.audio.playSfx(40002, 0.85);
        this.onEffect?.({
          kind: 'boost',
          kartId: kart.id,
          duration: 1.1,
          speedBonus: 9.5,
          sfxId: 40002,
          goldenSec: kart.goldenMushroomTimer,
        });
        break;

      case 'MUSHROOM_BIG':
        kart.scaleBigTimer = 7.5;
        kart.triggerBoost(1.5, 6.0);
        if (kart.isPlayer) void this.audio.playSfx(52702, 0.9);
        this.onEffect?.({ kind: 'boost', kartId: kart.id, duration: 1.5, speedBonus: 6.0, sfxId: 52702, bigSec: 7.5 });
        consume();
        break;

      case 'LUCKY_STAR':
        kart.invincibleTimer = 7.5;
        kart.triggerBoost(7.5, 8.5);
        if (kart.isPlayer) void this.audio.playSfx(52001, 0.85);
        this.onEffect?.({ kind: 'boost', kartId: kart.id, duration: 7.5, speedBonus: 8.5, sfxId: 52001, invincibleSec: 7.5 });
        consume();
        break;

      case 'MISSILE':
        kart.autopilotTimer = 5.0;
        kart.invincibleTimer = Math.max(kart.invincibleTimer, 5.0);
        this.onEffect?.({
          kind: 'boost',
          kartId: kart.id,
          duration: 5.0,
          speedBonus: 16.0,
          sfxId: 52101,
          autopilotSec: 5.0,
          invincibleSec: 5.0,
        });
        consume();
        break;

      case 'LIGHTNING': {
        if (kart.isPlayer) void this.audio.playSfx(51701, 0.9);
        const victimIds: number[] = [];
        for (const other of allKarts) {
          if (other.id !== kart.id && !other.finished && other.invincibleTimer <= 0 && other.respawnBlinkTimer <= 0) {
            other.scaleSmallTimer = 5.5;
            this.creditHit(kart.id, other, 'LIGHTNING');
            other.triggerSpinout(0.95);
            this.vfx.spawnLightningBolt(other.pos);
            victimIds.push(other.id);
          }
        }
        this.onEffect?.({ kind: 'lightning', attackerId: kart.id, victimIds });
        consume();
        break;
      }

      case 'CUTTLE_FISH': {
        if (kart.isPlayer) void this.audio.playSfx(52401, 0.85);
        const victimIds: number[] = [];
        for (const other of allKarts) {
          if (other.id !== kart.id && !other.finished && other.rank < kart.rank + 2 && other.invincibleTimer <= 0 && other.respawnBlinkTimer <= 0) {
            other.inkedTimer = 5.5;
            this.creditHit(kart.id, other, 'CUTTLE_FISH');
            victimIds.push(other.id);
          }
        }
        this.onEffect?.({ kind: 'cuttlefish', attackerId: kart.id, victimIds });
        consume();
        break;
      }

      case 'QUAKE': {
        if (kart.isPlayer) void this.audio.playSfx(52801, 0.9);
        const victimIds: number[] = [];
        for (const other of allKarts) {
          if (other.id !== kart.id && !other.finished && other.invincibleTimer <= 0 && other.respawnBlinkTimer <= 0 && other.pos.distanceToSquared(kart.pos) < 42 ** 2) {
            this.creditHit(kart.id, other, 'QUAKE');
            other.triggerLaunch(1.2, 9.5);
            victimIds.push(other.id);
          }
        }
        if (victimIds.length > 0) {
          const hitLocal = victimIds.some(id => allKarts.find(k => k.id === id)?.isPlayer);
          if (kart.isPlayer || hitLocal) {
            void this.audio.playSfx(52802, 0.85);
            this.scheduleQuakeAftershock();
          }
        }
        this.onEffect?.({ kind: 'quake', attackerId: kart.id, victimIds });
        consume();
        break;
      }

      case 'THUNDER_CLOUD':
        kart.thunderCloudTimer = 8.0;
        if (kart.isPlayer) void this.audio.playSfx(52901, 0.8);
        this.onEffect?.({ kind: 'thunder_start', kartId: kart.id });
        consume();
        break;

      case 'BANANA':
      case 'BANANA_THREE': {
        const isFwd = throwForward ?? false;
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: isFwd });
        if (isFwd) {
          const spawn = kart.pos.clone().addScaledVector(fwd, 2.2);
          spawn.y += 0.85;
          const vel = fwd.clone().multiplyScalar(Math.max(24, kart.forwardSpeed + 16));
          vel.y = 7.5;
          void this.spawnHazard('banana', kart.id, spawn, undefined, vel);
        } else {
          void this.spawnHazard('banana', kart.id, kart.pos.clone().addScaledVector(fwd, -1.9));
        }
        if (kart.isPlayer) void this.audio.playSfx(51001, 0.75);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 51001, volume: 0.75 });
        consume();
        break;
      }

      case 'CHEAT_BOX': {
        const isFwd = throwForward ?? false;
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: isFwd });
        if (isFwd) {
          const spawn = kart.pos.clone().addScaledVector(fwd, 2.2);
          spawn.y += 0.85;
          const vel = fwd.clone().multiplyScalar(Math.max(24, kart.forwardSpeed + 16));
          vel.y = 7.5;
          void this.spawnHazard('cheat_box', kart.id, spawn, undefined, vel);
        } else {
          void this.spawnHazard('cheat_box', kart.id, kart.pos.clone().addScaledVector(fwd, -2.1));
        }
        if (kart.isPlayer) void this.audio.playSfx(52601, 0.75);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 52601, volume: 0.75 });
        consume();
        break;
      }

      case 'TORTOISE_GREEN':
      case 'TORTOISE_GREEN_THREE': {
        const isFwd = throwForward ?? true;
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: isFwd });
        const dir = isFwd ? fwd : fwd.clone().negate();
        const spawn = kart.pos.clone().addScaledVector(dir, 2.0);
        spawn.y += 0.45;
        void this.spawnProjectile('green', kart.id, null, spawn, dir.clone().multiplyScalar(48), kart.currentEdge);
        if (kart.isPlayer) void this.audio.playSfx(51201, 0.85);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 51201, volume: 0.85 });
        consume();
        break;
      }

      case 'TORTOISE_RED':
      case 'TORTOISE_RED_THREE': {
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: throwForward !== false });
        if (throwForward === false) {
          const dir = fwd.clone().negate();
          const spawn = kart.pos.clone().addScaledVector(dir, 2.0);
          spawn.y += 0.45;
          void this.spawnProjectile('red', kart.id, null, spawn, dir.multiplyScalar(46), kart.currentEdge);
        } else {
          const target = this.findRedTarget(kart.id, kart.totalProgress, allKarts);
          const spawn = kart.pos.clone().addScaledVector(fwd, 2.0);
          spawn.y += 0.45;
          void this.spawnProjectile('red', kart.id, target ? target.id : null, spawn, fwd.clone().multiplyScalar(50), kart.currentEdge);
        }
        if (kart.isPlayer) void this.audio.playSfx(51203, 0.85);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 51203, volume: 0.85 });
        consume();
        break;
      }

      case 'TORTOISE_BLUE': {
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: true });
        const first = this.findBlueTarget(kart.id, allKarts);
        const spawn = kart.pos.clone().addScaledVector(fwd, 2.2);
        spawn.y += 1.2;
        void this.spawnProjectile('blue', kart.id, first ? first.id : null, spawn, fwd.clone().multiplyScalar(62), kart.currentEdge);
        if (kart.isPlayer) void this.audio.playSfx(51601, 0.9);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 51601, volume: 0.9 });
        consume();
        break;
      }

      case 'BOMB': {
        const isFwd = throwForward ?? true;
        this.onEffect?.({ kind: 'driver_throw', kartId: kart.id, forward: isFwd });
        const dir = isFwd ? fwd : fwd.clone().negate();
        const spawn = kart.pos.clone().addScaledVector(dir, 2.2);
        spawn.y += 0.95;
        const vel = isFwd
          ? dir.clone().multiplyScalar(Math.max(26, kart.forwardSpeed + 18))
          : dir.clone().multiplyScalar(6.5);
        vel.y = isFwd ? 9.0 : 5.0;
        void this.spawnProjectile('bomb', kart.id, null, spawn, vel, kart.currentEdge);
        if (kart.isPlayer) void this.audio.playSfx(51603, 0.85);
        this.onEffect?.({ kind: 'sfx', kartId: kart.id, sfxId: 51603, volume: 0.85 });
        consume();
        break;
      }
    }
  }

  private async spawnHazard(
    kind: 'banana' | 'cheat_box',
    ownerId: number,
    pos: THREE.Vector3,
    forcedUid?: number,
    vel?: THREE.Vector3,
  ): Promise<void> {
    const uid = forcedUid ?? this.nextUid++;
    const epoch = this.resetEpoch;
    const file = kind === 'banana' ? 'prop_banana' : 'prop_cheat_box';
    let model: THREE.Group;
    try {
      model = await this.loader.loadPropClone(file);
    } finally {
      if (forcedUid !== undefined && this.disposed) this.pendingHazardUids.delete(uid);
    }
    const stillPending = forcedUid === undefined || this.pendingHazardUids.delete(uid);
    if (this.disposed || epoch !== this.resetEpoch || !stillPending) return;
    model.scale.setScalar(kind === 'banana' ? 1.1 : 1.05);
    const ownedMaterials: THREE.Material[] = [];
    if (kind === 'cheat_box') {
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const tinted = mats.map((raw) => {
            let shared = this.cheatBoxMaterials.get(raw);
            if (!shared) {
              shared = raw.clone() as THREE.MeshStandardMaterial;
              if ('emissive' in shared && shared.emissive) {
                shared.emissive.setHex(0x8a1122);
                shared.emissiveIntensity = 0.28;
              }
              this.cheatBoxMaterials.set(raw, shared);
            }
            return shared;
          });
          m.material = tinted.length === 1 ? tinted[0] : tinted;
        }
      });
      if (!this.cheatQMat) {
        this.cheatQMat = new THREE.SpriteMaterial({
          map: this.getCheatQuestionTexture(),
          transparent: true,
          depthWrite: false,
        });
      }
      const cheatSprite = new THREE.Sprite(this.cheatQMat);
      cheatSprite.scale.set(0.9, 0.9, 0.9);
      model.add(cheatSprite);
    }
    let metrics = this.hazardMetrics.get(kind);
    if (!metrics) {
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      metrics = {
        cx: center.x,
        cy: center.y,
        cz: center.z,
        groundClearance: size.y * 0.5 + 0.08,
        radius: Math.max(size.x, size.z) * 0.5,
      };
      this.hazardMetrics.set(kind, metrics);
    }
    model.position.x -= metrics.cx;
    model.position.y -= metrics.cy;
    model.position.z -= metrics.cz;
    const mesh = new THREE.Group();
    mesh.add(model);
    if (kind === 'banana') {
      const sh = new THREE.Mesh(this.bananaShadowGeo, this.bananaShadowMat);
      sh.position.y = -metrics.groundClearance + 0.04;
      mesh.add(sh);
    }
    mesh.position.copy(pos);
    this.group.add(mesh);
    this.hazards.push({
      groundClearance: metrics.groundClearance,
      radius: metrics.radius,
      settled: forcedUid !== undefined,
      uid,
      kind,
      ownerId,
      pos: pos.clone(),
      vel: vel ? vel.clone() : undefined,
      mesh,
      ttl: 28,
      graceTimer: 0.45,
      ownedMaterials: ownedMaterials.length > 0 ? ownedMaterials : undefined,
    });
  }

  private async spawnProjectile(
    kind: 'green' | 'red' | 'blue' | 'bomb',
    ownerId: number,
    targetId: number | null,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    edgeIndex: number,
    forcedUid?: number,
    fuse?: number,
  ): Promise<void> {
    const uid = forcedUid ?? this.nextUid++;
    const epoch = this.resetEpoch;
    const fileMap = {
      green: 'prop_green_tortoise',
      red: 'prop_red_tortoise',
      blue: 'prop_blue_tortoise',
      bomb: 'prop_bomb',
    } as const;
    let mesh: THREE.Group;
    try {
      mesh = await this.loader.loadPropClone(fileMap[kind]);
    } finally {
      if (forcedUid !== undefined && this.disposed) this.pendingProjUids.delete(uid);
    }
    const stillPending = forcedUid === undefined || this.pendingProjUids.delete(uid);
    if (this.disposed || epoch !== this.resetEpoch || !stillPending) return;
    mesh.position.copy(pos);
    mesh.scale.setScalar(kind === 'blue' ? 1.25 : 1.05);
    let ring: THREE.Mesh | undefined;
    let fuseSpark: THREE.Mesh | undefined;
    if (kind === 'bomb') {
      fuseSpark = new THREE.Mesh(this.fuseGeo, this.fuseMat);
      fuseSpark.position.set(0, 0.78, -0.18);
      mesh.add(fuseSpark);
    } else {
      const ringMat = kind === 'blue' ? this.blueRingMat : kind === 'red' ? this.redRingMat : this.greenRingMat;
      ring = new THREE.Mesh(this.shellRingGeo, ringMat);
      ring.position.y = 0.14;
      mesh.add(ring);
    }
    this.group.add(mesh);
    this.projectiles.push({
      uid,
      kind,
      ownerId,
      targetId,
      pos: pos.clone(),
      vel: vel.clone(),
      mesh,
      ring,
      fuseSpark,
      bouncesLeft: kind === 'green' ? 5 : 0,
      ttl: kind === 'bomb' ? fuse ?? 1.7 : 9.0,
      graceTimer: 0.25,
      edgeIndex,
    });
  }

  private animateBox(box: ItemBox, elapsed: number, dt: number, camX?: number, camZ?: number): void {
    if (camX !== undefined && camZ !== undefined && !box.appear) {
      const dx = box.pos.x - camX;
      const dz = box.pos.z - camZ;
      if (dx * dx + dz * dz > 95 * 95) return;
    }
    box.mesh.rotation.y = elapsed * 2.1 + box.pos.x * 0.15;
    box.mesh.position.y = box.pos.y + Math.sin(elapsed * 3.0 + box.pos.x) * 0.13;
    if (box.halo) {
      const pulse = 1.65 + Math.sin(elapsed * 4.5 + box.pos.z * 0.2) * 0.2;
      box.halo.scale.set(pulse, pulse, pulse);
    }
    if (box.appear) {
      box.appear = Math.max(0, box.appear - dt);
      box.mesh.scale.setScalar(0.96 * (1 - 0.19 * (box.appear / .22) ** 2));
    }
    box.mesh.updateMatrix();
  }

  private showWarning(projectile: Projectile, karts: readonly KartEntity[], collision: TrackCollision, elapsed: number): void {
    const target = projectile.kind === 'blue' ? karts.find(kart => kart.id === projectile.targetId && !kart.finished) : undefined;
    const anchor = target && target.pos.distanceToSquared(projectile.pos) < 38 ** 2 ? target.pos :
      projectile.kind === 'bomb' && projectile.ttl < 0.82 ? projectile.pos : undefined;
    if (!anchor) { if (projectile.warning) projectile.warning.visible = false; return; }
    const floor = collision.raycastGround(anchor.x, anchor.y + 0.35, anchor.z, 7);
    if (!floor.hit || (floor.surface !== 'road' && floor.surface !== 'boost' && floor.surface !== 'offroad')) {
      if (projectile.warning) projectile.warning.visible = false;
      return;
    }
    if (!projectile.warning) {
      projectile.warning = new THREE.Mesh(this.warningGeo, projectile.kind === 'blue' ? this.warningBlue : this.warningOrange);
      this.group.add(projectile.warning);
    }
    projectile.warning.position.set(anchor.x, floor.y + 0.10, anchor.z);
    projectile.warning.scale.setScalar((projectile.kind === 'blue' ? 2.45 : 3.4) * (1 + Math.sin(elapsed * 28) * .10));
    projectile.warning.visible = true;
  }

  private removeHazard(hazard: WorldHazard): void {
    this.group.remove(hazard.mesh);
    if (hazard.ownedMaterials) {
      for (const m of hazard.ownedMaterials) m.dispose();
    }
  }

  private removeProjectile(projectile: Projectile): void {
    projectile.warning?.removeFromParent();
    projectile.mesh.removeFromParent();
  }

  update(dt: number, elapsed: number, karts: KartEntity[], collision: TrackCollision, graph: RaceGraph): void {
    if (this.quakeAftershockTimer > 0) {
      this.quakeAftershockTimer = Math.max(0, this.quakeAftershockTimer - dt);
      if (this.quakeAftershockTimer === 0) {
        void this.audio.playSfx(52803, 0.78);
      }
    }
    if (this.rouletteAudioRemaining > 0) {
      this.rouletteAudioRemaining = Math.max(0, this.rouletteAudioRemaining - dt);
      if (!this.rouletteAudio && this.rouletteAudioRemaining <= this.rouletteAudioSoundDuration && this.rouletteAudioRemaining > 0) {
        this.rouletteAudio = new AbortController();
        void this.audio.playSfx(this.rouletteAudioCue, 0.78, 1, {
          offset: this.rouletteAudioSoundDuration - this.rouletteAudioRemaining,
          signal: this.rouletteAudio.signal,
        });
      }
    }
    const focusKart = karts.find((k) => k.isPlayer) ?? karts[0];
    const camX = focusKart?.pos.x;
    const camZ = focusKart?.pos.z;
    const emitTrail = Math.floor(elapsed * 20) !== Math.floor((elapsed - dt) * 20);
    if (this.isGuestMode) {
      for (const box of this.boxes) {
        if (!box.active) continue;
        this.animateBox(box, elapsed, dt, camX, camZ);
      }
      for (const k of karts) {
        this.syncDragVisual(k);
        this.syncOrbitVisuals(k, elapsed);
        const dv = this.dragVisuals.get(k.id);
        if (dv && dv.kind === 'green_shell') {
          dv.mesh.rotation.y += 5 * dt;
        }
        k.goldenMushroomTimer = Math.max(0, k.goldenMushroomTimer - dt);
        if (k.rouletteTimer > 0) {
          k.rouletteTimer -= dt;
          if (Math.random() < 0.35) {
            k.rouletteDisplayProp = ALL_ROULETTE_PROPS[Math.floor(Math.random() * ALL_ROULETTE_PROPS.length)];
          }
          if (k.rouletteTimer <= 0) {
            k.rouletteTimer = 0;
            k.rouletteDisplayProp = k.heldProp;
          }
        }
      }
      for (const h of this.hazards) {
        if (h.kind === 'cheat_box') h.mesh.rotation.y += 2.2 * dt;
      }
      for (const pr of this.projectiles) {
        pr.ttl -= dt;
        if (pr.kind === 'bomb') {
          pr.vel.y -= 22 * dt;
          pr.pos.addScaledVector(pr.vel, dt);
          const gh = collision.raycastGround(pr.pos.x, pr.pos.y + 0.6, pr.pos.z, 12, 1.65, this.scratchGroundHit);
          if (gh.hit && pr.pos.y <= gh.y + 0.42) {
            pr.pos.y = gh.y + 0.42;
            pr.vel.y = Math.abs(pr.vel.y) * 0.48;
            pr.vel.x *= 0.76;
            pr.vel.z *= 0.76;
          }
          if (pr.ttl < 0.65) {
            pr.mesh.scale.setScalar(1.05 + 0.22 * Math.abs(Math.sin(Math.max(0, pr.ttl) * 26)));
          }
        } else {
          pr.pos.addScaledVector(pr.vel, dt);
        }
        pr.mesh.position.lerp(pr.pos, Math.min(1, 20 * dt));
        pr.mesh.rotation.y += 9 * dt;
        if (emitTrail) this.vfx.emitProjectileTrail(pr.mesh.position, pr.vel, pr.kind);
        if (emitTrail) this.showWarning(pr, karts, collision, elapsed);
      }
      return;
    }

    // 1. Update Item Boxes & pickups
    const pickupRadius = 2.55;
    for (const box of this.boxes) {
      if (!box.active) {
        box.respawnTimer -= dt;
        if (box.respawnTimer <= 0) {
          box.active = true;
          box.mesh.visible = true;
          box.appear = .22;
          this.vfx.emitItemFeedback(box.pos, 'pickup');
        }
        continue;
      }
      this.animateBox(box, elapsed, dt, camX, camZ);

      for (const k of karts) {
        if (k.finished || k.heldProp !== 'NONE' || k.rouletteTimer > 0) continue;
        const x = k.prevPos.x - box.pos.x;
        const y = k.prevPos.y - box.pos.y;
        const z = k.prevPos.z - box.pos.z;
        const dx = k.pos.x - k.prevPos.x;
        const dy = k.pos.y - k.prevPos.y;
        const dz = k.pos.z - k.prevPos.z;
        if (Math.abs(x + dx * 0.5) >= pickupRadius + Math.abs(dx) * 0.5 ||
          Math.abs(z + dz * 0.5) >= pickupRadius + Math.abs(dz) * 0.5) continue;
        const halfHeight = 2.6;
        if (Math.min(y, y + dy) >= halfHeight || Math.max(y, y + dy) <= -halfHeight) continue;
        const closer = -(x * dx + z * dz) / (dx * dx + dz * dz || 1);
        const low = dy === 0 ? 0 : (Math.sign(dy) * -halfHeight - y) / dy;
        const high = dy === 0 ? 1 : (Math.sign(dy) * halfHeight - y) / dy;
        const t = THREE.MathUtils.clamp(closer, Math.max(0, low), Math.min(1, high));
        if ((x + t * dx) ** 2 + (z + t * dz) ** 2 < pickupRadius ** 2) {
          box.active = false;
          box.mesh.visible = false;
          box.respawnTimer = this.crazyItems ? 2.0 : 4.0;
          if (k.heldProp === 'NONE' && k.rouletteTimer <= 0) {
            const rolled = this.rollProp(k.rank);
            k.heldProp = rolled;
            k.heldCount = this.initialCount(rolled);
            k.rouletteTimer = this.rouletteDuration();
            k.rouletteDisplayProp = ALL_ROULETTE_PROPS[Math.floor(Math.random() * ALL_ROULETTE_PROPS.length)];
            if (k.isPlayer) {
              this.queueRouletteSound();
            }
            this.onEffect?.({ kind: 'pickup_sfx', kartId: k.id, stage: 'roll' });
          }
          break;
        }
      }
    }

    // Tick roulette animations, trailing drag visuals & Golden Mushroom expiry
    for (const k of karts) {
      this.syncDragVisual(k);
      this.syncOrbitVisuals(k, elapsed);
      const dv = this.dragVisuals.get(k.id);
      if (dv && dv.kind === 'green_shell') {
        dv.mesh.rotation.y += 5 * dt;
      }
      if (k.rouletteTimer > 0) {
        k.rouletteTimer -= dt;
        if (Math.random() < 0.35) {
          k.rouletteDisplayProp = ALL_ROULETTE_PROPS[Math.floor(Math.random() * ALL_ROULETTE_PROPS.length)];
        }
        if (k.rouletteTimer <= 0) {
          k.rouletteTimer = 0;
          k.rouletteDisplayProp = k.heldProp;
          if (k.isPlayer) {
            this.finishRouletteSound();
            if (k.heldProp === 'TORTOISE_GREEN_THREE' || k.heldProp === 'TORTOISE_RED_THREE') {
              void this.audio.playSfx(51301, 0.52);
            }
          }
          this.onEffect?.({ kind: 'pickup_sfx', kartId: k.id, stage: 'done' });
        }
      }
      if (k.goldenMushroomTimer > 0) {
        k.goldenMushroomTimer = Math.max(0, k.goldenMushroomTimer - dt);
        if (k.goldenMushroomTimer === 0 && k.heldProp === 'MUSHROOM_GOLDERN') {
          k.heldProp = 'NONE';
          k.heldCount = 0;
        }
      }
    }

    // 2. Update Hazards
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      const previousHazard = h.mesh.position;
      const previousX = previousHazard.x, previousY = previousHazard.y, previousZ = previousHazard.z;
      h.ttl -= dt;
      if (h.graceTimer > 0) h.graceTimer -= dt;
      if (!h.settled) {
        if (h.vel) {
          h.vel.y -= 24 * dt;
          h.pos.addScaledVector(h.vel, dt);
          collision.resolveWalls(h.pos, h.vel, 0.65);
        }
        const gh = h.vel
          ? collision.raycastGround(h.pos.x, h.pos.y + 0.55, h.pos.z, 12, 1.65, this.scratchGroundHit)
          : collision.raycastRoadColumn(h.pos.x, h.pos.z, h.pos.y, this.scratchGroundHit);
        if (gh.hit && (!h.vel || (h.vel.y <= 0 && h.pos.y <= gh.y + h.groundClearance))) {
          if (gh.surface === 'death' || gh.surface === 'water_deep') h.ttl = 0;
          else {
            h.pos.y = gh.y + h.groundClearance;
            h.settled = true;
            if (h.vel) h.bounceTimer = 0.24;
            h.vel = undefined;
          }
        } else if (!h.vel || h.pos.y < collision.worldBounds.min.y) h.ttl = 0;
        h.mesh.position.copy(h.pos);
      }
      if (h.bounceTimer && h.bounceTimer > 0) {
        h.bounceTimer = Math.max(0, h.bounceTimer - dt);
        const p = h.bounceTimer / 0.24;
        const squash = 1 - 0.28 * Math.sin(p * Math.PI);
        h.mesh.scale.set(1 + (1 - squash) * 0.5, squash, 1 + (1 - squash) * 0.5);
      } else if (h.bounceTimer === 0) {
        h.bounceTimer = undefined;
        h.mesh.scale.set(1, 1, 1);
      }
      if (h.kind === 'cheat_box') {
        h.mesh.rotation.y += 2.6 * dt;
        const p = 1 + Math.sin(elapsed * 6 + h.uid) * 0.06;
        h.mesh.scale.setScalar(p);
      }
      let remove = h.ttl <= 0;
      if (!remove) {
        for (const k of karts) {
          if (k.finished || k.invincibleTimer > 0 || k.respawnBlinkTimer > 0) continue;
          if (h.graceTimer > 0 && k.id === h.ownerId) continue;

          // Tail-drag shield blocks rear hazards
          if (k.draggingProp !== null) {
            const fwdX = Math.sin(k.yaw);
            const fwdZ = Math.cos(k.yaw);
            const dragX = k.pos.x - fwdX * 1.65;
            const dragZ = k.pos.z - fwdZ * 1.65;
            const ddx = h.pos.x - dragX;
            const ddz = h.pos.z - dragZ;
            const ddy = Math.abs(h.pos.y - k.pos.y);
            const isRear = (h.pos.x - k.pos.x) * fwdX + (h.pos.z - k.pos.z) * fwdZ < 0.25;
            if (ddy < 2.2 && (ddx * ddx + ddz * ddz < 3.6 || (isRear && k.pos.distanceToSquared(h.pos) < 3.6))) {
              k.draggingProp = null;
              this.clearDragVisual(k);
              k.heldCount = Math.max(0, k.heldCount - 1);
              if (k.heldCount <= 0) {
                k.heldProp = 'NONE';
                k.heldCount = 0;
              }
              this.vfx.spawnExplosion(h.pos);
              if (k.isPlayer) void this.audio.playSfx(51204, 0.7);
              this.onEffect?.({
                kind: 'explosion',
                x: h.pos.x,
                y: h.pos.y,
                z: h.pos.z,
                color: 0xffaa22,
                sfxId: 51204,
              });
              remove = true;
              break;
            }
          }

          // Sweep the relative motion between physics steps, including thrown boxes.
          const x = k.prevPos.x - previousX;
          const y = k.prevPos.y + 0.58 - previousY;
          const z = k.prevPos.z - previousZ;
          const dx = k.pos.x - h.pos.x - x;
          const dy = k.pos.y + 0.58 - h.pos.y - y;
          const dz = k.pos.z - h.pos.z - z;
          const t = THREE.MathUtils.clamp(-(x * dx + z * dz) / (dx * dx + dz * dz || 1), 0, 1);
          const radius = h.kind === 'cheat_box' ? 0.95 + Math.min(h.radius, 1.5) : 1.55;
          if (Math.hypot(x + t * dx, z + t * dz) < radius && Math.abs(y + t * dy) < h.groundClearance + 0.62) {
            this.creditHit(h.ownerId, k, h.kind === 'banana' ? 'BANANA' : 'CHEAT_BOX');
            if (h.kind === 'banana') {
              k.triggerSpinout(1.1);
              if (k.isPlayer) void this.audio.playSfx(51002, 0.85);
              this.vfx.spawnHitImpact(k.pos, 'banana');
              this.onEffect?.({
                kind: 'hit_spinout',
                kartId: k.id,
                duration: 1.1,
                sfxId: 51002,
                x: h.pos.x,
                y: h.pos.y,
                z: h.pos.z,
              });
            } else {
              k.triggerSpinout(1.25);
              if (k.isPlayer) void this.audio.playSfx(52601, 0.85);
              this.vfx.spawnHitImpact(k.pos, 'cheat_box');
              this.onEffect?.({
                kind: 'hit_spinout',
                kartId: k.id,
                duration: 1.25,
                sfxId: 52601,
                x: h.pos.x,
                y: h.pos.y,
                z: h.pos.z,
              });
            }
            this.vfx.spawnExplosion(h.pos, h.kind === 'banana' ? 0xffd838 : 0xff4538);
            remove = true;
            break;
          }
        }
      }
      if (remove) {
        this.removeHazard(h);
        this.hazards.splice(i, 1);
      }
    }

    // 3. Update Projectiles (substepped shells & wall-bouncing bomb)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.ttl -= dt;
      if (pr.graceTimer > 0) pr.graceTimer -= dt;
      const { x: previousX, z: previousZ } = pr.pos;

      if (pr.kind === 'bomb') {
        pr.vel.y -= 22 * dt;
        pr.pos.addScaledVector(pr.vel, dt);
        collision.resolveWalls(pr.pos, pr.vel, 0.75);
        const gh = collision.raycastGround(pr.pos.x, pr.pos.y + 0.6, pr.pos.z, 12, 1.65, this.scratchGroundHit);
        if (gh.hit && pr.pos.y <= gh.y + 0.42) {
          pr.pos.y = gh.y + 0.42;
          pr.vel.y = Math.abs(pr.vel.y) * 0.48;
          pr.vel.x *= 0.76;
          pr.vel.z *= 0.76;
        }
        if (pr.ttl < 0.72) {
          const pulse = 1.05 + 0.26 * Math.abs(Math.sin(pr.ttl * 28));
          pr.mesh.scale.setScalar(pulse);
        }
        if (pr.fuseSpark) {
          const flicker = 0.7 + 0.65 * Math.abs(Math.sin(elapsed * 42 + pr.uid));
          pr.fuseSpark.scale.setScalar(flicker);
        }
      } else if (pr.kind === 'blue') {
        for (let step = 0; step < 2; step++) {
          const hdt = dt * 0.5;
          this.guideShell(pr, karts, graph, collision, hdt);
          pr.pos.addScaledVector(pr.vel, hdt);
          const gh = collision.raycastGround(pr.pos.x, pr.pos.y + 2.5, pr.pos.z, 16, 1.65, this.scratchGroundHit);
          if (gh.hit) pr.pos.y = gh.y + 1.3;
        }
      } else {
        for (let step = 0; step < 2; step++) {
          const hdt = dt * 0.5;
          if (pr.kind === 'red') this.guideShell(pr, karts, graph, collision, hdt);
          pr.pos.addScaledVector(pr.vel, hdt);
          const gh = collision.raycastGround(pr.pos.x, pr.pos.y + 1.6, pr.pos.z, 10, 1.65, this.scratchGroundHit);
          if (gh.hit) pr.pos.y = gh.y + 0.45;
          const bounced = collision.resolveWalls(pr.pos, pr.vel, 0.6);
          if (bounced) {
            if (pr.kind === 'green' && pr.bouncesLeft > 0) {
              pr.bouncesLeft -= 1;
              const sp = Math.hypot(pr.vel.x, pr.vel.z) || 1;
              pr.vel.x = (pr.vel.x / sp) * 46;
              pr.vel.z = (pr.vel.z / sp) * 46;
            } else {
              pr.ttl = 0;
              break;
            }
          }
        }
      }

      pr.mesh.position.copy(pr.pos);
      pr.mesh.rotation.y += 9 * dt;
      if (pr.ring) {
        pr.ring.rotation.y -= 14 * dt;
        const ringPulse = 0.95 + Math.sin(elapsed * 18 + pr.uid) * 0.12;
        pr.ring.scale.setScalar(ringPulse);
      }
      if (emitTrail) this.vfx.emitProjectileTrail(pr.pos, pr.vel, pr.kind);
      if (emitTrail) this.showWarning(pr, karts, collision, elapsed);

      let explode = pr.ttl <= 0;
      const segX = pr.pos.x - previousX;
      const segZ = pr.pos.z - previousZ;
      const segLenSq = segX * segX + segZ * segZ;
      for (const k of karts) {
        if (k.finished || k.invincibleTimer > 0 || k.respawnBlinkTimer > 0) continue;
        if (pr.graceTimer > 0 && k.id === pr.ownerId) continue;
        if (Math.abs(k.pos.y - pr.pos.y) > 2.3) continue;
        const projT = segLenSq > 1e-6
          ? THREE.MathUtils.clamp(((k.pos.x - previousX) * segX + (k.pos.z - previousZ) * segZ) / segLenSq, 0, 1)
          : 1;
        const closestX = previousX + segX * projT;
        const closestZ = previousZ + segZ * projT;
        const hitDistSq = (k.pos.x - closestX) ** 2 + (k.pos.z - closestZ) ** 2;
        if (hitDistSq < 4.5) {
          const fwdX = Math.sin(k.yaw);
          const fwdZ = Math.cos(k.yaw);
          const dragX = k.pos.x - fwdX * 1.65;
          const dragZ = k.pos.z - fwdZ * 1.65;
          const isRear =
            (closestX - k.pos.x) * fwdX + (closestZ - k.pos.z) * fwdZ < 0.35 ||
            (closestX - dragX) ** 2 + (closestZ - dragZ) ** 2 < 2.9;
          if ((pr.kind === 'green' || pr.kind === 'red') && k.draggingProp !== null && isRear) {
            if (pr.kind === 'red' && k.draggingProp === 'banana' && !k.finished && pr.ownerId !== k.id) {
              this.onEffect?.({ kind: 'banana_block_credit', kartId: k.id });
            }
            k.draggingProp = null;
            this.clearDragVisual(k);
            k.heldCount = Math.max(0, k.heldCount - 1);
            if (k.heldCount <= 0) {
              k.heldProp = 'NONE';
              k.heldCount = 0;
            }
            this.vfx.spawnExplosion(pr.pos);
            if (k.isPlayer) void this.audio.playSfx(51204, 0.75);
            this.onEffect?.({
              kind: 'explosion',
              x: pr.pos.x,
              y: pr.pos.y,
              z: pr.pos.z,
              color: 0xffaa22,
              sfxId: 51204,
            });
            explode = true;
            pr.ttl = -1;
            break;
          }
          if (pr.kind === 'blue' || pr.kind === 'bomb') {
            explode = true;
          } else {
            this.creditHit(pr.ownerId, k, pr.kind === 'green' ? 'TORTOISE_GREEN' : 'TORTOISE_RED');
            k.triggerSpinout(1.25);
            if (k.isPlayer) void this.audio.playSfx(51202, 0.85);
            const hitColor = pr.kind === 'green' ? 0x44f06b : 0xff4526;
            this.vfx.spawnHitImpact(k.pos, pr.kind === 'green' ? 'shell_green' : 'shell_red');
            this.vfx.spawnExplosion(pr.pos, hitColor);
            this.onEffect?.({
              kind: 'hit_spinout',
              kartId: k.id,
              duration: 1.25,
              sfxId: 51202,
              x: pr.pos.x,
              y: pr.pos.y,
              z: pr.pos.z,
            });
            explode = true;
            pr.ttl = -1; // mark already handled
          }
          break;
        }
      }

      if (explode) {
        if (pr.kind === 'blue' || pr.kind === 'bomb') {
          const rad = pr.kind === 'blue' ? 9.5 : 8.0;
          for (const k of karts) {
            if (k.finished || k.invincibleTimer > 0 || k.respawnBlinkTimer > 0) continue;
            if ((k.pos.x - pr.pos.x) ** 2 + (k.pos.z - pr.pos.z) ** 2 <= rad ** 2 && Math.abs(k.pos.y - pr.pos.y) <= 4.0) {
              this.creditHit(pr.ownerId, k, pr.kind === 'blue' ? 'TORTOISE_BLUE' : 'BOMB');
              k.triggerLaunch(1.4, 12.0);
              this.onEffect?.({
                kind: 'hit_launch',
                kartId: k.id,
                duration: 1.4,
                vy: 12.0,
                sfxId: 51602,
              });
            }
          }
          const col = pr.kind === 'blue' ? 0x2a8cff : 0xff5a1f;
          this.vfx.spawnExplosion(pr.pos, col);
          void this.audio.playSfx(51602, 0.9);
          this.onEffect?.({
            kind: 'explosion',
            x: pr.pos.x,
            y: pr.pos.y,
            z: pr.pos.z,
            color: col,
            sfxId: 51602,
          });
        }
        this.removeProjectile(pr);
        this.projectiles.splice(i, 1);
      }
    }
  }

  public getNetSnapshot(): NetItemSnapshot {
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const inactiveBoxIndices: number[] = [];
    for (let i = 0; i < this.boxes.length; i++) {
      if (!this.boxes[i].active) inactiveBoxIndices.push(i);
    }
    return {
      inactiveBoxIndices,
      hazards: this.hazards.map((h) => ({
        uid: h.uid,
        kind: h.kind,
        x: r2(h.pos.x),
        y: r2(h.pos.y),
        z: r2(h.pos.z),
      })),
      projectiles: this.projectiles.map((p) => ({
        uid: p.uid,
        ownerId: p.ownerId,
        targetId: p.targetId ?? undefined,
        kind: p.kind,
        x: r2(p.pos.x),
        y: r2(p.pos.y),
        z: r2(p.pos.z),
        vx: r2(p.vel.x),
        vy: r2(p.vel.y),
        vz: r2(p.vel.z),
        fuse: p.kind === 'bomb' ? r2(p.ttl) : undefined,
      })),
    };
  }

  public applyNetSnapshot(snap: NetItemSnapshot): void {
    const inactive = new Set(snap.inactiveBoxIndices);
    for (let i = 0; i < this.boxes.length; i++) {
      const active = !inactive.has(i);
      if (active && !this.boxes[i].active) {
        this.boxes[i].appear = .22;
        this.vfx.emitItemFeedback(this.boxes[i].pos, 'pickup');
      }
      this.boxes[i].active = active;
      this.boxes[i].mesh.visible = active;
    }

    const hMap = new Map(snap.hazards.map((h) => [h.uid, h]));
    for (const uid of this.pendingHazardUids) {
      if (!hMap.has(uid)) this.pendingHazardUids.delete(uid);
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      const next = hMap.get(h.uid);
      if (!next) {
        this.removeHazard(h);
        this.hazards.splice(i, 1);
      } else {
        h.pos.set(next.x, next.y, next.z);
        h.mesh.position.copy(h.pos);
        hMap.delete(h.uid);
      }
    }
    for (const h of hMap.values()) {
      if (!this.pendingHazardUids.has(h.uid)) {
        this.pendingHazardUids.add(h.uid);
        void this.spawnHazard(h.kind, -1, new THREE.Vector3(h.x, h.y, h.z), h.uid);
      }
    }

    const pMap = new Map(snap.projectiles.map((p) => [p.uid, p]));
    for (const uid of this.pendingProjUids) {
      if (!pMap.has(uid)) this.pendingProjUids.delete(uid);
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const next = pMap.get(p.uid);
      if (!next) {
        this.removeProjectile(p);
        this.projectiles.splice(i, 1);
      } else {
        p.pos.set(next.x, next.y, next.z);
        p.vel.set(next.vx, next.vy, next.vz);
        p.targetId = next.targetId ?? null;
        if (next.fuse !== undefined) p.ttl = next.fuse;
        pMap.delete(p.uid);
      }
    }
    for (const p of pMap.values()) {
      if (!this.pendingProjUids.has(p.uid)) {
        this.pendingProjUids.add(p.uid);
        void this.spawnProjectile(
          p.kind,
          p.ownerId ?? -1,
          p.targetId ?? null,
          new THREE.Vector3(p.x, p.y, p.z),
          new THREE.Vector3(p.vx, p.vy, p.vz),
          0,
          p.uid,
          p.fuse,
        );
      }
    }
  }

  public fillActiveItemBoxPositions(out: Array<{ x: number; z: number; active: boolean }>): void {
    const count = this.boxes.length;
    while (out.length < count) out.push({ x: 0, z: 0, active: false });
    out.length = count;
    for (let i = 0; i < count; i++) {
      const box = this.boxes[i];
      const entry = out[i];
      entry.x = box.pos.x;
      entry.z = box.pos.z;
      entry.active = box.active;
    }
  }

  public getActiveItemBoxPositions(): Array<{ x: number; z: number; active: boolean }> {
    return this.boxes.map((b) => ({ x: b.pos.x, z: b.pos.z, active: b.active }));
  }

  public fillActiveBlueShellPositions(out: Array<{ x: number; z: number }>): void {
    let writeIdx = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.kind !== 'blue') continue;
      if (writeIdx < out.length) {
        out[writeIdx].x = p.pos.x;
        out[writeIdx].z = p.pos.z;
      } else {
        out.push({ x: p.pos.x, z: p.pos.z });
      }
      writeIdx++;
    }
    out.length = writeIdx;
  }

  public getActiveBlueShellPositions(): Array<{ x: number; z: number }> {
    const out: Array<{ x: number; z: number }> = [];
    this.fillActiveBlueShellPositions(out);
    return out;
  }

  public getIncomingShellWarning(
    kartId: number,
    kartPos: THREE.Vector3,
  ): { kind: 'red' | 'blue'; distance: number } | null {
    let bestKind: 'red' | 'blue' | null = null;
    let bestDist = 45;
    for (const p of this.projectiles) {
      if (p.kind !== 'red' && p.kind !== 'blue') continue;
      if (p.ownerId === kartId) continue;
      if (p.targetId !== null && p.targetId !== kartId) continue;
      const dx = kartPos.x - p.pos.x;
      const dy = kartPos.y - p.pos.y;
      const dz = kartPos.z - p.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= bestDist) continue;
      if (p.kind === 'red' && p.targetId === null) {
        // Untargeted red shells only warn players in their path.
        const approaching = p.vel.x * dx + p.vel.z * dz > 0;
        if (!approaching) continue;
      }
      bestDist = dist;
      bestKind = p.kind;
    }
    return bestKind ? { kind: bestKind, distance: bestDist } : null;
  }

  public getActiveHazards(): Array<{ x: number; z: number; kind: string }> {
    const out: Array<{ x: number; z: number; kind: string }> = [];
    for (const h of this.hazards) {
      out.push({ x: h.pos.x, z: h.pos.z, kind: h.kind });
    }
    for (const p of this.projectiles) {
      if (p.kind === 'bomb') {
        out.push({ x: p.pos.x, z: p.pos.z, kind: 'bomb' });
      }
    }
    return out;
  }

  public reset(): void {
    this.quakeAftershockTimer = 0;
    this.pauseRouletteSound();
    this.rouletteAudioRemaining = 0;
    this.resetEpoch += 1;
    this.nextUid = 1;

    for (const h of this.hazards) {
      this.removeHazard(h);
    }
    this.hazards = [];
    this.pendingHazardUids.clear();

    for (const pr of this.projectiles) {
      this.removeProjectile(pr);
    }
    this.projectiles = [];
    this.pendingProjUids.clear();

    for (const box of this.boxes) {
      box.active = true;
      box.respawnTimer = 0;
      box.appear = 0;
      box.mesh.scale.setScalar(0.96);
      box.mesh.visible = true;
    }

    for (const dv of this.dragVisuals.values()) {
      dv.ownerRoot.remove(dv.mesh);
    }
    this.dragVisuals.clear();
    this.pendingDragKarts.clear();
    for (const ov of this.orbitVisuals.values()) {
      ov.ownerRoot.remove(ov.group);
    }
    this.orbitVisuals.clear();
    this.pendingOrbitKarts.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    for (const box of this.boxes) {
      this.group.remove(box.mesh);
    }
    this.boxes = [];
    this.qMat?.dispose();
    this.qMat = null;
    this.questionTex?.dispose();
    this.questionTex = null;
    this.boxHaloMat?.dispose();
    this.boxHaloMat = null;
    this.boxHaloTex?.dispose();
    this.boxHaloTex = null;
    this.cheatQMat?.dispose();
    this.cheatQMat = null;
    this.cheatQTex?.dispose();
    this.cheatQTex = null;
    this.shellRingGeo.dispose();
    this.greenRingMat.dispose();
    this.redRingMat.dispose();
    this.blueRingMat.dispose();
    this.fuseGeo.dispose();
    this.fuseMat.dispose();
    this.bananaShadowGeo.dispose();
    this.bananaShadowMat.dispose();
    this.warningGeo.dispose();
    this.warningOrange.dispose();
    this.warningBlue.dispose();
    for (const mat of this.cheatBoxMaterials.values()) mat.dispose();
    this.cheatBoxMaterials.clear();
    this.hazardMetrics.clear();
    this.group.parent?.remove(this.group);
  }
}
/*! nk-origin:NyxKy */
