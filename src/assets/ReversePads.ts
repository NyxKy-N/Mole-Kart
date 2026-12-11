import * as THREE from 'three';
import { baseTrackKey, type TrackMeta, type TrackTriggerBox } from '../types';
import { RaceGraph } from '../game/RaceGraph';

// Static-batched GLTF decals share position buffers. Only the indexed vertices
// belong to this particular pad.
function meshCenter(mesh: THREE.Mesh): THREE.Vector3 {
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position');
  const indices = geometry.index;
  for (let i = 0; i < (indices?.count ?? positions.count); i++) {
    point.fromBufferAttribute(positions, indices ? indices.getX(i) : i);
    box.expandByPoint(point.applyMatrix4(mesh.matrixWorld));
  }
  return box.getCenter(point);
}

// Keep flat strips on the visible surface. Ramps and bounce pads retain
// their authored trigger footprints because they can span multiple meshes.
export function alignFlatBoostPads(meta: TrackMeta, visual: THREE.Group): void {
  const claimed = new Set<TrackTriggerBox>();
  const paired = [...meta.jumpPlatforms, ...meta.bouncePads];
  const flat = meta.speedUps.filter(pad => !paired.some(other =>
    new THREE.Vector3(...other.pos).distanceToSquared(new THREE.Vector3(...pad.pos)) < 16));
  visual.traverse(obj => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !/^(speed|accelerater\d*)(?:_world)?(?:_\d+)*$/i.test(mesh.userData.name || mesh.name)) return;
    const center = meshCenter(mesh);
    let best: TrackTriggerBox | undefined;
    let nearest = 16;
    for (const pad of flat) {
      if (claimed.has(pad)) continue;
      const distance = center.distanceToSquared(new THREE.Vector3(...pad.pos));
      if (distance < nearest) {
        nearest = distance;
        best = pad;
      }
    }
    if (best) {
      best.pos = [center.x, center.y, center.z];
      claimed.add(best);
    }
  });
}

