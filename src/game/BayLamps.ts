import * as T from 'three';
import { BayBuilder, disposeBayMesh, type Point } from './BayBuilder';
export function bayLamps(posts: T.Vector3[]) {
  const b = new BayBuilder(),
    brass = 0xffb534,
    navy = 0x14395b,
    sea = 0x16739b,
    cream = 0xfff0cf;
  const ring = (y: number, h: number, r: number, r2: number, c: number, n = 10) => b.post(c, 0, y, 0, h, r, r2, n);
  ring(0, 1.22, 0.247, 0.208, navy);
  ring(1.18, 0.18, 0.22, 0.123, brass);
  ring(1.32, 2.38, 0.123, 0.093, sea);
  for (const h of [0.16, 0.84, 1.09, 2.1, 3.39, 3.57])
    ring(h, 0.072, h < 1.2 ? 0.25 : 0.151, h < 1.2 ? 0.25 : 0.151, brass);
  ring(3.66, 0.35, 0.13, 0.46, navy, 8);
  ring(4, 0.07, 0.49, 0.5, brass, 8);
  ring(4.07, 0.1, 0.51, 0.39, sea, 8);
  ring(4.16, 0.83, 0.337, 0.426, 0xffdf82, 8);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const at = (d: number, h: number): Point => [d * Math.sin(a), h, d * Math.cos(a)];
    b.rod(navy, at(0.36, 4.14), at(0.46, 5.04), 0.038);
    b.rod(brass, at(0.37, 4.34), at(0.44, 4.8), 0.042);
    const mid = a + Math.PI / 8;
    b.rod(
      0xfff9cd,
      [0.32 * Math.sin(mid), 4.27, 0.32 * Math.cos(mid)],
      [0.38 * Math.sin(mid), 4.91, 0.38 * Math.cos(mid)],
      0.045,
      0.07,
    );
    b.rod(brass, at(0.637, 5.12), at(0.18, 5.49), 0.022);
  }
  ring(4.94, 0.127, 0.48, 0.54, navy, 8);
  ring(5.06, 0.08, 0.644, 0.644, brass, 8);
  ring(5.14, 0.36, 0.63, 0.183, sea, 8);
  ring(5.49, 0.18, 0.21, 0.115, navy);
  b.oval(brass, [0, 5.72, 0], [0.28, 0.28, 0.28]);
  // Enamel harbour pennant, with a bright compass rose on both faces.
  b.rod(navy, [0, 3.35, 0], [1.23, 3.35, 0], 0.062);
  b.rod(brass, [0, 3.56, 0], [1, 3.36, 0], 0.036);
  b.oval(brass, [1.26, 3.35, 0], [0.18, 0.18, 0.18]);
  for (const x of [0.32, 1]) b.post(brass, x, 3.14, 0, 0.24, 0.048);
  for (const [w, y, c, z] of [
    [0.91, 2.04, cream, 0],
    [0.82, 2.11, 0xd53524, 0.01],
  ]) {
    for (const side of z === 0 ? [1] : [-1, 1]) {
      const p = (u: number, v: number): Point => [0.66 + u * w, v, side * z];
      b.panel(c, p(-0.5, 3.2), p(0.5, 3.2), p(0.5, y), p(-0.5, y));
      b.panel(c, p(-0.5, y), p(0.5, y), p(0, y - 0.2), p(0, y - 0.2));
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const p = (u: number, v: number): Point => [
        0.66 + u * Math.cos(a) - v * Math.sin(a),
        2.64 + u * Math.sin(a) + v * Math.cos(a),
        0.024 * s,
      ];
      b.panel(i % 2 ? brass : cream, p(0, 0), p(0.07, -0.068), p(i % 2 ? 0.215 : 0.38, 0), p(0.07, 0.068));
    }
    b.oval(navy, [0.66, 2.64, 0.034 * s], [0.18, 0.18, 0.022]);
    b.oval(brass, [0.66, 2.64, 0.046 * s], [0.12, 0.12, 0.02]);
  }
  const src = b.mesh('Lantern');
  const lamps = new T.InstancedMesh(src.geometry, src.material, Math.ceil(posts.length / 9));
  lamps.name = 'Harbour lights';
  lamps.count = 0;
  const transform = new T.Matrix4();
  return {
    lamps,
    add(x: number, y: number, z: number) {
      const yaw = Math.atan2(-x, z - 20);
      lamps.setMatrixAt(lamps.count++, transform.makeRotationY(yaw).setPosition(x, y, z));
    },
    dispose: () => disposeBayMesh(src),
  };
}
