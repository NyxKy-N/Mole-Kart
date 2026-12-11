import * as THREE from 'three';
import { RaceGraph } from '../game/RaceGraph';
import { baseTrackKey, type TrackMeta, type TrackTriggerBox } from '../types';
import { createSolidRampTexture } from './TrackRamps';
import { FORWARD_COURSE_JUMPS, REVERSE_COURSE_JUMPS, REVERSE_MAPLE_BRIDGE } from './CourseJumpLayout';
import type { TrackPlacementLayout } from './TrackPlacementLayout';

type Point = [number, number, number];

type HeightSampler = (p: THREE.Vector3, tolerance?: number) => number | undefined;

function surfaceSampler(root: THREE.Group, includes: (mesh: THREE.Mesh) => boolean): HeightSampler {
  const roads: THREE.Mesh[] = [];
  root.traverse(obj => {
    if (obj instanceof THREE.Mesh && includes(obj)) roads.push(obj);
  });
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0), normal = new THREE.Vector3();
  return (p, tolerance = 3) => {
    ray.set(origin.copy(p).addScaledVector(down, -tolerance - 0.2), down);
    ray.far = 2 * tolerance + 0.4;
    let nearest: number | undefined;
    for (const hit of ray.intersectObjects(roads, false)) {
      if (!hit.face || Math.abs(normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y) < 0.61) continue;
      if (nearest === undefined || Math.abs(hit.point.y - p.y) < Math.abs(nearest - p.y)) nearest = hit.point.y;
    }
    return nearest;
  };
}

export function trackRoadSampler(collision: THREE.Group): HeightSampler {
  return surfaceSampler(collision, mesh => mesh.name.startsWith('road__'));
}

export function installLaunchBeacons(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const sample = trackRoadSampler(collision);
  let markerArt: { housing: THREE.MeshStandardMaterial; lamp: THREE.MeshBasicMaterial; post: THREE.BoxGeometry; lens: THREE.BufferGeometry } | undefined;
  for (const pad of meta.jumpPlatforms) {
    if (!pad.landing || !pad.forward) continue;
    const start = new THREE.Vector3(...pad.pos), landing = new THREE.Vector3(...pad.landing);
    if (landing.y - start.y < 2.5 && landing.distanceTo(start) < 28) continue;
    const ahead = new THREE.Vector3(...pad.forward).setY(0).normalize();
    if (ahead.lengthSq() < 0.9) continue;
    const across = new THREE.Vector3(ahead.z, 0, -ahead.x);
    const width = Math.min(7.5, (pad.footprint?.width ?? 14) * 0.43);
    const markers = new THREE.Group();
    markers.name = 'launch-approach-lights';
    for (const distance of [25, 13]) {
      for (const side of [-1, 1]) {
        const anchor = start.clone().addScaledVector(ahead, -distance).addScaledVector(across, side * width);
        const y = sample(anchor, 4);
        if (y === undefined) continue;
        if (!markerArt) {
          const lens = new THREE.BufferGeometry();
          // A front-facing chevron with a second arm to remain legible against bright scenery.
          lens.setAttribute('position', new THREE.Float32BufferAttribute([
            -0.55, -0.22, -0.19, 0, 0.32, -0.19, 0, 0.04, -0.19,
            -0.55, -0.22, -0.19, 0, 0.04, -0.19, -0.55, -0.5, -0.19,
            0, 0.32, -0.19, 0.55, -0.22, -0.19, 0, 0.04, -0.19,
            0.55, -0.22, -0.19, 0.55, -0.5, -0.19, 0, 0.04, -0.19,
          ], 3));
          markerArt = {
            housing: new THREE.MeshStandardMaterial({ color: 0x152635, roughness: 0.62 }),
            lamp: new THREE.MeshBasicMaterial({ color: 0x74fff4, side: THREE.DoubleSide, toneMapped: false }),
            post: new THREE.BoxGeometry(1.45, 1.32, 0.34), lens,
          };
        }
        anchor.y = y + 1.1;
        const marker = new THREE.Mesh(markerArt.post, markerArt.housing);
        marker.add(new THREE.Mesh(markerArt.lens, markerArt.lamp));
        marker.position.copy(visual.worldToLocal(anchor));
        marker.rotation.y = Math.atan2(ahead.x * (visual.scale.x < 0 ? -1 : 1), ahead.z);
        markers.add(marker);
      }
    }
    if (markers.children.length) visual.add(markers);
  }
}

export function installReverseFarmLogApproach(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const graph = new RaceGraph(meta);
  const entrance = graph.getMainLoopPointAtS(626).pos.setY(0.5);
  const surfaceRay = new THREE.Raycaster(entrance.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Vector3(0, -1, 0), 0, 2);
  const surface = surfaceRay.intersectObject(visual, true).find(hit => hit.object instanceof THREE.Mesh && hit.object.visible);
  const source = surface?.object as THREE.Mesh | undefined;
  const material = source && !Array.isArray(source.material) ? source.material.clone()
    : new THREE.MeshStandardMaterial({ color: 0xa97736, roughness: 0.92 });
  material.side = THREE.DoubleSide;
  material.vertexColors = false;
  const positions: number[] = [], uvs: number[] = [];
  const point = (s: number, offset: number, y: number) => {
    const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(s);
    return pos.set(pos.x - tangentZ * offset, y, pos.z + tangentX * offset);
  };
  const stations = [[626, 0.46, 6], [629, 0.62, 6], [636, 3.65, 5], [639, 3.68, 4], [643, 3.44, 4]];
  for (let i = 1; i < stations.length; i++) {
    const [s0, y0, w0] = stations[i - 1], [s1, y1, w1] = stations[i];
    const a = point(s0, -w0, y0), b = point(s0, w0, y0);
    const c = point(s1, -w1, y1), d = point(s1, w1, y1);
    for (const p of [a, c, b, b, c, d]) {
      uvs.push(p.x / 7, p.z / 7);
      positions.push(...visual.worldToLocal(p.clone()).toArray());
    }
  }
  const deck = new THREE.BufferGeometry();
  deck.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  deck.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  deck.computeVertexNormals();
  const lip = new THREE.Mesh(deck, material);
  lip.name = 'road__reverse_farm_log_entry';
  visual.add(lip);
  collision.add(lip.clone());
  collision.updateMatrixWorld(true);
}

