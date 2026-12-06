import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';

interface TrailPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
  time: number;
}
const MAX_POINTS = 24;
const DURATION = 0.26;

export class ExhaustTrail {
  private readonly positions = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 36), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly colors = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 48), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly uvs = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 24), 2).setUsage(THREE.DynamicDrawUsage);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly points: TrailPoint[] = [];
  private readonly tint = new THREE.Color();
  readonly mesh: THREE.Mesh;

  constructor(parent: THREE.Group, material: THREE.MeshBasicMaterial) {
    this.geometry.setAttribute('position', this.positions);
    this.geometry.setAttribute('color', this.colors);
    this.geometry.setAttribute('uv', this.uvs);
    this.geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  update(kart: KartEntity, elapsed: number, active: boolean): void {
    while (this.points.length && this.points[0].time < elapsed - DURATION) this.points.shift();
    const pos = kart.renderPos;
    const previous = this.points.at(-1);
    if (previous && Math.hypot(pos.x - previous.x, pos.z - previous.z) > 5) this.points.length = 0;
    if (active && (!previous || Math.hypot(pos.x - previous.x, pos.z - previous.z) >= 0.25)) {
      if (this.points.length >= MAX_POINTS) this.points.shift();
      this.points.push({ x: pos.x, y: pos.y, z: pos.z, yaw: kart.renderYaw, time: elapsed });
    }
    const color = kart.invincibleTimer > 0 ? 0xffdb71 : kart.autopilotTimer > 0 ? 0xff9b54 : kart.visual.flameColor ?? 0x48c7ff;
    this.tint.setHex(color);
    let vertex = 0;
    const write = (point: TrailPoint, tail: number, edge: number) => {
      const life = THREE.MathUtils.clamp(1 - (elapsed - point.time) / DURATION, 0, 1);
      const side = tail * 0.43 + edge * (0.075 + (1 - life) * 0.14);
      this.positions.setXYZ(vertex, point.x + Math.cos(point.yaw) * side - Math.sin(point.yaw) * 1.15,
        point.y + 0.43 + (1 - life) * 0.18, point.z - Math.sin(point.yaw) * side - Math.cos(point.yaw) * 1.15);
      this.colors.setXYZW(vertex, this.tint.r, this.tint.g, this.tint.b, life * life);
      this.uvs.setXY(vertex, (edge + 1) * 0.5, 0.5);
      vertex++;
    };
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1], b = this.points[i];
      for (const tail of [-1, 1]) {
        write(a, tail, -1); write(a, tail, 1); write(b, tail, -1);
        write(a, tail, 1); write(b, tail, 1); write(b, tail, -1);
      }
    }
    this.positions.needsUpdate = this.colors.needsUpdate = this.uvs.needsUpdate = true;
    this.geometry.setDrawRange(0, vertex);
  }

  reset(): void {
    this.points.length = 0;
    this.geometry.setDrawRange(0, 0);
  }

  dispose(): void { this.geometry.dispose(); }
}

export function createExhaustMaterial(): THREE.MeshBasicMaterial {
  const size = 32;
  const pixels = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const fade = 1 - Math.abs(2 * i / (size - 1) - 1);
    pixels.set([255, 255, 255, Math.round(255 * fade ** 1.8)], i * 4);
  }
  const map = new THREE.DataTexture(pixels, size, 1);
  map.needsUpdate = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  return new THREE.MeshBasicMaterial({
    map, side: THREE.DoubleSide, vertexColors: true, transparent: true,
    opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}
