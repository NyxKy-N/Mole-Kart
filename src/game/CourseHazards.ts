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
  warning: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  flame: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  phaseOffset: number;
}

export class CourseHazards {
  private readonly root = new THREE.Group();
  private readonly traps: FireTrap[] = [];
  private readonly cacti: THREE.Vector3[] = [];
  private readonly cooldowns = new Map<number, number>();
  private readonly testPoint = new THREE.Vector3();
  private readonly warningGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-1.85, 0.08, -5.7), new THREE.Vector3(1.85, 0.08, -5.7),
    new THREE.Vector3(1.85, 0.08, 5.7), new THREE.Vector3(-1.85, 0.08, 5.7),
  ]);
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
    const particles = new Float32Array(66 * 3);
    for (let i = 0; i < particles.length / 3; i++) {
      particles[3 * i] = Math.sin(i * 2.4) * 1.55;
      particles[3 * i + 1] = (i * 0.618) % 1;
      particles[3 * i + 2] = (i * 3.37) % 10.8 - 5.4;
    }
    this.flameGeometry.setAttribute('position', new THREE.BufferAttribute(particles, 3));
    for (const [index, [pos, yaw]] of ruinFire.entries()) {
      const zone = new THREE.Group();
      zone.name = 'ruins-fire-trap-' + (index + 1);
      zone.position.copy(floor(pos));
      zone.rotation.y = yaw * sign;
      const warning = new THREE.LineLoop(this.warningGeometry,
        new THREE.LineBasicMaterial({ color: 0xff813e, transparent: true }));
      const flame = new THREE.Points(this.flameGeometry, new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
        vertexShader: `
          uniform float uTime, uScale;
          varying float heat;
          void main() {
            heat = fract(position.y + uTime * 2.8);
            vec3 p = vec3(position.x * (1.0 - 0.46 * heat), 0.2 + heat * 3.15,
              position.z + sin(position.z * 3.2 + uTime * 6.0) * heat * 0.3);
            vec4 view = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = clamp(uScale * (1.18 - heat * 0.55) / max(1.0, -view.z), 1.0, 40.0);
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          varying float heat;
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            float alpha = (1.0 - smoothstep(0.08, 1.0, d)) * (1.0 - heat * 0.8);
            vec3 rgb = mix(vec3(1.0, 0.78, 0.27), vec3(1.0, 0.20, 0.045), heat);
            gl_FragColor = vec4(rgb, alpha * 0.59);
          }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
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
      warning.material.opacity = warningOn ? 0.5 + 0.35 * Math.sin(phase * 28) : 0.85;
      flame.material.uniforms.uTime.value = clock;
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

  setLowQuality(low: boolean): void { this.flameGeometry.setDrawRange(0, low ? 32 : 66); }
  reset(): void { this.cooldowns.clear(); }

  dispose(): void {
    this.root.removeFromParent();
    for (const { flame, warning } of this.traps) {
      flame.material.dispose();
      warning.material.dispose();
    }
    this.flameGeometry.dispose();
    this.warningGeometry.dispose();
  }
}
