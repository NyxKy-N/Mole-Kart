/* @internal provenance:NyxKy */
import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import type { AudioManager } from './AudioManager';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';

interface ActiveShot {
  from: THREE.Vector3;
  to: THREE.Vector3;
  startTime: number;
  duration: number;
}

const CANNON_INTERVAL = 4.6;

export class PirateCannons {
  private readonly ballGroup = new THREE.Group();
  private readonly warning: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly prior = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly contact = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private shot: ActiveShot | null = null;
  private nextLaunch = CANNON_INTERVAL;
  private shotCount = 0;
  private disposed = false;
  private fallbackGeo: THREE.BufferGeometry | null = null;
  private fallbackMat: THREE.Material | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    loader: AssetLoader,
    private readonly collision: TrackCollision,
    private readonly graph: RaceGraph,
  ) {
    this.ballGroup.name = 'pirate-cannonball';
    this.ballGroup.visible = false;
    this.warning = new THREE.Mesh(
      new THREE.RingGeometry(2.5, 3.15, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xff3b2f,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
    );
    this.warning.visible = false;
    this.scene.add(this.ballGroup, this.warning);
    void this.loadModel(loader);
  }

  private async loadModel(loader: AssetLoader): Promise<void> {
    try {
      const mesh = await loader.loadPropClone('cannonball_p02').catch(() => loader.loadPropClone('cannonball'));
      if (this.disposed) return;
      mesh.scale.setScalar(0.85);
      this.ballGroup.add(mesh);
    } catch {
      if (this.disposed) return;
      const geo = new THREE.SphereGeometry(0.95, 14, 12);
      const mat = new THREE.MeshStandardMaterial({ color: 0x262930, metalness: 0.65, roughness: 0.35 });
      this.fallbackGeo = geo;
      this.fallbackMat = mat;
      this.ballGroup.add(new THREE.Mesh(geo, mat));
    }
  }

  public reset(): void {
    this.shot = null;
    this.nextLaunch = CANNON_INTERVAL;
    this.shotCount = 0;
    this.ballGroup.visible = false;
    this.warning.visible = false;
  }

  public update(
    clock: number,
    elapsed: number,
    running: boolean,
    authoritative: boolean,
    karts: KartEntity[],
    observer: KartEntity | undefined,
    vfx: VfxSystem | null,
    audio: AudioManager,
    onStun: (kart: KartEntity) => void,
  ): void {
    if (this.shot) {
      const s = this.shot;
      const p = THREE.MathUtils.clamp((clock - s.startTime) / s.duration, 0, 1);
      const dist = s.from.distanceTo(s.to);
      this.ballGroup.position.lerpVectors(s.from, s.to, p);
      this.ballGroup.position.y += (10 + Math.min(dist * 0.16, 26)) * 4 * p * (1 - p);
      this.ballGroup.rotation.set(p * 8.2, p * 4.6, p * 3.1);
      this.warning.material.opacity = 0.35 + Math.sin(clock * (p > 0.7 ? 28 : 12)) * 0.25;

      let hitKart: KartEntity | undefined;
      if (authoritative && p > 0.55) {
        this.segment.set(this.prior, this.ballGroup.position);
        hitKart = karts.find((k) => {
          if (k.finished || k.respawnBlinkTimer > 0 || k.invincibleTimer > 0) return false;
          this.center.copy(k.pos).setY(k.pos.y + 0.65);
          this.segment.closestPointToPoint(this.center, true, this.contact);
          return this.contact.distanceToSquared(this.center) < 3.0 * 3.0;
        });
      }

      if (hitKart || p >= 1) {
        const at = this.ballGroup.position.clone();
        this.shot = null;
        this.ballGroup.visible = false;
        this.warning.visible = false;
        vfx?.spawnExplosion(at, 0xff5a1f);
        if (observer) {
          const right = new THREE.Vector3(-Math.cos(observer.yaw), 0, Math.sin(observer.yaw));
          void audio.playSpatialSfx(52301, at, observer.pos, right, 0.85, 85);
        }
        if (hitKart) {
          onStun(hitKart);
        }
      }
      this.prior.copy(this.ballGroup.position);
    }

    if (this.shot || !running || !authoritative || elapsed < this.nextLaunch) return;
    this.nextLaunch = elapsed + CANNON_INTERVAL;
    const humans = karts.filter((k) => k.controlType !== 'ai' && !k.finished && k.respawnBlinkTimer <= 0);
    if (humans.length === 0) return;

    const target = humans[this.shotCount % humans.length];
    this.shotCount++;
    const proj = this.graph.projectPosition(target.pos.x, target.pos.z, target.pos.y);
    const lead = Math.min(28, Math.max(8, target.forwardSpeed * 0.9));
    const aim = this.graph.getMainLoopPointAtS(proj.s + lead).pos.clone();
    const ground = this.collision.raycastRoadOnly(aim.x, aim.y + 3, aim.z, 12);
    if (!ground.hit) return;
    aim.y = ground.y;

    const side = this.shotCount % 2 === 0 ? 1 : -1;
    const from = new THREE.Vector3(
      aim.x + proj.tangentZ * 26 * side,
      aim.y + 11,
      aim.z - proj.tangentX * 26 * side,
    );
    this.prior.copy(from);
    this.ballGroup.position.copy(from);
    this.warning.position.set(aim.x, aim.y + 0.14, aim.z);
    this.ballGroup.visible = true;
    this.warning.visible = true;
    this.shot = { from, to: aim, startTime: clock, duration: 1.55 };
  }

  public dispose(): void {
    this.disposed = true;
    this.scene.remove(this.ballGroup, this.warning);
    this.warning.geometry.dispose();
    this.warning.material.dispose();
    this.fallbackGeo?.dispose();
    this.fallbackMat?.dispose();
  }
}
/*! nk-origin:NyxKy */