export function installFarmLogDeckWalls(meta: TrackMeta, collision: THREE.Group, reversed: boolean): void {
  const graph = new RaceGraph(meta);
  const sampleRoad = trackRoadSampler(collision);
  const positions: number[] = [];
  // Distances on the reversed loop locate the raised deck, including the exit beyond the old guards.
  for (const side of [-1, 1]) {
    let previous: THREE.Vector3 | undefined;
    for (let s = 633; s <= 768; s += 1.0) {
      const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(reversed ? s : graph.lapLength - s);
      const cross = new THREE.Vector3(-tangentZ * side, 0, tangentX * side);
      const y = sampleRoad(pos.setY(3.5), 1.45);
      if (y === undefined) { previous = undefined; continue; }
      pos.y = y;
      let edge: THREE.Vector3 | undefined;
      let hasDrop = false;
      for (let d = 0.35; d <= 9; d += 0.35) {
        const probe = pos.clone().addScaledVector(cross, d);
        const deckY = sampleRoad(probe, 0.92);
        if (deckY === undefined) { hasDrop = true; break; }
        if (d >= 2.45) {
          edge = probe.addScaledVector(cross, -0.12).setY(deckY);
        }
      }
      if (!edge || !hasDrop) { previous = undefined; continue; }
      if (previous && previous.distanceToSquared(edge) < 16) {
        for (const [p, lift] of [[previous, -0.45], [edge, -0.45], [edge, 3.25],
          [previous, -0.45], [edge, 3.25], [previous, 3.25]] as const) {
          positions.push(...collision.worldToLocal(p.clone().add(new THREE.Vector3(0, lift, 0))).toArray());
        }
      }
      previous = edge;
    }
  }
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const guard = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  guard.name = 'guardrail__farm_log_deck';
  guard.visible = false;
  collision.add(guard);
  collision.updateMatrixWorld(true);
}

/**
 * Add invisible solid side guardrails wherever elevated wooden logs / bridges on Farm
 * lack side collision walls and would let a kart clip out and fall below the track.
 */
export function installFarmLogWalls(meta: TrackMeta, collision: THREE.Group): void {
  const graph = new RaceGraph(meta);
  if (graph.lapLength <= 10) return;

  collision.updateMatrixWorld(true);
  const drivableMeshes: THREE.Mesh[] = [];
  const existingWalls: THREE.Mesh[] = [];
  collision.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const nl = obj.name.toLowerCase();
    if (nl.startsWith('road__') || nl.startsWith('offroad__')) drivableMeshes.push(obj);
    else if (nl.startsWith('wall__') || nl.startsWith('guardrail__') || nl.startsWith('propwall__')) {
      existingWalls.push(obj);
    }
  });
  if (drivableMeshes.length === 0) return;

  const ray = new THREE.Raycaster();
  const bvhRay = ray as THREE.Raycaster & { firstHitOnly?: boolean };
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);
  const normal = new THREE.Vector3();
  const sampleDrivable = (x: number, yHint: number, z: number, upTol = 6, downTol = 8): number | undefined => {
    ray.set(origin.set(x, yHint + upTol, z), down);
    ray.near = 0;
    ray.far = upTol + downTol;
    bvhRay.firstHitOnly = false;
    let best: number | undefined;
    for (const hit of ray.intersectObjects(drivableMeshes, false)) {
      if (!hit.face) continue;
      normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (Math.abs(normal.y) < 0.55) continue;
      if (best === undefined || Math.abs(hit.point.y - yHint) < Math.abs(best - yHint)) {
        best = hit.point.y;
      }
    }
    return best;
  };

  const hasWallBetween = (from: THREE.Vector3, dir: THREE.Vector3, dist: number): boolean => {
    if (existingWalls.length === 0) return false;
    ray.set(from, dir);
    ray.near = 0;
    ray.far = dist;
    bvhRay.firstHitOnly = true;
    const hit = ray.intersectObjects(existingWalls, false).length > 0;
    bvhRay.firstHitOnly = false;
    return hit;
  };

  const positions: number[] = [];
  const step = 3.0;
  const count = Math.floor(graph.lapLength / step);
  const probeDir = new THREE.Vector3();

  for (const side of [-1, 1] as const) {
    let prevPt: THREE.Vector3 | null = null;
    for (let i = 0; i <= count; i++) {
      const s = (i % count) * step;
      const pt = graph.getMainLoopPointAtS(s);
      const cy = sampleDrivable(pt.pos.x, pt.pos.y, pt.pos.z, 12, 16);
      if (cy === undefined) {
        prevPt = null;
        continue;
      }

      // Outward lateral unit direction (perpendicular to path tangent)
      const ox = -pt.tangentZ * side;
      const oz = pt.tangentX * side;
      probeDir.set(ox, 0, oz);

      let edgeDist = 0;
      let edgeY = cy;
      for (let d = 1.5; d <= 26; d += 1.5) {
        const y = sampleDrivable(pt.pos.x + ox * d, edgeY, pt.pos.z + oz * d, 1.8, 2.2);
        if (y === undefined) break;
        edgeDist = d;
        edgeY = y;
      }

      if (edgeDist < 2.5) {
        prevPt = null;
        continue;
      }

      const ex = pt.pos.x + ox * Math.max(2.0, edgeDist - 0.15);
      const ez = pt.pos.z + oz * Math.max(2.0, edgeDist - 0.15);
      const beyondY = sampleDrivable(ex + ox * 2.4, edgeY, ez + oz * 2.4, 2.5, 10);
      const isDropOff = beyondY === undefined || beyondY < edgeY - 2.0;
      if (!isDropOff) {
        prevPt = null;
        continue;
      }

      // Check if an authored wall already protects this edge
      origin.set(pt.pos.x + ox * Math.max(0.5, edgeDist - 3.0), edgeY + 0.85, pt.pos.z + oz * Math.max(0.5, edgeDist - 3.0));
      if (hasWallBetween(origin, probeDir, 4.8)) {
        prevPt = null;
        continue;
      }

      const curPt = new THREE.Vector3(ex, edgeY, ez);
      if (prevPt && prevPt.distanceToSquared(curPt) < 12 * 12) {
        const y0a = prevPt.y - 2.2;
        const y1a = prevPt.y + 6.5;
        const y0b = curPt.y - 2.2;
        const y1b = curPt.y + 6.5;
        positions.push(
          prevPt.x, y0a, prevPt.z,
          curPt.x, y0b, curPt.z,
          curPt.x, y1b, curPt.z,
          prevPt.x, y0a, prevPt.z,
          curPt.x, y1b, curPt.z,
          prevPt.x, y1a, prevPt.z,
        );
      }
      prevPt = curPt;
    }
  }

  if (positions.length >= 18) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.applyMatrix4(collision.matrixWorld.clone().invert());
    geom.computeVertexNormals();
    const wallMesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    wallMesh.name = 'guardrail__farm_log_guard';
    wallMesh.visible = false;
    collision.add(wallMesh);
    collision.updateMatrixWorld(true);
  }
}

