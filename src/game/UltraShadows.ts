import * as THREE from 'three';

const SUN_SHADOW = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';

// Keep the near sun's direct light and blend two shadow maps into its contribution.
const SHADOW_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(SUN_SHADOW, `
  if (directLight.visible && receiveShadow) {
    vec4 nearProjected = vDirectionalShadowCoord[ i ];
    vec2 nearUv = nearProjected.xy / nearProjected.w;
    vec2 nearEdge = min(nearUv, 1.0 - nearUv);
    float nearWeight = smoothstep(.015,.16,min(nearEdge.x,nearEdge.y));
    float nearShade = 1.0;
    if (nearWeight > 0.0) {
      nearShade = getShadow(directionalShadowMap[ i ], directionalLightShadow.shadowMapSize,
        directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias,
        directionalLightShadow.shadowRadius, nearProjected);
    }
    float distanceShade = 1.0;
    #if NUM_DIR_LIGHT_SHADOWS > 1 && UNROLLED_LOOP_INDEX == 0
      if (nearWeight < .999) {
        vec4 farProjected = vDirectionalShadowCoord[1];
        vec2 farUv = farProjected.xy / farProjected.w;
        vec2 farEdge = min(farUv,1.0-farUv);
        float farWeight = smoothstep(.015,.20,min(farEdge.x,farEdge.y));
        if (farWeight > 0.0) {
          DirectionalLightShadow farLight = directionalLightShadows[1];
          float farShade = getShadow(directionalShadowMap[1],farLight.shadowMapSize,farLight.shadowIntensity,
            farLight.shadowBias,farLight.shadowRadius,farProjected);
          distanceShade = mix(1.0,farShade,farWeight);
        }
      }
    #endif
    directLight.color *= mix(distanceShade, nearShade, nearWeight);
  }
`);

export function useBlendedShadows(material: THREE.MeshStandardMaterial): void {
  material.customProgramCacheKey = () => 'ultra-directional-shadow-fade';
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', SHADOW_LIGHTS);
  };
}

export class ShadowWindow {
  private readonly axisX = new THREE.Vector3();
  private readonly axisY = new THREE.Vector3();
  private readonly axisZ = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly center = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private lastMs = -Infinity;

  constructor(readonly light: THREE.DirectionalLight, private readonly radius: number,
    size: number, far: number, intensity: number) {
    const shadow = light.shadow;
    shadow.mapSize.setScalar(size);
    Object.assign(shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: .5, far });
    shadow.camera.updateProjectionMatrix();
    shadow.bias = -.00020;
    shadow.normalBias = radius > 50 ? .32 : .10;
    shadow.radius = radius > 50 ? 3 : 2;
    shadow.intensity = intensity;
    shadow.autoUpdate = false;
  }

  update(point: THREE.Vector3, lightVector: THREE.Vector3, now: number, interval: number, force = false): void {
    if (!this.light.castShadow) return;
    const age = now - this.lastMs;
    const drift = this.center.distanceToSquared(point);
    if (!force && age < interval && drift < (this.radius * .19) ** 2) return;
    this.axisZ.copy(lightVector).normalize();
    this.axisX.crossVectors(this.up, this.axisZ).normalize();
    this.axisY.crossVectors(this.axisZ, this.axisX);
    const texel = this.radius * 2 / this.light.shadow.mapSize.x;
    const snap = (value: number) => Math.round(value / texel) * texel;
    this.focus.copy(point)
      .addScaledVector(this.axisX, snap(point.dot(this.axisX)) - point.dot(this.axisX))
      .addScaledVector(this.axisY, snap(point.dot(this.axisY)) - point.dot(this.axisY));
    this.center.copy(this.focus);
    this.light.target.position.copy(this.focus);
    this.light.position.copy(this.focus).add(lightVector);
    this.light.shadow.needsUpdate = true;
    this.lastMs = now;
  }

  release(): void {
    this.light.shadow.map?.dispose();
    this.light.shadow.map = null;
    this.center.setScalar(Infinity);
    this.lastMs = -Infinity;
  }
}
