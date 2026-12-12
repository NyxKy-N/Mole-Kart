import * as T from 'three';

// Deterministic, repeatable value fields. Four octaves in the red channel,
// independent wave phase and fine detail in green and blue.
export function bayNoise() {
  const size = 256;
  let seed = 501;
  const bytes = new Uint8Array(4 * size * size);
  for (let channel = 0; channel < 3; channel++) {
    const layers = [6, 12, 24, 48].map((n) => {
      const data = Float32Array.from(
        { length: n * n },
        () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296,
      );
      return (x: number, y: number) => {
        const u = (x * n) / size,
          v = (y * n) / size,
          i = Math.floor(u),
          j = Math.floor(v);
        const t = u - i,
          s = v - j,
          a = t * t * (3 - 2 * t),
          b = s * s * (3 - 2 * s);
        const at = (di: number, dj: number) => data[((i + di) % n) + ((j + dj) % n) * n];
        return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
      };
    });
    for (let i = 0; i < size * size; i++) {
      const x = i % size,
        y = Math.floor(i / size);
      bytes[i * 4 + channel] =
        255 * (layers[0](x, y) * 0.52 + layers[1](x, y) * 0.26 + layers[2](x, y) * 0.14 + layers[3](x, y) * 0.08);
      bytes[i * 4 + 3] = 255;
    }
  }
  const map = new T.DataTexture(bytes, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Clustered cumuluses on the skydome. A shared alpha silhouette avoids dark seams between puffs.
export function cloudBelt() {
  const c = document.createElement('canvas');
  c.width = 4096;
  c.height = 640;
  const g = c.getContext('2d')!;
  let seed = 935;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let layer = 0; layer < 2; layer++) {
    const count = layer ? 12 : 18;
    for (let n = 0; n < count; n++) {
      const x = ((n + 0.5) * c.width) / count,
        y = layer ? 330 + rnd() * 185 : 541 + rnd() * 62;
      const r = Math.min((c.width / count) * 0.296, layer ? 52 + 78 * rnd() : 38 + 46 * rnd());
      g.globalAlpha = layer ? 0.96 : 0.63;
      const puff = (u: number, v: number, w: number, h: number) => {
        const grad = g.createLinearGradient(0, v - h, 0, v + h);
        grad.addColorStop(0, '#fffef3');
        grad.addColorStop(0.33, '#f9ffff');
        grad.addColorStop(0.8, '#d0efff');
        grad.addColorStop(1, '#a8d7f6');
        g.fillStyle = grad;
        g.beginPath();
        g.ellipse(u, v, w, h, 0, 0, 2 * Math.PI);
        g.fill();
      };
      for (let j = 0; j < 10; j++) {
        const s = (j / 9 - 0.5) * 2,
          h = r * (0.15 + 0.66 * (1 - s * s)) * (0.62 + rnd() * 0.55);
        puff(x + s * r * 1.14, y - h * 0.85, r * (0.22 + rnd() * 0.24), h);
      }
      puff(x, y, r * 1.53, r * 0.19);
      for (let j = 0; j < 8; j++) {
        const d = r * (0.12 + rnd() * 0.24);
        puff(x + (rnd() - 0.5) * 2.3 * r, y - d * 0.38, d * 1.5, d);
      }
      for (let j = 0; j < 3; j++)
        puff(x + (rnd() - 0.5) * r * 3, y + r * (0.26 + rnd() * 0.12), r * (0.13 + rnd() * 0.4), 2 + rnd() * 2);
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping;
  return tex;
}

// Folded fronds with a separate midrib and overlapping, tapered leaflets.
export function frond() {
  const positions: number[] = [],
    colors: number[] = [];
  const point = (t: number, w: number, light: number) => {
    const width = Math.sin(Math.PI * t) * 1.12 + 0.05;
    positions.push(
      6.6 * t + 0.72 * Math.abs(w) * width,
      t * (6.35 - 8.42 * t) - 0.54 * Math.abs(w) * width,
      w * width,
    );
    colors.push(light * (0.78 + 0.5 * t), light * (0.74 + 0.49 * t), light * (0.77 + 0.22 * t));
  };
  for (let j = 0; j < 18; j++) {
    const t = j / 18,
      u = t + 1 / 18;
    for (const dir of [-1, 1]) {
      const b = dir * (j % 3 === 0 ? 0.89 : 1);
      const light = (dir < 0 ? 0.96 : 1.13) - (j % 3) * 0.07;
      point(t, 0, 1.3);
      point(t, b, light);
      point(u, 0, 1.21);
      point(u, 0, 1.21);
      point(t, b, light);
      point(u - 0.009, b * 0.9, light * 0.77);
      point(t, 0, 1.3);
      point(u - 0.009, b * 0.9, light * 0.77);
      point(u, dir * 0.44, light);
    }
  }
  return colored(positions, colors);
}

function colored(p: number[], c: number[]) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

export function leafyCluster(tuft = false) {
  const pos: number[] = [],
    colors: number[] = [];
  const vertex = (x: number, y: number, z: number, shade: number) => {
    pos.push(x, y, z);
    colors.push(shade * shade, shade, shade * 0.82);
  };
  const n = tuft ? 19 : 76;
  for (let i = 0; i < n; i++) {
    const a = 2.39996 * i,
      h = (i + 0.5) / n,
      r = Math.sqrt(1 - h * h);
    const x = Math.cos(a),
      z = Math.sin(a);
    const w = tuft ? 0.048 : 0.113,
      y = tuft ? 0 : h * 0.36,
      k = tuft ? 0.21 : 0.35;
    const b = r * k,
      v = b + 0.13 + 0.058 * Math.sin(5 * i);
    const l = 0.46 + h * 0.62;
    for (const s of [-1, 1]) {
      vertex(b * x, y - 0.15, b * z, l * 0.48);
      vertex((b + 0.11) * x + s * w * z, y + 0.022, (b + 0.11) * z - s * w * x, l * 0.88);
      vertex(v * x, y + 0.17, v * z, 1.24 * l);
      if (!tuft) {
        vertex(b * x, y - 0.15, b * z, l * 0.5);
        vertex(v * x, y + 0.17, v * z, 1.24 * l);
        vertex(v * x, y + 0.04, v * z, l);
      }
    }
  }
  return colored(pos, colors);
}

// Scalloped citrus foliage. Bake clusters of leaves and cool inner shade into
// one reusable volume, with only the occasional young leaf breaking the edge.
export function citrusCrown() {
  const g = new T.SphereGeometry(0.5, 24, 16);
  const pos = g.getAttribute('position'),
    cols: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const patch = Math.sin(13 * x + 5 * y) * Math.cos(11 * z - 7 * y) + 0.55 * Math.cos(20 * x - 12 * z + 9 * y);
    const size = 1 + 0.088 * patch;
    pos.setXYZ(i, x * size, y * size, z * size);
    const light = 0.76 + 0.65 * y + 0.09 * patch;
    cols.push(light * light, light, 1.05 - light * 0.3);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}
