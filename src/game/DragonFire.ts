// @origin NyxKy
import * as THREE from 'three';
import type { NetItemEffectEvent } from '../types';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';

type FireEvent = Extract<NetItemEffectEvent, { kind: 'dragon_fire_launch' | 'dragon_fire_impact' }>;
type Launch = Extract<FireEvent, { kind: 'dragon_fire_launch' }>;

const WARNING_SECONDS = 0.62;
const SHOT_INTERVAL = 0.78;
const FIREBALLS_PER_BURST = 3;

interface Fireball {
  core: THREE.Mesh;
  halo: THREE.Mesh;
  warning: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  launch?: Launch;
  origin: THREE.Vector3;
  target: THREE.Vector3;
  trailAt: number;
}

export class DragonFire {
  private readonly coreGeometry = new THREE.IcosahedronGeometry(0.82, 2);
  private readonly coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffc14b });
  private readonly haloGeometry = new THREE.SphereGeometry(1.17, 12, 8);
  private readonly haloMaterial = new THREE.MeshBasicMaterial({
    color: 0xff4a12, transparent: true, opacity: 0.52, depthWrite: false,
  });
  private readonly ringGeometry = new THREE.RingGeometry(1.8, 2.15, 32).rotateX(-Math.PI / 2);
  private readonly shots: Fireball[] = [];
  private readonly mouthPosition = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly impact = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly contact = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private nextBurst = 0;
  private burst?: { shooter: number; kart: KartEntity; next: number; count: number; target: THREE.Vector3 };

  constructor(scene: THREE.Scene, private readonly mouths: readonly THREE.Object3D[],
    private readonly collision: TrackCollision,
    private readonly attack: (shooter: number, x: number, z: number, lockTime: number) => void) {
    for (let i = 0; i < FIREBALLS_PER_BURST; i++) {
      const core = new THREE.Mesh(this.coreGeometry, this.coreMaterial);
      core.name = 'sky-dragon-fireball';
      const halo = new THREE.Mesh(this.haloGeometry, this.haloMaterial);
      core.add(halo);
      const warning = new THREE.Mesh(this.ringGeometry, new THREE.MeshBasicMaterial({
        color: 0xff7629, opacity: 0.95, transparent: true, side: THREE.DoubleSide,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
      }));
      warning.name = 'sky-dragon-impact-warning';
      scene.add(core, warning);
      this.shots.push({ core, halo, warning, origin: new THREE.Vector3(), target: new THREE.Vector3(), trailAt: 0 });
    }
    this.reset();
  }

  reset(): void {
    this.burst = undefined;
    this.nextBurst = 0;
    for (const shot of this.shots) {
      shot.launch = undefined;
      shot.core.visible = shot.warning.visible = false;
    }
  }

  receive(event: FireEvent, clock: number, vfx: VfxSystem | null): void {
    const shot = this.shots[event.shot];
    if (!shot) return;
    if (event.kind === 'dragon_fire_launch') {
      shot.launch = event;
      shot.origin.set(...event.from);
      shot.target.set(...event.to);
      shot.warning.position.copy(shot.target).y += 0.12;
      shot.warning.visible = true;
      shot.core.visible = false;
      shot.trailAt = clock;
      this.attack(event.shooter, shot.target.x, shot.target.z, WARNING_SECONDS + 0.13);
      return;
    }
    shot.launch = undefined;
    shot.core.visible = shot.warning.visible = false;
    this.impact.set(...event.at);
    vfx?.spawnVolcanoImpactSparks(this.impact);
    vfx?.spawnVolcanoImpactSmoke(this.impact);
  }

  private aimAt(kart: KartEntity, output: THREE.Vector3): boolean {
    const ahead = this.target.copy(kart.pos);
    ahead.x += THREE.MathUtils.clamp(kart.vel.x * 0.48, -13, 13);
    ahead.z += THREE.MathUtils.clamp(kart.vel.z * 0.48, -13, 13);
    const floor = this.collision.raycastRoadColumn(ahead.x, ahead.z, kart.pos.y);
    if (floor.hit && Math.abs(floor.y - kart.pos.y) <= 14) {
      output.set(ahead.x, floor.y, ahead.z);
      return true;
    }
    const below = this.collision.raycastRoadColumn(kart.pos.x, kart.pos.z, kart.pos.y);
    if (!below.hit || Math.abs(below.y - kart.pos.y) > 14) return false;
    output.set(kart.pos.x, below.y, kart.pos.z);
    return true;
  }

  private startBurst(clock: number, karts: readonly KartEntity[]): void {
    this.nextBurst = clock + 0.25;
    let closest = 45 ** 2;
    let shooter = 0;
    let target: KartEntity | undefined;
    const point = this.contact;
    for (const [index, mouth] of this.mouths.entries()) {
      mouth.getWorldPosition(this.mouthPosition);
      for (const kart of karts) {
        if (kart.finished || kart.respawnBlinkTimer > 0) continue;
        const distanceSq = kart.pos.distanceToSquared(this.mouthPosition);
        if (distanceSq < 9 || distanceSq >= closest || !this.aimAt(kart, point)) continue;
        closest = distanceSq;
        shooter = index;
        target = kart;
        this.impact.copy(point);
      }
    }
    if (target) this.burst = { shooter, kart: target, count: 0, next: clock, target: this.impact.clone() };
  }

  update(clock: number, dt: number, active: boolean, authoritative: boolean, karts: readonly KartEntity[],
    vfx: VfxSystem | null, broadcast: (event: FireEvent) => void, stun: (kart: KartEntity) => void): void {
    for (const [index, shot] of this.shots.entries()) {
      const launch = shot.launch;
      if (!launch) continue;
      const windup = clock - launch.clock - WARNING_SECONDS;
      shot.warning.material.opacity = 0.7 + 0.26 * Math.sin(clock * 21);
      if (windup < 0) continue;
      if (!shot.core.visible) {
        const mouth = this.mouths[launch.shooter];
        if (mouth) mouth.getWorldPosition(shot.origin);
        this.direction.subVectors(shot.target, shot.origin).normalize();
        shot.origin.addScaledVector(this.direction, 1.25);
        shot.core.position.copy(shot.origin);
        shot.core.visible = true;
        vfx?.spawnVolcanoTrail(shot.origin);
      }
      const progress = Math.min(1, windup / launch.duration);
      this.segment.start.copy(shot.core.position);
      this.segment.end.lerpVectors(shot.origin, shot.target, progress);
      this.segment.end.y += 4 * launch.arc * progress * (1 - progress);
      this.direction.subVectors(this.segment.end, this.segment.start);
      const distance = this.direction.length();
      const travel = authoritative && distance > 0.02
        ? this.collision.raycastCameraObstacles(this.segment.start, this.direction.divideScalar(distance), distance)
        : distance;
      if (travel < distance) this.segment.end.lerpVectors(this.segment.start, this.segment.end, travel / distance);
      shot.core.position.copy(this.segment.end);
      shot.core.rotation.z += 7 * dt;
      shot.halo.scale.setScalar(1 + 0.12 * Math.sin(clock * 23));
      if (clock >= shot.trailAt) {
        shot.trailAt = clock + 0.04;
        vfx?.spawnVolcanoTrail(shot.core.position);
      }
      const victim = authoritative && karts.find(kart => {
        if (kart.finished || kart.respawnBlinkTimer > 0 || kart.invincibleTimer > 0 ||
          kart.scaleBigTimer > 0 || kart.autopilotTimer > 0 || kart.npcStunTimer > 0) return false;
        this.center.copy(kart.pos).y += 0.65;
        this.segment.closestPointToPoint(this.center, true, this.contact);
        return this.contact.distanceToSquared(this.center) < 1.65 ** 2;
      });
      if (victim || travel < distance - 0.005 || progress === 1) {
        if (authoritative) {
          const event: FireEvent = { kind: 'dragon_fire_impact', shot: index,
            at: (victim ? this.contact : shot.core.position).toArray() };
          this.receive(event, clock, vfx);
          broadcast(event);
          if (victim) stun(victim);
        } else {
          shot.launch = undefined;
          shot.core.visible = shot.warning.visible = false;
        }
      }
    }

    if (!active || !authoritative) return;
    if (!this.burst && clock >= this.nextBurst) this.startBurst(clock, karts);
    const burst = this.burst;
    if (!burst || clock < burst.next) return;
    if (!burst.kart.finished && burst.kart.respawnBlinkTimer <= 0) this.aimAt(burst.kart, burst.target);
    this.mouths[burst.shooter].getWorldPosition(this.mouthPosition);
    const distance = this.mouthPosition.distanceTo(burst.target);
    const event: Launch = { kind: 'dragon_fire_launch', shot: burst.count++, shooter: burst.shooter, clock,
      from: this.mouthPosition.toArray(), to: burst.target.toArray(),
      arc: THREE.MathUtils.clamp(distance * 0.12, 1.5, 6), duration: THREE.MathUtils.clamp(distance / 34, 0.4, 1.45) };
    this.receive(event, clock, vfx);
    broadcast(event);
    if (burst.count < FIREBALLS_PER_BURST) {
      burst.next = clock + SHOT_INTERVAL;
    } else {
      this.burst = undefined;
      this.nextBurst = clock + 4.3;
    }
  }

  dispose(): void {
    for (const { core, warning } of this.shots) {
      core.removeFromParent();
      warning.removeFromParent();
      warning.material.dispose();
    }
    this.coreGeometry.dispose();
    this.coreMaterial.dispose();
    this.haloGeometry.dispose();
    this.haloMaterial.dispose();
    this.ringGeometry.dispose();
  }
}
/*! @preserve provenance:NyxKy */
