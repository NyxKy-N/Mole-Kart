import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';
import type { GroundHit, TrackCollision } from './TrackCollision';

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
  private readonly halfSize = new THREE.Vector3();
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

  update(point: THREE.Vector3, lightVector: THREE.Vector3, now: number, interval: number, force = false): boolean {
    if (!this.light.castShadow) return false;
    const age = now - this.lastMs;
    const drift = this.center.distanceToSquared(point);
    if (!force && age < interval && drift < (this.radius * .19) ** 2) return false;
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
    return true;
  }

  bakeStatic(bounds: THREE.Box3, lightVector: THREE.Vector3): void {
    if (!this.light.castShadow || bounds.isEmpty()) return;
    bounds.getCenter(this.focus);
    bounds.getSize(this.halfSize).multiplyScalar(0.5);
    this.axisZ.copy(lightVector).normalize();
    this.axisX.crossVectors(this.up, this.axisZ).normalize();
    this.axisY.crossVectors(this.axisZ, this.axisX);
    const halfW = THREE.MathUtils.clamp(
      Math.abs(this.axisX.x) * this.halfSize.x + Math.abs(this.axisX.y) * this.halfSize.y + Math.abs(this.axisX.z) * this.halfSize.z + 8,
      60,
      260,
    );
    const halfH = THREE.MathUtils.clamp(
      Math.abs(this.axisY.x) * this.halfSize.x + Math.abs(this.axisY.y) * this.halfSize.y + Math.abs(this.axisY.z) * this.halfSize.z + 8,
      60,
      260,
    );
    const halfD = Math.abs(this.axisZ.x) * this.halfSize.x + Math.abs(this.axisZ.y) * this.halfSize.y + Math.abs(this.axisZ.z) * this.halfSize.z;
    const shadow = this.light.shadow;
    Object.assign(shadow.camera, {
      left: -halfW,
      right: halfW,
      top: halfH,
      bottom: -halfH,
      near: 1,
      far: halfD * 2 + 120,
    });
    shadow.camera.updateProjectionMatrix();
    this.center.copy(this.focus);
    this.light.target.position.copy(this.focus);
    this.light.position.copy(this.focus).addScaledVector(this.axisZ, halfD + 40);
    shadow.needsUpdate = true;
    this.lastMs = performance.now();
  }

  release(): void {
    this.light.shadow.map?.dispose();
    this.light.shadow.map = null;
    this.center.setScalar(Infinity);
    this.lastMs = -Infinity;
  }
}

/* @internal provenance:NyxKy */
interface Caster {
  matrix: THREE.Matrix4;
  visible: boolean;
  restore: () => void;
}

interface KartShadow {
  visual: KartEntity['visual'];
  revision: number;
  layerY: number | undefined;
  near: boolean;
  dirty: boolean;
  invalidate: () => void;
  nodes: THREE.Object3D[];
  meshes: THREE.Mesh[];
  casters: Map<THREE.Mesh, Caster>;
  contacts: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[];
}

const CONTACT_UP = new THREE.Vector3(0, 1, 0);
const isTransparent = (material: THREE.Material) => material.transparent;

export class UltraKartShadows {
  private readonly states = new Map<KartEntity, KartShadow>();
  private readonly position = new THREE.Vector3();
  private readonly wheelPosition = new THREE.Vector3();
  private readonly ground: GroundHit = { hit: false, y: -999, surface: 'air', normal: new THREE.Vector3() };
  private previousMs = 0;

  constructor(private readonly group: THREE.Group, private readonly geometry: THREE.PlaneGeometry,
    private readonly material: THREE.MeshBasicMaterial, private readonly farCamera: THREE.Camera) {}

  private makeState(kart: KartEntity): KartShadow {
    const state: KartShadow = {
      visual: kart.visual,
      revision: kart.renderPoseRevision, layerY: undefined, near: false, casters: new Map(), contacts: [],
      dirty: true, invalidate: () => { state.dirty = true; }, nodes: [], meshes: [],
    };
    const contactCount = kart.visual.frontWheels.length + kart.visual.rearWheels.length;
    for (let i = 0; i < contactCount; i++) {
      const patch = new THREE.Mesh(this.geometry, this.material.clone());
      patch.material.opacity = 0;
      patch.visible = false;
      this.group.add(patch);
      state.contacts.push(patch);
    }
    return state;
  }

