import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { LoadedTrack } from '../assets/AssetLoader';

type WaterKind = 'sea' | 'river' | 'lake' | 'shallow' | 'pool';
type WaterMaterial = THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;
const REFLECTION_LAYER = 29;
const WATER: Record<WaterKind, readonly [color: number, sky: number, planar: number, roughness: number, ripple: number]> = {
  sea: [0x1d7cb4, .18, .38, .36, .86],
  river: [0x4e8d88, .16, .29, .49, .63],
  lake: [0x397d89, .17, .30, .43, .43],
  shallow: [0x58aaca, .13, .22, .58, .48],
  pool: [0x6bbccc, .20, 0, .34, .27],
};

function waterKind(track: string, label: string): WaterKind | undefined {
  if (/manor[-_]foun_mov|port_sta-orig_blinn1|pool[-_]water|water[-_]pool/.test(label)) return 'pool';
  if (/glass|magma|lava|waterup|additive|water-20|water_05|water_03|water_04|spray/.test(label)) return;
  if (/manor[-_]manor[-_]water/.test(label)) return 'lake';
  if (/water-01|(?:^|[-_])sea(?:\b|_)/.test(label)) return 'sea';
  if (/cavern-water|maple-water|river/.test(label)) return 'river';
  if (/volcano-water|shallow/.test(label)) return 'shallow';
  if (/water-22|water-21/.test(label)) return track.includes('port') || track === 'pirate_ship' ? 'sea' : 'shallow';
}

interface WaterSurface {
  mesh: THREE.Mesh;
  bounds: THREE.Box3;
  y: number;
  kind: WaterKind;
}

const SOLID_REFLECTION = /arch|hous|building|bridge|pier|rock|mountain|wall|rail|tree|pillar|gate|container|ship/i;

export class UltraWater {
  readonly counts: Record<WaterKind, number> = { sea: 0, river: 0, lake: 0, shallow: 0, pool: 0 };
  private readonly surfaces: WaterSurface[] = [];
  private readonly scenery: { mesh: THREE.Mesh; bounds: THREE.Box3 }[] = [];
  private readonly enabled = { value: 1 };
  private readonly time = { value: 0 };
  private readonly matrix = { value: new THREE.Matrix4() };
  private readonly plane = { value: new THREE.Vector2(-100000, 0) };
  private readonly image = { value: null as THREE.Texture | null };
  private readonly imagePixel = { value: new THREE.Vector2() };
  private readonly skyColor = { value: new THREE.Color(0x9acde8) };
  private readonly lastEye = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastDirection = new THREE.Vector3();
  private lastProjectionScale = 0;
  private lastProjectionAspect = 0;
  private readonly direction = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly renderGroup = new THREE.Group();
  private proxy?: Reflector;
  private lastCapture = -Infinity;

  constructor(private readonly track: LoadedTrack, private readonly software: boolean) {
    const color = track.meta.renderSettings.fogColor;
    if (track.meta.renderSettings.fog && color) this.skyColor.value.setRGB(...color);
  }

