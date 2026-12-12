// @origin NyxKy
import { CHAPTER_CONFIG_PATH, GAME_CONFIG_PATH, TRACK_DATA_VERSION, TRACK_LAYOUT_VERSIONS } from './TrackDataVersion';
import { addVisibleMushroomCaps } from './MushroomCollision';
import { alignFlatBoostPads, placeReversePads } from './ReversePads';
import { paintVolcanoStrips, placeMushroomReverseLaunches, placeSkyReverseLaunches, ensureReverseTrackPassable, configureSkySmileyBalls, installFarmLogWalls, installFarmLogDeckWalls, installReverseFarmLogApproach, installFactoryContainerDeck, configureCourseJumps, restoreCourseCannons, guidePirateDeckBoost, settleReversePads, installLaunchBeacons } from './TrackGapPads';
import { installSolidAlignedRamps, installProceduralTrackRamps } from './TrackRamps';
import { installTrackCreatures } from './TrackCreatureAssets';
import { installManorSandCollision } from './ManorSandCollision';
import { applyTrackPlacementLayout, parseTrackPlacementLayout, stripLegacyTrackParts, trackPlacementView, type TrackPlacementLayout } from './TrackPlacementLayout';
import { cacheTrackMeshSources, makePlacementModel } from './TrackPlacementModels';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { DriverAnimator } from '../game/DriverAnimator';
import { bayTrack } from './BayTrack';
import { reverseTrackMeta } from '../game/RaceGraph';
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

THREE.Mesh.prototype.raycast = acceleratedRaycast;
import {
  baseTrackKey,
  normalizeLivery,
} from '../types';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  AssembledKart,
  CarInfo,
  ChapterArcConfig,
  ChapterLevelConfig,
  GameConfig,
  MaterialColorBackup,
  TrackMeta,
} from '../types';

export type { AssembledKart, CarInfo, MaterialColorBackup };

export interface AnimatedUvMat {
  map: THREE.Texture;
  speedX: number;
  speedY: number;
}

export interface LoadedTrack {
  meta: TrackMeta;
  visualScene: THREE.Group;
  collisionScene: THREE.Group;
  skyboxTex: THREE.CubeTexture | null;
  animatedMats: AnimatedUvMat[];
  mirrored?: boolean;
  transient?: boolean;
  bvhReady?: boolean;
  layoutDigest?: string;
}

const MAX_CACHED_TRACKS = 2;