  prewarm(karts: readonly KartEntity[]): void {
    for (const kart of karts) {
      let state = this.states.get(kart);
      if (!state || state.visual !== kart.visual) {
        if (state) this.remove(state);
        state = this.makeState(kart);
        this.states.set(kart, state);
      }
      if (state.dirty) this.updateRegistration(state);
      for (const mesh of state.meshes) {
        const opaque = Array.isArray(mesh.material) ? !mesh.material.some(isTransparent) : !mesh.material.transparent;
        if (opaque && !state.casters.has(mesh)) {
          state.casters.set(mesh, this.registerCaster(mesh));
        }
      }
    }
  }

  private updateRegistration(state: KartShadow): void {
    this.clearRegistration(state);
    state.visual.root.traverse(object => {
      state.nodes.push(object);
      object.addEventListener('childadded', state.invalidate);
      object.addEventListener('childremoved', state.invalidate);
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) state.meshes.push(mesh);
    });
    state.dirty = false;
  }

  private registerCaster(mesh: THREE.Mesh): Caster {
    const originalCast = mesh.castShadow;
    const before = mesh.onBeforeShadow;
    const after = mesh.onAfterShadow;
    let drawCount = 0;
    // Three filters shadow casters with the main camera's layers. Exclude karts
    // from the slow static map with a zero draw range, restored after each draw.
    mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, material, group) => {
      before.call(mesh, renderer, object, camera, shadowCamera, geometry, material, group);
      if (shadowCamera !== this.farCamera) return;
      drawCount = geometry.drawRange.count;
      geometry.drawRange.count = 0;
    };
    mesh.onAfterShadow = (renderer, object, camera, shadowCamera, geometry, material, group) => {
      if (shadowCamera === this.farCamera) geometry.drawRange.count = drawCount;
      after.call(mesh, renderer, object, camera, shadowCamera, geometry, material, group);
    };
    return {
      matrix: new THREE.Matrix4(), visible: false,
      restore: () => {
        mesh.castShadow = originalCast;
        mesh.onBeforeShadow = before;
        mesh.onAfterShadow = after;
      },
    };
  }

  update(karts: readonly KartEntity[], collision: TrackCollision, eye: THREE.Vector3,
    center: THREE.Vector3, now: number): boolean {
    const dt = Math.min(120, this.previousMs ? now - this.previousMs : 16);
    this.previousMs = now;
    let updateNear = false;
    for (const [kart, state] of this.states) {
      if (karts.includes(kart)) continue;
      this.remove(state);
      this.states.delete(kart);
      updateNear = true;
    }
    for (const kart of karts) {
      const root = kart.visual.root;
      this.position.setFromMatrixPosition(root.matrixWorld);
      let state = this.states.get(kart);
      if (!state || state.visual !== kart.visual) {
        if (state) this.remove(state);
        state = this.makeState(kart);
        this.states.set(kart, state);
      }
      if (state.dirty) {
        this.updateRegistration(state);
        updateNear = true;
      }
      const reset = state.revision !== kart.renderPoseRevision;
      if (reset) {
        state.revision = kart.renderPoseRevision;
        state.layerY = undefined;
        for (const patch of state.contacts) patch.material.opacity = 0;
      }
      state.near = this.position.distanceToSquared(center) < (state.near ? 63 : 57) ** 2;
      for (const mesh of state.meshes) {
        let caster = state.casters.get(mesh);
        const opaque = Array.isArray(mesh.material) ? !mesh.material.some(isTransparent) : !mesh.material.transparent;
        if (!opaque) {
          if (caster) {
            caster.restore();
            state.casters.delete(mesh);
            updateNear = true;
          }
          continue;
        }
        if (!caster) {
          caster = this.registerCaster(mesh);
          state.casters.set(mesh, caster);
        }
        let visible = state.near && mesh.visible && root.visible;
        for (let parent = mesh.parent; visible && parent && parent !== root; parent = parent.parent) {
          visible = parent.visible;
        }
        if (mesh.castShadow !== visible) mesh.castShadow = visible;
        if (visible !== caster.visible || (visible && !caster.matrix.equals(mesh.matrixWorld))) {
          updateNear = true;
          caster.visible = visible;
          caster.matrix.copy(mesh.matrixWorld);
        }
      }
      const eyeDistance = this.position.distanceToSquared(eye);
      if (eyeDistance < 70 ** 2) {
        const visibility = 1 - THREE.MathUtils.smoothstep(eyeDistance, 52 ** 2, 70 ** 2);
        this.updateContacts(state, kart, collision, dt, visibility);
      } else {
        state.layerY = undefined;
        for (const patch of state.contacts) {
          patch.material.opacity = 0;
          patch.visible = false;
        }
      }
    }
    return updateNear;
  }

  private updateContacts(state: KartShadow, kart: KartEntity, collision: TrackCollision, dt: number, visibility: number): void {
    const { frontWheels, rearWheels, root } = kart.visual;
    const settle = kart.grounded && kart.renderHopOffset < .20;
    const groundY = this.position.y;
    if (settle) state.layerY = groundY;
    const layerY = state.layerY ?? groundY;
    const airGap = Math.max(0, groundY - layerY);
    for (let i = 0; i < frontWheels.length + rearWheels.length; i++) {
      const wheel = i < frontWheels.length ? frontWheels[i] : rearWheels[i - frontWheels.length];
      this.wheelPosition.setFromMatrixPosition(wheel.matrixWorld);
      let patch = state.contacts[i];
      if (!patch) {
        patch = new THREE.Mesh(this.geometry, this.material.clone());
        patch.material.opacity = 0;
        state.contacts[i] = patch;
        this.group.add(patch);
      }
      // In flight search around the departing deck, with no hits above the drawn kart.
      const up = kart.renderGroundNormal;
      const wheelSlope = ((this.position.x - this.wheelPosition.x) * up.x +
        (this.position.z - this.wheelPosition.z) * up.z) / Math.max(.45, up.y);
      const ceiling = Math.min(groundY + .47 * root.scale.y, layerY + (settle ? .60 : .48)) + wheelSlope;
      const hit = collision.raycastGround(this.wheelPosition.x, ceiling, this.wheelPosition.z, settle ? 1.1 : 1.6, 0, this.ground);
      const valid = hit.hit && hit.normal.y > .38 && !/^water|death$/.test(hit.surface);
      const target = valid && root.visible ? .68 * visibility * (settle ? 1 :
        .83 * (1 - THREE.MathUtils.smoothstep(Math.max(airGap, kart.renderHopOffset), .07, 2.45))) : 0;
      patch.material.opacity = THREE.MathUtils.lerp(patch.material.opacity, target, 1 - Math.exp(-dt / (settle ? 82 : 128)));
      patch.visible = valid && patch.material.opacity > .008;
      if (!valid) continue;
      patch.position.set(this.wheelPosition.x, hit.y + .036, this.wheelPosition.z);
      patch.quaternion.setFromUnitVectors(CONTACT_UP, hit.normal);
      patch.rotateY(kart.renderYaw);
      patch.scale.set(.73 * root.scale.x, 1, .9 * root.scale.z);
      patch.updateMatrixWorld();
    }
  }

  private clearRegistration(state: KartShadow): void {
    for (const caster of state.casters.values()) caster.restore();
    state.casters.clear();
    for (const node of state.nodes) {
      node.removeEventListener('childadded', state.invalidate);
      node.removeEventListener('childremoved', state.invalidate);
    }
    state.nodes.length = 0;
    state.meshes.length = 0;
  }

  private remove(state: KartShadow): void {
    this.clearRegistration(state);
    for (const patch of state.contacts) {
      patch.removeFromParent();
      patch.material.dispose();
    }
  }

  clear(): void {
    for (const state of this.states.values()) this.remove(state);
    this.states.clear();
    this.previousMs = 0;
  }
}
/*! nk-origin:NyxKy */
