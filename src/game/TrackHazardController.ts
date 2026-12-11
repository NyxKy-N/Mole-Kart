/* @internal provenance:NyxKy */
import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import { fitSkyBalloonDome } from '../assets/TrackGapPads';
import { baseTrackKey, isGlacierTrack, type NetItemEffectEvent } from '../types';
import type { AudioManager } from './AudioManager';
import { ColdFountains } from './ColdFountains';
import { CourseHazards } from './CourseHazards';
import { DragonFire } from './DragonFire';
import { IceCrushers } from './IceCrushers';
import type { KartEntity } from './KartPhysics';
import { PirateCannons } from './PirateCannons';
import type { RaceGraph } from './RaceGraph';
import type { TrackActors } from './TrackActors';
import type { TrackCollision } from './TrackCollision';
import type { VfxSystem } from './VfxSystem';
import { VolcanoEruption } from './VolcanoEruption';

interface VolcanoTrapEntry {
  obj: THREE.Object3D;
  shadow?: THREE.Mesh;
  center: THREE.Vector3;
  groundY: number;
  axisX: THREE.Vector2;
  axisZ: THREE.Vector2;
  halfX: number;
  halfZ: number;
  baseY: number;
  phase: number;
  lift: number;
  prevLift: number;
}

interface SkyBallEntry {
  obj: THREE.Object3D;
  baseScale: THREE.Vector3;
  center: THREE.Vector3;
  radius: number;
  squish: number;
}

export interface HazardInitOptions {
  trackId: string;
  visualScene: THREE.Group;
  scene: THREE.Scene;
  collision: TrackCollision;
  graph: RaceGraph;
  loader: AssetLoader;
  actors: TrackActors | null;
  mirrored: boolean;
  lowQuality: boolean;
  viewportHeight: number;
  trial: boolean;
}

export interface HazardFrameOptions {
  volcanoClock: number;
  totalElapsed: number;
  raceElapsed: number;
  rawDt: number;
  canMove: boolean;
  finished: boolean;
  authoritative: boolean;
  karts: KartEntity[];
  observer: KartEntity | undefined;
  audio: AudioManager;
  vfx: VfxSystem | null;
  playEruptionCue: (effect: Extract<NetItemEffectEvent, { kind: 'volcano_launch' | 'volcano_impact' }>) => void;
  broadcastEffect?: (effect: NetItemEffectEvent) => void;
  onStun: (kart: KartEntity, duration: number, sfxId: number, impactStyle?: 'banana' | 'electric') => void;
}

export interface HazardFixedOptions {
  stepClock: number;
  canMove: boolean;
  authoritative: boolean;
  karts: KartEntity[];
  observer: KartEntity | undefined;
  audio: AudioManager;
  camera: THREE.Camera;
  vfx: VfxSystem | null;
  triggerShake: (duration: number, intensity: number) => void;
  broadcastEffect?: (effect: NetItemEffectEvent) => void;
  onStun: (kart: KartEntity, duration: number, sfxId: number, impactStyle?: 'banana' | 'electric') => void;
  listenerRight: THREE.Vector3;
}

/**
 * Orchestrates track-specific environmental hazards (course hazards, dragon fire,
 * volcano eruptions & smash traps, ice crushers, pirate cannons, fountains, and sky balloons).
 */
export class TrackHazardController {
  private courseHazards?: CourseHazards;
  private dragonFire: DragonFire | null = null;
  private volcanoEruption: VolcanoEruption | null = null;
  private iceCrushers: IceCrushers | null = null;
  private coldFountains: ColdFountains | null = null;
  private pirateCannons: PirateCannons | null = null;

  private volcanoShadowGeometry?: THREE.PlaneGeometry;
  private volcanoShadowMaterial?: THREE.MeshBasicMaterial;
  private volcanoTraps: VolcanoTrapEntry[] = [];
  private skyBalls: SkyBallEntry[] = [];

  private readonly tmpBox = new THREE.Box3();
  private readonly tmpVert = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  /** Initializes ambient cold fountains when entering a manor/port course or showcase backdrop. */
  initFountains(trackId: string, visualScene: THREE.Group, scene: THREE.Scene): void {
    this.coldFountains?.dispose();
    this.coldFountains = null;
    if (/^(?:(?:mk1|apk)_)?(?:manor|port)$/.test(trackId)) {
      this.coldFountains = new ColdFountains(visualScene, scene);
    }
  }