/**
 * Seal container roof seams and front approach gaps on Factory & MK1 Factory
 * so karts driving onto or bouncing across the orange/blue shipping containers never clip through.
 */
/* @module-meta NyxKy:rev1 */
export function installFactoryContainerDeck(collision: THREE.Group): void {
  const xMin = 224.8;
  const xMax = 246.2;
  const strips: Array<[number, number, number, number]> = [
    // [z0, y0, z1, y1]
    [-222.0, 4.35, -206.0, 11.05], // Approach ramp onto orange container 1
    [-206.0, 11.05, -182.0, 11.05], // Orange container 1 solid roof
    [-182.0, 11.05, -170.5, 18.05], // Mid ramp onto blue container 2
    [-170.5, 18.05, -121.0, 18.05], // Blue container 2 solid roof across gap
  ];

  const pos: number[] = [];
  for (const [z0, y0, z1, y1] of strips) {
    pos.push(
      xMin, y0, z0, xMax, y1, z1, xMax, y0, z0,
      xMin, y0, z0, xMin, y1, z1, xMax, y1, z1,
    );
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  const deckMesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  deckMesh.name = 'road__factory_container_bridge';
  deckMesh.visible = false;
  collision.add(deckMesh);

  // Neutralize stray death__die plane beneath the first container ramp so approaching slowly never triggers OOB
  const mirrorSign = collision.scale.x < 0 ? -1 : 1;
  const toRemove: THREE.Mesh[] = [];
  collision.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name.toLowerCase() === 'death__die') {
      const box = new THREE.Box3().setFromObject(obj);
      const xInRange = mirrorSign < 0 ? box.min.x < -210 : box.max.x > 210;
      if (!box.isEmpty() && xInRange && box.min.z < -200 && box.max.z > -226) {
        toRemove.push(obj);
      }
    }
  });
  for (const m of toRemove) m.parent?.remove(m);
  collision.updateMatrixWorld(true);
}

function stripMaterial(visual: THREE.Group, replaceExisting = false): THREE.Material {
  let original: THREE.Material | undefined;
  visual.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !/^speed(?:_world)?(?:_+\d+)*$/i.test(obj.name)) return;
    original ??= Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (replaceExisting) obj.visible = false;
  });
  const material = original?.clone() ?? new THREE.MeshBasicMaterial({ map: createSolidRampTexture() });
  material.side = THREE.DoubleSide;
  material.vertexColors = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -2;
  return material;
}

export function paintTakeoffStrip(
  visual: THREE.Group,
  roadY: HeightSampler,
  center: THREE.Vector3,
  forward: THREE.Vector3,
  width: number,
  length: number,
  material: THREE.Material,
): void {
  const right = new THREE.Vector3(forward.z, 0, -forward.x);
  const positions: number[] = [], uvs: number[] = [];
  const lanes = Math.ceil(width);
  for (let lane = 0; lane < lanes; lane++) {
    for (let row = 0; row < 3; row++) {
      const points = [[lane, row], [lane + 1, row], [lane, row + 1], [lane + 1, row + 1]];
      const heights: number[] = [];
      const world = points.map(([x, z]) => {
        const point = center.clone().addScaledVector(right, (x / lanes - 0.5) * width)
          .addScaledVector(forward, (z / 3 - 0.5) * length);
        const height = roadY(point, 2.2);
        if (height === undefined) return null;
        heights.push(height);
        point.y = height + 0.026;
        return visual.worldToLocal(point);
      });
      if (world.some(p => p === null) || Math.max(...heights) - Math.min(...heights) > 0.9) continue;
      for (const i of [0, 2, 1, 1, 2, 3]) {
        positions.push(...world[i]!.toArray());
        uvs.push(points[i][0] / lanes, points[i][1] / 3);
      }
    }
  }
  if (!positions.length) return;
  // A corrected takeoff supersedes any exploratory strip painted at the same lip.
  for (const child of [...visual.children]) {
    const previous = child.userData.takeoffCenter as THREE.Vector3 | undefined;
    if (!previous || Math.abs(previous.y - center.y) > 0.6 ||
      Math.hypot(previous.x - center.x, previous.z - center.z) > 2.3) continue;
    if (child instanceof THREE.Mesh) child.geometry.dispose();
    child.removeFromParent();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const strip = new THREE.Mesh(geometry, material);
  strip.name = 'takeoff-strip';
  strip.userData.takeoffCenter = center.clone();
  visual.add(strip);
}

function launchTrigger(start: THREE.Vector3, landing: THREE.Vector3, width: number, speed: number): TrackTriggerBox {
  const f = landing.clone().sub(start).setY(0).normalize();
  return {
    pos: start.toArray(), landing: landing.toArray(), forward: f.toArray(), approachOnly: true,
    hSpeed: speed, size: [width, 1.15, 2.8], footprint: { width, length: 2.8 },
  };
}

function removeSupersededRamp(visual: THREE.Group, collision: THREE.Group, points: THREE.Vector3[]): void {
  for (const root of [visual, collision]) {
    const retired: THREE.Object3D[] = [];
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh) || !(obj.userData.solidRampFrame || /^(solid-ramp-deck|road__solid_ramp)/.test(obj.name))) return;
      const center = new THREE.Box3().setFromObject(obj, true).getCenter(new THREE.Vector3());
      if (points.some(p => Math.abs(center.y - p.y) < 4 && Math.hypot(center.x - p.x, center.z - p.z) < 10)) {
        retired.push(obj);
      }
    });
    for (const obj of retired) obj.removeFromParent();
  }
}

