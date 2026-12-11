import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { exportGlb } from './track-glb.mjs';
import { clipRoadTriangle, connectsToDeck } from './track-ribbon.mjs';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public/assets/tracks/abyss');
const geometryOnly = process.argv.includes('--geometry-only');
await mkdir(out, { recursive: true });

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0), lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const visual = new THREE.Scene(), collision = new THREE.Scene();
visual.name = 'Abyssal Circuit';
collision.name = 'Abyssal Circuit collision';
const material = (name, color, options = {}) =>
  new THREE.MeshStandardMaterial({ name: `abyss-${name}`, color, roughness: 0.81, side: THREE.DoubleSide, ...options });
const glow = (name, color, strength) => material(name, color, { emissive: color, emissiveIntensity: strength });
const m = {
  rock: material('rock', 0x829eaa),
  road: material('road', 0xc3cfd5),
  metal: material('metal', 0x9caab2, { metalness: 0.22 }),
  wood: material('wood', 0xc99572),
  coral: material('coral', 0xffb49d, { emissive: 0xdd573c, emissiveIntensity: 0.39 }),
  dark: material('deep-metal', 0x203e4a),
  rim: material('brushed-trim', 0x5c8793, { metalness: 0.32 }),
  sand: material('sand', 0x244757),
  glass: new THREE.MeshBasicMaterial({ name: 'abyss-glass', color: 0x72c6e2, side: THREE.DoubleSide,
    transparent: true, opacity: 0.11, depthWrite: false }),
  amber: glow('amber-edges', 0xffb75e, 0.64),
  white: glow('turn-markings', 0xb9eff4, 0.62),
  aqua: glow('aqua-shortcuts', 0x68ebe4, 0.85),
  red: glow('brake-lights', 0xff724c, 0.73),
  purple: glow('reef-violet', 0x927cdd, 0.57),
  plume: new THREE.MeshBasicMaterial({ name: 'abyss-vent-plume', color: 0x60b5d6, transparent: true, opacity: 0.14, depthWrite: false }),
  physics: new THREE.MeshBasicMaterial({ name: 'physics', side: THREE.DoubleSide }),
};

const planScale = 0.56;
const anchor = ([x, y, z, width = 8.6, bank = 0]) => ({ p: v(x * planScale, y, z * planScale), width, bank });
const sectors = [
  // Observation station and the first dive. A long approach leads into the downhill hairpin.
  [[-510, 66, -430, 11], [-330, 66, -430, 11], [-72, 65, -430, 10.4], [160, 49, -430, 9.6],
    [378, 25, -420], [560, 15, -391, 8.2], [640, 14, -330, 7.6], [628, 14, -278, 7.4],
    [568, 16, -259, 8.1], [504, 18, -284], [437, 18, -300]],
  // A low glass tube leads to the return tube, which crosses it a full deck higher.
  [[322, 18, -293, 8], [235, 15, -185, 7.4], [143, 17, -240, 7.6], [56, 20, -165, 7.9, -0.115],
    [-45, 20, -104, 7.8, -0.1], [-132, 22, -163, 8.6], [-236, 28, -91, 8.9],
    [-238, 37, 28, 8.8], [-152, 42, 94, 8.1], [-50, 45, 67, 8.2], [34, 45, -30, 8.5],
    [80, 43, -130, 8.6], [120, 41, -255, 7.7], [197, 36, -197, 7.9], [171, 29, -39, 8.4],
    [96, 23, 78, 8.6], [20, 20, 119], [-113, 16, 152, 10]],
  // The split hull lies inside this succession of curves.
  [[-210, 15, 148, 10], [-275, 16, 132, 9.6], [-322, 17, 64, 8.1], [-414, 18, 60, 7.4],
    [-497, 15, 109, 7.6], [-533, 14, 178, 10], [-596, 11, 207, 9]],
  // Second dive, guarded bridge, and linked hairpins on the trench floor.
  [[-639, -4, 280, 8.4], [-622, -37, 370, 8.6], [-496, -57, 452, 8.9], [-305, -78, 507, 9.2],
    [-174, -95, 485, 10], [-98, -95.24, 535, 6.6], [42, -97, 547, 5.7], [163, -97, 546, 5.7],
    [245, -96, 529, 7], [300, -95, 483, 10], [383, -96, 475, 8], [445, -97, 415, 7.5],
    [432, -98, 346, 7.5], [367, -100, 336, 7.5], [308, -100, 373, 7.7],
    [270, -100, 410, 7.5], [203, -98, 431, 7.7], [128, -97, 396, 7.7], [87, -95, 339, 8.8]],
  // The thermal column sits inside the first spiral. The second coil crosses older decks.
  [[14, -90, 276, 8.5], [-110, -82, 286, 8.7], [-240, -74, 232, 9.1], [-260, -65, 104, 9.1],
    [-221, -56, -5, 9.4], [-114, -44, -74], [20, -31, -70, 8.4], [99, -19, 12, 8.3], [92, -6, 128, 8.7],
    [13, 19, 197, 8.4], [-101, 39, 186, 8.6], [-194, 57, 112, 8.2], [-180, 64, 20, 8.8],
    [-113, 68, -13, 8.7], [-31, 71, 5, 9.1], [30, 74, 73, 9.0], [37, 70, 185, 9.5]],
  // Leave the blind crest on a predictable line and return through the station hairpin.
  [[-55, 70, 262, 9.5], [-228, 68, 283, 10.1], [-449, 66, 273, 10.3], [-720, 64, 194, 10.6],
    [-795, 64, 2, 10.2], [-739, 66, -108, 9.8], [-692, 66, -249, 9.9], [-699, 66, -365, 8.8],
    [-649, 66, -431, 9.8]],
];
const sectorStarts = [];
const anchors = sectors.flatMap((rows, sector) => {
  sectorStarts[sector] = sectors.slice(0, sector).reduce((sum, group) => sum + group.length, 0);
  return rows.map(coords => ({ ...anchor(coords), sector }));
});

