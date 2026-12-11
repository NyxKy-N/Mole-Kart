/* @internal provenance:NyxKy */
import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';
import { RACE_PRESENTATION, type CourseShot } from './RacePresentationProfiles';

export type RaceIntroMode = 'full' | 'short' | 'off';
export const ONLINE_INTRO_SECONDS = 5.25;
export const ONLINE_COUNTDOWN_SECONDS = 3.1;

type ShotSegment = {
  eyeCurve: THREE.CatmullRomCurve3;
  lookCurve: THREE.CatmullRomCurve3;
  fovFrom: number;
  fovTo: number;
  seconds: number;
};

type ObstacleEntry = {
  mesh: THREE.Mesh;
  box: THREE.Box3;
};

const DRIVE_SHOT_SECONDS = 1.15;
const SHOT_WAYPOINTS = 8;
const IGNORE_OBSTACLE_RE = /(?:sky(?:box|sphere|dome|star)?|portsky|sunflare|cloud|water|river|sea|halo|banner|decal|shadow|marking|trigger|boost|speed.?speed|checkpoint|race-podium)/i;

export class RaceIntro {
  private readonly shots: ShotSegment[] = [];
  private readonly visualObstacles: ObstacleEntry[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly scratchA = new THREE.Vector3();
  private readonly heroAnchor = new THREE.Vector3();
  private readonly rayBack = new THREE.Vector3();
  private readonly floorRayOrigin = new THREE.Vector3();
  private readonly ceilRayOrigin = new THREE.Vector3();
  private readonly routePoint = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
  private readonly hits: THREE.Intersection[] = [];
  private activeShotIdx = -1;
  private prevElapsed = -1;
  private readonly smoothedEye = new THREE.Vector3();
  private readonly smoothedLook = new THREE.Vector3();
  readonly seconds: number;

  constructor(
    id: string,
    mode: RaceIntroMode,
    graph: RaceGraph,
    private readonly collision: TrackCollision,
    visual: THREE.Group,
    hero: KartEntity,
    mirrored: boolean,
  ) {
    const profile = RACE_PRESENTATION[id];
    if (mode === 'off' || !profile) {
      this.seconds = 0;
      return;
    }

    const startS = graph.projectPosition(hero.pos.x, hero.pos.z, hero.pos.y).s;
    const baseY = hero.pos.y;
    const scenes = mode === 'short' ? profile.shots.slice(0, 1) : profile.shots;
    const landmarks: THREE.Vector3[] = [];
    const boxSize = new THREE.Vector3();

    visual.updateMatrixWorld(true);
    visual.traverseVisible((object) => {
      const label = `${object.name} ${object.userData?.name ?? ''}`;
      if (!(object as THREE.Mesh).isMesh) return;
      const mesh = object as THREE.Mesh;

      if (profile.landmarkObject.test(label)) {
        mesh.geometry.computeBoundingSphere();
        if (mesh.geometry.boundingSphere) {
          landmarks.push(mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld));
        }
      }

      if (IGNORE_OBSTACLE_RE.test(label)) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mats.every((m) => !m || (m.transparent && !m.alphaTest))) return;
      if (mats.some((m) => m && IGNORE_OBSTACLE_RE.test(m.name || ''))) return;

      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      box.getSize(boxSize);
      if ((boxSize.y < 1.0 && Math.max(boxSize.x, boxSize.z) < 2.2) || boxSize.x > 1200 || boxSize.y > 400) {
        return;
      }
      this.visualObstacles.push({ mesh, box });
    });

    const sign = mirrored ? -1 : 1;
    for (const [index, shot] of scenes.entries()) {
      const landmark = index > 0 ? this.nearbyLandmark(graph, startS + shot[0], baseY, shot[3], landmarks) : undefined;
      const seg = this.buildShotSegment(
        graph,
        startS,
        baseY,
        shot,
        sign,
        mode === 'short' ? 1.12 : shot[5],
        landmark,
      );
      this.shots.push(seg);
    }

