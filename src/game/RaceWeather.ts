// @origin NyxKy
import * as THREE from 'three';
import type { AssetLoader } from '../assets/AssetLoader';
import { baseTrackKey, isGlacierTrack, type QualityLevel } from '../types';

type ParticleKind = 'leaves' | 'snow' | 'embers' | 'rain' | 'mist' | 'dust' | 'bubbles';
type WeatherProfile = readonly [kind: ParticleKind, color: number, fall: number, drift: number, size: number, opacity: number];
const rain: WeatherProfile = ['rain', 0xb9dbed, 25, 3.2, 1.15, 0.66];
const mist: WeatherProfile = ['mist', 0xc3deef, 0.25, 2.4, 3.7, 0.11];
const dust: WeatherProfile = ['dust', 0xe9c389, 1.0, 3.6, 0.56, 0.37];
const snow: WeatherProfile = ['snow', 0xf4fcff, 2.4, 2.0, 0.42, 0.74];
const embers: WeatherProfile = ['embers', 0xff794d, -2.6, 2.8, 0.48, 0.63];
const ash: WeatherProfile = ['dust', 0x918688, 1.3, 3.5, 0.57, 0.42];
const bubbles: WeatherProfile = ['bubbles', 0xa2e9ff, -2.1, 0.7, 0.57, 0.45];
const leaves: WeatherProfile = ['leaves', 0xffffff, 3.1, 2.4, 0.86, 0.67];
const profiles: Readonly<Record<string, readonly WeatherProfile[]>> = {
  mk3_port: [mist, rain], novice: [rain, mist], port: [mist, rain], farm: [dust, rain], mogu: [mist, rain],
  sky: [mist, rain], volcano: [embers, ash], manor: [dust, mist], maple: [leaves, rain],
  factory: [ash, embers], remains: [mist, dust], pirate_ship: [rain, mist], cavern: [dust, mist], abyss: [bubbles, mist],
};

function randomSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function weatherProfile(track: string, seed: number): WeatherProfile {
  const key = baseTrackKey(track).replace(/^apk_/, '');
  const choices = isGlacierTrack(track) ? [snow, mist] : profiles[key] ?? profiles.novice;
  return choices[(seed >>> 0) % choices.length];
}

export class RaceWeather {
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly count: number;
  private readonly fall: number;
  private readonly drift: number;
  private readonly range = 28;
  private readonly ownsMap: boolean;
  private readonly gustPhase: number;
  private readonly opacity: number;

  private constructor(scene: THREE.Scene, profile: WeatherProfile, seed: number, loader?: AssetLoader) {
    const [type, color, fall, drift, pointSize, opacity] = profile;
    const random = randomSource(seed);
    this.gustPhase = random() * Math.PI * 2;
    this.opacity = opacity;
    const count = 180;
    this.count = count;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      positions[idx] = (random() * 2 - 1) * this.range;
      positions[idx + 1] = (random() * 2 - 1) * this.range;
      positions[idx + 2] = (random() * 2 - 1) * this.range;
      phases[i] = random() * Math.PI * 2;
    }
    this.fall = fall;
    this.drift = drift * (0.8 + random() * 0.45);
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
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: 0 },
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
        uniform vec3 uCenter;
        varying float vFade;
        void main() {
          float span = uRange * 2.0;
          vec3 p = position;
          p.x = mod(p.x + uWindOffset - uCenter.x + uRange, span) - uRange;
          p.y = mod(p.y - uFall * uElapsed - uCenter.y + uRange, span) - uRange;
          p.z = mod(p.z + sin(uElapsed + aPhase) * 0.5 - uCenter.z + uRange, span) - uRange;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float border = max(max(abs(p.x), abs(p.y)), abs(p.z));
          vFade = smoothstep(2.0, 6.5, -mv.z) * (1.0 - smoothstep(uRange - 5.0, uRange, border));
          gl_PointSize = clamp(uSize * uScale / max(1.0, -mv.z), 1.0, 62.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.04) discard;
          gl_FragColor = vec4(tex.rgb * uColor, tex.a * uOpacity * vFade);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, material);
    material.uniforms.uCenter = { value: this.points.position };
    this.points.name = 'race-weather';
    this.points.frustumCulled = false;
    this.resize(typeof window !== 'undefined' ? window.innerHeight : 760);
    scene.add(this.points);
  }

  public resize(height: number): void {
    this.points.material.uniforms.uScale.value = Math.max(1, height) * 0.55;
  }

  static create(scene: THREE.Scene, track: string, loader?: AssetLoader, seed = Math.floor(Math.random() * 0x100000000)): RaceWeather {
    return new RaceWeather(scene, weatherProfile(track, seed), seed, loader);
  }

  setQuality(quality: QualityLevel): void {
    this.points.geometry.setDrawRange(0, Math.min(this.count,
      quality === 'low' ? 36 : quality === 'medium' ? 85 : quality === 'high' ? 135 : 180));
  }

  private createGlow(type: Exclude<ParticleKind, 'leaves'>): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    if (type === 'rain' || type === 'bubbles') {
      ctx.strokeStyle = type === 'rain' ? '#fff' : '#ffffffa8';
      ctx.lineWidth = type === 'rain' ? 2 : 1.6;
      ctx.beginPath();
      if (type === 'rain') { ctx.moveTo(20, 2); ctx.lineTo(12, 30); }
      else ctx.arc(16, 16, 11, 0, Math.PI * 2);
      ctx.stroke();
      return new THREE.CanvasTexture(canvas);
    }
    const glow = ctx.createRadialGradient(16, 16, 2, 16, 16, 16);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(type === 'embers' ? 0.3 : 0.62, '#ffffffcc');
    glow.addColorStop(1, '#ffffff00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(canvas);
  }

  update(center: THREE.Vector3, elapsed: number): void {
    const phase = this.gustPhase;
    const windOffset = this.drift * elapsed + Math.sin(elapsed * 0.56 + phase) * 1.7;
    const uniforms = this.points.material.uniforms;
    uniforms.uWindOffset.value = windOffset;
    uniforms.uElapsed.value = elapsed;
    uniforms.uOpacity.value = this.opacity * THREE.MathUtils.smoothstep(elapsed, 0, 1.6) *
      (0.68 + 0.32 * (0.5 + 0.5 * Math.sin(elapsed * 0.17 + phase)));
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
/*! @preserve nk-sig:NyxKy */