function makeRoute(controls, closed, skipSpan = -1) {
  const curve = new THREE.CatmullRomCurve3(controls.map(row => row.p), closed, 'centripetal');
  const spanCount = controls.length - (closed ? 0 : 1);
  const rows = [], marks = [];
  let distance = 0, last;
  for (let i = 0; i < spanCount; i++) {
    marks[i] = rows.length;
    const a = controls[i], b = controls[(i + 1) % controls.length];
    const divisions = i === skipSpan ? 1 : Math.max(2, Math.ceil(a.p.distanceTo(b.p) / 4));
    for (let d = 0; d < divisions; d++) {
      const progress = d / divisions;
      const t = (i + progress) / spanCount;
      const p = curve.getPoint(t);
      if (last) distance += last.distanceTo(p);
      const f = curve.getTangent(t).setY(0).normalize();
      const right = v(f.z, 0, -f.x);
      rows.push({ p, f, right, width: lerp(a.width, b.width, progress), bank: lerp(a.bank, b.bank, progress), s: distance,
        sector: a.sector ?? b.sector, station: i });
      last = p;
    }
  }
  if (closed) distance += last.distanceTo(rows[0].p);
  else {
    marks[spanCount] = rows.length;
    const lastControl = controls.at(-1), p = lastControl.p.clone();
    const f = curve.getTangent(1).setY(0).normalize();
    distance += last.distanceTo(p);
    rows.push({ ...lastControl, p, f, right: v(f.z, 0, -f.x), s: distance, station: spanCount });
  }
  return { rows, marks, distance, closed };
}
const main = makeRoute(anchors, true);
const courses = [
  { name: 'wreck', start: sectorStarts[2], end: sectorStarts[2] + 5, gap: 5, material: m.wood,
    controls: [[-251, 15, 151, 8.25], [-290, 15, 154, 7.15], [-320, 15, 154, 5.2],
      [-339.3, 15, 154, 5.2], [-350, 15, 154, 5.2], [-382, 15, 154, 5.2], [-392.7, 15, 154, 5.2],
      [-424, 15, 154, 5.9], [-471, 15, 153, 6.35], [-508, 14.8, 159, 8.1]] },
  { name: 'rift', start: sectorStarts[3] + 4, end: sectorStarts[3] + 9, gap: 5, material: m.metal,
    controls: [[-129, -95, 483, 7], [-79, -95, 485, 6.1], [-40, -95, 485, 6.1],
      [-8.7, -95, 485, 5.6], [2, -95, 485, 5.6], [37, -95, 485, 5.6], [47.7, -95, 485, 5.6],
      [80, -95, 485, 6.3], [128, -95, 485, 6.3], [210, -95, 486, 6.5], [263, -95, 485, 7.6]] },
].map(branch => {
  const path = makeRoute([anchors[branch.start], ...branch.controls.map(coords => ({ ...anchor(coords), sector: anchors[branch.start].sector })),
    anchors[branch.end]], false, branch.gap);
  const edges = [path.marks[branch.gap], path.marks[branch.gap + 1]];
  const lips = edges.map((i, k) => ({ index: i, p: path.rows[i].p.clone(), sign: k === 0 ? 1 : -1 }));
  for (const { index, p, sign } of lips) {
    const lip = path.rows[index];
    const approach = path.rows[index - sign];
    lip.f.copy(approach.f);
    lip.right.copy(approach.right);
    for (let i = index; i >= 0 && i < path.rows.length; i -= sign) {
      const row = path.rows[i];
      const d = Math.abs(row.p.x - p.x);
      if (d > 6.15) break;
      row.p.y += 0.87 * Math.max(0, 1 - d / 6);
    }
  }
  return { ...branch, ...path, lips };
});

