import * as T from 'three';
import type { TrackMeta } from '../types';

type Point = T.Vector3;
type Band = { xyz: number[]; uv: number[]; tones: number[] };
const band = (): Band => ({ xyz: [], uv: [], tones: [] });

// The render surface and collision shell share every cross section, including the fork.
function quad(b: Band, a: Point, c: Point, d: Point, e: Point, from = 0, to = 1, u = 1, light = 1, right = light) {
  for (const p of [a, c, d, d, c, e]) b.xyz.push(p.x, p.y, p.z);
  b.uv.push(0, from, u, from, 0, to, 0, to, u, from, u, to);
  for (const s of [light, right, light, light, right, right]) b.tones.push(s, s, s);
}

function geometry(b: Band) {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(b.xyz, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(b.uv, 2));
  geo.setAttribute('color', new T.Float32BufferAttribute(b.tones, 3));
  geo.computeVertexNormals();
  return geo;
}

// Deterministic tile atlases with bevel highlights and wear. Mipmaps filter the joints at speed.
function atlas(kind: 'stone' | 'plank' | 'stripe' | 'check') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = kind === 'stone' ? 1024 : 512;
  const g = canvas.getContext('2d')!;
  const n = canvas.width;
  let seed = 298;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  g.fillStyle = kind === 'plank' ? '#573923' : '#8c979b';
  g.fillRect(0, 0, n, n);
  const wood = kind === 'plank';
  const w = n / (wood ? 2 : 6),
    h = n / (wood ? 12 : 10);
  if (kind === 'stripe' || kind === 'check') {
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        g.fillStyle = (j + (kind === 'stripe' ? 0 : i)) % 2 ? '#fff5cf' : kind === 'stripe' ? '#dc4733' : '#152b44';
        g.fillRect((i * n) / 8, (j * n) / 8, n / 8, n / 8);
      }
  } else {
    for (let row = 0; row < Math.round(n / h); row++)
      for (let col = -1; col < Math.round(n / w); col++) {
        const x = w * (col + (row % 2) * 0.5),
          y = row * h,
          v = rand();
        const colors = wood
          ? ['#c2753f', '#e99b58', '#e8a465', '#cb8346']
          : ['#d7cdb5', '#cecebf', '#c4c6bc', '#bfc4bc', '#d5d3c4'];
        const tile = (dy: number, color: string) => {
          g.fillStyle = color;
          g.beginPath();
          g.roundRect(x + 1, y + dy, w - 3, h - 6, wood ? 2 : 9);
          g.fill();
        };
        tile(1, wood ? '#ffcd85' : '#eee8d5');
        tile(4, colors[Math.floor(v * colors.length)]);
        if (wood) {
          for (let l = 0; l < 9; l++) {
            g.fillStyle = 'rgba(102,51,17,.19)';
            g.fillRect(x + rand() * w * 0.65, y + 5 + rand() * (h - 9), rand() * w * 0.35, 1.3);
          }
          for (const k of [0.05, 0.95]) {
            g.fillStyle = '#653a21';
            g.beginPath();
            g.arc(x + k * w, y + h / 2, 2, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
    for (let i = 0; i < 32000; i++) {
      g.fillStyle = rand() < 0.5 ? '#53301b12' : '#ffffff21';
      g.fillRect(rand() * n, rand() * n, rand() * 4, 2);
    }
  }
  const map = new T.CanvasTexture(canvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// An inland terrace follows the inside fork. Its rim sits underneath the road,
// so the shoreline remains closed in bends even where the width changes.
function buildIsland(nodes: TrackMeta['raceGraph']['nodes'], visual: T.Group) {
  const perimeter = [...nodes.slice(0, 42), ...nodes.slice(66), ...nodes.slice(53, 66)];
  const contour = perimeter.map((n) => new T.Vector2(n.x, n.z));
  const indices = T.ShapeUtils.triangulateShape(contour, []);
  const g = new T.BufferGeometry();
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      contour.flatMap((v) => [v.x, -0.14, v.y]),
      3,
    ),
  );
  g.setIndex(indices.flat());
  g.computeVertexNormals();
  const island = new T.Mesh(g, new T.MeshBasicMaterial({ color: 0x78b93e, side: T.DoubleSide }));
  island.name = 'bay-inland';
  visual.add(island);
}

export function createBayCourse(meta: TrackMeta) {
  const visual = new T.Group(),
    collision = new T.Group();
  visual.name = 'Bay III · island';
  collision.name = 'Bay III · boundaries';
  const stone = band(),
    wood = band(),
    shoulders = band(),
    rails = band(),
    trim = band(),
    sides = band();
  const grass = band(),
    sand = band(),
    walls = band(),
    check = band(),
    seaWall = band();
  const nodes = meta.raceGraph.nodes;
  const posts: Point[] = [];
  const joins = new Map<number, Point>();
  const deckSeams: Point[][] = [[], []];
  const path = (ids: number[], loop: boolean) => {
    const pts = ids.map((i) => new T.Vector3(nodes[i].x, nodes[i].y, nodes[i].z));
    const curve = new T.CatmullRomCurve3(pts, loop);
    const count = loop ? ids.length : ids.length - 1;
    const section = (t: number) => {
      const p = curve.getPoint(t / count),
        dir = curve.getTangent(t / count);
      const right = new T.Vector3(-dir.z, 0, dir.x).normalize();
      const at = (d: number, lift = 0) => p.clone().addScaledVector(right, d).addScaledVector(up, lift);
      const index = Math.min(count - 1, Math.floor(t)),
        f = t - index;
      const span = (side: number) => {
        const width = (i: number) => {
          const n = nodes[i];
          if (!loop) return i === 41 || i === 53 ? 6 : 9.6;
          if (i >= 42 && i <= 50) return 6.1;
          // The north hairpin and the market plaza have wide outside lines.
          const outer = side > 0 && ((i >= 14 && i <= 17) || (i >= 31 && i <= 33));
          const plaza = side < 0 && (i === 19 || i === 20);
          const market = side > 0 && (i === 23 || i === 24);
          return Math.max(outer ? 16.25 : plaza || market ? 12.2 : 8.6, (side < 0 ? n.lwidth : n.rwidth) + 0.85);
        };
        return T.MathUtils.lerp(width(ids[index]), width(ids[(index + 1) % ids.length]), f);
      };
      return { p, at, span };
    };
    let a = section(0),
      distance = 0;
    const steps = 8;
    for (let j = 0; j < count * steps; j++) {
      const b = section((j + 1) / steps),
        station = j / steps;
      const pier = loop && station >= 42 && station < 50;
      const end = distance + a.p.distanceTo(b.p);
      const mat = pier ? wood : stone;
      const aa = a.span(-1),
        ab = a.span(1),
        ba = b.span(-1),
        bb = b.span(1);
      const lift = loop ? 0 : 0.018;
      // Span the tapered gap where the two different-width decks meet. Sink
      // the overlapping tips slightly to avoid coplanar faces at the junction.
      for (let k = 0; k < 2; k++) {
        const offset = loop ? (k === 0 ? 42.5 - station : station - 49.5) : k === 0 ? 1 - station : station - 5;
        if (offset < 0 || offset > 0.75) continue;
        const sample = offset * steps;
        const p = a.at(loop ? -aa : ab, lift - 0.038);
        const deck = deckSeams[k];
        if (loop) deck[sample] = p;
        else {
          deck[steps + sample] = p;
          const i = k === 0 ? sample : sample - 1;
          if (i >= 0 && i < 0.75 * steps) {
            quad(shoulders, deck[i], deck[steps + i], deck[i + 1], deck[steps + i + 1], i / 4, (i + 1) / 4, 0.42);
          }
        }
      }
      // Use the same triangle diagonal for picking, driving and rendering.
      const repeats = pier ? 1 : 2;
      quad(mat, a.at(-aa, lift), a.at(ab, lift), b.at(-ba, lift), b.at(bb, lift), distance / 7, end / 7, repeats);
      for (const side of [-1, 1]) {
        const left = side * a.span(side),
          right = side * b.span(side);
        const outer = side > 0;
        // Only interrupt the inner rail where the two decks meet. Keep the
        // landward edge of the shortcut closed even while the decks overlap.
        const opening = loop
          ? !outer && ((station >= 41 && station < 42.5) || (station >= 49.5 && station < 52.625))
          : outer
            ? station < 1 || station >= 5
            : station < 0.125 || station >= 7.125;
        if (opening) continue;
        const widthAt = (t: number) => (loop && t >= 42 && t <= 50 ? 0.4 : 1.55);
        const s = widthAt(station),
          nextWidth = widthAt(station + 1 / steps);
        const ai = a.at(left, lift),
          bi = b.at(right, lift);
        const ao = a.at(left + side * s, lift),
          bo = b.at(right + side * nextWidth, lift);
        if (!loop) {
          // Snap the four branch guardrail ends to the same edge samples as the main loop.
          const join = joins.get((outer ? 1 : -1) * station);
          const next = joins.get((outer ? 1 : -1) * (station + 1 / steps));
          if (join) ao.copy(join);
          if (next) bo.copy(next);
        } else if (!outer) {
          if (station + 1 / steps === 41) joins.set(-0.125, bo);
          if (station === 42.5) joins.set(1, ao);
          if (station + 1 / steps === 49.5) joins.set(5, bo);
          if (station === 52.625) joins.set(-7.125, ao);
        }
        quad(shoulders, ai, ao, bi, bo, distance / 5, end / 5, 0.22, 0.93, 0.62);
        quad(
          trim,
          ai.clone().addScaledVector(up, 0.025),
          a.at(left + side * 0.38, lift + 0.025),
          bi.clone().addScaledVector(up, 0.025),
          b.at(right + side * 0.38, lift + 0.025),
          distance / 13,
          end / 13,
        );
        const A = (h: number) => ao.clone().addScaledVector(up, h),
          B = (h: number) => bo.clone().addScaledVector(up, h);
        quad(walls, A(-0.6), A(3), B(-0.6), B(3));
        if (pier || outer || !loop) {
          quad(rails, A(0.62), A(0.76), B(0.62), B(0.76));
          quad(rails, A(0.26), A(0.33), B(0.26), B(0.33));
          if (j % 2 === 0) posts.push(ao);
        } else {
          quad(seaWall, A(0), A(0.63), B(0), B(0.63), distance / 8, end / 8, 0.13);
          quad(
            rails,
            A(0.62),
            a.at(left + side * (s + 0.42), 0.63),
            B(0.62),
            b.at(right + side * (s + 0.42), 0.63),
          );
        }
        if (pier || !loop) {
          quad(sides, A(0), A(-0.62), B(0), B(-0.62));
        } else if (outer) {
          const slope = (pt: typeof a, w: number, d: number, dy: number) =>
            pt.at(w + (pt === a ? s : nextWidth) + d, dy - pt.p.y);
          const ax = slope(a, left, 7, -0.34),
            bx = slope(b, right, 7, -0.34);
          quad(sand, ao, ax, bo, bx, distance / 7, end / 7, 1, 0.92, 1);
          quad(sand, ax, slope(a, left, 14, -2.4), bx, slope(b, right, 14, -2.4), distance / 7, end / 7);
        } else {
          quad(grass, A(0.59), a.at(left - s - 9, 1.32), B(0.59), b.at(right - s - 9, 1.32), 0, 1, 1, 0.65, 1);
          quad(
            grass,
            a.at(left - s - 9, 1.32),
            a.at(left - s - 17, -2 - a.p.y),
            b.at(right - s - 9, 1.32),
            b.at(right - s - 17, -2 - b.p.y),
          );
        }
      }
      distance = end;
      a = b;
    }
  };
  const up = new T.Vector3(0, 1, 0);
  path(
    Array.from({ length: 66 }, (_, i) => i),
    true,
  );
  path([41, 66, 67, 68, 69, 70, 71, 72, 53], false);
  const surface = (b: Band, name: string, color: number, texture?: T.Texture, bucket?: string) => {
    const g = geometry(b);
    const m = new T.MeshBasicMaterial({
      name,
      color,
      side: T.DoubleSide,
      vertexColors: true,
      map: texture ?? null,
    });
    const mesh = new T.Mesh(g, m);
    mesh.name = name;
    visual.add(mesh);
    if (bucket) solid(g.clone(), bucket);
  };
  const invisible = new T.MeshBasicMaterial({ side: T.DoubleSide });
  function solid(g: T.BufferGeometry, name: string) {
    const mesh = new T.Mesh(g, invisible);
    mesh.name = name;
    collision.add(mesh);
  }
  const stoneMap = atlas('stone');
  surface(stone, 'bay-cobble', 0xffffff, stoneMap, 'road__promenade');
  surface(wood, 'bay-plank', 0xffffff, atlas('plank'), 'road__boardwalk');
  surface(shoulders, 'bay-masonry', 0xead8b8, stoneMap, 'road__shoulder');
  surface(trim, 'bay-curb', 0xffffff, atlas('stripe'));
  surface(seaWall, 'bay-retaining-wall', 0xffc694, stoneMap);
  surface(rails, 'bay-fence', 0xfff0ce);
  surface(sides, 'bay-timber', 0x80472a);
  surface(grass, 'port-grass', 0x8bcc43);
  surface(sand, 'port-sand', 0xffdc98);
  solid(geometry(walls), 'guardrail__quay');
  const stripe = (x: number, z: number) => new T.Vector3(x, 0.534, z);
  quad(check, stripe(97.1, 72.3), stripe(114.1, 72.3), stripe(97.1, 70.5), stripe(114.1, 70.5), 0, 0.375, 3.5);
  surface(check, 'finish-checker', 0xffffff, atlas('check'));
  buildIsland(nodes, visual);
  visual.userData.bayPosts = posts;
  visual.userData.bayRoute = nodes.map((n) => new T.Vector3(n.x, n.y, n.z));
  const water = new T.Mesh(
    new T.PlaneGeometry(2000, 2000),
    new T.MeshBasicMaterial({ name: 'bay-water', color: 0x189ac5 }),
  );
  water.name = 'bay-sea';
  water.rotation.x = -Math.PI / 2;
  water.position.y = -0.55;
  visual.add(water);
  const sky = new T.Mesh(
    new T.SphereGeometry(640, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 dir;
    void main(){dir=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
      fragmentShader: `varying vec3 dir;
    void main(){
      vec3 v=normalize(dir);
      vec3 col=mix(vec3(.74,.96,1.),vec3(.035,.43,.98),smoothstep(-.03,.31,v.y));
      col=mix(col,vec3(.018,.19,.68),smoothstep(.3,.92,v.y));
      float sun=max(0.,dot(v,normalize(vec3(.32,.43,-.86))));
      col+=vec3(1.,.84,.49)*(.5*pow(sun,28.)+1.5*pow(sun,900.));
      gl_FragColor=vec4(col,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  sky.name = 'bay-skydome';
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  visual.add(sky);
  return [{ scene: visual }, { scene: collision }] as const;
}
