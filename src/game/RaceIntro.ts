import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';
import { RACE_PRESENTATION, type CourseShot } from './RacePresentationProfiles';

export type RaceIntroMode = 'full' | 'short' | 'off';
export const ONLINE_INTRO_SECONDS = 5.25;
export const ONLINE_COUNTDOWN_SECONDS = 3.1;
type Pose = { eye: THREE.Vector3; look: THREE.Vector3; fov: number };
type Shot = { from: Pose; to: Pose; seconds: number };
const DRIVE_SHOT_SECONDS = 1.15;

export class RaceIntro {
  private readonly shots: Shot[] = [];
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly routePoint = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
  readonly seconds: number;

  constructor(id: string, mode: RaceIntroMode, graph: RaceGraph, private readonly collision: TrackCollision,
    visual: THREE.Group, hero: KartEntity, mirrored: boolean) {
    const profile = RACE_PRESENTATION[id];
    if (mode === 'off' || !profile) { this.seconds = 0; return; }
    const start = graph.projectPosition(hero.pos.x, hero.pos.z, hero.pos.y).s;
    const scenes = mode === 'short' ? profile.shots.slice(0, 1) : profile.shots;
    const landmarks: THREE.Vector3[] = [];
    visual.updateMatrixWorld(true);
    visual.traverseVisible(object => {
      if (profile.landmarkObject.test(object.name + ' ' + (object.userData.name ?? ''))) {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.computeBoundingSphere();
        if (mesh.geometry.boundingSphere) landmarks.push(mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld));
      }
    });
    for (const [index, shot] of scenes.entries()) {
      const direction = mirrored ? -1 : 1;
      const landmark = index > 0 ? this.nearbyLandmark(graph, start + shot[0], shot[3], landmarks) : undefined;
      const from = this.pose(graph, start, shot, direction, 0, landmark);
      const to = this.pose(graph, start, shot, direction, Math.min(7, shot[3] * 0.4), landmark);
      this.shots.push({ from, to, seconds: mode === 'short' ? 1.12 : shot[5] });
    }
    this.seconds = this.shots.reduce((sum, shot) => sum + shot.seconds, 0) +
      (mode === 'short' ? .68 : DRIVE_SHOT_SECONDS);
  }

  private nearbyLandmark(graph: RaceGraph, distance: number, lead: number, candidates: THREE.Vector3[]): THREE.Vector3 | undefined {
    const road = graph.getMainLoopPointAtS(distance + lead * .65, this.routePoint).pos;
    let bestDistance = 35 ** 2;
    let closest: THREE.Vector3 | undefined;
    for (const point of candidates) {
      if (Math.abs(point.y - road.y) > 16) continue;
      const gap = point.distanceToSquared(road);
      if (gap < bestDistance) { bestDistance = gap; closest = point; }
    }
    return closest;
  }

  private pose(graph: RaceGraph, start: number, shot: CourseShot, sign: number, travel: number, landmark?: THREE.Vector3): Pose {
    const [distance, side, height, lead, fov] = shot;
    const anchor = graph.getMainLoopPointAtS(start + distance + travel, this.routePoint);
    const target = graph.getMainLoopPointAtS(start + distance + travel + lead);
    const road = this.collision.raycastRoadColumn(target.pos.x, target.pos.z, target.pos.y);
    const look = target.pos.setY((road.hit && Math.abs(road.y - target.pos.y) < 10 ? road.y : target.pos.y) + 1.35);
    if (landmark) look.lerp(landmark, .32);
    const eye = anchor.pos.clone().setY(anchor.pos.y + height).addScaledVector(
      this.ray.set(-anchor.tangentZ, 0, anchor.tangentX), side * sign * (1 - travel * .035));
    this.safeEye(eye, look, target.pos.y);
    return { eye, look, fov };
  }

  private safeEye(eye: THREE.Vector3, look: THREE.Vector3, targetY: number): void {
    // Clip the line of sight against the same geometry the chase camera uses.
    // A close clear shot is preferable to a sweep through an enclosed passage.
    this.ray.subVectors(eye, look);
    const length = this.ray.length();
    if (length < .2) return;
    this.ray.multiplyScalar(1 / length);
    const allowed = this.collision.raycastCameraObstacles(look, this.ray, length);
    if (allowed < length) eye.copy(look).addScaledVector(this.ray, Math.max(.18, allowed - .38));
    const floor = this.collision.raycastRoadColumn(eye.x, eye.z, targetY);
    if (floor.hit && Math.abs(floor.y - targetY) < 9 && eye.y < floor.y + 1.35) {
      eye.y = floor.y + 1.35;
      this.ray.subVectors(eye, look);
      const adjusted = this.ray.length();
      if (adjusted > .2) {
        this.ray.multiplyScalar(1 / adjusted);
        const clearance = this.collision.raycastCameraObstacles(look, this.ray, adjusted);
        if (clearance < adjusted) eye.copy(look).addScaledVector(this.ray, Math.max(.18, clearance - .38));
      }
    }
  }

  apply(camera: THREE.PerspectiveCamera, hero: KartEntity, elapsed: number, mirrored: boolean): boolean {
    if (elapsed < 0 || elapsed >= this.seconds || !this.shots.length) return false;
    let fov = 62;
    for (const shot of this.shots) {
      if (elapsed < shot.seconds) {
        const p = THREE.MathUtils.smoothstep(elapsed / shot.seconds, 0, 1);
        this.eye.lerpVectors(shot.from.eye, shot.to.eye, p);
        this.look.lerpVectors(shot.from.look, shot.to.look, p);
        fov = THREE.MathUtils.lerp(shot.from.fov, shot.to.fov, p);
        this.safeEye(this.eye, this.look, this.look.y);
        camera.position.copy(this.eye);
        camera.lookAt(this.look);
        camera.fov = fov;
        camera.updateProjectionMatrix();
        return true;
      }
      elapsed -= shot.seconds;
    }
    const cameFrom = this.seconds - this.shots.reduce((sum, shot) => sum + shot.seconds, 0);
    const p = THREE.MathUtils.smoothstep(elapsed / cameFrom, 0, 1);
    const yaw = hero.renderYaw;
    this.eye.copy(hero.renderPos).addScaledVector(
      this.ray.set(Math.sin(yaw + (mirrored ? -.4 : .4) * (1 - p)), 0, Math.cos(yaw + (mirrored ? -.4 : .4) * (1 - p))),
      -THREE.MathUtils.lerp(9.8, 6.2, p));
    this.eye.y += THREE.MathUtils.lerp(4.65, 2.8, p);
    this.look.copy(hero.renderPos).addScaledVector(this.ray.set(Math.sin(yaw), 0, Math.cos(yaw)), 4);
    this.look.y += 1.2;
    this.safeEye(this.eye, this.look, hero.renderPos.y);
    camera.position.copy(this.eye);
    camera.lookAt(this.look);
    camera.fov = THREE.MathUtils.lerp(57, 62, p);
    camera.updateProjectionMatrix();
    return true;
  }

  upcomingShadowFocus(elapsed: number, start: THREE.Vector3): THREE.Vector3 | undefined {
    if (elapsed < 0 || elapsed > this.seconds) return;
    for (let i = 0; i < this.shots.length; i++) {
      elapsed -= this.shots[i].seconds;
      if (elapsed < 0) return elapsed >= -.46 ? this.shots[i + 1]?.from.look ?? start : undefined;
    }
  }
}