const visualBatches = new Map(), collisionBatches = new Map();
function queue(batches, name, mat, geo) {
  if (!batches.has(name)) batches.set(name, { mat, parts: [] });
  batches.get(name).parts.push(geo.index ? geo.toNonIndexed() : geo);
}
function flush(batches, scene) {
  for (const [name, { mat, parts }] of batches) {
    const merged = mergeGeometries(parts);
    if (!merged) throw new Error(`Inconsistent geometry for ${name}`);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    scene.add(mesh);
  }
}
function quad(batches, name, mat, a, b, c, d, uv = [[0, 0], [1, 0], [0, 1], [1, 1]]) {
  const corners = [a, b, c, d], order = [0, 2, 1, 1, 2, 3];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(order.flatMap(i => corners[i].toArray()), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(order.flatMap(i => uv[i]), 2));
  geo.computeVertexNormals();
  queue(batches, name, mat, geo);
}
function across(row, x = 0, y = 0) {
  return row.p.clone().addScaledVector(row.right, x).add(v(0, y + x * row.bank, 0));
}
function box(mat, at, size, yaw = 0, name = mat.name, tilt = 0) {
  const geo = new THREE.BoxGeometry(...size).rotateZ(tilt).rotateY(yaw).translate(...at.toArray());
  queue(visualBatches, name, mat, geo);
}
function bar(mat, a, b, width, depth = width, name = mat.name) {
  const axis = b.clone().sub(a);
  const rot = new THREE.Quaternion().setFromUnitVectors(up, axis.clone().normalize());
  const geo = new THREE.BoxGeometry(width, axis.length(), depth)
    .applyQuaternion(rot).translate(...a.clone().lerp(b, 0.5).toArray());
  queue(visualBatches, name, mat, geo);
}
function light(color, at, power, range) {
  const lamp = new THREE.PointLight(color, power, range, 2);
  lamp.position.copy(at);
  visual.add(lamp);
}
// nk-trace: NyxKy
function strip(batches, name, mat, a, b, a0, b0, a1, b1, y0, y1) {
  quad(batches, name, mat, across(a, a0, y0), across(a, a1, y1), across(b, b0, y0), across(b, b1, y1),
    [[a0 / 5 + y0 / 5, a.s / 7], [a1 / 5 + y1 / 5, a.s / 7],
      [b0 / 5 + y0 / 5, b.s / 7], [b1 / 5 + y1 / 5, b.s / 7]]);
}

const seaBed = -130;
const safetyZones = [...main.rows, ...courses.flatMap(c => c.rows)];
const joins = courses.flatMap(course => [course.start, course.end].map(index => ({
  p: anchors[index].p, radius: course.name === 'wreck' ? 45 : 35,
})));
const inJoin = a => joins.some(({ p, radius }) => Math.abs(a.p.y - p.y) < 6 && a.p.distanceTo(p) < radius);

function endsAtJunction(path, row, side) {
  if (!inJoin(row)) return false;
  const edge = across(row, (row.width + 0.2) * side);
  const neighbors = path === main ? courses : [main];
  return neighbors.some(other => connectsToDeck(edge, other.rows, 'width', path === main ? 0.2 : 1.28, 1.7));
}

function road(path, name, surf) {
  const segments = path.rows.length - (path.closed ? 0 : 1);
  const ends = path.rows.map(row => [-1, 1].map(side => endsAtJunction(path, row, side)));
  const hasRail = (i, sideIndex) => {
    if (!path.closed && (i < 0 || i >= segments)) return false;
    const start = (i + segments) % segments;
    return start !== path.lips?.[0].index && !ends[start][sideIndex] && !ends[(start + 1) % path.rows.length][sideIndex];
  };
  for (let i = 0; i < segments; i++) {
    if (i === path.lips?.[0].index) continue;
    const next = (i + 1) % path.rows.length;
    const a = path.rows[i], b = path.rows[next];
    const part = `${name}-${a.sector}`;
    const joinsMain = path !== main && (ends[i].some(Boolean) || ends[next].some(Boolean));
    const pavement = joinsMain ? m.road : (surf ?? (a.sector === 3 && a.p.y < -88 ? m.metal : m.road));
    const mesh = `route-${part}-${pavement.name}`;
    strip(visualBatches, mesh, pavement, a, b, -a.width, -b.width, a.width, b.width, 0, 0);
    strip(collisionBatches, `road__${name}`, m.physics, a, b, -a.width, -b.width, a.width, b.width, 0, 0);
    for (const side of [-1, 1]) {
      const aw = a.width * side, bw = b.width * side;
      const railSide = side > 0 ? 1 : 0;
      if (ends[i][railSide] || ends[next][railSide]) continue;
      strip(visualBatches, `deck-${part}`, m.metal, a, b, aw, bw, aw, bw, -1.65, 0);
      strip(visualBatches, `lights-${part}`, surf ? m.aqua : m.amber, a, b,
        aw - 0.42 * side, bw - 0.42 * side, aw - 0.21 * side, bw - 0.21 * side, 0.035, 0.035);
      if (!hasRail(i, railSide)) continue;
      strip(collisionBatches, `guardrail__${name}`, m.physics, a, b, aw, bw, aw, bw, -0.08, 1.16);
      for (const h of [0.39, 1.04]) {
        strip(visualBatches, `rails-${part}`, m.rim, a, b, aw, bw, aw, bw, h - 0.13, h + 0.09);
        strip(visualBatches, `rails-cap-${part}`, m.dark, a, b, aw, bw, aw + side * 0.2, bw + side * 0.2, h + 0.09, h + 0.09);
      }
      if (i % 3 === 0) {
        const yaw = Math.atan2(a.f.x, a.f.z);
        const post = across(a, aw + 0.19 * side, 0.59);
        box(m.dark, post, [0.39, 1.18, 0.39], yaw, `rail-posts-${part}`);
        box(surf ? m.aqua : m.amber, post.clone().addScaledVector(up, 0.47), [0.45, 0.16, 0.44], yaw, `markers-${part}`);
      }
      for (const [row, neighbor] of [[a, i - 1], [b, i + 1]]) {
        if (hasRail(neighbor, railSide)) continue;
        const yaw = Math.atan2(row.f.x, row.f.z);
        const end = across(row, (row.width + 0.17) * side, 0.56);
        box(m.dark, end, [0.45, 1.14, 0.56], yaw, `rail-end-blocks-${part}`);
        box(m.rim, end.clone().addScaledVector(up, 0.58), [0.49, 0.16, 0.61], yaw, `rail-end-caps-${part}`);
        box(surf ? m.aqua : m.amber, end.clone().addScaledVector(up, 0.26), [0.49, 0.21, 0.6], yaw, `rail-end-lamps-${part}`);
      }
    }
  }
}
road(main, 'primary');
for (const course of courses) road(course, course.name, course.material);

