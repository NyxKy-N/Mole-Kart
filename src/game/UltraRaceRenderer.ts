// nk-trace: NyxKy
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LoadedTrack } from '../assets/AssetLoader';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';
import type { RaceGraph } from './RaceGraph';
import { RACE_PRESENTATION, type MaterialDetail } from './RacePresentationProfiles';
import { ShadowWindow, UltraKartShadows, useBlendedShadows } from './UltraShadows';
import { UltraWater, type StaticReflectionBinding } from './UltraWater';
import { iceSurface, useIceSurface } from './UltraIce';

export interface UltraOptions {
  shadows: boolean;
  reflections: boolean;
  post: boolean;
  antialiasing: boolean;
  waterReflections: boolean;
  iceReflections: boolean;
  extendedShadows: boolean;
}

export const DEFAULT_ULTRA_OPTIONS: UltraOptions = {
  shadows: true, reflections: true, post: true, antialiasing: true, waterReflections: true, iceReflections: true, extendedShadows: true,
};

const PRESERVE = /sky(?:box|sphere|dome|[-_ ]?star)|(?:^|\s)(?:portsky|sky-sky01|sky-standard_21)(?:\s|$)|water|river|glass|smoke|cloud|sunflare|speed.?speed|star_\d|shadow|halo|banner|decal|checker|marking|guide|sign|flag|(?:^|_)ui_/i;
const EMITTER = /magma|lava|coral|crystal|lamp|aqua-shortcuts|vent|brake-lights/i;
const STRUCTURE = /wall|building|hous|tower|arch|castle|pillar|bridge|rock|mountain|guard|fence|container|log|rail|truss|tree|trap_int|massif|cave|gate|door|totem|statue|stel|pirate_boat|pirate_flag|paotai|mast|mush\d|cedar|fern|woodr|woody|skybri|skybir|skyrock|hulan|pirate_box|pirate_props|pirate_paotai|pirate_guide|fortjump/i;
const DETAIL: Readonly<Record<MaterialDetail, readonly [roughness: number, metal: number, bump: number]>> = {
  stone: [.85, .04, .050], wood: [.84, .02, .066], metal: [.54, .24, .032],
  ice: [.38, .08, .022], water: [.30, .08, .012], earth: [.94, .01, .065],
};
const STATIC_REFLECTION_LAYER = 29;
const EXCLUDE_STATIC_REFLECTION = /water|glass|shadow|halo|foun|lava|smoke|banner|decal|speed.?speed|star_\d|sunflare/i;

function createFallbackCube(): { cube: THREE.CubeTexture; face: THREE.DataTexture } {
  const face = new THREE.DataTexture(new Uint8Array([154, 205, 232, 255]), 1, 1, THREE.RGBAFormat);
  face.needsUpdate = true;
  const cube = new THREE.CubeTexture([face, face, face, face, face, face]);
  cube.minFilter = THREE.LinearFilter;
  cube.magFilter = THREE.LinearFilter;
  cube.generateMipmaps = false;
  cube.needsUpdate = true;
  return { cube, face };
}

function surfaceDetail(label: string, fallback: MaterialDetail): MaterialDetail {
  if (/water|river/.test(label)) return 'water';
  if (/wood|plank|deck|ship|pier|barr|log/.test(label)) return 'wood';
  if (/metal|factory|steel|iron|rail|container|grate/.test(label)) return 'metal';
  if (/snow|glacier|ice[-_]ice[-_](?:cave|ground)|ice-ground|massif_i/.test(label)) return 'ice';
  if (/brick|stone|paving|tile|concrete|cement|rock|masonry/.test(label)) return 'stone';
  if (/dirt|grass|sand|soil|earth/.test(label)) return 'earth';
  return fallback;
}

