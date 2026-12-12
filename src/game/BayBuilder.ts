import * as T from 'three';
export type Point = [number, number, number];
const up = new T.Vector3(0, 1, 0);
// Bake paint, directional light and transforms at course load. One draw per
// rigid model, even for the window frames, rigging and strips of canvas.
export class BayBuilder {
  constructor(private readonly compact = false) {}
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private shapes = new Map<string, T.BufferGeometry>();
  private tint = new T.Color();
  private v = new T.Vector3();
  private n = new T.Vector3();
  private matrix = new T.Matrix4();
  private normal = new T.Matrix3();
  private shape(key: string, create: () => T.BufferGeometry) {
    if (!this.shapes.has(key)) this.shapes.set(key, create());
    return this.shapes.get(key)!;
  }
  private stamp(g: T.BufferGeometry, c: number, center: Point, scale: Point, q: T.Quaternion) {
    this.matrix.compose(new T.Vector3(...center), q, new T.Vector3(...scale));
    this.normal.getNormalMatrix(this.matrix);
    const start = this.positions.length / 3,
      p = g.getAttribute('position'),
      n = g.getAttribute('normal');
    this.tint.set(c);
    for (let i = 0; i < p.count; i++) {
      const v = this.v.fromBufferAttribute(p, i).applyMatrix4(this.matrix);
      const a = this.n.fromBufferAttribute(n, i).applyNormalMatrix(this.normal);
      const light = 0.59 + 0.51 * Math.max(0, 0.39 * a.x + 0.86 * a.y + 0.32 * a.z) + a.y * 0.092;
      this.positions.push(v.x, v.y, v.z);
      this.colors.push(this.tint.r * light, this.tint.g * (light + 0.016), this.tint.b * (light + 0.042) + 0.014);
    }
    const idx = g.index;
    for (let i = 0; i < (idx?.count ?? p.count); i++) this.indices.push(start + (idx ? idx.getX(i) : i));
  }
  box(c: number, p: Point, d: Point, yaw = 0, roll = 0, pitch = 0) {
    this.stamp(
      this.shape('box', () => new T.BoxGeometry()),
      c,
      p,
      d,
      new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, roll, 'YXZ')),
    );
  }
  oval(c: number, p: Point, d: Point, yaw = 0, tilt = 0) {
    this.stamp(
      this.shape('oval', () => (this.compact ? new T.SphereGeometry(0.5, 7, 4) : new T.SphereGeometry(0.5, 10, 6))),
      c,
      p,
      d,
      new T.Quaternion().setFromEuler(new T.Euler(0, yaw, tilt)),
    );
  }
  // The radii are given from the first end to the second.
  rod(c: number, a: Point, b: Point, r: number, tip = r, sides = 7) {
    const dir = new T.Vector3(...b).sub(new T.Vector3(...a)),
      len = dir.length();
    const ratio = tip / r;
    const g = this.shape('rod' + sides + ':' + ratio, () => new T.CylinderGeometry(ratio, 1, 1, sides));
    this.stamp(
      g,
      c,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [r, len, r],
      new T.Quaternion().setFromUnitVectors(up, dir.normalize()),
    );
  }
  post(c: number, x: number, y: number, z: number, h: number, r: number, tip = r, sides = 12) {
    this.rod(c, [x, y, z], [x, y + h, z], r, tip, sides);
  }
  panel(c: number, a: Point, b: Point, d: Point, e: Point, light = 1) {
    const start = this.positions.length / 3;
    this.tint.set(c).multiplyScalar(light);
    for (const p of [a, b, d, e]) {
      this.positions.push(...p);
      this.colors.push(this.tint.r, this.tint.g, this.tint.b);
    }
    this.indices.push(start, start + 1, start + 2, start + 2, start + 3, start);
  }
  mesh(name: string) {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    this.shapes.forEach((g) => g.dispose());
    this.shapes.clear();
    const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
    mesh.name = name;
    return mesh;
  }
}
export function disposeBayMesh(mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>) {
  mesh.geometry.dispose();
  mesh.material.dispose();
}
