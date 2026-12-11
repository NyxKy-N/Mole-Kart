// nk-trace: NyxKy
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { baseTrackKey, isGlacierTrack, type SurfaceType, type TrackMeta, type TrackTriggerBox } from '../types';
import type { RaceGraph } from './RaceGraph';
import { blockedRampApproach, inspectPlacedFlight, MAX_PLACED_JUMP_ARC, placedSolidGeometry, placedSolidTopFaces, PLACEMENT_GRAVITY } from './PlacedModelCollision';

// Patch Mesh raycast for accelerated BVH raycasting
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface GroundHit {
  hit: boolean;
  y: number;
  normal: THREE.Vector3;
  surface: SurfaceType;
}

export interface BouncePadInfo {
  id: number;
  direction?: THREE.Vector3;
  mushroom?: boolean;
  sphereBall?: boolean;
  surfaceY?: number;
  center?: THREE.Vector3;
  radius?: number;
  landing?: THREE.Vector3;
  hSpeed: number;
  vSpeed: number;
}

interface JumpPadInfo {
  forward: THREE.Vector3;
  launch?: { speed: number; lift: number; fixedSpeed?: boolean };
  landing?: THREE.Vector3;
  flightArc?: number;
  isCannon?: boolean;
  cannonMuzzle?: THREE.Vector3;
}

interface PlacedBoost {
  acceleration: number;
  lift?: number;
}

interface TriggerSphere {
  approachOnly?: boolean;
  placementId?: string;
  fixedLaunchSpeed?: boolean;
  landing?: THREE.Vector3;
  flightArc?: number;
  sphereRadius?: number;
  footprint?: TrackTriggerBox['footprint'];
  isCannon?: boolean;
  cannonMuzzle?: THREE.Vector3;
  pos: THREE.Vector3;
  halfSize: THREE.Vector3;
  forward: THREE.Vector3;
  hSpeed: number;
  vSpeed: number;
}

const SAME_HEIGHT_EPS = 1e-5;
const PLACED_TOP_PRIORITY = 3;
const MANOR_SAND_PRIORITY = 7;
const GROUND_SURFACES: SurfaceType[] = [
  'road',
  'boost',
  'offroad',
  'offroad',
  'water_shallow',
  'water_deep',
  'death',
  'offroad',
];

export class TrackCollision {
  readonly icyRoad: boolean;
  private groundMesh: THREE.Mesh | null = null;
  private groundSurfaceAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null = null;
  private roadMesh: THREE.Mesh | null = null;
  private offroadMesh: THREE.Mesh | null = null;
  private wallMesh: THREE.Mesh | null = null;
  private placedWallMesh: THREE.Mesh | null = null;
  private placedTopMesh: THREE.Mesh | null = null;
  private readonly placedSolids: NonNullable<TrackMeta['placedSolids']>;
  private deathMesh: THREE.Mesh | null = null;
  private boostMesh: THREE.Mesh | null = null;
  private placedBoosts: { deck: THREE.Mesh; bounds: THREE.Box3; settings: PlacedBoost }[] = [];
  private mushroomMesh: THREE.Mesh | null = null;
  private mushroomPadIds = new Set<number>();

  private speedUps: TriggerSphere[] = [];
  private jumpPads: TriggerSphere[] = [];
  private bouncePads: TriggerSphere[] = [];
  private sphereBouncePads: { id: number; bp: TriggerSphere }[] = [];
  private nonMushroomBouncePads: { id: number; bp: TriggerSphere }[] = [];
  private bounceBoosts = new Set<TriggerSphere>();
  private directedBounces = new Set<TriggerSphere>();

  private raycaster = new THREE.Raycaster();
  private tmpDown = new THREE.Vector3(0, -1, 0);
  private tmpOrigin = new THREE.Vector3();
  private readonly groundIntersections: THREE.Intersection[] = [];
  private tmpSphere = new THREE.Sphere();
  private tmpVec = new THREE.Vector3();
  private tmpClosest = new THREE.Vector3();
  private tmpTriNormal = new THREE.Vector3();
  private tmpRayDir = new THREE.Vector3();
  private readonly tmpPushAccum = new THREE.Vector3();
  private readonly tmpHitNormal = new THREE.Vector3(0, 1, 0);
  private readonly tmpSweepNormal = new THREE.Vector3(0, 1, 0);
  private readonly tmpRoadNormal = new THREE.Vector3(0, 1, 0);

  public worldBounds = new THREE.Box3(
    new THREE.Vector3(-400, -100, -400),
    new THREE.Vector3(400, 300, 400),
  );