function arrows(row, sign, color, name, width = 1.7, span = 1.45, turn = 0) {
  const c = Math.cos(turn), s = Math.sin(turn);
  const p = (x, z) => across(row, c * x + s * z, 0.077).addScaledVector(row.f, sign * (c * z - s * x));
  quad(visualBatches, name, color, p(-width, -span), p(0, span * 0.55), p(-width, -span + 0.59), p(0, span * 0.55 + 0.59));
  quad(visualBatches, name, color, p(0, span * 0.55), p(width, -span), p(0, span * 0.55 + 0.59), p(width, -span + 0.59));
}
function deckPaint(path, row, stencil, color, name, separation) {
  const vertices = [], uvs = [];
  for (let i = 0; i < path.rows.length - (path.closed ? 0 : 1); i++) {
    if (i === path.lips?.[0].index) continue;
    const a = path.rows[i], b = path.rows[(i + 1) % path.rows.length];
    const distance = Math.min(Math.abs(a.s - row.s), Math.abs(b.s - row.s));
    if (distance > 10 && (!path.closed || path.distance - distance > 10)) continue;
    const leftA = across(a, -a.width), rightA = across(a, a.width);
    const leftB = across(b, -b.width), rightB = across(b, b.width);
    for (const triangle of [[leftA, leftB, rightA], [rightA, leftB, rightB]]) {
      const face = clipRoadTriangle(triangle, stencil);
      for (let j = 1; j < face.length - 1; j++) {
        for (const point of [face[0], face[j], face[j + 1]]) {
          vertices.push(point.x, point.y + separation, point.z);
          uvs.push(0, 0);
        }
      }
    }
  }
  if (vertices.length === 0) return;
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  mesh.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  mesh.computeVertexNormals();
  queue(visualBatches, name, color, mesh);
}
const nearest = (path, s) => path.rows.reduce((best, row) => Math.abs(row.s - s) < Math.abs(best.s - s) ? row : best);
const inMain = (sector, index) => main.rows[main.marks[sectorStarts[sector] + index]];
const speedUps = [], jumpPlatforms = [];
function boost(path, row, sign, name, width, direction) {
  const plate = (x, z) => across(row, x).addScaledVector(row.f, z * sign);
  deckPaint(path, row, [plate(-width, -2.6), plate(width, -2.6), plate(width, 2.6), plate(-width, 2.6)],
    m.dark, `${name}-plate`, 0.024);
  for (const offset of [-width * 0.67, 0, width * 0.67]) {
    const arrow = (x, z) => plate(x + offset, z);
    const reach = width * 0.27;
    deckPaint(path, row, [arrow(-reach, -1.45), arrow(0, 0.8), arrow(0, 1.39), arrow(-reach, -0.86)],
      m.aqua, `${name}-arrows`, 0.046);
    deckPaint(path, row, [arrow(0, 0.8), arrow(reach, -1.45), arrow(reach, -0.86), arrow(0, 1.39)],
      m.aqua, `${name}-arrows`, 0.046);
  }
  const f = row.f.clone().multiplyScalar(sign);
  speedUps.push({
    pos: row.p.toArray(), size: [Math.abs(row.right.x) * width * 1.8 + Math.abs(f.x) * 5.2, 1.3,
      Math.abs(row.right.z) * width * 1.8 + Math.abs(f.z) * 5.2], forward: (direction === 'reverse' ? row.f : f).toArray(), direction,
  });
}
for (const sign of [1, -1]) {
  const direction = sign > 0 ? 'forward' : 'reverse';
  for (const [sector, index] of (sign > 0 ? [[0, 2], [1, 15], [2, 6], [4, 6], [5, 3]]
    : [[0, 3], [1, 9], [3, 5], [4, 3], [5, 4]])) {
    const row = inMain(sector, index);
    boost(main, row, sign, `${direction}__boost-${sector}`, 4.5, direction);
  }
  for (const [sector, index] of [[0, 6], [1, 3], [3, 5], [3, 11], [4, 16], [5, 8]]) {
    const bend = inMain(sector, index);
    const before = nearest(main, bend.s - sign * 11), after = nearest(main, bend.s + sign * 14);
    const turn = Math.sign(after.f.clone().sub(before.f).dot(before.right) * sign) * 0.42;
    for (const d of [38, 29, 21, 14]) {
      const row = nearest(main, bend.s - sign * d);
      arrows(row, sign, d > 24 ? m.red : m.white, `${direction}__brake-${sector}-${index}-${d}`,
        Math.min(3.2, row.width - 1), 1.45, d > 24 ? 0 : turn);
      for (const side of [-1, 1]) box(d > 24 ? m.red : m.white, across(row, side * (row.width - 0.65), 0.08),
        [0.18, 0.17, 1.7], Math.atan2(row.f.x, row.f.z), `${direction}__bend-lights-${sector}-${index}-${d}`);
    }
  }
}
for (const course of courses) {
  for (const { index, sign } of course.lips) {
    const row = course.rows[index];
    const approach = nearest(course, row.s - sign * 2.0);
    const launch = { ...row, p: row.p.clone().addScaledVector(row.f, -sign * 1.15) };
    const forward = row.f.clone().multiplyScalar(sign);
    launch.p.y -= 0.15;
    const span = (course.name === 'wreck' ? 4.5 : 4.95) * 2;
    jumpPlatforms.push({
      pos: launch.p.toArray(), forward: forward.toArray(), approachOnly: true,
      size: [Math.abs(forward.x) * 1.45 + Math.abs(row.right.x) * span, 1.3,
        Math.abs(forward.z) * 1.45 + Math.abs(row.right.z) * span],
      hSpeed: course.name === 'wreck' ? 34 : 40,
      vSpeed: course.name === 'wreck' ? 10.7 : 11.6,
    });
    arrows(approach, sign, m.aqua, `jump-${course.name}`, 2.9, 0.72);
    const curtain = v(1, 1, 1);
    curtain.copy(row.p).addScaledVector(up, -1.65);
    const end = { ...row, p: curtain };
    strip(visualBatches, `lip-${course.name}`, m.metal, row, end,
      -row.width, -row.width, row.width, row.width, 0, 0);
    for (const d of [10, 18, 32, 45]) arrows(nearest(course, row.s - sign * d), sign, m.aqua, `jump-guide-${course.name}`, 2.25);
    if (course.name === 'rift') {
      boost(course, nearest(course, row.s - sign * 14), sign,
        `${sign > 0 ? 'forward' : 'reverse'}__rift-boost`, 4.6, sign > 0 ? 'forward' : 'reverse');
    }
  }
}

