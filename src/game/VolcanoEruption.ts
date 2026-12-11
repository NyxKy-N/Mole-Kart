/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';
import type { NetItemEffectEvent } from '../types';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { GroundHit, TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';

type EruptionEvent = Extract<NetItemEffectEvent, { kind: 'volcano_launch' | 'volcano_impact' }>;
type Launch = Extract<EruptionEvent, { kind: 'volcano_launch' }>;
const ERUPTION_INTERVAL = 5;
const SMOKING_CRATERS = new Set([0, 2, 4, 6, 9, 11, 13, 19]);

function createMoltenLavaTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  // Incandescent magma core
  const base = ctx.createRadialGradient(128, 128, 12, 128, 128, 150);
  base.addColorStop(0, '#ffe878');
  base.addColorStop(0.45, '#ff6814');
  base.addColorStop(1, '#9e1c04');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 256);

  // Cooled dark basalt crust patches leaving glowing magma fissures between them
  ctx.fillStyle = '#251412';
  for (let i = 0; i < 42; i++) {
    const cx = ((i * 73) % 240) + 8;
    const cy = ((i * 137) % 240) + 8;
    const rx = 14 + (i % 5) * 5;
    const ry = 10 + ((i * 3) % 5) * 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (i * 0.7) % Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

interface Crater {
  position: THREE.Vector3;
  activity: number;
  phase: number;
  nextPuff: number;
}

export class VolcanoEruption {
  private readonly craters: Crater[] = [];
  private readonly originalRocks: THREE.Mesh[] = [];
  private readonly lavaSurfaces: THREE.Mesh[] = [];
  private readonly lavaRay = new THREE.Raycaster();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly rock: THREE.Mesh;
  private readonly warning: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly geometry = new THREE.IcosahedronGeometry(1.95, 2);
  private readonly haloGeo = new THREE.SphereGeometry(2.38, 16, 12);
  private readonly lavaTex: THREE.CanvasTexture;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly halo: THREE.Mesh;
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly prior = new THREE.Vector3();
  private readonly contact = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private readonly scratchAim = new THREE.Vector3();
  private readonly scratchGroundHit: GroundHit = {
    hit: false,
    y: -999,
    surface: 'air',
    normal: new THREE.Vector3(0, 1, 0),
  };
  private launch?: Launch;
  private nextLaunch = ERUPTION_INTERVAL;
  private trailAt = 0;
  private shots = 0;

  constructor(
    private readonly scene: THREE.Scene,
    visual: THREE.Group,
    private readonly collision: TrackCollision,
    private readonly graph: RaceGraph,
  ) {
    let map: THREE.Texture | null = null;
    const position = new THREE.Vector3();
    const height = new THREE.Box3();
    visual.updateMatrixWorld(true);
    visual.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const name = String(obj.userData.name || obj.name);
      const materials = [obj.material].flat();
      if (/^sphere_02(?:_\d+)?$/i.test(name) && obj.parent?.name.startsWith('pterosaur_rock')) {
        const material = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        if (material instanceof THREE.MeshStandardMaterial) map ??= material.map;
        this.originalRocks.push(obj);
        obj.visible = false;
        return;
      }
      if (materials.some(material => /(?:^|[-_])magma(?:$|[_|])/i.test(material.name)) || /^magma$/i.test(name)) {
        this.lavaSurfaces.push(obj);
      }
      const crater = /^volcano_sta(0\d|1[0-4]|19)(?:_world)?$/i.exec(name);
      const isPeakMesh = crater || materials.some(material => /ice[-_]volcano|ice[-_]vlcano/i.test(material.name) && !/gate/i.test(material.name)) || /^ice20/i.test(name);
      if (!isPeakMesh) return;
      height.setFromObject(obj, true);
      const positions = obj.geometry.getAttribute('position');
      const indices = obj.geometry.index;
      const vent = new THREE.Vector3();
      let samples = 0;
      for (let i = 0; i < (indices?.count ?? positions.count); i++) {
        position.fromBufferAttribute(positions, indices ? indices.getX(i) : i).applyMatrix4(obj.matrixWorld);
        if (position.y >= height.max.y - 2.4) {
          vent.add(position);
          samples++;
        }
      }
      if (samples) {
        const index = crater ? Number(crater[1]) : this.craters.length;
        this.craters.push({
          position: vent.multiplyScalar(1 / samples),
          activity: crater ? (SMOKING_CRATERS.has(index) ? (index % 3 === 0 ? 1 : 0.62) : 0) : 0.92,
          phase: index * 1.618, nextPuff: 0,
        });
      }
    });
    // Also add dynamic smoke vents across roadside lava fields for both MK1 and MK2 Volcano
    if (this.graph.lapLength > 20) {
      const ventCount = 12;
      for (let i = 0; i < ventCount; i++) {
        const s = (i / ventCount) * this.graph.lapLength;
        const pt = this.graph.getMainLoopPointAtS(s);
        for (const sideSign of [1, -1]) {
          const offset = 22 + (i % 3) * 8;
          const vx = pt.pos.x - pt.tangentZ * offset * sideSign;
          const vz = pt.pos.z + pt.tangentX * offset * sideSign;
          const hit = this.collision.raycastGround(vx, pt.pos.y + 8, vz, 30);
          if (hit.surface === 'death') {
            this.craters.push({
              position: new THREE.Vector3(vx, hit.y + 0.3, vz),
              activity: 0.72,
              phase: i * 1.37 + (sideSign > 0 ? 0.5 : 0),
              nextPuff: (i * 0.25) % 0.8,
            });
            break;
          }
        }
      }
    }
    this.lavaTex = createMoltenLavaTexture();
    const useTex = map ?? this.lavaTex;
    this.material = new THREE.MeshStandardMaterial({
      map: useTex, color: 0xffd2a8, emissive: 0xff5a12,
      emissiveMap: this.lavaTex, emissiveIntensity: 1.55, roughness: 0.68, metalness: 0.08,
    });
    this.rock = new THREE.Mesh(this.geometry, this.material);
    this.rock.name = 'volcano-meteor';
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xff6a18, transparent: true, opacity: 0.34,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.halo = new THREE.Mesh(this.haloGeo, this.haloMat);
    this.rock.add(this.halo);
    this.warning = new THREE.Mesh(new THREE.RingGeometry(3.2, 3.64, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff6a16, transparent: true, depthWrite: false,
        side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
    this.warning.name = 'volcano-impact-warning';
    this.reset();
    scene.add(this.rock, this.warning);
  }

  reset(): void {
    this.launch = undefined;
    this.nextLaunch = ERUPTION_INTERVAL;
    this.trailAt = this.shots = 0;
    for (const crater of this.craters) crater.nextPuff = crater.phase % 0.7;
    this.rock.visible = this.warning.visible = false;
  }

  private createLaunch(kart: KartEntity, clock: number): Launch | undefined {
    const p = this.graph.projectPosition(kart.pos.x, kart.pos.z, kart.pos.y);
    const lead = Math.min(35, Math.max(0, kart.forwardSpeed) * 0.92);
    const aim = this.scratchAim.copy(kart.pos);
    const leadTime = lead / Math.max(1, kart.forwardSpeed);
    aim.x += kart.vel.x * leadTime;
    aim.z += kart.vel.z * leadTime;
    const side = this.shots % 3 === 1 ? 2.8 : this.shots % 3 === 2 ? -2.8 : 0;
    aim.x += p.tangentZ * side;
    aim.z -= p.tangentX * side;
    let ground = this.collision.raycastRoadOnly(aim.x, kart.pos.y + 1, aim.z, 7);
    if (!ground.hit) {
      for (const distance of [lead, lead + 6, Math.max(0, lead - 6), 0, lead + 14, -8, lead + 24, -18]) {
        const road = this.graph.getMainLoopPointAtS(p.s + distance);
        for (const lane of [0, -3.5, 3.5]) {
          aim.copy(road.pos);
          aim.x += road.tangentZ * lane;
          aim.z -= road.tangentX * lane;
          ground = this.collision.raycastRoadColumn(aim.x, aim.z, kart.pos.y, this.scratchGroundHit);
          if (ground.hit && ground.normal.y >= 0.55) break;
        }
        if (ground.hit && ground.normal.y >= 0.55) break;
      }
    }
    if (!ground.hit || ground.normal.y < 0.55) return;
    aim.y = ground.y;

    let vent: THREE.Vector3 | undefined;
    const origin = new THREE.Vector3();
    for (const radius of [18, 30, 45, 70]) {
      if (vent) break;
      for (let i = 0; i < 10; i++) {
        const a = i * (2 * Math.PI / 10) + this.shots * 1.07;
        const x = aim.x + Math.cos(a) * radius, z = aim.z + Math.sin(a) * radius;
        const surface = this.collision.raycastGround(x, aim.y + 1, z, 15);
        if (surface.hit && surface.surface !== 'death' && surface.surface !== 'water_deep') continue;
        this.lavaRay.set(origin.set(x, aim.y + 3, z), this.down);
        this.lavaRay.far = 35;
        const lava = this.lavaRay.intersectObjects(this.lavaSurfaces, false)[0];
        if (lava) {
          vent = lava.point;
          vent.y += 0.1;
          break;
        }
      }
    }
    vent ??= this.craters.reduce<THREE.Vector3 | undefined>((near, crater) =>
      crater.activity > 0 && (!near || crater.position.distanceToSquared(aim) < near.distanceToSquared(aim)) ? crater.position : near, undefined);
    if (!vent) return;
    return { kind: 'volcano_launch', clock, from: vent.toArray(), to: aim.toArray(),
      duration: vent.distanceToSquared(aim) > 85 * 85 ? 2.35 : 1.65 };
  }

  receive(event: EruptionEvent, vfx: VfxSystem | null): void {
    if (event.kind === 'volcano_launch') {
      this.launch = event;
      this.from.set(...event.from);
      this.to.set(...event.to);
      this.prior.copy(this.from);
      this.rock.position.copy(this.from);
      this.warning.position.copy(this.to).add(new THREE.Vector3(0, 0.1, 0));
      this.rock.visible = this.warning.visible = true;
      this.trailAt = event.clock;
      vfx?.spawnExplosion(this.from);
    } else {
      this.launch = undefined;
      this.rock.visible = this.warning.visible = false;
      this.contact.set(...event.at);
      vfx?.spawnExplosion(this.contact);
      vfx?.spawnVolcanoImpactSparks(this.contact);
      vfx?.spawnVolcanoImpactSmoke(this.contact);
    }
  }

  update(clock: number, elapsed: number, running: boolean, authoritative: boolean, karts: KartEntity[],
    observer: KartEntity | undefined, vfx: VfxSystem | null, broadcast: (event: EruptionEvent) => void,
    stun: (kart: KartEntity) => void): void {
    for (const crater of this.craters) {
      if (crater.activity === 0 || clock < crater.nextPuff) continue;
      const pulse = 0.5 + 0.5 * Math.sin(clock * 0.66 + crater.phase);
      const far = observer && observer.pos.distanceToSquared(crater.position) > 410 ** 2;
      crater.nextPuff = clock + (0.32 + (1 - pulse) * 0.73) * (far ? 1.35 : 1);
      if (crater.activity === 1 || pulse > 0.42) {
        vfx?.spawnVolcanoPlume(crater.position, crater.activity * (0.62 + pulse * 0.38));
      }
    }
    const launch = this.launch;
    if (launch) {
      const progress = THREE.MathUtils.clamp((clock - launch.clock) / launch.duration, 0, 1);
      const distance = this.from.distanceTo(this.to);
      this.rock.position.lerpVectors(this.from, this.to, progress);
      this.rock.position.y += (13 + Math.min(distance * 0.18, 38)) * 4 * progress * (1 - progress);
      this.rock.rotation.set(progress * 7.3, progress * 5.2, progress * 3);
      this.material.emissiveIntensity = 1.45 + Math.sin(clock * 14) * 0.45;
      this.haloMat.opacity = 0.28 + Math.sin(clock * 14) * 0.1;
      this.warning.material.opacity = 0.32 + Math.sin(clock * (progress > 0.72 ? 30 : 14)) * 0.19;
      if (clock >= this.trailAt) {
        this.trailAt = clock + 0.024;
        vfx?.spawnVolcanoTrail(this.rock.position);
      }
      let victim: KartEntity | undefined;
      if (authoritative && progress > 0.52) {
        this.segment.set(this.prior, this.rock.position);
        victim = karts.find(kart => {
          if (kart.finished || kart.respawnBlinkTimer > 0 || kart.invincibleTimer > 0) return false;
          this.center.copy(kart.pos);
          this.center.y += 0.65;
          this.segment.closestPointToPoint(this.center, true, this.contact);
          return this.contact.distanceToSquared(this.center) < 3.25 * 3.25;
        });
      }
      if (victim || (authoritative && progress >= 1)) {
        const event: EruptionEvent = { kind: 'volcano_impact', at: this.rock.position.toArray() };
        this.receive(event, vfx);
        broadcast(event);
        if (victim) stun(victim);
      } else if (!authoritative && progress >= 1) {
        // The host's impact packet supplies the actual burst location.
        this.launch = undefined;
        this.rock.visible = this.warning.visible = false;
      }
      this.prior.copy(this.rock.position);
    }
    if (this.launch || !running || !authoritative || elapsed < this.nextLaunch) return;
    this.nextLaunch = elapsed + ERUPTION_INTERVAL;
    const humans = karts.filter(kart => kart.controlType !== 'ai' && !kart.finished && kart.respawnBlinkTimer <= 0);
    if (!humans.length) return;
    const target = humans[this.shots % humans.length];
    const shot = this.createLaunch(target, clock);
    this.shots++;
    if (!shot) return;
    this.receive(shot, vfx);
    broadcast(shot);
  }

  dispose(): void {
    this.scene.remove(this.rock, this.warning);
    this.geometry.dispose();
    this.haloGeo.dispose();
    this.lavaTex.dispose();
    this.material.dispose();
    this.haloMat.dispose();
    this.warning.geometry.dispose();
    this.warning.material.dispose();
    for (const mesh of this.originalRocks) mesh.visible = true;
  }
}
/*! @preserve nk-sig:NyxKy */