    this.seconds =
      this.shots.reduce((sum, shot) => sum + shot.seconds, 0) +
      (mode === 'short' ? 0.68 : DRIVE_SHOT_SECONDS);
  }

  private sampleRouteY(graph: RaceGraph, fromS: number, toS: number, seedY: number): number {
    const delta = toS - fromS;
    const steps = Math.max(1, Math.ceil(Math.abs(delta) / 14));
    let y = seedY;
    for (let i = 1; i <= steps; i++) {
      const s = fromS + (delta * i) / steps;
      const pt = graph.getMainLoopPointAtS(s, this.routePoint);
      const hintY = graph.hasElevation && Math.abs(pt.pos.y) > 1e-4 ? pt.pos.y : y;
      const road = this.collision.raycastRoadColumn(pt.pos.x, pt.pos.z, hintY);
      if (road.hit) {
        y = road.y;
      }
    }
    return y;
  }

  private raycastVisualDistance(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    if (this.visualObstacles.length === 0 || maxDist <= 0.05) return maxDist;
    this.raycaster.set(origin, dir);
    this.raycaster.near = 0.05;
    this.raycaster.far = maxDist;
    const rc = this.raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    rc.firstHitOnly = true;
    let closest = maxDist;

    for (let i = 0; i < this.visualObstacles.length; i++) {
      const entry = this.visualObstacles[i];
      if (!this.raycaster.ray.intersectsBox(entry.box)) continue;
      this.hits.length = 0;
      this.raycaster.intersectObject(entry.mesh, false, this.hits);
      if (this.hits.length > 0 && this.hits[0].distance < closest) {
        closest = this.hits[0].distance;
        this.raycaster.far = closest;
      }
    }
    this.hits.length = 0;
    return closest;
  }

  private raycastBidirectionalClearance(a: THREE.Vector3, b: THREE.Vector3, includeVisual: boolean): number {
    this.ray.subVectors(b, a);
    const length = this.ray.length();
    if (length < 0.25) return length;
    this.ray.multiplyScalar(1 / length);
    let allowed = this.collision.raycastCameraObstacles(a, this.ray, length);
    this.rayBack.copy(this.ray).negate();
    const colBack = this.collision.raycastCameraObstacles(b, this.rayBack, length);
    if (colBack < length) {
      allowed = Math.min(allowed, Math.max(0.25, length - colBack));
    }
    if (includeVisual) {
      allowed = Math.min(allowed, this.raycastVisualDistance(a, this.ray, length));
      const visBack = this.raycastVisualDistance(b, this.rayBack, length);
      if (visBack < length) {
        allowed = Math.min(allowed, Math.max(0.25, length - visBack));
      }
    }
    return allowed;
  }

  private sampleTerrainFloorY(x: number, z: number, roadY: number, includeVisual: boolean, ceilY = Infinity): number {
    let floorY = roadY;
    const floorCapY = Number.isFinite(ceilY) ? Math.min(roadY + 42, ceilY - 0.5) : roadY + 42;
    const probeTop = Number.isFinite(ceilY) ? Math.min(roadY + 42, ceilY - 0.4) : roadY + 42;
    const road = this.collision.raycastRoadColumn(x, z, roadY);
    if (road.hit && road.y > roadY - 8 && road.y < floorCapY) {
      floorY = Math.max(floorY, road.y);
    }
    const ground = this.collision.raycastGround(x, probeTop, z, 65, 2.0);
    if (ground.hit && ground.y > roadY - 8 && ground.y < floorCapY) {
      floorY = Math.max(floorY, ground.y);
    }
    if (includeVisual && this.visualObstacles.length > 0) {
      const visTop = Number.isFinite(ceilY) ? Math.min(roadY + 44, ceilY - 0.4) : roadY + 44;
      this.floorRayOrigin.set(x, visTop, z);
      const hitDist = this.raycastVisualDistance(this.floorRayOrigin, this.down, 52);
      if (hitDist < 52) {
        const hitY = this.floorRayOrigin.y - hitDist;
        if (hitY > roadY - 8 && hitY < floorCapY) {
          floorY = Math.max(floorY, hitY);
        }
      }
    }
    return floorY;
  }

  private sampleCeilingY(x: number, z: number, roadY: number, _includeVisual: boolean): number {
    // Use solid collision geometry starting above arch/gate height so thin props or foliage don't push cameras into the ground.
    this.ceilRayOrigin.set(x, roadY + 2.8, z);
    const ceiling = this.collision.raycastCameraObstacles(this.ceilRayOrigin, this.up, 24);
    if (ceiling < 24) {
      const ceilY = this.ceilRayOrigin.y + ceiling;
      if (ceilY >= roadY + 4.4) return ceilY;
    }
    return Infinity;
  }

  private nearbyLandmark(
    graph: RaceGraph,
    distance: number,
    seedY: number,
    lead: number,
    candidates: THREE.Vector3[],
  ): THREE.Vector3 | undefined {
    const roadPt = graph.getMainLoopPointAtS(distance + lead * 0.65, this.routePoint).pos.clone();
    roadPt.y = this.sampleRouteY(graph, distance, distance + lead * 0.65, seedY);
    let bestDistance = 35 ** 2;
    let closest: THREE.Vector3 | undefined;
    for (const point of candidates) {
      if (Math.abs(point.y - roadPt.y) > 16) continue;
      const gap = point.distanceToSquared(roadPt);
      if (gap < bestDistance) {
        bestDistance = gap;
        closest = point;
      }
    }
    if (closest) {
      const dist = Math.sqrt(bestDistance);
      const clear = this.raycastBidirectionalClearance(
        this.scratchA.set(roadPt.x, roadPt.y + 3.0, roadPt.z),
        closest,
        true,
      );
      if (clear < dist * 0.72) return undefined;
    }
    return closest;
  }

  private smoothPoints(points: THREE.Vector3[], passes = 2): void {
    const n = points.length;
    if (n < 3) return;
    const tmp = points.map((p) => p.clone());
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < n; i++) tmp[i].copy(points[i]);
      for (let i = 1; i < n - 1; i++) {
        points[i].set(
          tmp[i - 1].x * 0.25 + tmp[i].x * 0.5 + tmp[i + 1].x * 0.25,
          tmp[i - 1].y * 0.25 + tmp[i].y * 0.5 + tmp[i + 1].y * 0.25,
          tmp[i - 1].z * 0.25 + tmp[i].z * 0.5 + tmp[i + 1].z * 0.25,
        );
      }
    }
  }

  private buildShotSegment(
    graph: RaceGraph,
    startS: number,
    baseY: number,
    shot: CourseShot,
    sign: number,
    seconds: number,
    landmark?: THREE.Vector3,
  ): ShotSegment {
    const [distance, rawSide, rawHeight, lead, fov] = shot;
    const travel = Math.min(10, Math.max(4.5, lead * 0.42));
    const shotStartY = this.sampleRouteY(graph, startS, startS + distance, baseY);

    const anchors: THREE.Vector3[] = [];
    const rights: Array<{ x: number; z: number }> = [];
    const lookPoints: THREE.Vector3[] = [];
    let walkingY = shotStartY;
    let walkingS = startS + distance;

    for (let i = 0; i < SHOT_WAYPOINTS; i++) {
      const u = i / (SHOT_WAYPOINTS - 1);
      const anchorS = startS + distance + travel * u;
      walkingY = this.sampleRouteY(graph, walkingS, anchorS, walkingY);
      walkingS = anchorS;

      const anchor = graph.getMainLoopPointAtS(anchorS, this.routePoint);
      const anchorPos = anchor.pos.clone();
      anchorPos.y = walkingY;
      anchors.push(anchorPos);
      rights.push({ x: -anchor.tangentZ, z: anchor.tangentX });

      const lookY = this.sampleRouteY(graph, anchorS, anchorS + lead, walkingY);
      const target = graph.getMainLoopPointAtS(anchorS + lead);
      lookPoints.push(target.pos.clone().setY(lookY + 1.45));
    }

    // Decide landmark blending uniformly for the entire shot so look target never snaps mid-shot
    if (landmark) {
      let clearSamples = 0;
      for (const idx of [0, Math.floor((SHOT_WAYPOINTS - 1) / 2), SHOT_WAYPOINTS - 1]) {
        const blended = lookPoints[idx].clone().lerp(landmark, 0.25);
        const clearLen = this.raycastBidirectionalClearance(
          this.scratchA.set(anchors[idx].x, anchors[idx].y + 2.0, anchors[idx].z),
          blended,
          true,
        );
        if (clearLen >= this.scratchA.distanceTo(blended) * 0.85) clearSamples++;
      }
      if (clearSamples >= 2) {
        for (const lp of lookPoints) lp.lerp(landmark, 0.25);
      }
    }
    this.smoothPoints(lookPoints, 2);

    const sideFactors = [1.0, 0.65, 0.3, 0.0, -0.55];
    const heightOptions = [
      rawHeight,
      Math.max(4.0, rawHeight * 0.72),
      Math.max(3.2, rawHeight * 0.48),
      Math.min(18, rawHeight + 4.0),
    ];

    let bestScore = -Infinity;
    let bestTrajectory: THREE.Vector3[] | null = null;
    const rawFloorYs = new Float64Array(SHOT_WAYPOINTS);
    const smoothFloorYs = new Float64Array(SHOT_WAYPOINTS);
    const ceilYs = new Float64Array(SHOT_WAYPOINTS);

    for (const sf of sideFactors) {
      for (let i = 0; i < SHOT_WAYPOINTS; i++) {
        const u = i / (SHOT_WAYPOINTS - 1);
        const lateral = rawSide * sign * sf * (1 - u * 0.14);
        const ex = anchors[i].x + rights[i].x * lateral;
        const ez = anchors[i].z + rights[i].z * lateral;
        ceilYs[i] = this.sampleCeilingY(ex, ez, anchors[i].y, true);
        rawFloorYs[i] = this.sampleTerrainFloorY(ex, ez, anchors[i].y, true, ceilYs[i]);
      }
      // Smooth terrain baseline across the shot so curb/prop height spikes do not create vertical zigzags
      for (let i = 0; i < SHOT_WAYPOINTS; i++) {
        const prev = rawFloorYs[Math.max(0, i - 1)];
        const curr = rawFloorYs[i];
        const next = rawFloorYs[Math.min(SHOT_WAYPOINTS - 1, i + 1)];
        smoothFloorYs[i] = Math.max(curr, prev * 0.25 + curr * 0.5 + next * 0.25);
      }

      for (const h of heightOptions) {
        const traj: THREE.Vector3[] = [];
        let obstructedPenalty = 0;
        let heightPenalty = 0;
        let verticalJerkPenalty = 0;

        for (let i = 0; i < SHOT_WAYPOINTS; i++) {
          const u = i / (SHOT_WAYPOINTS - 1);
          const wy = anchors[i].y;
          const lateral = rawSide * sign * sf * (1 - u * 0.14);
          const ex = anchors[i].x + rights[i].x * lateral;
          const ez = anchors[i].z + rights[i].z * lateral;
          const ceilingY = ceilYs[i];
          const minEyeY = Math.max(wy + 2.4, smoothFloorYs[i] + 2.2);
          const maxEyeY = Number.isFinite(ceilingY) ? Math.max(minEyeY, ceilingY - 1.35) : Infinity;

          const desiredY = Number.isFinite(ceilingY) && ceilingY - wy < h + 2.0
            ? Math.min(maxEyeY, wy + Math.max(2.4, (ceilingY - wy) * 0.56))
            : Math.min(maxEyeY, Math.max(minEyeY, wy + h));

          const candidate = new THREE.Vector3(ex, desiredY, ez);
          const lookDist = Math.max(0.5, candidate.distanceTo(lookPoints[i]));
          const clearLook = this.raycastBidirectionalClearance(lookPoints[i], candidate, true);
          const lookRatio = clearLook / lookDist;

          const roadCenterClear = this.scratchA.set(anchors[i].x, wy + 2.2, anchors[i].z);
          const roadDist = Math.max(0.5, candidate.distanceTo(roadCenterClear));
          const clearRoad = this.raycastBidirectionalClearance(roadCenterClear, candidate, true);
          const roadRatio = clearRoad / roadDist;

          obstructedPenalty += (lookRatio < 0.96 ? (1 - lookRatio) * 60 : 0) +
            (roadRatio < 0.92 ? (1 - roadRatio) * 45 : 0);
          heightPenalty += Math.abs(desiredY - (wy + rawHeight)) * 0.25;
          if (i > 0) {
            verticalJerkPenalty += Math.abs(candidate.y - traj[i - 1].y) * 0.8;
          }
          traj.push(candidate);
        }

        const avgObs = obstructedPenalty / SHOT_WAYPOINTS;
        const avgHeight = heightPenalty / SHOT_WAYPOINTS;
        const sidePenalty = Math.abs(1 - sf) * 2.2 + (sf < 0 ? 3.5 : 0);
        const score = 100 - avgObs - sidePenalty - avgHeight - verticalJerkPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestTrajectory = traj;
        }
      }
    }

    const eyePoints = bestTrajectory ?? anchors.map((a) => a.clone().setY(a.y + Math.max(4.5, rawHeight)));

    // Fix only genuinely obstructed waypoints so clean trajectories remain silky smooth
    for (let i = 0; i < SHOT_WAYPOINTS; i++) {
      const lookDist = Math.max(0.5, eyePoints[i].distanceTo(lookPoints[i]));
      const clearLook = this.raycastBidirectionalClearance(lookPoints[i], eyePoints[i], true);
      if (clearLook / lookDist < 0.94) {
        this.safeEye(eyePoints[i], lookPoints[i], anchors[i].y, true);
      }
    }
    this.smoothPoints(eyePoints, 3);
    for (let i = 0; i < SHOT_WAYPOINTS; i++) {
      const lookDist = Math.max(0.5, eyePoints[i].distanceTo(lookPoints[i]));
      const clearLook = this.raycastBidirectionalClearance(lookPoints[i], eyePoints[i], true);
      if (clearLook / lookDist < 0.94 || eyePoints[i].y < anchors[i].y + 2.0) {
        this.safeEye(eyePoints[i], lookPoints[i], anchors[i].y, true);
      }
    }

    return {
      eyeCurve: new THREE.CatmullRomCurve3(eyePoints, false, 'centripetal', 0.35),
      lookCurve: new THREE.CatmullRomCurve3(lookPoints, false, 'centripetal', 0.35),
      fovFrom: fov,
      fovTo: Math.max(52, fov - 2),
      seconds,
    };
  }

  private safeEye(
    eye: THREE.Vector3,
    look: THREE.Vector3,
    targetY: number,
    includeVisual = false,
    minHeightAboveFloor = 1.85,
  ): void {
    this.ceilRayOrigin.set(eye.x, targetY + 2.8, eye.z);
    const ceilDist = this.collision.raycastCameraObstacles(this.ceilRayOrigin, this.up, 24);
    const rawCeilY = ceilDist < 24 ? this.ceilRayOrigin.y + ceilDist : Infinity;
    const floorCapY = Number.isFinite(rawCeilY) ? Math.min(targetY + 35, rawCeilY - 0.5) : targetY + 35;
    const groundProbeTop = Number.isFinite(rawCeilY)
      ? Math.min(Math.max(targetY, eye.y) + 12, rawCeilY - 0.4)
      : Math.max(targetY, eye.y) + 28;

    const floor = this.collision.raycastRoadColumn(eye.x, eye.z, targetY);
    const ground = this.collision.raycastGround(eye.x, groundProbeTop, eye.z, 55, 2.0);
    let minY = targetY + Math.min(1.8, minHeightAboveFloor);
    if (floor.hit && floor.y > targetY - 8 && floor.y < floorCapY) {
      minY = Math.max(minY, floor.y + minHeightAboveFloor);
    }
    if (ground.hit && ground.y > targetY - 8 && ground.y < floorCapY) {
      minY = Math.max(minY, ground.y + minHeightAboveFloor);
    }
    if (includeVisual && this.visualObstacles.length > 0) {
      const visTop = Math.min(Math.max(targetY, eye.y) + 5.5, floorCapY);
      if (visTop > targetY - 2) {
        this.floorRayOrigin.set(eye.x, visTop, eye.z);
        const d = this.raycastVisualDistance(this.floorRayOrigin, this.down, 46);
        if (d < 46) {
          const vy = this.floorRayOrigin.y - d;
          if (vy > targetY - 8 && vy < floorCapY) {
            minY = Math.max(minY, vy + minHeightAboveFloor);
          }
        }
      }
    }

    const maxY = Number.isFinite(rawCeilY) && rawCeilY >= minY + 1.4 ? rawCeilY - 1.2 : Infinity;

    if (eye.y < minY) eye.y = minY;
    else if (eye.y > maxY) eye.y = maxY;

    // Keep line of sight from look to eye unobstructed against both sides of track geometry.
    const clampClear = (pullMinY: boolean) => {
      const length = look.distanceTo(eye);
      if (length <= 0.25) return;
      const allowed = this.raycastBidirectionalClearance(look, eye, includeVisual);
      if (allowed < length) {
        this.ray.subVectors(eye, look).multiplyScalar(1 / length);
        eye.copy(look).addScaledVector(this.ray, Math.max(0.45, allowed - 0.55));
        if (pullMinY && eye.y < minY) {
          eye.y = minY;
          const reLen = look.distanceTo(eye);
          if (reLen > 0.25) {
            const recheck = this.raycastBidirectionalClearance(look, eye, includeVisual);
            if (recheck < reLen) {
              this.ray.subVectors(eye, look).multiplyScalar(1 / reLen);
              eye.copy(look).addScaledVector(this.ray, Math.max(0.4, recheck - 0.35));
            }
          }
        }
      }
    };
    clampClear(true);
  }

  apply(camera: THREE.PerspectiveCamera, hero: KartEntity, elapsed: number, mirrored: boolean): boolean {
    if (elapsed < 0 || elapsed >= this.seconds || !this.shots.length) return false;
    let remaining = elapsed;
    for (let shotIdx = 0; shotIdx < this.shots.length; shotIdx++) {
      const shot = this.shots[shotIdx];
      if (remaining < shot.seconds) {
        const u = THREE.MathUtils.clamp(remaining / shot.seconds, 0, 1);
        const eased = THREE.MathUtils.smoothstep(u, 0, 1);
        shot.eyeCurve.getPointAt(eased, this.eye);
        shot.lookCurve.getPointAt(eased, this.look);
        this.safeEye(this.eye, this.look, this.look.y - 1.45, false);

        const isCut = shotIdx !== this.activeShotIdx || elapsed < this.prevElapsed - 0.02 || elapsed - this.prevElapsed > 0.25;
        const dt = isCut ? 0 : Math.max(0.001, elapsed - this.prevElapsed);
        this.activeShotIdx = shotIdx;
        this.prevElapsed = elapsed;
        if (isCut) {
          this.smoothedEye.copy(this.eye);
          this.smoothedLook.copy(this.look);
        } else {
          this.smoothedEye.lerp(this.eye, 1 - Math.exp(-9 * dt));
          this.smoothedLook.lerp(this.look, 1 - Math.exp(-11 * dt));
          this.smoothedEye.y = Math.max(this.smoothedEye.y, this.look.y - 1.45 + 1.65);
        }

        camera.position.copy(this.smoothedEye);
        camera.lookAt(this.smoothedLook);
        camera.fov = THREE.MathUtils.lerp(shot.fovFrom, shot.fovTo, eased);
        camera.updateProjectionMatrix();
        return true;
      }
      remaining -= shot.seconds;
    }

    const totalShotsSec = this.shots.reduce((sum, shot) => sum + shot.seconds, 0);
    const driveSeconds = Math.max(0.1, this.seconds - totalShotsSec);
    const p = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(remaining / driveSeconds, 0, 1), 0, 1);
    const yaw = hero.renderYaw;
    const sweepAngle = yaw + (mirrored ? -0.45 : 0.45) * (1 - p);
    this.eye.copy(hero.renderPos).addScaledVector(
      this.ray.set(Math.sin(sweepAngle), 0, Math.cos(sweepAngle)),
      -THREE.MathUtils.lerp(9.2, 6.2, p),
    );
    this.eye.y += THREE.MathUtils.lerp(3.9, 2.8, p);
    this.heroAnchor.copy(hero.renderPos);
    this.heroAnchor.y += 1.25;
    this.safeEye(this.eye, this.heroAnchor, hero.renderPos.y, true, 1.25);
    this.look.copy(hero.renderPos).addScaledVector(this.ray.set(Math.sin(yaw), 0, Math.cos(yaw)), 4);
    this.look.y += 1.2;
    this.safeEye(this.eye, this.look, hero.renderPos.y, true, 1.25);

    const heroShotIdx = this.shots.length;
    const isCut = heroShotIdx !== this.activeShotIdx || elapsed < this.prevElapsed - 0.02 || elapsed - this.prevElapsed > 0.25;
    const dt = isCut ? 0 : Math.max(0.001, elapsed - this.prevElapsed);
    this.activeShotIdx = heroShotIdx;
    this.prevElapsed = elapsed;
    if (isCut) {
      this.smoothedEye.copy(this.eye);
      this.smoothedLook.copy(this.look);
    } else {
      this.smoothedEye.lerp(this.eye, 1 - Math.exp(-12 * dt));
      this.smoothedLook.lerp(this.look, 1 - Math.exp(-14 * dt));
    }

    camera.position.copy(this.smoothedEye);
    camera.lookAt(this.smoothedLook);
    camera.fov = THREE.MathUtils.lerp(57, 62, p);
    camera.updateProjectionMatrix();
    return true;
  }

  upcomingShadowFocus(elapsed: number, start: THREE.Vector3): THREE.Vector3 | undefined {
    if (elapsed < 0 || elapsed > this.seconds) return;
    let remaining = elapsed;
    for (let i = 0; i < this.shots.length; i++) {
      remaining -= this.shots[i].seconds;
      if (remaining < 0) {
        return remaining >= -0.46 ? this.shots[i + 1]?.lookCurve.getPointAt(0, this.scratchA) ?? start : undefined;
      }
    }
  }
}
/*! build-ref:NyxKy */
