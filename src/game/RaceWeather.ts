import * as THREE from 'three';
import { baseTrackKey, isGlacierTrack, type QualityLevel } from '../types';

export class RaceWeather {
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly positions: Float32Array;
  private readonly fall: number;
  private readonly drift: number;
  private readonly range = 28;

  private constructor(scene: THREE.Scene, type: 'leaves' | 'snow' | 'embers') {
    const count = 110 + Math.floor(Math.random() * 70);
    this.positions = new Float32Array(count * 3);
    for (let i = 0; i < this.positions.length; i++) this.positions[i] = (Math.random() * 2 - 1) * this.range;
    this.fall = type === 'embers' ? -2.6 : type === 'leaves' ? 3.1 : 2.4;
    this.drift = 1.5 + Math.random() * 3;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    const map = type === 'leaves' ? new THREE.TextureLoader().load('assets/ui/effects_texture_leaf.png') : this.createGlow(type);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.PointsMaterial({
      map, color: type === 'embers' ? 0xff794d : 0xffffff,
      size: type === 'leaves' ? 0.98 : type === 'snow' ? 0.39 : 0.46,
      transparent: true, opacity: type === 'embers' ? 0.64 : 0.73, depthWrite: false, alphaTest: 0.04,
    });
    this.points = new THREE.Points(geo, material);
    this.points.name = 'race-weather';
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  static create(scene: THREE.Scene, track: string): RaceWeather | undefined {
    const key = baseTrackKey(track);
    if (key === 'maple') return new RaceWeather(scene, 'leaves');
    if (isGlacierTrack(track)) return new RaceWeather(scene, 'snow');
    if (key === 'volcano' || key === 'apk_volcano') return new RaceWeather(scene, 'embers');
  }

  setQuality(quality: QualityLevel): void {
    this.points.geometry.setDrawRange(0, Math.min(this.positions.length / 3, quality === 'low' ? 28 : quality === 'medium' ? 76 : 155));
  }

  private createGlow(type: 'snow' | 'embers'): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    const glow = ctx.createRadialGradient(16, 16, 2, 16, 16, 16);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(type === 'embers' ? 0.3 : 0.62, '#ffffffcc');
    glow.addColorStop(1, '#ffffff00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(canvas);
  }

  update(center: THREE.Vector3, dt: number, elapsed: number): void {
    const wind = this.drift + Math.sin(elapsed * 0.65) * 1.2;
    const wrap = (value: number) => value > this.range ? value - 2 * this.range
      : value < -this.range ? value + 2 * this.range : value;
    const active = Math.min(this.positions.length, this.points.geometry.drawRange.count * 3);
    for (let i = 0; i < active; i += 3) {
      this.positions[i] = wrap(this.positions[i] + wind * dt);
      this.positions[i + 1] = wrap(this.positions[i + 1] - this.fall * dt);
      this.positions[i + 2] = wrap(this.positions[i + 2] + Math.sin(elapsed + i) * dt);
    }
    const attribute = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, active);
    attribute.needsUpdate = true;
    this.points.position.copy(center);
  }

  dispose(): void {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.map?.dispose();
    this.points.material.dispose();
  }
}