export function configureCourseJumps(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  reversed: boolean,
): void {
  if (reversed && baseTrackKey(meta.id) === 'maple') {
    const mirror = visual.scale.x < 0 ? -1 : 1;
    const bridge = REVERSE_MAPLE_BRIDGE;
    const at = ([x, y, z]: readonly [number, number, number]) => new THREE.Vector3(x * mirror, y, z);
    const start = at(bridge.takeoff);
    const landing = at(bridge.landing);
    const roadY = trackRoadSampler(collision);
    const takeoffY = roadY(start, 1.5), landingY = roadY(landing, 1.5);
    if (takeoffY !== undefined && landingY !== undefined) {
      start.y = takeoffY;
      landing.y = landingY;
      removeSupersededRamp(visual, collision, [start, at(bridge.retiredRamp)]);
      meta.jumpPlatforms = meta.jumpPlatforms.filter(p => new THREE.Vector3(...p.pos).distanceToSquared(start) > 64);
      const pad = launchTrigger(start, landing, bridge.width, bridge.speed);
      pad.direction = 'reverse';
      pad.flightArc = bridge.arc;
      pad.footprint!.length = bridge.length;
      meta.jumpPlatforms.push(pad);
      paintTakeoffStrip(visual, trackRoadSampler(collision), start, new THREE.Vector3(...pad.forward!),
        bridge.width - 1, bridge.length - 0.6, stripMaterial(visual));
    }
  }
  const assisted = (reversed ? REVERSE_COURSE_JUMPS : FORWARD_COURSE_JUMPS)[meta.id];
  if (meta.id !== 'pirate_ship' && !assisted) return;
  const roadY = trackRoadSampler(collision);
  if (assisted) {
    const graph = new RaceGraph(meta);
    // Take off while still on the approach and land past the platform walls.
    const start = graph.getMainLoopPointAtS(assisted.start).pos.setY(assisted.fromY);
    const landing = graph.getMainLoopPointAtS(assisted.end).pos.setY(assisted.toY);
    const startY = roadY(start, 4);
    const landingY = roadY(landing, 4);
    if (startY === undefined || landingY === undefined) return;
    start.y = startY;
    landing.y = landingY;
    const pad = launchTrigger(start, landing, assisted.width, assisted.speed);
    pad.direction = reversed ? 'reverse' : 'forward';
    pad.flightArc = assisted.arc;
    pad.footprint!.length = reversed ? 4 : 6;
    if (reversed && baseTrackKey(meta.id) === 'factory') {
      const mirror = visual.scale.x < 0 ? -1 : 1;
      removeSupersededRamp(visual, collision, [start, graph.getMainLoopPointAtS(557).pos.setY(32),
        new THREE.Vector3(-115 * mirror, 31, 104)]);
    }
    if (!assisted.hidden) {
      meta.jumpPlatforms = meta.jumpPlatforms.filter(({ pos: [x, y, z] }) => {
        const progress = graph.projectPosition(x, z, y).s;
        return progress < assisted.start - 7 || progress > assisted.end;
      });
      paintTakeoffStrip(visual, roadY, start, new THREE.Vector3(...pad.forward!),
        assisted.width - 1.5, pad.footprint!.length - 0.4, stripMaterial(visual));
    }
    meta.jumpPlatforms.push(pad);
    if (!reversed) {
      const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(assisted.start - 14);
      const y = roadY(pos.setY(startY), 4);
      if (y === undefined) return;
      // Checkpoints within the jump can put a recovering kart beside or against the walls.
      meta.recoverPoints = meta.recoverPoints.filter(({ pos: [x, , z] }) => {
        const s = graph.projectPosition(x, z, undefined, true).s;
        return s < assisted.start || s > assisted.end;
      });
      meta.recoverPoints.push({ name: 'volcano_forward_jump_approach', pos: [pos.x, y, pos.z], forward: [tangentX, 0, tangentZ] });
    }
  } else if (meta.id === 'pirate_ship') {
    // Keep the deck and its collision. Only the authored directional launches cross gaps.
    meta.jumpPlatforms = meta.jumpPlatforms.filter(pad => pad.direction && pad.landing);
    const art = reversed ? stripMaterial(visual) : undefined;
    for (const pad of meta.jumpPlatforms) {
      const target = new THREE.Vector3(...pad.landing!);
      const y = roadY(target, 16);
      if (y === undefined) continue;
      pad.landing![1] = y;
      pad.flightArc = pad.isCannon ? 26 : 15;
      if (art && !pad.isCannon && pad.forward) {
        const start = new THREE.Vector3(...pad.pos);
        const height = roadY(start, 5);
        if (height === undefined) continue;
        start.y = height;
        pad.pos = start.toArray();
        pad.footprint = { width: 16, length: 6 };
        paintTakeoffStrip(visual, roadY, start, new THREE.Vector3(...pad.forward), 15, 5.2, art);
      }
    }
  }
}

export function restoreCourseCannons(meta: TrackMeta, collision: THREE.Group, cannons: TrackTriggerBox[]): void {
  const roadY = trackRoadSampler(collision);
  for (const cannon of cannons) {
    if (!cannon.landing) continue;
    const landing = new THREE.Vector3(...cannon.landing);
    // A placed ramp can mark the cannon crossing with a custom landing. Keep
    // its deck, while giving the crossing a single trigger with the cannon's muzzle and launch zone.
    const ramp = meta.jumpPlatforms.find(pad => pad.placementId && pad.landing &&
      new THREE.Vector3(...pad.pos).distanceToSquared(new THREE.Vector3(...cannon.pos)) < 12 ** 2 &&
      new THREE.Vector3(...pad.landing).distanceToSquared(landing) < 10 ** 2);
    if (ramp) {
      landing.fromArray(ramp.landing!);
      meta.jumpPlatforms.splice(meta.jumpPlatforms.indexOf(ramp), 1);
    }
    landing.y = roadY(landing, 16) ?? landing.y;
    cannon.landing = landing.toArray();
    cannon.flightArc = Math.max(26, ramp?.flightArc ?? 0);
    meta.jumpPlatforms.unshift(cannon);
  }
}