// Two race-height glass tubes and the observation-station viewing gallery.
const arc = (row, t) => across(row, Math.cos(t) * (row.width + 0.38), 0.65 + Math.sin(t) * 8.4);
for (let i = 0; i < main.rows.length - 1; i++) {
  const a = main.rows[i], b = main.rows[i + 1];
  const zone = a.sector === 0 && a.station < 3 ? 'station' :
    a.sector === 1 && (a.station < sectorStarts[1] + 7 || a.station >= sectorStarts[1] + 10) ? 'reef' : undefined;
  if (!zone) continue;
  for (let side = 0; side < 10; side++) {
    const t0 = side * Math.PI / 10, t1 = (side + 1) * Math.PI / 10;
    const a0 = arc(a, t0), b0 = arc(b, t0);
    quad(visualBatches, `glass-${zone}-${a.station}`, m.glass, a0, arc(a, t1), b0, arc(b, t1));
    if (i % 4 === 0) bar(m.rim, a0, arc(a, t1), zone === 'station' ? 0.48 : 0.27, 0.47, `hull-ribs-${zone}`);
    if (side === 2 || side === 7) bar(zone === 'station' ? m.amber : m.rim, a0, b0, 0.095, 0.1, `roof-rails-${zone}`);
  }
  if (i % 24 === 0) light(zone === 'station' ? 0xffc880 : 0x6ab7eb, across(a, 0, 6.7), 137, 25);
}
for (const s of [28, 118, 228, 342]) {
  const row = nearest(main, s);
  const yaw = Math.atan2(row.f.x, row.f.z);
  for (const side of [-1, 1]) {
    const portAxis = row.right.clone().multiplyScalar(-side);
    const port = across(row, side * (row.width + 1.35), 2.12);
    const band = (depth, radius, length, material, name) => {
      const position = port.clone().addScaledVector(portAxis, depth);
      const mesh = new THREE.CylinderGeometry(radius, radius, length, 18)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, portAxis))
        .translate(...position.toArray());
      queue(visualBatches, name, material, mesh);
    };
    band(-0.2, 1.48, 1.25, m.metal, 'observation-pod-round-housing');
    band(0.52, 1.53, 0.25, m.rim, 'observation-pod-outer-ring');
    band(0.67, 1.21, 0.13, m.dark, 'observation-pod-window-gasket');
    band(0.75, 1.05, 0.055, m.aqua, 'observation-pod-window');
    for (const offset of [-0.62, 0.62]) {
      const anchor = across(row, side * (row.width - 0.26), -1.02).addScaledVector(row.f, offset);
      const leg = port.clone().add(v(0, -0.94, 0)).addScaledVector(row.f, offset);
      bar(m.metal, anchor, leg, 0.42, 0.43, 'observation-pod-braces');
      box(m.amber, leg.clone().addScaledVector(portAxis, 0.22), [0.2, 0.18, 0.36], yaw, 'observation-pod-markers');
    }
  }
}

let seed = 679302;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
function clearStructure(x, z, radius, bottom, top) {
  return !safetyZones.some(row => row.p.y + 8.8 > bottom && row.p.y - 2 < top &&
    Math.hypot(row.p.x - x, row.p.z - z) < row.width + radius + 1.5);
}
function ridge(x, z, bottom, height, radius) {
  if (!clearStructure(x, z, radius, bottom, bottom + height * 1.2)) return;
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
    const factor = 1 + 0.13 * Math.sin(px * 5 + pz * 7 + py * 9 + x);
    p.setXYZ(i, px * radius * factor, (py - 0.08) * height * 0.56, pz * radius * factor);
  }
  geo.rotateY(random() * 6.28).translate(x, bottom + height * 0.54, z);
  geo.computeVertexNormals();
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * radius / 4, uv.getY(i) * height / 7);
  queue(visualBatches, 'abyssal-basalt', m.rock, geo);
}
for (let i = 0; i < main.rows.length; i += 5 + Math.floor(random() * 8)) {
  const row = main.rows[i], side = random() < 0.5 ? -1 : 1;
  const radius = 8 + random() * 32;
  const p = across(row, side * (row.width + radius + 5 + random() * 30));
  const nearReef = row.sector >= 1 && row.sector <= 2;
  const height = Math.max(12, (row.p.y - seaBed) * (nearReef ? 0.60 + random() * 0.30 : 0.76 + random() * 0.29));
  ridge(p.x, p.z, seaBed, height, radius);
}
for (let i = 0; i < main.rows.length; i += 9) {
  const row = main.rows[i];
  const underside = across(row, 0, -1.55);
  if (clearStructure(underside.x, underside.z, 1.9, seaBed, underside.y - 1.1)) {
    bar(m.metal, v(underside.x, seaBed - 0.1, underside.z), underside, 2.2, 2.6, `pylons-${row.sector}`);
  }
}

