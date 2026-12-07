import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LoadedTrack } from '../assets/AssetLoader';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';
import { RACE_PRESENTATION, type MaterialDetail } from './RacePresentationProfiles';

export interface UltraOptions {
  shadows: boolean;
  reflections: boolean;
  post: boolean;
}

export const DEFAULT_ULTRA_OPTIONS: UltraOptions = { shadows: true, reflections: true, post: true };

const PRESERVE = /sky(?:box|sphere|dome|[-_ ]?star)|(?:^|\s)(?:portsky|sky-sky01|sky-standard_21)(?:\s|$)|water|river|glass|smoke|cloud|sunflare|speed.?speed|star_\d|shadow|halo|banner|decal|checker|marking|guide|sign|flag|(?:^|_)ui_/i;
const EMITTER = /magma|lava|coral|crystal|lamp|aqua-shortcuts|vent|brake-lights/i;
const STRUCTURE = /wall|building|hous|tower|arch|castle|pillar|bridge|rock|mountain|guard|fence|container|log|rail|truss|tree|trap_int|massif|cave|gate/i;
const DETAIL: Readonly<Record<MaterialDetail, readonly [roughness: number, metal: number, bump: number]>> = {
  stone: [.85, .04, .050], wood: [.84, .02, .066], metal: [.54, .24, .032],
  ice: [.38, .08, .022], water: [.30, .08, .012], earth: [.94, .01, .065],
};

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
  private readonly sky = new THREE.HemisphereLight();
  private readonly accent = new THREE.PointLight(0xffcc88, 55, 27, 2);
  private readonly group = new THREE.Group();
  private readonly textures = new Map<MaterialDetail, THREE.DataTexture>();
  private readonly swaps: { mesh: THREE.Mesh; original: THREE.Mesh['material']; cast: boolean; receive: boolean }[] = [];
  private readonly kartShadows = new Map<THREE.Mesh, boolean>();
  private readonly materials = new Set<THREE.Material>();
  private readonly casters: { mesh: THREE.Mesh; bounds: THREE.Box3 }[] = [];
  private readonly lightAnchors: THREE.Vector3[] = [];
  private readonly hiddenForShadows: THREE.Light[] = [];
  private composer?: EffectComposer;
  private renderPass?: RenderPass;
  private finish?: ShaderPass;
  private output?: OutputPass;
  private reflection?: THREE.WebGLRenderTarget;
  private track?: LoadedTrack;
  private priorFog?: THREE.Scene['fog'];
  private options = DEFAULT_ULTRA_OPTIONS;
  private readonly contactGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly contactMaterial: THREE.MeshBasicMaterial;
  private readonly contacts: THREE.Mesh[] = [];
  private readonly shadowOffset = new THREE.Vector3();
  private readonly lastShadowCenter = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastShadowFrame = -Infinity;
  private frame = 0;
  private width = 1;
  private height = 1;
  private readonly softwareRenderer: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    const gl = renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    this.softwareRenderer = Boolean(debug && /swiftshader|llvmpipe|software|warp/i.test(
      gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)));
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
    const shadow = this.sun.shadow;
    shadow.mapSize.setScalar(this.softwareRenderer ? 512 : 1024);
    Object.assign(shadow.camera, { left: -39, right: 39, top: 39, bottom: -39, near: .5, far: 185 });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -.00023;
    shadow.normalBias = .15;
    shadow.radius = 3;
    shadow.autoUpdate = false;
    this.group.add(this.sun, this.sun.target, this.sky, this.accent);
  }

  configure(track: LoadedTrack | null, enabled: boolean, options: UltraOptions): void {
    const next = enabled ? track ?? undefined : undefined;
    if (this.track !== next) {
      this.detach();
      if (!next) return;
      this.track = next;
      this.attach(next);
    }
    if (!this.track) return;
    this.options = { ...options };
    this.renderer.shadowMap.enabled = options.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = options.shadows;
    this.sun.shadow.needsUpdate = true;
    if (!options.shadows) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    if (options.reflections && !this.reflection) this.setupReflection(this.track);
    if (!options.reflections) this.disposeReflection();
    if (!options.post) this.disposePost();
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
    this.accent.intensity = profile.details === 'metal' || track.meta.id === 'cavern' ? 100 : 48;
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
    track.visualScene.updateMatrixWorld(true);
    const conversions = new Map<THREE.Material, Map<MaterialDetail, THREE.Material>>();
    track.visualScene.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry.getAttribute('normal')) return;
      const original = mesh.material;
      const source = Array.isArray(original) ? original : [original];
      const label = `${mesh.name} ${mesh.parent?.name ?? ''} ${mesh.userData.name ?? ''} ${source.map(mat => mat.name).join(' ')}`.toLowerCase();
      const kind = surfaceDetail(label, profile.details);
      if (this.lightAnchors.length < 36 && (profile.landmarkObject.test(label) || EMITTER.test(label))) {
        mesh.geometry.computeBoundingSphere();
        const bounds = mesh.geometry.boundingSphere;
        if (bounds && bounds.radius < 32) this.lightAnchors.push(bounds.center.clone().applyMatrix4(mesh.matrixWorld));
      }
      const materials = source.map(material => {
        const name = `${mesh.name} ${material.name}`;
        if (kind === 'water' && !/foun|waterup|additive|glass|flow|water-20/i.test(name) &&
          material instanceof THREE.MeshBasicMaterial && material.map && material.blending !== THREE.AdditiveBlending) {
          const water = material.clone();
          water.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
              #include <map_fragment>
              float ripple=sin(vMapUv.x*139.0+sin(vMapUv.y*103.0)*1.5+vMapUv.y*117.0);
              diffuseColor.rgb *= .99 + ripple*.065;
              diffuseColor.rgb += vec3(.007,.017,.024)*max(ripple,0.0);
            `);
          };
          this.materials.add(water);
          return water;
        }
        if (!(material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial) ||
          material.transparent || material.blending === THREE.AdditiveBlending || PRESERVE.test(name)) return material;
        const emitter = EMITTER.test(name);
        const key = kind;
        const byKind = conversions.get(material) ?? new Map<MaterialDetail, THREE.Material>();
        conversions.set(material, byKind);
        const shared = !emitter && byKind.get(key);
        if (shared) return shared;
        const [roughness, metalness, bumpScale] = DETAIL[kind];
        const lit = new THREE.MeshStandardMaterial({ color: material.color, map: material.map, side: material.side,
          name: material.name, vertexColors: material.vertexColors, alphaTest: material.alphaTest,
          alphaMap: material.alphaMap, fog: material.fog, depthWrite: material.depthWrite,
          polygonOffset: material.polygonOffset, polygonOffsetFactor: material.polygonOffsetFactor,
          polygonOffsetUnits: material.polygonOffsetUnits, roughness, metalness, envMapIntensity: .34 });
        if (mesh.geometry.hasAttribute('uv') && material.map) {
          if (!this.textures.has(kind)) this.textures.set(kind, bumpTexture(kind));
          lit.bumpMap = this.textures.get(kind)!;
          lit.bumpScale = bumpScale;
        }
        if (emitter) {
          lit.emissive.setHex(tint);
          lit.emissiveMap = material.map;
          lit.emissiveIntensity = .20;
        } else byKind.set(key, lit);
        this.materials.add(lit);
        return lit;
      });
      if (materials.every((material, i) => material === source[i])) return;
      this.swaps.push({ mesh, original, cast: mesh.castShadow, receive: mesh.receiveShadow });
      mesh.material = Array.isArray(original) ? materials : materials[0];
      mesh.receiveShadow = materials.some(material => material instanceof THREE.MeshStandardMaterial);
      mesh.castShadow = false;
      if (STRUCTURE.test(label) && !PRESERVE.test(label)) {
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) this.casters.push({
          mesh, bounds: mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld),
        });
      }
    });
  }

  private setupReflection(track: LoadedTrack): void {
    const generator = new THREE.PMREMGenerator(this.renderer);
    try {
      if (track.skyboxTex) this.reflection = generator.fromCubemap(track.skyboxTex);
      else {
        const room = new RoomEnvironment();
        try { this.reflection = generator.fromScene(room, .12); }
        finally { room.dispose(); }
      }
      this.scene.environment = this.reflection.texture;
    } finally { generator.dispose(); }
  }

  private disposeReflection(): void {
    if (this.reflection && this.scene.environment === this.reflection.texture) this.scene.environment = null;
    this.reflection?.dispose();
    this.reflection = undefined;
  }

  resize(width: number, height: number): void {
    const scale = Math.min(1, (this.softwareRenderer ? 840 : 1440) / Math.max(1, width),
      (this.softwareRenderer ? 480 : 900) / Math.max(1, height));
    this.width = Math.max(1, Math.round(width * scale));
    this.height = Math.max(1, Math.round(height * scale));
    this.composer?.setSize(this.width, this.height);
    this.finish?.uniforms.pixel.value.set(1 / this.width, 1 / this.height);
  }

  private disposePost(): void {
    this.composer?.dispose();
    this.finish?.dispose();
    this.output?.dispose();
    this.composer = undefined;
    this.finish = undefined;
    this.output = undefined;
    this.renderPass = undefined;
  }

  private updateLights(camera: THREE.Camera, hero: KartEntity | undefined): void {
    const center = this.sun.target.position;
    const cadence = this.softwareRenderer ? 16 : 6;
    if (this.frame - this.lastShadowFrame >= cadence || !Number.isFinite(this.lastShadowCenter.x)) {
      const focus = hero && hero.renderPos.distanceToSquared(camera.position) < 70 ** 2 ? hero.renderPos : camera.position;
      // Snap the shadow window to reduce shimmer during camera movement.
      center.set(Math.round(focus.x / 2) * 2, Math.round(focus.y / 2) * 2, Math.round(focus.z / 2) * 2);
      if (center.distanceToSquared(this.lastShadowCenter) >= 1 || this.frame - this.lastShadowFrame >= cadence * 2) {
        this.lastShadowCenter.copy(center);
        this.sun.position.copy(center).add(this.shadowOffset);
        for (const candidate of this.casters) {
          candidate.mesh.castShadow = this.options.shadows && candidate.mesh.visible &&
            candidate.bounds.distanceToPoint(center) < (this.softwareRenderer ? 29 : 44);
        }
        this.sun.shadow.needsUpdate = this.options.shadows;
        this.lastShadowFrame = this.frame;
      }
    }
    let nearest: THREE.Vector3 | undefined;
    let nearestDistance = 35 ** 2;
    for (const point of this.lightAnchors) {
      const distance = point.distanceToSquared(center);
      if (distance < nearestDistance) { nearest = point; nearestDistance = distance; }
    }
    this.accent.visible = !!nearest;
    if (nearest) {
      this.accent.position.copy(nearest);
      this.accent.position.y += 2.8;
    }
  }

  private updateContacts(karts: readonly KartEntity[], collision: TrackCollision, camera: THREE.Camera): void {
    let active = 0;
    for (const kart of karts) {
      if (!kart.grounded || kart.finished || kart.renderPos.distanceToSquared(camera.position) > 85 ** 2) continue;
      const sin = Math.sin(kart.renderYaw), cos = Math.cos(kart.renderYaw);
      for (const [side, along] of [[-.73, -.76], [.73, -.76], [-.73, .8], [.73, .8]]) {
        const x = kart.renderPos.x + side * cos + along * sin;
        const z = kart.renderPos.z - side * sin + along * cos;
        const hit = collision.raycastRoadColumn(x, z, kart.renderPos.y);
        if (!hit.hit || Math.abs(hit.y - kart.renderPos.y) > 1.1) continue;
        let contact = this.contacts[active++];
        if (!contact) {
          contact = new THREE.Mesh(this.contactGeometry, this.contactMaterial);
          contact.scale.set(.73, 1, .9);
          this.contacts.push(contact);
          this.group.add(contact);
        }
        contact.position.set(x, hit.y + .032, z);
        contact.visible = true;
      }
    }
    for (let i = active; i < this.contacts.length; i++) this.contacts[i].visible = false;
  }

  render(camera: THREE.PerspectiveCamera, karts: readonly KartEntity[], hero: KartEntity | undefined,
    collision: TrackCollision): void {
    if (!this.track) { this.renderer.render(this.scene, camera); return; }
    this.frame++;
    this.updateLights(camera, hero);
    for (const kart of karts) {
      kart.visual.root.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some(mat => mat.transparent)) return;
        if (!this.kartShadows.has(mesh)) this.kartShadows.set(mesh, mesh.castShadow);
        mesh.castShadow = this.options.shadows && kart.renderPos.distanceToSquared(this.lastShadowCenter) < 60 ** 2;
      });
    }
    if (this.options.shadows) {
      if (this.frame % 2 === 0 || !this.contacts.length) this.updateContacts(karts, collision, camera);
    } else for (const contact of this.contacts) contact.visible = false;
    if (!this.options.post) { this.renderer.render(this.scene, camera); return; }
    if (!this.composer) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.setPixelRatio(1);
      this.renderPass = new RenderPass(this.scene, camera);
      this.finish = new ShaderPass(FINISH);
      this.output = new OutputPass();
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.finish);
      this.composer.addPass(this.output);
      this.composer.setSize(this.width, this.height);
      this.finish.uniforms.pixel.value.set(1 / this.width, 1 / this.height);
    }
    this.composer.render();
  }

  detach(): void {
    this.disposeReflection();
    this.disposePost();
    this.track = undefined;
    if (this.priorFog !== undefined) this.scene.fog = this.priorFog;
    this.priorFog = undefined;
    this.group.removeFromParent();
    this.renderer.shadowMap.enabled = false;
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.lastShadowCenter.set(Infinity, Infinity, Infinity);
    for (const light of this.hiddenForShadows.splice(0)) light.visible = true;
    for (const { mesh, original, cast, receive } of this.swaps.splice(0)) {
      mesh.material = original;
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
    }
    for (const [mesh, cast] of this.kartShadows) mesh.castShadow = cast;
    this.kartShadows.clear();
    this.casters.length = 0;
    this.lightAnchors.length = 0;
    for (const contact of this.contacts) contact.visible = false;
    for (const material of this.materials) material.dispose();
    this.materials.clear();
  }
}
