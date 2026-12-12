import * as T from 'three';
import { BayBuilder, disposeBayMesh, type Point } from './BayBuilder';

const navy = 0x143457,
  blue = 0x125478,
  teal = 0x0b8195,
  stone = 0xffe6b2,
  white = 0xfff6d5,
  brass = 0xe69025,
  gold = 0xffce53,
  rust = 0xaa482d,
  red = 0xe83e2c;
const { PI, sin, cos } = Math;
const dialHeight = 18.56;

// Construct each elevation in its own (right, up, out) frame. All four
// elevations, the roof and the open belfry share one static mesh.
function facade(b: BayBuilder, angle: number, entry: boolean) {
  const point = (u: number, y: number, d: number): Point => [
    cos(angle) * u + sin(angle) * d,
    y,
    cos(angle) * d - sin(angle) * u,
  ];
  const trim = (c: number, u: number, y: number, d: number, w: number, h: number, t: number, roll = 0) =>
    b.box(c, point(u, y, d), [w, h, t], angle, roll);
  const disk = (color: number, r: number, d: number, depth: number) =>
    b.rod(color, point(0, dialHeight, d), point(0, dialHeight, d + depth), r, r, 64);
  // Shadow lines under the eaves and ledges are baked for the unlit course.
  for (const h of [5.24, 13.43, 22.69]) trim(rust, 0, h - 0.21, 5.01, 9.78, 0.44, 0.03);
  for (const side of [-1, 1]) {
    const u = 4.62 * side;
    trim(0xcb6140, u - side * 0.39, 11.46, 5.035, 0.25, 22.76, 0.08);
  }
  // Recessed arch with radial glazing, keystone and a bevelled limestone surround.
  function arch(u: number, bottom: number, spring: number, r: number, door = false) {
    const h = spring - bottom;
    const arc = (a: number, radius: number, d: number): Point =>
      point(u + radius * cos(a), spring + radius * sin(a), d);
    const border = door ? 0.32 : 0.21;
    trim(0xa0452e, u, bottom + h * 0.5, 5.04, r * 2 + border * 2 + 0.23, h + 0.15, 0.1);
    trim(navy, u, bottom + h * 0.5, 5.12, r * 2, h, 0.14);
    const slices = 16;
    for (let j = 0; j < slices; j++) {
      const a = (j * PI) / slices,
        c = ((j + 1) * PI) / slices;
      const center = point(u, spring, 5.17);
      b.panel(0x15486a, center, arc(a, r, 5.17), arc(c, r, 5.17), center);
      b.panel(
        j % 4 === 0 ? white : stone,
        arc(a, r, 5.28),
        arc(a, r + border, 5.28),
        arc(c, r + border, 5.28),
        arc(c, r, 5.28),
      );
      b.panel(
        0xb87550,
        arc(a, r + border, 5.04),
        arc(a, r + border, 5.28),
        arc(c, r + border, 5.28),
        arc(c, r + border, 5.04),
      );
      if (j % 4 === 0 && j) b.rod(stone, point(u, spring, 5.22), arc(a, r, 5.22), 0.045);
    }
    trim(white, u, spring + r + border * 0.47, 5.32, border * 1.77, border * 1.74, 0.22);
    for (const side of [-1, 1]) {
      trim(stone, u + side * (r + border / 2), spring - h * 0.5, 5.21, border, h + 0.09, 0.23);
      const x = u + side * r * 0.47;
      if (door) {
        trim(teal, x, bottom + h / 2, 5.22, r * 0.89, h - 0.1, 0.1);
        for (const k of [0.26, 0.72]) {
          trim(blue, x, bottom + h * k, 5.28, r * 0.66, h * 0.36, 0.08);
          trim(0x187d8d, x, bottom + h * k, 5.33, r * 0.53, h * 0.28, 0.05);
        }
        b.oval(gold, point(u + side * 0.19, bottom + h * 0.46, 5.42), [0.19, 0.19, 0.19]);
      } else {
        trim(0x217aa5, x, bottom + h * 0.46, 5.2, r * 0.81, h * 0.84, 0.055);
        trim(0x80d3e2, x, bottom + h * 0.73, 5.237, r * 0.8, h * 0.28, 0.02);
        trim(0xc0f4fc, x, bottom + h * 0.55, 5.26, 0.092, h * 0.53, 0.02, -0.35);
      }
    }
    trim(white, u, spring, 5.29, 2 * r + 0.1, 0.102, 0.115);
    if (!door) {
      trim(stone, u, bottom + h * 0.5, 5.27, 0.1, h, 0.09);
      trim(stone, u, bottom + h * 0.52, 5.28, 2 * r, 0.096, 0.11);
    }
    trim(white, u, bottom, 5.22, 2 * r + border * 3, 0.19, 0.57);
  }
  if (entry) {
    arch(0, 0.39, 3.04, 1.48, true);
    for (const side of [-1, 1]) {
      const x = side * 3.01;
      arch(x, 0.94, 3.1, 0.61);
      // Brass wall lamps flanking the entrance.
      trim(navy, x, 3.97, 5.58, 0.11, 0.11, 1.09);
      const [lx, , lz] = point(x, 0, 6.03);
      b.post(navy, lx, 3.46, lz, 0.54, 0.07);
      b.post(0xffde74, lx, 2.77, lz, 0.67, 0.205, 0.29, 6);
      b.post(blue, lx, 3.44, lz, 0.26, 0.38, 0.07, 6);
      b.post(navy, lx, 2.65, lz, 0.16, 0.17, 0.29, 6);
    }
  } else {
    for (const x of [-2.46, 0, 2.46]) arch(x, 0.92, 3.16, 0.85);
  }
  // Upper loggia, with fanlights and flower boxes facing the promenade.
  for (const u of [-1.77, 1.77]) {
    arch(u, 6.82, 10.88, 1.11);
    for (const side of [-1, 1]) {
      const x = u + side * 1.62;
      if (Math.abs(x) < 0.5) continue;
      trim(navy, x, 8.85, 5.14, 0.55, 4.11, 0.18);
      for (let j = 0; j < 10; j++) trim(teal, x, 7.11 + j * 0.38, 5.25, 0.45, 0.27, 0.12);
    }
    trim(0x893b28, u, 6.94, 5.53, 2.47, 0.53, 0.74);
    trim(0xdb6337, u, 7.11, 5.58, 2.63, 0.19, 0.85);
    for (let j = -3; j <= 3; j++) {
      const x = u + j * 0.34;
      b.oval(j % 2 ? 0x478c36 : 0x84b735, point(x, 7.33 + 0.058 * sin(j * 3), 5.65), [0.55, 0.47, 0.68], angle);
      b.oval(
        [0xff6470, 0xffd340, white, red][(j + 4) % 4],
        point(x, 7.55 + 0.09 * cos(j * 2), 5.8),
        [0.26, 0.26, 0.26],
      );
    }
  }
  // Balustrade and brackets.
  trim(0xb97047, 0, 5.73, 5.78, 8.55, 0.26, 1.69);
  trim(stone, 0, 5.93, 5.78, 8.7, 0.19, 1.81);
  for (let k = -8; k <= 8; k++) trim(blue, k * 0.5, 6.51, 6.54, k % 4 ? 0.067 : 0.154, 1.12, 0.1);
  trim(navy, 0, 7.04, 6.54, 8.25, 0.15, 0.19);
  trim(gold, 0, 7.13, 6.54, 8.22, 0.056, 0.19);
  for (const side of [-1, 1]) {
    const x = 4 * side;
    trim(navy, x, 7.04, 5.8, 0.15, 0.15, 1.49);
    b.oval(gold, point(x, 7.21, 6.54), [0.28, 0.28, 0.28]);
    for (const k of [1.32, 3.78])
      b.rod(stone, point(k * side, 4.51, 5.08), point(k * side, 5.7, 6.42), 0.19, 0.26, 6);
  }
  for (let k = -4; k <= 4; k++) trim(stone, k * 0.94, 13.17, 5.23, 0.32, 0.49, 0.5);
  // Enamel dial with alternating minute marks, raised brass bezel and compass accents.
  disk(0x813e26, 4.03, 4.98, 0.24);
  disk(brass, 3.9, 5.21, 0.17);
  disk(gold, 3.77, 5.37, 0.09);
  disk(navy, 3.61, 5.45, 0.12);
  disk(white, 3.19, 5.56, 0.06);
  // The compass rose echoes the small pennants on the quay.
  for (let i = 0; i < 8; i++) {
    const a = (PI * i) / 4;
    const rose = (u: number, v: number) =>
      point(u * cos(a) + v * sin(a), dialHeight + v * cos(a) - u * sin(a), 5.63);
    const tip = rose(0, i % 2 ? 1.04 : 1.55);
    b.panel(0xf5dba4, rose(-0.21, 0.38), tip, rose(0, 0.39), rose(0, 0.1));
    b.panel(0xefd195, rose(0.21, 0.38), tip, rose(0, 0.39), rose(0, 0.1));
  }
  for (let i = 0; i < 60; i++) {
    const a = (i * PI) / 30,
      major = i % 5 === 0,
      cardinal = i % 15 === 0;
    const r = major ? 2.74 : 2.96;
    trim(
      navy,
      r * sin(a),
      dialHeight + r * cos(a),
      5.65,
      cardinal ? 0.22 : major ? 0.16 : 0.054,
      cardinal ? 0.7 : major ? 0.48 : 0.16,
      0.068,
      -a,
    );
    if (major) trim(gold, 3.39 * sin(a), dialHeight + 3.39 * cos(a), 5.62, 0.17, 0.17, 0.09, PI / 4 - a);
  }
  for (const s of [-1, 1])
    for (const v of [-1, 1]) {
      trim(stone, s * 3.57, dialHeight + v * 3.47, 5.16, 0.64, 0.64, 0.23, PI / 4);
      trim(teal, s * 3.57, dialHeight + v * 3.47, 5.32, 0.37, 0.37, 0.11, PI / 4);
    }
  disk(red, 0.31, 5.61, 0.45);
  disk(gold, 0.145, 6.05, 0.07);
}

