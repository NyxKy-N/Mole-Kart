/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';
import { isGlacierTrack } from '../types';
import type { StaticReflectionBinding } from './UltraWater';

type IceSurface = 'smooth' | 'rough' | 'snow';

export function iceSurface(track: string, label: string): IceSurface | undefined {
  if (!isGlacierTrack(track) || /water|glass|lava|magma/.test(label)) return;
  // The original glacier meshes use material IDs inherited from the volcano exporter.
  if (/snow|volcano-(?:sandv2_sta|sideyb2_sta|volcano_sta(?:06|10|25))|ice-massif_i[12]/.test(label)) return 'snow';
  if (/ice-ground_i|volcano-(?:groundv_sta|volcano_sta21)/.test(label)) return 'smooth';
  if (/ice[-_](?:cave_i|join_[12]|quicken_i)|ice18-cave_i|volcano-(?:material #105|volcano_sta22)/.test(label)) return 'rough';
}

export function useIceSurface(material: THREE.MeshStandardMaterial, kind: IceSurface,
  active: { value: number }, skyColor: THREE.Color, staticEnv: StaticReflectionBinding): void {
  material.roughness = kind === 'smooth' ? .42 : kind === 'rough' ? .76 : .98;
  material.metalness = 0;
  // The ice switch owns the entire glossy term. Snow stays matte, with its original albedo.
  material.envMapIntensity = 0;
  if (kind === 'snow') return;
  const shadowShader = material.onBeforeCompile;
  material.customProgramCacheKey = () => `ultra-ice-static-${kind}`;
  material.onBeforeCompile = (shader, renderer) => {
    shadowShader.call(material, shader, renderer);
    shader.uniforms.iceEnabled = active;
    shader.uniforms.iceSkyColor = { value: skyColor };
    shader.uniforms.iceEnv = staticEnv.envMap;
    shader.uniforms.iceEnvFlip = staticEnv.envFlip;
    shader.uniforms.iceEnvReady = staticEnv.envReady;
    shader.vertexShader = 'varying vec3 iceWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      iceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #include <project_vertex>
    `);
    shader.fragmentShader = `
      varying vec3 iceWorld;
      uniform float iceEnabled, iceEnvFlip, iceEnvReady;
      uniform vec3 iceSkyColor;
      uniform samplerCube iceEnv;
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      if (iceEnabled > .5) {
        vec3 iceNormal = inverseTransformDirection(normal, viewMatrix);
        vec3 iceView = normalize(cameraPosition - iceWorld);
        float iceGrazing = pow(1.0 - clamp(dot(iceView, iceNormal),0.0,1.0), 3.0);
        float iceFloor = smoothstep(.55,.92,iceNormal.y);
        vec3 iceDir = reflect(-iceView, iceNormal);
        iceDir.y = max(iceDir.y, 0.02);
        vec3 iceSample = iceEnvReady > .5
          ? textureCube(iceEnv, vec3(iceEnvFlip * iceDir.x, iceDir.yz), ${kind === 'smooth' ? '0.6' : '2.4'}).rgb
          : iceSkyColor;
        iceSample = mix(iceSkyColor, iceSample, ${kind === 'smooth' ? '.62' : '.22'});
        // Tint the glint with the original surface so painted lines and ice patterns stay legible.
        vec3 iceLight = min(iceSample, vec3(.86)) * (.34 + .66 * diffuseColor.rgb);
        outgoingLight = mix(outgoingLight, iceLight, iceFloor * iceGrazing * ${kind === 'smooth' ? '.38' : '.15'});
      }
      #include <opaque_fragment>
    `);
  };
}
/*! @preserve provenance:NyxKy */