// Split hull, open cargo passage, and tilted ribs. The actual jump decks remain level across their width.
{
  const wreck = courses[0];
  const hullClear = p => !main.rows.some(row => Math.abs(row.p.y - p.y) < 11 &&
    Math.hypot(row.p.x - p.x, row.p.z - p.z) < row.width + 2.2);
  for (let i = 11; i < wreck.lips[0].index; i += 2) {
    const a = wreck.rows[i], b = wreck.rows[i + 1];
    if (!b) break;
    const beamWidth = a.width + 2.8 + Math.sin(i / 4) * 1.05;
    const edges = [];
    for (const side of [-1, 1]) {
      const hull = (row, level) => across(row, side * (beamWidth + level * (side > 0 ? 3 : 1.8)),
        -3.1 + level * (side > 0 ? 9.35 : 12.2));
      const foot = hull(a, 0), tip = hull(a, 1), afterFoot = hull(b, 0), afterTip = hull(b, 1);
      if (![foot, tip, afterFoot, afterTip].every(hullClear)) continue;
      quad(visualBatches, 'wreck-waterlogged-hull', m.wood, foot, tip, afterFoot, afterTip,
        [[a.s / 5, 0], [a.s / 5, 2], [b.s / 5, 0], [b.s / 5, 2]]);
      bar(m.metal, foot, tip, 0.45, 0.8, 'wreck-exposed-ribs');
      bar(m.rim, tip, afterTip, 0.32, 0.44, 'wreck-exposed-rims');
      const deckEdge = across(a, side * (a.width + 0.18), -1.58);
      if (hullClear(deckEdge)) bar(m.metal, foot, deckEdge, 0.29, 0.38, 'wreck-rib-floor-anchors');
      box(m.amber, hull(a, 0.65), [0.42, 0.36, 0.46], Math.atan2(a.f.x, a.f.z), 'wreck-markers');
      edges.push(tip);
    }
    if (i % 4 === 3 && edges.length === 2) {
      const [left, right] = edges;
      if ([0.2, 0.4, 0.6, 0.8].every(t => hullClear(left.clone().lerp(right, t)))) {
        bar(m.wood, left, right, 0.49, 0.63, 'wreck-anchored-crossbeams');
        for (const joint of edges) box(m.rim, joint, [0.6, 0.56, 0.73], Math.atan2(a.f.x, a.f.z), 'wreck-timber-joints');
      }
    }
  }
  const bow = wreck.rows[12], nose = wreck.rows[7], axis = bow.p.clone().sub(nose.p).normalize();
  for (const side of [-1, 1]) {
    const outer = across(bow, side * (bow.width + 6), 4.9);
    const front = across(nose, side * (nose.width + 3.1), 0.65);
    if (![front, outer].every(hullClear)) continue;
    quad(visualBatches, 'wreck-bow', m.wood, front, outer,
      front.clone().addScaledVector(up, -7.5), outer.clone().addScaledVector(up, -12.9));
    bar(m.rim, front, outer, 0.44, 0.58, 'wreck-bow-edge');
    for (let i = 0; i < 3; i++) {
      const p = front.clone().lerp(outer, (i + 1) * 0.23).addScaledVector(up, -1.65);
      box(m.rim, p, [0.29, 1.05, 1.2], Math.atan2(axis.x, axis.z), 'wreck-bow-porthole-iron');
      box(m.amber, p.clone().addScaledVector(bow.right, -side * 0.18), [0.13, 0.55, 0.62], Math.atan2(axis.x, axis.z), 'wreck-bow-porthole-glow');
    }
  }
  const exit = wreck.rows[wreck.lips[1].index + 5];
  for (const side of [-1, 1]) {
    const rail = across(exit, side * (exit.width + 1.8), -3.5);
    if (hullClear(rail)) box(m.wood, rail, [2.4, 6.2, 12], Math.atan2(exit.f.x, exit.f.z), 'wreck-second-hull', side * 0.18);
  }
}

