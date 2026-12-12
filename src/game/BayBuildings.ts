import * as T from 'three';

type Stamp = (
  g: T.BufferGeometry,
  c: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  rz?: number,
  ry?: number,
) => void;
const fronts = [
  ['#ffd477', '#137d97', 'GELATO', 3],
  ['#95dcc2', '#167067', 'MARINA', 4],
  ['#fa977d', '#b23530', 'BAKERY', 3],
  ['#ffe6c4', '#1563a3', 'BAY HOTEL', 5],
  ['#a4d5ef', '#37468e', 'REGATTA', 3],
  ['#ffb560', '#ac452b', 'CAFE', 2],
  ['#fff6d8', '#2274a0', 'YACHT CLUB', 2],
  ['#acf0e5', '#105778', 'SURF', 1],
] as const;

// A separate architectural elevation per building family. Bake small profiles,
// window reveals and cast shadows into mipmapped walls instead of tiny meshes.
function elevation(style: number) {
  const [lime, trim, sign, levels] = fronts[style];
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = levels * 264 + 64;
  const g = canvas.getContext('2d')!,
    H = canvas.height;
  const box = (color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  const milk = '#fff2ca';
  box(lime, 0, 0, 768, H);
  for (let j = 0; j < H; j += 27) {
    box('#8b493119', 0, j, 768, 1.8);
    for (let i = 0; i < 768; i += 67) box('#81362210', i + (j % 2) * 33, j, 2, 27);
  }
  for (let i = 0; i < H; i += 40)
    for (const x of [0, 768]) {
      const width = i % 80 ? 28 : 41;
      box(milk, x ? 768 - width : 0, i, width, 37);
    }
  for (let f = 0; f < levels; f++) {
    const y = H - (f + 1) * 264;
    box('#72342138', 0, y, 768, 19);
    box(milk, 0, y, 768, 7);
    const count = f === 0 ? 3 : style === 3 ? 4 : style === 2 ? 2 : 3;
    for (let j = 0; j < count; j++) {
      const u = 384 + (j - (count - 1) / 2) * (665 / count),
        w = f === 0 ? 185 : count === 2 ? 178 : count === 4 ? 86 : 111;
      const round = style === 0 || style === 3 || f === 0 ? w * 0.46 : 4;
      g.save();
      g.translate(u, y);
      const frame = (color: string, pad: number, dy = 0) => {
        g.fillStyle = color;
        g.beginPath();
        g.roundRect(-w / 2 + pad, 48 + pad + dy, w - 2 * pad, (f ? 157 : 210) - pad, [round, round, 0, 0]);
        g.fill();
      };
      frame('#79432766', -12, 9);
      frame(milk, -10);
      frame(trim, 0);
      frame('#123254', 7);
      const glass = g.createLinearGradient(0, 40, 0, 208);
      glass.addColorStop(0, '#1c537c');
      glass.addColorStop(0.52, '#63c7e9');
      glass.addColorStop(0.53, '#3787a9');
      glass.addColorStop(1, '#204568');
      g.save();
      g.clip();
      g.fillStyle = glass;
      g.fillRect(-w / 2, 80, w, 116);
      g.rotate(0.53);
      for (const x of [42, 65]) box('#ffffff57', x, 0, x === 42 ? 14 : 6, 210);
      g.restore();
      box(milk, -3, 58, 6, 142);
      box(milk, -w * 0.46, 105, w * 0.92, 6);
      if (f && (style === 1 || style === 2 || style === 5))
        for (const side of [-1, 1]) {
          const x = side * (w / 2 + 22) - 13;
          box(trim, x, 57, 26, 149);
          for (let l = 0; l < 12; l++) box('#ffffff42', x + 3, 64 + l * 11, 20, 3);
        }
      box('#95513062', -w * 0.5 - 15, 211, w + 30, 17);
      box(milk, -w * 0.5 - 18, 201, w + 36, 11);
      if (!f && j === 1) {
        box(trim, -w / 2, 191, w, 73);
        box('#ffd35e', -17, 176, 7, 9);
      } else if (f && (j + f + style) % 3 === 1) {
        box('#b85436', -w * 0.5, 190, w, 16);
        for (let k = 0; k < 14; k++) {
          const x = ((k - 7) * w) / 15;
          box(k % 2 ? '#3e943a' : '#739c15', x, 174 + Math.sin(k) * 6, 12, 22);
          box(k % 3 ? '#ff536b' : '#ffe552', x, 170 + Math.sin(k) * 6, 9, 10);
        }
      }
      g.restore();
    }
  }
  box('#74332e55', 0, 0, 768, 30);
  box(milk, 118, H - 309, 532, 70);
  box(trim, 123, H - 304, 522, 60);
  g.font = '900 48px Georgia';
  g.textAlign = 'center';
  g.fillStyle = milk;
  g.fillText('✦  ' + sign + '  ✦', 384, H - 257);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function bayBuildings(
  part: Stamp,
  cube: T.BufferGeometry,
  roof: T.BufferGeometry,
  mast: T.BufferGeometry,
  ball: T.BufferGeometry,
  skins: Map<T.BufferGeometry, T.Material>,
) {
  const faces = fronts.map((_, i) => {
    const g = new T.BoxGeometry();
    skins.set(g, new T.MeshBasicMaterial({ map: elevation(i) }));
    return g;
  });
  const tile = new T.ConeGeometry(0.72, 1, 4);
  const barrel = new T.CylinderGeometry(0.28, 0.5, 1, 16);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#95665d';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = -32; y <= 512; y += 32)
    for (let x = -32; x < 512; x += 32) {
      const u = x + (y % 64 ? 16 : 0);
      ctx.beginPath();
      ctx.roundRect(u, y, 31, 44, [0, 0, 13, 13]);
      ctx.fillStyle = ['#e4d7c9', '#fff4e0', '#efe3dc'][Math.abs((x + y * 4) / 32) % 3];
      ctx.fill();
    }
  const tiles = new T.CanvasTexture(canvas);
  tiles.colorSpace = T.SRGBColorSpace;
  tiles.anisotropy = 4;
  skins.set(tile, new T.MeshBasicMaterial({ map: tiles }));
  skins.set(barrel, new T.MeshBasicMaterial());
  const cream = 0xffefca,
    dark = 0x203e5e,
    brass = 0xffb52c;
  return (x: number, z: number, base: number, style: number, front = false) => {
    const [, tint, , floors] = fronts[style],
      accent = parseInt(tint.slice(1), 16);
    const w = style === 7 ? 9 : style === 6 ? 14 : front ? 11.8 : 12.4,
      h = floors * (front ? 4.7 : 4.15) + 1,
      top = base + h;
    const c = [0xe96039, 0x21769b, 0xb94531, 0x226391, 0x237984, 0xe27532, 0x226bb6, 0xe96634][style];
    const d = w / 2;
    part(cube, 0xc18964, x, base / 2 - 1.6, z, w + 0.32, base + 3.4, w + 0.32);
    part(faces[style], 0xffffff, x, base + h / 2, z, w, h, w);
    part(cube, 0x853e31, x, top - 0.12, z, w + 0.55, 0.35, w + 0.55);
    part(cube, cream, x, top + 0.19, z, w + 0.95, 0.42, w + 0.95);
    if (style === 6) {
      // The clubhouse has a raised lantern gallery, ship's wheel windows and signal mast.
      part(mast, cream, x, top + 1, z, w * 1.1, 2, w * 1.1);
      part(barrel, c, x, top + 3, z, w * 1.47, 3.2, w * 1.47);
      part(mast, dark, x, top + 5.25, z, 4.9, 2.4, 4.9);
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5;
        part(mast, cream, x + Math.sin(a) * 2.5, top + 5.25, z + Math.cos(a) * 2.5, 0.32, 2.4, 0.32);
      }
      part(roof, c, x, top + 7.25, z, 6.3, 2.7, 6.3, 0, 0.785);
      part(mast, brass, x, top + 9, z, 0.2, 6, 0.2);
      part(cube, 0xfa4938, x + 1.6, top + 11, z, 3.2, 1.3, 0.14);
    } else if (style === 7) {
      // Wide timber veranda and surfboards.
      part(tile, c, x, top + 1.6, z, w + 3, 2.9, w + 3, 0, 0.785);
      for (const sign of [-1, 1]) {
        part(cube, cream, x + sign * 5, top - 0.24, z, 3.9, 0.45, 10);
        for (const t of [-4, 4]) part(mast, accent, x + sign * 6.4, base + 2.35, z + t, 0.27, 4.7, 0.27);
        for (let i = 0; i < 3; i++) {
          const u = z + sign * (4 - i * 0.93);
          part(ball, [0xff7241, 0xffcb29, 0x2cc6d0][i], x + sign * 5.7, base + 1.88, u, 0.3, 4, 0.86, sign * 0.25);
          part(cube, cream, x + sign * 5.86, base + 1.9, u, 0.08, 0.28, 0.8, sign * 0.25);
        }
      }
    } else if (style === 0 || style === 3) {
      // A low parapet, pergola and rooftop observatory.
      for (const s of [-1, 1]) {
        part(cube, cream, x + s * d, top + 0.89, z, 0.41, 1, w);
        part(cube, cream, x, top + 0.89, z + s * d, w, 1, 0.41);
      }
      if (style === 3) {
        part(mast, cream, x, top + 1.6, z, 7, 3, 7);
        part(ball, 0x12a6a4, x, top + 3, z, 7.6, 7.8, 7.6);
        for (let i = 0; i < 9; i++) part(ball, brass, x, top + 3, z, 7.68, 7.88, 0.13, 0, (i * Math.PI) / 9);
        part(mast, brass, x, top + 7.7, z, 0.14, 2, 0.14);
        part(ball, brass, x, top + 7.8, z, 0.8, 0.8, 0.8);
      } else {
        for (let i = -2; i <= 2; i++) part(cube, accent, x, top + 3.7, z + i * 1.72, 10, 0.34, 0.45);
        for (const a of [-4, 4])
          for (const b of [-3.4, 3.4]) part(cube, cream, x + a, top + 2, z + b, 0.4, 3.6, 0.4);
        part(cube, cream, x, top + 3.41, z, 9.5, 0.18, 7.3);
      }
    } else {
      part(
        tile,
        c,
        x,
        top + (style === 4 ? 5.3 : 3.1),
        z,
        w + 1.4,
        style === 4 ? 10.2 : 5.86,
        w + 1.4,
        0,
        Math.PI / 4,
      );
      if (style === 1 || style === 5) {
        part(cube, cream, x - 2, top + 3, z + 2, 1.4, 6, 1.65);
        part(cube, c, x - 2, top + 6, z + 2, 1.88, 0.47, 2);
      }
      if (style === 4) {
        part(mast, brass, x, top + 10, z, 0.17, 4, 0.17);
        part(ball, brass, x, top + 12, z, 0.68, 0.68, 0.68);
      }
    }
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2,
        sin = Math.sin(a),
        cos = Math.cos(a);
      const face = (
        g: T.BufferGeometry,
        color: number,
        u: number,
        y: number,
        b: number,
        W: number,
        H: number,
        D: number,
        r = 0,
      ) => part(g, color, x + b * sin + u * cos, base + y, z + b * cos - u * sin, W, H, D, r, a);
      if (style === 2 || style === 4) {
        face(cube, cream, 0, h + 0.89, d - 0.45, 4.7, 2.1, 1.7);
        face(roof, c, 0, h + 2.9, d - 0.45, 5.55, 2.34, 2.77, 0);
        face(ball, dark, 0, h + 1, d + 0.46, 1.7, 1.7, 0.3);
        face(ball, 0x7ed2e2, 0, h + 1, d + 0.55, 1.32, 1.32, 0.37);
      }
      if (style === 6 || style === 7) {
        if (style === 6) {
          face(cube, cream, 0, 4.7, d + 1.2, w, 0.42, 2.8);
          for (let j = -5; j <= 5; j++) face(mast, accent, j * 1.25, 5.4, d + 2.49, 0.12, 1.36, 0.12);
          face(cube, accent, 0, 6.1, d + 2.49, w, 0.17, 0.17);
          for (const j of [-6, -2, 2, 6]) face(mast, cream, j, 2.3, d + 1.8, 0.4, 4.6, 0.4);
        }
      } else if (style === 1 || style === 3) {
        for (const u of [-5.4, -1.82, 1.82, 5.4]) {
          face(mast, cream, u, 1.99, d + 0.87, 0.56, 4.15, 0.56);
          for (const y of [0.23, 3.67]) face(mast, brass, u, y, d + 0.87, 0.85, 0.39, 0.85);
        }
        face(cube, accent, 0, 3.97, d + 0.65, w, 0.29, 2.47);
      } else
        for (let j = -7; j <= 7; j++) {
          const color = j % 2 ? cream : accent;
          face(cube, color, j * 0.745, 3.51, d + 0.96, 0.75, 0.22, 2.17);
          face(ball, color, j * 0.745, 3.24, d + 1.95, 0.77, 0.82, 0.22);
        }
      for (let f = 1; f < floors; f++)
        if ((style + f) % 2 === 0) {
          const y = ((f + 0.22) * h) / (floors + 0.24),
            width = style === 3 ? 10.7 : 4.85;
          face(cube, cream, 0, y, d + 0.62, width, 0.22, 1.56);
          face(cube, accent, 0, y + 1.09, d + 1.36, width, 0.16, 0.17);
          for (let j = -4; j <= 4; j++) face(cube, accent, width * j * 0.12, y + 0.53, d + 1.36, 0.1, 1, 0.11);
        }
    }
    if (style === 1 || style === 2) {
      const X = x + d - 1.35,
        Z = z + d - 1;
      part(mast, cream, X, top * 0.5, Z, 4.45, top + 1.5, 4.45);
      for (const y of [top + 0.4, top - 3.1, top - 3.37]) part(mast, accent, X, y, Z, 4.87, 0.2, 4.87);
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5;
        part(cube, dark, X + Math.sin(a) * 2.22, top - 1.4, Z + Math.cos(a) * 2.22, 0.84, 2, 0.21, 0, a);
      }
      part(barrel, c, X, top + 2.31, Z, 5.4, 3.32, 5.4);
      part(ball, brass, X, top + 4.18, Z, 1.23, 0.91, 1.23);
    }
    return h;
  };
}
