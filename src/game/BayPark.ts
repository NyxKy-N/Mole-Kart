import * as T from 'three';
import { BayBuilder, disposeBayMesh, type Point } from './BayBuilder';
const { sin, cos, PI } = Math;
export function trail(z: number) {
  return -4 + 15 * sin((z - 4) * 0.068) + 0.14 * (z - 4);
}
function mill() {
  const b = new BayBuilder(),
    cream = 0xffefcb,
    red = 0xe05432,
    wood = 0x763e27,
    sea = 0x135174;
  b.post(cream, 0, -1, 0, 15, 5, 3.35, 20);
  b.post(0xba7040, 0, -1, 0, 2, 5.18, 5, 20);
  b.post(wood, 0, 13.8, 0, 0.7, 4.35, 4.35, 20);
  b.post(red, 0, 14.4, 0, 4.5, 4.48, 0.44, 20);
  b.post(0xf89745, 0, 14.45, 0, 0.42, 4.5, 4.13, 20);
  b.post(wood, 0, 18, 0, 3, 0.12);
  b.oval(0xffbf34, [0, 19, 0], [1, 1, 1]);
  b.panel(red, [0, 21, 0], [3, 20.5, 0], [3.6, 19.5, 0], [0, 19.8, 0]);
  b.post(wood, 0, 6, 0, 0.42, 5.54, 5.54, 20);
  for (let i = 0; i < 16; i++) {
    const a = (i * PI) / 8;
    const at = (d: number, h: number): Point => [d * sin(a), h, d * cos(a)];
    b.post(wood, 5.25 * sin(a), 6.2, 5.25 * cos(a), 1.7, 0.095);
    b.rod(cream, at(5.25, 7.8), [5.25 * sin(a + PI / 8), 7.8, 5.25 * cos(a + PI / 8)], 0.12);
    if (i % 2 === 0) {
      b.rod(wood, at(5.2, 6), at(4.3, 4), 0.15);
      b.box(sea, at(3.84, 9.3), [1.32, 2.1, 0.41], a);
      b.box(cream, at(4.1, 9.35), [1.36, 0.14, 0.12], a);
      b.box(red, at(4.12, 8.2), [1.88, 0.27, 0.54], a);
      if (i % 4 === 0) b.box(sea, at(4.6, 2.52), [2.15, 3.27, 0.68], a);
    }
  }
  b.rod(wood, [0, 13, 3], [0, 13, 6.6], 0.55);
  const fan = new BayBuilder();
  for (let k = 0; k < 4; k++) {
    const a = (k * PI) / 2;
    const p = (u: number, v: number, z = 0): Point => [u * cos(a) - v * sin(a), v * cos(a) + u * sin(a), z];
    fan.rod(wood, p(0, 0), p(10.6, 0), 0.32, 0.14);
    fan.rod(wood, p(3.4, 2.02), p(10.6, 2.02), 0.085);
    for (let j = 0; j < 7; j++) {
      const u = 3.45 + j * 1.01;
      fan.panel(j === 5 || j === 1 ? red : cream, p(u, 0.1), p(u + 1, 0.1), p(u + 1, 2), p(u, 2));
      fan.rod(wood, p(u, 0, 0.04), p(u, 2.13, 0.04), 0.06);
    }
  }
  fan.oval(red, [0, 0, 0], [2.65, 2.65, 1.3]);
  fan.oval(0xffcc48, [0, 0, 0.55], [1.44, 1.44, 0.68]);
  const base = b.mesh('Hilltop mill'),
    rotor = fan.mesh('Canvas vanes');
  base.add(rotor);
  rotor.position.set(0, 13, 6.7);
  base.rotation.y = 0.36;
  return { base, rotor };
}
function tree(type: 'pine' | 'cypress' | 'palm' | 'stone') {
  const b = new BayBuilder(true);
  if (type === 'stone') {
    b.oval(0xb77b5d, [0, -0.8, 0], [4.4, 4.2, 3.8], 0.4, 0.4);
    b.oval(0xe4ac73, [1.44, -0.45, 0.81], [2.5, 2.52, 2.3], -0.36, -0.4);
    b.oval(0xd08250, [-1.28, -0.73, 0.79], [2.15, 2.3, 1.77], 0, 0.7);
  } else if (type === 'palm') {
    b.rod(0x99512c, [0, -0.8, 0], [0.9, 5, 0], 0.29, 0.135);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4,
        h = 5.5 + (i % 3) * 0.45;
      const p = (u: number, v: number, w: number): Point => [
        0.9 + u * cos(a) - w * sin(a),
        v,
        u * sin(a) + w * cos(a),
      ];
      const c = [0x86c337, 0x358a34, 0x238344][i % 3];
      for (const side of [-1, 1]) {
        const q = p(1.65, h, 0.57 * side);
        b.panel(c, p(0, 5, 0), p(1.62, h + 0.24, 0), q, p(0.51, 5.1, 0.38 * side), side > 0 ? 1 : 0.7);
        b.panel(
          c,
          q,
          p(1.62, h + 0.24, 0),
          p(3.26, h - 1.6, 0),
          p(2.94, h - 0.97, 0.32 * side),
          side > 0 ? 0.89 : 0.68,
        );
      }
    }
  } else if (type === 'cypress') {
    b.post(0x805038, 0, -0.75, 0, 3, 0.27, 0.14, 6);
    b.oval(0x166143, [0, 3.24, 0], [2.47, 5.1, 2.38]);
    b.oval(0x2d8948, [0.12, 4.74, 0], [2, 5.23, 1.91]);
    b.oval(0x61a639, [0.18, 6.12, 0], [1.14, 3.31, 1.26]);
  } else {
    b.post(0x7d4831, 0, -0.7, 0, 4.55, 0.37, 0.14, 6);
    for (let i = 0; i < 4; i++) {
      const x = 1.48 * cos(i * 2.1),
        z = 1.48 * sin(i * 2.1),
        y = 3.56 + i * 0.54;
      b.rod(0x7d4831, [0, 2.15, 0], [x, y, z], 0.17, 0.105, 5);
      b.oval([0x227e46, 0x358738, 0x56a73c, 0x8ac844][i], [x, y, z], [4.32, 2.15, 3.3], i * 0.7);
    }
  }
  return b.mesh(type);
}
export function landscapePlants(grove: T.Group) {
  const templates = { pine: tree('pine'), cypress: tree('cypress'), palm: tree('palm'), stone: tree('stone') };
  const stands = { pine: [], cypress: [], palm: [], stone: [] } as Record<keyof typeof templates, T.Matrix4[]>;
  const tmp = new T.Object3D();
  function place(k: keyof typeof templates, x: number, y: number, z: number, size: number) {
    tmp.position.set(x, y, z);
    tmp.rotation.y = x * 3 + z;
    tmp.scale.set(size, size * (1 + 0.2 * sin(x + z)), size);
    tmp.updateMatrix();
    stands[k].push(tmp.matrix.clone());
  }
  function finish() {
    for (const key of Object.keys(templates) as (keyof typeof templates)[]) {
      const src = templates[key],
        transforms = stands[key];
      if (!transforms.length) continue;
      const batch = new T.InstancedMesh(src.geometry, src.material, transforms.length);
      batch.name = 'Bay ' + key;
      transforms.forEach((m, i) => batch.setMatrixAt(i, m));
      grove.add(batch);
    }
  }
  return {
    place,
    finish,
    dispose() {
      Object.values(templates).forEach(disposeBayMesh);
    },
  };
}
export function park(
  grove: T.Group,
  ground: (x: number, z: number) => number,
  plants: ReturnType<typeof landscapePlants>,
  shade: (x: number, z: number, r: number) => void,
) {
  const { base, rotor } = mill();
  base.position.set(-4, ground(-4, 4), 4);
  grove.add(base);
  shade(-4, 4, 8);
  const b = new BayBuilder();
  // Follow the triangles of the hillside, including the low meadows.
  for (const side of [-1, 1]) {
    let prev: Point | undefined;
    for (let z = 12; z < 119; z += 2.6) {
      const x = trail(z) + side * 3.4,
        y = ground(x, z);
      if (y < 0.1 || (z > 46 && z < 54)) {
        prev = undefined;
        continue;
      }
      b.post(0xf8deaa, x, y - 0.3, z, 1.82, 0.15, 0.13, 6);
      const p: Point = [x, y + 1, z];
      if (prev) b.rod(0xffefc6, prev, p, 0.108);
      prev = p;
    }
  }
  let seed = 939;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 780; i++) {
    const x = -76 + random() * 137,
      z = -70 + random() * 186,
      y = ground(x, z);
    if (y < 0.55 || Math.hypot(x + 4, z - 4) < 10 || (z > 0 && Math.abs(trail(z) - x) < 6)) continue;
    const patch = sin(x * 0.15 + z * 0.088) + cos(z * 0.24 - x * 0.06);
    if (patch > 0.83) {
      const size = 0.61 + random() * 0.82;
      plants.place(i % 3 ? 'pine' : 'cypress', x, y, z, size);
      shade(x, z, size * (i % 3 ? 4.1 : 2.9));
    } else if (patch < -1.14) plants.place('stone', x, y - 0.6, z, 0.7 + random() * 1.45);
  }
  // Strips of flowers contour the foot of the hill.
  for (const [x0, z0, c] of [
    [-45, 80, 0xbc75d6],
    [22, 92, 0xffbb29],
    [-57, 14, 0xff8653],
    [28, 22, 0xffda49],
  ]) {
    for (let k = 0; k < 6; k++) {
      let prev: Point | undefined;
      for (let j = 0; j < 30; j++) {
        const x = x0 + j * 0.93,
          z = z0 + k * 1.76 + 3 * sin(j * 0.12);
        const y = ground(x, z);
        if (y < 0.14 || Math.abs(x - trail(z)) < 5) {
          prev = undefined;
          continue;
        }
        const p: Point = [x, y + 0.32 + random() * 0.26, z];
        if (prev) {
          b.rod(0x42822d, [p[0], y, p[2]], [prev[0], prev[1] - 0.34, prev[2]], 0.78, 0.7, 5);
          b.rod(random() > 0.13 ? c : 0xffe6bc, p, prev, 0.59, 0.54, 6);
        }
        prev = p;
      }
    }
  }
  // A pair of low picnic pergolas between the race and the hills.
  for (const x of [-32, 28]) {
    const z = 111,
      y = ground(x, z);
    if (y < 0.1) continue;
    for (const d of [-3, 3]) {
      for (const f of [-2, 2])
        b.post(0xffecc1, x + d, ground(x + d, z + f) - 0.36, z + f, y + 4.4 - ground(x + d, z + f), 0.19);
      b.box(0x9b5632, [x + d, y + 4, z], [0.34, 0.4, 5.9]);
    }
    for (let i = -6; i <= 6; i++) {
      b.box(i % 2 ? 0xffefc6 : 0xdb4135, [x + i * 0.61, y + 4.4, z], [0.61, 0.3, 5.72]);
      b.oval(i % 2 ? 0xffefc6 : 0xdb4135, [x + i * 0.61, y + 4.2, z + 2.79], [0.62, 0.76, 0.26]);
    }
    for (const d of [-1, 1]) {
      b.box(0x995227, [x, y + 0.8, z + d], [4, 0.3, 0.58]);
      for (const a of [-1.6, 1.6]) b.post(0x784728, x + a, y - 1.5, z + d, 2.23, 0.14);
    }
    b.box(0xecac54, [x, y + 1.4, z], [4.3, 0.24, 1.12]);
    b.post(0x784728, x, y - 0.8, z, 2.18, 0.34);
  }
  const fence = b.mesh('Meadow and split rail');
  grove.add(fence);
  return {
    update(t: number) {
      rotor.rotation.z = 0.58 - t * 0.27;
    },
    dispose() {
      [base, rotor, fence].forEach(disposeBayMesh);
    },
  };
}

