import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { exportGlb } from './track-glb.mjs';
import { connectsToDeck } from './track-ribbon.mjs';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public/assets/tracks/cavern');
const meshOnly = process.argv.includes('--geometry-only');
await mkdir(out, { recursive: true });

const visual = new THREE.Scene();
visual.name = 'Hollowdeep — visual';
const collision = new THREE.Scene();
collision.name = 'Hollowdeep — collision';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const flat = (name, color, options = {}) => new THREE.MeshStandardMaterial({ name, color, roughness: 0.88, ...options });
const materials = {
  rock: flat('cavern-rock', 0x8292ae, { side: THREE.DoubleSide }),
  road: flat('cavern-road', 0xe7d9be),
  wood: flat('cavern-wood', 0xc49b7a),
  crystal: flat('cavern-crystal', 0xa39eff, { emissive: 0x48329d, emissiveIntensity: 0.56, roughness: 0.48, side: THREE.DoubleSide }),
  water: flat('cavern-water|water', 0x6ab5d9, { emissive: 0x17416a, emissiveIntensity: 0.36, roughness: 0.45 }),
  metal: flat('cavern-metal', 0xb9c7d8, { metalness: 0.22, roughness: 0.68, side: THREE.DoubleSide }),
  edging: flat('cavern-road-edging', 0x354459),
  railIron: flat('cavern-rail-iron', 0x4d6476, { metalness: 0.35, side: THREE.DoubleSide }),
  railCap: flat('cavern-rail-cap', 0x728a99, { metalness: 0.3, side: THREE.DoubleSide }),
  ochre: flat('cavern-marking-amber', 0xffc478, { emissive: 0x4d2608, emissiveIntensity: 0.36, side: THREE.DoubleSide }),
  cyan: flat('cavern-marking-cyan', 0x93edf8, { emissive: 0x346789, emissiveIntensity: 0.65, side: THREE.DoubleSide }),
  white: flat('cavern-checker-light', 0xf3ddad, { side: THREE.DoubleSide }),
  black: flat('cavern-checker-dark', 0x292c3c, { side: THREE.DoubleSide }),
  warm: flat('cavern-lamp-amber', 0xffc483, { emissive: 0xff771f, emissiveIntensity: 1.65 }),
  violet: flat('cavern-crystal-core', 0x719df4, { emissive: 0x4738ca, emissiveIntensity: 0.92 }),
  dark: flat('cavern-interior-earth', 0x354257, { side: THREE.DoubleSide }),
  veins: flat('cavern-mineral-guide', 0x5faed9, { emissive: 0x314d9e, emissiveIntensity: 0.72 }),
  halo: new THREE.MeshBasicMaterial({ name: 'cavern-lamp-halo|additive', color: 0xffb36e, transparent: true, opacity: 0.065, depthWrite: false }),
  crystalHalo: new THREE.MeshBasicMaterial({ name: 'cavern-crystal-halo|additive', color: 0x6666ed, transparent: true, opacity: 0.12, depthWrite: false }),

  physics: new THREE.MeshBasicMaterial({ name: 'collision surface', side: THREE.DoubleSide }),
};
const visualBatches = new Map(), collisionBatches = new Map();
const pose = new THREE.Matrix4();

function queue(map, name, geometry, material) {
  let batch = map.get(name);
  if (!batch) {
    batch = { material, geos: [] };
    map.set(name, batch);
  }
  batch.geos.push(geometry.index ? geometry.toNonIndexed() : geometry);
}

function flush(map, group) {
  for (const [name, { material, geos }] of map) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    if (!merged) throw new Error(`Geometry attributes differ for ${name}`);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    group.add(mesh);
  }
}

function linearGeometry(positions, uvs) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function quads() {
  const positions = [], uvs = [];
  return {
    add(a, b, c, d, uv = [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const corners = [a, b, c, d];
      for (const i of [0, 2, 1, 1, 2, 3]) {
        positions.push(...corners[i].toArray());
        uvs.push(...uv[i]);
      }
    },
    emit(map, name, material) {
      if (positions.length) queue(map, name, linearGeometry(positions, uvs), material);
    },
  };
}

function box(material, x, y, z, width, height, depth, yaw = 0, group = material.name) {
  const geo = new THREE.BoxGeometry(width, height, depth);
  pose.makeRotationY(yaw).setPosition(x, y, z);
  geo.applyMatrix4(pose);
  queue(visualBatches, group, geo, material);
  return geo;
}

function timberBetween(from, to, width, depth, material, name) {
  const delta = to.clone().sub(from);
  const geo = new THREE.BoxGeometry(width, delta.length() + 0.15, depth)
    .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), delta.normalize()));
  geo.translate(...from.clone().lerp(to, 0.5).toArray());
  queue(visualBatches, name, geo, material);
}

const points = [
  [-132, 12, -126], [-93, 12, -126], [-58, 11.6, -126], [-26, 9.6, -112],
  [2, 7.1, -79], [28, 5.4, -75], [56, 4.2, -105], [83, 3.2, -119],
  [113, 2, -108], [143, 1.4, -92], [165, 1, -59], [163, 0, -23], [150, -2, 8],
  [136, -4, 37], [119, -4, 74], [84, -4, 110], [40, -4, 126], [0, -4, 128],
  [-45, -4, 128], [-86, -4, 128], [-126, -4, 128], [-164, -4, 117],
  [-197, -2, 85], [-204, 1, 42], [-190, 5, 5], [-162, 8, -24],
  [-149, 10, -56], [-164, 11.2, -83], [-171, 11.9, -107], [-159, 12, -126],
].map(p => V(...p));

const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return p1.clone().multiplyScalar(2 - 5 * t2 + 3 * t3)
    .addScaledVector(p0, -t + 2 * t2 - t3)
    .addScaledVector(p2, t + 4 * t2 - 3 * t3)
    .addScaledVector(p3, -t2 + t3).multiplyScalar(0.5);
};

