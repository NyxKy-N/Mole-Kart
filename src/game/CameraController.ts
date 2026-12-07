import * as THREE from 'three';
import type { CameraMode } from '../types';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';

export class CameraController {
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private desiredPos = new THREE.Vector3();
  private desiredLook = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();
  private anchor = new THREE.Vector3();
  private rayDir = new THREE.Vector3();
  private sideAnchor = new THREE.Vector3();
  private rightVec = new THREE.Vector3();
  private lastLookBack = false;
  private cameraGrade = 0;
  public mode: CameraMode = 'chase';
  public followSlope = true;
  public shakeStrength = 1;

  private shakeTimer = 0;
  private shakeAge = 0;
  private shakeDuration = 0.4;
  private shakeIntensity = 0;
  private initialized = false;

  reset(kart: KartEntity, camera: THREE.PerspectiveCamera): void {
    const rx = kart.renderPos.lengthSq() > 0 ? kart.renderPos.x : kart.pos.x;
    const ry = kart.renderPos.lengthSq() > 0 ? kart.renderPos.y : kart.pos.y;
    const rz = kart.renderPos.lengthSq() > 0 ? kart.renderPos.z : kart.pos.z;
    const yaw = kart.renderYaw || kart.yaw;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    this.currentPos.set(rx - fwdX * 6.2, ry + 2.8, rz - fwdZ * 6.2);
    this.currentLook.set(rx + fwdX * 4.0, ry + 1.2, rz + fwdZ * 4.0);
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.lastLookBack = false;
    this.cameraGrade = 0;
    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
    camera.fov = 62;
    camera.updateProjectionMatrix();
    this.initialized = true;
  }

  setMode(mode: CameraMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.initialized = false;
  }

  private keepAboveTrack(
    position: THREE.Vector3,
    kart: KartEntity,
    collision: TrackCollision,
    firstPerson: boolean,
  ): void {
    const heightScale = kart.scaleBigTimer > 0 ? 1.38 : 1;
    const ground = collision.raycastRoadColumn(position.x, position.z, kart.renderPos.y);
    if (ground.hit && Math.abs(ground.y - kart.renderPos.y) < 7.5) {
      position.y = Math.max(position.y, ground.y + (firstPerson ? 0.9 : 1.02));
    }
    this.anchor.copy(kart.renderPos);
    this.anchor.y += 1.34 * heightScale + kart.renderHopOffset;
    this.rayDir.subVectors(position, this.anchor);
    const distance = this.rayDir.length();
    if (distance < 0.06) return;
    this.rayDir.multiplyScalar(1 / distance);
    let safeDistance = collision.raycastCameraObstacles(this.anchor, this.rayDir, distance);
    if (!firstPerson) {
      this.rightVec.set(Math.cos(kart.renderYaw), 0, -Math.sin(kart.renderYaw));
      for (const offset of [-0.37, 0.37]) {
        this.sideAnchor.copy(this.anchor).addScaledVector(this.rightVec, offset);
        safeDistance = Math.min(safeDistance, collision.raycastCameraObstacles(this.sideAnchor, this.rayDir, distance));
      }
    }
    if (safeDistance < distance) {
      position.copy(this.anchor).addScaledVector(this.rayDir, Math.max(0, safeDistance - 0.22));
    }
  }

