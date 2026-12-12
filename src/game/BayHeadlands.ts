import { BayBuilder, disposeBayMesh } from './BayBuilder';
import { landscapePlants, park, trail, village } from './BayPark';
import * as T from 'three';

// One indexed landscape for the terraces and the archipelago. Coast bands share
// vertices around the circumference, so wave-level silhouettes stay watertight.
export function bayHeadlands(lots: number[][], route: T.Vector3[]) {
  const pos: number[] = [],
    colors: number[] = [],
    index: number[] = [];
  const point = (x: number, y: number, z: number, c: T.Color) => {
    pos.push(x, y, z);
    colors.push(c.r, c.g, c.b);
  };
  const connect = (a: number, b: number, c: number, d: number) => index.push(a, b, c, c, b, d);
  const { sin, cos, PI } = Math;
  const smooth = T.MathUtils.smoothstep;
  const hump = (x: number, z: number) => Math.exp(-x * x - z * z);
  // Inland, ease down to a level pad around each lot, including the hotel.
  const count = 104;
  const grove = new T.Group(),
    plants = landscapePlants(grove);
  for (let i = 0; i <= count; i++)
    for (let j = 0; j <= count; j++) {
      const x = -79 + (144 * i) / count,
        z = -73 + (193 * j) / count;
      const edge = Math.min(i, j, count - i, count - j) - 2.5 * (1 + sin(0.22 * x + 0.12 * z));
      let envelope = smooth(edge, 0, 10);
      for (const [a, b] of lots) envelope = Math.min(envelope, smooth(Math.hypot(x - a, z - b), 13, 26));
      for (const p of route) envelope = Math.min(envelope, smooth(Math.hypot(x - p.x, z - p.z), 22, 38));
      const ridge =
        14 * hump((x + 44) / 23, (z - 50) / 30) +
        34 * hump((x + 4) / 34, (z - 4) / 43) +
        20 * hump((x - 21) / 26, (z - 68) / 21);
      const dist = Math.hypot(x + 4, z - 4);
      const u = smooth(dist, 6, 14);
      const y =
        -0.35 +
        envelope *
          ((1 - u) * 36 +
            u * (2 + ridge * (1 + 0.064 * sin(x * 0.32) * cos(z * 0.23)) + 0.7 * sin(x * 0.17 + z * 0.13)));
      const path = smooth(z, 0, 9) * (1 - smooth(Math.abs(trail(z) - x), 1.5, 2.85));
      const color = new T.Color(0x92c83a)
        .lerp(new T.Color(0x318e44), smooth(y, 2, 26))
        .multiplyScalar(
          0.92 + 0.075 * cos(x * 0.23 + z * 0.08) + 0.12 * sin(y * 1.14) + 0.055 * sin(x * 1.4) * cos(z * 0.88),
        )
        .lerp(new T.Color(0xf1c372), path)
        .lerp(new T.Color(0x78b334), 1 - smooth(y, 0.1, 1.7));
      point(x, y, z, color);
      if (i && j) {
        const k = i * (count + 1) + j;
        connect(k, k - 1, k - count - 1, k - count - 2);
      }
    }
  const meadow = park(
    grove,
    (x, z) => {
      const u = ((x + 79) * count) / 144,
        v = ((z + 73) * count) / 193;
      const i = Math.floor(u),
        j = Math.floor(v),
        a = u - i,
        b = v - j;
      const h = (dx: number, dz: number) => pos[3 * ((i + dx) * (count + 1) + j + dz) + 1];
      return a + b <= 1
        ? (1 - a - b) * h(0, 0) + a * h(1, 0) + b * h(0, 1)
        : (a + b - 1) * h(1, 1) + (1 - b) * h(1, 0) + (1 - a) * h(0, 1);
    },
    plants,
    // Bake the shadow into the terrain vertices once, without projecting
    // foreground trees into the sea or adding dynamic shadow casters.
    (x, z, r) => {
      for (
        let i = Math.max(0, Math.floor(((x + 79 - r) * count) / 144));
        i <= Math.min(count, ((x + 79 + r * 1.7) * count) / 144);
        i++
      ) {
        for (
          let j = Math.max(0, Math.floor(((z + 73 - r) * count) / 193));
          j <= Math.min(count, ((z + 73 + r * 1.4) * count) / 193);
          j++
        ) {
          const k = 3 * (i * (count + 1) + j);
          const strength = 1 - smooth(Math.hypot((pos[k] - x - 0.27 * r) * 0.81, pos[k + 2] - z - 0.15 * r), 0, r);
          colors[k] *= 1 - 0.54 * strength;
          colors[k + 1] *= 1 - 0.42 * strength;
          colors[k + 2] *= 1 - 0.2 * strength;
        }
      }
    },
  );
  const houses = new BayBuilder();
  function island(x: number, z: number, r: number, h: number, phase: number, distant: boolean) {
    const settled = !distant && [258, -292, -83, 182].includes(x);
    const steps = distant ? 56 : 48;
    const start = pos.length / 3;
    const bands = distant
      ? [
          [1, -0.04, 0x5979a0],
          [0.89, 0.081, 0x325988],
          [0.71, 0.25, 0x36749e],
          [0.53, 0.54, 0x2d678f],
          [0.38, 0.69, 0x437894],
          [0.19, 0.88, 0x5495a1],
          [0, 1, 0x77a0aa],
        ]
      : [
          [1, -0.048, 0x3bbfba],
          [0.975, 0.001, 0xffd797],
          [0.87, 0.033, 0xffeaad],
          [0.8, 0.048, 0xb37452],
          [0.74, 0.2, 0xd78c5c],
          [0.68, 0.22, 0x995441],
          [0.635, 0.39, 0xde9766],
          [0.65, 0.42, 0x488837],
          [0.59, 0.49, 0x9aca32],
          [0.41, 0.63, 0x389540],
          [0.26, 0.81, 0x188260],
          [0.11, 0.94, 0x5ca831],
          [0, 1, 0x91c351],
        ];
    const tangentX = -Math.sin(phase),
      tangentZ = Math.cos(phase);
    for (let i = 0; i < bands.length; i++) {
      const [radius, v, base] = bands[i];
      for (let j = 0; j < steps; j++) {
        const a = (2 * PI * j) / steps;
        const bays =
          0.11 * sin(3 * a + phase * 7) +
          0.09 * cos(5 * a + phase) +
          0.055 * cos(9 * a + phase * 13) +
          0.03 * sin(a * 15);
        const along = radius * r * (1 + bays) * cos(a) + r * (distant ? 0.59 : 0.26) * v * sin(phase * 27);
        const depth = radius * r * 0.57 * (1 + bays) * sin(a);
        const cuts = 0.34 * sin(3 * a + phase * 9) + 0.21 * cos(6 * a) + 0.11 * sin(11 * a);
        const wave =
          radius * v * (distant ? cuts * 1.6 + 0.39 * cos(9 * a + phase) + 0.21 * sin(18 * a + phase * 11) : cuts);
        const tooth = distant
          ? v *
            Math.min(1, radius * 6) *
            (0.07 * sin(8 * a + phase * 35) + 0.12 * sin(3 * a + phase) + 0.055 * cos(15 * a))
          : 0;
        const y = h * (v + wave + tooth);

        const color = new T.Color(base).multiplyScalar(0.92 + 0.16 * sin(a + phase) + 0.085 * cos(a * 7 + phase));
        const px = x + tangentX * along - tangentZ * depth,
          pz = z + tangentZ * along + tangentX * depth;
        const summit = Math.hypot(
          px - x - r * 0.26 * sin(phase * 27) * tangentX,
          pz - z - r * 0.26 * sin(phase * 27) * tangentZ,
        );
        const surface = settled ? T.MathUtils.lerp(Math.max(y, h - 2.85), y, smooth(summit, 6, 11)) : y;
        point(px, surface, pz, color);
        if (!distant) {
          if (settled && i === bands.length - 1 && j === 0) village(houses, px, y, pz, phase);
          const seed = 0.5 + 0.5 * sin(j * 234.91 + phase * 19 + i * 12.7);
          if (settled && summit > 7.5 && summit <= 10 && i >= 7 && j % 4 === 1)
            plants.place('pine', px, surface, pz, 0.59);
          if (i === 2 && seed > 0.87) plants.place('palm', px, y, pz, 0.55 + 0.54 * seed);
          if (i === 4 && seed > 0.86) plants.place('stone', px, y - 1, pz, 1 + seed * h * 0.09);
          if (i >= 8 && (!settled || summit > 10) && i < 12 && seed > 0.9 && sin(a * 5 + phase * i) > 0.1)
            plants.place(i === 10 ? 'cypress' : 'pine', px, surface, pz, 0.65 + seed * 0.51);
        }

        if (i) {
          const k = start + i * steps,
            next = (j + 1) % steps;
          connect(k + j, k + next, k + j - steps, k + next - steps);
        }
      }
    }
  }
  for (let i = 0; i < 15; i++) {
    const a = (2 * PI * i) / 15 + 0.04 * sin(i * 7);
    island(382 * cos(a), 382 * sin(a), 105 + 33 * cos(i * 7), 40 + 22 * sin(i * 9.2), a, true);
  }
  for (const [x, z, r, h] of [
    [238, -82, 51, 32],
    [258, 36, 32, 14],
    [267, 64, 18, 8],
    [182, 198, 54, 23],
    [83, 292, 49, 32],
    [-124, 277, 49, 22],
    [-292, 123, 36, 14],
    [-257, -22, 69, 34],
    [-235, -146, 47, 19],
    [-83, -252, 54, 29],
    [26, -285, 28, 12],
    [176, -245, 33, 16],
    [221, -196, 36, 24],
  ]) {
    island(x, z, r, h, Math.atan2(z, x), false);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Vertex lighting in linear space keeps beach sand warm and cliff recesses cool.
  const normal = geo.getAttribute('normal'),
    color = geo.getAttribute('color');
  for (let i = 0; i < normal.count; i++) {
    const sun = normal.getX(i) * 0.45 + normal.getY(i) * 0.8 + normal.getZ(i) * 0.33;
    const lum = 0.57 + 0.56 * Math.max(0, sun);
    color.setXYZ(i, color.getX(i) * lum, color.getY(i) * (lum + 0.03), color.getZ(i) * (lum + 0.08) + 0.035);
  }
  const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true }));
  mesh.name = 'Bay headlands';
  const hamlets = houses.mesh('Island hamlets');
  grove.add(mesh, hamlets);
  plants.finish();
  return {
    grove,
    update: meadow.update,
    dispose() {
      disposeBayMesh(hamlets);
      mesh.geometry.dispose();
      mesh.material.dispose();
      plants.dispose();
      meadow.dispose();
    },
  };
}