function sample(points, closed = false, half = 9.7) {
  const samples = [], marks = [];
  const n = points.length, segmentCount = closed ? n : n - 1;
  const point = i => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < segmentCount; i++) {
    marks.push(samples.length);
    const steps = Math.max(3, Math.ceil(point(i).distanceTo(point(i + 1)) / 5));
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      samples.push({ p: catmull(point(i - 1), point(i), point(i + 1), point(i + 2), t), half, anchor: i });
    }
  }
  if (!closed) {
    marks.push(samples.length);
    samples.push({ p: point(n - 1).clone(), half, anchor: n - 1 });
  }
  return finishSamples(samples, marks, closed);
}

function finishSamples(samples, marks, closed) {
  let distance = 0;
  for (let i = 0; i < samples.length; i++) {
    const row = samples[i], prev = samples[i - 1] ?? (closed ? samples.at(-1) : row);
    const next = samples[i + 1] ?? (closed ? samples[0] : row);
    row.f = next.p.clone().sub(prev.p).setY(0).normalize();
    row.right = V(row.f.z, 0, -row.f.x);
    row.s = distance;
    if (i + 1 < samples.length || closed) distance += row.p.distanceTo(next.p);
  }
  return { samples, marks, closed, distance };
}

const main = sample(points, true);
const crystals = sample([
  points[8], V(125, 1.9, -83), V(123, 1.2, -55), V(114, -0.5, -28),
  V(113, -1.6, 0), V(124, -2.6, 24), points[13],
], false, 4.8);

// Keep both landing decks straight before they bend back toward the main road.
const riverPoints = [
  points[16], V(18, -4, 113), V(-8, -4, 108), V(-26, -4, 108), V(-40, -4, 108),
  V(-48.5, -4, 108), V(-63.5, -4, 108), V(-72, -4, 108), V(-91, -4, 108),
  V(-107, -4, 111), V(-116, -4, 120), points[20],
];
const river = sample(riverPoints, false, 5.2);
river.samples.splice(river.marks[5] + 1, river.marks[6] - river.marks[5] - 1);
finishSamples(river.samples, river.marks, false);
const rampInset = 0.75;
for (const row of river.samples) {
  const x = row.p.x;
  if (x >= -48.51 && x < -42.5) row.p.y += rampInset * (1 - (x + 48.5) / 6);
  if (x <= -63.49 && x > -69.5) row.p.y += rampInset * (1 - (-x - 63.5) / 6);
  const lipDistance = Math.max(x + 48.5, -63.5 - x, 0);
  row.half += 0.85 * Math.max(0, Math.min(1, lipDistance / 8, (35 - lipDistance) / 9));
}

function lateral(row, x, y = 0) { return row.p.clone().addScaledVector(row.right, x).add(V(0, y, 0)); }
const isGap = (a, b) => a.p.x >= -48.51 && b.p.x <= -63.49 && Math.abs(a.p.z - 108) < 0.8;
const withinFork = row => [points[8], points[13], points[16], points[20]].some(p => Math.hypot(p.x - row.p.x, p.z - row.p.z) < 29);