export function guidePirateDeckBoost(
  meta: TrackMeta, collision: THREE.Group, courseJumps: TrackTriggerBox[], layout: TrackPlacementLayout,
): void {
  const roadY = trackRoadSampler(collision);
  for (const jump of courseJumps) {
    if (jump.isCannon || !jump.landing || !jump.forward) continue;
    const [x, y, z] = jump.pos;
    const part = layout.parts.find(part => part.kind === 'boost' && part.boostJump !== undefined &&
      Math.hypot(part.anchor[0] - x, part.anchor[2] - z) < 8 && Math.abs(part.anchor[1] - y) < 3);
    if (!part) continue;
    const boost = collision.children.find(child => child.userData.placementId === part.id);
    if (!boost) continue;
    const landing = new THREE.Vector3(...jump.landing);
    const height = roadY(landing, 16);
    if (height === undefined) continue;
    landing.y = height;
    // Keep the laid-out boost's acceleration. The fixed gap crossing handles
    // takeoff so the boost can't lift the kart too early and send it below the next deck.
    delete boost.userData.placedBoost.lift;
    meta.jumpPlatforms.push({ ...jump, landing: landing.toArray(), flightArc: 15, fixedLaunchSpeed: true });
  }
}

export function fitSkyBalloonDome(
  mesh: THREE.Mesh,
): { ctr: THREE.Vector3; radius: number; topY: number; minY: number } | null {
  const posAttr = mesh.geometry?.getAttribute('position');
  if (!posAttr || posAttr.count < 8) return null;
  mesh.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  const worldVerts: THREE.Vector3[] = new Array(posAttr.count);
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
    worldVerts[i] = v.clone();
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.z > maxZ) maxZ = v.z;
  }
  if (maxX - minX < 12 || maxZ - minZ < 12) return null;

  const domeCut = minY + (maxY - minY) * 0.45;
  let sumX = 0, sumZ = 0, domeCount = 0;
  for (const pt of worldVerts) {
    if (pt.y >= domeCut) {
      sumX += pt.x;
      sumZ += pt.z;
      domeCount++;
    }
  }
  if (domeCount < 6) return null;
  const cx = sumX / domeCount;
  const cz = sumZ / domeCount;
  let r = Math.max(maxX - minX, maxZ - minZ) * 0.44;
  for (let iter = 0; iter < 3; iter++) {
    const cy = maxY - r;
    let rSum = 0;
    for (const pt of worldVerts) {
      if (pt.y >= domeCut) {
        rSum += Math.hypot(pt.x - cx, pt.y - cy, pt.z - cz);
      }
    }
    r = THREE.MathUtils.clamp(rSum / domeCount, 13.5, 16.5);
  }
  return { ctr: new THREE.Vector3(cx, maxY - r, cz), radius: r, topY: maxY, minY };
}

/**
 * Configure solid spherical bounce triggers on Sky's two giant orange smiley balls
 * plus the approach deck pad so forward and reverse routes bounce cleanly across the chasm.
 */
export function configureSkySmileyBalls(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  reversed: boolean,
  addApproach: boolean,
): void {
  const mirrorX = visual.scale.x < 0 ? -1 : 1;
  const roadY = trackRoadSampler(collision);
  const balls: NonNullable<ReturnType<typeof fitSkyBalloonDome>>[] = [];
  visual.updateMatrixWorld(true);
  visual.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const isBallMat = mats.some((m) => (m?.name || '').toLowerCase().includes('cloud_mov'));
    if (!isBallMat && !/^sphere02$/i.test(mesh.name)) return;
    const fitted = fitSkyBalloonDome(mesh);
    if (!fitted) return;
    if (balls.some((b) => Math.hypot(b.ctr.x - fitted.ctr.x, b.ctr.z - fitted.ctr.z) < 4)) return;
    balls.push(fitted);
  });
  if (balls.length < 2) return;

  // Remove legacy oversized flat road__Sphere01 collision slabs now replaced by exact sphere + basket geometry
  const flatBallMeshes: THREE.Object3D[] = [];
  collision.traverse((obj) => {
    if (/^road__sphere01(?:_\d+)?$/i.test(obj.name)) flatBallMeshes.push(obj);
  });
  for (const obj of flatBallMeshes) obj.removeFromParent();

  // The climbable crown is available to the editor's road sampler and guided landings.
  // The physics trigger below still handles the full side and basket pushout.
  const worldToCollision = collision.matrixWorld.clone().invert();
  const capMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  for (const [index, ball] of balls.entries()) {
    const cap = new THREE.SphereGeometry(ball.radius, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.31);
    cap.translate(ball.ctr.x, ball.ctr.y, ball.ctr.z).applyMatrix4(worldToCollision);
    const surface = new THREE.Mesh(cap, capMaterial);
    surface.name = `road__sky_balloon_cap_${index}`;
    surface.visible = false;
    collision.add(surface);
  }
  collision.updateMatrixWorld(true);

  // Sort balls from southern entrance (higher z) to northern cliff exit (lower z)
  balls.sort((a, b) => b.ctr.z - a.ctr.z);
  const southBall = balls[0];
  const northBall = balls[1];

  // Preserve unrelated bouncePads (left-side/chasm pads away from the smiley ball corridor)
  meta.bouncePads = meta.bouncePads.filter((bp) => {
    const bx = bp.pos[0] * mirrorX;
    return bx < 95 || bp.pos[2] > -50 || bp.pos[2] < -190;
  });

  const southProbe = new THREE.Vector3(124.5 * mirrorX, 137.0, -64.0);
  const northProbe = new THREE.Vector3(131.0 * mirrorX, 158.5, -180.0);
  const southDeckY = roadY(southProbe, 12) ?? 136.5;
  const northDeckY = roadY(northProbe, 12) ?? 158.4;

  const southLanding: Point = [southBall.ctr.x, southBall.topY + 0.45, southBall.ctr.z];
  const northLanding: Point = [northBall.ctr.x, northBall.topY + 0.45, northBall.ctr.z];
  const northDeck: Point = [131.0 * mirrorX, northDeckY + 1.8, -181.5];
  const southDeck: Point = [124.5 * mirrorX, southDeckY + 1.2, -59.0];

  const makeBallTrigger = (b: { ctr: THREE.Vector3; radius: number }, landing: Point, hSpeed: number): TrackTriggerBox => {
    const dia = b.radius * 2.04;
    const f = new THREE.Vector3(landing[0] - b.ctr.x, 0, landing[2] - b.ctr.z).normalize();
    return {
      pos: [b.ctr.x, b.ctr.y, b.ctr.z],
      size: [dia, dia, dia],
      sphereRadius: b.radius,
      forward: [f.x, 0, f.z],
      hSpeed,
      vSpeed: 28,
      landing,
    };
  };

  if (!addApproach) {
    // Drafts own their takeoff ramps. The balloons remain part of the track itself.
    meta.bouncePads.push(
      makeBallTrigger(southBall, reversed ? southDeck : northLanding, reversed ? 44 : 42),
      makeBallTrigger(northBall, reversed ? southLanding : northDeck, 42),
    );
  } else if (!reversed) {
    // South cliff edge -> South Smiley crown -> North Smiley crown -> North Upper Cliff
    const takeoffPos = new THREE.Vector3(124.5 * mirrorX, southDeckY, -69.5);
    takeoffPos.y = roadY(takeoffPos, 8) ?? southDeckY;
    const f0 = new THREE.Vector3(southLanding[0] - takeoffPos.x, 0, southLanding[2] - takeoffPos.z).normalize();
    meta.bouncePads.push(
      {
        pos: [takeoffPos.x, takeoffPos.y + 0.8, takeoffPos.z],
        size: [26, 5.5, 7.5],
        forward: [f0.x, 0, f0.z],
        hSpeed: 40,
        vSpeed: 26,
        landing: southLanding,
      },
      makeBallTrigger(southBall, northLanding, 42),
      makeBallTrigger(northBall, northDeck, 42),
    );
  } else {
    // Reverse route: North Upper Cliff edge -> North Smiley crown -> South Smiley crown -> South Deck
    const takeoffPos = new THREE.Vector3(131.0 * mirrorX, northDeckY, -173.8);
    takeoffPos.y = roadY(takeoffPos, 8) ?? northDeckY;
    const f0 = new THREE.Vector3(northLanding[0] - takeoffPos.x, 0, northLanding[2] - takeoffPos.z).normalize();
    meta.bouncePads.push(
      {
        pos: [takeoffPos.x, takeoffPos.y + 0.8, takeoffPos.z],
        size: [26, 5.5, 7.5],
        forward: [f0.x, 0, f0.z],
        hSpeed: 38,
        vSpeed: 22,
        landing: northLanding,
      },
      makeBallTrigger(northBall, southLanding, 42),
      makeBallTrigger(southBall, southDeck, 44),
    );
  }
}