  registerScenery(mesh: THREE.Mesh, label: string): void {
    if (!SOLID_REFLECTION.test(label) || /water|glass|shadow|halo|foun|cloud|lava/.test(label)) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (materials.some(material => material.transparent || material.blending === THREE.AdditiveBlending)) return;
    const count = mesh.geometry.index?.count ?? mesh.geometry.attributes.position?.count ?? 0;
    if (!count || count > 90000) return;
    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) this.scenery.push({ mesh, bounds: mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld) });
  }

  material(mesh: THREE.Mesh, raw: THREE.Material): WaterMaterial | undefined {
    if (!(raw instanceof THREE.MeshBasicMaterial || raw instanceof THREE.MeshStandardMaterial) ||
      raw.blending === THREE.AdditiveBlending) return;
    const material = raw.name.toLowerCase();
    const kind = waterKind(this.track.meta.id, material) ??
      (/^(?:river-waterplane|waterblue)$/.test(mesh.name.toLowerCase()) && !/glass|lava|magma/.test(material)
        ? waterKind(this.track.meta.id, mesh.name.toLowerCase().replace('waterblue', 'water-01')) : undefined);
    if (!kind) return;
    this.counts[kind]++;
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox?.clone().applyMatrix4(mesh.matrixWorld);
    if (bounds) {
      if (kind !== 'pool' && bounds.max.y - bounds.min.y < .28 &&
        Math.min(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) > 2.5) {
        this.surfaces.push({ mesh, bounds, y: (bounds.max.y + bounds.min.y) * .5, kind });
      }
    }

    const [tint, skyStrength, reflection, rough, ripple] = WATER[kind];
    const copy = raw.clone();
    if (copy instanceof THREE.MeshStandardMaterial) {
      copy.roughness = rough;
      copy.envMapIntensity = .14;
    }
    const sky = this.track.skyboxTex;
    const poolHeight = bounds ? THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, .37) : 1e5;
    const coast = bounds ? new THREE.Vector4(bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z) : new THREE.Vector4();
    copy.customProgramCacheKey = () => `ultra-water-${kind}-${Number(!!sky)}`;
    copy.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, {
        waterEnabled: this.enabled, waterTime: this.time, waterMatrix: this.matrix,
        waterPlane: this.plane, waterImage: this.image, waterPixel: this.imagePixel,
        waterTint: { value: new THREE.Color(tint) }, waterSkyColor: this.skyColor,
        waterConfig: { value: new THREE.Vector4(skyStrength, reflection, rough, ripple) },
        waterBounds: { value: coast }, poolHeight: { value: poolHeight },
      });
      if (sky) shader.uniforms.waterSky = { value: sky };
      shader.vertexShader = 'varying vec3 waterWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        waterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #include <project_vertex>
      `);
      shader.fragmentShader = `
        varying vec3 waterWorld;
        uniform float waterEnabled, waterTime;
        uniform mat4 waterMatrix;
        uniform vec2 waterPlane, waterPixel;
        uniform sampler2D waterImage;
        uniform vec3 waterTint, waterSkyColor;
        uniform vec4 waterConfig, waterBounds;
        uniform float poolHeight;
        ${sky ? 'uniform samplerCube waterSky;' : ''}
      ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
        ${kind === 'pool' ? `
          vec3 oldWaterColor = outgoingLight;
          float wetBlue = diffuseColor.b - max(diffuseColor.r, diffuseColor.g*.91);
          float poolMask = smoothstep(.014,.092,wetBlue) * (1.0-smoothstep(poolHeight-.28,poolHeight,waterWorld.y));
        ` : ''}
        vec3 viewWater = normalize(cameraPosition - waterWorld);
        float grazing = pow(1.0 - clamp(abs(viewWater.y), 0.0, 1.0), 2.6);
        vec2 waves = vec2(sin(dot(waterWorld.xz, vec2(.85,.47))+waterTime*1.35),
                          cos(dot(waterWorld.xz, vec2(.22,1.1))-waterTime*1.07));
        float rippleTint = dot(waves,vec2(.55,.45))*waterConfig.w;
        outgoingLight = mix(outgoingLight, outgoingLight * .79 + waterTint * .24, .24 + .19 * grazing);
        outgoingLight *= 1.0 + rippleTint * .067;
        ${kind !== 'pool' ? `
          vec2 shoreDist = min(waterWorld.xz - waterBounds.xy, waterBounds.zw - waterWorld.xz);
          float shore = 1.0-smoothstep(.15,2.4,min(shoreDist.x,shoreDist.y));
          outgoingLight = mix(outgoingLight, outgoingLight*.83+waterTint*.13, shore*.55*(1.0-grazing));
        ` : ''}
        vec3 reflectedDir = reflect(-viewWater, normalize(vec3(waves.x*.025, 1.0, waves.y*.025)));
        vec3 skySample = ${sky ? 'textureCube(waterSky, vec3(-reflectedDir.x, reflectedDir.yz)).rgb' : 'waterSkyColor * (.68 + .32 * max(reflectedDir.y, 0.0))'};
        vec3 reflectedColor = min(skySample, vec3(.90));
        float reflectionWeight = waterConfig.x * (.11 + .89 * grazing);
        if (waterEnabled > .5 && waterPlane.y > .001 && cameraPosition.y > waterWorld.y &&
            abs(waterWorld.y - waterPlane.x) < .24 && waterConfig.y > .01) {
          vec4 projected = waterMatrix * vec4(waterWorld, 1.0);
          vec2 uv = projected.xy / max(.001,projected.w) + waves * (.003 + grazing*.004) * waterConfig.w;
          vec2 border = min(uv, 1.0 - uv);
          float planeBlend = waterPlane.y * smoothstep(.015,.095,min(border.x,border.y)) * step(.001,projected.w);
          if (planeBlend > .001) {
            vec2 blur = waterPixel * (1.0 + 2.2 * waterConfig.z);
            vec3 planar = texture2D(waterImage,uv).rgb*.54 +
              (texture2D(waterImage,uv+blur).rgb + texture2D(waterImage,uv-blur).rgb)*.23;
            reflectedColor = mix(reflectedColor, min(planar,vec3(.92)), planeBlend);
            reflectionWeight += waterConfig.y * planeBlend * (.10 + .90 * grazing);
          }
        }
        outgoingLight = mix(outgoingLight, reflectedColor, clamp(reflectionWeight * waterEnabled, 0.0, .49));
        ${kind === 'pool' ? 'outgoingLight = mix(oldWaterColor, outgoingLight, poolMask);' : ''}
        #include <opaque_fragment>
      `);
    };
    return copy;
  }

  configure(active: boolean): void {
    this.enabled.value = Number(active);
    if (!active) this.releaseCapture();
  }

  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, now: number): void {
    this.time.value = now * .001;
    if (!this.enabled.value || !this.surfaces.length) return;
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.direction);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let active: WaterSurface | undefined;
    let nearest = 85;
    for (const surface of this.surfaces) {
      if (camera.position.y <= surface.y + .28 || camera.position.y >= surface.y + 38 ||
        !this.frustum.intersectsBox(surface.bounds)) continue;
      const gap = surface.bounds.distanceToPoint(camera.position);
      if (gap < nearest) { nearest = gap; active = surface; }
    }
    if (!active || this.direction.y < -.90) { this.plane.value.y = 0; return; }
    const moved = camera.position.distanceTo(this.lastEye);
    const turned = this.direction.dot(this.lastDirection);
    const [scale, aspect] = [camera.projectionMatrix.elements[5], camera.projectionMatrix.elements[0]];
    const differentPlane = Math.abs(active.y - this.plane.value.x) > .24 ||
      Math.abs(scale-this.lastProjectionScale) > .025 || Math.abs(aspect-this.lastProjectionAspect) > .025;
    const age = now - this.lastCapture;
    const cadence = this.software ? 225 : 125;
    if (!differentPlane && moved < .04 && turned > .9999) {
      this.plane.value.y = 1;
      return;
    }
    if (!differentPlane && age < cadence && turned > .88 && moved < 11) {
      this.plane.value.y = THREE.MathUtils.smoothstep(turned, .88, .99) * (1 - THREE.MathUtils.smoothstep(moved, 2, 11));
      return;
    }
    if (!this.proxy) {
      const width = this.software ? 320 : 512, height = this.software ? 180 : 288;
      this.proxy = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: width, textureHeight: height, multisample: 0, clipBias: .002 });
      this.proxy.rotation.x = -Math.PI / 2;
      this.proxy.camera.layers.set(REFLECTION_LAYER);
      this.image.value = this.proxy.getRenderTarget().texture;
      this.imagePixel.value.set(1 / width, 1 / height);
    }
    const proxy = this.proxy;
    active.bounds.clampPoint(camera.position, this.probe);
    proxy.position.copy(this.probe).setY(active.y);
    proxy.updateMatrixWorld(true);
    const budget = this.software ? 24 : 56;
    const visible = this.scenery.map(({ mesh, bounds }) => ({ mesh, distance: bounds.distanceToPoint(proxy.position) }))
      .filter(x => x.distance < 92 && x.mesh.visible).sort((a,b) => a.distance - b.distance).slice(0,budget);
    const layerMasks = visible.map(({ mesh }) => mesh.layers.mask);
    const updateShadows = renderer.shadowMap.needsUpdate;
    try {
      for (const { mesh } of visible) mesh.layers.enable(REFLECTION_LAYER);
      renderer.shadowMap.needsUpdate = false;
      proxy.onBeforeRender(renderer, scene, camera, proxy.geometry, proxy.material as THREE.ShaderMaterial, this.renderGroup);
    } finally {
      visible.forEach(({ mesh }, i) => { mesh.layers.mask = layerMasks[i]; });
      renderer.shadowMap.needsUpdate = updateShadows;
    }
    this.matrix.value.copy((proxy.material as THREE.ShaderMaterial).uniforms.textureMatrix.value)
      .multiply(this.inverse.copy(proxy.matrixWorld).invert());
    this.plane.value.set(active.y, 1);
    this.lastCapture = now;
    this.lastEye.copy(camera.position);
    this.lastDirection.copy(this.direction);
    this.lastProjectionScale = scale;
    this.lastProjectionAspect = aspect;
  }

  private releaseCapture(): void {
    this.proxy?.geometry.dispose();
    this.proxy?.dispose();
    this.proxy = undefined;
    this.image.value = null;
    this.plane.value.set(-100000, 0);
    this.lastCapture = -Infinity;
    this.lastEye.setScalar(Infinity);
  }

  dispose(): void { this.releaseCapture(); }
}