function surface(path, name, material, isRiver = false) {
  const top = quads(), shoulder = quads(), faces = quads(), guard = quads();
  const curb = quads(), rails = quads(), railCaps = quads();
  const segments = path.samples.length - (path.closed ? 0 : 1);
  const neighbors = path === main ? [crystals, river] : [main];
  const openings = path.samples.map(row => [-1, 1].map(side => withinFork(row) &&
    neighbors.some(other => connectsToDeck(lateral(row, (row.half + 0.21) * side), other.samples, 'half', path === main ? 0.22 : 1.15, 1.6))));
  const hasRail = (i, sideIndex) => {
    if (!path.closed && (i < 0 || i >= segments)) return false;
    const start = (i + segments) % segments, end = (start + 1) % path.samples.length;
    return !(isRiver && isGap(path.samples[start], path.samples[end])) && !openings[start][sideIndex] && !openings[end][sideIndex];
  };
  for (let i = 0; i < segments; i++) {
    const a = path.samples[i], b = path.samples[(i + 1) % path.samples.length];
    if (isRiver && isGap(a, b)) continue;
    const bs = i + 1 >= path.samples.length ? path.distance : b.s;
    for (let lane = -2; lane < 2; lane++) {
      const a0 = a.half * lane / 2, a1 = a.half * (lane + 1) / 2;
      const b0 = b.half * lane / 2, b1 = b.half * (lane + 1) / 2;
      top.add(lateral(a, a0), lateral(a, a1), lateral(b, b0), lateral(b, b1),
        [[a0 / 6, a.s / 8], [a1 / 6, a.s / 8], [b0 / 6, bs / 8], [b1 / 6, bs / 8]]);
    }
    for (const sign of [-1, 1]) {
      shoulder.add(lateral(a, sign * (a.half - 0.55), 0.035), lateral(a, sign * a.half, 0.035),
        lateral(b, sign * (b.half - 0.55), 0.035), lateral(b, sign * b.half, 0.035));
      faces.add(lateral(a, a.half * sign, -2.3), lateral(b, b.half * sign, -2.3),
        lateral(a, a.half * sign), lateral(b, b.half * sign), [[a.s / 6, 0], [bs / 6, 0], [a.s / 6, 0.5], [bs / 6, 0.5]]);
      const railSide = sign > 0 ? 1 : 0;
      if (!hasRail(i, railSide)) continue;
      const ah = a.half * sign, bh = b.half * sign;
      guard.add(lateral(a, ah, -0.02), lateral(b, bh, -0.02), lateral(a, ah, 1.38), lateral(b, bh, 1.38));
      const strip = (mesh, inward, low, outward, high) => {
        mesh.add(lateral(a, ah + sign * inward, low), lateral(b, bh + sign * inward, low),
          lateral(a, ah + sign * outward, high), lateral(b, bh + sign * outward, high),
          [[a.s / 4, low], [bs / 4, low], [a.s / 4, high + 0.15], [bs / 4, high + 0.15]]);
      };
      strip(curb, 0, -0.12, 0, 0.26);
      strip(curb, 0, 0.26, 0.13, 0.4);
      strip(curb, 0.13, 0.4, 0.52, 0.4);
      strip(curb, 0.52, 0.4, 0.52, -0.12);
      for (const height of [0.63, 1.22]) {
        strip(rails, 0.045, height - 0.13, 0.045, height + 0.09);
        strip(rails, 0.31, height - 0.13, 0.31, height + 0.09);
        strip(rails, 0.045, height - 0.13, 0.31, height - 0.13);
        strip(railCaps, 0.045, height + 0.09, 0.31, height + 0.09);
      }
      if (i % 2 === 0) {
        const post = lateral(a, ah + sign * 0.32);
        const face = lateral(a, ah + sign * 0.057);
        const yaw = Math.atan2(a.f.x, a.f.z);
        box(materials.railIron, post.x, post.y + 0.72, post.z, 0.53, 1.44, 0.63, yaw);
        box(materials.railCap, post.x, post.y + 1.43, post.z, 0.61, 0.13, 0.7, yaw);
        box(name === 'main' ? materials.ochre : materials.cyan,
          face.x, face.y + 1.13, face.z, 0.09, 0.15, 0.38, yaw);
      }
      for (const [row, neighbor] of [[a, i - 1], [b, i + 1]]) {
        if (hasRail(neighbor, railSide)) continue;
        const end = lateral(row, (row.half + 0.24) * sign);
        const yaw = Math.atan2(row.f.x, row.f.z);
        box(materials.railIron, end.x, end.y + 0.72, end.z, 0.53, 1.43, 0.67, yaw);
        box(materials.railCap, end.x, end.y + 1.43, end.z, 0.62, 0.15, 0.76, yaw);
        box(path === main ? materials.ochre : materials.cyan,
          end.x, end.y + 1.12, end.z, 0.59, 0.21, 0.73, yaw);
      }
    }
  }
  top.emit(visualBatches, `route-${name}`, material);
  top.emit(collisionBatches, `road__${name}`, materials.physics);
  faces.emit(visualBatches, `deck-${name}`, material === materials.metal ? materials.metal : materials.rock);
  shoulder.emit(visualBatches, `path-edge-${name}`, name === 'main' ? materials.ochre : materials.cyan);
  guard.emit(collisionBatches, `guardrail__${name}`, materials.physics);
  curb.emit(visualBatches, `rail-plinth-${name}`, materials.rock);
  rails.emit(visualBatches, `rails-${name}`, materials.railIron);
  railCaps.emit(visualBatches, `rail-caps-${name}`, materials.railCap);
}
surface(main, 'main', materials.road);
surface(crystals, 'crystal_bypass', materials.metal);
surface(river, 'river_jump', materials.road, true);

/* @internal provenance:NyxKy */
const checker = [quads(), quads()];
for (let r = 0; r < 2; r++) {
  for (let c = 0; c < 12; c++) {
    const dz = -9.45 + c * 1.575, x = points[0].x - 0.85 + r * 0.85, y = 12.047, z = points[0].z;
    checker[(r + c) % 2].add(V(x, y, z + dz), V(x, y, z + dz + 1.575),
      V(x + 0.85, y, z + dz), V(x + 0.85, y, z + dz + 1.575));
  }
}
checker[0].emit(visualBatches, 'start-checker-light', materials.white);
checker[1].emit(visualBatches, 'start-checker-dark', materials.black);

function markArrow(row, offset, sign, width, material) {
  const g = quads();
  const p = (x, z) => lateral(row, x).addScaledVector(row.f, sign * z).add(V(0, 0.082, 0));
  g.add(p(-width, offset - 0.65), p(0, offset + 0.8), p(-width, offset), p(0, offset + 1.45));
  g.add(p(0, offset + 0.8), p(width, offset - 0.65), p(0, offset + 1.45), p(width, offset));
  g.emit(visualBatches, `arrows-${material.name}`, material);
}
const speedUps = [6, 11, 19, 24, 27].map(index => {
  const row = main.samples[main.marks[index]];
  const strip = quads();
  const p = (l, d) => lateral(row, l, 0.06).addScaledVector(row.f, d);
  strip.add(p(-5.3, -1.8), p(5.3, -1.8), p(-5.3, 1.8), p(5.3, 1.8));
  strip.emit(visualBatches, 'boost-metal-inlay', materials.edging);
  for (const lane of [-3.6, 0, 3.6]) {
    const step = { ...row, p: lateral(row, lane) };
    markArrow(step, 0, 1, 1.06, materials.cyan);
    markArrow(step, 0.05, -1, 1.06, materials.cyan);
  }
  return { pos: row.p.toArray(), size: [10 * Math.abs(row.right.x) + 3.6 * Math.abs(row.f.x), 1.4,
    10 * Math.abs(row.right.z) + 3.6 * Math.abs(row.f.z)], forward: row.f.toArray() };
});

