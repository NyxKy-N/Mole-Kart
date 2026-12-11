/* @internal provenance:NyxKy */
import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';

const CYCLE = 4.65;
const LIFT = 8.5;

export function crusherLift(time: number): number {
  const phase = ((time % CYCLE) + CYCLE) % CYCLE;
  if (phase < 0.9) return 0;
  if (phase < 2.25) return LIFT * THREE.MathUtils.smoothstep(phase, 0.9, 2.25);
  if (phase < 4.0) return LIFT;
  return LIFT * (1 - ((phase - 4.0) / (CYCLE - 4.0)) ** 2);
}

interface Crusher {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  rest: THREE.Vector3;
  up: THREE.Vector3;
  center: THREE.Vector3;
  shadow: THREE.Mesh;
  halfX: number;
  halfZ: number;
  height: number;
  phase: number;
  lift: number;
}

export class IceCrushers {
  private readonly obstacles: Crusher[] = [];
  private readonly shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly shadowMaterial = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'varying vec2 vUv; void main() { gl_FragColor = vec4(.06,.18,.27,.54 * (1.0 - smoothstep(.19,.5,length(vUv-.5)))); }',
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  constructor(root: THREE.Group, scene: THREE.Scene, collision: TrackCollision) {
    root.updateMatrixWorld(true);
    root.traverseVisible(obj => {
      if (!(obj instanceof THREE.Mesh) || !obj.parent || ![obj.material].flat().some(mat => /^trap_int[-_]/i.test(mat.name))) return;
      const bounds = new THREE.Box3().setFromObject(obj, true);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const floor = collision.raycastRoadColumn(center.x, center.z, bounds.min.y);
      if (!floor.hit || Math.abs(floor.y - bounds.min.y) > 18 || size.y < 1) return;
      const inverse = obj.parent.matrixWorld.clone().invert();
      const up = new THREE.Vector3(0, 1, 0).applyMatrix4(inverse)
        .sub(new THREE.Vector3().applyMatrix4(inverse));
      const rest = obj.position.clone().addScaledVector(up, floor.y - bounds.min.y);
      center.y = floor.y;
      const shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
      shadow.position.copy(center).addScaledVector(floor.normal, 0.08);
      shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), floor.normal);
      shadow.scale.set(size.x * 1.25, 1, size.z * 1.25);
      scene.add(shadow);
      // The texture's axes may be rotated by the GLB exporter. Use the horizontal mesh footprint.
      this.obstacles.push({ mesh: obj, start: obj.position.clone(), rest, up, center, shadow,
        halfX: size.x * 0.43, halfZ: size.z * 0.43, height: size.y,
        phase: (this.obstacles.length * 1.57) % CYCLE, lift: 0 });
    });
    this.reset();
  }

  reset(): void {
    for (const obstacle of this.obstacles) this.setLift(obstacle, crusherLift(obstacle.phase));
  }

  private setLift(obstacle: Crusher, lift: number): void {
    obstacle.lift = lift;
    obstacle.mesh.position.copy(obstacle.rest).addScaledVector(obstacle.up, lift);
  }

  update(clock: number, karts: readonly KartEntity[], authoritative: boolean,
    onImpact: (point: THREE.Vector3) => void, onCrush: (kart: KartEntity) => void): void {
    for (const obstacle of this.obstacles) {
      const previous = obstacle.lift;
      const lift = crusherLift(clock + obstacle.phase);
      this.setLift(obstacle, lift);
      if (previous > 0.1 && lift <= 0.1) onImpact(obstacle.center);
      for (const kart of karts) {
        if (kart.finished || kart.respawnBlinkTimer > 0) continue;
        const x = kart.pos.x - obstacle.center.x;
        const z = kart.pos.z - obstacle.center.z;
        const penX = obstacle.halfX + 0.92 - Math.abs(x);
        const penZ = obstacle.halfZ + 0.92 - Math.abs(z);
        if (penX <= 0 || penZ <= 0) continue;
        const bottom = obstacle.center.y + lift;
        if (kart.pos.y + 1.55 <= bottom || kart.pos.y >= bottom + obstacle.height) continue;
        if (authoritative && previous > lift + 0.1 && kart.pos.y + 1.55 <= bottom + previous - lift &&
          kart.invincibleTimer <= 0 && kart.scaleBigTimer <= 0 && kart.spinoutTimer <= 0) onCrush(kart);
        if (kart.controlType === 'remote') continue;
        const nx = penX < penZ ? (x < 0 ? -1 : 1) : 0;
        const nz = nx === 0 ? (z < 0 ? -1 : 1) : 0;
        const depth = Math.min(penX, penZ) + 0.025;
        kart.pos.x += nx * depth;
        kart.pos.z += nz * depth;
        const into = kart.vel.x * nx + kart.vel.z * nz;
        if (into >= 0) continue;
        kart.vel.x -= into * 1.15 * nx;
        kart.vel.z -= into * 1.15 * nz;
        kart.forwardSpeed = Math.min(kart.forwardSpeed,
          Math.max(0, kart.vel.x * Math.sin(kart.yaw) + kart.vel.z * Math.cos(kart.yaw)));
      }
    }
  }

  public getDynamicNodes(): THREE.Object3D[] {
    return this.obstacles.map(o => o.mesh);
  }

  dispose(): void {
    for (const { mesh, start, shadow } of this.obstacles) {
      mesh.position.copy(start);
      shadow.removeFromParent();
    }
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
  }
}
/*! @preserve nk-sig:NyxKy */
