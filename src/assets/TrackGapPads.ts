import * as THREE from 'three';
import { RaceGraph } from '../game/RaceGraph';
import type { TrackMeta, TrackTriggerBox } from '../types';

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
      // Skip broad eastern flat meadow where hollow logs / elevated bridges cannot exist
      if (pt.pos.x > -115 && pt.pos.y < 1.1) {
        prevPt = null;
        continue;
      }
      const cy = sampleDrivable(pt.pos.x, pt.pos.y, pt.pos.z, 12, 16);
      if (cy === undefined || (pt.pos.x > -120 && cy < 1.15)) {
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
      const isHollowLogZone = ex < -130 || edgeY > 1.25;

      if (!isDropOff || !isHollowLogZone) {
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
    geom.computeVertexNormals();
    const wallMesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    wallMesh.name = 'wall__farm_log_guard';
    wallMesh.visible = false;
    collision.add(wallMesh);
    collision.updateMatrixWorld(true);
  }
}

/**
 * Seal container roof seams and front approach gaps on Factory & MK1 Factory
 * so karts driving onto or bouncing across the orange/blue shipping containers never clip through.
 */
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
  const toRemove: THREE.Mesh[] = [];
  collision.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name.toLowerCase() === 'death__die') {
      const box = new THREE.Box3().setFromObject(obj);
      if (!box.isEmpty() && box.max.x > 210 && box.min.z < -200 && box.max.z > -226) {
        toRemove.push(obj);
      }
    }
  });
  for (const m of toRemove) m.parent?.remove(m);
  collision.updateMatrixWorld(true);
}

function stripMaterial(visual: THREE.Group): THREE.Material {
  let original: THREE.Material | undefined;
  visual.traverse(obj => {
    if (!(obj instanceof THREE.Mesh) || !/^speed(?:_world)?(?:_+\d+)*$/i.test(obj.name)) return;
    original ??= Array.isArray(obj.material) ? obj.material[0] : obj.material;
    obj.visible = false;
  });
  const material = original?.clone() ?? new THREE.MeshBasicMaterial({ color: 0xffdc67 });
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
        const height = roadY(point, 0.75);
        if (height === undefined) return null;
        heights.push(height);
        point.y = height + 0.008;
        return visual.worldToLocal(point);
      });
      if (world.some(p => p === null) || Math.max(...heights) - Math.min(...heights) > 0.45) continue;
      for (const i of [0, 2, 1, 1, 2, 3]) {
        positions.push(...world[i]!.toArray());
        uvs.push(points[i][0] / lanes, points[i][1] / 3);
      }
    }
  }
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const strip = new THREE.Mesh(geometry, material);
  strip.name = 'takeoff-strip';
  visual.add(strip);
}

function launchTrigger(start: THREE.Vector3, landing: THREE.Vector3, width: number, speed: number): TrackTriggerBox {
  const f = landing.clone().sub(start).setY(0).normalize();
  return {
    pos: start.toArray(), landing: landing.toArray(), forward: f.toArray(), approachOnly: true,
    hSpeed: speed, size: [width, 1.15, 2.8], footprint: { width, length: 2.8 },
  };
}

