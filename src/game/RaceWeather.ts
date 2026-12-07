import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import { baseTrackKey, isGlacierTrack, type QualityLevel } from '../types';

export class RaceWeather {
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly count: number;
  private readonly fall: number;
  private readonly drift: number;
  private readonly range = 28;
  private readonly ownsMap: boolean;
  private windOffset = 0;

  private constructor(scene: THREE.Scene, type: 'leaves' | 'snow' | 'embers', loader?: AssetLoader) {
    const count = 110 + Math.floor(Math.random() * 70);
    this.count = count;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      positions[idx] = (Math.random() * 2 - 1) * this.range;
      positions[idx + 1] = (Math.random() * 2 - 1) * this.range;
      positions[idx + 2] = (Math.random() * 2 - 1) * this.range;
      phases[i] = idx;
    }
    this.fall = type === 'embers' ? -2.6 : type === 'leaves' ? 3.1 : 2.4;
    this.drift = 1.5 + Math.random() * 3;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    let map: THREE.Texture;
    if (type === 'leaves') {
      map = loader ? loader.loadTexture('assets/ui/effects_texture_leaf.png') : new THREE.TextureLoader().load('assets/ui/effects_texture_leaf.png');
      map.colorSpace = THREE.SRGBColorSpace;
      this.ownsMap = !loader;
    } else {
      map = this.createGlow(type);
      map.colorSpace = THREE.SRGBColorSpace;
      this.ownsMap = true;
    }
    const pointSize = type === 'leaves' ? 0.98 : type === 'snow' ? 0.39 : 0.46;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uColor: { value: new THREE.Color(type === 'embers' ? 0xff794d : 0xffffff) },
        uOpacity: { value: type === 'embers' ? 0.64 : 0.73 },
        uSize: { value: pointSize },
        uRange: { value: this.range },
        uFall: { value: this.fall },
        uWindOffset: { value: 0 },
        uElapsed: { value: 0 },
        uScale: { value: 360 },
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uRange;
        uniform float uFall;
        uniform float uWindOffset;
        uniform float uElapsed;
        uniform float uSize;
        uniform float uScale;
        void main() {
          float span = uRange * 2.0;
          vec3 p = position;
          p.x = mod(p.x + uWindOffset + uRange, span) - uRange;
          p.y = mod(p.y - uFall * uElapsed + uRange, span) - uRange;
          p.z = mod(p.z + sin(uElapsed + aPhase) * 0.5 + uRange, span) - uRange;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(uSize * uScale / max(1.0, -mv.z), 1.0, 28.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.04) discard;
          gl_FragColor = vec4(tex.rgb * uColor, tex.a * uOpacity);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, material);
    this.points.name = 'race-weather';
    this.points.frustumCulled = false;
    this.resize(typeof window !== 'undefined' ? window.innerHeight : 760);
    scene.add(this.points);
  }

  public resize(height: number): void {
    this.points.material.uniforms.uScale.value = Math.max(1, height) * 0.55;
  }

  static create(scene: THREE.Scene, track: string, loader?: AssetLoader): RaceWeather | undefined {
    const key = baseTrackKey(track);
    if (key === 'maple') return new RaceWeather(scene, 'leaves', loader);
    if (isGlacierTrack(track)) return new RaceWeather(scene, 'snow', loader);
    if (key === 'volcano' || key === 'apk_volcano') return new RaceWeather(scene, 'embers', loader);
  }

  setQuality(quality: QualityLevel): void {
    this.points.geometry.setDrawRange(0, Math.min(this.count, quality === 'low' ? 28 : quality === 'medium' ? 76 : 155));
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
    this.windOffset = (this.windOffset + wind * dt) % (this.range * 2);
    const uniforms = this.points.material.uniforms;
    uniforms.uWindOffset.value = this.windOffset;
    uniforms.uElapsed.value = elapsed;
    this.points.position.copy(center);
  }

  dispose(): void {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    if (this.ownsMap) {
      (this.points.material.uniforms.uMap.value as THREE.Texture | undefined)?.dispose();
    }
    this.points.material.dispose();
  }
}