function coralColony(p, size, variant) {
  for (let j = 0; j < 5; j++) {
    const radial = Math.PI * 2 * j / 5 + random() * 0.6;
    const stalk = p.clone().add(v(Math.cos(radial) * size * 0.45, 0, Math.sin(radial) * size * 0.45));
    const tip = stalk.clone().add(v(Math.cos(radial) * size * 0.62, size * (0.8 + random() * 0.85), Math.sin(radial) * size * 0.62));
    const axis = tip.clone().sub(stalk);
    const geo = new THREE.CylinderGeometry(size * 0.15, size * 0.25, axis.length(), 6, 2)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, axis.clone().normalize()))
      .translate(...stalk.lerp(tip, 0.5).toArray());
    queue(visualBatches, `reef-corals-${variant.name}`, variant, geo);
  }
}
for (let i = main.marks[sectorStarts[1]]; i < main.marks[sectorStarts[3]]; i += 6 + Math.floor(random() * 7)) {
  const row = main.rows[i], side = random() < 0.5 ? -1 : 1;
  const p = across(row, side * (row.width + 5 + random() * 9), -1.35);
  const radius = 1.45 + random() * 2.2;
  if (!clearStructure(p.x, p.z, radius * 1.45, seaBed, p.y + radius * 2)) continue;
  bar(m.rock, v(p.x, seaBed - 0.2, p.z), p, radius * 1.5, radius * 1.48, 'reef-attached-pedestals');
  coralColony(p, radius, random() < 0.72 ? m.coral : m.purple);
  if (random() < 0.37) light(0xeb8b7b, p.clone().addScaledVector(up, 3.8), 170, 54);
}

const vent = v(-81 * planScale, seaBed, 150 * planScale);
for (const [radius, height, color] of [[30, 5, m.rock], [20, 12, m.metal], [9, 18, m.dark]]) {
  const g = new THREE.CylinderGeometry(radius * 0.82, radius, height, 12, 2)
    .translate(vent.x, vent.y + height * 0.5, vent.z);
  queue(visualBatches, `thermal-platform-${color.name}`, color, g);
}
for (const [offset, radius] of [[-94, 11.6], [-78, 8.4], [-59, 5.6]]) {
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, b = (i + 1) / 12 * Math.PI * 2;
    const point = t => v(vent.x + Math.cos(t) * radius, offset, vent.z + Math.sin(t) * radius);
    bar(i % 3 === 0 ? m.amber : m.rim, point(a), point(b), 0.27, 0.38, 'vent-column-guide-rings');
    if (i % 3 === 0) bar(m.dark, point(a), v(vent.x + Math.cos(a) * 3.7, seaBed + 5, vent.z + Math.sin(a) * 3.7),
      0.56, 0.62, 'vent-column-anchor-struts');
  }
}
for (let i = 0; i < 27; i++) {
  const a = random() * Math.PI * 2, spread = 1.2 + i * 0.57;
  const size = 0.54 + random() * 1.65, y = vent.y + 19 + i * 3.1;
  const x = vent.x + Math.cos(a) * spread, z = vent.z + Math.sin(a) * spread;
  if (!clearStructure(x, z, size, y - size, y + size)) continue;
  const g = new THREE.IcosahedronGeometry(size, 1).translate(x, y, z);
  queue(visualBatches, 'thermal-vent-bubbles', m.plume, g);
}
light(0x43c5d6, vent.clone().addScaledVector(up, 24), 236, 122);

for (const [cx, cy, cz, angle, color] of [[-100, 54, 22, 0.6, m.purple], [130, 9, -98, 1.1, m.aqua],
  [-207, 32, 132, 0.3, m.amber], [-28, -39, 93, -0.5, m.aqua], [38, -71, 216, 0.1, m.purple]]) {
  for (let i = 0; i < 17; i++) {
    const at = v(cx + (random() - 0.5) * 27, cy + (random() - 0.5) * 10, cz + (random() - 0.5) * 22);
    if (!clearStructure(at.x, at.z, 1.8, at.y - 0.7, at.y + 0.7)) continue;
    const width = 0.75 + random() * 0.66;
    const fish = new THREE.IcosahedronGeometry(1, 0).scale(width, width * 0.34, width * 0.26)
      .rotateY(angle).translate(...at.toArray());
    queue(visualBatches, `fish-silhouettes-${color.name}`, color, fish);
    const tail = new THREE.ConeGeometry(width * 0.37, width * 0.9, 3)
      .rotateZ(-Math.PI / 2).translate(-width * 0.98, 0, 0).rotateY(angle).translate(...at.toArray());
    queue(visualBatches, `fish-silhouettes-${color.name}`, color, tail);
  }
}

// Pressure tanks and warning barriers take part of a lane, with a clear line around them.
const stunNpcs = [];
for (const [sector, station, side] of [[1, 6, 1], [2, 3, -1], [3, 10, 1], [4, 7, -1], [5, 2, 1]]) {
  const row = inMain(sector, station);
  const base = across(row, side * row.width * 0.62);
  const yaw = Math.atan2(row.f.x, row.f.z);
  box(m.metal, base.clone().addScaledVector(up, 0.05), [2.4, 0.66, 1.44], yaw, 'abyss-roadblock-base');
  for (const offset of [-0.52, 0.52]) {
    const tank = base.clone().addScaledVector(row.right, offset);
    const shell = new THREE.CylinderGeometry(0.47, 0.49, 1.08, 12).translate(tank.x, tank.y + 0.73, tank.z);
    queue(visualBatches, 'abyss-pressure-tanks', m.rim, shell);
    box(m.amber, tank.clone().addScaledVector(up, 1.31), [0.38, 0.22, 0.4], yaw, 'abyss-pressure-tank-caps');
    box(m.dark, tank.clone().addScaledVector(up, 0.66), [0.99, 0.21, 0.96], yaw, 'abyss-pressure-tank-brackets');
  }
  for (const dir of [-1, 1]) {
    const plate = base.clone().addScaledVector(row.f, dir * 0.76);
    box(m.red, plate.clone().addScaledVector(up, 0.41), [1.71, 0.2, 0.08], yaw, 'abyss-pressure-warning');
  }
  stunNpcs.push({ kind: 'barrier', name: `pressure-tanks-${sector}`, pos: base.toArray(), radius: 1.02, height: 1.42 });
}

