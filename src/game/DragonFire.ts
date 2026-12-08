import * as THREE from 'three';
import type { NetItemEffectEvent } from '../types';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';

type FireEvent = Extract<NetItemEffectEvent, { kind: 'dragon_fire_launch' | 'dragon_fire_impact' }>;

export class DragonFire {
  private readonly core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.82, 2),
    new THREE.MeshBasicMaterial({ color: 0xffc14b }));
  private readonly halo = new THREE.Mesh(new THREE.SphereGeometry(1.17, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xff4a12, transparent: true, opacity: 0.52, depthWrite: false }));
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly contact = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private endClock = 0;
  private trailAt = 0;
  private nextShot = 0;

  constructor(scene: THREE.Scene, private readonly mouths: readonly THREE.Object3D[],
    private readonly collision: TrackCollision) {
    this.core.name = 'sky-dragon-fireball';
    this.core.add(this.halo);
    scene.add(this.core);
    this.reset();
  }

  reset(): void {
    this.core.visible = false;
    this.nextShot = 0;
  }

  receive(event: FireEvent, clock: number, vfx: VfxSystem | null): void {
    if (event.kind === 'dragon_fire_launch') {
      this.origin.set(...event.from);
      this.direction.set(...event.direction).normalize();
      this.core.position.copy(this.origin);
      this.endClock = event.clock + event.duration;
      this.trailAt = clock;
      this.core.visible = true;
      vfx?.spawnVolcanoTrail(this.origin);
    } else {
      this.core.visible = false;
      this.contact.set(...event.at);
      vfx?.spawnVolcanoImpactSparks(this.contact);
      vfx?.spawnVolcanoImpactSmoke(this.contact);
    }
  }

  update(clock: number, dt: number, active: boolean, authoritative: boolean, karts: readonly KartEntity[],
    vfx: VfxSystem | null, broadcast: (event: FireEvent) => void, stun: (kart: KartEntity) => void): void {
    if (this.core.visible) {
      this.segment.start.copy(this.core.position);
      const step = 33 * Math.min(dt, 0.12);
      const travel = authoritative
        ? this.collision.raycastCameraObstacles(this.segment.start, this.direction, step) : step;
      this.core.position.addScaledVector(this.direction, travel);
      this.core.rotation.z += 7 * dt;
      this.halo.scale.setScalar(1 + 0.12 * Math.sin(clock * 23));
      this.segment.end.copy(this.core.position);
      if (clock >= this.trailAt) {
        this.trailAt = clock + 0.04;
        vfx?.spawnVolcanoTrail(this.core.position);
      }
      const victim = authoritative && karts.find(kart => {
        if (kart.finished || kart.respawnBlinkTimer > 0) return false;
        this.center.copy(kart.pos).y += 0.65;
        this.segment.closestPointToPoint(this.center, true, this.contact);
        return this.contact.distanceToSquared(this.center) < 1.65 ** 2;
      });
      if (victim || travel < step - 0.001 || clock >= this.endClock) {
        if (authoritative) {
          const at = (victim ? this.contact : this.core.position).toArray();
          const event: FireEvent = { kind: 'dragon_fire_impact', at };
          this.receive(event, clock, vfx);
          broadcast(event);
          if (victim) stun(victim);
        } else {
          this.core.visible = false;
        }
      }
      return;
    }
    if (!active || !authoritative || clock < this.nextShot) return;
    this.nextShot = clock + 0.2;
    let closest = 40 ** 2;
    for (const mouth of this.mouths) {
      mouth.getWorldPosition(this.origin);
      for (const kart of karts) {
        if (kart.finished || kart.respawnBlinkTimer > 0) continue;
        this.target.copy(kart.pos).y += 0.75;
        const distanceSq = this.target.distanceToSquared(this.origin);
        if (distanceSq < 3 ** 2 || distanceSq >= closest) continue;
        this.center.subVectors(this.target, this.origin).normalize();
        const distance = Math.sqrt(distanceSq);
        if (this.collision.raycastCameraObstacles(this.origin, this.center, distance) < distance - 0.15) continue;
        closest = distanceSq;
        this.segment.start.copy(this.origin);
        this.segment.end.copy(this.target);
      }
    }
    if (closest === 40 ** 2) return;
    this.direction.subVectors(this.segment.end, this.segment.start).normalize();
    const from = this.segment.start.addScaledVector(this.direction, 1.15).toArray();
    const event: FireEvent = { kind: 'dragon_fire_launch', from, direction: this.direction.toArray(), duration: 1.5, clock };
    this.nextShot = clock + 3.8;
    this.receive(event, clock, vfx);
    broadcast(event);
  }

  dispose(): void {
    this.core.removeFromParent();
    this.core.geometry.dispose();
    this.core.material.dispose();
    this.halo.geometry.dispose();
    this.halo.material.dispose();
  }
}