for (const direction of [-1, 1]) {
  const lip = direction === -1 ? -48.5 : -63.5;
  const strip = quads(), arrows = quads(), edge = quads();
  const surfacePoint = (depth, lane) => V(lip - direction * depth,
    -4 + rampInset * Math.max(0, 1 - depth / 6) + 0.062, 108 + lane);
  strip.add(surfacePoint(0.23, -4.95), surfacePoint(0.23, 4.95),
    surfacePoint(4.4, -4.95), surfacePoint(4.4, 4.95));
  edge.add(V(lip, -6.5, 102.8), V(lip, -6.5, 113.2),
    V(lip, -4 + rampInset, 102.8), V(lip, -4 + rampInset, 113.2));
  for (const lane of [-3.1, 0, 3.1]) {
    for (const depth of [0.8, 2.95]) {
      arrows.add(surfacePoint(depth + 1.0, lane - 1.01), surfacePoint(depth, lane),
        surfacePoint(depth + 1.6, lane - 1.01), surfacePoint(depth + 0.6, lane));
      arrows.add(surfacePoint(depth, lane), surfacePoint(depth + 1.0, lane + 1.01),
        surfacePoint(depth + 0.6, lane), surfacePoint(depth + 1.6, lane + 1.01));
    }
  }
  strip.emit(visualBatches, 'river-launch-plates', materials.metal);
  arrows.emit(visualBatches, 'river-launch-arrows', materials.cyan);
  edge.emit(visualBatches, 'river-launch-deck-ends', materials.rock);
}
const jumpPlatforms = [
  { pos: [-47.4, -3.4, 108], size: [1.35, 1.8, 8.8], forward: [-1, 0, 0], hSpeed: 33, vSpeed: 10.1, approachOnly: true },
  { pos: [-64.6, -3.4, 108], size: [1.35, 1.8, 8.8], forward: [1, 0, 0], hSpeed: 33, vSpeed: 10.1, approachOnly: true },
];

let seed = 256151;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const corridors = [...main.samples, ...crystals.samples, ...river.samples];
function clearance(x, yMin, yMax, z, radius, margin = 2.25) {
  let safe = radius;
  for (const row of corridors) {
    if (yMax <= row.p.y + 0.05 || yMin >= row.p.y + 9) continue;
    const space = Math.hypot(x - row.p.x, z - row.p.z) - row.half - margin;
    safe = Math.min(safe, space);
  }
  return safe;
}

function rock(x, y, z, sx, sy, sz, rotation = 0, detail = 1) {
  const radius = Math.max(sx, sz);
  const safe = clearance(x, y - sy * 1.12, y + sy * 1.12, z, radius * 1.08);
  if (safe < 2.2) return;
  const shrink = Math.min(1, safe / (radius * 1.08));
  sx *= shrink; sz *= shrink;
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const a = geo.getAttribute('position');
  for (let i = 0; i < a.count; i++) {
    const px = a.getX(i), py = a.getY(i), pz = a.getZ(i);
    const lean = 1 + 0.13 * Math.sin(px * 7 + py * 3 + pz * 6 + x);
    a.setXYZ(i, px * lean, py * (0.95 + 0.1 * Math.cos(pz * 8 + px * 6)), pz * lean);
  }
  geo.scale(sx, sy, sz).rotateY(rotation).translate(x, y, z);
  const attr = geo.getAttribute('uv');
  for (let i = 0; i < attr.count; i++) {
    attr.setXY(i, (a.getX(i) + a.getZ(i) * 0.37) / 16, a.getY(i) / 12);
  }
  geo.computeVertexNormals();
  queue(visualBatches, 'cave-rock-masses', geo, materials.rock);
}

function outcrop(x, y, z, radius, yaw, margin = 2.25) {
  const foot = -32.4;
  const safe = clearance(x, foot, y, z, radius * 1.17, margin) / 1.17;
  if (safe < 0.52 || y <= foot) return false;
  const height = y - foot;
  const geo = new THREE.CylinderGeometry(safe, safe * 1.17, height, 7, 5);
  const positions = geo.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const px = positions.getX(i), py = positions.getY(i), pz = positions.getZ(i);
    const ledge = 0.88 + 0.12 * Math.cos(px * 5 + pz * 3 + py * 1.1 + yaw);
    positions.setXYZ(i, px * ledge, py, pz * ledge);
  }
  geo.rotateY(yaw).translate(x, y - height * 0.5, z);
  geo.computeVertexNormals();
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * safe * 0.6, uv.getY(i) * height / 7);
  queue(visualBatches, 'grounded-rock-spurs', geo, materials.rock);
  return true;
}

function glow(x, y, z, radius, material) {
  for (const scale of [0.8, 1, 1.23]) {
    const halo = new THREE.SphereGeometry(radius * scale, 10, 7).translate(x, y, z);
    queue(visualBatches, material.name, halo, material);
  }
}

function pointLight(x, y, z, color, intensity, distance) {
  const light = new THREE.PointLight(color, intensity, distance, 2);
  light.position.set(x, y, z);
  visual.add(light);
}

for (const row of main.samples) {
  if (row.s % 18 > 4.8) continue;
  const mine = row.anchor < 3 || row.anchor >= 27;
  const canyon = row.anchor >= 8 && row.anchor <= 13;
  const riverZone = row.anchor >= 15 && row.anchor <= 21;
  for (const sign of [-1, 1]) {
    if (withinFork(row) || (riverZone && sign === -1)) continue;
    const d = row.half + 12 + random() * 11;
    const p = lateral(row, sign * d).addScaledVector(row.f, random() * 10 - 5);
    const tall = mine ? 14 : canyon ? 12 + random() * 18 : 15 + random() * 12;
    const baseY = p.y - 5;
    if (outcrop(p.x, baseY + 1.5, p.z, 6 + random() * 6, row.s)) {
      rock(p.x, baseY + tall * 0.42, p.z, 8 + random() * 8, tall, 9 + random() * 9, random() * Math.PI);
    }
  }
}

const arches = [...main.samples.slice(main.marks[27]), ...main.samples.slice(0, main.marks[3])];
const ceiling = quads();
for (let i = 1; i < arches.length; i++) {
  const a = arches[i - 1], b = arches[i];
  for (const side of [-1, 1]) {
    ceiling.add(lateral(a, side * (a.half + 6), 13.6), lateral(a, 0, 17.4),
      lateral(b, side * (b.half + 6), 13.6), lateral(b, 0, 17.4),
      [[0, a.s / 15], [1, a.s / 15], [0, b.s / 15], [1, b.s / 15]]);
  }
}
ceiling.emit(visualBatches, 'mine-rock-ceiling', materials.rock);

