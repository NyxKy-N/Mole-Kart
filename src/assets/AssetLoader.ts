import { addVisibleMushroomCaps } from './MushroomCollision';
import { alignFlatBoostPads, placeReversePads } from './ReversePads';
import { paintVolcanoStrips, placeMushroomReverseLaunches, placeSkyReverseLaunches, ensureReverseTrackPassable, configureSkySmileyBalls, installFarmLogWalls, installReverseFarmLogApproach, installFactoryContainerDeck, configureCourseJumps, settleReversePads, installLaunchBeacons } from './TrackGapPads';
import { installSolidAlignedRamps, installProceduralTrackRamps } from './TrackRamps';
import { installTrackCreatures } from './TrackCreatureAssets';
import { applyTrackPlacementLayout, parseTrackPlacementLayout, stripLegacyTrackParts, trackPlacementView, type TrackPlacementLayout } from './TrackPlacementLayout';
import { cacheTrackMeshSources, makePlacementModel } from './TrackPlacementModels';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { DriverAnimator } from '../game/DriverAnimator';
import { reverseTrackMeta } from '../game/RaceGraph';
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';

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

  private kartCache = new Map<string, GLTF>();
  private charCache = new Map<string, Promise<GLTF>>();
  private propCache = new Map<string, GLTF>();
  private placementModels = new Map<string, Promise<THREE.Group>>();
  private loadPlacementSource = cacheTrackMeshSources(url => this.loadGLTF(url));
  private trackCache = new Map<string, LoadedTrack>();
  private raceTrackSources = new Map<string, Promise<{ meta: TrackMeta; layout?: TrackPlacementLayout; digest: string }>>();
  private sharedItemBoxMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private flameGeo: THREE.ConeGeometry | null = null;
  private maxAnisotropy = 4;

  public setMaxAnisotropy(n: number): void {
    this.maxAnisotropy = Math.max(1, n);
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
      fetchAsset<GameConfig>(this.asset('assets/data/game_config.json?v=14'), res => res.json(), 'no-cache'),
      fetchAsset<Record<string, string>>(this.asset('assets/audio/manifest.json?v=3'), res => res.json()),
      fetchAsset<{ arcs?: ChapterArcConfig[]; chapters?: ChapterLevelConfig[] }>(
        this.asset('assets/data/chapters.json?v=3'), res => res.json(),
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

  async getKartGltf(carKey: string): Promise<GLTF> {
    let gltf = this.kartCache.get(carKey);
    if (!gltf) {
      gltf = await this.loadGLTF(`assets/models/karts/${carKey}.glb`);
      this.kartCache.set(carKey, gltf);
    }
    return gltf;
  }

  getCharGltf(charKey: string): Promise<GLTF> {
    let request = this.charCache.get(charKey);
    if (!request) {
      request = this.loadGLTF(`assets/models/characters/${charKey}.glb?v=5`).catch(error => {
        this.charCache.delete(charKey);
        throw error;
      });
      this.charCache.set(charKey, request);
    }
    return request;
  }

  async getPropGltf(propFile: string): Promise<GLTF> {
    let gltf = this.propCache.get(propFile);
    if (!gltf) {
      gltf = await this.loadGLTF(`assets/models/props/${propFile}.glb`);
      this.propCache.set(propFile, gltf);
    }
    return gltf;
  }

  public getSharedItemBoxMaterial(sourceMat?: THREE.Material): THREE.MeshStandardMaterial {
    const cacheKey = sourceMat ? sourceMat.uuid : 'default';
    let shared = this.sharedItemBoxMaterials.get(cacheKey);
    if (shared) return shared;

    const cloned = sourceMat
      ? (sourceMat.clone() as THREE.MeshStandardMaterial)
      : new THREE.MeshStandardMaterial({ color: 0xffd54f });

    cloned.transparent = true;
    cloned.opacity = 0.86;
    cloned.roughness = 0.14;
    cloned.metalness = 0.22;
    if (cloned.map) {
      cloned.map.colorSpace = THREE.SRGBColorSpace;
      cloned.map.anisotropy = this.maxAnisotropy;
      cloned.emissive = new THREE.Color(0xffffff);
      cloned.emissiveMap = cloned.map;
      cloned.emissiveIntensity = 0.28;
    }
    cloned.needsUpdate = true;
    this.sharedItemBoxMaterials.set(cacheKey, cloned);
    return cloned;
  }

  public async createItemBoxMesh(): Promise<THREE.Group> {
    return this.loadPropClone('prop_box');
  }

  private getFlameGeometry(): THREE.ConeGeometry {
    if (!this.flameGeo) {
      this.flameGeo = new THREE.ConeGeometry(0.18, 0.9, 8);
      // Point tip toward -Z (exhaust rear) with wide base at local origin (tailL/tailR)
      this.flameGeo.rotateX(-Math.PI / 2);
      this.flameGeo.translate(0, 0, -0.35);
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
    const flameMatL = new THREE.MeshBasicMaterial({
      color: 0x33b5ff,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameMatR = flameMatL.clone();
    const flameL = new THREE.Mesh(flameGeo, flameMatL);
    const flameR = new THREE.Mesh(flameGeo, flameMatR);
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

  private attachCollisionBvh(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geom = obj.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      const pos = geom?.attributes?.position;
      if (!pos || pos.count < 3 || geom.boundsTree) return;
      try {
        geom.boundsTree = new MeshBVH(geom);
      } catch {
        // Ignore degenerate geometries and allow standard fallback raycasting
      }
    });
  }

  private readRaceTrackSource(trackId: string, reversed: boolean, query: string) {
    const key = `${trackId}:${Number(reversed)}`;
    const cached = this.raceTrackSources.get(key);
    if (cached) return cached;
    const file = this.config.tracks.find(track => track.id === trackId)?.placementLayouts?.[reversed ? 'reverse' : 'forward'];
    const request = (async () => {
      if (file && !/^[\w-]+\.json$/.test(file)) throw new Error('Invalid approved layout file');
      const [meta, layout] = await Promise.all([
        fetchAsset<TrackMeta>(this.asset(`assets/tracks/${trackId}/meta.json${query}`), res => res.json(), 'no-cache'),
        file ? fetchAsset(this.asset(`assets/tracks/${trackId}/${file}?layout=2`),
          async res => parseTrackPlacementLayout(await res.json()), 'no-cache') : undefined,
      ]);
      if (layout && (layout.trackId !== trackId || layout.reversed !== reversed)) {
        throw new Error('Approved layout direction mismatch');
      }
      const data = JSON.stringify(['race-rules-2', query, meta, layout]);
      let hash = 2166136261;
      for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
      return { meta, layout, digest: (hash >>> 0).toString(16).padStart(8, '0') };
    })().catch(error => {
      this.raceTrackSources.delete(key);
      throw error;
    });
    this.raceTrackSources.set(key, request);
    return request;
  }

  async getRaceTrackVersion(trackId: string, reversed = false, mirrored = false): Promise<string> {
    const track = this.config.tracks.find(entry => entry.id === trackId);
    if (!track) throw new Error('Unknown race track');
    const { digest } = await this.readRaceTrackSource(trackId, reversed, this.trackAssetQuery(track.assetRevision));
    return `${trackId}:${Number(reversed)}:${Number(mirrored)}:${digest}`;
  }

  private trackAssetQuery(revision?: string): string {
    return revision ? `?v=${encodeURIComponent(revision)}&opt=6` : '?opt=6';
  }

  async loadTrack(
    trackId: string,
    onProgress?: (p: number) => void,
    mirrored = false,
    reversed = false,
    placements?: 'clean' | TrackPlacementLayout,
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
      onProgress?.(1.0);
      return cached;
    }

    onProgress?.(0.05);
    const configTrack = this.config.tracks.find(track => track.id === trackId);
    const query = this.trackAssetQuery(configTrack?.assetRevision);
    const approved = !placements ? await this.readRaceTrackSource(trackId, reversed, query) : undefined;
    placements ??= approved?.layout;
    const rawMeta = approved ? structuredClone(approved.meta)
      : await fetchAsset<TrackMeta>(this.asset(`assets/tracks/${trackId}/meta.json${query}`), res => res.json(), 'no-cache');
    const meta = mirrored ? this.mirrorTrackMeta(rawMeta) : rawMeta;
    if (reversed) reverseTrackMeta(meta);
    const raceDirection = reversed ? 'reverse' : 'forward';
    meta.speedUps = meta.speedUps.filter(pad => !pad.direction || pad.direction === raceDirection);
    meta.jumpPlatforms = meta.jumpPlatforms.filter(pad => !pad.direction || pad.direction === raceDirection);
    meta.bouncePads = meta.bouncePads.filter(pad => !pad.direction || pad.direction === raceDirection);
    onProgress?.(0.18);

    const [visGltf, colGltf] = await Promise.all([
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
    this.attachCollisionBvh(colGltf.scene);
    const baseKey = baseTrackKey(meta.id);
    const animatedMats: AnimatedUvMat[] = [];
    const mushroomPads = baseKey === 'mogu' ? meta.bouncePads : undefined;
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
    if (!placements) {
      if (reversed && meta.id === 'farm') installReverseFarmLogApproach(meta, visGltf.scene, colGltf.scene);
      alignFlatBoostPads(meta, visGltf.scene);
      if (reversed && baseKey === 'sky') placeSkyReverseLaunches(meta, visGltf.scene, colGltf.scene);
      else if (reversed) placeReversePads(meta, visGltf.scene, colGltf.scene);
      if (baseKey === 'sky') configureSkySmileyBalls(meta, visGltf.scene, colGltf.scene, reversed);
      if (reversed && baseKey === 'mogu') placeMushroomReverseLaunches(meta, visGltf.scene, colGltf.scene);
      if (baseKey === 'volcano') paintVolcanoStrips(meta, visGltf.scene, colGltf.scene, reversed);
      else if (reversed && baseKey !== 'sky') alignFlatBoostPads(meta, visGltf.scene);
      if (reversed) ensureReverseTrackPassable(meta, visGltf.scene, colGltf.scene);
      configureCourseJumps(meta, visGltf.scene, colGltf.scene, reversed);
      if (reversed) settleReversePads(meta, visGltf.scene, colGltf.scene);
      installLaunchBeacons(meta, visGltf.scene, colGltf.scene);
    }
    if (placements && placements !== 'clean') {
      await applyTrackPlacementLayout(trackPlacementView(placements, mirrored), meta, visGltf.scene, colGltf.scene,
        asset => this.loadPlacementModel(asset));
    }
    if (placements !== 'clean') await installTrackCreatures(meta, visGltf.scene, colGltf.scene, url => this.loadGLTF(url));

    const seenMaps = new Set<THREE.Texture>();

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
            return new THREE.MeshBasicMaterial({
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
          });
          mesh.material = Array.isArray(mesh.material) ? converted : converted[0];
          return;
        }
        const nodeName = (mesh.userData.name || mesh.name).toLowerCase();
        const baseKey = baseTrackKey(meta.id);
        const fountainJet = baseKey === 'manor'
          ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) =>
              /water_05/i.test(m?.name || ''))
          : false;
        const portJet = baseKey === 'port' && /^waterup(?:_\d+)?$/.test(nodeName);
        const portMist = baseKey === 'port' && /^waterwr(?:_\d+)?$/.test(nodeName);
        if (fountainJet) {
          const canvas = document.createElement('canvas');
          canvas.width = 128;
          canvas.height = 256;
          const ctx = canvas.getContext('2d')!;
          ctx.clearRect(0, 0, 128, 256);
          const vFade = ctx.createLinearGradient(0, 0, 0, 256);
          vFade.addColorStop(0.0, 'rgba(215, 244, 255, 0.25)');
          vFade.addColorStop(0.25, 'rgba(130, 212, 255, 0.82)');
          vFade.addColorStop(0.65, 'rgba(180, 232, 255, 0.72)');
          vFade.addColorStop(1.0, 'rgba(240, 252, 255, 0.35)');
          ctx.fillStyle = vFade;
          ctx.fillRect(0, 0, 128, 256);
          for (let sx = 6; sx < 128; sx += 16) {
            const g = ctx.createLinearGradient(sx, 0, sx + 10, 0);
            g.addColorStop(0, 'rgba(255,255,255,0)');
            g.addColorStop(0.5, 'rgba(255,255,255,0.65)');
            g.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = g;
            ctx.fillRect(sx, 0, 10, 256);
          }
          const sprayMap = new THREE.CanvasTexture(canvas);
          sprayMap.colorSpace = THREE.SRGBColorSpace;
          sprayMap.wrapS = THREE.RepeatWrapping;
          sprayMap.wrapT = THREE.RepeatWrapping;
          sprayMap.repeat.set(5, 1.25);
          sprayMap.needsUpdate = true;
          mesh.material = new THREE.MeshBasicMaterial({
            map: sprayMap,
            color: 0xe6f7ff,
            transparent: true,
            opacity: 0.78,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          mesh.renderOrder = 2;
          seenMaps.add(sprayMap);
          animatedMats.push({ map: sprayMap, speedX: 0, speedY: -1.1 });
        } else if (portJet || portMist) {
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
          if (fountainJet) continue;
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

    const loaded: LoadedTrack = {
      meta,
      visualScene: visGltf.scene,
      collisionScene: colGltf.scene,
      skyboxTex,
      animatedMats,
      mirrored,
      transient: !useCache,
    };

    if (!useCache) { onProgress?.(1); return loaded; }
    this.trackCache.set(cacheKey, loaded);
    if (this.trackCache.size > MAX_CACHED_TRACKS) {
      const oldestKey = this.trackCache.keys().next().value;
      if (oldestKey !== undefined) {
        const evicted = this.trackCache.get(oldestKey);
        this.trackCache.delete(oldestKey);
        if (evicted) {
          this.disposeTrackData(evicted);
        }
      }
    }

    onProgress?.(1.0);
    return loaded;
  }

  public disposeTrackData(track: LoadedTrack): void {
    this.disposeObject3D(track.visualScene);
    this.disposeObject3D(track.collisionScene);
    track.skyboxTex?.dispose();
  }

  async loadPropClone(propFile: string): Promise<THREE.Group> {
    const gltf = await this.getPropGltf(propFile);
    const clone = gltf.scene.clone(true);
    const isItemBox = propFile === 'prop_box';
    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (isItemBox) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const shared = mats.map((mat) => this.getSharedItemBoxMaterial(mat));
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
    root.traverse((obj) => {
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
        }
      }
    });
    textures.forEach((t) => t.dispose());
    materials.forEach((m) => m.dispose());
    geometries.forEach((g) => g.dispose());
  }

  loadTexture(url: string): THREE.Texture {
    const t = this.texLoader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
}