export function configureCourseJumps(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  reversed: boolean,
): void {
  if (meta.id !== 'pirate_ship' && (meta.id !== 'novice' || !reversed)) return;
  const roadY = trackRoadSampler(collision);
  if (meta.id === 'novice') {
    const graph = new RaceGraph(meta);
    // The existing ramp is on the upper deck. Start on the lower road before the retaining wall.
    const start = graph.getMainLoopPointAtS(424).pos;
    const landing = graph.getMainLoopPointAtS(461).pos;
    const startY = roadY(start, 6);
    const landingY = roadY(landing, 14);
    if (startY === undefined || landingY === undefined) return;
    start.y = startY;
    landing.y = landingY;
    const pad = launchTrigger(start, landing, 19, 40);
    pad.direction = 'reverse';
    pad.flightArc = 9;
    pad.footprint!.length = 4;
    meta.jumpPlatforms = meta.jumpPlatforms.filter(({ pos: [x, y, z] }) =>
      Math.abs(graph.projectPosition(x, z, y).s - 453) > 10);
    meta.jumpPlatforms.push(pad);
    paintTakeoffStrip(visual, roadY, start, new THREE.Vector3(...pad.forward!), 17, 3.6, stripMaterial(visual));
  } else if (meta.id === 'pirate_ship') {
    // Keep the deck and its collision. Only the authored directional launches cross gaps.
    meta.jumpPlatforms = meta.jumpPlatforms.filter(pad => pad.direction && pad.landing);
    for (const pad of meta.jumpPlatforms) {
      const target = new THREE.Vector3(...pad.landing!);
      const y = roadY(target, 16);
      if (y === undefined) continue;
      pad.landing![1] = y;
      pad.flightArc = pad.isCannon ? 26 : 15;
    }
  }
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
): void {
  const mirrorX = visual.scale.x < 0 ? -1 : 1;
  const roadY = trackRoadSampler(collision);
  const balls: Array<{ ctr: THREE.Vector3; radius: number }> = [];
  const box = new THREE.Box3();
  const ctr = new THREE.Vector3();
  visual.updateMatrixWorld(true);
  visual.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const isBallMat = mats.some((m) => (m?.name || '').toLowerCase().includes('cloud_mov'));
    if (!isBallMat && !/^sphere02$/i.test(mesh.name)) return;
    box.setFromObject(mesh, true);
    if (box.isEmpty()) return;
    const sz = box.getSize(new THREE.Vector3());
    if (sz.x < 12 || sz.z < 12) return;
    box.getCenter(ctr);
    balls.push({ ctr: ctr.clone(), radius: Math.max(sz.x, sz.y, sz.z) * 0.5 });
  });
  if (balls.length < 2) return;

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

  const southLanding: Point = [southBall.ctr.x, southBall.ctr.y + southBall.radius + 0.4, southBall.ctr.z];
  const northLanding: Point = [northBall.ctr.x, northBall.ctr.y + northBall.radius + 0.4, northBall.ctr.z];
  const northDeck: Point = [131.0 * mirrorX, northDeckY + 1.8, -181.5];
  const southDeck: Point = [124.5 * mirrorX, southDeckY + 1.2, -59.0];

  const makeBallTrigger = (b: { ctr: THREE.Vector3; radius: number }, landing: Point, hSpeed: number): TrackTriggerBox => {
    const dia = b.radius * 2.04;
    const f = new THREE.Vector3(landing[0] - b.ctr.x, 0, landing[2] - b.ctr.z).normalize();
    return {
      pos: [b.ctr.x, b.ctr.y, b.ctr.z],
      size: [dia, dia, dia],
      forward: [f.x, 0, f.z],
      hSpeed,
      vSpeed: 28,
      landing,
    };
  };

  if (!reversed) {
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
  const art = stripMaterial(visual);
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
    const start = graph.getMainLoopPointAtS(s).pos.setY(height);
    const raw = meta.bouncePads[id].pos;
    const landing = new THREE.Vector3(...raw).add(new THREE.Vector3(0, 3.8, 0));
    start.y = roadY(start) ?? height;
    landing.y = roadY(landing, 5) ?? landing.y;
    const launch = launchTrigger(start, landing, 17, 40);
    meta.jumpPlatforms.push(launch);
    paintTakeoffStrip(visual, roadY, start, new THREE.Vector3(...launch.forward!), 15, 1.3, art);
  }
  const capLinks = [[16, 14], [14, 13], [9, 7], [7, 6], [5, 4], [4, 2]];
  for (const [from, to] of capLinks) {
    const landing = new THREE.Vector3(...meta.bouncePads[to].pos);
    landing.y += 3.8;
    landing.y = roadY(landing, 5) ?? landing.y;
    meta.bouncePads[from].landing = landing.toArray();
  }
  const returns: Array<[number, Point]> = [[13, [-56, 2.8, 110]], [6, [-168, -5, 2]],
    [2, [26, 1.75, -237]], [11, [136, -1.5, -120]]];
  for (const [from, raw] of returns) {
    const landing = new THREE.Vector3(raw[0] * mirrored, raw[1], raw[2]);
    landing.y = roadY(landing, 4) ?? landing.y;
    meta.bouncePads[from].landing = landing.toArray();
  }
}

export function paintVolcanoStrips(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group, reversed: boolean): void {
  const graph = new RaceGraph(meta), roadY = trackRoadSampler(collision);
  const drawnRoadY = surfaceSampler(visual, mesh => /^volcano_sta2[12]$/.test(mesh.userData.name || mesh.name));
  const art = stripMaterial(visual);
  for (const pad of meta.speedUps) {
    const center = new THREE.Vector3(...pad.pos);
    center.y = roadY(center) ?? center.y;
    // The decks have an east-west lip even where the racing line bends between them.
    const dir = new THREE.Vector3(0, 0, Math.sign(graph.projectPosition(center.x, center.z).tangentZ));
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
    const y = drivableY(probe, 24);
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
      if (gapEnd < samples.length && gapWidth >= 2.8) {
        const takeoffIdx = Math.max(0, i - 1);
        const landIdx = Math.min(samples.length - 1, gapEnd + 1);
        const start = samples[takeoffIdx].pos.clone();
        const landing = samples[landIdx].pos.clone();
        if (!existingLaunchNear(start.x, start.z)) {
          const dist = Math.hypot(landing.x - start.x, landing.z - start.z);
          const speed = THREE.MathUtils.clamp(34 + dist * 0.32, 38, 68);
          const launch = launchTrigger(start, landing, 16, speed);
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
    if (ahead.y !== undefined && ahead.y - cur.y > 3.2 && !existingLaunchNear(cur.pos.x, cur.pos.z)) {
      const climbIdx = Math.min(samples.length - 1, i + 9);
      const landing = samples[climbIdx].y !== undefined ? samples[climbIdx].pos.clone() : ahead.pos.clone();
      const start = samples[Math.max(0, i - 1)].pos.clone();
      const dist = Math.hypot(landing.x - start.x, landing.z - start.z);
      const speed = THREE.MathUtils.clamp(38 + (landing.y - start.y) * 0.45 + dist * 0.2, 42, 66);
      const launch = launchTrigger(start, landing, 16, speed);
      meta.jumpPlatforms.push(launch);
      art ??= stripMaterial(visual);
      paintTakeoffStrip(visual, drivableY, start, new THREE.Vector3(...launch.forward!), 14, 2.8, art);
      i = climbIdx + 1;
      continue;
    }

    i++;
  }
}