for (let i = 0; i < arches.length; i += 4) {
  const row = arches[i];
  const yaw = Math.atan2(row.f.x, row.f.z);
  for (const side of [-1, 1]) {
    const post = lateral(row, side * (row.half + 0.9));
    box(materials.wood, post.x, post.y + 4.8, post.z, 0.82, 9.6, 0.9, yaw);
    box(materials.metal, post.x, post.y + 0.7, post.z, 1.14, 1.4, 1.15, yaw);
    box(materials.ochre, post.x, post.y + 1.75, post.z, 0.88, 0.32, 0.95, yaw);
    box(materials.railIron, post.x, post.y + 8.86, post.z, 1.06, 0.44, 1.1, yaw);
    const knee = post.clone().add(V(0, 7.07, 0));
    const beamJoint = lateral(row, side * (row.half - 1.5), 9.2);
    timberBetween(knee, beamJoint, 0.52, 0.62, materials.wood, 'mine-timber-knee-braces');
    box(materials.railIron, knee.x, knee.y, knee.z, 0.88, 0.44, 0.96, yaw);
    const rear = lateral(row, side * (row.half + 4.7));
    box(materials.wood, rear.x, rear.y + 4.2, rear.z, 0.65, 8.4, 0.74, yaw);
    box(materials.metal, rear.x, rear.y + 0.48, rear.z, 0.9, 0.96, 1.0, yaw);
    outcrop(rear.x, rear.y + 0.08, rear.z, 1.55, yaw);
    outcrop(post.x, post.y + 0.12, post.z, 0.93, yaw, 0.05);
    const wall = lateral(row, side * (row.half + 7.6));
    if (outcrop(wall.x, wall.y + 2.0, wall.z, 4.35, yaw)) {
      rock(wall.x, wall.y + 3.8, wall.z, 4.7, 7.2, 7.5, yaw + 0.87);
    }
    const next = arches[i + 4];
    if (next) {
      const end = lateral(next, side * (next.half + 4.7), 6.8);
      const start = lateral(row, side * (row.half + 4.7), 6.8);
      timberBetween(start, end, 0.48, 0.43, materials.wood, 'mine-side-stringers');
    }
    if (i % 8 === 0) {
      const sconce = lateral(row, side * (row.half + 1.34), 3.22);
      box(materials.railIron, sconce.x, sconce.y, sconce.z, 0.61, 0.95, 0.57, yaw);
      box(materials.warm, sconce.x, sconce.y + 0.04, sconce.z, 0.67, 0.53, 0.42, yaw);
      glow(sconce.x, sconce.y, sconce.z, 0.77, materials.halo);
    }
  }
  box(materials.wood, row.p.x, row.p.y + 9.6, row.p.z, row.half * 2 + 2.7, 0.95, 1.05, yaw);
  const lamp = lateral(row, i % 8 ? -3.7 : 3.7);
  box(materials.metal, lamp.x, lamp.y + 8.76, lamp.z, 0.72, 0.7, 0.72, yaw);
  box(materials.warm, lamp.x, lamp.y + 8.4, lamp.z, 0.55, 0.38, 0.55, yaw);
  glow(lamp.x, lamp.y + 8.38, lamp.z, 0.52, materials.halo);
  if (i % 8 === 0) pointLight(lamp.x, lamp.y + 6.7, lamp.z, 0xffb258, 136, 24);
}

const chamberVault = quads();
for (let i = main.marks[3]; i < main.marks[8]; i++) {
  const a = main.samples[i], b = main.samples[i + 1];
  const roof = (row, lane) => lateral(row, lane * (row.half + 13),
    15.4 + (1 - Math.abs(lane)) * 1.5 + 0.75 * Math.sin(row.s * 0.16 + lane * 4));
  for (const [left, right] of [[-1, -0.5], [-0.5, 0.11], [0.11, 0.6], [0.6, 1]]) {
    chamberVault.add(roof(a, left), roof(a, right), roof(b, left), roof(b, right),
      [[left * 4, a.s / 8], [right * 4, a.s / 8], [left * 4, b.s / 8], [right * 4, b.s / 8]]);
  }
}
chamberVault.emit(visualBatches, 'continuous-stone-vault', materials.rock);
for (let i = main.marks[3]; i < main.marks[8]; i += 1 + Math.floor(random() * 4)) {
  const row = main.samples[i];
  for (const side of [-1, 1]) {
    if (random() < 0.28) continue;
    const outer = lateral(row, side * (row.half + 6.0 + random() * 8)).addScaledVector(row.f, random() * 8 - 4);
    if (outcrop(outer.x, outer.y + 2.0, outer.z, 3.2 + random() * 4, random() * 6)) {
      rock(outer.x, outer.y + 2.5, outer.z, 4.4, 2.3 + random() * 2.4, 3.5 + random() * 4, random() * 8);
      if (random() < 0.54) rock(outer.x, outer.y + 8.1, outer.z, 4.7, 7.9, 5.5, random() * 8);
    }
    const clusterSize = 1 + Math.floor(random() * 5);
    for (let layer = 0; layer < clusterSize; layer++) {
      const p = lateral(row, side * (3.4 + random() * 13.5)).addScaledVector(row.f, random() * 9 - 4.5);
      const height = 2.4 + random() * 5.5;
      const radius = 0.73 + random() * 2.0;
      const geo = new THREE.CylinderGeometry(0.09, radius, height, 7, 2)
        .rotateZ(Math.PI + side * (0.13 + random() * 0.15)).rotateY(random() * 4)
        .translate(p.x, p.y + 17.4 - height * 0.4, p.z);
      queue(visualBatches, 'stalactites', geo, materials.rock);
    }
    const floorSpire = lateral(row, side * (row.half + 5.0 + random() * 4)).addScaledVector(row.f, 2.2);
    const spireHeight = 2.5 + random() * 4.1;
    if (random() < 0.67 && clearance(floorSpire.x, floorSpire.y, floorSpire.y + spireHeight, floorSpire.z, 1.7) > 1.5 &&
      outcrop(floorSpire.x, floorSpire.y + 0.1, floorSpire.z, 1.65, row.s)) {
      const spire = new THREE.CylinderGeometry(0.12, 1.5, spireHeight, 7, 2)
        .rotateZ(side * 0.12).translate(floorSpire.x, floorSpire.y + spireHeight * 0.44, floorSpire.z);
      queue(visualBatches, 'stalagmites', spire, materials.rock);
      glow(floorSpire.x, floorSpire.y + 0.45, floorSpire.z, 1.7, materials.crystalHalo);
      if (i % 6 === 0) pointLight(floorSpire.x, floorSpire.y + 2.4, floorSpire.z, 0x7d9de8, 77, 15);
    }
    if (i % 6 === 0) {
      const guide = lateral(row, side * (row.half + 0.27));
      box(materials.cyan, guide.x, guide.y + 1.51, guide.z, 0.36, 0.18, 1.18, Math.atan2(row.f.x, row.f.z));
    }
  }
}