  /** Initializes all race hazards for the active course. */
  initRaceHazards(opts: HazardInitOptions): void {
    const { trackId, visualScene, scene, collision, graph, loader, actors, mirrored, lowQuality, viewportHeight, trial } = opts;

    this.courseHazards?.dispose();
    this.courseHazards = CourseHazards.create(scene, trackId, mirrored, collision);
    this.courseHazards?.setLowQuality(lowQuality);
    this.courseHazards?.resize(viewportHeight);

    this.dragonFire?.dispose();
    this.dragonFire = actors && actors.dragonMouths.length > 0
      ? new DragonFire(scene, actors.dragonMouths, collision,
          (index, x, z, lockTime) => actors.playDragonAttack(index, x, z, lockTime))
      : null;

    this.iceCrushers?.dispose();
    this.iceCrushers = isGlacierTrack(trackId) && trackId !== 'apk_ice'
      ? new IceCrushers(visualScene, scene, collision)
      : null;

    this.initTrapsAndSkyBalls(trackId, visualScene, scene, collision, graph);

    this.pirateCannons?.dispose();
    this.pirateCannons = !trial && trackId === 'pirate_ship'
      ? new PirateCannons(scene, loader, collision, graph)
      : null;
  }

  private initTrapsAndSkyBalls(
    trackId: string,
    visualScene: THREE.Group,
    scene: THREE.Scene,
    collision: TrackCollision,
    graph: RaceGraph,
  ): void {
    this.volcanoEruption?.dispose();
    this.volcanoEruption = null;
    this.disposeVolcanoShadows();
    for (const trap of this.volcanoTraps) trap.obj.position.y = trap.baseY;
    this.volcanoTraps = [];
    for (const ball of this.skyBalls) ball.obj.scale.copy(ball.baseScale);
    this.skyBalls = [];

    const trackKey = baseTrackKey(trackId);
    if (trackKey === 'sky') {
      visualScene.updateMatrixWorld(true);
      visualScene.traverse((obj) => {
        const nm = obj.name.toLowerCase();
        let hasCloudMat = false;
        if ((obj as THREE.Mesh).isMesh) {
          const mats = Array.isArray((obj as THREE.Mesh).material)
            ? ((obj as THREE.Mesh).material as THREE.Material[])
            : [(obj as THREE.Mesh).material as THREE.Material];
          hasCloudMat = mats.some((m) => m?.name?.toLowerCase().includes('cloud_mov'));
        }
        if (!nm.startsWith('sphere02') && !hasCloudMat) return;
        const fitted = fitSkyBalloonDome(obj as THREE.Mesh);
        if (!fitted) return;
        if (this.skyBalls.some((b) => Math.hypot(b.center.x - fitted.ctr.x, b.center.z - fitted.ctr.z) < 4)) return;
        this.skyBalls.push({
          obj,
          baseScale: obj.scale.clone(),
          center: fitted.ctr,
          radius: fitted.radius,
          squish: 0,
        });
      });
    }

    if (trackKey !== 'volcano' && trackKey !== 'apk_volcano') return;
    this.volcanoEruption = new VolcanoEruption(scene, visualScene, collision, graph);

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const fade = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    fade.addColorStop(0, '#241a30bb');
    fade.addColorStop(0.55, '#241a3070');
    fade.addColorStop(1, '#241a3000');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);