async function fetchAsset<T>(url: string, read: (response: Response) => Promise<T>, cache?: RequestCache): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(url, { cache, signal: controller.signal });
    if (!response.ok) throw new Error(`Asset request failed (${response.status}): ${url}`);
    // Keep the timeout active while downloading the response body.
    return await read(response);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export class AssetLoader {
  constructor(private readonly assetBase = new URL('.', document.baseURI)) {}

  private asset(path: string): string {
    return new URL(path, this.assetBase).href;
  }
  private gltfLoader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();
  private cubeLoader = new THREE.CubeTextureLoader();

  public config!: GameConfig;
  public audioManifest: Record<string, string> = {};
  public chapters: ChapterLevelConfig[] = [];
  public chapterArcs: ChapterArcConfig[] = [];

  private kartCache = new Map<string, Promise<GLTF>>();
  private charCache = new Map<string, Promise<GLTF>>();
  private propCache = new Map<string, Promise<GLTF>>();
  private placementModels = new Map<string, Promise<THREE.Group>>();
  private loadPlacementSource = cacheTrackMeshSources(
    url => this.loadGLTF(url),
    gltf => this.disposeObject3D(gltf.scene),
  );
  private trackCache = new Map<string, LoadedTrack>();
  private trackLoads = new Map<string, Promise<LoadedTrack>>();
  private raceTrackSources = new Map<string, Promise<{ meta: TrackMeta; layout?: TrackPlacementLayout; digest: string }>>();
  private sharedItemBoxMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private sharedPropMaterials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private textureCache = new Map<string, THREE.Texture>();
  private flameGeo: THREE.LatheGeometry | null = null;
  private maxAnisotropy = 4;

  public setMaxAnisotropy(n: number): void {
    this.maxAnisotropy = Math.max(1, n);
  }

  public preloadShowcaseAssets(charKey?: string, carKey?: string): void {
    if (charKey) void this.getCharGltf(charKey).catch(() => undefined);
    if (carKey) void this.getKartGltf(carKey).catch(() => undefined);
  }

  public getCars(): CarInfo[] {
    if (this.config?.cars && this.config.cars.length > 0) {
      return this.config.cars;
    }
    return (this.config?.characters ?? []).map((c) => ({
      id: c.carId,
      key: c.carKey,
      name: c.carName,
      stats: c.stats,
    }));
  }

  async init(): Promise<void> {
    const [config, audio, chapters] = await Promise.all([
      fetchAsset<GameConfig>(this.asset(GAME_CONFIG_PATH), res => res.json(), 'no-cache'),
      fetchAsset<Record<string, string>>(this.asset('assets/audio/manifest.json?v=4'), res => res.json()),
      fetchAsset<{ arcs?: ChapterArcConfig[]; chapters?: ChapterLevelConfig[] }>(
        this.asset(CHAPTER_CONFIG_PATH), res => res.json(),
      ).catch(() => null),
    ]);
    this.config = config;
    this.audioManifest = audio;
    if (chapters) {
      this.chapterArcs = chapters.arcs ?? [];
      this.chapters = chapters.chapters ?? [];
    }
  }

  private async loadGLTF(url: string): Promise<GLTF> {
    const asset = this.asset(url);
    const data = await fetchAsset(asset, res => res.arrayBuffer());
    const basePath = new URL('.', asset).href;
    return this.gltfLoader.parseAsync(data, basePath);
  }

  async loadPlacementModel(asset: string): Promise<THREE.Group> {
    let template = this.placementModels.get(asset);
    if (!template) {
      template = makePlacementModel(asset, this.loadPlacementSource).catch(error => {
        this.placementModels.delete(asset);
        throw error;
      });
      this.placementModels.set(asset, template);
    }
    return clone(await template) as THREE.Group;
  }

  getKartGltf(carKey: string): Promise<GLTF> {
    let request = this.kartCache.get(carKey);
    if (!request) {
      request = this.loadGLTF(`assets/models/karts/${carKey}.glb`).catch(error => {
        if (this.kartCache.get(carKey) === request) this.kartCache.delete(carKey);
        throw error;
      });
      this.kartCache.set(carKey, request);
    }
    return request;
  }

  getCharGltf(charKey: string): Promise<GLTF> {
    let request = this.charCache.get(charKey);
    if (!request) {
      request = this.loadGLTF(`assets/models/characters/${charKey}.glb?v=5`).catch(error => {
        if (this.charCache.get(charKey) === request) this.charCache.delete(charKey);
        throw error;
      });
      this.charCache.set(charKey, request);
    }
    return request;
  }

  getPropGltf(propFile: string): Promise<GLTF> {
    let request = this.propCache.get(propFile);
    if (!request) {
      request = this.loadGLTF(`assets/models/props/${propFile}.glb`).catch(error => {
        if (this.propCache.get(propFile) === request) this.propCache.delete(propFile);
        throw error;
      });
      this.propCache.set(propFile, request);
    }
    return request;
  }

  public getSharedItemBoxMaterial(sourceMat?: THREE.Material): THREE.MeshStandardMaterial {
    const cacheKey = sourceMat ? sourceMat.uuid : 'default';
    let shared = this.sharedItemBoxMaterials.get(cacheKey);
    if (shared) return shared;

    const cloned = sourceMat
      ? (sourceMat.clone() as THREE.MeshStandardMaterial)
      : new THREE.MeshStandardMaterial({ color: 0xffd54f });

    cloned.transparent = true;
    cloned.opacity = 0.88;
    cloned.roughness = 0.1;
    cloned.metalness = 0.28;
    if (cloned.map) {
      cloned.map.colorSpace = THREE.SRGBColorSpace;
      cloned.map.anisotropy = this.maxAnisotropy;
      cloned.emissive = new THREE.Color(0xffffff);
      cloned.emissiveMap = cloned.map;
      cloned.emissiveIntensity = 0.34;
    }
    cloned.needsUpdate = true;
    this.sharedItemBoxMaterials.set(cacheKey, cloned);
    return cloned;
  }

  public async createItemBoxMesh(): Promise<THREE.Group> {
    return this.loadPropClone('prop_box');
  }

  private getFlameGeometry(): THREE.LatheGeometry {
    if (!this.flameGeo) {
      const profile = [[0.10, 0], [0.18, .16], [.13, .52], [.06, .82], [0, 1.12]];
      this.flameGeo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 10);
      this.flameGeo.rotateX(-Math.PI / 2);
      const positions = this.flameGeo.attributes.position;
      const colors = new THREE.BufferAttribute(new Float32Array(positions.count * 4), 4);
      for (let i = 0; i < positions.count; i++) {
        const z = THREE.MathUtils.clamp(-positions.getZ(i) / 1.12, 0, 1);
        colors.setXYZW(i, 1, 1, 1, (1 - z) ** 1.45);
      }
      this.flameGeo.setAttribute('color', colors);
    }
    return this.flameGeo;
  }

  private createNormalizedMissileMesh(gltf: GLTF): THREE.Group {
    const wrapper = new THREE.Group();
    const clone = gltf.scene.clone(true);

    let bodyMesh: THREE.Mesh | null = null;
    let exhaustNode: THREE.Object3D | null = null;

    clone.traverse((obj) => {
      if (obj.name === 'erup_2') {
        exhaustNode = obj;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (obj.name === 'Bone04') {
          bodyMesh = mesh;
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const fixedMats = mats.map((raw) => {
          const m = raw.clone() as THREE.MeshStandardMaterial;
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.anisotropy = this.maxAnisotropy;
          }
          const nl = (m.name || '').toLowerCase();
          if (nl.includes('|additive')) {
            m.blending = THREE.AdditiveBlending;
            m.depthWrite = false;
            m.transparent = true;
          }
          return m;
        });
        mesh.material = Array.isArray(mesh.material) ? fixedMats : fixedMats[0];
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });

    if (bodyMesh) {
      const bm = bodyMesh as THREE.Mesh;
      bm.geometry = bm.geometry.clone();
      bm.userData.ownedGeometry = true;
      bm.geometry.computeBoundingBox();
      const bb = bm.geometry.boundingBox;
      if (bb) {
        const center = new THREE.Vector3();
        bb.getCenter(center);
        bm.geometry.translate(-center.x, -center.y, -center.z);
      }
      bm.position.set(0, 0, 0);
      bm.rotation.set(0, 0, 0);
      if (exhaustNode) {
        (exhaustNode as THREE.Object3D).position.set(0, 0, -2.4);
        (exhaustNode as THREE.Object3D).rotation.set(0, 0, 0);
      }
      wrapper.add(bm);
      wrapper.scale.setScalar(0.46);
      wrapper.position.set(0, 0.85, 0);
    } else {
      clone.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(clone);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.01);
        const s = 2.4 / maxDim;
        clone.position.set(-center.x * s, -center.y * s + 0.85, -center.z * s);
        clone.scale.setScalar(s);
      }
      wrapper.add(clone);
    }

    wrapper.visible = false;
    return wrapper;
  }

  private createCloudMesh(gltf: GLTF): THREE.Group {
    const clone = gltf.scene.clone(true);
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const raw of mats) {
          const m = raw as THREE.MeshStandardMaterial;
          if (m && m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.anisotropy = this.maxAnisotropy;
          }
        }
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });
    clone.visible = false;
    clone.position.set(0, 1.95, 0);
    clone.scale.setScalar(1.25);
    return clone;
  }

  async createAssembledKart(charId: number, carId?: number): Promise<AssembledKart>;
  async createAssembledKart(charKey: string, carKey: string): Promise<AssembledKart>;
  async createAssembledKart(
    charIdOrKey: number | string,
    carIdOrKey?: number | string,
  ): Promise<AssembledKart> {
    let charKey: string;
    let carKey: string;

    if (typeof charIdOrKey === 'number') {
      const charInfo =
        this.config?.characters?.find((c) => c.id === charIdOrKey) ??
        this.config?.characters?.[0];
      const cars = this.getCars();
      const targetCarId = typeof carIdOrKey === 'number' ? carIdOrKey : charInfo?.carId;
      const carInfo = cars.find((c) => c.id === targetCarId);
      charKey = charInfo?.key ?? 'momo';
      carKey = carInfo?.key ?? charInfo?.carKey ?? 'momocar01';
    } else {
      charKey = charIdOrKey;
      carKey = typeof carIdOrKey === 'string' ? carIdOrKey : 'momocar01';
    }

    const [kartGltf, charGltf, missileRes, cloudRes] = await Promise.all([
      this.getKartGltf(carKey),
      this.getCharGltf(charKey),
      this.getPropGltf('prop_missile').catch(() => null),
      this.getPropGltf('prop_thundercloud').catch(() => null),
    ]);

    const root = new THREE.Group();
    const chassisGroup = new THREE.Group();
    root.add(chassisGroup);

    const kartModel = kartGltf.scene.clone(true);
    chassisGroup.add(kartModel);
    kartModel.updateWorldMatrix(true, true);
    const bodyBounds = new THREE.Box3().setFromObject(kartModel, true);
    const bodyDepth = bodyBounds.max.z - bodyBounds.min.z;
    const cockpitNose = new THREE.Vector3(0, bodyBounds.min.y + 0.38, bodyBounds.max.z - bodyDepth * 0.18);
    const hoodRay = new THREE.Raycaster();
    for (const fraction of [0.85, 0.76, 0.66]) {
      const z = THREE.MathUtils.lerp(bodyBounds.min.z, bodyBounds.max.z, fraction);
      hoodRay.set(new THREE.Vector3(0, bodyBounds.max.y + 0.2, z), new THREE.Vector3(0, -1, 0));
      const surface = hoodRay.intersectObject(kartModel, true)[0];
      if (surface) {
        cockpitNose.copy(surface.point);
        break;
      }
    }
    const eyeZ = Math.max(bodyBounds.min.z + bodyDepth * 0.08, Math.min(-0.49, cockpitNose.z - 1.24));
    const eyeY = THREE.MathUtils.clamp(cockpitNose.y + (cockpitNose.z - eyeZ) * 0.56, 1.02, 1.85);
    const cockpitEye = new THREE.Vector3(0, eyeY, eyeZ);

    const frontWheels: THREE.Object3D[] = [];
    const rearWheels: THREE.Object3D[] = [];
    let steeringWheel: THREE.Object3D | null = null;
    let steeringWheelBaseQuat: THREE.Quaternion | null = null;
    let seatNode: THREE.Object3D | null = null;
    let tailL: THREE.Object3D | null = null;
    let tailR: THREE.Object3D | null = null;
    const bodyMeshes: THREE.Mesh[] = [];
    const matColors: MaterialColorBackup[] = [];

    kartModel.traverse((obj) => {
      const nl = obj.name.toLowerCase();
      if (nl === 'leftfront' || nl === 'rightfront') {
        obj.rotation.order = 'ZYX';
        frontWheels.push(obj);
      } else if (nl === 'leftback' || nl === 'rightback') {
        rearWheels.push(obj);
      } else if (nl === 'sw') {
        steeringWheel = obj;
        steeringWheelBaseQuat = obj.quaternion.clone();
      } else if (nl === 'seat') {
        seatNode = obj;
      } else if (nl === 'taill' && !tailL) {
        tailL = obj;
      } else if (nl === 'tailr' && !tailR) {
        tailR = obj;
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        bodyMeshes.push(mesh);
        this.fixKartMaterial(mesh, matColors);
      }
    });

    const driverGroup = new THREE.Group();
    driverGroup.name = 'kart-driver';
    const charModel = clone(charGltf.scene);
    charModel.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const isProxyDefault = mats.length > 0 && mats.every((m) => (m?.name || '').toLowerCase() === 'default' && !(m as THREE.MeshStandardMaterial).map);
        if (isProxyDefault) {
          mesh.visible = false;
          return;
        }
        bodyMeshes.push(mesh);
        this.fixKartMaterial(mesh, matColors);
      }
    });
    driverGroup.add(charModel);
    const driverAnimator = new DriverAnimator(charModel, charGltf.animations);

    // RoleLogic.cs seats the character at seat.localPosition with +90 deg X offset
    // because car/root carries a -90 deg X rotation from 3dsMax export.
    if (seatNode) {
      (seatNode as THREE.Object3D).add(driverGroup);
      driverGroup.position.set(0, 0, 0);
      driverGroup.rotation.set(Math.PI / 2, 0, 0);
    } else {
      chassisGroup.add(driverGroup);
      driverGroup.position.set(0, 0.32, -0.06);
    }
    if (charKey === 'nikola') {
      driverGroup.position.z += 0.08;
    }

    // Exhaust flames in chassisGroup local space
    chassisGroup.updateMatrixWorld(true);
    const flameGeo = this.getFlameGeometry();
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x33b5ff,
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameL = new THREE.Mesh(flameGeo, flameMat);
    const flameR = new THREE.Mesh(flameGeo, flameMat);
    flameL.visible = false;
    flameR.visible = false;

    const tmpVec = new THREE.Vector3();
    if (tailL) {
      (tailL as THREE.Object3D).getWorldPosition(tmpVec);
      chassisGroup.worldToLocal(tmpVec);
      flameL.position.copy(tmpVec);
    } else {
      flameL.position.set(0.42, 0.35, -1.05);
    }
    if (tailR) {
      (tailR as THREE.Object3D).getWorldPosition(tmpVec);
      chassisGroup.worldToLocal(tmpVec);
      flameR.position.copy(tmpVec);
    } else {
      flameR.position.set(-0.42, 0.35, -1.05);
    }
    chassisGroup.add(flameL, flameR);

    let missileMesh: THREE.Object3D | null = null;
    if (missileRes) {
      missileMesh = this.createNormalizedMissileMesh(missileRes);
      chassisGroup.add(missileMesh);
    }

    let cloudMesh: THREE.Object3D | null = null;
    if (cloudRes) {
      cloudMesh = this.createCloudMesh(cloudRes);
      root.add(cloudMesh);
    }

    return {
      root,
      chassisGroup,
      driverGroup,
      driverAnimator,
      cockpitEye,
      cockpitNose,
      frontWheels,
      rearWheels,
      steeringWheel,
      steeringWheelBaseQuat,
      bodyMeshes,
      tailL,
      tailR,
      missileMesh,
      cloudMesh,
      flameL,
      flameR,
      matColors,
    };
  }

  public applyKartLivery(visual: AssembledKart, value: unknown): void {
    const code = normalizeLivery(value);
    if (!code) return;
    const body = new THREE.Color(`#${code.slice(0, 6)}`);
    const rims = new THREE.Color(`#${code.slice(6, 12)}`);
    const reflectivity = parseInt(code.slice(12, 14), 16) / 100;
    visual.flameColor = parseInt(code.slice(14), 16);
    const wheels = new Set([...visual.frontWheels, ...visual.rearWheels]);
    const backup = new Map(visual.matColors.map(entry => [entry.mat, entry]));
    for (const mesh of visual.bodyMeshes) {
      let isWheel = false;
      let isDriver = false;
      for (let node: THREE.Object3D | null = mesh; node && node !== visual.root; node = node.parent) {
        if (node === visual.driverGroup) { isDriver = true; break; }
        if (wheels.has(node)) isWheel = true;
      }
      if (isDriver) continue;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!(material instanceof THREE.MeshStandardMaterial) && !(material instanceof THREE.MeshBasicMaterial)) continue;
        material.color.lerp(isWheel ? rims : body, isWheel ? 0.88 : 0.82);
        if (material instanceof THREE.MeshStandardMaterial) {
          material.metalness = reflectivity;
          material.roughness = 0.7 - 0.38 * reflectivity;
        }
        backup.get(material)?.baseColor.copy(material.color);
      }
    }
  }

  private fixKartMaterial(mesh: THREE.Mesh, matColors?: MaterialColorBackup[]): void {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const fixed = mats.map((m) => {
      const std = m as THREE.MeshStandardMaterial;
      const clone = std.clone();
      clone.roughness = clone.transparent ? 0.32 : 0.44;
      clone.metalness = 0.14;
      if (clone.transparent) {
        clone.depthWrite = false;
        clone.side = THREE.DoubleSide;
      }
      if (clone.map) {
        clone.map.colorSpace = THREE.SRGBColorSpace;
        clone.map.anisotropy = this.maxAnisotropy;
      }
      // Ensure bright cartoon shading even if vertex colors are darker
      if (mesh.geometry.attributes.color) {
        clone.vertexColors = false;
      }
      if (
        matColors &&
        ((clone as THREE.Material) instanceof THREE.MeshStandardMaterial ||
          (clone as THREE.Material) instanceof THREE.MeshBasicMaterial)
      ) {
        matColors.push({
          mat: clone,
          baseColor: clone.color.clone(),
          baseEmissive: 'emissive' in clone && clone.emissive ? clone.emissive.clone() : undefined,
        });
      }
      return clone;
    });
    mesh.material = fixed.length === 1 ? fixed[0] : fixed;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
  }

  private mirrorTrackMeta(meta: TrackMeta): TrackMeta {
    for (const n of meta.raceGraph.nodes) {
      n.x = -n.x;
      const tmp = n.lwidth;
      n.lwidth = n.rwidth;
      n.rwidth = tmp;
    }
    if (meta.raceGraph.crossOver) {
      meta.raceGraph.crossOver.p1[0] = -meta.raceGraph.crossOver.p1[0];
      meta.raceGraph.crossOver.p2[0] = -meta.raceGraph.crossOver.p2[0];
    }
    for (const p of meta.propBoxes) {
      p[0] = -p[0];
    }
    for (const w of meta.waypoints) {
      w[0] = -w[0];
    }
    for (const s of meta.startGrid) {
      s.pos[0] = -s.pos[0];
      s.forward[0] = -s.forward[0];
    }
    for (const r of meta.recoverPoints) {
      r.pos[0] = -r.pos[0];
      r.forward[0] = -r.forward[0];
    }
    for (const arr of [meta.speedUps, meta.jumpPlatforms, meta.bouncePads]) {
      if (!arr) continue;
      for (const t of arr) {
        t.pos[0] = -t.pos[0];
        if (t.forward) t.forward[0] = -t.forward[0];
        if (t.landing) t.landing[0] = -t.landing[0];
        if (t.cannonMuzzle) t.cannonMuzzle[0] = -t.cannonMuzzle[0];
      }
    }
    if (meta.hazards) {
      for (const h of meta.hazards) {
        h.pos[0] = -h.pos[0];
      }
    }
    if (meta.stunNpcs) {
      for (const npc of meta.stunNpcs) {
        npc.pos[0] = -npc.pos[0];
      }
    }
    return meta;
  }

  private async attachCollisionBvhAsync(root: THREE.Object3D, budgetMs = 8): Promise<void> {
    const meshes: Array<THREE.BufferGeometry & { boundsTree?: MeshBVH }> = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geom = obj.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      const pos = geom?.attributes?.position;
      if (pos && pos.count >= 3 && !geom.boundsTree) meshes.push(geom);
    });
    let sliceStart = performance.now();
    for (let i = 0; i < meshes.length; i++) {
      const geom = meshes[i];
      try {
        geom.boundsTree = new MeshBVH(geom);
      } catch {
        // Ignore degenerate geometries and allow standard fallback raycasting
      }
      if (i + 1 < meshes.length && performance.now() - sliceStart >= budgetMs) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        sliceStart = performance.now();
      }
    }
  }

  private trackInfo(id: string) {
    return id === bayTrack.id ? bayTrack : this.config.tracks.find(track => track.id === id);
  }

  private readRaceTrackSource(trackId: string, reversed: boolean, query: string) {
    const key = `${trackId}:${Number(reversed)}`;
    const cached = this.raceTrackSources.get(key);
    if (cached) return cached;
    const file = this.trackInfo(trackId)?.placementLayouts?.[reversed ? 'reverse' : 'forward'];
    const request = (async () => {
      if (file && !/^[\w-]+\.json$/.test(file)) throw new Error('Invalid approved layout file');
      const [metaText, layoutText] = await Promise.all([
        fetchAsset<string>(this.asset(`assets/tracks/${trackId}/meta.json?track-data=${TRACK_DATA_VERSION}`), res => res.text(), 'no-cache'),
        file ? fetchAsset<string>(this.asset(`assets/tracks/${trackId}/${file}?layout=${TRACK_DATA_VERSION}`), res => res.text(), 'no-cache') : undefined,
      ]);
      const meta = JSON.parse(metaText) as TrackMeta;
      const layout = layoutText !== undefined ? parseTrackPlacementLayout(JSON.parse(layoutText)) : undefined;
      if (layout && (layout.trackId !== trackId || layout.reversed !== reversed)) {
        throw new Error('Approved layout direction mismatch');
      }
      let hash = 2166136261;
      const mix = (chunk: string) => {
        for (let i = 0; i < chunk.length; i++) hash = Math.imul(hash ^ chunk.charCodeAt(i), 16777619);
      };
      mix('race-rules-3\0');
      mix(query);
      mix('\0');
      mix(metaText);
      if (layoutText !== undefined) {
        mix('\0');
        mix(layoutText);
      }
      return { meta, layout, digest: (hash >>> 0).toString(16).padStart(8, '0') };
    })().catch(error => {
      this.raceTrackSources.delete(key);
      throw error;
    });
    this.raceTrackSources.set(key, request);
    return request;
  }

  async getRaceTrackVersion(trackId: string, reversed = false, mirrored = false): Promise<string> {
    const track = this.trackInfo(trackId);
    if (!track) throw new Error('Unknown race track');
    const { digest } = await this.readRaceTrackSource(trackId, reversed, this.trackAssetQuery(track.assetRevision));
    return `${trackId}:${Number(reversed)}:${Number(mirrored)}:${digest}`;
  }

  async getApprovedTrackLayout(trackId: string, reversed: boolean): Promise<TrackPlacementLayout | undefined> {
    const track = this.trackInfo(trackId);
    if (!track?.placementLayouts?.[reversed ? 'reverse' : 'forward']) return undefined;
    const { layout } = await this.readRaceTrackSource(trackId, reversed, this.trackAssetQuery(track.assetRevision));
    return layout ? structuredClone(layout) : undefined;
  }

  private trackAssetQuery(revision?: string): string {
    return revision ? `?v=${encodeURIComponent(revision)}&opt=6` : '?opt=6';
  }

  private mergeStaticTrackMeshes(visualScene: THREE.Group): void {
    let totalMeshes = 0;
    const geomRefs = new Map<THREE.BufferGeometry, number>();
    visualScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        totalMeshes++;
        const geom = (obj as THREE.Mesh).geometry;
        geomRefs.set(geom, (geomRefs.get(geom) ?? 0) + 1);
      }
    });
    if (totalMeshes < 140) return;

    const excludeRe = /(?:_mov|mov_|claw|crusher|trap_int|foun|waterup|waterwr|sphere02|cloud_mov|smoke|paotai|pirate_boat|pirate_flag|shark|npc|creature|trigger|boost|speed-speed|accelerater|forward__|reverse__|race-podium)/i;
    const preserveRe = /sky(?:box|sphere|dome|[-_ ]?star)|(?:^|\s)(?:portsky|sky-sky01|sky-standard_21)(?:\s|$)|water|river|glass|smoke|cloud|sunflare|speed.?speed|star_\d|shadow|halo|banner|decal|checker|marking|guide|sign|flag|(?:^|_)ui_/i;
    const structureRe = /wall|building|hous|tower|arch|castle|pillar|bridge|rock|mountain|guard|fence|container|log|rail|truss|tree|trap_int|massif|cave|gate|door|totem|statue|stel|pirate_boat|pirate_flag|paotai|mast|mush\d|cedar|fern|woodr|woody|skybri|skybir|skyrock|hulan|pirate_box|pirate_props|pirate_paotai|pirate_guide|fortjump/i;

    visualScene.updateMatrixWorld(true);
    const invRoot = visualScene.matrixWorld.clone().invert();
    const buckets = new Map<string, {
      mat: THREE.Material;
      attrKeys: string[];
      sampleName: string;
      sampleHint: string;
      meshes: THREE.Mesh[];
    }>();

    visualScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!mesh.visible || mesh instanceof THREE.SkinnedMesh || mesh.children.length > 0) return;
      if (Array.isArray(mesh.material) || !mesh.material) return;
      const mat = mesh.material;
      if (mat.transparent || mat.blending === THREE.AdditiveBlending || mat.userData?.shader) return;
      const posAttr = mesh.geometry?.attributes?.position;
      if (!posAttr || posAttr.count < 3) return;

      let ancestor: THREE.Object3D | null = mesh;
      let skip = false;
      while (ancestor) {
        if (!ancestor.visible) { skip = true; break; }
        const aname = `${ancestor.name} ${ancestor.userData?.name ?? ''}`;
        if (excludeRe.test(aname)) { skip = true; break; }
        if (ancestor === visualScene) break;
        ancestor = ancestor.parent;
      }
      if (skip || excludeRe.test(mat.name || '')) return;

      const label = `${mesh.name} ${mesh.parent?.name ?? ''} ${mesh.userData?.name ?? ''} ${mat.name}`.toLowerCase();
      const isPreserve = preserveRe.test(label);
      const isStructure = structureRe.test(label) && !isPreserve;
      const attrKeys = Object.keys(mesh.geometry.attributes).sort();
      const bucketKey = `${mat.uuid}|${Number(isStructure)}|${Number(isPreserve)}|${attrKeys.join(',')}`;
      let entry = buckets.get(bucketKey);
      if (!entry) {
        entry = {
          mat,
          attrKeys,
          sampleName: mesh.name || mat.name || 'merged_static',
          sampleHint: `${mesh.parent?.name ?? ''} ${mesh.userData?.name ?? ''}`.trim(),
          meshes: [],
        };
        buckets.set(bucketKey, entry);
      }
      entry.meshes.push(mesh);
    });

    const relMatrix = new THREE.Matrix4();
    const trashGeoms = new Set<THREE.BufferGeometry>();
    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 4) continue;
      const clones: THREE.BufferGeometry[] = [];
      let failed = false;
      for (const mesh of bucket.meshes) {
        const src = mesh.geometry;
        const g = src.index ? src.toNonIndexed() : src.clone();
        for (const attr of Object.keys(g.attributes)) {
          if (!bucket.attrKeys.includes(attr)) g.deleteAttribute(attr);
        }
        relMatrix.multiplyMatrices(invRoot, mesh.matrixWorld);
        g.applyMatrix4(relMatrix);
        if (!g.attributes.position || g.attributes.position.count < 3) {
          g.dispose();
          failed = true;
          break;
        }
        clones.push(g);
      }
      if (failed || clones.length < 4) {
        for (const g of clones) g.dispose();
        continue;
      }
      const merged = mergeGeometries(clones, false);
      for (const g of clones) g.dispose();
      if (!merged) continue;
      const mergedMesh = new THREE.Mesh(merged, bucket.mat);
      mergedMesh.name = bucket.sampleName;
      if (bucket.sampleHint) mergedMesh.userData.name = bucket.sampleHint;
      visualScene.add(mergedMesh);
      for (const oldMesh of bucket.meshes) {
        oldMesh.removeFromParent();
        const prev = geomRefs.get(oldMesh.geometry) ?? 0;
        if (prev <= 1) {
          geomRefs.delete(oldMesh.geometry);
          trashGeoms.add(oldMesh.geometry);
        } else {
          geomRefs.set(oldMesh.geometry, prev - 1);
        }
      }
    }
    for (const g of trashGeoms) g.dispose();
  }

  async loadTrack(
    trackId: string,
    onProgress?: (p: number) => void,
    mirrored = false,
    reversed = false,
    placements?: 'clean' | TrackPlacementLayout,
    options?: { skipCollisionBvh?: boolean },
  ): Promise<LoadedTrack> {
    if (placements && placements !== 'clean' &&
      (placements.trackId !== trackId || placements.reversed !== reversed)) {
      throw new Error('The placement file belongs to a different track variant');
    }
    const cacheKey = `${trackId}:${mirrored ? 'm' : 'n'}:${reversed ? 'r' : 'f'}:${placements === 'clean' ? 'clean' : 'race'}`;
    const useCache = !placements || placements === 'clean';
    const cached = useCache ? this.trackCache.get(cacheKey) : undefined;
    if (cached) {
      // Refresh LRU recency
      this.trackCache.delete(cacheKey);
      this.trackCache.set(cacheKey, cached);
      if (!options?.skipCollisionBvh && cached.bvhReady === false) {
        await this.attachCollisionBvhAsync(cached.collisionScene);
        cached.bvhReady = true;
      }
      onProgress?.(1.0);
      return cached;
    }
    if (useCache) {
      const existingLoad = this.trackLoads.get(cacheKey);
      if (existingLoad) {
        const result = await existingLoad;
        if (!options?.skipCollisionBvh && result.bvhReady === false) {
          await this.attachCollisionBvhAsync(result.collisionScene);
          result.bvhReady = true;
        }
        onProgress?.(1.0);
        return result;
      }
    }

    const loadTask = (async (): Promise<LoadedTrack> => {

    onProgress?.(0.05);
    const configTrack = this.trackInfo(trackId);
    const query = this.trackAssetQuery(configTrack?.assetRevision);
    const approved = !placements ? await this.readRaceTrackSource(trackId, reversed, query) : undefined;
    placements ??= approved?.layout;
    const rawMeta = approved ? structuredClone(approved.meta)
      : await fetchAsset<TrackMeta>(this.asset(`assets/tracks/${trackId}/meta.json?track-data=${TRACK_DATA_VERSION}`), res => res.json(), 'no-cache');
    // Both transformations mutate the metadata. Build the island once in native coordinates.
    const island = trackId === bayTrack.id
      ? (await import('../game/BayCourse')).createBayCourse(rawMeta) : undefined;
    const meta = mirrored ? this.mirrorTrackMeta(rawMeta) : rawMeta;
    if (reversed) reverseTrackMeta(meta);
    const raceDirection = reversed ? 'reverse' : 'forward';
    meta.speedUps = meta.speedUps.filter(pad => !pad.direction || pad.direction === raceDirection);
    meta.jumpPlatforms = meta.jumpPlatforms.filter(pad => !pad.direction || pad.direction === raceDirection);
    meta.bouncePads = meta.bouncePads.filter(pad => !pad.direction || pad.direction === raceDirection);
    onProgress?.(0.18);

    const [visGltf, colGltf] = island ?? await Promise.all([
      this.loadGLTF(`assets/tracks/${trackId}/visual.glb${query}`),
      this.loadGLTF(`assets/tracks/${trackId}/collision.glb${query}`),
    ]);
    onProgress?.(0.85);

    if (mirrored) {
      visGltf.scene.scale.x = -1;
      colGltf.scene.scale.x = -1;
    }
    visGltf.scene.updateMatrixWorld(true);
    colGltf.scene.updateMatrixWorld(true);
    const skipCollisionBvh = Boolean(options?.skipCollisionBvh);
    if (!skipCollisionBvh) {
      await this.attachCollisionBvhAsync(colGltf.scene);
    }
    const baseKey = baseTrackKey(meta.id);
    if (meta.id === 'manor') installManorSandCollision(visGltf.scene, colGltf.scene);
    const animatedMats: AnimatedUvMat[] = [];
    const mushroomPads = baseKey === 'mogu' ? meta.bouncePads : undefined;
    const defaultDragon = baseKey === 'sky' ? meta.stunNpcs?.find(npc => npc.kind === 'pterosaur') : undefined;
    const nativeSeaCreatures = baseKey === 'pirate_ship'
      ? meta.stunNpcs?.filter(npc => npc.kind === 'shark' || npc.kind === 'octopus') ?? [] : [];
    const courseJumps = meta.jumpPlatforms;
    if (placements) stripLegacyTrackParts(meta, visGltf.scene, colGltf.scene);
    else {
      installSolidAlignedRamps(meta, visGltf.scene, colGltf.scene);
      installProceduralTrackRamps(meta, visGltf.scene, colGltf.scene, baseKey, reversed);
    }
    if (mushroomPads) {
      meta.bouncePads = mushroomPads;
      addVisibleMushroomCaps(meta.bouncePads, visGltf.scene, colGltf.scene);
    }
    if (baseKey === 'factory') installFactoryContainerDeck(colGltf.scene);
    if (baseKey === 'farm') installFarmLogWalls(meta, colGltf.scene);
    if (meta.id === 'farm') {
      if (reversed && !placements) installReverseFarmLogApproach(meta, visGltf.scene, colGltf.scene);
      installFarmLogDeckWalls(meta, colGltf.scene, reversed);
    }
    if (!placements) {
      alignFlatBoostPads(meta, visGltf.scene);
      if (reversed && baseKey === 'sky') placeSkyReverseLaunches(meta, visGltf.scene, colGltf.scene);
      else if (reversed) placeReversePads(meta, visGltf.scene, colGltf.scene);
      if (baseKey === 'sky') configureSkySmileyBalls(meta, visGltf.scene, colGltf.scene, reversed, true);
      if (reversed && baseKey === 'mogu') placeMushroomReverseLaunches(meta, visGltf.scene, colGltf.scene);
      if (baseKey === 'volcano') paintVolcanoStrips(meta, visGltf.scene, colGltf.scene, reversed);
      else if (reversed && baseKey !== 'sky') alignFlatBoostPads(meta, visGltf.scene);
      if (reversed) ensureReverseTrackPassable(meta, visGltf.scene, colGltf.scene);
      configureCourseJumps(meta, visGltf.scene, colGltf.scene, reversed);
      if (reversed) settleReversePads(meta, visGltf.scene, colGltf.scene);
      installLaunchBeacons(meta, visGltf.scene, colGltf.scene);
    }
    if (baseKey === 'sky' && placements) configureSkySmileyBalls(meta, visGltf.scene, colGltf.scene, reversed, false);
    if (placements && placements !== 'clean') {
      const layout = trackPlacementView(placements, mirrored);
      await applyTrackPlacementLayout(layout, meta, visGltf.scene, colGltf.scene, asset => this.loadPlacementModel(asset));
      const cannons = courseJumps.filter(pad => pad.isCannon);
      if (cannons.length) restoreCourseCannons(meta, colGltf.scene, cannons);
      if (baseKey === 'pirate_ship' && !reversed) guidePirateDeckBoost(meta, colGltf.scene, courseJumps, layout);
    }
    if (defaultDragon && !meta.stunNpcs?.some(npc => npc.kind === 'pterosaur')) {
      (meta.stunNpcs ??= []).push(defaultDragon);
    }
    if (placements !== 'clean' && nativeSeaCreatures.length) {
      const actors = meta.stunNpcs ??= [];
      const placedKinds = new Set(actors.map(npc => npc.kind));
      actors.push(...nativeSeaCreatures.filter(npc => !placedKinds.has(npc.kind)));
    }
    if (placements !== 'clean' || defaultDragon) await installTrackCreatures(meta, visGltf.scene, colGltf.scene, url => this.loadGLTF(url));

    const seenMaps = new Set<THREE.Texture>();
    const convertedMatCache = new Map<string, THREE.MeshBasicMaterial>();
    const replacedSourceMats = new Set<THREE.Material>();

    visGltf.scene.traverse((obj) => {
      const variant = /^(forward|reverse)__/.exec(obj.name);
      if (variant && variant[1] !== raceDirection) obj.visible = false;
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const rawMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of rawMats) {
          const label = `${mesh.userData.name || mesh.name} ${mesh.parent?.name ?? ''} ${mat.name}`;
          if (/slop|solid-ramp|takeoff-strip|speed-speed|accelerater|guideboard|signboard|sail|rope|fence/i.test(label)) {
            mat.side = THREE.DoubleSide;
          }
          if (/^speed-speed_01(?:$|\|)/i.test(mat.name)) {
            mat.polygonOffset = true;
            mat.polygonOffsetFactor = -2;
            mat.polygonOffsetUnits = -4;
          }
        }
        if (rawMats.some((m) => typeof m?.userData?.shader === 'string')) {
          const hasVertexColors = Boolean(mesh.geometry.getAttribute('color'));
          const converted = rawMats.map((m) => {
            if (!(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial)) {
              return m;
            }
            const convKey = `${m.uuid}:${Number(hasVertexColors)}`;
            const existingConv = convertedMatCache.get(convKey);
            if (existingConv) {
              replacedSourceMats.add(m);
              return existingConv;
            }
            const extras = (m.userData ?? {}) as {
              shader?: string;
              additive?: boolean;
              alpha?: boolean;
              doubleSided?: boolean;
            };
            const shaderLower = (extras.shader ?? '').toLowerCase();
            const isAdditive = Boolean(extras.additive) || shaderLower.includes('additive');
            const isAlpha = Boolean(extras.alpha) || m.transparent || isAdditive;
            const isDouble = Boolean(extras.doubleSided) || m.side === THREE.DoubleSide;
            const map = m.map ?? null;
            if (map) {
              map.colorSpace = THREE.SRGBColorSpace;
              map.wrapS = THREE.RepeatWrapping;
              map.wrapT = THREE.RepeatWrapping;
              map.anisotropy = this.maxAnisotropy;
              const nl = (m.name || '').toLowerCase();
              if (!seenMaps.has(map)) {
                if (nl.includes('speed-speed')) {
                  seenMaps.add(map);
                  animatedMats.push({ map, speedX: 0, speedY: 1.8 });
                } else if (nl.includes('water')) {
                  seenMaps.add(map);
                  animatedMats.push({ map, speedX: 0.05, speedY: 0.04 });
                }
              }
            }
            const basicMat = new THREE.MeshBasicMaterial({
              name: m.name,
              color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
              map,
              vertexColors: hasVertexColors,
              transparent: isAlpha,
              opacity: m.opacity,
              side: isDouble ? THREE.DoubleSide : THREE.FrontSide,
              polygonOffset: m.polygonOffset,
              polygonOffsetFactor: m.polygonOffsetFactor,
              polygonOffsetUnits: m.polygonOffsetUnits,
              depthWrite: !isAlpha,
              blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
            });
            convertedMatCache.set(convKey, basicMat);
            replacedSourceMats.add(m);
            return basicMat;
          });
          mesh.material = Array.isArray(mesh.material) ? converted : converted[0];
          return;
        }
        const nodeName = (mesh.userData.name || mesh.name).toLowerCase();
        const baseKey = baseTrackKey(meta.id);
        const portJet = baseKey === 'port' && /^waterup(?:_\d+)?$/.test(nodeName);
        const portMist = baseKey === 'port' && /^waterwr(?:_\d+)?$/.test(nodeName);
        if (portJet || portMist) {
          const original = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          const source = original as THREE.MeshStandardMaterial;
          const map = source.map?.clone();
          if (map) map.needsUpdate = true;
          mesh.material = new THREE.MeshBasicMaterial({
            map, color: portJet ? 0x9bd9ff : 0x72b9dd,
            opacity: portJet ? 0.49 : 0.36, side: THREE.DoubleSide,
            transparent: true, depthWrite: false,
          });
          mesh.renderOrder = portJet ? 2 : 1;
          if (map) {
            seenMaps.add(map);
            animatedMats.push({ map, speedX: portMist ? 0.11 : 0, speedY: portJet ? -0.5 : -0.28 });
          }
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        if (baseKey === 'remains' && mats.some((m) => /box-remains07/i.test(m?.name || ''))) {
          const box = new THREE.Box3().setFromObject(mesh, true);
          const sz = box.getSize(new THREE.Vector3());
          if (!box.isEmpty() && (sz.y > 35 || box.min.y < -50 || sz.x > 300)) {
            mesh.visible = false;
            return;
          }
        }
        for (const m of mats) {
          const mat = m as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
          if (mat.map) {
            mat.map.colorSpace = THREE.SRGBColorSpace;
            mat.map.wrapS = THREE.RepeatWrapping;
            mat.map.wrapT = THREE.RepeatWrapping;
            mat.map.anisotropy = this.maxAnisotropy;
          }
          const nl = (mat.name || '').toLowerCase();
          const uvMatch = nl.match(/\|uv=([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)/);
          if (uvMatch && mat.map) {
            mat.map.repeat.set(parseFloat(uvMatch[1]), parseFloat(uvMatch[2]));
            mat.map.offset.set(parseFloat(uvMatch[3]), parseFloat(uvMatch[4]));
          }
          if (baseKey === 'remains' && /^water_0[67]/.test(nl)) {
            mat.blending = THREE.NormalBlending;
            mat.color.setHex(0x74d4e8);
            mat.transparent = true;
            mat.opacity = 0.78;
            mat.depthWrite = false;
            mat.side = THREE.DoubleSide;
            if (mat.map && !seenMaps.has(mat.map)) {
              seenMaps.add(mat.map);
              animatedMats.push({ map: mat.map, speedX: 0.06, speedY: -0.32 });
            }
            continue;
          }
          if (baseKey === 'pirate_ship' && (nl.includes('pirate_ship-sea') || nl.includes('water-01'))) {
            mat.blending = THREE.NormalBlending;
            mat.color.setHex(0x4eb4ea);
            mat.transparent = false;
            mat.opacity = 1.0;
            mat.depthWrite = true;
            mat.side = THREE.DoubleSide;
            if (mat.map && !seenMaps.has(mat.map)) {
              seenMaps.add(mat.map);
              animatedMats.push({ map: mat.map, speedX: 0.04, speedY: 0.06 });
            }
            continue;
          }
          if (baseKey === 'pirate_ship' && nl.includes('water-20')) {
            mat.opacity = Math.min(0.42, mat.opacity || 0.42);
          }
          if (
            baseKey === 'remains' &&
            mat.transparent &&
            /(?:fern|rflo|remains02|remains06|remains11|remains12|remains13|remains22|remains28|remaiins33|material #13)/.test(nl)
          ) {
            mat.alphaTest = 0.42;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.side = THREE.DoubleSide;
          }
          if (nl.includes('|speedup') && mat.map && !seenMaps.has(mat.map)) {
            seenMaps.add(mat.map);
            animatedMats.push({ map: mat.map, speedX: 0, speedY: 1.8 });
          } else if ((nl.includes('|water') || (baseKey === 'manor' && nl.includes('manor_water'))) && mat.map && !seenMaps.has(mat.map)) {
            seenMaps.add(mat.map);
            animatedMats.push({ map: mat.map, speedX: 0.06, speedY: 0.04 });
          }
          if (nl.includes('|additive')) {
            mat.blending = THREE.AdditiveBlending;
            mat.depthWrite = false;
            mat.transparent = true;
          }
          if (mat.alphaTest > 0) {
            mat.transparent = false;
            mat.depthWrite = true;
          } else if (mat.transparent) {
            mat.depthWrite = false;
          }
        }
      }
    });

    // Dispose replaced GLTF source materials no longer referenced by any visual mesh
    if (replacedSourceMats.size > 0) {
      visGltf.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const ms = Array.isArray((obj as THREE.Mesh).material)
            ? (obj as THREE.Mesh).material as THREE.Material[]
            : [(obj as THREE.Mesh).material as THREE.Material];
          for (const m of ms) replacedSourceMats.delete(m);
        }
      });
      for (const m of replacedSourceMats) m.dispose();
    }
    if (skipCollisionBvh) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    this.mergeStaticTrackMeshes(visGltf.scene);

    // Load Skybox if present
    let skyboxTex: THREE.CubeTexture | null = null;
    const sb = meta.renderSettings?.skybox;
    if (sb && sb['_RightTex'] && sb['_LeftTex'] && sb['_UpTex'] && sb['_DownTex'] && sb['_FrontTex'] && sb['_BackTex']) {
      try {
        // Note: Unity LH->RH reflects X, so Left/Right swap
        const urls = [
          `assets/skyboxes/${sb['_LeftTex']}`,   // +X
          `assets/skyboxes/${sb['_RightTex']}`,  // -X
          `assets/skyboxes/${sb['_UpTex']}`,     // +Y
          `assets/skyboxes/${sb['_DownTex']}`,   // -Y
          `assets/skyboxes/${sb['_FrontTex']}`,  // +Z
          `assets/skyboxes/${sb['_BackTex']}`,   // -Z
        ];
        skyboxTex = await this.cubeLoader.loadAsync(urls.map(url => this.asset(url)));
        skyboxTex.colorSpace = THREE.SRGBColorSpace;
      } catch {
        skyboxTex = null;
      }
    }

    const layoutDigest = TRACK_LAYOUT_VERSIONS[trackId]?.[reversed ? 'reverse' : 'forward'] ?? '';
    const loaded: LoadedTrack = {
      meta,
      visualScene: visGltf.scene,
      collisionScene: colGltf.scene,
      skyboxTex,
      animatedMats,
      mirrored,
      transient: !useCache,
      bvhReady: !skipCollisionBvh,
      layoutDigest,
    };

    if (!useCache) { onProgress?.(1); return loaded; }
    this.trackCache.set(cacheKey, loaded);
    if (this.trackCache.size > MAX_CACHED_TRACKS) {
      for (const [candidateKey, candidate] of this.trackCache) {
        if (candidateKey === cacheKey || candidate.visualScene.parent) continue;
        this.trackCache.delete(candidateKey);
        this.disposeTrackData(candidate);
        if (this.trackCache.size <= MAX_CACHED_TRACKS) break;
      }
    }

    onProgress?.(1.0);
    return loaded;
    })();

    if (useCache) {
      this.trackLoads.set(cacheKey, loadTask);
      try {
        return await loadTask;
      } finally {
        if (this.trackLoads.get(cacheKey) === loadTask) {
          this.trackLoads.delete(cacheKey);
        }
      }
    }
    return loadTask;
  }

  public disposeTrackData(track: LoadedTrack): void {
    this.disposeObject3D(track.visualScene);
    this.disposeObject3D(track.collisionScene);
    track.skyboxTex?.dispose();
  }

  private getEnhancedPropMaterial(propFile: string, sourceMat: THREE.Material): THREE.Material {
    if (!(sourceMat instanceof THREE.MeshStandardMaterial)) return sourceMat;
    let cached = this.sharedPropMaterials.get(sourceMat);
    if (cached) return cached;

    const cloned = sourceMat.clone();
    if (cloned.map) {
      cloned.map.colorSpace = THREE.SRGBColorSpace;
      cloned.map.anisotropy = this.maxAnisotropy;
    }
    cloned.roughness = Math.min(cloned.roughness ?? 0.48, 0.32);
    cloned.metalness = Math.max(cloned.metalness ?? 0.08, 0.14);

    if (propFile === 'prop_blue_tortoise') {
      cloned.emissive = new THREE.Color(0x2888ff);
      cloned.emissiveIntensity = 0.26;
    } else if (propFile === 'prop_red_tortoise') {
      cloned.emissive = new THREE.Color(0xff4422);
      cloned.emissiveIntensity = 0.2;
    } else if (propFile === 'prop_green_tortoise') {
      cloned.emissive = new THREE.Color(0x28c858);
      cloned.emissiveIntensity = 0.16;
    } else if (propFile === 'prop_banana') {
      cloned.emissive = new THREE.Color(0xffcc22);
      cloned.emissiveIntensity = 0.16;
    } else if (propFile === 'prop_bomb') {
      cloned.roughness = 0.24;
      cloned.metalness = 0.42;
    }
    cloned.needsUpdate = true;
    this.sharedPropMaterials.set(sourceMat, cloned);
    return cloned;
  }

  async loadPropClone(propFile: string): Promise<THREE.Group> {
    const gltf = await this.getPropGltf(propFile);
    const clone = gltf.scene.clone(true);
    const isItemBox = propFile === 'prop_box';
    const isTrackProp = propFile === 'prop_green_tortoise' || propFile === 'prop_red_tortoise' ||
      propFile === 'prop_blue_tortoise' || propFile === 'prop_banana' || propFile === 'prop_bomb';
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (isItemBox) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const shared = mats.map((mat) => this.getSharedItemBoxMaterial(mat));
          mesh.material = Array.isArray(mesh.material) ? shared : shared[0];
        } else if (isTrackProp) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const shared = mats.map((mat) => this.getEnhancedPropMaterial(propFile, mat));
          mesh.material = Array.isArray(mesh.material) ? shared : shared[0];
        } else {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const raw of mats) {
            const m = raw as THREE.MeshStandardMaterial;
            if (m && m.map) {
              m.map.colorSpace = THREE.SRGBColorSpace;
              m.map.anisotropy = this.maxAnisotropy;
            }
          }
        }
      }
    });
    return clone;
  }

  public disposeObject3D(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const skeletons = new Set<THREE.Skeleton>();
    root.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh && (obj as THREE.SkinnedMesh).skeleton) {
        skeletons.add((obj as THREE.SkinnedMesh).skeleton);
      }
      if ((obj as THREE.Mesh).isMesh && !obj.userData.sharedPlacementGeometry) {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) geometries.add(mesh.geometry);
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat) continue;
          materials.add(mat);
          const std = mat as THREE.MeshStandardMaterial;
          if (std.map) textures.add(std.map);
          if (std.emissiveMap) textures.add(std.emissiveMap);
          if (std.normalMap) textures.add(std.normalMap);
          if (std.roughnessMap) textures.add(std.roughnessMap);
          if (std.metalnessMap) textures.add(std.metalnessMap);
          if (std.aoMap) textures.add(std.aoMap);
          if (std.bumpMap) textures.add(std.bumpMap);
          if (std.alphaMap) textures.add(std.alphaMap);
          if (std.lightMap) textures.add(std.lightMap);
          if (std.envMap) textures.add(std.envMap);
        }
      }
    });
    skeletons.forEach((s) => s.dispose());
    textures.forEach((t) => t.dispose());
    materials.forEach((m) => m.dispose());
    geometries.forEach((g) => {
      delete (g as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree;
      g.dispose();
    });
  }

  loadTexture(url: string): THREE.Texture {
    const key = url.startsWith('http') || url.startsWith('data:') || url.startsWith('blob:')
      ? url
      : this.asset(url);
    let tex = this.textureCache.get(key);
    if (!tex) {
      tex = this.texLoader.load(key);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textureCache.set(key, tex);
    }
    return tex;
  }

  public dispose(): void {
    for (const [key, track] of this.trackCache) {
      if (!track.visualScene.parent) {
        this.disposeTrackData(track);
        this.trackCache.delete(key);
      }
    }
    this.textureCache.forEach((t) => t.dispose());
    this.textureCache.clear();
    this.sharedItemBoxMaterials.forEach((m) => m.dispose());
    this.sharedItemBoxMaterials.clear();
    this.sharedPropMaterials.forEach((m) => m.dispose());
    this.sharedPropMaterials.clear();
    this.flameGeo?.dispose();
    this.flameGeo = null;
  }
}
/*! @preserve nk-sig:NyxKy */