function crystal(x, y, z, height, radius, yaw) {
  const room = clearance(x, y, y + height, z, radius * 1.75);
  if (room < 0.8) return;
  radius = Math.min(radius, room / 1.75);
  const g = quads();
  const outline = (ring, i) => {
    const angle = yaw + (i % 6) * Math.PI / 3;
    const taper = [0.46, 1, 0.8, 0.025][ring];
    return V(x + Math.cos(angle) * radius * taper + ring * height * 0.069,
      y + height * [0, 0.2, 0.73, 1][ring], z + Math.sin(angle) * radius * taper);
  };
  for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) {
    g.add(outline(r, i), outline(r, i + 1), outline(r + 1, i), outline(r + 1, i + 1),
      [[0, r / 3], [1, r / 3], [0, (r + 1) / 3], [1, (r + 1) / 3]]);
  }
  g.emit(visualBatches, 'blue-violet-crystal-facets', materials.crystal);
}

for (const path of [main, crystals]) {
  for (let i = 0; i < path.samples.length; i += 3) {
    const row = path.samples[i];
    if (path === main && (row.anchor < 8 || row.anchor > 14)) continue;
    const sign = path === main ? -1 : 1;
    const p = lateral(row, sign * (row.half + 4 + random() * 4));
    if (withinFork(row)) continue;
    for (let shard = 0; shard < 5; shard++) {
      const x = p.x + (random() - 0.5) * 7, z = p.z + (random() - 0.5) * 6;
      const y = p.y - 1.6 + random() * 1.15, radius = 0.7 + random() * 1.15;
      if (outcrop(x, y + 0.25, z, radius * 1.4, random() * 7)) {
        crystal(x, y, z, 3.1 + random() * 7, radius, random() * 7);
      }
    }
    if (i % 9 === 0 && clearance(p.x, p.y, p.y + 7, p.z, 2.7) > 2.4) {
      glow(p.x, p.y + 4, p.z, 1.3, materials.crystalHalo);
      pointLight(p.x, p.y + 4, p.z, 0x8c73ff, 112, 22);
    }
  }
}

function forkBeacon(row, side, color) {
  const p = lateral(row, side * (row.half + 0.44));
  const yaw = Math.atan2(row.f.x, row.f.z);
  box(materials.edging, p.x, p.y + 1.15, p.z, 0.54, 2.3, 0.55, yaw);
  box(color, p.x, p.y + 1.99, p.z, 0.66, 0.55, 0.61, yaw);
}
for (const path of [crystals, river]) {
  for (const i of [5, path.samples.length - 6]) {
    const row = path.samples[i];
    for (const side of [-1, 1]) forkBeacon(row, side, materials.cyan);
  }
}

function forkGate(row, sign, color, jump) {
  const yaw = Math.atan2(row.f.x, row.f.z);
  const titleHeight = jump ? 5.45 : 4.85;
  for (const side of [-1, 1]) {
    const base = lateral(row, side * (row.half + 0.67));
    const corner = lateral(row, side * (row.half + 0.39), titleHeight - 1.06);
    const crown = lateral(row, side * (row.half - 1.0), titleHeight);
    timberBetween(base, corner, 0.8, 0.91, materials.metal, 'gate-riveted-uprights');
    timberBetween(corner, crown, 0.72, 0.91, materials.metal, 'gate-riveted-bevels');
    box(materials.railIron, base.x, base.y + 0.6, base.z, 1.10, 1.2, 1.14, yaw);
    box(color, corner.x, corner.y, corner.z, 0.87, 0.24, 1.03, yaw);
    outcrop(base.x, base.y + 0.17, base.z, 0.84, yaw, 0.02);
  }
  box(materials.metal, row.p.x, row.p.y + titleHeight, row.p.z, row.half * 2 - 1.35, 0.66, 0.94, yaw);
  const plaque = row.p.clone().addScaledVector(row.f, -sign * 0.52);
  box(materials.railCap, plaque.x, plaque.y + titleHeight, plaque.z, 4.85, 1.46, 0.20, yaw);
  const panel = plaque.clone().addScaledVector(row.f, -sign * 0.14);
  box(materials.black, panel.x, panel.y + titleHeight, panel.z, 4.55, 1.19, 0.09, yaw);
  for (const side of [-1, 1]) {
    const trim = panel.clone().addScaledVector(row.right, side * 2.08).addScaledVector(row.f, -sign * 0.07);
    box(color, trim.x, trim.y + titleHeight, trim.z, 0.14, 0.74, 0.08, yaw);
  }
  const marks = quads();
  const corner = (x, y) => lateral(row, x, titleHeight + y).addScaledVector(row.f, -sign * 0.73);
  // A down-chevron portal marks the trestle; an up-chevron pair marks takeoff.
  const sense = jump ? 1 : -1;
  for (const x of [-1.25, 0, 1.25]) {
    marks.add(corner(x - 0.48, -0.07 * sense), corner(x, 0.46 * sense),
      corner(x - 0.48, -0.43 * sense), corner(x, 0.10 * sense));
    marks.add(corner(x, 0.46 * sense), corner(x + 0.48, -0.07 * sense),
      corner(x, 0.10 * sense), corner(x + 0.48, -0.43 * sense));
  }
  marks.emit(visualBatches, `fork-gate-chevrons-${color.name}`, color);
}

