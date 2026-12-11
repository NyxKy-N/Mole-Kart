/* @internal provenance:NyxKy */
import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';

type Point = readonly [number, number, number];
const ruinFire: readonly (readonly [Point, number])[] = [
  [[-202.621, -4.95, 121.442], 0], [[107.561, 1.007, 100.236], -0.83],
  [[84.611, 1.823, 56.889], 2.83], [[17.106, 0.424, 66.205], -0.17],
  [[4.639, -2.764, 29.374], 1.92], [[-202.621, -4.95, 138.932], Math.PI],
];
const manorCacti: Readonly<Record<string, readonly Point[]>> = {
  mk1_manor: [[107.688, 31.913, 241.901], [102.122, 31.913, 241.512], [196.844, 31.913, 175.804],
    [197.306, 31.913, 170.68], [331.254, 31.913, 188.707], [324.507, 31.913, 188.541],
    [43.846, 31.947, 265.383], [356.116, 31.913, 92.493]],
  manor: [[342.801, 36.292, 99.996], [403.783, 34.302, 140], [413.307, 34.302, 140.913],
    [107.688, 30.448, 241.901], [102.122, 30.448, 241.512], [178.437, 32.475, 182.048],
    [179.105, 32.475, 177.089], [331.254, 34.302, 188.707], [324.507, 34.302, 188.541],
    [43.846, 31.947, 265.383], [356.116, 30.56, 92.493]],
};

interface FireTrap {
  zone: THREE.Group;
  warning: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  flame: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  phaseOffset: number;
}

export class CourseHazards {
  private readonly root = new THREE.Group();
  private readonly traps: FireTrap[] = [];
  private readonly cacti: THREE.Vector3[] = [];
  private readonly cooldowns = new Map<number, number>();
  private readonly testPoint = new THREE.Vector3();
  private readonly flameGeometry = new THREE.BufferGeometry();

  static create(scene: THREE.Scene, id: string, mirrored: boolean, collision: TrackCollision): CourseHazards | undefined {
    if (id === 'remains' || manorCacti[id]) return new CourseHazards(scene, id, mirrored, collision);
  }

