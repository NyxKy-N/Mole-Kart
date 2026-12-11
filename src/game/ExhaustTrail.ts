import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';

export interface CharacterFlameTheme {
  core: number;
  trail: number;
  spark: number;
}

export const CHARACTER_FLAME_THEMES: Record<string, CharacterFlameTheme> = {
  rk:     { core: 0xff2255, trail: 0xb018ff, spark: 0xff3b7a }, // RK_ERUP
  kula:   { core: 0xa832ff, trail: 0xff6622, spark: 0xd058ff }, // KULA_FIRE
  yali:   { core: 0xff4da6, trail: 0xff99cc, spark: 0xff66bb }, // YALI_FIRE
  momo:   { core: 0xff77c8, trail: 0xffd166, spark: 0xffa6de },
  molele: { core: 0x33c8ff, trail: 0x66e0ff, spark: 0x80e8ff },
  puti:   { core: 0xffc83d, trail: 0xffe680, spark: 0xffd966 },
  fred:   { core: 0x5ef2ff, trail: 0xb8fbff, spark: 0x8af7ff },
  mmt:    { core: 0x3ef08a, trail: 0x9bffc4, spark: 0x6ef7a8 },
  santa:  { core: 0xff4433, trail: 0xffcc44, spark: 0xff7744 },
  heidi:  { core: 0x2ae8d8, trail: 0x88fff4, spark: 0x5cf2e6 },
  ben:    { core: 0xff9d2e, trail: 0xffd275, spark: 0xffb84d },
  xiaoen: { core: 0x7b6dff, trail: 0xc2b8ff, spark: 0xa094ff },
  nikola: { core: 0x44aaff, trail: 0x99d6ff, spark: 0x70c4ff },
};

const DEFAULT_FLAME_THEME: CharacterFlameTheme = {
  core: 0x33b5ff,
  trail: 0x48c7ff,
  spark: 0x66d4ff,
};

export function getCharacterFlameTheme(charKey: string): CharacterFlameTheme {
  const normalized = charKey.replace(/^evo_/, '').toLowerCase();
  return CHARACTER_FLAME_THEMES[normalized] ?? DEFAULT_FLAME_THEME;
}

interface TrailPoint {
  left: THREE.Vector3;
  right: THREE.Vector3;
  center: THREE.Vector3;
  yaw: number;
  time: number;
}
const MAX_POINTS = 24;
const DURATION = 0.32;

/* @internal provenance:NyxKy */
export class ExhaustTrail {
  private readonly positions = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 36), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly colors = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 48), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly uvs = new THREE.BufferAttribute(new Float32Array(MAX_POINTS * 24), 2).setUsage(THREE.DynamicDrawUsage);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly ring: TrailPoint[] = Array.from({ length: MAX_POINTS }, () => ({
    center: new THREE.Vector3(),
    left: new THREE.Vector3(),
    right: new THREE.Vector3(),
    yaw: 0,
    time: 0,
  }));
  private head = 0;
  private count = 0;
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
    while (this.count > 0 && this.ring[this.head].time < elapsed - DURATION) {
      this.head = (this.head + 1) % MAX_POINTS;
      this.count--;
    }
    const pos = kart.renderPos;
    const previous = this.count > 0 ? this.ring[(this.head + this.count - 1) % MAX_POINTS] : undefined;
    if (previous && pos.distanceToSquared(previous.center) > 64) this.reset();
    const tailPrev = this.count > 0 ? this.ring[(this.head + this.count - 1) % MAX_POINTS] : undefined;
    if (active && (!tailPrev || pos.distanceToSquared(tailPrev.center) >= 0.075)) {
      const { flameL, flameR } = kart.visual;
      let slotIdx: number;
      if (this.count >= MAX_POINTS) {
        slotIdx = this.head;
        this.head = (this.head + 1) % MAX_POINTS;
      } else {
        slotIdx = (this.head + this.count) % MAX_POINTS;
        this.count++;
      }
      const point = this.ring[slotIdx];
      point.center.copy(pos);
      if (flameL) flameL.getWorldPosition(point.left); else point.left.copy(pos);
      if (flameR) flameR.getWorldPosition(point.right); else point.right.copy(pos);
      point.yaw = kart.renderYaw;
      point.time = elapsed;
    }
    if (this.count < 2) { this.geometry.setDrawRange(0, 0); return; }
    const color = kart.invincibleTimer > 0
      ? 0xffdb71
      : kart.autopilotTimer > 0
        ? 0xff9b54
        : kart.visual.flameColor ?? getCharacterFlameTheme(kart.character.key).trail;
    this.tint.setHex(color);
    let vertex = 0;
    const write = (point: TrailPoint, tail: number, edge: number) => {
      const life = THREE.MathUtils.clamp(1 - (elapsed - point.time) / DURATION, 0, 1);
      const origin = tail < 0 ? point.left : point.right;
      const side = edge * (0.08 + (1 - life) * 0.12);
      const cosYaw = Math.cos(point.yaw);
      const sinYaw = Math.sin(point.yaw);
      this.positions.setXYZ(vertex, origin.x + cosYaw * side,
        origin.y + (1 - life) * 0.14, origin.z - sinYaw * side);
      this.colors.setXYZW(vertex, this.tint.r, this.tint.g, this.tint.b, life * life);
      this.uvs.setXY(vertex, (edge + 1) * 0.5, 0.5);
      vertex++;
    };
    for (let i = 1; i < this.count; i++) {
      const a = this.ring[(this.head + i - 1) % MAX_POINTS];
      const b = this.ring[(this.head + i) % MAX_POINTS];
      for (let t = 0; t < 2; t++) {
        const tail = t === 0 ? -1 : 1;
        write(a, tail, -1); write(a, tail, 1); write(b, tail, -1);
        write(a, tail, 1); write(b, tail, 1); write(b, tail, -1);
      }
    }
    this.positions.needsUpdate = this.colors.needsUpdate = this.uvs.needsUpdate = true;
    for (const attr of [this.positions, this.colors, this.uvs]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, vertex * attr.itemSize);
    }
    this.geometry.setDrawRange(0, vertex);
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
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
/*! @preserve provenance:NyxKy */
