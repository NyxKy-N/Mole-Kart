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
  if (/volcano-water|ice-standard_15|shallow/.test(label)) return 'shallow';
  if (/water-22|water-21/.test(label)) return track.includes('port') || track === 'pirate_ship' ? 'sea' : 'shallow';
}

interface WaterSurface {
  mesh: THREE.Mesh;
  bounds: THREE.Box3;
  y: number;
  kind: WaterKind;
}

interface ReflectionScenery {
  mesh: THREE.Mesh;
  bounds: THREE.Box3;
  distance: number;
  retained: number;
  layerMask: number;
}

const byReflectionScore = (a: ReflectionScenery, b: ReflectionScenery) =>
  a.distance - b.distance - a.retained + b.retained;
const SOLID_REFLECTION = /arch|hous|building|bridge|pier|rock|mountain|wall|rail|tree|pillar|gate|container|ship/i;

export class UltraWater {
  private readonly surfaces: WaterSurface[] = [];
  private readonly scenery: ReflectionScenery[] = [];
  private readonly visibleScenery: ReflectionScenery[] = [];
  private readonly enabled = { value: 1 };
  private readonly time = { value: 0 };
  private readonly matrix = { value: new THREE.Matrix4() };
  private readonly plane = { value: new THREE.Vector2(-100000, 0) };
  private readonly image = { value: null as THREE.Texture | null };
  private readonly previousMatrix = { value: new THREE.Matrix4() };
  private readonly previousImage = { value: null as THREE.Texture | null };
  private readonly captureMix = { value: 1 };
  private readonly imagePixel = { value: new THREE.Vector2() };
  private readonly skyColor = { value: new THREE.Color(0x9acde8) };
  private readonly lastEye = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastDirection = new THREE.Vector3();
  private readonly lastFrameEye = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly lastFrameDirection = new THREE.Vector3();
  private lastFrameProjection = 0;
  private lastFrame = 0;
  private lastProjectionScale = 0;
  private lastProjectionAspect = 0;
  private readonly direction = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly renderGroup = new THREE.Group();
  private readonly proxies: Reflector[] = [];
  private current = -1;
  private active?: WaterSurface;
  private readonly scenerySelection = new Set<THREE.Mesh>();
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
    if (mesh.geometry.boundingBox) {
      this.scenery.push({
        mesh, bounds: mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld), distance: 0, retained: 0, layerMask: 0,
      });
    }
  }

  material(mesh: THREE.Mesh, raw: THREE.Material): WaterMaterial | undefined {
    if (!(raw instanceof THREE.MeshBasicMaterial || raw instanceof THREE.MeshStandardMaterial) ||
      raw.blending === THREE.AdditiveBlending) return;
    const material = raw.name.toLowerCase();
    const kind = waterKind(this.track.meta.id, material) ??
      (/^(?:river-waterplane|waterblue)$/.test(mesh.name.toLowerCase()) && !/glass|lava|magma/.test(material)
        ? waterKind(this.track.meta.id, mesh.name.toLowerCase().replace('waterblue', 'water-01')) : undefined);
    if (!kind) return;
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
        waterPreviousMatrix: this.previousMatrix, waterPreviousImage: this.previousImage, waterCaptureMix: this.captureMix,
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
        uniform mat4 waterPreviousMatrix;
        uniform sampler2D waterPreviousImage;
        uniform float waterCaptureMix;
        uniform vec3 waterTint, waterSkyColor;
        uniform vec4 waterConfig, waterBounds;
        uniform float poolHeight;
        ${sky ? 'uniform samplerCube waterSky;' : ''}
        vec4 sampleWaterReflection(sampler2D image, mat4 matrix, vec2 distortion, vec2 blur) {
          vec4 p = matrix * vec4(waterWorld, 1.0);
          vec2 uv = p.xy / max(.001, p.w) + distortion;
          vec2 border = min(uv, 1.0 - uv);
          float weight = smoothstep(.015,.095,min(border.x,border.y)) * step(.001,p.w);
          if (weight < .001) return vec4(0.0);
          vec3 color = texture2D(image,uv).rgb*.54 +
            (texture2D(image,uv+blur).rgb + texture2D(image,uv-blur).rgb)*.23;
          return vec4(min(color,vec3(.92))*weight, weight);
        }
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
        if (waterEnabled > .5) {
          vec3 reflectedDir = reflect(-viewWater, normalize(vec3(waves.x*.025, 1.0, waves.y*.025)));
          vec3 skySample = ${sky ? 'textureCube(waterSky, vec3(-reflectedDir.x, reflectedDir.yz)).rgb' : 'waterSkyColor * (.68 + .32 * max(reflectedDir.y, 0.0))'};
          vec3 reflectedColor = min(skySample, vec3(.90));
          float reflectionWeight = waterConfig.x * (.06 + .94 * grazing);
          if (waterPlane.y > .001 && cameraPosition.y > waterWorld.y &&
              abs(waterWorld.y - waterPlane.x) < .24 && waterConfig.y > .01) {
            vec2 distortion = waves * (.003 + grazing*.004) * waterConfig.w;
            vec2 blur = waterPixel * (1.0 + 2.2 * waterConfig.z);
            vec4 planar = sampleWaterReflection(waterImage, waterMatrix, distortion, blur);
            if (waterCaptureMix < .999) {
              vec4 previous = sampleWaterReflection(waterPreviousImage, waterPreviousMatrix, distortion, blur);
              planar = mix(previous, planar, waterCaptureMix);
            }
            float planeBlend = waterPlane.y * planar.a;
            reflectedColor = mix(reflectedColor, planar.rgb / max(planar.a, .001), planeBlend);
            reflectionWeight += waterConfig.y * planeBlend * (.05 + .95 * grazing);
          }
          outgoingLight = mix(outgoingLight, reflectedColor, clamp(reflectionWeight, 0.0, .49));
        }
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

  prewarm(): void {
    if (!this.enabled.value || !this.surfaces.length || this.proxies[0]) return;
    const width = this.software ? 320 : 512, height = this.software ? 180 : 288;
    const proxy = new Reflector(new THREE.PlaneGeometry(1, 1), {
      textureWidth: width, textureHeight: height, multisample: 0, clipBias: .002,
    });
    proxy.rotation.x = -Math.PI / 2;
    proxy.camera.layers.set(REFLECTION_LAYER);
    this.proxies[0] = proxy;
    this.imagePixel.value.set(1 / width, 1 / height);
  }

  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, now: number, allowCapture = true): void {
    this.time.value = now * .001;
    if (!this.enabled.value || !this.surfaces.length) return;
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.direction);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const projectionScale = camera.projectionMatrix.elements[5];
    const projectionAspect = camera.projectionMatrix.elements[0];
    const dt = Math.max(0, now - this.lastFrame);
    const cut = this.lastFrameEye.distanceToSquared(camera.position) > 20 ** 2 ||
      this.lastFrameDirection.dot(this.direction) < .68 ||
      Math.abs(projectionScale - this.lastFrameProjection) > .24;
    this.lastFrame = now;
    this.lastFrameEye.copy(camera.position);
    this.lastFrameDirection.copy(this.direction);
    this.lastFrameProjection = projectionScale;
    if (cut) this.resetHistory();
    let active: WaterSurface | undefined;
    let nearest = 85;
    for (const surface of this.surfaces) {
      if (camera.position.y <= surface.y + .28 || camera.position.y >= surface.y + 38 ||
        !this.frustum.intersectsBox(surface.bounds)) continue;
      const gap = surface.bounds.distanceToPoint(camera.position) - (surface === this.active ? 6 : 0);
      if (gap < nearest) { nearest = gap; active = surface; }
    }
    const visibility = active
      ? (1 - THREE.MathUtils.smoothstep(-this.direction.y, .70, .97)) *
        (1 - THREE.MathUtils.smoothstep(nearest, 60, 85))
      : 0;
    if (!active || visibility < .001) {
      this.plane.value.y *= Math.exp(-dt / 75);
      return;
    }
    const moved = camera.position.distanceTo(this.lastEye);
    const turned = this.direction.dot(this.lastDirection);
    const lensChange = Math.max(Math.abs(projectionScale - this.lastProjectionScale),
      Math.abs(projectionAspect - this.lastProjectionAspect));
    const differentPlane = Math.abs(active.y - this.plane.value.x) > .20;
    const age = now - this.lastCapture;
    const cadence = this.software ? 145 : 80;
    const blendTime = this.software ? 125 : 70;
    const poseChanged = moved > .45 || turned < .999 || lensChange > .015;
    const significantChange = moved > 2.7 || turned < .988 || lensChange > .05;
    this.captureMix.value = this.previousImage.value ? THREE.MathUtils.smoothstep(age, 0, blendTime) : 1;
    if (this.current >= 0 && !differentPlane && (!allowCapture || !(age >= cadence &&
      (significantChange || (poseChanged && age >= cadence * 2))))) {
      const freshness = THREE.MathUtils.smoothstep(turned, .76, .985) *
        (1 - THREE.MathUtils.smoothstep(moved, 3.5, 13)) *
        (1 - THREE.MathUtils.smoothstep(lensChange, .055, .23));
      this.plane.value.y = THREE.MathUtils.lerp(this.plane.value.y, visibility * freshness, 1 - Math.exp(-dt / 46));
      return;
    }

    const next = this.current === 0 ? 1 : 0;
    if (!this.proxies[next]) {
      const width = this.software ? 320 : 512, height = this.software ? 180 : 288;
      const proxy = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: width, textureHeight: height, multisample: 0, clipBias: .002 });
      proxy.rotation.x = -Math.PI / 2;
      proxy.camera.layers.set(REFLECTION_LAYER);
      this.proxies[next] = proxy;
      this.imagePixel.value.set(1 / width, 1 / height);
    }
    const proxy = this.proxies[next];
    const lookAhead = Math.min(24, (camera.position.y - active.y) / Math.max(.22, -this.direction.y));
    this.probe.copy(camera.position).addScaledVector(this.direction, lookAhead);
    active.bounds.clampPoint(this.probe, this.probe);
    proxy.position.copy(this.probe).setY(active.y);
    proxy.updateMatrixWorld(true);
    const budget = this.software ? 24 : 56;
    const visible = this.visibleScenery;
    visible.length = 0;
    for (const entry of this.scenery) {
      if (!entry.mesh.visible) continue;
      const distance = entry.bounds.distanceToPoint(proxy.position);
      if (!(distance < 92)) continue;
      entry.distance = distance;
      entry.retained = this.scenerySelection.has(entry.mesh) ? 9 : 0;
      entry.layerMask = entry.mesh.layers.mask;
      visible.push(entry);
    }
    visible.sort(byReflectionScore);
    if (visible.length > budget) visible.length = budget;
    const updateShadows = renderer.shadowMap.needsUpdate;
    try {
      for (const { mesh } of visible) mesh.layers.enable(REFLECTION_LAYER);
      renderer.shadowMap.needsUpdate = false;
      proxy.onBeforeRender(renderer, scene, camera, proxy.geometry, proxy.material as THREE.ShaderMaterial, this.renderGroup);
    } finally {
      for (const { mesh, layerMask } of visible) mesh.layers.mask = layerMask;
      renderer.shadowMap.needsUpdate = updateShadows;
    }
    if (!differentPlane && this.image.value) {
      this.previousImage.value = this.image.value;
      this.previousMatrix.value.copy(this.matrix.value);
      // On a slow frame the new capture must carry more weight. Otherwise
      // consecutive refreshes would keep displaying the previous frame at mix 0.
      this.captureMix.value = THREE.MathUtils.smoothstep(dt, 0, blendTime);
    } else {
      this.previousImage.value = null;
      this.captureMix.value = 1;
      this.plane.value.y = 0;
    }
    this.image.value = proxy.getRenderTarget().texture;
    this.matrix.value.copy((proxy.material as THREE.ShaderMaterial).uniforms.textureMatrix.value)
      .multiply(this.inverse.copy(proxy.matrixWorld).invert());
    this.plane.value.x = active.y;
    this.active = active;
    this.current = next;
    this.scenerySelection.clear();
    for (const { mesh } of visible) this.scenerySelection.add(mesh);
    this.lastCapture = now;
    this.lastEye.copy(camera.position);
    this.lastDirection.copy(this.direction);
    this.lastProjectionScale = projectionScale;
    this.lastProjectionAspect = projectionAspect;
  }

  resetHistory(): void {
    this.image.value = null;
    this.previousImage.value = null;
    this.plane.value.set(-100000, 0);
    this.current = -1;
    this.active = undefined;
    this.scenerySelection.clear();
    this.lastCapture = -Infinity;
    this.lastEye.setScalar(Infinity);
  }

  private releaseCapture(): void {
    for (const proxy of this.proxies) {
      proxy.geometry.dispose();
      proxy.dispose();
    }
    this.proxies.length = 0;
    this.resetHistory();
  }

  dispose(): void { this.releaseCapture(); }
}