  constructor(collisionScene: THREE.Group, meta: TrackMeta, graph?: RaceGraph) {
    this.icyRoad = isGlacierTrack(meta.id);
    this.placedSolids = meta.placedSolids ?? [];
    collisionScene.updateMatrixWorld(true);

    const buckets: Record<string, THREE.BufferGeometry[]> = {
      road: [],
      offroad: [],
      manor_sand: [],
      water_shallow: [],
      water_deep: [],
      wall: [],
      guardrail: [],
      propwall: [],
      death: [],
      boost: [],
      mushroom: [],
    };
    const mushroomTops: THREE.BufferGeometry[] = [];

    collisionScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const cat = (mesh.name.split('__')[0] || 'road').toLowerCase();
      if (cat === 'boost' && mesh.userData.placedBoost) {
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld).expandByScalar(0.65);
        this.placedBoosts.push({ deck: mesh, bounds, settings: mesh.userData.placedBoost as PlacedBoost });
      }
      const cap = /^road__mushroom_cap_(\d+)$/.exec(mesh.name);
      if (cap) this.mushroomPadIds.add(Number(cap[1]));
      const targetBucket = cap ? buckets.mushroom : buckets[cat] ?? buckets.wall;
      const geom = mesh.geometry.clone();
      // Keep only position attribute for fast merging & BVH
      for (const attr of Object.keys(geom.attributes)) {
        if (attr !== 'position') {
          geom.deleteAttribute(attr);
        }
      }
      const nonIndexed = geom.index ? geom.toNonIndexed() : geom;
      if (nonIndexed !== geom) geom.dispose();
      nonIndexed.applyMatrix4(mesh.matrixWorld);
      if (nonIndexed.attributes.position && nonIndexed.attributes.position.count >= 3) {
        targetBucket.push(nonIndexed);
        if (cap) {
          const top = nonIndexed.clone();
          const ids = new Uint16Array(top.getAttribute('position').count).fill(Number(cap[1]));
          top.setAttribute('mushroomPad', new THREE.BufferAttribute(ids, 1));
          mushroomTops.push(top);
        }
      } else {
        nonIndexed.dispose();
      }
    });

    const buildBvhMesh = (list: THREE.BufferGeometry[]): THREE.Mesh | null => {
      if (list.length === 0) return null;
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (list.length > 1) {
        for (const g of list) g.dispose();
      }
      if (!merged) return null;
      (merged as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(merged);
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.updateMatrixWorld(true);
      return mesh;
    };

    const groundParts: THREE.BufferGeometry[] = [];
    const addGroundBucket = (list: THREE.BufferGeometry[], surfaceCode: number) => {
      for (const src of list) {
        const copy = src.clone();
        const count = copy.getAttribute('position').count;
        const codes = new Uint8Array(count).fill(surfaceCode);
        copy.setAttribute('surfaceCode', new THREE.BufferAttribute(codes, 1));
        groundParts.push(copy);
      }
    };
    addGroundBucket(buckets.road, 0);
    addGroundBucket(buckets.mushroom, 0);
    addGroundBucket(buckets.boost, 1);
    addGroundBucket(buckets.offroad, 2);
    addGroundBucket(buckets.water_shallow, 4);
    addGroundBucket(buckets.water_deep, 5);
    addGroundBucket(buckets.death, 6);
    addGroundBucket(buckets.manor_sand, MANOR_SAND_PRIORITY);
    for (const g of buckets.water_shallow) g.dispose();
    for (const g of buckets.water_deep) g.dispose();
    this.groundMesh = buildBvhMesh(groundParts);
    this.groundSurfaceAttr = this.groundMesh?.geometry.getAttribute('surfaceCode') ?? null;

    this.roadMesh = buildBvhMesh([...buckets.road, ...buckets.mushroom]);
    this.mushroomMesh = buildBvhMesh(mushroomTops);
    this.offroadMesh = buildBvhMesh([...buckets.offroad, ...buckets.manor_sand]);
    this.deathMesh = buildBvhMesh(buckets.death);
    this.boostMesh = buildBvhMesh(buckets.boost);
    const filteredWalls = this.filterWallGeometries(buckets.wall, graph);
    for (const g of buckets.wall) g.dispose();
    const filteredPropWalls = this.filterPropWallGeometries(buckets.propwall);
    for (const g of buckets.propwall) g.dispose();
    const positionOnly = (geometry: THREE.BufferGeometry) => {
      const triangles = geometry.toNonIndexed();
      geometry.dispose();
      triangles.deleteAttribute('normal');
      triangles.deleteAttribute('uv');
      return triangles;
    };
    const modelWalls = this.placedSolids.map(solid => positionOnly(placedSolidGeometry(solid)));
    this.placedWallMesh = buildBvhMesh(modelWalls.map(geometry => geometry.clone()));
    this.placedTopMesh = buildBvhMesh(this.placedSolids.flatMap(solid => placedSolidTopFaces(solid).map(positionOnly)));
    this.wallMesh = buildBvhMesh([...filteredWalls, ...filteredPropWalls, ...buckets.guardrail, ...modelWalls]);

    // Compute bounds from road/wall
    const box = new THREE.Box3();
    for (const m of [this.roadMesh, this.offroadMesh, this.wallMesh]) {
      if (m) {
        m.geometry.computeBoundingBox();
        if (m.geometry.boundingBox) box.union(m.geometry.boundingBox);
      }
    }
    if (!box.isEmpty()) {
      this.worldBounds.copy(box).expandByScalar(40);
      this.worldBounds.max.y += 120;
    }

    const toTriggers = (arr: TrackTriggerBox[]): TriggerSphere[] =>
      arr.map((t) => ({
        pos: new THREE.Vector3(t.pos[0], t.pos[1], t.pos[2]),
        halfSize: new THREE.Vector3(
          Math.max(1.5, t.size[0] * 0.5),
          Math.max(1.5, t.size[1] * 0.5),
          Math.max(1.5, t.size[2] * 0.5),
        ),
        forward: t.forward
          ? new THREE.Vector3(t.forward[0], t.forward[1], t.forward[2]).normalize()
          : new THREE.Vector3(0, 0, -1),
        approachOnly: t.approachOnly,
        placementId: t.placementId,
        fixedLaunchSpeed: t.fixedLaunchSpeed,
        landing: t.landing ? new THREE.Vector3(...t.landing) : undefined,
        flightArc: t.flightArc,
        sphereRadius: t.sphereRadius,
        footprint: t.footprint,
        isCannon: t.isCannon,
        cannonMuzzle: t.cannonMuzzle ? new THREE.Vector3(...t.cannonMuzzle) : undefined,
        hSpeed: t.hSpeed ?? 35,
        vSpeed: t.vSpeed ?? 35,
      }));

    this.speedUps = toTriggers(meta.speedUps || []);
    this.jumpPads = toTriggers(meta.jumpPlatforms || []);
    if (graph) {
      for (const j of this.jumpPads) {
        if (j.approachOnly) continue;
        const sample = graph.projectPosition(j.pos.x, j.pos.z, j.pos.y);
        const fh = Math.hypot(j.forward.x, j.forward.z);
        const dot = fh > 1e-4 ? (j.forward.x * sample.tangentX + j.forward.z * sample.tangentZ) / fh : 0;
        if (dot < 0.6) {
          j.forward.set(sample.tangentX, 0, sample.tangentZ).normalize();
        }
      }
    }
    this.bouncePads = toTriggers(meta.bouncePads || []);
    for (let id = 0; id < this.bouncePads.length; id++) {
      if (this.mushroomPadIds.has(id)) continue;
      const bp = this.bouncePads[id];
      if (bp.sphereRadius) this.sphereBouncePads.push({ id, bp });
      this.nonMushroomBouncePads.push({ id, bp });
    }
    if (baseTrackKey(meta.id) === 'volcano') {
      this.directedBounces = new Set(this.bouncePads.filter((_, index) => !!meta.bouncePads[index].forward));
    }
    this.bounceBoosts = new Set(this.speedUps.filter(boost =>
      this.bouncePads.some(bounce => bounce.pos.distanceToSquared(boost.pos) < 16)));

  }

  dispose(): void {
    for (const mesh of [this.groundMesh, this.roadMesh, this.offroadMesh,
      this.wallMesh, this.deathMesh, this.boostMesh, this.mushroomMesh, this.placedWallMesh, this.placedTopMesh]) {
      if (!mesh) continue;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }

  public createPracticeWireframe(): THREE.Group {
    const group = new THREE.Group();
    for (const [mesh, color] of [[this.roadMesh, 0x46c9ff], [this.wallMesh, 0xff776a]] as const) {
      if (!mesh) continue;
      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 8),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.62, depthWrite: false }));
      wire.position.y = 0.035;
      group.add(wire);
    }
    return group;
  }

  sweepMushroomLanding(
    from: THREE.Vector3,
    to: THREE.Vector3,
    output?: GroundHit & { point: THREE.Vector3 },
  ): (GroundHit & { point: THREE.Vector3 }) | null {
    if (!this.mushroomMesh || to.y >= from.y) return null;
    this.tmpRayDir.subVectors(to, from);
    const length = this.tmpRayDir.length();
    if (length <= 0.001) return null;
    this.raycaster.set(from, this.tmpRayDir.divideScalar(length));
    this.raycaster.near = 0;
    this.raycaster.far = length + 0.035;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    const hit = this.raycaster.intersectObject(this.mushroomMesh, false, this.groundIntersections)[0];
    this.groundIntersections.length = 0;
    if (!hit) return null;
    if (output) {
      output.hit = true;
      output.y = hit.point.y;
      output.surface = 'road';
      if (hit.face) {
        output.normal.copy(hit.face.normal);
        if (output.normal.y < 0) output.normal.negate();
      } else {
        output.normal.set(0, 1, 0);
      }
      output.point.copy(hit.point);
      return output;
    }
    const normal = hit.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0);
    if (normal.y < 0) normal.negate();
    return { hit: true, y: hit.point.y, normal, surface: 'road', point: hit.point.clone() };
  }

  private mushroomTopAt(pos: THREE.Vector3): number | undefined {
    if (!this.mushroomMesh) return;
    this.tmpOrigin.set(pos.x, pos.y + 0.55, pos.z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = 1.15;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    const hit = this.raycaster.intersectObject(this.mushroomMesh, false, this.groundIntersections)[0];
    this.groundIntersections.length = 0;
    if (hit?.face) return this.mushroomMesh.geometry.getAttribute('mushroomPad').getX(hit.face.a);
  }

  private filterWallGeometries(
    list: THREE.BufferGeometry[],
    graph?: RaceGraph,
  ): THREE.BufferGeometry[] {
    if (list.length === 0) return list;
    const outPositions: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    for (const geom of list) {
      const posAttr = geom.getAttribute('position');
      if (!posAttr) continue;
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        a.fromBufferAttribute(posAttr, i);
        b.fromBufferAttribute(posAttr, i + 1);
        c.fromBufferAttribute(posAttr, i + 2);
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        nrm.crossVectors(e1, e2);
        if (nrm.lengthSq() < 1e-10) continue;
        nrm.normalize();

        // Filter out ramp/ground-like surfaces inside wall mesh
        if (Math.abs(nrm.y) > 0.48) continue;

        const cx = (a.x + b.x + c.x) / 3;
        const cz = (a.z + b.z + c.z) / 3;
        const triMaxY = Math.max(a.y, b.y, c.y);

        const hit = this.raycastRoadOnly(cx, triMaxY + 3.0, cz, 12);
        if (hit.hit) {
          // Discard road lips, ramp seams, and bridge skirts below guardrail lip height
          if (triMaxY <= hit.y + 0.38) continue;
          if (graph) {
            const sample = graph.projectPosition(cx, cz, hit.y);
            const crossRoadAlign = Math.abs(nrm.x * sample.tangentX + nrm.z * sample.tangentZ);
            if (
              Math.abs(sample.lateralOffset) < sample.roadWidth * 0.45 &&
              crossRoadAlign > 0.55 &&
              triMaxY <= hit.y + 3.6
            ) {
              continue;
            }
          }
        }

        outPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }

    if (outPositions.length === 0) return [];
    const filtered = new THREE.BufferGeometry();
    filtered.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
    return [filtered];
  }

  private filterPropWallGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
    if (list.length === 0) return list;
    const outPositions: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    for (const geom of list) {
      const posAttr = geom.getAttribute('position');
      if (!posAttr) continue;
      for (let i = 0; i + 2 < posAttr.count; i += 3) {
        a.fromBufferAttribute(posAttr, i);
        b.fromBufferAttribute(posAttr, i + 1);
        c.fromBufferAttribute(posAttr, i + 2);
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        nrm.crossVectors(e1, e2);
        if (nrm.lengthSq() < 1e-10) continue;
        nrm.normalize();
        // Keep only non-horizontal faces of solid prop colliders (trees, statues, buildings)
        if (Math.abs(nrm.y) > 0.48) continue;
        outPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }

    if (outPositions.length === 0) return [];
    const filtered = new THREE.BufferGeometry();
    filtered.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
    return [filtered];
  }

  raycastGround(x: number, y: number, z: number, maxDist = 25, upperClearance = 1.65, output?: GroundHit): GroundHit {
    const startY = y + upperClearance;
    this.tmpOrigin.set(x, startY, z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = maxDist + upperClearance;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = false;

    const result = output ?? { hit: false, y: -Infinity, surface: 'air', normal: new THREE.Vector3() };
    result.hit = false;
    result.y = -Infinity;
    result.surface = 'air';
    result.normal.set(0, 1, 0);
    const bestPriority = this.testGroundMesh(result, this.groundMesh, 'road', Infinity, Infinity);
    this.testGroundMesh(result, this.placedTopMesh, 'offroad', y + 0.18, bestPriority);

    if (result.hit) result.normal.normalize();
    else result.y = -999;
    return result;
  }

  private testGroundMesh(
    result: GroundHit,
    mesh: THREE.Mesh | null,
    surface: SurfaceType,
    maxY: number,
    bestPriority: number,
  ): number {
    if (!mesh) return bestPriority;
    const hits = this.raycaster.intersectObject(mesh, false, this.groundIntersections);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const hy = hit.point.y;
      if (hy > maxY) continue;
      let priority = PLACED_TOP_PRIORITY;
      let resolvedSurface = surface;
      if (mesh === this.groundMesh && hit.face && this.groundSurfaceAttr) {
        priority = this.groundSurfaceAttr.getX(hit.face.a);
        resolvedSurface = GROUND_SURFACES[priority] ?? 'road';
      }
      const authoredLaneWithSand = (priority <= 1 && bestPriority === MANOR_SAND_PRIORITY) ||
        (bestPriority <= 1 && priority === MANOR_SAND_PRIORITY);
      const sameHeight = authoredLaneWithSand ? 0.6 : SAME_HEIGHT_EPS;
      if (
        result.hit &&
        !(hy > result.y + sameHeight || (Math.abs(hy - result.y) <= sameHeight && priority < bestPriority))
      ) {
        continue;
      }
      result.hit = true;
      result.y = hy;
      result.surface = resolvedSurface;
      bestPriority = priority;
      if (hit.face) {
        result.normal.copy(hit.face.normal);
        if (result.normal.y < 0) result.normal.negate();
      } else result.normal.set(0, 1, 0);
    }
    this.groundIntersections.length = 0;
    return bestPriority;
  }

  raycastRoadOnly(x: number, y: number, z: number, maxDist = 40, output?: GroundHit): GroundHit {
    const startY = y + 3.0;
    this.tmpOrigin.set(x, startY, z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = maxDist + 3.0;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;

    let bestY = -Infinity;
    const bestNormal = output ? output.normal.set(0, 1, 0) : this.tmpRoadNormal.set(0, 1, 0);
    let bestSurface: SurfaceType = 'air';

    const testMesh = (mesh: THREE.Mesh | null, surface: SurfaceType) => {
      if (!mesh) return;
      const hit = this.raycaster.intersectObject(mesh, false, this.groundIntersections)[0];
      this.groundIntersections.length = 0;
      if (hit && hit.point.y > bestY) {
        bestY = hit.point.y;
        bestSurface = surface;
        if (hit.face) {
          bestNormal.copy(hit.face.normal);
          if (bestNormal.y < 0) bestNormal.negate();
        } else {
          bestNormal.set(0, 1, 0);
        }
      }
    };

    testMesh(this.roadMesh, 'road');
    testMesh(this.boostMesh, 'boost');

    if (bestSurface === 'air') {
      if (output) {
        output.hit = false;
        output.y = -999;
        output.normal.set(0, 1, 0);
        output.surface = 'air';
        return output;
      }
      return { hit: false, y: -999, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
    }
    if (output) {
      output.hit = true;
      output.y = bestY;
      output.normal.normalize();
      output.surface = bestSurface;
      return output;
    }
    return { hit: true, y: bestY, normal: bestNormal.clone().normalize(), surface: bestSurface };
  }

  public raycastRoadColumn(x: number, z: number, preferredY?: number, output?: GroundHit): GroundHit {
    const startY = this.worldBounds.max.y + 30;
    const totalSpan = this.worldBounds.max.y - this.worldBounds.min.y + 60;
    this.tmpOrigin.set(x, startY, z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = totalSpan;
    const rc = this.raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    rc.firstHitOnly = false;

    let bestHit = false;
    let bestY = -Infinity;
    let bestScore = Infinity;
    const bestNormal = output ? output.normal.set(0, 1, 0) : this.tmpHitNormal.set(0, 1, 0);
    let bestSurface: SurfaceType = 'air';

    const testMesh = (mesh: THREE.Mesh | null, surface: SurfaceType) => {
      if (!mesh) return;
      const hits = this.raycaster.intersectObject(mesh, false, this.groundIntersections);
      for (const h of hits) {
        const score = preferredY !== undefined ? Math.abs(h.point.y - preferredY) : -h.point.y;
        if (!bestHit || score < bestScore) {
          bestHit = true;
          bestScore = score;
          bestY = h.point.y;
          bestSurface = surface;
          if (h.face) {
            bestNormal.copy(h.face.normal);
            if (bestNormal.y < 0) bestNormal.negate();
          } else {
            bestNormal.set(0, 1, 0);
          }
        }
      }
      this.groundIntersections.length = 0;
    };

    try {
      testMesh(this.roadMesh, 'road');
      testMesh(this.boostMesh, 'boost');
    } finally {
      rc.firstHitOnly = true;
    }

    if (!bestHit) {
      if (output) {
        output.hit = false;
        output.y = -999;
        output.normal.set(0, 1, 0);
        output.surface = 'air';
        return output;
      }
      return { hit: false, y: -999, normal: new THREE.Vector3(0, 1, 0), surface: 'air' };
    }
    if (output) {
      output.hit = true;
      output.y = bestY;
      output.normal.normalize();
      output.surface = bestSurface;
      return output;
    }
    return { hit: true, y: bestY, normal: bestNormal.clone().normalize(), surface: bestSurface };
  }

  public isClearOfPlacedModels(pos: THREE.Vector3, end = pos): boolean {
    return !blockedRampApproach(this.placedSolids, pos, end);
  }

  public hasDrivableBelow(x: number, y: number, z: number, maxDist = 75): boolean {
    this.tmpOrigin.set(x, y + 1.0, z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = maxDist + 1.0;
    const rc = this.raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    rc.firstHitOnly = true;
    for (const mesh of [this.roadMesh, this.boostMesh, this.offroadMesh]) {
      if (!mesh) continue;
      const hit = this.raycaster.intersectObject(mesh, false, this.groundIntersections).length > 0;
      this.groundIntersections.length = 0;
      if (hit) return true;
    }
    return false;
  }

  public sweepGroundLanding(from: THREE.Vector3, to: THREE.Vector3, output?: GroundHit): GroundHit | null {
    if (to.y >= from.y) return null;
    this.tmpOrigin.set(from.x, from.y + 0.3, from.z);
    this.tmpRayDir.set(to.x - from.x, (to.y - 0.25) - (from.y + 0.3), to.z - from.z);
    const length = this.tmpRayDir.length();
    if (length <= 0.01) return null;
    this.raycaster.set(this.tmpOrigin, this.tmpRayDir.divideScalar(length));
    this.raycaster.near = 0;
    this.raycaster.far = length + 0.05;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;

    let bestY = -Infinity;
    const bestNormal = output ? output.normal.set(0, 1, 0) : this.tmpSweepNormal.set(0, 1, 0);
    let bestSurface: SurfaceType = 'air';
    const test = (mesh: THREE.Mesh | null, surface: SurfaceType) => {
      if (!mesh) return;
      const hit = this.raycaster.intersectObject(mesh, false, this.groundIntersections)[0];
      this.groundIntersections.length = 0;
      if (hit && hit.point.y > bestY) {
        bestY = hit.point.y;
        bestSurface = surface;
        if (hit.face) {
          bestNormal.copy(hit.face.normal);
          if (bestNormal.y < 0) bestNormal.negate();
        } else {
          bestNormal.set(0, 1, 0);
        }
      }
    };
    test(this.roadMesh, 'road');
    test(this.boostMesh, 'boost');
    test(this.offroadMesh, 'offroad');
    test(this.placedTopMesh, 'offroad');
    if (bestSurface === 'air') return null;
    if (output) {
      output.hit = true;
      output.y = bestY;
      output.normal.normalize();
      output.surface = bestSurface;
      return output;
    }
    return { hit: true, y: bestY, normal: bestNormal.clone().normalize(), surface: bestSurface };
  }

  public sweepWallSegment(from: THREE.Vector3, to: THREE.Vector3, vel: THREE.Vector3, radius: number): boolean {
    if (!this.wallMesh) return false;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 1e-4) return false;
    this.tmpRayDir.set(dx / segLen, 0, dz / segLen);
    const r = Math.min(radius, 1.05);
    const maxRay = segLen + r * 0.72;
    const rc = this.raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    rc.firstHitOnly = true;

    let earliestHit: THREE.Intersection | null = null;
    for (const [hOff, mesh] of [[0.55, this.wallMesh], [1.05, this.wallMesh], [0.12, this.placedWallMesh]] as const) {
      if (!mesh) continue;
      this.tmpOrigin.set(from.x, from.y + hOff, from.z);
      this.raycaster.set(this.tmpOrigin, this.tmpRayDir);
      this.raycaster.near = 0;
      this.raycaster.far = maxRay;
      const hit = this.raycaster.intersectObject(mesh, false, this.groundIntersections)[0];
      this.groundIntersections.length = 0;
      if (hit && (!earliestHit || hit.distance < earliestHit.distance)) {
        earliestHit = hit;
      }
    }
    if (!earliestHit) return false;

    const nrm = this.tmpTriNormal;
    if (earliestHit.face) {
      nrm.copy(earliestHit.face.normal);
    } else {
      nrm.copy(this.tmpRayDir).negate();
    }
    nrm.y = 0;
    if (nrm.lengthSq() < 1e-6) {
      nrm.copy(this.tmpRayDir).negate();
    } else {
      nrm.normalize();
      if (nrm.dot(this.tmpRayDir) > 0) nrm.negate();
    }
    const safeDist = Math.max(0, earliestHit.distance - r * 0.65);
    if (safeDist < segLen) {
      to.x = from.x + this.tmpRayDir.x * safeDist + nrm.x * 0.05;
      to.z = from.z + this.tmpRayDir.z * safeDist + nrm.z * 0.05;
    } else {
      const push = r * 0.65 - (earliestHit.distance - segLen);
      if (push > 0) {
        to.x += nrm.x * push;
        to.z += nrm.z * push;
      }
    }
    const vn = vel.x * nrm.x + vel.z * nrm.z;
    if (vn < 0) {
      vel.x -= 1.2 * vn * nrm.x;
      vel.z -= 1.2 * vn * nrm.z;
      vel.x *= 0.9;
      vel.z *= 0.9;
    }
    return true;
  }

  public raycastWall(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    if (!this.wallMesh || maxDist <= 0) return maxDist;
    const lenSq = dir.lengthSq();
    if (lenSq < 1e-10) return maxDist;
    this.tmpRayDir.copy(dir).divideScalar(Math.sqrt(lenSq));
    this.raycaster.set(origin, this.tmpRayDir);
    this.raycaster.near = 0;
    this.raycaster.far = maxDist;
    const rc = this.raycaster as THREE.Raycaster & { firstHitOnly: boolean };
    rc.firstHitOnly = true;
    const hit = this.raycaster.intersectObject(this.wallMesh, false, this.groundIntersections)[0];
    this.groundIntersections.length = 0;
    if (hit && hit.distance <= maxDist) {
      return hit.distance;
    }
    return maxDist;
  }

  public raycastCameraObstacles(origin: THREE.Vector3, direction: THREE.Vector3, distance: number): number {
    this.raycaster.set(origin, direction);
    this.raycaster.near = 0.015;
    this.raycaster.far = distance;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    for (const mesh of [this.wallMesh, this.roadMesh, this.offroadMesh, this.boostMesh]) {
      if (!mesh) continue;
      const hit = this.raycaster.intersectObject(mesh, false, this.groundIntersections)[0];
      this.groundIntersections.length = 0;
      if (hit) this.raycaster.far = Math.min(this.raycaster.far, hit.distance);
    }
    return this.raycaster.far;
  }

  checkDeathVolume(pos: THREE.Vector3): boolean {
    if (pos.y < this.worldBounds.min.y - 10) return true;
    if (!this.deathMesh) return false;
    // Tight ray so road surfaces right above lava/death planes do not false-trigger
    this.tmpOrigin.set(pos.x, pos.y + 0.45, pos.z);
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = 0.95;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    const hit = this.raycaster.intersectObject(this.deathMesh, false, this.groundIntersections).length > 0;
    this.groundIntersections.length = 0;
    return hit;
  }

  resolveWalls(pos: THREE.Vector3, vel: THREE.Vector3, radius: number): boolean {
    if (!this.wallMesh) return false;
    const bvh = (this.wallMesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree;
    if (!bvh) return false;

    let hitAny = false;
    const r = Math.min(radius, 1.05);
    const checkPos = this.tmpOrigin.set(pos.x, pos.y + 1.05, pos.z);
    this.tmpSphere.set(checkPos, r);

    const pushAccum = this.tmpPushAccum.set(0, 0, 0);

    bvh.shapecast({
      intersectsBounds: (box) => box.intersectsSphere(this.tmpSphere),
      intersectsTriangle: (tri) => {
        tri.getNormal(this.tmpTriNormal);
        // Skip sloped ramp/ground-like triangles inside wall mesh
        if (Math.abs(this.tmpTriNormal.y) > 0.48) return false;
        const triMaxY = Math.max(tri.a.y, tri.b.y, tri.c.y);
        if (triMaxY <= pos.y + 0.38) return false;

        tri.closestPointToPoint(this.tmpSphere.center, this.tmpClosest);
        if (this.tmpClosest.y <= pos.y + 0.18) return false;
        this.tmpVec.subVectors(this.tmpSphere.center, this.tmpClosest);
        // Horizontal push primarily
        this.tmpVec.y *= 0.2;
        const distSq = this.tmpVec.lengthSq();
        if (distSq < r * r && distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const pen = r - dist;
          this.tmpVec.divideScalar(dist);
          this.tmpVec.y = 0;
          if (this.tmpVec.lengthSq() > 1e-6) {
            this.tmpVec.normalize();
            pushAccum.addScaledVector(this.tmpVec, pen);
            hitAny = true;
          }
        }
        return false;
      },
    });

    if (hitAny) {
      const len = pushAccum.length();
      if (len > 1e-6) {
        const nx = pushAccum.x / len;
        const nz = pushAccum.z / len;
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= 1.25 * vn * nx;
          vel.z -= 1.25 * vn * nz;
          vel.x *= 0.9;
          vel.z *= 0.9;
        }
        const pushLen = Math.min(len, r * 1.5);
        pos.x += nx * pushLen;
        pos.z += nz * pushLen;
      }
    }
    return hitAny;
  }

  checkBoostPad(pos: THREE.Vector3, surface: SurfaceType): boolean {
    if (surface === 'boost') return true;
    for (const b of this.speedUps) {
      if (surface !== 'road' && (surface !== 'offroad' || !this.bounceBoosts.has(b))) continue;
      if (
        Math.abs(pos.y - b.pos.y) <= b.halfSize.y + 0.6 &&
        this.insidePad(b, pos, 0.65)
      ) {
        return true;
      }
    }
    return false;
  }

  getPlacedBoost(pos: THREE.Vector3): PlacedBoost | undefined {
    let closest = 0.55;
    let settings: PlacedBoost | undefined;
    this.tmpOrigin.copy(pos).y += 0.55;
    this.raycaster.set(this.tmpOrigin, this.tmpDown);
    this.raycaster.near = 0;
    this.raycaster.far = 1.1;
    (this.raycaster as THREE.Raycaster & { firstHitOnly: boolean }).firstHitOnly = true;
    for (const pad of this.placedBoosts) {
      if (!pad.bounds.containsPoint(pos)) continue;
      const hit = this.raycaster.intersectObject(pad.deck, false, this.groundIntersections)[0];
      this.groundIntersections.length = 0;
      if (!hit) continue;
      const difference = Math.abs(hit.point.y - pos.y);
      if (difference < closest) {
        closest = difference;
        settings = pad.settings;
      }
    }
    return settings;
  }

  private insidePad(pad: TriggerSphere, pos: THREE.Vector3, margin: number): boolean {
    const dx = pos.x - pad.pos.x, dz = pos.z - pad.pos.z;
    if (!pad.footprint) return Math.abs(dx) <= pad.halfSize.x + margin && Math.abs(dz) <= pad.halfSize.z + margin;
    const fLen = Math.hypot(pad.forward.x, pad.forward.z) || 1;
    const fx = pad.forward.x / fLen, fz = pad.forward.z / fLen;
    const along = dx * fx + dz * fz;
    const across = dx * fz - dz * fx;
    return Math.abs(along) <= pad.footprint.length / 2 + margin && Math.abs(across) <= pad.footprint.width / 2 + margin;
  }

  checkJumpPad(pos: THREE.Vector3, yaw = 0, grounded = true): JumpPadInfo | null {
    if (!grounded) return null;
    for (const j of this.jumpPads) {
      if (j.approachOnly) {
        const fLen = Math.hypot(j.forward.x, j.forward.z) || 1;
        if ((j.forward.x * Math.sin(yaw) + j.forward.z * Math.cos(yaw)) / fLen < 0.65) continue;
      }
      const margin = j.footprint || j.approachOnly ? 0.35 : 2;
      if (Math.abs(pos.y - j.pos.y) > j.halfSize.y + 2.8) continue;
      if (!this.insidePad(j, pos, margin)) continue;
      let speed = j.hSpeed, lift = j.vSpeed, flightArc = j.flightArc, fixedSpeed = j.fixedLaunchSpeed;
      if (j.placementId && j.landing && flightArc !== undefined && this.placedSolids.length) {
        const { requiredArc } = inspectPlacedFlight(this.placedSolids, pos, j.landing);
        if (requiredArc > MAX_PLACED_JUMP_ARC) continue;
        if (requiredArc > flightArc) {
          flightArc = requiredArc;
          const distance = Math.hypot(j.landing.x - pos.x, j.landing.z - pos.z);
          const duration = Math.max(0.35, distance / speed, Math.sqrt(8 * flightArc / PLACEMENT_GRAVITY));
          speed = distance / duration;
          lift = (j.landing.y - pos.y + 4 * flightArc) / duration;
          fixedSpeed = true;
        }
      }
      return {
        forward: j.forward,
        launch: j.approachOnly ? { speed, lift, fixedSpeed } : undefined,
        landing: j.landing,
        flightArc,
        isCannon: j.isCannon,
        cannonMuzzle: j.cannonMuzzle,
      };
    }
    return null;
  }

  mushroomLaunchVerticalSpeed(
    pos: THREE.Vector3, yaw: number, padId: number, horizontalSpeed: number, defaultSpeed: number,
  ): number {
    const x = Math.sin(yaw), z = Math.cos(yaw);
    let closest = Infinity;
    let speed = defaultSpeed;
    for (const id of this.mushroomPadIds) {
      if (id === padId) continue;
      const pad = this.bouncePads[id];
      if (!pad) continue;
      const dx = pad.pos.x - pos.x, dz = pad.pos.z - pos.z;
      const distance = Math.hypot(dx, dz);
      const ahead = dx * x + dz * z;
      const sideways = dx * z - dz * x;
      if (ahead < 14 || ahead >= closest || distance > 78 || ahead < distance * 0.9 ||
          Math.abs(sideways) > Math.min(pad.halfSize.x, pad.halfSize.z) * 0.57) continue;
      const landing = this.raycastRoadColumn(pad.pos.x, pad.pos.z, pad.pos.y + 4);
      if (!landing.hit) continue;
      const height = landing.y - pos.y;
      const discriminant = defaultSpeed ** 2 - 56 * height;
      const expectedDistance = discriminant >= 0
        ? horizontalSpeed * (defaultSpeed + Math.sqrt(discriminant)) / 28 : 0;
      const landingMargin = Math.min(pad.halfSize.x, pad.halfSize.z) * 0.48;
      const time = ahead / horizontalSpeed;
      let landingSpeed = 14 * time + height / time;
      if (landingSpeed < 10.5 && expectedDistance > ahead) {
        const farHalfTime = (ahead + landingMargin * 0.7) / horizontalSpeed;
        landingSpeed = 14 * farHalfTime + height / farHalfTime;
      }
      if (Math.abs(expectedDistance - ahead) <= landingMargin) {
        closest = ahead;
        speed = defaultSpeed;
      } else if (landingSpeed >= 7.5 && landingSpeed <= 34) {
        closest = ahead;
        speed = landingSpeed;
      }
    }
    return speed;
  }

  resolveSphereBouncePushout(pos: THREE.Vector3, vel: THREE.Vector3, kartRadius = 0.75): boolean {
    let pushed = false;
    for (let i = 0; i < this.sphereBouncePads.length; i++) {
      const bp = this.sphereBouncePads[i].bp;
      const radius = bp.sphereRadius!;
      const r = radius + kartRadius;
      this.tmpVec.subVectors(pos, bp.pos);
      const dSq = this.tmpVec.lengthSq();
      if (dSq < r * r) {
        const d = Math.sqrt(dSq);
        if (d > 1e-4) {
          this.tmpVec.divideScalar(d);
        } else {
          this.tmpVec.set(0, 1, 0);
        }
        pos.copy(bp.pos).addScaledVector(this.tmpVec, r);
        const vn = vel.dot(this.tmpVec);
        if (vn < 0) {
          vel.addScaledVector(this.tmpVec, -1.25 * vn);
        }
        if (this.tmpVec.y > -0.35 && this.tmpVec.y < 0.35) {
          vel.y = Math.max(vel.y, 9);
        }
        pushed = true;
        continue;
      }
      // Solid lower tapered balloon body & hanging wicker basket pushout
      if (pos.y < bp.pos.y && pos.y >= bp.pos.y - radius * 1.65) {
        const depthFrac = THREE.MathUtils.clamp((bp.pos.y - pos.y) / (radius * 1.45), 0, 1);
        const bodyR = THREE.MathUtils.lerp(radius * 0.88, 5.2, depthFrac) + kartRadius;
        const dx = pos.x - bp.pos.x;
        const dz = pos.z - bp.pos.z;
        const hSq = dx * dx + dz * dz;
        if (hSq < bodyR * bodyR) {
          const hDist = Math.sqrt(hSq);
          const nx = hDist > 1e-4 ? dx / hDist : 0;
          const nz = hDist > 1e-4 ? dz / hDist : 1;
          pos.x = bp.pos.x + nx * bodyR;
          pos.z = bp.pos.z + nz * bodyR;
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) {
            vel.x -= 1.25 * vn * nx;
            vel.z -= 1.25 * vn * nz;
          }
          pushed = true;
        }
      }
    }
    return pushed;
  }

  checkBouncePad(pos: THREE.Vector3, grounded = true): BouncePadInfo | null {
    const capId = grounded ? this.mushroomTopAt(pos) : undefined;
    const cap = capId === undefined ? undefined : this.bouncePads[capId];
    if (cap && capId !== undefined) {
      return { id: capId, mushroom: true, hSpeed: cap.hSpeed, vSpeed: cap.vSpeed,
        direction: this.directedBounces.has(cap) ? cap.forward : undefined, landing: cap.landing };
    }
    for (let i = 0; i < this.nonMushroomBouncePads.length; i++) {
      const { id, bp } = this.nonMushroomBouncePads[i];
      if (bp.sphereRadius) {
        const sphereR = bp.sphereRadius + 0.15;
        const triggerR = sphereR + 0.95;
        const dx = pos.x - bp.pos.x;
        const dy = pos.y - bp.pos.y;
        const dz = pos.z - bp.pos.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        const horizSq = dx * dx + dz * dz;
        if (distSq <= triggerR * triggerR && dy >= -sphereR * 0.05 && horizSq <= (sphereR * 0.97) ** 2) {
          const clampedHorizSq = Math.min(sphereR * sphereR * 0.92, horizSq);
          const domeY = bp.pos.y + Math.sqrt(Math.max(0.08, sphereR * sphereR - clampedHorizSq));
          const surfaceY = domeY - pos.y <= 2.4 ? Math.max(domeY, pos.y) : pos.y;
          return {
            id,
            mushroom: false,
            sphereBall: true,
            surfaceY,
            center: bp.pos,
            radius: sphereR,
            hSpeed: bp.hSpeed,
            vSpeed: bp.vSpeed,
            direction: this.directedBounces.has(bp) ? bp.forward : undefined,
            landing: bp.landing,
          };
        }
        continue;
      }
      if (!grounded) continue;
      if (
        Math.abs(pos.y - bp.pos.y) <= bp.halfSize.y + 2.4 &&
        this.insidePad(bp, pos, bp.footprint ? 0.65 : 1.4)
      ) {
        return {
          id,
          hSpeed: bp.hSpeed,
          vSpeed: bp.vSpeed,
          direction: this.directedBounces.has(bp) ? bp.forward : undefined,
          landing: bp.landing,
        };
      }
    }
    return null;
  }
}
/*! @preserve provenance:NyxKy */