for (const sign of [-1, 1]) {
  const index = sign === 1 ? 5 : crystals.samples.length - 6;
  forkGate(crystals.samples[index], sign, materials.cyan, false);
  for (let step = -2; step <= 1; step++) {
    const row = crystals.samples[index + step * sign];
    markArrow(row, 0, sign, 2.1, materials.cyan);
  }

  const lip = sign === 1 ? -48.5 : -63.5;
  const approach = lip + sign * 12.5;
  const closestRow = x => river.samples.reduce((best, row) =>
    Math.abs(row.p.x - x) < Math.abs(best.p.x - x) ? row : best);
  forkGate(closestRow(approach), sign, materials.ochre, true);
  for (const distance of [9, 15, 22]) markArrow(closestRow(lip + sign * distance), 0, sign, 2.65, materials.ochre);
  for (const distance of [8, 15, 22]) {
    const landing = closestRow(lip + sign * distance);
    for (const side of [-1, 1]) {
      const p = lateral(landing, side * (landing.half - 0.32));
      box(materials.cyan, p.x, p.y + 0.076, p.z, 0.2, 0.095, 1.48, Math.atan2(landing.f.x, landing.f.z));
    }
  }
}

// The crystal bypass is a raised minecart trestle, with rails behind its side guards.
for (let i = 6; i < crystals.samples.length - 6; i += 2) {
  const a = crystals.samples[i], b = crystals.samples[i + 1];
  const yaw = Math.atan2(a.f.x, a.f.z);
  for (const side of [-1, 1]) {
    const p = lateral(a, side * (a.half + 0.82));
    box(materials.wood, p.x, p.y - 3.3, p.z, 0.77, 7.6, 0.8, yaw);
    outcrop(p.x, p.y - 6.6, p.z, 1.54, yaw, 0.07);
    box(materials.metal, p.x, p.y + 0.58, p.z, 0.14, 0.15, a.p.distanceTo(b.p) + 1, yaw);
  }
}
function oreCart(row, side) {
  const base = lateral(row, side * (row.half + 3.4));
  const yaw = Math.atan2(row.f.x, row.f.z);
  if (!outcrop(base.x, base.y, base.z, 2.45, yaw, 0.1)) return;
  box(materials.wood, base.x, base.y - 0.13, base.z, 2.7, 0.25, 3.55, yaw);
  box(materials.metal, base.x, base.y + 0.45, base.z, 2.05, 0.36, 3.2, yaw);
  for (const dx of [-0.95, 0.95]) {
    const rail = base.clone().addScaledVector(row.right, dx);
    box(materials.wood, rail.x, rail.y + 1.06, rail.z, 0.2, 1.08, 3.05, yaw);
    for (const offset of [-0.88, 0.91]) {
      const axle = rail.clone().addScaledVector(row.f, offset);
      const wheel = new THREE.CylinderGeometry(0.39, 0.39, 0.18, 12).rotateZ(Math.PI / 2)
        .rotateY(yaw).translate(axle.x, axle.y + 0.38, axle.z);
      queue(visualBatches, 'ore-cart-wheels', wheel, materials.edging);
    }
  }
  for (const offset of [-1.46, 1.46]) {
    const end = base.clone().addScaledVector(row.f, offset);
    box(materials.wood, end.x, end.y + 1.06, end.z, 2, 1.06, 0.23, yaw);
  }
  crystal(base.x, base.y + 0.4, base.z, 1.6, 0.64, yaw);
}
oreCart(main.samples[main.marks[1]], -1);
oreCart(crystals.samples[crystals.marks[3]], -1);

const water = quads();
water.add(V(-71, -7.3, 64), V(-34, -7.3, 64), V(-71, -7.3, 185), V(-34, -7.3, 185),
  [[0, 0], [3.7, 0], [0, 9.5], [3.7, 9.5]]);
water.emit(visualBatches, 'river-waterplane', materials.water);
water.emit(collisionBatches, 'water_deep__subterranean_river', materials.physics);
for (const x of [-70, -36]) {
  for (const z0 of [65, 78, 89, 147, 161, 174, 184]) {
    const z = z0 + random() * 7 - 3.5;
    if (outcrop(x, -8.0, z, 4.5, random())) rock(x, -7.2, z, 5 + random() * 4, 2 + random() * 2, 5 + random() * 4, random() * 6.28);
  }
}
for (const x of [-66, -55, -42]) {
  box(materials.rock, x, -7.2, 128, 4.2, 6, 5);
  box(materials.rock, x, -5.3, 128, 3.25, 0.52, 18.4);
}
for (const z of [98, 119, 142, 156]) {
  const x = z < 119 ? -48 : -66;
  if (outcrop(x, -6.9, z, 2.15, random() * 8)) crystal(x, -7.1, z, 4 + random() * 1.8, 1.45, random() * 8);
}

for (let i = main.marks[21]; i < main.marks[27]; i += 3) {
  const row = main.samples[i];
  const base = lateral(row, -5);
  outcrop(base.x, row.p.y - 1.7, base.z, 2.6, row.s, 0.1);
  const beacon = lateral(row, row.half + 0.55);
  box(materials.wood, beacon.x, beacon.y + 1.45, beacon.z, 0.45, 2.9, 0.44);
  box(materials.warm, beacon.x, beacon.y + 2.7, beacon.z, 0.48, 0.28, 0.47);
}