// The forward factory route drops from the loading dock onto the container
// straight. The return route needs a continuous deck up the 30 m step.
function addFactoryAccessRamp(visual: THREE.Group, collision: THREE.Group): void {
  const vertices: number[] = [];
  const uvs: number[] = [];
  const geometry = new THREE.BufferGeometry();
  const materials: THREE.Material[] = [];
  // Reuse the factory's tiled loading-bay steel and riveted retaining walls.
  const surfaces = ['factory-Metalwall_08', 'factory-Metalwall_09'];
  visual.traverse(obj => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const index = surfaces.indexOf(mat.name);
      if (index >= 0 && !materials[index]) {
        materials[index] = mat.clone();
        materials[index].side = THREE.DoubleSide;
        materials[index].vertexColors = false;
      }
    }
  });
  for (let i = 0; i < surfaces.length; i++) {
    if (!materials[i]) {
      materials[i] = new THREE.MeshStandardMaterial({
        color: i === 0 ? 0x626b75 : 0x4b535c,
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
    }
  }
  const quad = (a: number[], b: number[], c: number[], d: number[], side: boolean) => {
    geometry.addGroup(vertices.length / 3, 6, side ? 1 : 0);
    for (const point of [a, b, d, b, c, d]) {
      vertices.push(...point);
      const [x, y, z] = point;
      uvs.push(side ? z / 5 : x / 5, side ? y / 5 : z / 5);
    }
  };
  const stations = [[17, 0.85], [23, 1.2], [82, 29.4], [89, 31.32], [106, 31.32]];
  const left = -125.7, right = -103.7;
  for (let i = 1; i < stations.length; i++) {
    const [z0, y0] = stations[i - 1], [z1, y1] = stations[i];
    quad([left,y0,z0], [left,y1,z1], [right,y1,z1], [right,y0,z0], false);
    for (const x of [left, right]) {
      quad([x,y0,z0], [x,0.5,z0], [x,0.5,z1], [x,y1,z1], true);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const deck = new THREE.Mesh(geometry, materials);
  deck.name = 'road__reverse_loading_ramp';
  visual.add(deck);
  collision.add(deck.clone());
  visual.updateMatrixWorld(true);
  collision.updateMatrixWorld(true);
}

// The five original Volcano strips sit immediately after each reverse gap.
// Move their art and both triggers together onto the departure decks.
/* @internal provenance:NyxKy */
function placeVolcanoReversePads(meta: TrackMeta, collision: THREE.Group): void {
  const graph = new RaceGraph(meta);
  const road: THREE.Object3D[] = [];
  collision.traverse(obj => {
    if ((obj as THREE.Mesh).isMesh && /^road__/i.test(obj.name)) road.push(obj);
  });
  const ray = new THREE.Raycaster();
  ray.far = 10;
  const down = new THREE.Vector3(0, -1, 0);
  const roadY = (x: number, y: number, z: number) => {
    ray.set(new THREE.Vector3(x, y + 4, z), down);
    return ray.intersectObjects(road, false)[0]?.point.y;
  };

  for (const pad of meta.speedUps) {
    const source = new THREE.Vector3(...pad.pos);
    const { tangentX, tangentZ } = graph.projectPosition(source.x, source.z, source.y);
    const forward = new THREE.Vector3(tangentX, 0, tangentZ);
    const across = new THREE.Vector3(tangentZ, 0, -tangentX);
    let sawGap = false;
    for (let step = 0; step < 27; step += 0.5) {
      const probe = source.clone().addScaledVector(forward, -step);
      const y = roadY(probe.x, probe.y, probe.z);
      if (y === undefined) {
        sawGap = true;
        continue;
      }
      if (!sawGap) continue;
      const center = probe.addScaledVector(forward, -1.7);
      center.y = roadY(center.x, y, center.z) ?? y;
      const takeoff = center.clone().addScaledVector(forward, 0.55);
      const launch = graph.getLookaheadTarget(graph.projectPosition(takeoff.x, takeoff.z, center.y).edgeIndex,
        takeoff.x, takeoff.z, 20, 0, false);
      const direction = new THREE.Vector3(launch.x - takeoff.x, 0, launch.z - takeoff.z).normalize();
      const bounds: [number, number, number] = [Math.abs(across.x) * 23 + Math.abs(forward.x) * 2.4, 1.2,
        Math.abs(across.z) * 23 + Math.abs(forward.z) * 2.4];
      pad.pos = [center.x, center.y, center.z];
      pad.size = bounds;
      const bounce = meta.bouncePads.find(candidate => source.distanceToSquared(new THREE.Vector3(...candidate.pos)) < 36);
      if (bounce) {
        bounce.pos = [takeoff.x, center.y, takeoff.z];
        bounce.size = bounds;
        bounce.forward = [direction.x, 0, direction.z];
        bounce.hSpeed = 46;
        bounce.vSpeed = 33;
      }
      break;
    }
  }
}

export function placeReversePads(meta: TrackMeta, visual: THREE.Group, collision: THREE.Group): void {
  if (meta.id === 'volcano') {
    placeVolcanoReversePads(meta, collision);
    return;
  }
  const graph = new RaceGraph(meta);
  const anchors: THREE.Vector3[] = [];
  const toAnchor = new Map<TrackTriggerBox, number>();
  for (const pad of [...meta.jumpPlatforms, ...meta.speedUps].filter(pad => !pad.approachOnly && !pad.direction)) {
    const pos = new THREE.Vector3(...pad.pos);
    let i = anchors.findIndex(anchor => pos.distanceToSquared(anchor) < 16);
    if (i < 0) i = anchors.push(pos) - 1;
    toAnchor.set(pad, i);
  }

  const road: THREE.Object3D[] = [];
  collision.traverse(obj => {
    if ((obj as THREE.Mesh).isMesh && /^road__/i.test(obj.name)) road.push(obj);
  });
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  function roadHeight(pos: THREE.Vector3): number | undefined {
    ray.set(pos.clone().addScaledVector(down, -5), down);
    ray.far = 10;
    const hits = ray.intersectObjects(road, false);
    return hits.reduce<number | undefined>((best, hit) =>
      best === undefined || Math.abs(hit.point.y - pos.y) < Math.abs(best - pos.y) ? hit.point.y : best, undefined);
  }

  const mirror = visual.scale.x < 0 ? -1 : 1;
  const course = baseTrackKey(meta.id);
  const dock = anchors.findIndex(p => course === 'factory' && Math.abs(mirror * p.x + 115) < 4 && Math.abs(p.z - 103) < 6);
  // These two container-top arrows were forward-only bounce pads. In reverse
  // use the same arrow artwork on the road, clear of the container walls.
  const relocated = new Map<number, { s: number; height: number }>();
  if (meta.id === 'factory') {
    for (const pad of meta.bouncePads) {
      const index = anchors.findIndex(anchor => anchor.distanceToSquared(new THREE.Vector3(...pad.pos)) < 1);
      if (index < 0 || Math.abs(mirror * pad.pos[0] - 235) > 3) continue;
      if (Math.abs(pad.pos[2] + 181) < 3) relocated.set(index, { s: 296, height: 1 });
      if (Math.abs(pad.pos[2] + 211) < 3) relocated.set(index, { s: 660, height: 36 });
    }
  }
  const moves = anchors.map(anchor => {
    const { tangentX, tangentZ } = graph.projectPosition(anchor.x, anchor.z, anchor.y);
    const tangent = new THREE.Vector3(tangentX, 0, tangentZ);
    // Keep mushroom pads on their fixed caps. Move other pads slightly toward
    // the incoming kart so the reversed ramp has a usable entry on the road.
    const fixedCap = meta.bouncePads.some(p => anchor.distanceToSquared(new THREE.Vector3(...p.pos)) < 16);
    const target = anchor.clone().addScaledVector(tangent, fixedCap ? 0 : -1.6);
    // A landing-side pad can sit over the lip of a gap in reverse. Pull it
    // onto the nearest approach at the same elevation, before the kart jumps.
    let lift = 0;
    if (roadHeight(target) === undefined) {
      for (const distance of [2, -2, 4, -4, 6, -6]) {
        const candidate = target.clone().addScaledVector(tangent, -distance);
        const y = roadHeight(candidate);
        if (y !== undefined && Math.abs(y - anchor.y) < 3) {
          target.copy(candidate);
          lift = y + 0.12 - anchor.y;
          break;
        }
      }
    }
    if (course === 'factory' && Math.abs(anchor.z - 202) < 4 && Math.abs(mirror * anchor.x + 8) < 3) {
      target.set(mirror * -54, anchor.y, 179);
      lift = -1.2;
    }
    const transform = new THREE.Matrix4().makeRotationY(Math.PI);
    transform.setPosition(target.x + anchor.x, lift, target.z + anchor.z);
    return { transform, tangent };
  });

  for (const scene of [visual, collision]) {
    const replaced: THREE.Mesh[] = [];
    scene.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (scene === visual && mesh.userData.solidRampFrame) return;
      const name = mesh.userData.name || mesh.name;
      // 'col' is the small ramp deck collider. Match it by proximity as well.
      const match = scene === collision
        ? /^(boost__speed|road__col|road__ice17_col)(?:_\d+)?$/i
        : /^(slop_sta\d+|speed|accelerater\d*|ice06)(?:_world)?(?:_\d+)*$/i;
      if (!match.test(name) && !match.test(mesh.parent?.name ?? '')) return;
      const center = meshCenter(mesh);
      const index = anchors.findIndex(anchor => center.distanceToSquared(anchor) < 36);
      if (index < 0) return;
      const straight = relocated.get(index);
      if (straight && scene === visual) {
        const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(straight.s);
        const vertices: number[] = [];
        for (const [across, ahead] of [[-5,-2], [-5,2], [5,-2], [-5,2], [5,2], [5,-2]]) {
          const point = new THREE.Vector3(pos.x + tangentX * ahead + tangentZ * across, straight.height,
            pos.z + tangentZ * ahead - tangentX * across);
          point.y = (roadHeight(point) ?? straight.height) + 0.065;
          mesh.worldToLocal(point);
          vertices.push(point.x, point.y, point.z);
        }
        const decal = new THREE.BufferGeometry();
        decal.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        decal.setAttribute('uv', new THREE.Float32BufferAttribute([0,1, 0,0, 1,1, 0,0, 1,0, 1,1], 2));
        decal.computeVertexNormals();
        mesh.geometry = decal;
        const arrow = (mesh.material as THREE.Material).clone();
        arrow.side = THREE.DoubleSide;
        arrow.vertexColors = false;
        mesh.material = arrow;
        return;
      }
      if (index === dock) {
        replaced.push(mesh);
        return;
      }
      // Apply in mesh space, including baked and mirrored geometry, without
      // rotating other children of the same scenery node.
      const local = mesh.matrixWorld.clone().invert().multiply(moves[index].transform).multiply(mesh.matrixWorld);
      mesh.geometry = mesh.geometry.clone().applyMatrix4(local);
    });
    for (const mesh of replaced) mesh.removeFromParent();
  }

  for (const pad of meta.bouncePads) {
    const pos = new THREE.Vector3(...pad.pos);
    const i = anchors.findIndex(anchor => pos.distanceToSquared(anchor) < 16);
    if (i >= 0) toAnchor.set(pad, i);
  }
  meta.bouncePads = meta.bouncePads.filter(p => !relocated.has(toAnchor.get(p) ?? -1));
  if (dock >= 0) {
    meta.jumpPlatforms = meta.jumpPlatforms.filter(p => toAnchor.get(p) !== dock);
    meta.speedUps = meta.speedUps.filter(p => toAnchor.get(p) !== dock);
    addFactoryAccessRamp(visual, collision);
  } else if (meta.id === 'mk1_factory') {
    addFactoryAccessRamp(visual, collision);
  }
  for (const [pad, i] of toAnchor) {
    const straight = relocated.get(i);
    if (straight) {
      const { pos, tangentX, tangentZ } = graph.getMainLoopPointAtS(straight.s);
      pos.y = straight.height;
      pad.pos = [pos.x, roadHeight(pos) ?? straight.height, pos.z];
      pad.size = [10 * Math.abs(tangentZ) + 4 * Math.abs(tangentX), 1.6,
        10 * Math.abs(tangentX) + 4 * Math.abs(tangentZ)];
      pad.forward = [tangentX, 0, tangentZ];
      continue;
    }
    const { transform, tangent } = moves[i];
    const pos = new THREE.Vector3(...pad.pos).applyMatrix4(transform);
    if (meta.jumpPlatforms.includes(pad)) {
      // Trigger near the raised end after the kart has reached the boost strip.
      pos.addScaledVector(tangent, 2.4);
      pad.forward = [tangent.x, 0, tangent.z];
    }
    pad.pos = [pos.x, pos.y, pos.z];
  }
}
/*! @preserve nk-sig:NyxKy */
