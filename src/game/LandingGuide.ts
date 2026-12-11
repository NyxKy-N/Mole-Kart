// nk-trace: NyxKy
import * as THREE from 'three';
import type { TrackMeta } from '../types';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { GroundHit, TrackCollision } from './TrackCollision';

export type LandingCue = { kind: 'landing' | 'crest'; distance: number };
const CREST_STEPS = [6, 12, 18, 24, 30, 36];

export class LandingGuide {
  private readonly marker = new THREE.Mesh(
    new THREE.RingGeometry(1.65, 2.45, 28),
    new THREE.MeshBasicMaterial({ color: 0x7affbd, side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false }),
  );
  private readonly pointer = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.15, 4), this.marker.material);
  private readonly takeoffs;
  private readonly up = new THREE.Vector3(0, 0, 1);
  private readonly routePoint = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
  private readonly sweepStart = new THREE.Vector3();
  private readonly sweepEnd = new THREE.Vector3();
  private readonly crestGroundHit: GroundHit = { hit: false, y: -999, surface: 'air', normal: new THREE.Vector3(0, 1, 0) };
  private readonly showGroundHit: GroundHit = { hit: false, y: -999, surface: 'air', normal: new THREE.Vector3(0, 1, 0) };
  private nextSample = -Infinity;
  private cue: LandingCue | null = null;

  constructor(scene: THREE.Scene, meta: TrackMeta, private graph: RaceGraph, private collision: TrackCollision) {
    this.takeoffs = [...meta.jumpPlatforms, ...meta.bouncePads].flatMap(pad => {
      if (!pad.landing) return [];
      const start = new THREE.Vector3(...pad.pos);
      const target = new THREE.Vector3(...pad.landing);
      const s = graph.projectPosition(start.x, start.z, start.y).s;
      return [{ start, target, s }];
    });
    this.marker.visible = false;
    this.pointer.visible = false;
    this.pointer.rotation.z = Math.PI;
    this.marker.name = 'race-landing-guide';
    scene.add(this.marker, this.pointer);
  }

  update(kart: KartEntity, enabled: boolean, time = performance.now() / 1000): LandingCue | null {
    if (!enabled || !kart.grounded || kart.wrongWay) {
      this.nextSample = -Infinity;
      this.marker.visible = this.pointer.visible = false;
      this.cue = null;
      return null;
    }
    if (time < this.nextSample) return this.cue;
    this.nextSample = time + 0.1;
    this.cue = this.sample(kart);
    return this.cue;
  }

  private sample(kart: KartEntity): LandingCue | null {
    this.marker.visible = false;
    this.pointer.visible = false;
    const range = THREE.MathUtils.clamp(kart.forwardSpeed * 2.4, 33, 82);
    const headingX = Math.sin(kart.yaw), headingZ = Math.cos(kart.yaw);
    let best = range;
    let target: THREE.Vector3 | undefined;
    for (const candidate of this.takeoffs) {
      const dx = candidate.start.x - kart.pos.x, dz = candidate.start.z - kart.pos.z;
      const distance = (candidate.s - kart.trackS + this.graph.lapLength) % this.graph.lapLength;
      if (distance >= best || Math.abs(candidate.start.y - kart.pos.y) > 12 ||
        dx * headingX + dz * headingZ < -1 || Math.hypot(dx, dz) > range) continue;
      best = distance;
      target = candidate.target;
    }
    if (target && this.show(target, 0x7affbd, true)) return { kind: 'landing', distance: best };

    // Sample the drivable center line beyond an uphill section to locate the crest.
    const grade = -(kart.groundNormal.x * headingX + kart.groundNormal.z * headingZ);
    if (grade < 0.12 || kart.forwardSpeed < 8) return null;
    let lastY = kart.pos.y;
    for (const step of CREST_STEPS) {
      const { pos } = this.graph.getMainLoopPointAtS(kart.trackS + step, this.routePoint);
      const road = this.collision.raycastRoadColumn(pos.x, pos.z, lastY, this.crestGroundHit);
      if (!road.hit || Math.abs(road.y - lastY) > 4) break;
      const roadY = road.y;
      if (step > 6 && roadY - lastY < 0.25 && this.show(pos.setY(roadY), 0xffcb70, false)) {
        return { kind: 'crest', distance: step };
      }
      lastY = roadY;
    }
    return null;
  }

  private show(target: THREE.Vector3, color: number, allowMushroom: boolean): boolean {
    const cap = allowMushroom && this.collision.sweepMushroomLanding(
      this.sweepStart.copy(target).setY(target.y + 0.9), this.sweepEnd.copy(target).setY(target.y - 0.9),
    );
    const floor = cap || this.collision.raycastRoadColumn(target.x, target.z, target.y, this.showGroundHit);
    if (!floor.hit || Math.abs(floor.y - target.y) > 1 || floor.normal.y < 0.55 ||
      (floor.surface !== 'road' && floor.surface !== 'boost')) return false;
    this.marker.position.set(target.x, floor.y + 0.075, target.z);
    this.marker.quaternion.setFromUnitVectors(this.up, floor.normal);
    this.marker.material.color.setHex(color);
    this.marker.visible = true;
    this.pointer.position.set(target.x, floor.y + 2.4, target.z);
    this.pointer.visible = true;
    return true;
  }

  public setVisible(visible: boolean): void {
    if (!visible) {
      this.marker.visible = false;
      this.pointer.visible = false;
    }
  }

  dispose(): void {
    this.marker.removeFromParent();
    this.pointer.removeFromParent();
    this.marker.geometry.dispose();
    this.pointer.geometry.dispose();
    this.marker.material.dispose();
  }
}
/*! @preserve nk-sig:NyxKy */