const cavernDepth = quads();
cavernDepth.add(V(-310, -32, -238), V(272, -32, -238), V(-310, -32, 247), V(272, -32, 247),
  [[0, 0], [37, 0], [0, 31], [37, 31]]);
cavernDepth.emit(visualBatches, 'cave-floor-deep', materials.dark);
cavernDepth.emit(collisionBatches, 'death__cave_depth', materials.physics);
for (let i = 0; i < 20; i++) {
  const t = (i + random() * 0.62) * Math.PI * 2 / 20;
  const x = Math.cos(t) * (246 + random() * 29) - 10, z = Math.sin(t) * (188 + random() * 34) + 2;
  const height = 50 + random() * 27;
  rock(x, height * 0.78 - 32, z, 35 + random() * 19, height, 34 + random() * 21, t, 1);
}

const stunNpcs = [];
for (const [station, offset, side] of [[2, 2, -1], [7, 2, 1], [14, 3, -1], [22, 3, 1], [26, 2, -1]]) {
  const row = main.samples[main.marks[station] + offset];
  const yaw = Math.atan2(row.f.x, row.f.z);
  const base = lateral(row, row.half * 0.62 * side);
  for (const lane of [-0.84, 0.84]) {
    const foot = base.clone().addScaledVector(row.right, lane);
    box(materials.wood, foot.x, foot.y + 0.49, foot.z, 0.22, 1.18, 0.66, yaw);
    box(materials.metal, foot.x, foot.y + 0.12, foot.z, 0.35, 0.24, 0.82, yaw);
  }
  box(materials.wood, base.x, base.y + 0.88, base.z, 2.45, 0.46, 0.3, yaw);
  for (const lane of [-0.8, 0, 0.8]) {
    const stripe = base.clone().addScaledVector(row.right, lane);
    box(materials.ochre, stripe.x, stripe.y + 0.88, stripe.z, 0.35, 0.25, 0.33, yaw);
  }
  stunNpcs.push({ kind: 'barrier', name: `mine-sawhorse-${station}`, pos: base.toArray(), radius: 1.06, height: 1.11 });
}

flush(visualBatches, visual);
flush(collisionBatches, collision);

const nodes = [], primary = [], branches = [];
function saveNodes(path, branchStart, branchEnd) {
  const ids = path.samples.map((row, i) => {
    if (i === 0 && branchStart !== undefined) return branchStart;
    if (i === path.samples.length - 1 && branchEnd !== undefined) return branchEnd;
    const index = nodes.length;
    nodes.push({
      index, x: row.p.x, z: row.p.z,
      lwidth: row.half, rwidth: row.half,
      maxSpeed: path === main && row.anchor >= 3 && row.anchor <= 7 ? 27 : null,
    });
    return index;
  });
  const edges = path === main ? primary : branches;
  for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1], ids[i]]);
  if (path.closed) edges.push([ids.at(-1), ids[0]]);
  return ids;
}
const mainIds = saveNodes(main);
saveNodes(crystals, mainIds[main.marks[8]], mainIds[main.marks[13]]);
saveNodes(river, mainIds[main.marks[16]], mainIds[main.marks[20]]);

const propBoxes = [];
for (const index of [2, 5, 10, 14, 18, 23, 26]) {
  const row = main.samples[main.marks[index]];
  for (const lane of [-6.6, -2.2, 2.2, 6.6]) propBoxes.push(lateral(row, lane, 1.45).toArray());
}
for (const path of [crystals, river]) {
  const row = path.samples.find(r => r.s >= 32);
  for (const lane of [-2.7, 0, 2.7]) propBoxes.push(lateral(row, lane, 1.45).toArray());
}
const meta = {
  id: 'cavern', levelId: 1110, name: '幽邃地窟', laps: 3, totalTime: 430, bgmId: 10901,
  raceGraph: {
    nodes, edges: [...primary, ...branches],
    crossOver: { p1: [-132, -135.7], p2: [-132, -116.3] }, time1: [], time2: [],
  },
  propBoxes,
  waypoints: main.samples.map(row => row.p.toArray()),
  startGrid: [-6.75, -4.05, -1.35, 1.35, 4.05, 6.75].map((z, i) => ({
    slot: String(i), pos: [-137.2, 12.05, -126 + z], forward: [1, 0, 0],
  })),
  recoverPoints: main.samples.filter((_, i) => i % 3 === 0).map((row, i) => ({
    name: `cavern-${i}`, pos: row.p.clone().add(V(0, 0.15, 0)).toArray(), forward: row.f.toArray(),
  })),
  speedUps, jumpPlatforms, bouncePads: [], hazards: [], stunNpcs,
  renderSettings: { ambient: [0.38, 0.4, 0.55], fog: true, fogColor: [0.07, 0.11, 0.2],
    fogDensity: 0.0061, fogStart: 31, fogEnd: 180, skybox: null, backgroundColor: [0.045, 0.075, 0.15] },
};

await exportGlb(out, visual, 'visual.glb', meshOnly ? undefined : {
  'cavern-rock': 'rock.png', 'cavern-road': 'road.png', 'cavern-wood': 'wood.png',
  'cavern-crystal': 'crystal.png', 'cavern-water|water': 'water.png', 'cavern-metal': 'metal.png',
});
await exportGlb(out, collision, 'collision.glb');
await writeFile(join(out, 'meta.json'), JSON.stringify(meta, (_, value) => typeof value === 'number' ? +value.toFixed(5) : value, 2) + '\n');
console.log(`Hollowdeep: ${Math.round(main.distance)} m, ${nodes.length} nodes, ${propBoxes.length} boxes, ${jumpPlatforms.length} directional jumps`);

/*! @preserve provenance:NyxKy */
