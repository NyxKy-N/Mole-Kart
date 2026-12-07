import * as THREE from 'three';
import { isGlacierTrack } from '../types';

type IceSurface = 'smooth' | 'rough' | 'snow';

export function iceSurface(track: string, label: string): IceSurface | undefined {
  if (!isGlacierTrack(track) || /water|glass|lava|magma/.test(label)) return;
  // The original glacier meshes use material IDs inherited from the volcano exporter.
  if (/snow|volcano-(?:sandv2_sta|sideyb2_sta|volcano_sta(?:06|10|25))|ice-massif_i[12]/.test(label)) return 'snow';
  if (/ice-ground_i|volcano-(?:groundv_sta|volcano_sta21)/.test(label)) return 'smooth';
  if (/ice[-_](?:cave_i|join_[12]|quicken_i)|ice18-cave_i|volcano-(?:material #105|volcano_sta22)/.test(label)) return 'rough';
}

export function useIceSurface(material: THREE.MeshStandardMaterial, kind: IceSurface,
  active: { value: number }, skyColor: THREE.Color, sky: THREE.CubeTexture | null): void {
  material.roughness = kind === 'smooth' ? .42 : kind === 'rough' ? .76 : .98;
  material.metalness = 0;
  // The ice switch owns the entire glossy term. Snow stays matte, with its original albedo.
  material.envMapIntensity = 0;
  if (kind === 'snow') return;
  const shadowShader = material.onBeforeCompile;
  material.customProgramCacheKey = () => `ultra-ice-${kind}-${Number(!!sky)}`;
  material.onBeforeCompile = (shader, renderer) => {
    shadowShader.call(material, shader, renderer);
    shader.uniforms.iceEnabled = active;
    shader.uniforms.iceSkyColor = { value: skyColor };
    if (sky) shader.uniforms.iceSky = { value: sky };
    shader.vertexShader = 'varying vec3 iceWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      iceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #include <project_vertex>
    `);
    shader.fragmentShader = `
      varying vec3 iceWorld;
      uniform float iceEnabled;
      uniform vec3 iceSkyColor;
      ${sky ? 'uniform samplerCube iceSky;' : ''}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      if (iceEnabled > .5) {
        vec3 iceNormal = inverseTransformDirection(normal, viewMatrix);
        vec3 iceView = normalize(cameraPosition - iceWorld);
        float iceGrazing = pow(1.0 - clamp(dot(iceView, iceNormal),0.0,1.0), 3.0);
        float iceFloor = smoothstep(.55,.92,iceNormal.y);
        vec3 iceDir = reflect(-iceView, iceNormal);
        vec3 iceSample = ${sky ? 'textureCube(iceSky, vec3(-iceDir.x, iceDir.yz)).rgb' : 'iceSkyColor'};
        iceSample = mix(iceSkyColor, iceSample, ${kind === 'smooth' ? '.52' : '.16'});
        // Tint the glint with the original surface so painted lines and ice patterns stay legible.
        vec3 iceLight = min(iceSample, vec3(.82)) * (.34 + .66 * diffuseColor.rgb);
        outgoingLight = mix(outgoingLight, iceLight, iceFloor * iceGrazing * ${kind === 'smooth' ? '.34' : '.13'});
      }
      #include <opaque_fragment>
    `);
  };
}