  triggerShake(duration = 0.45, intensity = 0.35): void {
    if (duration <= 0 || intensity <= 0) return;
    duration = Math.min(0.5, duration);
    intensity = Math.min(0.38, intensity);
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(this.shakeTimer, duration);
      this.shakeDuration = Math.max(this.shakeDuration, duration);
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    } else {
      this.shakeAge = 0;
      this.shakeTimer = duration;
      this.shakeDuration = duration;
      this.shakeIntensity = intensity;
    }
  }

  updateIntroFlyover(
    camera: THREE.PerspectiveCamera,
    centerPos: THREE.Vector3,
    heroPos: THREE.Vector3,
    heroYaw: number,
    progress: number,
  ): void {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    const smooth = p * p * (3 - 2 * p);

    const fwdX = Math.sin(heroYaw);
    const fwdZ = Math.cos(heroYaw);

    // Scenic orbit around center/hero settling behind hero kart
    const focusX = THREE.MathUtils.lerp(centerPos.x, heroPos.x, smooth);
    const focusY = THREE.MathUtils.lerp(centerPos.y, heroPos.y, smooth);
    const focusZ = THREE.MathUtils.lerp(centerPos.z, heroPos.z, smooth);

    const sweepAngle = (1 - smooth) * Math.PI * 1.15;
    const radius = THREE.MathUtils.lerp(18.0, 6.2, smooth);
    const height = THREE.MathUtils.lerp(9.5, 2.8, smooth);

    const orbitDirX = fwdX * Math.cos(sweepAngle) - fwdZ * Math.sin(sweepAngle);
    const orbitDirZ = fwdX * Math.sin(sweepAngle) + fwdZ * Math.cos(sweepAngle);

    this.currentPos.set(
      focusX - orbitDirX * radius,
      focusY + height,
      focusZ - orbitDirZ * radius,
    );
    this.currentLook.set(
      focusX + fwdX * THREE.MathUtils.lerp(1.5, 4.0, smooth),
      focusY + THREE.MathUtils.lerp(1.4, 1.2, smooth),
      focusZ + fwdZ * THREE.MathUtils.lerp(1.5, 4.0, smooth),
    );

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
    camera.fov = THREE.MathUtils.lerp(56, 62, smooth);
    camera.updateProjectionMatrix();
    this.initialized = true;
  }

  updateCountdown(kart: KartEntity, camera: THREE.PerspectiveCamera, tNorm: number): void {
    const rx = kart.renderPos.x;
    const ry = kart.renderPos.y;
    const rz = kart.renderPos.z;
    const fwdX = Math.sin(kart.renderYaw);
    const fwdZ = Math.cos(kart.renderYaw);
    const t = THREE.MathUtils.clamp(tNorm, 0, 1);
    const angle = (1 - t) * 1.4;
    const dist = 6.2 + (1 - t) * 3.5;
    const sinA = Math.sin(kart.renderYaw + angle);
    const cosA = Math.cos(kart.renderYaw + angle);
    camera.position.set(
      rx - sinA * dist,
      ry + 2.7 + (1 - t) * 1.8,
      rz - cosA * dist,
    );
    camera.lookAt(rx + fwdX * 2.5, ry + 1.1, rz + fwdZ * 2.5);
    this.currentPos.copy(camera.position);
    this.currentLook.set(rx + fwdX * 4.0, ry + 1.2, rz + fwdZ * 4.0);
    this.initialized = true;
  }

  updateRace(
    kart: KartEntity,
    camera: THREE.PerspectiveCamera,
    dt: number,
    lookBack: boolean,
    finished: boolean,
    elapsed: number,
    collision?: TrackCollision,
  ): boolean {
    if (!this.initialized) this.reset(kart, camera);

    const kPos = kart.renderPos;
    const kYaw = kart.renderYaw;

    if (kart.justRespawned) {
      const fwdX = Math.sin(kYaw);
      const fwdZ = Math.cos(kYaw);
      this.currentPos.set(kPos.x - fwdX * 5.8, kPos.y + 2.65, kPos.z - fwdZ * 5.8);
      this.currentLook.set(kPos.x + fwdX * 4.2, kPos.y + 1.2, kPos.z + fwdZ * 4.2);
      kart.justRespawned = false;
    }

    if (finished) {
      const orbitA = kYaw + elapsed * 0.7;
      this.desiredPos.set(
        kPos.x - Math.sin(orbitA) * 5.6,
        kPos.y + 2.4,
        kPos.z - Math.cos(orbitA) * 5.6,
      );
      this.tmpVec.set(kPos.x, kPos.y + 0.9, kPos.z);
      this.currentPos.lerp(this.desiredPos, 1 - Math.exp(-4 * dt));
      this.currentLook.lerp(this.tmpVec, 1 - Math.exp(-6 * dt));
      camera.position.copy(this.currentPos);
      if (collision) this.keepAboveTrack(camera.position, kart, collision, false);
      camera.lookAt(this.currentLook);
      return false;
    }

    const dirSign = lookBack ? -1 : 1;
    const changedDirection = this.lastLookBack !== lookBack;
    this.lastLookBack = lookBack;
    const driftSwing = -kart.driftBlend * 0.13 * this.shakeStrength;
    const camYaw = kYaw + driftSwing;
    const fwdX = Math.sin(camYaw) * dirSign;
    const fwdZ = Math.cos(camYaw) * dirSign;
    const roadNormal = kart.renderGroundNormal;
    const wantedGrade = this.followSlope && kart.grounded
      ? THREE.MathUtils.clamp(-(roadNormal.x * fwdX + roadNormal.z * fwdZ) / Math.max(0.38, roadNormal.y), -0.75, 0.75)
      : 0;
    this.cameraGrade += (wantedGrade - this.cameraGrade) * (1 - Math.exp(-8 * dt));
    const firstPerson = this.mode === 'first-person' && !lookBack;

    const giantMult = kart.scaleBigTimer > 0 ? 1.38 : 1.0;
    const boostPull = kart.boostTimer > 0 || kart.autopilotTimer > 0 ? 0.7 : 0;
    const dist = (5.6 + boostPull) * giantMult;
    const height = (2.65 + Math.abs(this.cameraGrade) * 1.15) * giantMult;
    const rearRise = Math.max(0, -this.cameraGrade * dist) * 0.85;

    this.desiredPos.set(
      kPos.x - fwdX * dist,
      kPos.y + height + rearRise,
      kPos.z - fwdZ * dist,
    );
    this.desiredLook.set(
      kPos.x + fwdX * 4.2,
      kPos.y + 1.2 * giantMult + this.cameraGrade * 3.9,
      kPos.z + fwdZ * 4.2,
    );

    if (firstPerson) {
      const { root, cockpitEye, cockpitNose } = kart.visual;
      root.updateWorldMatrix(true, false);
      this.desiredPos.copy(cockpitEye).applyMatrix4(root.matrixWorld);
      this.desiredPos.y += Math.abs(this.cameraGrade) * 0.13;
      const nose = this.tmpVec.copy(cockpitNose).applyMatrix4(root.matrixWorld).sub(this.desiredPos);
      const noseDistance = Math.max(0.4, nose.x * fwdX + nose.z * fwdZ);
      const noseAngle = Math.atan2(nose.y, noseDistance);
      const lowerFrame = Math.atan(Math.tan(THREE.MathUtils.degToRad(Math.max(69, camera.fov) * 0.5)) * 0.84);
      const naturalPitch = Math.atan(this.cameraGrade * 0.925 - 0.085);
      const pitch = Math.min(naturalPitch, noseAngle + lowerFrame);
      this.desiredLook.copy(this.desiredPos).add(this.tmpVec.set(fwdX * 8, Math.tan(pitch) * 8, fwdZ * 8));
    }

    const snap = changedDirection || lookBack || firstPerson;
    const posLerp = snap ? 1 : 1 - Math.exp(-12 * dt);
    const lookLerp = snap ? 1 : 1 - Math.exp(-16 * dt);
    this.currentPos.lerp(this.desiredPos, posLerp);
    this.currentLook.lerp(this.desiredLook, lookLerp);

    if (this.shakeTimer > 0) {
      const decay = Math.min(1, this.shakeTimer / Math.max(0.05, this.shakeDuration));
      this.shakeAge += dt;
      const age = this.shakeAge;
      const amp = this.shakeIntensity * decay * decay * this.shakeStrength * (firstPerson ? 0.28 : 1);
      camera.position.set(
        this.currentPos.x + Math.sin(age * 64) * amp,
        this.currentPos.y + Math.sin(age * 81) * amp * 0.58,
        this.currentPos.z + Math.sin(age * 46) * amp * 0.35,
      );
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    } else {
      camera.position.copy(this.currentPos);
    }

    if (collision) this.keepAboveTrack(camera.position, kart, collision, firstPerson);
    camera.lookAt(this.currentLook);

    const baseFov = firstPerson ? 70 : 62;
    const dynamicFov =
      kart.boostTimer > 0 || kart.autopilotTimer > 0 || kart.invincibleTimer > 0
        ? (firstPerson ? 79 : 74)
        : baseFov + Math.min(6, Math.abs(kart.forwardSpeed) * 0.16);
    const targetFov = baseFov + (dynamicFov - baseFov) * this.shakeStrength;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * dt));
      camera.updateProjectionMatrix();
    }
    return firstPerson;
  }
}