  private constructor(scene: THREE.Scene, id: string, mirrored: boolean, collision: TrackCollision) {
    const sign = mirrored ? -1 : 1;
    const floor = ([x, y, z]: Point) => {
      const hit = collision.raycastRoadColumn(x * sign, z, y);
      return new THREE.Vector3(x * sign, hit.hit && Math.abs(hit.y - y) < 3.5 ? hit.y : y, z);
    };
    for (const p of manorCacti[id] ?? []) this.cacti.push(floor(p));
    if (id !== 'remains') return;
    const particles = new Float32Array(135 * 3);
    const layers = new Float32Array(135);
    for (let i = 0; i < particles.length / 3; i++) {
      const source = i % 7 - 3;
      particles[3 * i] = Math.sin(i * 2.39) * 1.2;
      particles[3 * i + 1] = (i * 0.618) % 1;
      particles[3 * i + 2] = source * 1.55 + Math.sin(i * 1.21) * 0.49;
      layers[i] = i % 9 < 6 ? 0 : i % 9 === 8 ? 2 : 1;
    }
    this.flameGeometry.setAttribute('position', new THREE.BufferAttribute(particles, 3));
    this.flameGeometry.setAttribute('aLayer', new THREE.BufferAttribute(layers, 1));
    for (const [index, [pos, yaw]] of ruinFire.entries()) {
      const zone = new THREE.Group();
      zone.name = 'ruins-fire-trap-' + (index + 1);
      zone.position.copy(floor(pos));
      zone.rotation.y = yaw * sign;
      const guide = new THREE.PlaneGeometry(3.9, 11.6, 2, 8).rotateX(-Math.PI / 2);
      const guidePos = guide.getAttribute('position');
      const groundProbe = new THREE.Vector3();
      for (let i = 0; i < guidePos.count; i++) {
        groundProbe.fromBufferAttribute(guidePos, i).applyAxisAngle(THREE.Object3D.DEFAULT_UP, zone.rotation.y).add(zone.position);
        const hit = collision.raycastRoadColumn(groundProbe.x, groundProbe.z, zone.position.y);
        if (hit.hit && Math.abs(hit.y - zone.position.y) <= 1.45) guidePos.setY(i, hit.y - zone.position.y + 0.07);
        else guidePos.setY(i, 0.08);
      }
      const warning = new THREE.Mesh(guide, new THREE.ShaderMaterial({
        uniforms: { uPulse: { value: 0 }, uFire: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform float uPulse, uFire;
          varying vec2 vUv;
          void main() {
            vec2 edge = min(vUv, 1.0 - vUv);
            float rim = 1.0 - smoothstep(0.018, 0.040, min(edge.x, edge.y * 3.0));
            float hatching = step(0.62, fract(vUv.y * 12.0 + abs(vUv.x - 0.5) * 2.0));
            float alpha = max(rim * 0.68, hatching * (1.0 - uFire * 0.65) * 0.30) * uPulse;
            gl_FragColor = vec4(mix(vec3(1.0, 0.65, 0.16), vec3(1.0, 0.27, 0.075), uFire), alpha);
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1,
      }));
      const flame = new THREE.Points(this.flameGeometry, new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uScale: { value: 300 }, uStrength: { value: 0 } },
        vertexShader: `
          uniform float uTime, uScale, uStrength;
          attribute float aLayer;
          varying float vAge, vLayer, vSeed;
          void main() {
            vLayer = aLayer;
            vSeed = position.y;
            vAge = fract(vSeed + uTime * (aLayer < 0.5 ? 2.35 : aLayer < 1.5 ? 0.8 : 1.48));
            float rise = aLayer < 0.5 ? 3.0 : aLayer < 1.5 ? 5.0 : 4.3;
            float sway = sin(position.z * 2.0 + uTime * 5.0 + vAge * 4.0);
            vec3 p = vec3(position.x * (1.0 - 0.45 * vAge) + sway * vAge * 0.45,
              0.18 + rise * vAge * uStrength, position.z + sway * vAge * 0.34);
            if (aLayer > 0.5 && aLayer < 1.5) p.x += vAge * 0.75;
            vec4 view = modelViewMatrix * vec4(p, 1.0);
            float size = aLayer < 0.5 ? 1.36 - vAge * 0.63 : aLayer < 1.5 ? 0.95 + vAge : 0.17;
            gl_PointSize = clamp(uScale * size / max(1.0, -view.z), 1.0, 72.0);
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          uniform float uStrength;
          varying float vAge, vLayer, vSeed;
          void main() {
            vec2 uv = gl_PointCoord * 2.0 - 1.0;
            uv.x += sin(uv.y * 3.7 + vSeed * 8.0) * 0.15;
            float falloff = 1.0 - smoothstep(0.06, 1.0, length(uv * vec2(vLayer < 0.5 ? 1.65 : 1.0, 1.0)));
            vec3 rgb = mix(vec3(1.0, 0.75, 0.18), vec3(0.93, 0.18, 0.025), vAge);
            float alpha = falloff * (1.0 - vAge) * 0.88;
            if (vLayer > 0.5 && vLayer < 1.5) {
              rgb = vec3(0.24, 0.205, 0.17);
              alpha = falloff * sin(vAge * 3.14159) * 0.25;
            } else if (vLayer > 1.5) {
              rgb = vec3(1.0, 0.58, 0.11);
              alpha = falloff * (1.0 - vAge) * 0.94;
            }
            gl_FragColor = vec4(rgb, alpha * uStrength);
          }`,
        transparent: true, depthWrite: false,
      }));
      flame.frustumCulled = false;
      flame.visible = warning.visible = false;
      zone.add(warning, flame);
      this.traps.push({ zone, warning, flame, phaseOffset: (index * 1.17) % 5.4 });
      this.root.add(zone);
    }
    scene.add(this.root);
    this.root.updateMatrixWorld(true);
  }

  resize(height: number): void {
    for (const { flame } of this.traps) flame.material.uniforms.uScale.value = height * 0.37;
  }

  update(clock: number, running: boolean, karts: readonly KartEntity[], authoritative: boolean,
    stun: (kart: KartEntity, fire: boolean) => void): void {
    for (const { zone, warning, flame, phaseOffset } of this.traps) {
      const phase = (clock + phaseOffset) % 5.4;
      const warningOn = phase >= 2.45 && phase < 3.55;
      flame.visible = running && phase >= 3.55 && phase < 4.7;
      warning.visible = running && (warningOn || flame.visible);
      warning.material.uniforms.uPulse.value = warningOn ? 0.64 + 0.25 * Math.sin(phase * 21) : 0.95;
      warning.material.uniforms.uFire.value = Number(flame.visible);
      flame.material.uniforms.uTime.value = phase;
      flame.material.uniforms.uStrength.value = THREE.MathUtils.smoothstep(phase, 3.55, 3.70) *
        (1 - THREE.MathUtils.smoothstep(phase, 4.45, 4.7));
      zone.visible = warning.visible || flame.visible;
    }
    if (!running || !authoritative) return;
    for (const kart of karts) {
      if (kart.finished || kart.respawnBlinkTimer > 0 || kart.invincibleTimer > 0 || kart.scaleBigTimer > 0 ||
        kart.autopilotTimer > 0 || clock < (this.cooldowns.get(kart.id) ?? 0)) continue;
      const fire = this.traps.some(({ zone, flame }) => {
        if (!flame.visible || zone.position.distanceToSquared(kart.pos) > 85) return false;
        const local = zone.worldToLocal(this.testPoint.copy(kart.pos));
        return Math.abs(local.x) <= 2.25 && Math.abs(local.z) <= 6.15 && local.y >= -1.05 && local.y <= 3.5;
      });
      if (!fire && !this.cacti.some(p => Math.abs(p.y - kart.pos.y) < 1.5 &&
        (p.x - kart.pos.x) ** 2 + (p.z - kart.pos.z) ** 2 < 1.28 ** 2)) continue;
      this.cooldowns.set(kart.id, clock + 1.85);
      stun(kart, fire);
    }
  }

  setLowQuality(low: boolean): void { this.flameGeometry.setDrawRange(0, low ? 63 : 135); }
  reset(): void { this.cooldowns.clear(); }

  dispose(): void {
    this.root.removeFromParent();
    for (const { flame, warning } of this.traps) {
      flame.material.dispose();
      warning.material.dispose();
      warning.geometry.dispose();
    }
    this.flameGeometry.dispose();
  }
}
/*! build-ref:NyxKy */