function belfry(b: BayBuilder) {
  // Overlapping slate courses with a shallow flared skirt and brass hip caps.
  function hip(y: number, h: number, bottom: number, top: number, rows: number) {
    const corners = (k: number, r: number, height: number): Point =>
      [
        [r, height, r],
        [r, height, -r],
        [-r, height, -r],
        [-r, height, r],
      ][k % 4] as Point;
    const radius = (t: number) => top + (bottom - top) * (1 - t) ** 1.25;
    for (let k = 0; k < 4; k++) {
      const shade = [1.06, 1.13, 0.77, 0.86][k];
      for (let i = 0; i < rows; i++) {
        const y0 = y + (h * i) / rows,
          y1 = y + (h * (i + 1)) / rows;
        const r0 = radius(i / rows) + 0.08,
          r1 = radius((i + 1) / rows);
        const a = corners(k, r0, y0),
          d = corners(k + 1, r0, y0),
          e = corners(k, r1, y1),
          f = corners(k + 1, r1, y1);
        b.panel(i % 2 ? 0x137692 : 0x176889, a, d, f, e, shade);
        b.panel(navy, a, d, corners(k + 1, r0, y0 - 0.09), corners(k, r0, y0 - 0.09), shade);
        b.rod(gold, a, e, 0.082, 0.08, 6);
      }
    }
  }
  hip(23.53, 4.91, 6.41, 1.49, 8);
  b.box(navy, [0, 28.46, 0], [3.57, 0.35, 3.57]);
  b.box(brass, [0, 28.72, 0], [3.26, 0.17, 3.26]);
  for (const x of [-1.21, 1.21])
    for (const z of [-1.21, 1.21]) {
      b.post(stone, x, 28.72, z, 2.1, 0.173, 0.153, 8);
      b.post(white, x, 28.77, z, 0.28, 0.248);
    }
  b.post(brass, 0, 29.24, 0, 0.92, 0.79, 0.43);
  b.post(gold, 0, 29.22, 0, 0.23, 0.94, 0.76);
  b.post(navy, 0, 30.05, 0, 0.72, 0.093);
  b.oval(brass, [0, 29.15, 0], [0.4, 0.4, 0.4]);
  b.box(navy, [0, 30.76, 0], [3.72, 0.23, 3.72]);
  hip(30.85, 1.71, 1.88, 0.17, 3);
  b.post(brass, 0, 32.5, 0, 1.52, 0.083);
  b.oval(gold, [0, 32.68, 0], [0.58, 0.58, 0.58]);
  b.panel(red, [0, 34, 0], [1.3, 34.19, 0.25], [1.3, 33.23, 0.25], [0, 33.04, 0]);
  b.panel(red, [1.3, 34.19, 0.25], [2.67, 33.62, 0], [2.67, 33.62, 0], [1.3, 33.23, 0.25]);
}
export function marketClock(mirrored: boolean) {
  const b = new BayBuilder(true);
  b.box(0xe88758, [0, 11, 0], [10, 25, 10]);
  for (const [h, w, t, c] of [
    [-0.36, 11.4, 1.3, 0xba774a],
    [0.36, 10.8, 0.26, stone],
    [5.3, 10.86, 0.42, stone],
    [5.56, 11, 0.16, white],
    [13.62, 11.25, 0.47, stone],
    [13.94, 11.57, 0.18, white],
    [14.13, 10.6, 0.21, brass],
    [22.87, 10.94, 0.39, stone],
    [23.16, 11.69, 0.23, white],
    [23.37, 12.79, 0.21, navy],
  ]) {
    b.box(c, [0, h, 0], [w, t, w]);
  }
  // Each quoin wraps both faces, so there is no seam along the diagonal.
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      b.box(0xf6c48c, [4.74 * x, 11.46, 4.74 * z], [0.91, 22.83, 0.91]);
      for (let i = 0; i < 22; i++) {
        const size = i % 2 ? 1.12 : 0.9;
        const offset = 5.34 - size / 2;
        b.box(i % 3 === 0 ? white : stone, [offset * x, 0.63 + i * 1.03, offset * z], [size, 0.96, size]);
      }
    }
  for (let k = 0; k < 4; k++) facade(b, (k * PI) / 2, k === 2);
  belfry(b);
  const tower = b.mesh('Bay market clock');
  // One instance per face of each hand. Local positive Z is out of the dial.
  // Keep the hands clockwise in mirrored races as well.
  const hands = [1.84, 2.57, 2.79].map((length, i) => {
    const hand = new BayBuilder(),
      width = [0.29, 0.19, 0.076][i];
    hand.box(i === 2 ? red : navy, [0, length * 0.4, 0], [width, length * 0.98, 0.05]);
    if (i === 2) hand.oval(red, [0, -0.46, 0], [0.23, 0.32, 0.052]);
    else hand.box(navy, [0, length * 0.86, 0], [width * 1.22, width * 1.22, 0.052], 0, PI / 4);
    const src = hand.mesh('Clock hand');
    const batch = new T.InstancedMesh(src.geometry, src.material, 4);
    batch.name = ['Market hours', 'Market minutes', 'Market seconds'][i];
    // Rotation changes the extents of the pointers. Bound the complete sweep.
    batch.boundingSphere = new T.Sphere(new T.Vector3(0, dialHeight, 0), 7);
    tower.add(batch);
    return batch;
  });
  const mounts = Array.from({ length: 4 }, (_, i) => new T.Matrix4().makeRotationY((i * PI) / 2));
  const roll = new T.Matrix4(),
    pose = new T.Matrix4();
  const periods = [43200, 3600, 60];
  let last = -1;
  function update(t: number) {
    const seconds = Math.floor(t);
    if (seconds === last) return;
    last = seconds;
    // Start near 10:10 so the hands are legible at the first approach.
    const time = 10 * 3600 + 10 * 60 + 32 + seconds;
    for (let i = 0; i < 3; i++) {
      roll
        .makeRotationZ(((mirrored ? 1 : -1) * 2 * PI * (time % periods[i])) / periods[i])
        .setPosition(0, dialHeight, 5.73 + i * 0.07);
      for (let k = 0; k < 4; k++) hands[i].setMatrixAt(k, pose.multiplyMatrices(mounts[k], roll));
      hands[i].instanceMatrix.needsUpdate = true;
    }
  }
  return {
    tower,
    update,
    dispose() {
      disposeBayMesh(tower);
      // BayIII releases all instance buffers when it removes the world.
      hands.forEach(disposeBayMesh);
    },
  };
}