export function placeSkyReverseLaunches(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const graph = new RaceGraph(meta), roadY = trackRoadSampler(collision);
  const drawnRoadY = surfaceSampler(visual, mesh => (mesh.userData.name || mesh.name) === 'Object01');
  const source = meta.speedUps.slice();
  const art = stripMaterial(visual, true);
  const launches: TrackTriggerBox[] = [];
  for (const pad of source) {
    const [x, y, z] = pad.pos;
    const anchor = graph.projectPosition(x, z).s;
    const point = (s: number) => graph.getMainLoopPointAtS(s).pos.setY(y);
    let crossedGap = false;
    for (let offset = 0; offset < 56; offset += 0.5) {
      const probe = point(anchor - offset);
      if (roadY(probe) === undefined) {
        crossedGap = true;
        continue;
      }
      if (!crossedGap) continue;
      const start = point(anchor - offset - 3.3);
      const landing = point(anchor + 6.5);
      start.y = roadY(start) ?? y;
      landing.y = roadY(landing) ?? y;
      const launch = launchTrigger(start, landing, 15, 44);
      launch.flightArc = THREE.MathUtils.clamp(start.distanceTo(landing) * 0.25, 6, 14);
      launches.push(launch);
      paintTakeoffStrip(visual, drawnRoadY, start, new THREE.Vector3(...launch.forward!), 14, 2.8, art);
      break;
    }
  }
  if (launches.length) {
    meta.jumpPlatforms = launches;
    meta.bouncePads = [];
    meta.speedUps = [];
  }
}

export function placeMushroomReverseLaunches(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const graph = new RaceGraph(meta), roadY = trackRoadSampler(collision);
  const mirrored = visual.scale.x < 0 ? -1 : 1;
  // These are the four main-route entries onto the existing cap sequences.
  const entries = [[270, 16, 6.8], [426, 9, 2.3], [843, 5, 1.0], [1153, 11, -2.8]];
  const art = new THREE.MeshBasicMaterial({ color: 0xffe094, side: THREE.DoubleSide });
  for (const [s, id, height] of entries) {
    const bp = meta.bouncePads[id];
    if (!bp) continue;
    const start = graph.getMainLoopPointAtS(s).pos.setY(height);
    const raw = bp.pos;
    const landing = new THREE.Vector3(...raw).add(new THREE.Vector3(0, 3.8, 0));
    start.y = roadY(start) ?? height;
    landing.y = roadY(landing, 5) ?? landing.y;
    const launch = launchTrigger(start, landing, 17, 40);
    meta.jumpPlatforms.push(launch);
    paintTakeoffStrip(visual, roadY, start, new THREE.Vector3(...launch.forward!), 15, 1.3, art);
  }
  const capLinks = [[16, 14], [14, 13], [9, 7], [7, 6], [5, 4], [4, 2]];
  for (const [from, to] of capLinks) {
    const fromPad = meta.bouncePads[from];
    const toPad = meta.bouncePads[to];
    if (!fromPad || !toPad) continue;
    const landing = new THREE.Vector3(...toPad.pos);
    landing.y += 3.8;
    landing.y = roadY(landing, 5) ?? landing.y;
    fromPad.landing = landing.toArray();
  }
  const returns: Array<[number, Point]> = [[13, [-56, 2.8, 110]], [6, [-168, -5, 2]],
    [2, [26, 1.75, -237]], [11, [136, -1.5, -120]]];
  for (const [from, raw] of returns) {
    const fromPad = meta.bouncePads[from];
    if (!fromPad) continue;
    const landing = new THREE.Vector3(raw[0] * mirrored, raw[1], raw[2]);
    landing.y = roadY(landing, 4) ?? landing.y;
    fromPad.landing = landing.toArray();
  }
}