function bumpTexture(kind: MaterialDetail): THREE.DataTexture {
  const size = 64;
  const values = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const grain = Math.sin((x * 19 + y * 23) * Math.PI / 32);
      const curves = Math.sin((x * (kind === 'wood' ? 4 : 9) + y * (kind === 'wood' ? 1 : 7)) * Math.PI / 32);
      const pattern = kind === 'metal' ? Math.cos(x * Math.PI / 4) * Math.cos(y * Math.PI / 8) : curves;
      values[y * size + x] = 128 + (kind === 'ice' || kind === 'water' ? 11 : 20) * grain + 27 * pattern;
    }
  }
  const map = new THREE.DataTexture(values, size, size, THREE.RedFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(kind === 'wood' ? 10 : 14, kind === 'wood' ? 4 : 14);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

const FINISH = {
  uniforms: { tDiffuse: { value: null }, pixel: { value: new THREE.Vector2() } },
  vertexShader: `varying vec2 uv0; void main(){ uv0=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 pixel;
    varying vec2 uv0;
    vec3 highlights(vec2 p) {
      vec3 c=texture2D(tDiffuse,p).rgb;
      float top=max(c.r,max(c.g,c.b));
      float spread=top-min(c.r,min(c.g,c.b));
      return min(c,vec3(1.0))*smoothstep(.64,1.2,top)*smoothstep(.2,.48,spread);
    }
    void main() {
      vec3 c=texture2D(tDiffuse,uv0).rgb;
      vec3 glow=highlights(uv0+vec2(pixel.x*2.7,0.0))+highlights(uv0-vec2(pixel.x*2.7,0.0))
               +highlights(uv0+vec2(0.0,pixel.y*2.7))+highlights(uv0-vec2(0.0,pixel.y*2.7));
      c=c*(1.025-.06*smoothstep(.35,.76,length(uv0-.5)))+glow*.028;
      gl_FragColor=vec4(c,1.0);
    }`,
};

export class UltraRaceRenderer {
  private readonly sun = new THREE.DirectionalLight();
  private readonly distantSun = new THREE.DirectionalLight(0xffffff, 0);
  private readonly nearShadow: ShadowWindow;
  private readonly farShadow: ShadowWindow;
  private readonly sky = new THREE.HemisphereLight();
  private readonly accent = new THREE.PointLight(0xffcc88, 55, 27, 2);
  private readonly group = new THREE.Group();
  private readonly textures = new Map<MaterialDetail, THREE.DataTexture>();
  private readonly swaps: { mesh: THREE.Mesh; original: THREE.Mesh['material']; cast: boolean; receive: boolean }[] = [];
  private readonly materials = new Set<THREE.Material>();
  private readonly textureSettings = new Map<THREE.Texture, { anisotropy: number; minFilter: THREE.MinificationTextureFilter; generateMipmaps: boolean }>();
  private readonly lightAnchors: THREE.Vector3[] = [];
  private readonly hiddenForShadows: THREE.Light[] = [];
  private composer?: EffectComposer;
  private renderPass?: RenderPass;
  private finish?: ShaderPass;
  private output?: OutputPass;
  private edgePass?: SMAAPass | ShaderPass;
  private aaMode: 'direct' | 'off' | 'msaa' | 'smaa' | 'fxaa' = 'direct';
  private readonly nativeAA: boolean;
  private readonly halfFloat: boolean;
  private readonly multisamples: number;
  private water?: UltraWater;
  private readonly iceEnabled = { value: 1 };
  private readonly fallbackCubeFace: THREE.DataTexture;
  private readonly fallbackCube: THREE.CubeTexture;
  private readonly staticEnv: StaticReflectionBinding;
  private readonly staticCandidates: THREE.Mesh[] = [];
  private staticReflectionTarget?: THREE.WebGLCubeRenderTarget;
  private staticReflectionBaked = false;
  private hasIceMaterials = false;
  private readonly probePoint = new THREE.Vector3();
  private readonly tmpProbeBoxPoint = new THREE.Vector3();
  private reflection?: THREE.WebGLRenderTarget;
  private roomReflection?: THREE.WebGLRenderTarget;
  private readonly skyboxReflectionCache = new Map<THREE.CubeTexture, THREE.WebGLRenderTarget>();
  private track?: LoadedTrack;
  private priorFog?: THREE.Scene['fog'];
  private options = DEFAULT_ULTRA_OPTIONS;
  private showcaseMode = false;
  private readonly contactGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly contactMaterial: THREE.MeshBasicMaterial;
  private readonly kartShadows: UltraKartShadows;
  private readonly shadowOffset = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly nearCenter = new THREE.Vector3();
  private readonly farCenter = new THREE.Vector3();
  private readonly cameraDirection = new THREE.Vector3();
  private readonly previousEye = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly previousDirection = new THREE.Vector3();
  private readonly shadowFrame: {
    camera?: THREE.PerspectiveCamera; karts?: readonly KartEntity[]; collision?: TrackCollision;
    now: number; before?: THREE.Scene['onBeforeRender'];
  } = { now: 0 };
  private readonly beforeShadowRender: THREE.Scene['onBeforeRender'] = (renderer, scene, drawnCamera, target, material, group) => {
    const { camera, karts, collision, now, before } = this.shadowFrame;
    before?.call(this.scene, renderer, scene, drawnCamera, target, material, group);
    if (camera === drawnCamera && karts && collision && this.kartShadows.update(karts, collision, camera.position, this.nearCenter, now)) {
      this.sun.shadow.needsUpdate = true;
    }
  };
  private readonly routePoint = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
  private accentBaseIntensity = 48;
  private readonly staticShadowBounds = new THREE.Box3();
  private readonly tmpMeshBox = new THREE.Box3();
  private width = 1;
  private height = 1;
  private readonly softwareRenderer: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    this.softwareRenderer = Boolean(debug && /swiftshader|llvmpipe|software|warp/i.test(
      String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) ?? '')));
    this.nativeAA = gl.getContextAttributes()?.antialias ?? false;
    this.halfFloat = renderer.extensions.has('EXT_color_buffer_float');
    if (renderer.capabilities.isWebGL2 && typeof gl.getInternalformatParameter === 'function') {
      const colorSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, this.halfFloat ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES) as Int32Array | null;
      const depthSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, gl.SAMPLES) as Int32Array | null;
      this.multisamples = Array.from(colorSamples ?? []).find(samples => samples <= (this.softwareRenderer ? 2 : 4) &&
        samples > 1 && (depthSamples?.includes(samples) ?? false)) ?? 0;
    } else {
      this.multisamples = 0;
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    const dark = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    dark.addColorStop(0, '#000b');
    dark.addColorStop(.68, '#0004');
    dark.addColorStop(1, '#0000');
    ctx.fillStyle = dark;
    ctx.fillRect(0, 0, 32, 32);
    this.contactMaterial = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true,
      opacity: .67, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.nearShadow = new ShadowWindow(this.sun, 36, this.softwareRenderer ? 512 : 1536, 185, 1);
    this.farShadow = new ShadowWindow(this.distantSun, 102, this.softwareRenderer ? 512 : 1024, 285, .74);
    this.kartShadows = new UltraKartShadows(this.group, this.contactGeometry, this.contactMaterial, this.distantSun.shadow.camera);
    const fallback = createFallbackCube();
    this.fallbackCubeFace = fallback.face;
    this.fallbackCube = fallback.cube;
    this.staticEnv = {
      envMap: { value: this.fallbackCube },
      envFlip: { value: 1 },
      envReady: { value: 0 },
    };
    this.group.add(this.sun, this.sun.target, this.distantSun, this.distantSun.target, this.sky, this.accent);
  }

  configure(track: LoadedTrack | null, enabled: boolean, options: UltraOptions, showcaseMode = false): void {
    const next = enabled ? track ?? undefined : undefined;
    const effective: UltraOptions = showcaseMode
      ? { ...DEFAULT_ULTRA_OPTIONS, ...options, extendedShadows: false, post: false }
      : { ...DEFAULT_ULTRA_OPTIONS, ...options };
    let attachedNow = false;
    if (this.track !== next || (Boolean(next) && this.showcaseMode !== showcaseMode)) {
      this.detach();
      if (!next || !RACE_PRESENTATION[next.meta.id]) return;
      this.showcaseMode = showcaseMode;
      this.track = next;
      this.attach(next);
      attachedNow = true;
    }
    if (!this.track) return;
    const prev = this.options;
    const shadowsChanged = attachedNow || effective.shadows !== prev.shadows || effective.extendedShadows !== prev.extendedShadows;
    const waterChanged = attachedNow || effective.waterReflections !== prev.waterReflections;
    const aaChanged = attachedNow || effective.antialiasing !== prev.antialiasing;
    const reflectionsChanged = attachedNow || effective.reflections !== prev.reflections;
    const rebuildPost = !attachedNow && (effective.post !== prev.post || effective.antialiasing !== prev.antialiasing);
    this.options = effective;

    if (shadowsChanged) {
      this.renderer.shadowMap.enabled = effective.shadows;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.sun.castShadow = effective.shadows;
      this.distantSun.castShadow = effective.shadows && effective.extendedShadows;
      this.sun.shadow.needsUpdate = effective.shadows;
      if (this.distantSun.castShadow) {
        this.farShadow.bakeStatic(this.staticShadowBounds, this.shadowOffset);
      } else {
        this.farShadow.release();
      }
      if (!effective.shadows) {
        this.nearShadow.release();
        this.kartShadows.clear();
      }
    }
    if (waterChanged) {
      this.water?.configure(this.options.waterReflections);
    }
    this.iceEnabled.value = Number(this.options.iceReflections);
    if (aaChanged && !this.showcaseMode) {
      this.configureTextureFiltering(this.options.antialiasing);
    }
    if (reflectionsChanged) {
      if (effective.reflections && !this.reflection) this.setupReflection(this.track);
      if (!effective.reflections) this.disposeReflection();
    }
    if (rebuildPost) this.disposePost();
  }

  public resetAfterContextRestore(track: LoadedTrack | null, enabled: boolean, options: UltraOptions, showcaseMode = false): void {
    this.clearReflectionCache();
    this.detach();
    this.configure(track, enabled, options, showcaseMode);
  }

  public prepareShowcaseLights(camera: THREE.PerspectiveCamera, stageCenter: THREE.Vector3): void {
    if (!this.track) return;
    this.updateLights(camera, undefined, undefined, true, performance.now(), stageCenter);
  }

  private attach(track: LoadedTrack): void {
    const profile = RACE_PRESENTATION[track.meta.id];
    if (!profile) return;
    const [sun, sky, ground, tint, elevation, haze] = profile.theme;
    this.sun.color.setHex(sun);
    this.sun.intensity = profile.details === 'metal' ? 1.65 : 2.0;
    this.sky.color.setHex(sky);
    this.sky.groundColor.setHex(ground);
    this.sky.intensity = track.meta.id === 'abyss' || track.meta.id === 'cavern' ? 2.1 : 1.72;
    this.accent.color.setHex(tint);
    this.accentBaseIntensity = profile.details === 'metal' || track.meta.id === 'cavern' ? 100 : 48;
    this.accent.intensity = 0;
    this.accent.visible = true;
    this.staticShadowBounds.makeEmpty();
    this.priorFog = this.scene.fog;
    if (haze > 0) {
      if (this.priorFog instanceof THREE.FogExp2) {
        this.scene.fog = new THREE.FogExp2(this.priorFog.color.clone().lerp(new THREE.Color(sky), .1),
          Math.max(haze, this.priorFog.density * .87));
      } else if (!this.priorFog) this.scene.fog = new THREE.FogExp2(sky, haze);
    }
    const angle = THREE.MathUtils.degToRad(profile.azimuth);
    this.shadowOffset.set(Math.cos(angle) * (track.mirrored ? -48 : 48), elevation, Math.sin(angle) * 48);
    for (const light of this.scene.children) {
      if (light instanceof THREE.Light && light.visible) {
        this.hiddenForShadows.push(light);
        light.visible = false;
      }
    }
    this.scene.add(this.group);
    this.staticCandidates.length = 0;
    this.staticReflectionBaked = false;
    this.hasIceMaterials = false;
    this.staticEnv.envMap.value = track.skyboxTex ?? this.fallbackCube;
    this.staticEnv.envFlip.value = track.skyboxTex ? -1 : 1;
    this.staticEnv.envReady.value = track.skyboxTex ? 1 : 0;
    const water = this.water = new UltraWater(track, this.staticEnv);
    track.visualScene.updateMatrixWorld(true);
    const conversions = new Map<THREE.Material, Map<string, THREE.Material>>();
    const icySky = new THREE.Color(sky);
    track.visualScene.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible || !mesh.geometry.getAttribute('normal')) return;
      const original = mesh.material;
      const source = Array.isArray(original) ? original : [original];
      const label = `${mesh.name} ${mesh.parent?.name ?? ''} ${mesh.userData.name ?? ''} ${source.map(mat => mat.name).join(' ')}`.toLowerCase();
      if (!this.showcaseMode) {
        for (const material of source) {
          const map = (material as THREE.MeshBasicMaterial).map;
          if (map && !material.transparent && (!PRESERVE.test(label) || /road.*marking|path-edge|checker/.test(label)) &&
            !(map instanceof THREE.CompressedTexture) &&
            !this.textureSettings.has(map)) {
            this.textureSettings.set(map, { anisotropy: map.anisotropy, minFilter: map.minFilter, generateMipmaps: map.generateMipmaps });
          }
        }
      }
      if (this.lightAnchors.length < 36 && (profile.landmarkObject.test(label) || EMITTER.test(label))) {
        mesh.geometry.computeBoundingSphere();
        const bounds = mesh.geometry.boundingSphere;
        if (bounds && bounds.radius < 32) this.lightAnchors.push(bounds.center.clone().applyMatrix4(mesh.matrixWorld));
      }
      let isWaterMesh = false;
      const materials = source.map(material => {
        const name = `${mesh.name} ${material.name}`;
        const waterMaterial = water.material(mesh, material);
        if (waterMaterial) {
          isWaterMesh = true;
          this.materials.add(waterMaterial);
          return waterMaterial;
        }
        const ice = iceSurface(track.meta.id, name.toLowerCase());
        if (!(material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial) ||
          (material.transparent && !ice) || material.blending === THREE.AdditiveBlending || PRESERVE.test(name)) return material;
        const kind = ice ? 'ice' : surfaceDetail(label, profile.details === 'ice' ? 'stone' : profile.details);
        if (ice && ice !== 'snow') this.hasIceMaterials = true;
        const emitter = EMITTER.test(name);
        const key = `${ice ?? kind}:${Number(emitter)}`;
        const byKind = conversions.get(material) ?? new Map<string, THREE.Material>();
        conversions.set(material, byKind);
        const shared = byKind.get(key);
        if (shared) return shared;
        const [roughness, metalness, bumpScale] = DETAIL[kind];
        const lit = new THREE.MeshStandardMaterial({ color: material.color, map: material.map, side: material.side,
          name: material.name, vertexColors: material.vertexColors, alphaTest: material.alphaTest,
          alphaMap: material.alphaMap, fog: material.fog, depthWrite: material.depthWrite,
          transparent: material.transparent, opacity: material.opacity, depthTest: material.depthTest,
          polygonOffset: material.polygonOffset, polygonOffsetFactor: material.polygonOffsetFactor,
          polygonOffsetUnits: material.polygonOffsetUnits, roughness, metalness, envMapIntensity: .34 });
        useBlendedShadows(lit);
        if (ice) useIceSurface(lit, ice, this.iceEnabled, icySky, this.staticEnv);
        if (mesh.geometry.hasAttribute('uv') && material.map) {
          if (!this.textures.has(kind)) this.textures.set(kind, bumpTexture(kind));
          lit.bumpMap = this.textures.get(kind)!;
          lit.bumpScale = bumpScale;
        }
        if (emitter) {
          lit.emissive.setHex(tint);
          lit.emissiveMap = material.map;
          lit.emissiveIntensity = .20;
        }
        byKind.set(key, lit);
        this.materials.add(lit);
        return lit;
      });
      if (!(mesh instanceof THREE.SkinnedMesh) && !isWaterMesh && !EXCLUDE_STATIC_REFLECTION.test(label) &&
        source.every(material => !material.transparent && material.blending !== THREE.AdditiveBlending)) {
        this.staticCandidates.push(mesh);
      }
      if (materials.every((material, i) => material === source[i])) return;
      this.swaps.push({ mesh, original, cast: mesh.castShadow, receive: mesh.receiveShadow });
      mesh.material = Array.isArray(original) ? materials : materials[0];
      mesh.receiveShadow = materials.some(material => material instanceof THREE.MeshStandardMaterial);
      // Frustum culling occurs independently in each shadow camera. Avoid changing
      // caster eligibility with distance, which made entire shadows appear at once.
      let casts = STRUCTURE.test(label) && !PRESERVE.test(label);
      mesh.geometry.computeBoundingBox();
      if (mesh.geometry.boundingBox) {
        this.tmpMeshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        if (!casts && track.meta.id === 'remains' && !PRESERVE.test(label)) {
          const dy = this.tmpMeshBox.max.y - this.tmpMeshBox.min.y;
          casts = dy >= 2.0 && dy <= 280;
        }
        mesh.castShadow = casts;
        if (casts) {
          this.staticShadowBounds.union(this.tmpMeshBox);
        }
      } else {
        mesh.castShadow = casts;
      }
    });
    if (this.staticShadowBounds.isEmpty()) {
      this.staticShadowBounds.setFromObject(track.visualScene);
    }
  }

  private setupReflection(track: LoadedTrack): void {
    if (track.skyboxTex) {
      const cached = this.skyboxReflectionCache.get(track.skyboxTex);
      if (cached) {
        this.skyboxReflectionCache.delete(track.skyboxTex);
        this.skyboxReflectionCache.set(track.skyboxTex, cached);
        this.reflection = cached;
        this.scene.environment = cached.texture;
        return;
      }
    } else if (this.roomReflection) {
      this.reflection = this.roomReflection;
      this.scene.environment = this.roomReflection.texture;
      return;
    }

    const generator = new THREE.PMREMGenerator(this.renderer);
    try {
      if (track.skyboxTex) {
        const target = generator.fromCubemap(track.skyboxTex);
        this.skyboxReflectionCache.set(track.skyboxTex, target);
        if (this.skyboxReflectionCache.size > 3) {
          const oldest = this.skyboxReflectionCache.entries().next();
          if (!oldest.done) {
            this.skyboxReflectionCache.delete(oldest.value[0]);
            oldest.value[1].dispose();
          }
        }
        this.reflection = target;
      } else {
        const room = new RoomEnvironment();
        try {
          this.roomReflection = generator.fromScene(room, .12);
          this.reflection = this.roomReflection;
        } finally {
          room.dispose();
        }
      }
      this.scene.environment = this.reflection.texture;
    } finally { generator.dispose(); }
  }

  private disposeReflection(): void {
    if (this.reflection && this.scene.environment === this.reflection.texture) this.scene.environment = null;
    this.reflection = undefined;
  }

  private clearReflectionCache(): void {
    this.disposeReflection();
    this.roomReflection?.dispose();
    this.roomReflection = undefined;
    for (const target of this.skyboxReflectionCache.values()) target.dispose();
    this.skyboxReflectionCache.clear();
  }

  private resolveStaticProbePosition(track: LoadedTrack, out: THREE.Vector3): THREE.Vector3 {
    const surfaces = this.water?.getSurfaces() ?? [];
    const nodes = track.meta.raceGraph.nodes;
    if (surfaces.length > 0 && nodes.length > 0) {
      let bestDistSq = Infinity;
      let bestNode = nodes[0];
      let bestSurfaceY = surfaces[0].y;
      for (const node of nodes) {
        const ny = node.y ?? 0;
        for (const surface of surfaces) {
          if (ny < surface.y - 0.5) continue;
          this.tmpProbeBoxPoint.set(node.x, ny, node.z);
          surface.bounds.clampPoint(this.tmpProbeBoxPoint, this.tmpProbeBoxPoint);
          const dx = this.tmpProbeBoxPoint.x - node.x;
          const dy = this.tmpProbeBoxPoint.y - ny;
          const dz = this.tmpProbeBoxPoint.z - node.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestNode = node;
            bestSurfaceY = surface.y;
          }
        }
      }
      return out.set(bestNode.x, Math.max(bestNode.y ?? 0, bestSurfaceY) + 4.0, bestNode.z);
    }
    if (track.meta.startGrid.length > 0) {
      out.set(...track.meta.startGrid[0].pos);
      out.y += 4.0;
      return out;
    }
    if (nodes.length > 0) {
      return out.set(nodes[0].x, (nodes[0].y ?? 0) + 4.0, nodes[0].z);
    }
    return out.set(0, 6, 0);
  }

  private ensureStaticSceneReflection(): void {
    if (this.showcaseMode || this.staticReflectionBaked || !this.track) return;
    const needsWater = this.options.waterReflections && (this.water?.hasWater() ?? false);
    const needsIce = this.options.iceReflections && this.hasIceMaterials;
    if (!needsWater && !needsIce) return;

    const size = this.softwareRenderer ? 128 : 256;
    this.staticReflectionTarget?.dispose();
    this.staticReflectionTarget = new THREE.WebGLCubeRenderTarget(size, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      type: this.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    });
    const cubeCamera = new THREE.CubeCamera(0.5, 650, this.staticReflectionTarget);
    cubeCamera.layers.set(STATIC_REFLECTION_LAYER);
    this.resolveStaticProbePosition(this.track, this.probePoint);
    cubeCamera.position.copy(this.probePoint);

    const hasFrozen = this.staticCandidates.some(mesh => !mesh.matrixAutoUpdate);
    const masked: { mesh: THREE.Mesh; mask: number }[] = [];
    for (const mesh of this.staticCandidates) {
      if (!mesh.visible || (hasFrozen && mesh.matrixAutoUpdate)) continue;
      masked.push({ mesh, mask: mesh.layers.mask });
    }
    const sunMask = this.sun.layers.mask;
    const skyMask = this.sky.layers.mask;
    const shadowsEnabled = this.renderer.shadowMap.enabled;
    try {
      for (const { mesh } of masked) mesh.layers.enable(STATIC_REFLECTION_LAYER);
      this.sun.layers.enable(STATIC_REFLECTION_LAYER);
      this.sky.layers.enable(STATIC_REFLECTION_LAYER);
      this.renderer.shadowMap.enabled = false;
      cubeCamera.update(this.renderer, this.scene);
    } finally {
      for (const { mesh, mask } of masked) mesh.layers.mask = mask;
      this.sun.layers.mask = sunMask;
      this.sky.layers.mask = skyMask;
      this.renderer.shadowMap.enabled = shadowsEnabled;
    }
    this.staticEnv.envMap.value = this.staticReflectionTarget.texture;
    this.staticEnv.envFlip.value = 1;
    this.staticEnv.envReady.value = 1;
    this.staticReflectionBaked = true;
  }

  private configureTextureFiltering(enabled: boolean): void {
    const limit = this.renderer.capabilities.getMaxAnisotropy();
    for (const [texture, original] of this.textureSettings) {
      const anisotropy = enabled ? Math.max(original.anisotropy, Math.min(16, limit)) : original.anisotropy;
      const minFilter = enabled ? THREE.LinearMipmapLinearFilter : original.minFilter;
      const generateMipmaps = enabled || original.generateMipmaps;
      if (texture.anisotropy === anisotropy && texture.minFilter === minFilter &&
        texture.generateMipmaps === generateMipmaps) continue;
      Object.assign(texture, { anisotropy, minFilter, generateMipmaps });
      texture.needsUpdate = true;
    }
  }

  resize(width: number, height: number): void {
    const scale = Math.min(1, (this.softwareRenderer ? 840 : 1440) / Math.max(1, width),
      (this.softwareRenderer ? 480 : 900) / Math.max(1, height));
    this.width = Math.max(1, Math.round(width * scale));
    this.height = Math.max(1, Math.round(height * scale));
    this.composer?.setSize(this.width, this.height);
    this.finish?.uniforms.pixel.value.set(1 / this.width, 1 / this.height);
    if (this.edgePass instanceof ShaderPass) this.edgePass.uniforms.resolution.value.set(1 / this.width, 1 / this.height);
  }

  private disposePost(): void {
    this.composer?.dispose();
    this.finish?.dispose();
    this.output?.dispose();
    this.edgePass?.dispose();
    this.composer = undefined;
    this.finish = undefined;
    this.output = undefined;
    this.renderPass = undefined;
    this.edgePass = undefined;
  }

  private updateLights(camera: THREE.PerspectiveCamera, hero: KartEntity | undefined, graph: RaceGraph | undefined,
    cinematic: boolean, now: number, nextFocus?: THREE.Vector3): boolean {
    camera.getWorldDirection(this.cameraDirection);
    this.focus.copy(camera.position).addScaledVector(this.cameraDirection, 19);
    this.nearCenter.copy(this.focus);
    this.farCenter.copy(this.focus).addScaledVector(this.cameraDirection, 18);
    if (!cinematic && hero && graph && hero.renderPos.distanceToSquared(camera.position) < 42 ** 2) {
      const distance = Math.min(33, 6 + Math.max(0, hero.forwardSpeed) * .61);
      const roadAhead = graph.getMainLoopPointAtS(hero.trackS + distance, this.routePoint).pos;
      this.nearCenter.copy(hero.renderPos).lerp(roadAhead, .48);
      this.farCenter.copy(hero.renderPos).lerp(roadAhead, .95).addScaledVector(this.cameraDirection, 16);
      this.focus.copy(hero.renderPos);
    }
    const cut = this.previousEye.distanceToSquared(camera.position) > 24 ** 2 ||
      this.previousDirection.dot(this.cameraDirection) < .57;
    this.previousEye.copy(camera.position);
    this.previousDirection.copy(this.cameraDirection);
    if (nextFocus && nextFocus.distanceToSquared(this.farCenter) < 144 ** 2) this.farCenter.lerp(nextFocus, .5);
    this.nearShadow.update(this.nearCenter, this.shadowOffset, now, this.softwareRenderer ? 86 : 32, cut);
    let nearest: THREE.Vector3 | undefined;
    let nearestDistance = 35 ** 2;
    for (const point of this.lightAnchors) {
      const distance = point.distanceToSquared(this.focus);
      if (distance < nearestDistance) { nearest = point; nearestDistance = distance; }
    }
    this.accent.visible = true;
    this.accent.intensity = nearest ? this.accentBaseIntensity : 0;
    if (nearest) {
      this.accent.position.copy(nearest);
      this.accent.position.y += 2.8;
    }
    return false;
  }

  public prewarm(camera: THREE.PerspectiveCamera, karts: readonly KartEntity[], hero: KartEntity | undefined,
    _collision: TrackCollision, graph?: RaceGraph): void {
    if (!this.track) return;
    this.updateLights(camera, hero, graph, false, performance.now());
    this.ensureStaticSceneReflection();
    if (this.options.shadows) {
      this.kartShadows.prewarm(karts);
    }
    try {
      this.renderer.compile(this.scene, camera);
    } catch {
      // Ignore WebGL compile prewarm failures on constrained headless contexts.
    }
  }

  public async prewarmAsync(camera: THREE.PerspectiveCamera, karts: readonly KartEntity[], hero: KartEntity | undefined,
    _collision: TrackCollision, graph?: RaceGraph): Promise<void> {
    if (!this.track) return;
    this.updateLights(camera, hero, graph, false, performance.now());
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!this.track) return;
    this.ensureStaticSceneReflection();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!this.track) return;
    if (this.options.shadows) {
      this.kartShadows.prewarm(karts);
    }
    try {
      await this.renderer.compileAsync(this.scene, camera);
    } catch {
      // Ignore WebGL compile prewarm failures on constrained headless contexts.
    }
  }

  resetTemporal(): void {
    this.kartShadows.clear();
    this.previousEye.setScalar(Infinity);
  }

  render(camera: THREE.PerspectiveCamera, karts: readonly KartEntity[], hero: KartEntity | undefined,
    collision?: TrackCollision, graph?: RaceGraph, cinematic = false, nextFocus?: THREE.Vector3): void {
    if (!this.track) { this.renderer.render(this.scene, camera); return; }
    const now = performance.now();
    this.updateLights(camera, hero, graph, cinematic, now, nextFocus);
    this.ensureStaticSceneReflection();
    this.water?.update(now);
    if (!this.options.post && this.options.antialiasing && this.nativeAA) {
      this.aaMode = 'direct';
      this.renderFrame(camera, karts, collision, now, false);
      return;
    }
    if (!this.composer) {
      const samples = this.options.antialiasing ? this.multisamples : 0;
      const target = new THREE.WebGLRenderTarget(this.width, this.height, {
        type: this.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType, samples,
      });
      this.composer = new EffectComposer(this.renderer, target);
      // Only the scene render needs multisampling. Full-screen passes have no geometry edges.
      this.composer.renderTarget1.samples = 0;
      this.composer.setPixelRatio(1);
      this.renderPass = new RenderPass(this.scene, camera);
      this.output = new OutputPass();
      this.composer.addPass(this.renderPass);
      this.aaMode = !this.options.antialiasing ? 'off' : samples ? 'msaa' : this.halfFloat ? 'smaa' : 'fxaa';
      if (this.aaMode === 'smaa' || this.aaMode === 'fxaa') {
        this.edgePass = this.aaMode === 'smaa' ? new SMAAPass(this.width, this.height) : new ShaderPass(FXAAShader);
        if (this.edgePass instanceof ShaderPass) this.edgePass.uniforms.resolution.value.set(1 / this.width, 1 / this.height);
        this.composer.addPass(this.edgePass);
      }
      if (this.options.post) {
        this.finish = new ShaderPass(FINISH);
        this.finish.uniforms.pixel.value.set(1 / this.width, 1 / this.height);
        this.composer.addPass(this.finish);
      }
      this.composer.addPass(this.output);
      this.composer.setSize(this.width, this.height);
    }
    // The composer alternates read/write targets on passes that swap.
    // RenderPass always writes into readBuffer.
    if (this.renderPass) this.renderPass.camera = camera;
    if (this.aaMode === 'msaa' && this.composer.readBuffer.samples === 0) this.composer.swapBuffers();
    this.renderFrame(camera, karts, collision, now, true);
  }

  private renderFrame(camera: THREE.PerspectiveCamera, karts: readonly KartEntity[], collision: TrackCollision | undefined,
    now: number, post: boolean): void {
    const before = this.scene.onBeforeRender;
    if (this.options.shadows) {
      // Three has already updated the scene matrices when this hook runs.
      // Reflection draws happen earlier and never use this hook.
      this.shadowFrame.camera = camera;
      this.shadowFrame.karts = karts;
      this.shadowFrame.collision = collision;
      this.shadowFrame.now = now;
      this.shadowFrame.before = before;
      this.scene.onBeforeRender = this.beforeShadowRender;
    }
    try {
      if (post) this.composer!.render();
      else this.renderer.render(this.scene, camera);
    } finally {
      if (this.options.shadows) {
        this.scene.onBeforeRender = before;
        this.shadowFrame.karts = this.shadowFrame.collision = undefined;
      }
    }
  }

  detach(): void {
    this.disposeReflection();
    this.disposePost();
    this.staticReflectionTarget?.dispose();
    this.staticReflectionTarget = undefined;
    this.staticReflectionBaked = false;
    this.staticCandidates.length = 0;
    this.hasIceMaterials = false;
    this.staticEnv.envMap.value = this.fallbackCube;
    this.staticEnv.envFlip.value = 1;
    this.staticEnv.envReady.value = 0;
    this.water?.dispose();
    this.water = undefined;
    this.staticShadowBounds.makeEmpty();
    this.showcaseMode = false;
    this.track = undefined;
    if (this.priorFog !== undefined) this.scene.fog = this.priorFog;
    this.priorFog = undefined;
    this.group.removeFromParent();
    this.renderer.shadowMap.enabled = false;
    this.nearShadow.release();
    this.farShadow.release();
    this.previousEye.setScalar(Infinity);
    for (const light of this.hiddenForShadows.splice(0)) light.visible = true;
    for (const { mesh, original, cast, receive } of this.swaps.splice(0)) {
      mesh.material = original;
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
    }
    this.kartShadows.clear();
    if (this.textureSettings.size > 0) this.configureTextureFiltering(false);
    this.textureSettings.clear();
    this.lightAnchors.length = 0;
    for (const material of this.materials) material.dispose();
    this.materials.clear();
  }

  dispose(): void {
    this.detach();
    this.clearReflectionCache();
    this.fallbackCube.dispose();
    this.fallbackCubeFace.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
    this.contactGeometry.dispose();
    this.contactMaterial.map?.dispose();
    this.contactMaterial.dispose();
  }
}
/*! @preserve nk-sig:NyxKy */
