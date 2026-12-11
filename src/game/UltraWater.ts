// @origin NyxKy
import * as THREE from 'three';
import type { LoadedTrack } from '../assets/AssetLoader';

type WaterKind = 'sea' | 'river' | 'lake' | 'shallow' | 'pool';
type WaterMaterial = THREE.MeshBasicMaterial | THREE.MeshStandardMaterial;

export interface StaticReflectionBinding {
  envMap: { value: THREE.CubeTexture };
  envFlip: { value: number };
  envReady: { value: number };
}

export interface WaterSurfaceInfo {
  bounds: THREE.Box3;
  y: number;
  kind: WaterKind;
}

const WATER: Record<WaterKind, readonly [color: number, sky: number, reflection: number, roughness: number, ripple: number]> = {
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

export class UltraWater {
  private readonly surfaces: WaterSurfaceInfo[] = [];
  private readonly enabled = { value: 1 };
  private readonly time = { value: 0 };
  private readonly skyColor = { value: new THREE.Color(0x9acde8) };
  private hasWaterMaterials = false;

  constructor(private readonly track: LoadedTrack, private readonly staticEnv: StaticReflectionBinding) {
    const color = track.meta.renderSettings.fogColor;
    if (track.meta.renderSettings.fog && color) this.skyColor.value.setRGB(...color);
  }

  hasWater(): boolean {
    return this.hasWaterMaterials;
  }

  getSurfaces(): readonly WaterSurfaceInfo[] {
    return this.surfaces;
  }

  material(mesh: THREE.Mesh, raw: THREE.Material): WaterMaterial | undefined {
    if (!(raw instanceof THREE.MeshBasicMaterial || raw instanceof THREE.MeshStandardMaterial) ||
      raw.blending === THREE.AdditiveBlending) return;
    const material = raw.name.toLowerCase();
    const kind = waterKind(this.track.meta.id, material) ??
      (/^(?:river-waterplane|waterblue)$/.test(mesh.name.toLowerCase()) && !/glass|lava|magma/.test(material)
        ? waterKind(this.track.meta.id, mesh.name.toLowerCase().replace('waterblue', 'water-01')) : undefined);
    if (!kind) return;
    this.hasWaterMaterials = true;
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox?.clone().applyMatrix4(mesh.matrixWorld);
    if (bounds && kind !== 'pool' && bounds.max.y - bounds.min.y < .28 &&
      Math.min(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) > 2.5) {
      this.surfaces.push({ bounds, y: (bounds.max.y + bounds.min.y) * .5, kind });
    }

    const [tint, skyStrength, reflection, rough, ripple] = WATER[kind];
    const copy = raw.clone();
    if (copy instanceof THREE.MeshStandardMaterial) {
      copy.roughness = rough;
      copy.envMapIntensity = .14;
    }
    const poolHeight = bounds ? THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, .37) : 1e5;
    const coast = bounds ? new THREE.Vector4(bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z) : new THREE.Vector4();
    copy.customProgramCacheKey = () => `ultra-water-static-${kind}`;
    copy.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, {
        waterEnabled: this.enabled,
        waterTime: this.time,
        waterEnv: this.staticEnv.envMap,
        waterEnvFlip: this.staticEnv.envFlip,
        waterEnvReady: this.staticEnv.envReady,
        waterTint: { value: new THREE.Color(tint) },
        waterSkyColor: this.skyColor,
        waterConfig: { value: new THREE.Vector4(skyStrength, reflection, rough, ripple) },
        waterBounds: { value: coast },
        poolHeight: { value: poolHeight },
      });
      shader.vertexShader = 'varying vec3 waterWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        waterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #include <project_vertex>
      `);
      shader.fragmentShader = `
        varying vec3 waterWorld;
        uniform float waterEnabled, waterTime, waterEnvFlip, waterEnvReady;
        uniform samplerCube waterEnv;
        uniform vec3 waterTint, waterSkyColor;
        uniform vec4 waterConfig, waterBounds;
        uniform float poolHeight;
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
          vec3 reflectedDir = reflect(-viewWater, normalize(vec3(waves.x*.032, 1.0, waves.y*.032)));
          reflectedDir.y = max(reflectedDir.y, 0.02);
          vec3 reflectedColor = waterEnvReady > .5
            ? textureCube(waterEnv, vec3(waterEnvFlip * reflectedDir.x, reflectedDir.yz), waterConfig.z * 2.2).rgb
            : waterSkyColor * (.68 + .32 * max(reflectedDir.y, 0.0));
          reflectedColor = min(reflectedColor, vec3(.92));
          float reflectionWeight = (waterConfig.x + waterConfig.y * .65) * (.10 + .90 * grazing);
          outgoingLight = mix(outgoingLight, reflectedColor, clamp(reflectionWeight, 0.0, .52));
        }
        ${kind === 'pool' ? 'outgoingLight = mix(oldWaterColor, outgoingLight, poolMask);' : ''}
        #include <opaque_fragment>
      `);
    };
    return copy;
  }

  configure(active: boolean): void {
    this.enabled.value = Number(active);
  }

  update(now: number): void {
    this.time.value = now * .001;
  }

  dispose(): void {
    this.surfaces.length = 0;
  }
}
/*! build-ref:NyxKy */