export function paintVolcanoStrips(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group, reversed: boolean): void {
  const graph = new RaceGraph(meta), roadY = trackRoadSampler(collision);
  const drawnRoadY = surfaceSampler(visual, mesh => /^volcano_sta2[12]$/.test(mesh.userData.name || mesh.name));
  const art = stripMaterial(visual, true);
  for (const pad of meta.speedUps) {
    const center = new THREE.Vector3(...pad.pos);
    center.y = roadY(center) ?? center.y;
    // The decks have an east-west lip even where the racing line bends between them.
    const dir = new THREE.Vector3(0, 0, Math.sign(graph.projectPosition(center.x, center.z, center.y).tangentZ) || 1);
    const originalCenter = center.clone();
    const length = reversed ? 2.55 : 2.3;
    const probe = new THREE.Vector3();
    const onDeck = (x: number, z: number) => {
      probe.set(x, center.y, z);
      return roadY(probe, 0.24) !== undefined && drawnRoadY(probe, 0.24) !== undefined;
    };
    const rows = [-length / 2, 0, length / 2];
    for (let back = 0; back < 3 && !rows.every(z => onDeck(center.x, center.z + z * dir.z)); back += 0.25) {
      center.addScaledVector(dir, -0.25);
    }
    const limit = (side: number) => {
      let x = center.x;
      while (Math.abs(x - center.x) < 20 && rows.every(z => onDeck(x + side * 0.2, center.z + dir.z * z))) {
        x += side * 0.2;
      }
      return x - side * 0.18;
    };
    const left = limit(-1), right = limit(1);
    const width = right - left;
    if (width < 4) continue;
    center.x = (left + right) / 2;
    paintTakeoffStrip(visual, drawnRoadY, center, dir, width, length, art);
    if (!reversed) continue;
    const bounce = meta.bouncePads.find(candidate =>
      originalCenter.distanceToSquared(new THREE.Vector3(...candidate.pos)) < 25);
    pad.pos = center.toArray();
    pad.size = [width, 1.2, length];
    if (bounce) {
      bounce.pos = pad.pos.slice() as Point;
      bounce.size = pad.size.slice() as Point;
    }
  }
}

export function ensureReverseTrackPassable(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
): void {
  if (meta.id === 'abyss' || meta.id === 'cavern' || meta.id === 'pirate_ship') return;
  const graph = new RaceGraph(meta);
  if (graph.lapLength <= 10) return;

  const drivableY = surfaceSampler(
    collision,
    mesh => mesh.name.startsWith('road__') || mesh.name.startsWith('offroad__'),
  );
  const existingLaunchNear = (x: number, z: number): boolean => {
    for (const entry of [...meta.jumpPlatforms, ...meta.bouncePads]) {
      const dx = entry.pos[0] - x;
      const dz = entry.pos[2] - z;
      if (dx * dx + dz * dz < 16 * 16) return true;
    }
    return false;
  };

  let art: THREE.Material | null = null;
  const stepDist = 1.5;
  const totalSamples = Math.floor(graph.lapLength / stepDist);
  const samples: Array<{ s: number; pos: THREE.Vector3; tangent: THREE.Vector3; y: number | undefined }> = [];

  for (let i = 0; i < totalSamples; i++) {
    const s = i * stepDist;
    const pt = graph.getMainLoopPointAtS(s);
    const probe = pt.pos.clone();
    const side = new THREE.Vector3(pt.tangentZ, 0, -pt.tangentX);
    const floors = [0, -2.4, 2.4].map(lane => drivableY(probe.clone().addScaledVector(side, lane), 24));
    const y = floors[0] ?? floors.find(height => height !== undefined);
    samples.push({
      s,
      pos: new THREE.Vector3(pt.pos.x, y ?? pt.pos.y, pt.pos.z),
      tangent: new THREE.Vector3(pt.tangentX, 0, pt.tangentZ).normalize(),
      y,
    });
  }

  let i = 0;
  while (i < samples.length - 2) {
    const cur = samples[i];
    if (cur.y === undefined) {
      i++;
      continue;
    }

    // 1. Detect missing road gap along reverse path
    if (samples[i + 1].y === undefined) {
      let gapEnd = i + 1;
      while (gapEnd < samples.length && samples[gapEnd].y === undefined && gapEnd - i < 95) {
        gapEnd++;
      }
      const gapWidth = (gapEnd - i - 1) * stepDist;
      if (gapEnd + 2 < samples.length && gapWidth >= 3 && gapWidth < 105 &&
          samples[gapEnd + 1].y !== undefined && samples[gapEnd + 2].y !== undefined) {
        const takeoffIdx = Math.max(0, i - 1);
        const landIdx = Math.min(samples.length - 1, gapEnd + 1);
        const start = samples[takeoffIdx].pos.clone();
        const landing = samples[landIdx].pos.clone();
        if (drivableY(start, 0.75) !== undefined && drivableY(landing, 0.75) !== undefined &&
            !existingLaunchNear(start.x, start.z)) {
          const dist = Math.hypot(landing.x - start.x, landing.z - start.z);
          const speed = THREE.MathUtils.clamp(34 + dist * 0.32, 38, 68);
          const launch = launchTrigger(start, landing, 16, speed);
          launch.flightArc = THREE.MathUtils.clamp(dist * 0.24, 5, 14);
          meta.jumpPlatforms.push(launch);
          art ??= stripMaterial(visual);
          paintTakeoffStrip(visual, drivableY, start, new THREE.Vector3(...launch.forward!), 14, 2.8, art);
        }
        i = gapEnd + 1;
        continue;
      }
    }

    // 2. Detect steep impassable upward cliff (> 3.2m rise over <= 9m run)
    const lookIdx = Math.min(samples.length - 1, i + 5);
    const ahead = samples[lookIdx];
    const nextY = samples[i + 1].y;
    if (ahead.y !== undefined && nextY !== undefined && nextY - cur.y > 2.15 &&
        ahead.y - cur.y > 3.2 && !existingLaunchNear(cur.pos.x, cur.pos.z)) {
      const climbIdx = Math.min(samples.length - 1, i + 9);
      const landing = samples[climbIdx].y !== undefined ? samples[climbIdx].pos.clone() : ahead.pos.clone();
      const start = samples[Math.max(0, i - 1)].pos.clone();
      if (drivableY(start, 0.75) === undefined || drivableY(landing, 0.75) === undefined) {
        i++;
        continue;
      }
      const dist = Math.hypot(landing.x - start.x, landing.z - start.z);
      const speed = THREE.MathUtils.clamp(38 + (landing.y - start.y) * 0.45 + dist * 0.2, 42, 66);
      const launch = launchTrigger(start, landing, 16, speed);
      launch.flightArc = THREE.MathUtils.clamp(dist * 0.23, 5, 12);
      meta.jumpPlatforms.push(launch);
      art ??= stripMaterial(visual);
      paintTakeoffStrip(visual, drivableY, start, new THREE.Vector3(...launch.forward!), 14, 2.8, art);
      i = climbIdx + 1;
      continue;
    }

    i++;
  }
}