    this.volcanoShadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.volcanoShadowMaterial = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    visualScene.updateMatrixWorld(true);
    let trapIdx = 0;
    visualScene.traverse((obj) => {
      const nm = obj.name.toLowerCase();
      const parentNm = obj.parent?.name.toLowerCase() ?? '';
      if (!nm.startsWith('trap_int') || parentNm.startsWith('trap_int')) return;

      let moveObj: THREE.Object3D = obj;
      for (const ch of obj.children) {
        if (ch.name.toLowerCase() === 'trap_int') {
          moveObj = ch;
          break;
        }
      }
      obj.traverse((child) => {
        if (/^shadow/i.test(child.name)) child.visible = false;
      });
      this.tmpBox.setFromObject(moveObj);
      if (this.tmpBox.isEmpty()) return;

      const center = new THREE.Vector3();
      this.tmpBox.getCenter(center);
      const road = collision.raycastRoadColumn(center.x, center.z, this.tmpBox.min.y);
      const groundY = road.hit && Math.abs(road.y - this.tmpBox.min.y) < 12 ? road.y : this.tmpBox.min.y;
      center.y = groundY;
      const groundedBaseY = moveObj.position.y - (this.tmpBox.min.y - groundY);

      const e = obj.matrixWorld.elements;
      const axisX = new THREE.Vector2(e[0], e[2]);
      if (axisX.lengthSq() < 1e-6) axisX.set(1, 0);
      else axisX.normalize();
      const axisZ = new THREE.Vector2(-axisX.y, axisX.x);

      let maxAbsX = 0;
      let maxAbsZ = 0;
      moveObj.traverse((sub) => {
        const mesh = sub as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const posAttr = mesh.geometry.getAttribute('position');
        if (!posAttr) return;
        for (let i = 0; i < posAttr.count; i++) {
          this.tmpVert.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
          const dx = this.tmpVert.x - center.x;
          const dz = this.tmpVert.z - center.z;
          maxAbsX = Math.max(maxAbsX, Math.abs(dx * axisX.x + dz * axisX.y));
          maxAbsZ = Math.max(maxAbsZ, Math.abs(dx * axisZ.x + dz * axisZ.y));
        }
      });

      let shadow: THREE.Mesh | undefined;
      if (road.hit && Math.abs(road.y - groundY) < 7 && this.volcanoShadowGeometry && this.volcanoShadowMaterial) {
        shadow = new THREE.Mesh(this.volcanoShadowGeometry, this.volcanoShadowMaterial);
        shadow.position.set(center.x, road.y + 0.06, center.z);
        shadow.quaternion.setFromUnitVectors(this.tmpUp, road.normal);
        shadow.scale.set(Math.max(4, maxAbsX * 2.4), 1, Math.max(4, maxAbsZ * 2.4));
        scene.add(shadow);
      }

      this.volcanoTraps.push({
        obj: moveObj,
        shadow,
        center,
        groundY,
        axisX,
        axisZ,
        halfX: Math.max(1.6, maxAbsX),
        halfZ: Math.max(1.6, maxAbsZ),
        baseY: groundedBaseY,
        phase: (trapIdx % 2) * 2.0 + Math.floor(trapIdx / 2) * 0.45,
        lift: 7.5,
        prevLift: 7.5,
      });
      trapIdx += 1;
    });
  }

  /** Collects dynamic scene roots managed by hazards so static track matrices stay frozen. */
  collectDynamicNodes(out: Set<THREE.Object3D>): void {
    if (this.iceCrushers) {
      for (const n of this.iceCrushers.getDynamicNodes()) out.add(n);
    }
    for (const trap of this.volcanoTraps) out.add(trap.obj);
    for (const ball of this.skyBalls) out.add(ball.obj);
  }

  setLowQuality(low: boolean): void {
    this.courseHazards?.setLowQuality(low);
  }

  resize(viewportHeight: number): void {
    this.courseHazards?.resize(viewportHeight);
  }

  /** Resets hazard states for a race restart on the same loaded course. */
  reset(): void {
    this.dragonFire?.reset();
    this.volcanoEruption?.reset();
    this.iceCrushers?.reset();
    this.courseHazards?.reset();
    this.pirateCannons?.reset();
    for (const trap of this.volcanoTraps) {
      const lift = this.computeVolcanoTrapLift(0, trap.phase);
      trap.obj.position.y = trap.baseY + lift;
      trap.lift = lift;
      trap.prevLift = lift;
    }
    for (const ball of this.skyBalls) {
      ball.squish = 0;
      ball.obj.scale.copy(ball.baseScale);
    }
  }

  /** Updates per-frame hazard visuals and triggers (sky balloons, dragon fire, volcano eruptions, pirate cannons). */
  updateFrame(opts: HazardFrameOptions): void {
    const {
      volcanoClock, totalElapsed, raceElapsed, rawDt, canMove, finished,
      authoritative, karts, observer, audio, vfx, playEruptionCue, broadcastEffect, onStun,
    } = opts;
    const active = canMove && !finished;

    for (let bi = 0; bi < this.skyBalls.length; bi++) {
      const ball = this.skyBalls[bi];
      for (let ki = 0; ki < karts.length; ki++) {
        const k = karts[ki];
        if (k.vel.y > 8 && k.pos.distanceTo(ball.center) < ball.radius + 2.8) {
          ball.squish = Math.max(ball.squish, 1.0);
        }
      }
      if (ball.squish > 0.001) {
        ball.squish = Math.max(0, ball.squish - rawDt * 2.2);
        const wave = Math.sin((1 - ball.squish) * Math.PI * 3.5) * ball.squish * 0.16;
        const sxz = 1 + wave;
        const sy = 1 / Math.max(0.72, sxz * sxz * 0.85 + 0.15);
        ball.obj.scale.set(ball.baseScale.x * sxz, ball.baseScale.y * sy, ball.baseScale.z * sxz);
      } else {
        const breathe = 1 + Math.sin(totalElapsed * 1.8 + bi * 1.9) * 0.012;
        ball.obj.scale.set(
          ball.baseScale.x * breathe,
          ball.baseScale.y / Math.sqrt(breathe),
          ball.baseScale.z * breathe,
        );
      }
    }

    this.courseHazards?.update(volcanoClock, active, karts, authoritative,
      (kart, fire) => onStun(kart, fire ? 1.05 : 0.65, fire ? 51002 : 20702));
    this.dragonFire?.update(volcanoClock, rawDt, active,
      authoritative, karts, vfx,
      effect => broadcastEffect?.(effect),
      kart => onStun(kart, 1.05, 51002));
    this.volcanoEruption?.update(volcanoClock, raceElapsed, active,
      authoritative, karts, observer, vfx,
      effect => { playEruptionCue(effect); broadcastEffect?.(effect); },
      kart => onStun(kart, 1.25, 51002));
    this.pirateCannons?.update(volcanoClock, raceElapsed, active,
      authoritative, karts, observer, vfx, audio,
      kart => onStun(kart, 1.0, 52301));
  }

  /** Steps fixed-timestep volcano trap and ice crusher physics. */
  updateFixed(opts: HazardFixedOptions): void {
    const {
      stepClock, canMove, authoritative, karts, observer, audio,
      camera, vfx, triggerShake, broadcastEffect, onStun, listenerRight,
    } = opts;

    for (let ti = 0; ti < this.volcanoTraps.length; ti++) {
      const trap = this.volcanoTraps[ti];
      trap.prevLift = trap.lift;
      const lift = this.computeVolcanoTrapLift(stepClock, trap.phase);
      trap.obj.position.y = trap.baseY + lift;
      trap.lift = lift;
      if (trap.prevLift > 0.2 && lift <= 0.2) {
        vfx?.spawnVolcanoImpactSmoke(trap.center);
        if (observer && observer.pos.distanceToSquared(trap.center) < 36 * 36) {
          triggerShake(0.22, 0.18);
        }
        if (observer && observer.pos.distanceToSquared(trap.center) < 65 * 65) {
          listenerRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
          void audio.playSpatialSfx(20502, trap.center, observer.pos, listenerRight, 0.65, 70);
        }
      }
    }

    this.iceCrushers?.update(stepClock, canMove ? karts : [], authoritative,
      point => {
        vfx?.spawnIceSlamPuff(point);
        if (observer && observer.pos.distanceToSquared(point) < 30 ** 2) triggerShake(0.2, 0.26);
      },
      kart => onStun(kart, 1.15, 51202));

    if (!canMove) return;

    const kartR = 1.05;
    for (let ti = 0; ti < this.volcanoTraps.length; ti++) {
      const trap = this.volcanoTraps[ti];
      if (trap.lift >= 2.6) continue;
      const ex = trap.halfX + kartR;
      const ez = trap.halfZ + kartR;
      for (let ki = 0; ki < karts.length; ki++) {
        const k = karts[ki];
        if (k.pos.y < trap.groundY - 1.5 || k.pos.y > trap.groundY + 4.5) continue;
        const dx = k.pos.x - trap.center.x;
        const dz = k.pos.z - trap.center.z;
        const lx = dx * trap.axisX.x + dz * trap.axisX.y;
        const lz = dx * trap.axisZ.x + dz * trap.axisZ.y;

        if (
          authoritative &&
          trap.lift < 1.8 &&
          trap.prevLift >= 0.25 &&
          Math.abs(lx) < trap.halfX + 0.45 &&
          Math.abs(lz) < trap.halfZ + 0.45 &&
          k.scaleFlatTimer <= 0 &&
          k.invincibleTimer <= 0 &&
          k.scaleBigTimer <= 0
        ) {
          k.scaleFlatTimer = 2.2;
          k.forwardSpeed *= 0.35;
          if (k.isPlayer) {
            void audio.playSfx(51202, 0.85);
            triggerShake(0.35, 0.35);
          }
          if (authoritative && k.controlType === 'remote') {
            broadcastEffect?.({ kind: 'hit_flat', kartId: k.id, duration: 2.2, sfxId: 51202 });
          }
        }

        if (k.controlType !== 'remote' && Math.abs(lx) < ex && Math.abs(lz) < ez) {
          const penX = ex - Math.abs(lx);
          const penZ = ez - Math.abs(lz);
          let nx = 0;
          let nz = 0;
          let pen = 0;
          if (penX < penZ) {
            const s = lx >= 0 ? 1 : -1;
            nx = s * trap.axisX.x;
            nz = s * trap.axisX.y;
            pen = penX;
          } else {
            const s = lz >= 0 ? 1 : -1;
            nx = s * trap.axisZ.x;
            nz = s * trap.axisZ.y;
            pen = penZ;
          }
          k.pos.x += nx * pen;
          k.pos.z += nz * pen;
          const vn = k.vel.x * nx + k.vel.z * nz;
          if (vn < 0) {
            k.vel.x -= 1.35 * vn * nx;
            k.vel.z -= 1.35 * vn * nz;
            k.vel.x *= 0.72;
            k.vel.z *= 0.72;
            const speedProj = k.vel.x * Math.sin(k.yaw) + k.vel.z * Math.cos(k.yaw);
            k.forwardSpeed = Math.max(0, Math.min(k.forwardSpeed, speedProj));
            if (
              trap.lift < 0.9 &&
              vn < -12 &&
              k.invincibleTimer <= 0 &&
              k.scaleBigTimer <= 0 &&
              k.scaleFlatTimer <= 0 &&
              k.spinoutTimer <= 0
            ) {
              k.spinoutTimer = 0.75;
              k.forwardSpeed = -Math.min(9, Math.abs(k.forwardSpeed) * 0.35);
              vfx?.spawnStunSparks(k.pos);
              if (k.isPlayer) {
                void audio.playSfx(51202, 0.72);
                triggerShake(0.28, 0.25);
              }
            }
          }
        }
      }
    }
  }

  updateFountains(elapsed: number, targetPos: THREE.Vector3, lowQuality: boolean): void {
    this.coldFountains?.update(elapsed, targetPos, lowQuality);
  }

  receiveDragonFire(
    effect: Extract<NetItemEffectEvent, { kind: 'dragon_fire_launch' | 'dragon_fire_impact' }>,
    volcanoClock: number,
    vfx: VfxSystem | null,
  ): void {
    this.dragonFire?.receive(effect, volcanoClock, vfx);
  }

  receiveVolcanoEruption(
    effect: Extract<NetItemEffectEvent, { kind: 'volcano_launch' | 'volcano_impact' }>,
    vfx: VfxSystem | null,
  ): void {
    this.volcanoEruption?.receive(effect, vfx);
  }

  disposeColdFountains(): void {
    this.coldFountains?.dispose();
    this.coldFountains = null;
  }

  dispose(): void {
    this.dragonFire?.dispose();
    this.dragonFire = null;
    this.pirateCannons?.dispose();
    this.pirateCannons = null;
    this.courseHazards?.dispose();
    this.courseHazards = undefined;
    this.iceCrushers?.dispose();
    this.iceCrushers = null;
    this.coldFountains?.dispose();
    this.coldFountains = null;
    this.disposeVolcanoShadows();
    this.volcanoEruption?.dispose();
    this.volcanoEruption = null;
    for (const trap of this.volcanoTraps) {
      trap.obj.position.y = trap.baseY;
    }
    this.volcanoTraps = [];
    for (const ball of this.skyBalls) ball.obj.scale.copy(ball.baseScale);
    this.skyBalls = [];
  }

  private disposeVolcanoShadows(): void {
    for (const trap of this.volcanoTraps) trap.shadow?.removeFromParent();
    this.volcanoShadowGeometry?.dispose();
    this.volcanoShadowMaterial?.map?.dispose();
    this.volcanoShadowMaterial?.dispose();
    this.volcanoShadowGeometry = undefined;
    this.volcanoShadowMaterial = undefined;
  }

  private computeVolcanoTrapLift(clock: number, phase: number): number {
    const cycle = 4.0;
    const u = ((clock + phase) % cycle) / cycle;
    if (u < 0.46) {
      let lift = 7.5 + Math.sin(u * 16) * 0.12;
      if (u >= 0.38) lift += Math.sin(clock * 42 + phase) * 0.24;
      return lift;
    }
    if (u < 0.56) {
      const p = (u - 0.46) / 0.10;
      return 7.5 * (1 - p * p * p);
    }
    if (u < 0.78) return 0;
    return 7.5 * ((u - 0.78) / 0.22);
  }
}
/*! @preserve nk-sig:NyxKy */