// A fishing hamlet with a turquoise cupola on a few headlands.
// Rooflines face the bay. Foundations extend into the terraced rock.
export function village(b: BayBuilder, x: number, y: number, z: number, phase: number) {
  const roof = 0xe55537,
    ivory = 0xffefcb,
    teal = 0x076688;
  const point = (u: number, h: number, w: number): Point => [
    x - sin(phase) * u - cos(phase) * w,
    y + h,
    z + cos(phase) * u - sin(phase) * w,
  ];
  const yaw = -phase - PI / 2;
  for (const [u, w, h] of [
    [-7, 1, 1.3],
    [-3.4, 4, 2.1],
    [0.2, 5.6, 1],
    [4.2, 3.8, 1.5],
    [7.6, 1.1, 0.4],
  ]) {
    b.box(ivory, point(u, h - 7, w), [3.45, 14, 3.36], yaw);
    for (const side of [-1, 1]) {
      b.box(roof, point(u, h + 0.48, w + side * 0.93), [3.84, 0.32, 2.28], yaw, 0, side * 0.48);
      b.box(teal, point(u + side * 0.76, h - 2.71, w + 1.69), [0.47, 0.85, 0.1], yaw);
      b.box(teal, point(u + side * 0.76, h - 0.97, w + 1.69), [0.47, 0.85, 0.1], yaw);
      b.box(teal, point(u + 1.74 * side, h - 0.97, w), [0.1, 1, 0.6], yaw);
    }
  }
  b.box(ivory, point(0, 1.84, 0), [4, 8.48, 4], yaw);
  b.box(teal, point(0, 6.12, 0), [4.46, 0.34, 4.46], yaw);
  b.oval(0x20aed2, point(0, 6.27, 0), [4.36, 4.41, 4.36]);
  for (const side of [-1, 1]) {
    b.box(teal, point(0, 4.56, side * 2), [1.13, 1.89, 0.1], yaw);
    b.box(teal, point(side * 2, 4.56, 0), [0.1, 1.89, 1.13], yaw);
  }
  b.post(0xffc549, x, y + 8.21, z, 1.35, 0.17);
  b.oval(0xffc343, [x, y + 9.54, z], [0.68, 0.74, 0.68]);
}