export function settleReversePads(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  const graph = new RaceGraph(meta);
  const sample = trackRoadSampler(collision);
  let material: THREE.Material | undefined;
  const painted: THREE.Vector3[] = [];
  const near = (a: Point, b: Point, radius: number) =>
    Math.abs(a[1] - b[1]) < 3 && Math.hypot(a[0] - b[0], a[2] - b[2]) < radius;

  const seat = (pad: TrackTriggerBox, range: number, allowCourseCenter = false): THREE.Vector3 | undefined => {
    const original = new THREE.Vector3(...pad.pos);
    const { s, tangentX, tangentZ } = graph.projectPosition(original.x, original.z, original.y);
    const forward = new THREE.Vector3(tangentX, 0, tangentZ);
    const side = new THREE.Vector3(tangentZ, 0, -tangentX);
    for (const distance of [0, -1.5, 1.5, -3.0, 3.0, -5, 5, -8, 8, -12]) {
      if (Math.abs(distance) > range) continue;
      for (const lane of [0, -1.6, 1.6, -3.2, 3.2]) {
        const p = original.clone().addScaledVector(forward, distance).addScaledVector(side, lane);
        const y = sample(p, 3);
        if (y === undefined) continue;
        p.y = y;
        return p;
      }
    }
    if (allowCourseCenter) {
      for (const distance of [0, -6, 6, -12, 12]) {
        const point = graph.getMainLoopPointAtS(s + distance).pos;
        if (Math.hypot(point.x - original.x, point.z - original.z) > 30) continue;
        if (!graph.hasElevation) point.y = original.y;
        const y = sample(point, 11);
        if (y === undefined) continue;
        return point.setY(y);
      }
    }
    return undefined;
  };
  const paint = (pad: TrackTriggerBox, p: THREE.Vector3) => {
    if (!pad.forward || !pad.footprint || painted.some(existing => existing.distanceToSquared(p) < 4)) return;
    material ??= stripMaterial(visual);
    paintTakeoffStrip(visual, sample, p, new THREE.Vector3(...pad.forward), pad.footprint.width, pad.footprint.length, material);
    painted.push(p);
  };
  const orient = (pad: TrackTriggerBox, p: THREE.Vector3) => {
    const { tangentX, tangentZ } = graph.projectPosition(p.x, p.z, p.y);
    pad.forward ??= [tangentX, 0, tangentZ];
    if (!pad.landing) pad.forward = [tangentX, 0, tangentZ];
    if (!pad.footprint) {
      const across = Math.abs(tangentZ) >= Math.abs(tangentX) ? pad.size[0] : pad.size[2];
      const along = Math.abs(tangentZ) >= Math.abs(tangentX) ? pad.size[2] : pad.size[0];
      pad.footprint = { width: Math.max(2.4, across), length: Math.max(1.25, Math.min(7, along)) };
    }
  };

  meta.speedUps = meta.speedUps.filter((pad, index, list) => {
    if (list.slice(0, index).some(other => near(other.pos, pad.pos, 0.6))) return false;
    const p = seat(pad, 12, true);
    if (!p) return false;
    const moved = new THREE.Vector3(...pad.pos).distanceToSquared(p) > 1.2;
    pad.pos = p.toArray();
    orient(pad, p);
    if (moved) paint(pad, p);
    return true;
  });
  meta.jumpPlatforms = meta.jumpPlatforms.filter(pad => {
    if (pad.flightArc !== undefined || pad.direction || pad.approachOnly) return true;
    const p = seat(pad, 6);
    if (!p) return false;
    const moved = new THREE.Vector3(...pad.pos).distanceToSquared(p) > 1.2;
    pad.pos = p.toArray();
    orient(pad, p);
    if (moved) paint(pad, p);
    return true;
  });
  // Mushroom indices are shared with their collision caps.
  if (baseTrackKey(meta.id) === 'mogu') return;
  meta.bouncePads = meta.bouncePads.filter((pad, index, list) => {
    if (pad.sphereRadius) return true;
    const duplicates = list.filter(other => other !== pad && near(other.pos, pad.pos, 0.7));
    if (duplicates.some(other => other.landing && !pad.landing)) return false;
    if (duplicates.some(other => (other.vSpeed ?? 0) > (pad.vSpeed ?? 0) && !pad.landing)) return false;
    if (list.slice(0, index).some(other => near(other.pos, pad.pos, 0.7) &&
      other.vSpeed === pad.vSpeed && Boolean(other.landing) === Boolean(pad.landing))) return false;
    const p = seat(pad, 4);
    if (!p) return false;
    pad.pos = p.toArray();
    orient(pad, p);
    // Low-lift marker strips on continuous road supply speed without a vertical kick.
    if ((pad.vSpeed ?? 0) <= 1 && !pad.landing) {
      if (!meta.speedUps.some(boost => near(boost.pos, pad.pos, 2))) meta.speedUps.push(pad);
      paint(pad, p);
      return false;
    }
    paint(pad, p);
    return true;
  });
}
/*! @preserve provenance:NyxKy */
