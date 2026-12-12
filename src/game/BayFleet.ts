import { BayBuilder, type Point } from './BayBuilder';
const navy = 0x143751,
  cream = 0xfff4ce,
  wood = 0xb66028,
  red = 0xe83e28,
  gold = 0xffc42f,
  sky = 0x73ddfc;
type Vessel = 'sloop' | 'ferry' | 'schooner' | 'tug' | 'launch';
export const fleet: [number, number, number, Vessel, number, number][] = [
  [169, 12, 1, 'sloop', red, -1.02],
  [192, -51, 1.55, 'ferry', 0x1ea4bb, -1.22],
  [-199, 80, 0.92, 'schooner', 0xffb52c, 1.41],
  [-220, 31, 1.28, 'tug', 0xe33c1c, 0.89],
  [171, 97, 0.8, 'launch', 0xfaaa19, -1.56],
];
export function vessel(kind: Vessel, paint: number) {
  const b = new BayBuilder();
  const motor = kind === 'ferry' || kind === 'tug',
    low = kind === 'launch';
  const deck = motor ? 2.16 : low ? 1.12 : 1.55;
  const beam = motor ? 2.43 : low ? 1.61 : 2;
  // Sweep a flared hull through sections from the transom to the bow.
  const frame = (i: number, u: number, width: number, side: number): Point => {
    const t = i / 14,
      sheer = 0.26 * Math.pow(1 - t, 6) + 0.76 * Math.pow(t, 4);
    return [
      (t - 0.5) * (11.83 + u * 1.5),
      -0.7 + u * (deck + 0.7 + sheer),
      side * width * beam * (0.78 + 0.22 * Math.sin(t * Math.PI) - 0.78 * t ** 4),
    ];
  };
  const bands = [
    [0, 0.51, navy],
    [0.34, 0.83, navy],
    [0.46, 0.92, paint],
    [0.66, 0.97, low ? cream : paint],
    [0.71, 0.98, cream],
    [0.95, 1, wood],
    [1, 1, 0xe6a456],
  ];
  for (let i = 0; i < 14; i++) {
    for (const s of [-1, 1]) {
      for (let j = 1; j < bands.length; j++) {
        const [u, w, c] = bands[j - 1],
          [v, t] = bands[j];
        const p = (n: number, d: number, r: number) => frame(n, d, r, s);
        b.panel(
          c,
          p(i, u, w),
          p(i + 1, u, w),
          p(i + 1, v, t),
          p(i, v, t),
          0.73 + 0.19 * Math.sin(i * 0.22) + 0.04 * s,
        );
        if (i === 0 && s === 1) b.panel(c, p(0, u, w), p(0, u, -w), p(0, v, -t), p(0, v, t), 0.72);
      }
      const edge = (n: number, h: number): Point => {
        const [x, y, z] = frame(n, 1, 1, s);
        return [x, y + h, z];
      };
      b.rod(cream, edge(i, 0), edge(i + 1, 0), 0.071);
      if (!low) {
        b.rod(motor ? cream : navy, edge(i, 0.56), edge(i + 1, 0.56), 0.038);
        if (i % 2 === 0) b.rod(cream, edge(i, 0), edge(i, 0.56), 0.048);
      }
      if (i > 2 && i < 11 && !low && i % 2 === 0) {
        const [x, y, z] = frame(i, 0.819, 1, s);
        b.oval(navy, [x, y, z], [0.47, 0.47, 0.21]);
        b.oval(sky, [x, y, z + 0.064 * s], [0.3, 0.3, 0.162]);
      }
    }
    b.panel(
      i % 2 ? 0xd69448 : 0xe9a559,
      frame(i, 1, 1, 1),
      frame(i, 1, 1, -1),
      frame(i + 1, 1, 1, -1),
      frame(i + 1, 1, 1, 1),
    );
  }
  function pennant(x: number, y: number) {
    b.oval(gold, [x, y, 0], [0.38, 0.38, 0.38]);
    b.panel(gold, [x, y, 0], [x - 1.11, y + 0.17, 0.16], [x - 1.14, y - 0.58, 0.19], [x, y - 0.88, 0]);
    b.panel(
      red,
      [x - 1.11, y + 0.17, 0.16],
      [x - 2.12, y, -0.09],
      [x - 2.12, y, -0.09],
      [x - 1.14, y - 0.58, 0.19],
    );
  }
  function cabin(x: number, y: number, w: number, h: number, d: number, c: number) {
    b.box(cream, [x, y + h / 2, 0], [w, h, d]);
    b.box(c, [x, y + h, 0], [w + 0.42, 0.22, d + 0.43]);
    for (const s of [-1, 1]) {
      const n = Math.ceil(w / 1.26);
      for (let i = 0; i < n; i++) {
        const a = x + w * ((i + 0.5) / n - 0.5),
          f = w / n - 0.14;
        b.box(navy, [a, y + h * 0.61, d * 0.5 * s], [f, h * 0.52, 0.094]);
        b.box(sky, [a, y + h * 0.77, (d * 0.5 + 0.05) * s], [f * 0.86, h * 0.104, 0.034]);
      }
      for (const v of [-1, 1])
        b.box(navy, [x + (s * w) / 2, y + h * 0.61, d * 0.215 * v], [0.08, h * 0.53, d * 0.38]);
    }
  }
  function ring(x: number, y: number, z: number, r: number, tire = false) {
    const p = (i: number): Point => [x + r * Math.cos((i * Math.PI) / 6), y + r * Math.sin((i * Math.PI) / 6), z];
    for (let i = 0; i < 12; i++) b.rod(tire ? navy : i % 3 === 0 ? cream : red, p(i), p(i + 1), r * 0.33);
  }
  if (motor) {
    const ferry = kind === 'ferry';
    if (ferry) {
      cabin(-0.57, deck, 9.12, 1.96, 3.54, paint);
      cabin(0.91, deck + 1.98, 5.25, 1.57, 2.77, navy);
    } else {
      cabin(0.95, deck, 4.27, 1.81, 3.27, navy);
      cabin(1.35, deck + 1.84, 3.56, 1.74, 2.75, red);
    }
    const x = ferry ? -2.8 : -2,
      y = ferry ? deck + 2 : deck;
    b.post(navy, x, y, 0, 2.98, 0.83, 0.68);
    b.post(red, x, y + 1.65, 0, 1.07, 0.766, 0.74);
    b.post(cream, x, y + 2, 0, 0.32, 0.78);
    b.post(navy, x, y + 2.7, 0, 0.33, 0.86);
    b.post(wood, 1.72, deck + 3.46, 0, 2.34, 0.075);
    pennant(1.72, deck + 5.8);
    for (const s of [-1, 1]) {
      ring(2.07, deck + 0.8, 1.86 * s, 0.48);
      if (ferry) {
        b.rod(cream, [-5, deck + 2.72, 1.77 * s], [3.82, deck + 2.72, 1.77 * s], 0.048);
        for (let i = 0; i < 10; i++) b.post(cream, i * 0.96 - 5, deck + 1.98, 1.77 * s, 0.74, 0.042);
      } else
        for (const i of [-2, 0, 2]) {
          const [u, h, w] = frame(i + 7, 0.78, 1, s);
          b.rod(navy, [u, h, w], [u, deck + 0.58, w], 0.064);
          ring(u, h, w + 0.13 * s, 0.52, true);
        }
    }
  } else if (low) {
    b.box(cream, [-0.5, deck + 0.24, 0], [7.3, 0.55, 2.99]);
    b.box(sky, [1.34, deck + 1.13, 0], [0.15, 1.61, 2.83], 0, 0.47);
    b.box(navy, [1.6, deck + 0.65, 0], [0.26, 0.14, 3.2]);
    for (const x of [-3.61, 0.95]) for (const s of [-1, 1]) b.post(navy, x, deck, 1.29 * s, 2.6, 0.068);
    for (let i = 0; i < 9; i++)
      b.box(i % 2 ? cream : paint, [-1.39, deck + 2.61, (i - 4) * 0.37], [5.7, 0.25, 0.38]);
    for (const x of [-2.7, -0.7]) b.box(red, [x, deck + 0.91, 0], [0.45, 0.95, 2.47], 0, 0.18);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 9; i++)
        b.oval(i % 2 ? cream : paint, [-3.92 + i * 0.63, deck + 2.42, s * 1.61], [0.64, 0.52, 0.13]);
      ring(-2.61, deck + 0.48, s * 1.51, 0.44);
      b.rod(cream, [2.19, deck + 0.23, s * 1.23], [4.7, deck + 0.72, s * 0.91], 0.062);
    }
    b.post(navy, -5, deck, 0, 2.61, 0.058);
    pennant(-5, deck + 2.61);
  } else {
    const twin = kind === 'schooner';
    cabin(-1.28, deck, 4.24, 1.03, 2.61, paint);
    const rig = (x: number, top: number, w: number, c: number, gaff: boolean) => {
      if (w < 0) {
        b.post(wood, x, deck, 0, top - deck, 0.134, 0.078);
        pennant(x, top);
      }
      const foot = 3.12;
      // Convex panels with a belly in the canvas. Narrow the leech toward the masthead.
      const sail = (u: number, v: number): Point => [
        x + w * u * (1 - v * (gaff ? 0.37 : 1)),
        foot + v * (top - foot - 1 - u * (gaff ? 1.77 : 0)),
        0.72 * Math.sin(Math.PI * u) * (1 - (gaff ? 0.64 : 1) * v),
      ];
      for (let i = 0; i < 8; i++)
        for (let j = 0; j < 10; j++) {
          const u = i / 8,
            v = j / 10;
          let cloth = c;
          if (twin) {
            if (j % 4 === 0) cloth = cream;
          } else if (w > 0) cloth = j < 2 || j === 7 ? paint : cream;
          else cloth = j === 2 || j === 8 ? cream : paint;
          b.panel(
            cloth,
            sail(u, v),
            sail(u + 0.125, v),
            sail(u + 0.125, v + 0.1),
            sail(u, v + 0.1),
            0.83 + 0.24 * Math.cos((i - 3) * 0.51) + 0.047 * (j % 2),
          );
        }
      b.rod(wood, sail(0, 0), sail(1, 0), 0.074);
      if (gaff) b.rod(wood, sail(0, 1), sail(1, 1), 0.067);
      b.rod(navy, sail(1, 1), sail(1, 0), 0.029);
      b.rod(navy, sail(1, 0), [x + w, deck + 0.42, 0], 0.035);
    };
    if (twin) {
      rig(-3, 12, -3.04, 0xea6427, true);
      rig(1, 15, -3.42, paint, true);
      rig(1, 15, 5.23, cream, false);
    } else {
      rig(0.2, 14.01, -5.64, paint, false);
      rig(0.2, 14.01, 6.11, cream, false);
    }
    for (const s of [-1, 1]) ring(-2.44, deck + 0.54, s * 1.72, 0.38);
  }
  return b.mesh('Bay ' + kind);
}