const finish = main.rows[0];
for (let stripe = 0; stripe < 2; stripe++) {
  for (let lane = 0; lane < 14; lane++) {
    const color = (lane + stripe) % 2 ? m.white : m.dark;
    const a = -finish.width + lane * finish.width / 7;
    const b = a + finish.width / 7;
    const p = (x, z) => across(finish, x, 0.047).addScaledVector(finish.f, z);
    quad(visualBatches, `finish-${color.name}`, color, p(a, stripe * 0.9 - 0.9), p(b, stripe * 0.9 - 0.9),
      p(a, stripe * 0.9), p(b, stripe * 0.9));
  }
}
for (const [batches, name, mat] of [[visualBatches, 'deep-seabed', m.rock], [collisionBatches, 'death__deep-seabed', m.physics]]) {
  quad(batches, name, mat, v(-620, seaBed, -500), v(530, seaBed, -500), v(-620, seaBed, 480), v(530, seaBed, 480),
    [[0, 0], [64, 0], [0, 60], [64, 60]]);
}
flush(visualBatches, visual);
flush(collisionBatches, collision);

const nodes = [], edges = [];
const wraps = (a, b) => (Math.atan2(b.x, b.z) - Math.atan2(a.x, a.z) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
function graphNodes(path, start, end) {
  const ids = path.rows.map((row, i) => {
    if (i === 0 && start !== undefined) return start;
    if (i === path.rows.length - 1 && end !== undefined) return end;
    const prev = path.rows[Math.max(0, i - 2)];
    const next = path.rows[Math.min(path.rows.length - 1, i + 2)];
    const curvature = Math.abs(wraps(prev.f, next.f)) / Math.max(1, next.s - prev.s);
    const speed = curvature > 0.0105 ? clamp(29.5 - (curvature - 0.01) * 300, 17, 28) : null;
    const index = nodes.length;
    nodes.push({ index, x: row.p.x, y: row.p.y, z: row.p.z, lwidth: row.width, rwidth: row.width, maxSpeed: speed });
    return index;
  });
  for (let i = 1; i < ids.length; i++) edges.push([ids[i - 1], ids[i]]);
  if (path.closed) edges.push([ids.at(-1), ids[0]]);
  return ids;
}
const primary = graphNodes(main);
for (const course of courses) graphNodes(course, primary[main.marks[course.start]], primary[main.marks[course.end]]);

const recoverPoints = [], propBoxes = [];
for (const path of [main, ...courses]) {
  path.rows.forEach((row, index) => {
    if (path.lips?.some(({ index: lip }) => Math.abs(row.s - path.rows[lip].s) < 10)) return;
    if (index % 5 === 0) {
      recoverPoints.push({ name: `${path.name ?? 'main'}-${index}`, pos: across(row, 0, 0.1).toArray(), forward: row.f.toArray() });
    }
  });
  for (let s = path.closed ? 75 : 28; s < path.distance - 19; s += path.closed ? 171 : 73) {
    const row = nearest(path, s);
    if (inJoin(row) || path.lips?.some(({ p }) => row.p.distanceTo(p) < 16)) continue;
    for (const x of (row.width > 7 ? [-0.62, -0.22, 0.22, 0.62] : [-0.49, 0, 0.49])) {
      propBoxes.push(across(row, x * row.width, 1.45).toArray());
    }
  }
}
const meta = {
  id: 'abyss', levelId: 1111, name: '深海回廊', laps: 1, totalTime: 1050, bgmId: 10901,
  raceGraph: {
    nodes, edges,
    crossOver: { p1: across(finish, -finish.width).toArray().filter((_, i) => i !== 1),
      p2: across(finish, finish.width).toArray().filter((_, i) => i !== 1) },
    time1: [primary[main.marks[sectorStarts[2]]]], time2: [primary[main.marks[sectorStarts[4]]]],
  },
  waypoints: main.rows.map(row => row.p.toArray()),
  startGrid: [-7.2, -4.32, -1.44, 1.44, 4.32, 7.2].map((x, i) => ({
    slot: String(i), pos: across(finish, x, 0.08).addScaledVector(finish.f, -5.3).toArray(), forward: finish.f.toArray(),
  })),
  propBoxes, recoverPoints, speedUps, jumpPlatforms, bouncePads: [], hazards: [], stunNpcs,
  renderSettings: { ambient: [0.44, 0.56, 0.69], fog: true, fogColor: [0.043, 0.16, 0.24],
    fogDensity: 0.0026, fogStart: 25, fogEnd: 480, skybox: null, backgroundColor: [0.024, 0.105, 0.17] },
};
await exportGlb(out, visual, 'visual.glb', geometryOnly ? undefined : {
  'abyss-rock': 'rock.png', 'abyss-road': 'road.png', 'abyss-metal': 'metal.png',
  'abyss-wood': 'wood.png', 'abyss-coral': 'coral.png',
});
await exportGlb(out, collision, 'collision.glb');
await writeFile(join(out, 'meta.json'), JSON.stringify(meta, (_, value) => typeof value === 'number' ? +value.toFixed(5) : value, 2) + '\n');
console.log(`Abyssal Circuit: ${Math.round(main.distance)} m, ${nodes.length} nodes, ${propBoxes.length} boxes, ${jumpPlatforms.length} directional jumps`);
/*! build-ref:NyxKy */
