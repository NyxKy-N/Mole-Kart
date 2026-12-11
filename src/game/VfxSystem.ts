/* @internal nk-ref:NyxKy */
import * as THREE from 'three';
import { baseTrackKey, isGlacierTrack } from '../types';
import type { AssembledKart, QualityLevel } from '../types';
import { ExhaustTrail, createExhaustMaterial, getCharacterFlameTheme } from './ExhaustTrail';
import { DriftChargeVfx, makeChargeGlow } from './DriftChargeVfx';
import type { AssetLoader } from '../assets/AssetLoader';
import type { KartEntity } from './KartPhysics';
import type { TireSurface } from './TrackSurfaceAudio';
import type { DrivingEffect } from './DrivingFeedback';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
  gravity: number;
  flutter: boolean;
  plume: boolean;
  streak: boolean;
  active: boolean;
}

const MAX_POOL_SIZE = 180;
const MAX_SKIDMARKS = 1600;

const QUALITY_POOL_CAP: Record<QualityLevel, number> = {
  ultra: 180,
  high: 180,
  medium: 96,
  low: 40,
};

export class VfxSystem {
  private group = new THREE.Group();
  private shadows: THREE.Mesh[] = [];
  private drawLegacyShadows = true;
  private clouds: THREE.Mesh[] = [];
  private dizzyGroups: THREE.Group[] = [];
  private starHues: number[] = [];
  private wasRainbow: boolean[] = [];
  private prevThunderActive: boolean[] = [];
  private prevFlatActive: boolean[] = [];
  private prevLaunchActive: boolean[] = [];
  private prevInkedActive: boolean[] = [];
  private activeRainbowMats: (AssembledKart['matColors'] | null)[] = [];
  private tireTrails: { active: boolean; left: THREE.Vector3; right: THREE.Vector3 }[] = [];
  private trailLeft = new THREE.Vector3();
  private trailRight = new THREE.Vector3();

  private particles: Particle[] = [];
  private poolCursor = 0;
  private activePoolLimit = QUALITY_POOL_CAP.high;
  private skidmarksEnabled = true;
  private terrainParticlesEnabled = true;

  private skidMesh: THREE.Mesh;
  private skidCursor = 0;
  private skidPositions = new THREE.BufferAttribute(new Float32Array(MAX_SKIDMARKS * 18), 3).setUsage(THREE.DynamicDrawUsage);

  private readonly effectGeo = new THREE.PlaneGeometry(1, 1);
  private readonly chargeGlow = makeChargeGlow();
  private readonly driftCharges: DriftChargeVfx[] = [];
  private readonly effectMaps = new Map<string, THREE.Texture>();
  private readonly ownedEffectTextures: THREE.Texture[] = [];
  private readonly sprites = new Set<THREE.Material>();
  private readonly driftSmoke: THREE.MeshBasicMaterial;
  private readonly driftIce: THREE.MeshBasicMaterial;
  private readonly driftDirt: THREE.MeshBasicMaterial;
  private readonly driftGrass: THREE.MeshBasicMaterial;
  private readonly driftSand: THREE.MeshBasicMaterial;
  private readonly driftSpray: THREE.MeshBasicMaterial;
  private readonly wheelContact = new THREE.Vector3();
  private readonly volcanoSmoke: THREE.MeshBasicMaterial[];
  private readonly exhaustMaterial = createExhaustMaterial();
  private readonly exhaust: ExhaustTrail[] = [];
  private readonly speedStreak: THREE.MeshBasicMaterial;
  private readonly waves: { root: THREE.Object3D; material: THREE.MeshBasicMaterial; life: number }[] = [];
  private readonly impactGeometry = new THREE.RingGeometry(0.82, 1, 32).rotateX(-Math.PI / 2);
  private readonly impacts: { mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; life: number; growth: number }[] = [];
  private readonly blastDomes: {
    group: THREE.Group;
    outer: THREE.MeshBasicMaterial;
    inner: THREE.MeshBasicMaterial;
    ringMat: THREE.MeshBasicMaterial;
    baseMat: THREE.MeshBasicMaterial;
    ringMesh: THREE.Mesh;
    life: number;
    duration: number;
    maxScale: number;
  }[] = [];
  private readonly lightningBoltGeo: THREE.BufferGeometry;
  private readonly lightningBolts: {
    group: THREE.Group;
    mat: THREE.MeshBasicMaterial;
    life: number;
  }[] = [];
  private readonly hitFlashes: {
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    life: number;
    maxScale: number;
  }[] = [];
  private readonly missileConeGeo: THREE.BufferGeometry;
  private readonly missileConeMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly missileCones: THREE.Mesh[] = [];
  private readonly fallbackSphereGeo = new THREE.SphereGeometry(1, 24, 12);
  private readonly blastOuterGeo = new THREE.IcosahedronGeometry(1, 2);
  private readonly blastRingGeo = new THREE.TorusGeometry(1.08, 0.085, 8, 28).rotateX(Math.PI / 2);
  private readonly blastBaseGeo = new THREE.RingGeometry(0.35, 1.15, 24).rotateX(-Math.PI / 2);
  private waveSource?: THREE.Group;
  private disposed = false;

  private sparkGeo = new THREE.SphereGeometry(0.13, 6, 6);
  private confettiGeo = new THREE.PlaneGeometry(0.22, 0.36);
  private starGeo = new THREE.OctahedronGeometry(0.16, 0);

  private blueMat = new THREE.MeshBasicMaterial({
    color: 0x3bd4ff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private orangeMat = new THREE.MeshBasicMaterial({
    color: 0xff7b1c,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boostMat = new THREE.MeshBasicMaterial({
    color: 0xffe44d,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private boomMat = new THREE.MeshBasicMaterial({
    color: 0xff451a,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private greenShellGlow = new THREE.MeshBasicMaterial({
    color: 0x6fff83, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  private volcanoAshMat = new THREE.MeshBasicMaterial({
    color: 0x3b383d,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  });
  private readonly inkBurst: THREE.MeshBasicMaterial;
  private readonly inkDropMat = new THREE.MeshBasicMaterial({
    color: 0x1a1030,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  private readonly starSpriteMat: THREE.MeshBasicMaterial;
  private readonly sparkOrangeMat: THREE.MeshBasicMaterial;
  private readonly sparkBlueMat: THREE.MeshBasicMaterial;
  private readonly sparkGreenMat: THREE.MeshBasicMaterial;
  private readonly sparkCrimsonMat: THREE.MeshBasicMaterial;
  private readonly sparkYellowMat: THREE.MeshBasicMaterial;
  private readonly glowSpriteTex: THREE.CanvasTexture;
  private readonly charFlameMaterials = new Map<number, THREE.MeshBasicMaterial>();
  private readonly inkSplatMat: THREE.MeshBasicMaterial;
  private readonly shockArcMat: THREE.MeshBasicMaterial;
  private readonly dizzySpriteMat: THREE.SpriteMaterial;
  private readonly comicFlashTex: THREE.CanvasTexture;
  private icePuffMat = new THREE.MeshBasicMaterial({
    color: 0xbfe9ff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  private volcanoAshTimer = 0;
  private climateTimer = 0;
  private readonly cameraForward = new THREE.Vector3();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly streakDirection = new THREE.Vector3();
  private readonly streakUp = new THREE.Vector3(0, 1, 0);
  private readonly atmosphere = new THREE.Vector3();
  private windMat = new THREE.MeshBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  private grassMat = new THREE.MeshBasicMaterial({ color: 0x5fb847, transparent: true, opacity: 0.88, depthWrite: false });
  private mudMat = new THREE.MeshBasicMaterial({ color: 0x6b4c2a, transparent: true, opacity: 0.88, depthWrite: false });
  private sandMat = new THREE.MeshBasicMaterial({ color: 0xd8b46e, transparent: true, opacity: 0.85, depthWrite: false });
  private snowMat = new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.9, depthWrite: false });
  private waterMat = new THREE.MeshBasicMaterial({ color: 0xaee8ff, transparent: true, opacity: 0.88, depthWrite: false });

  private confettiMats = [
    new THREE.MeshBasicMaterial({ color: 0xff4d6d, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0x06d6a0, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0x118ab2, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0xc77dff, side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ color: 0xff9f1c, side: THREE.DoubleSide }),
  ];

  private dizzyMat = new THREE.MeshBasicMaterial({ color: 0xffe042 });
  private shadowGeo: THREE.PlaneGeometry;
  private shadowMat: THREE.MeshBasicMaterial;
  private shadowTex: THREE.CanvasTexture;
  private cloudGeo: THREE.SphereGeometry;
  private cloudMat: THREE.MeshLambertMaterial;
  private skidGeo: THREE.BufferGeometry;
  private skidMat: THREE.MeshBasicMaterial;

  private tmpColor = new THREE.Color();
  private tmpEmissive = new THREE.Color();

  private static buildLightningGeometry(): THREE.BufferGeometry {
    const segs = 7;
    const height = 18;
    const offsets = [0, 0.9, -0.75, 1.05, -0.85, 0.65, -0.4, 0];
    const zOffsets = [0, -0.55, 0.7, -0.5, 0.85, -0.45, 0.35, 0];
    const verts: number[] = [];
    for (let s = 0; s < segs; s++) {
      const y0 = (s / segs) * height;
      const y1 = ((s + 1) / segs) * height;
      const w0 = 0.22 + (s / segs) * 0.28;
      const w1 = 0.22 + ((s + 1) / segs) * 0.28;
      const x0 = offsets[s], z0 = zOffsets[s];
      const x1 = offsets[s + 1], z1 = zOffsets[s + 1];
      // Crossed quad 1 (X plane)
      verts.push(
        x0 - w0, y0, z0, x0 + w0, y0, z0, x1 + w1, y1, z1,
        x0 - w0, y0, z0, x1 + w1, y1, z1, x1 - w1, y1, z1,
      );
      // Crossed quad 2 (Z plane)
      verts.push(
        x0, y0, z0 - w0, x0, y0, z0 + w0, x1, y1, z1 + w1,
        x0, y0, z0 - w0, x1, y1, z1 + w1, x1, y1, z1 - w1,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return geo;
  }

  constructor(scene: THREE.Scene, private readonly loader: AssetLoader, kartCount: number) {
    this.lightningBoltGeo = VfxSystem.buildLightningGeometry();
    this.missileConeGeo = new THREE.ConeGeometry(1.18, 2.35, 16, 1, true);
    this.missileConeGeo.rotateX(Math.PI / 2);
    this.driftSmoke = this.sprite('drift', 0xdbcabd, 0.25);
    this.driftIce = this.tintSprite(this.driftSmoke, 0xc3ebff);
    this.driftDirt = this.tintSprite(this.driftSmoke, 0xca9964);
    this.driftGrass = this.tintSprite(this.driftSmoke, 0xc6ce9f);
    this.driftSand = this.tintSprite(this.driftSmoke, 0xf6d492);
    this.driftSpray = this.tintSprite(this.driftSmoke, 0xc0eaff);
    this.volcanoSmoke = this.makeVolcanoSmoke();
    this.speedStreak = this.sprite('speedy', 0xdff6ff, 0.62, true);
    this.inkBurst = this.tintSprite(this.driftSmoke, 0x271644);
    const starTex = this.makeStarSpriteTex();
    const glowTex = this.makeGlowSpriteTex();
    this.glowSpriteTex = glowTex;
    const inkTex = this.makeInkSplatTex();
    const shockTex = this.makeShockArcTex();
    this.comicFlashTex = this.makeComicFlashTex();
    this.starSpriteMat = this.canvasSprite(starTex, 0xffe44d, 0.96, true);
    this.sparkOrangeMat = this.canvasSprite(glowTex, 0xff8a2b, 0.95, true);
    this.sparkBlueMat = this.canvasSprite(glowTex, 0x56dcff, 0.95, true);
    this.sparkGreenMat = this.canvasSprite(glowTex, 0x5aff7d, 0.94, true);
    this.sparkCrimsonMat = this.canvasSprite(glowTex, 0xff4429, 0.95, true);
    this.sparkYellowMat = this.canvasSprite(glowTex, 0xfff066, 0.95, true);
    this.inkSplatMat = this.canvasSprite(inkTex, 0xffffff, 0.92, false);
    this.shockArcMat = this.canvasSprite(shockTex, 0x9bf4ff, 0.96, true);
    this.dizzySpriteMat = new THREE.SpriteMaterial({
      map: starTex,
      color: 0xffea52,
      transparent: true,
      depthWrite: false,
    });
    void loader.loadPropClone('prop_sphere').then(source => {
      if (this.disposed) return;
      this.waveSource = source;
      if (!this.waves.length) this.createShockwaveSlot(false);
    }).catch(() => { /* Keep the fallback sphere if the asset cannot load. */ });
    scene.add(this.group);
    for (let i = 0; i < kartCount; i++) this.exhaust.push(new ExhaustTrail(this.group, this.exhaustMaterial));
    for (let i = 0; i < kartCount; i++) this.driftCharges.push(new DriftChargeVfx(this.group, this.chargeGlow));

    // Soft radial dark shadow texture
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
    grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    this.shadowTex = new THREE.CanvasTexture(c);

    this.shadowGeo = new THREE.PlaneGeometry(2.3, 3.0);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    this.cloudGeo = new THREE.SphereGeometry(0.55, 10, 8);
    this.cloudGeo.scale(1.5, 0.7, 1.1);
    this.cloudMat = new THREE.MeshLambertMaterial({ color: 0x454c66, emissive: 0x222638 });

    for (let i = 0; i < kartCount; i++) {
      const sh = new THREE.Mesh(this.shadowGeo, this.shadowMat);
      this.group.add(sh);
      this.shadows.push(sh);

      const cl = new THREE.Mesh(this.cloudGeo, this.cloudMat);
      cl.visible = false;
      this.group.add(cl);
      this.clouds.push(cl);

      const dizzy = new THREE.Group();
      dizzy.visible = false;
      for (let s = 0; s < 3; s++) {
        const ang = (s / 3) * Math.PI * 2;
        const star = new THREE.Sprite(this.dizzySpriteMat);
        star.scale.setScalar(0.46);
        star.position.set(Math.cos(ang) * 0.62, 0, Math.sin(ang) * 0.62);
        dizzy.add(star);
      }
      this.group.add(dizzy);
      this.dizzyGroups.push(dizzy);
      this.starHues.push(i * 0.15);
      this.wasRainbow.push(false);
      this.prevThunderActive.push(false);
      this.prevFlatActive.push(false);
      this.prevLaunchActive.push(false);
      this.prevInkedActive.push(false);
      this.activeRainbowMats.push(null);
      const cone = new THREE.Mesh(this.missileConeGeo, this.missileConeMat);
      cone.visible = false;
      this.group.add(cone);
      this.missileCones.push(cone);
      for (let wheel = 0; wheel < 2; wheel++) {
        this.tireTrails.push({ active: false, left: new THREE.Vector3(), right: new THREE.Vector3() });
      }
    }

    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setAttribute('position', this.skidPositions);
    this.skidGeo.setDrawRange(0, 0);
    this.skidMat = new THREE.MeshBasicMaterial({
      color: 0x18181e,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.skidMat.side = THREE.DoubleSide;
    this.skidMesh = new THREE.Mesh(this.skidGeo, this.skidMat);
    this.skidMesh.frustumCulled = false;
    this.group.add(this.skidMesh);

    // Particle pool
    for (let i = 0; i < MAX_POOL_SIZE; i++) {
      const m = new THREE.Mesh(this.sparkGeo, this.boostMat);
      m.visible = false;
      m.matrixAutoUpdate = false;
      this.group.add(m);
      this.particles.push({
        mesh: m,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.25,
        baseScale: 1,
        gravity: 0,
        flutter: false,
        plume: false,
        streak: false,
        active: false,
      });
    }

    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(this.impactGeometry, new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      mesh.visible = false;
      this.group.add(mesh);
      this.impacts.push({ mesh, life: 0, growth: 7 });

      const outerMat = new THREE.MeshBasicMaterial({
        color: 0xff6a1a,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0xfff3b8,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const baseMat = new THREE.MeshBasicMaterial({
        color: 0xff7020,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const domeGroup = new THREE.Group();
      const outerMesh = new THREE.Mesh(this.blastOuterGeo, outerMat);
      const innerMesh = new THREE.Mesh(this.fallbackSphereGeo, innerMat);
      innerMesh.scale.setScalar(0.56);
      const ringMesh = new THREE.Mesh(this.blastRingGeo, ringMat);
      ringMesh.rotation.z = 0.14;
      const baseMesh = new THREE.Mesh(this.blastBaseGeo, baseMat);
      baseMesh.position.y = -0.28;
      domeGroup.add(outerMesh, innerMesh, ringMesh, baseMesh);
      domeGroup.visible = false;
      this.group.add(domeGroup);
      this.blastDomes.push({
        group: domeGroup,
        outer: outerMat,
        inner: innerMat,
        ringMat,
        baseMat,
        ringMesh,
        life: 0,
        duration: 0.48,
        maxScale: 4.3,
      });

      const boltMat = new THREE.MeshBasicMaterial({
        color: 0x9bf4ff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const boltMesh = new THREE.Mesh(this.lightningBoltGeo, boltMat);
      const boltGroup = new THREE.Group();
      boltGroup.add(boltMesh);
      boltGroup.visible = false;
      this.group.add(boltGroup);
      this.lightningBolts.push({ group: boltGroup, mat: boltMat, life: 0 });

      const flashMesh = new THREE.Mesh(
        this.effectGeo,
        new THREE.MeshBasicMaterial({
          map: this.comicFlashTex,
          color: 0xffd24d,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      flashMesh.visible = false;
      this.group.add(flashMesh);
      this.hitFlashes.push({ mesh: flashMesh, life: 0, maxScale: 3.4 });
    }
  }

  private createShockwaveSlot(visible: boolean): { root: THREE.Object3D; material: THREE.MeshBasicMaterial; life: number } {
    const material = new THREE.MeshBasicMaterial({
      color: 0xffc28e, map: this.effectMaps.get('speedy'), opacity: 0.36, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const root = this.waveSource?.clone(true) ?? new THREE.Mesh(this.fallbackSphereGeo, material);
    root.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.material = material;
    });
    const bounds = new THREE.Box3().setFromObject(root);
    const span = bounds.getSize(new THREE.Vector3());
    root.scale.set(2 / (span.x || 2), 2 / (span.y || 2), 2 / (span.z || 2));
    const waveRoot = new THREE.Group();
    waveRoot.add(root);
    waveRoot.scale.set(2, 1, 2);
    waveRoot.visible = visible;
    this.group.add(waveRoot);
    const entry = { root: waveRoot, material, life: 0 };
    this.waves.push(entry);
    return entry;
  }

  private sprite(name: string, color: number, opacity: number, additive = false): THREE.MeshBasicMaterial {
    const map = this.loader.loadTexture(`assets/ui/effects_texture_${name}.png`);
    map.colorSpace = THREE.SRGBColorSpace;
    this.effectMaps.set(name, map);
    const material = new THREE.MeshBasicMaterial({
      map, color, transparent: true, opacity, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.sprites.add(material);
    return material;
  }

  private tintSprite(source: THREE.MeshBasicMaterial, color: number): THREE.MeshBasicMaterial {
    const material = source.clone();
    material.color.setHex(color);
    this.sprites.add(material);
    return material;
  }

  private canvasSprite(map: THREE.CanvasTexture, color: number, opacity: number, additive: boolean): THREE.MeshBasicMaterial {
    const material = new THREE.MeshBasicMaterial({
      map,
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.sprites.add(material);
    return material;
  }

  private makeStarSpriteTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const cx = 32, cy = 32;
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,240,120,0.92)');
    grad.addColorStop(1, 'rgba(255,180,30,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 27 : 11;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#fff9d2';
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedEffectTextures.push(tex);
    return tex;
  }

  private makeGlowSpriteTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.62, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedEffectTextures.push(tex);
    return tex;
  }

  private makeComicFlashTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const cx = 64, cy = 64;
    const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 60);
    bg.addColorStop(0, 'rgba(255,255,255,0.95)');
    bg.addColorStop(0.42, 'rgba(255,255,255,0.45)');
    bg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 128, 128);
    ctx.beginPath();
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const r = i % 2 === 0 ? 58 : 22;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedEffectTextures.push(tex);
    return tex;
  }

  private makeInkSplatTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(18,10,36,0.96)';
    for (const [x, y, r] of [[32, 32, 18], [18, 22, 9], [46, 20, 8], [48, 44, 10], [16, 45, 7], [32, 11, 6], [30, 52, 6]]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(120,90,190,0.45)';
    ctx.beginPath();
    ctx.arc(27, 25, 4.5, 0, Math.PI * 2);
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedEffectTextures.push(tex);
    return tex;
  }

  private makeShockArcTex(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [lw, style] of [[9, 'rgba(90,220,255,0.55)'], [4, 'rgba(235,252,255,0.98)']] as const) {
      ctx.lineWidth = lw;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.moveTo(18, 6);
      ctx.lineTo(38, 22);
      ctx.lineTo(20, 34);
      ctx.lineTo(44, 48);
      ctx.lineTo(24, 58);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedEffectTextures.push(tex);
    return tex;
  }

  private spawnHitFlash(pos: THREE.Vector3, color: number, maxScale = 3.2): void {
    const flash = this.hitFlashes.find(f => f.life <= 0) ?? this.hitFlashes[0];
    if (!flash) return;
    flash.life = 0.24;
    flash.maxScale = maxScale;
    flash.mesh.position.set(pos.x, pos.y + 0.85, pos.z);
    flash.mesh.scale.setScalar(0.65);
    flash.mesh.material.color.setHex(color);
    flash.mesh.material.opacity = 0.96;
    flash.mesh.visible = true;
  }

  private makeVolcanoSmoke(): THREE.MeshBasicMaterial[] {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const context = canvas.getContext('2d')!;
    for (const [x, y, radius] of [[48, 47, 43], [33, 54, 25], [56, 31, 26], [61, 58, 25], [34, 33, 20]]) {
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, 'rgba(255,255,255,.52)');
      gradient.addColorStop(0.55, 'rgba(255,255,255,.24)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    const map = new THREE.CanvasTexture(canvas);
    this.effectMaps.set('volcanoSmoke', map);
    this.ownedEffectTextures.push(map);
    return [0.09, 0.22, 0.41, 0.62].map(opacity => {
      const smoke = new THREE.MeshBasicMaterial({
        map, opacity, color: 0x38343a, transparent: true, depthWrite: false,
      });
      this.sprites.add(smoke);
      return smoke;
    });
  }

  spawnShockwave(pos: THREE.Vector3): void {
    const wave = this.waves.find(candidate => candidate.life <= 0) ?? this.createShockwaveSlot(true);
    wave.root.position.copy(pos);
    wave.root.scale.set(2, 1, 2);
    wave.material.opacity = 0.36;
    wave.root.visible = true;
    wave.life = 0.55;
    this.spawnImpactRing(pos, 0xffaa33, 1.8, 12);
    const debrisCount = this.activePoolLimit >= 96 ? 10 : 5;
    for (let i = 0; i < debrisCount; i++) {
      const a = (i / debrisCount) * Math.PI * 2;
      const sp = 4 + Math.random() * 6;
      this.emitParticle(pos.x, pos.y + 0.4, pos.z, Math.cos(a) * sp, 6 + Math.random() * 5, Math.sin(a) * sp,
        0.55, 1.25, this.orangeMat, -12);
    }
  }

  private spawnImpactRing(pos: THREE.Vector3, color: number, initialScale = 1.4, growth = 7): void {
    let impact = this.impacts.find(entry => entry.life <= 0);
    if (!impact && this.impacts.length < 8) {
      const mesh = new THREE.Mesh(this.impactGeometry, new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      this.group.add(mesh);
      impact = { mesh, life: 0, growth };
      this.impacts.push(impact);
    }
    if (impact) {
      impact.life = 0.42;
      impact.growth = growth;
      impact.mesh.position.copy(pos);
      impact.mesh.position.y += 0.16;
      impact.mesh.scale.setScalar(initialScale);
      impact.mesh.material.color.setHex(color);
      impact.mesh.material.opacity = 0.78;
      impact.mesh.visible = true;
    }
  }

  public spawnHitImpact(
    pos: THREE.Vector3,
    style: 'banana' | 'shell_green' | 'shell_red' | 'cheat_box' | 'launch' | 'flat' | 'electric' | 'ink',
  ): void {
    if (this.cameraPosition.distanceToSquared(pos) > 90 ** 2) return;
    const sparks = this.activePoolLimit >= 96 ? 12 : 6;
    if (style === 'banana') {
      this.spawnHitFlash(pos, 0xffe44d, 2.8);
      this.spawnImpactRing(pos, 0xffe142, 1.2, 6.5);
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 3.8 + (i % 3) * 1.4;
        const mat = i % 2 === 0 ? this.starSpriteMat : this.sparkYellowMat;
        this.emitParticle(pos.x, pos.y + 0.65, pos.z, Math.cos(a) * sp, 3.2 + (i % 3) * 1.2, Math.sin(a) * sp,
          0.44, i % 2 === 0 ? 1.15 : 0.85, mat, -8.5);
      }
      for (let i = 0; this.terrainParticlesEnabled && i < 3; i++) {
        this.emitParticle(pos.x + (Math.random() - 0.5) * 0.9, pos.y + 0.45, pos.z + (Math.random() - 0.5) * 0.9,
          (Math.random() - 0.5) * 2.5, 1.6, (Math.random() - 0.5) * 2.5, 0.52, 1.65, this.driftSmoke);
      }
      return;
    }
    if (style === 'shell_green' || style === 'shell_red') {
      const isGreen = style === 'shell_green';
      this.spawnHitFlash(pos, isGreen ? 0x5aff7d : 0xff5426, 3.3);
      this.spawnImpactRing(pos, isGreen ? 0x44f06b : 0xff4526, isGreen ? 1.3 : 1.4, isGreen ? 7.5 : 8.0);
      const primary = isGreen ? this.sparkGreenMat : this.sparkCrimsonMat;
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 4.6 + Math.random() * 4.2;
        this.emitParticle(pos.x, pos.y + 0.72, pos.z, Math.cos(a) * sp, 3.8 + Math.random() * 4.5, Math.sin(a) * sp,
          0.44, i % 3 === 0 ? 1.2 : 0.95, i % 3 === 0 ? this.starSpriteMat : primary, -9.0);
      }
      if (this.terrainParticlesEnabled) {
        for (let i = 0; i < 3; i++) {
          this.emitParticle(pos.x + (Math.random() - 0.5) * 1.1, pos.y + 0.55, pos.z + (Math.random() - 0.5) * 1.1,
            (Math.random() - 0.5) * 2.8, 1.8, (Math.random() - 0.5) * 2.8, 0.55, 1.85, this.driftSmoke);
        }
      }
      return;
    }
    if (style === 'cheat_box') {
      this.spawnHitFlash(pos, 0xff4470, 3.1);
      this.spawnImpactRing(pos, 0xff3864, 1.35, 7.5);
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 4.2 + Math.random() * 4.0;
        const flutter = i % 2 === 0;
        this.emitParticle(pos.x, pos.y + 0.75, pos.z, Math.cos(a) * sp, 4.0 + Math.random() * 4.5, Math.sin(a) * sp,
          0.48, 1.15, flutter ? this.confettiMats[i % this.confettiMats.length] : this.sparkCrimsonMat, -9.5, flutter);
      }
      if (this.terrainParticlesEnabled) {
        this.emitParticle(pos.x, pos.y + 0.6, pos.z, 0, 1.8, 0, 0.55, 2.0, this.driftSmoke);
      }
      return;
    }
    if (style === 'launch') {
      this.spawnHitFlash(pos, 0xff8a2b, 3.9);
      this.spawnImpactRing(pos, 0xff7b1c, 1.6, 9.5);
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 4.0 + Math.random() * 5.2;
        this.emitParticle(pos.x, pos.y + 0.9, pos.z, Math.cos(a) * sp, 5.5 + Math.random() * 5.0, Math.sin(a) * sp,
          0.48, i % 3 === 0 ? 1.25 : 1.0, i % 3 === 0 ? this.starSpriteMat : this.sparkOrangeMat, -9.0);
      }
      if (this.terrainParticlesEnabled) {
        for (let i = 0; i < 4; i++) {
          this.emitParticle(pos.x + (Math.random() - 0.5) * 1.4, pos.y + 0.7, pos.z + (Math.random() - 0.5) * 1.4,
            (Math.random() - 0.5) * 2.5, 3.0 + Math.random() * 2.0, (Math.random() - 0.5) * 2.5,
            0.78, 2.35, this.volcanoSmoke[2]);
        }
      }
      return;
    }
    if (style === 'flat') {
      this.spawnHitFlash(pos, 0xffe28a, 2.9);
      this.spawnImpactRing(pos, 0xe8d4a0, 1.6, 8.5);
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 3.8 + (i % 3) * 1.5;
        this.emitParticle(pos.x + Math.cos(a) * 0.7, pos.y + 0.25, pos.z + Math.sin(a) * 0.7,
          Math.cos(a) * sp, 1.3 + (i % 2) * 0.9, Math.sin(a) * sp,
          0.52, i % 3 === 0 ? 1.05 : 1.45, i % 3 === 0 ? this.starSpriteMat : this.driftDirt, -4.5);
      }
      return;
    }
    if (style === 'electric') {
      this.spawnHitFlash(pos, 0x7beeff, 3.2);
      this.spawnImpactRing(pos, 0x7beeff, 1.2, 6.5);
      for (let i = 0; i < sparks; i++) {
        const a = (i / sparks) * Math.PI * 2;
        const sp = 4.2 + Math.random() * 4.5;
        this.emitParticle(pos.x, pos.y + 0.7, pos.z, Math.cos(a) * sp, 3.2 + Math.random() * 4.0, Math.sin(a) * sp,
          0.34, i % 2 === 0 ? 1.25 : 0.95, i % 2 === 0 ? this.shockArcMat : this.sparkBlueMat, -7.5);
      }
      return;
    }
    // Ink burst
    this.spawnImpactRing(pos, 0x2c1654, 1.1, 5.5);
    for (let i = 0; i < sparks; i++) {
      const a = (i / sparks) * Math.PI * 2;
      const sp = 2.6 + Math.random() * 3.4;
      this.emitParticle(pos.x + Math.cos(a) * 0.4, pos.y + 0.9, pos.z + Math.sin(a) * 0.4,
        Math.cos(a) * sp, 3.2 + Math.random() * 2.8, Math.sin(a) * sp,
        0.55, i % 3 === 0 ? 1.55 : 1.15, i % 3 === 0 ? this.inkBurst : this.inkSplatMat, i % 3 === 0 ? 0 : -11.0);
    }
  }

  public spawnLightningBolt(pos: THREE.Vector3): void {
    const bolt = this.lightningBolts.find(entry => entry.life <= 0) ?? this.lightningBolts[0];
    if (bolt) {
      bolt.life = 0.40;
      bolt.group.position.copy(pos);
      bolt.group.rotation.y = Math.random() * Math.PI * 2;
      bolt.mat.opacity = 0.95;
      bolt.group.visible = true;
    }
    this.spawnImpactRing(pos, 0x7beeff, 1.1, 6);
    const sparks = this.activePoolLimit >= 96 ? 12 : 6;
    for (let i = 0; i < sparks; i++) {
      const a = (i / sparks) * Math.PI * 2;
      const sp = 4.5 + Math.random() * 5.5;
      this.emitParticle(
        pos.x,
        pos.y + 0.75 + (i % 3) * 0.45,
        pos.z,
        Math.cos(a) * sp,
        3.5 + Math.random() * 5,
        Math.sin(a) * sp,
        0.34,
        1.1,
        i % 2 === 0 ? this.blueMat : this.windMat,
        -8,
        false,
        true,
      );
    }
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setQuality(level: QualityLevel): void {
    this.drawLegacyShadows = level !== 'ultra';
    for (const shadow of this.shadows) shadow.visible = this.drawLegacyShadows;
    this.activePoolLimit = QUALITY_POOL_CAP[level] ?? QUALITY_POOL_CAP.high;
    this.skidmarksEnabled = level !== 'low';
    this.terrainParticlesEnabled = level !== 'low';
    this.skidMesh.visible = this.skidmarksEnabled;
    for (const trail of this.exhaust) {
      trail.mesh.visible = level !== 'low';
      if (level === 'low') trail.reset();
    }

    // Deactivate excess particles if downgraded mid-race
    for (let i = this.activePoolLimit; i < this.particles.length; i++) {
      if (this.particles[i].active) {
        this.particles[i].active = false;
        this.particles[i].mesh.visible = false;
      }
    }
  }

  private emitParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    scale: number,
    mat: THREE.Material,
    gravity = 0,
    flutter = false,
    streak = false,
  ): void {
    const limit = Math.min(this.activePoolLimit, this.particles.length);
    if (limit <= 0) return;

    let chosenIdx = this.poolCursor % limit;
    let slot = this.particles[chosenIdx];
    let minLife = Infinity;
    for (let step = 0; step < limit; step++) {
      const idx = (this.poolCursor + step) % limit;
      const p = this.particles[idx];
      if (!p.active) {
        slot = p;
        chosenIdx = idx;
        break;
      }
      if (p.life < minLife) {
        minLife = p.life;
        slot = p;
        chosenIdx = idx;
      }
    }
    this.poolCursor = (chosenIdx + 1) % limit;
    slot.active = true;
    slot.life = life;
    slot.maxLife = life;
    slot.baseScale = scale;
    slot.gravity = gravity;
    slot.flutter = flutter;
    slot.plume = mat === this.volcanoSmoke[3];
    slot.streak = streak;
    slot.vel.set(vx, vy, vz);
    slot.mesh.geometry = flutter ? this.confettiGeo : this.sprites.has(mat) ? this.effectGeo : streak ? this.starGeo : this.sparkGeo;
    slot.mesh.material = mat;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(0, 0, 0);
    slot.mesh.scale.setScalar(scale);
    slot.mesh.updateMatrix();
    slot.mesh.visible = true;
  }

  private updateTireTrail(wheel: number, kart: KartEntity, offset: number, scale: number): void {
    const trail = this.tireTrails[wheel];
    const contact = (point: THREE.Vector3, side: number) => {
      point.set(offset + side * 0.14 * scale, 0.045, -0.72 * scale)
        .applyQuaternion(kart.visual.root.quaternion).add(kart.renderPos);
    };
    contact(this.trailLeft, -1);
    contact(this.trailRight, 1);
    const distanceSq = this.trailLeft.distanceToSquared(trail.left);
    if (trail.active && distanceSq < 0.16) return;
    if (trail.active && distanceSq < 100) {
      let vertex = this.skidCursor * 6;
      const uploadStart = vertex * this.skidPositions.itemSize;
      for (const p of [trail.left, trail.right, this.trailLeft, trail.right, this.trailRight, this.trailLeft]) {
        this.skidPositions.setXYZ(vertex++, p.x, p.y, p.z);
      }
      this.skidPositions.addUpdateRange(uploadStart, 6 * this.skidPositions.itemSize);
      this.skidPositions.needsUpdate = true;
      this.skidGeo.setDrawRange(0, Math.max(vertex, this.skidGeo.drawRange.count));
      this.skidCursor = (this.skidCursor + 1) % MAX_SKIDMARKS;
    }
    trail.left.copy(this.trailLeft);
    trail.right.copy(this.trailRight);
    trail.active = true;
  }

  spawnExplosion(pos: THREE.Vector3, color = 0xff5a1f): void {
    const mat = color === 0x2a8cff ? this.blueMat : color === 0xffd838 ? this.boostMat : this.boomMat;
    this.spawnImpactRing(pos, color, 1.4, color === 0x2a8cff ? 9 : 7);

    const dome = this.blastDomes.find(entry => entry.life <= 0) ?? this.blastDomes[0];
    if (dome) {
      const isBlue = color === 0x2a8cff;
      const isBomb = color === 0xff5a1f;
      dome.duration = isBlue ? 0.56 : isBomb ? 0.48 : 0.42;
      dome.life = dome.duration;
      dome.maxScale = isBlue ? 5.4 : isBomb ? 4.3 : 2.8;
      dome.group.position.set(pos.x, pos.y + 0.35, pos.z);
      dome.group.scale.setScalar(0.55);
      dome.outer.color.setHex(color);
      dome.outer.opacity = isBlue ? 0.54 : 0.48;
      dome.inner.color.setHex(isBlue ? 0xd9f7ff : 0xfff3b8);
      dome.inner.opacity = 0.78;
      dome.ringMat.color.setHex(isBlue ? 0x6ce2ff : color === 0xffd838 ? 0xffe468 : 0xff9a38);
      dome.ringMat.opacity = 0.88;
      dome.baseMat.color.setHex(isBlue ? 0x2a8cff : color);
      dome.baseMat.opacity = 0.55;
      dome.ringMesh.scale.setScalar(1);
      dome.ringMesh.rotation.y = 0;
      dome.group.visible = true;
    }

    const sparks = this.activePoolLimit >= 96 ? 14 : 8;
    for (let i = 0; i < sparks; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 5 + Math.random() * 11;
      this.emitParticle(
        pos.x,
        pos.y + 0.6,
        pos.z,
        Math.cos(a) * sp,
        3 + Math.random() * 8,
        Math.sin(a) * sp,
        0.45 + Math.random() * 0.25,
        0.9 + Math.random() * 1.35,
        mat,
        -6.0,
      );
    }
    for (let i = 0; this.terrainParticlesEnabled && i < 3; i++) {
      this.emitParticle(pos.x + (Math.random() - 0.5) * 2, pos.y + 0.9, pos.z + (Math.random() - 0.5) * 2,
        (Math.random() - 0.5) * 2, 1.4, (Math.random() - 0.5) * 2, 0.64, 2.3, this.driftSmoke);
    }
  }

  emitProjectileTrail(pos: THREE.Vector3, velocity: THREE.Vector3, kind: 'red' | 'green' | 'blue' | 'bomb'): void {
    if (!this.terrainParticlesEnabled || this.cameraPosition.distanceToSquared(pos) > 85 ** 2) return;
    const material = kind === 'blue' ? this.blueMat : kind === 'green' ? this.greenShellGlow : kind === 'bomb' ? this.orangeMat : this.boomMat;
    this.emitParticle(pos.x, pos.y + 0.12, pos.z, velocity.x * -0.07, 0.55, velocity.z * -0.07,
      kind === 'blue' ? 0.32 : 0.22, kind === 'blue' ? 1.15 : 0.67, material);
  }

  emitItemFeedback(pos: THREE.Vector3, kind: 'pickup' | 'boost' | 'star' | 'lightning' | 'ink' | 'trap' | 'block'): void {
    if (this.cameraPosition.distanceToSquared(pos) > 85 ** 2) return;
    if (kind === 'pickup') {
      this.spawnImpactRing(pos, 0xffe468, 0.9, 4.5);
      const shards = this.activePoolLimit >= 96 ? 10 : 5;
      for (let i = 0; i < shards; i++) {
        const a = (i / shards) * Math.PI * 2;
        const sp = 3.2 + (i % 3) * 1.1;
        this.emitParticle(
          pos.x + Math.cos(a) * 0.45,
          pos.y + 0.5,
          pos.z + Math.sin(a) * 0.45,
          Math.cos(a) * sp,
          3.4 + (i % 3) * 0.9,
          Math.sin(a) * sp,
          0.42,
          1.1,
          this.confettiMats[i % this.confettiMats.length],
          -9.5,
          true,
        );
      }
      return;
    }
    const material = kind === 'ink' ? this.inkBurst : kind === 'lightning' || kind === 'block' ? this.blueMat :
      kind === 'boost' ? this.orangeMat : this.boostMat;
    const count = this.activePoolLimit >= 96 ? 9 : 5;
    for (let i = 0; i < count; i++) {
      const a = i / count * Math.PI * 2;
      const speed = kind === 'boost' || kind === 'lightning' ? 5 : 3.2;
      const spread = kind === 'ink' ? 0.35 : 0.55;
      const startY = kind === 'lightning' ? 2.8 + (i % 3) * .34 : kind === 'trap' ? 0.24 : 0.8;
      this.emitParticle(pos.x + Math.cos(a) * spread, pos.y + startY, pos.z + Math.sin(a) * spread,
        Math.cos(a) * speed, kind === 'lightning' ? -5 : 2.1 + (i % 3) * .45,
        Math.sin(a) * speed, kind === 'ink' ? 0.65 : 0.32 + (i % 3) * 0.035,
        kind === 'ink' ? 1.65 : kind === 'lightning' ? 1.05 : 0.86, material, kind === 'ink' ? 0 : -5, false, kind === 'lightning' || kind === 'block');
    }
  }

  emitDrivingFeedback(kart: KartEntity, kind: DrivingEffect): void {
    const pos = kart.renderPos;
    if (this.cameraPosition.distanceToSquared(pos) > 61 ** 2) return;
    const material = kind === 'water' ? this.driftSpray : kind === 'wall' || kind === 'bump' ? this.orangeMat :
      kind === 'jump' || kind === 'trick' || kind === 'reset' ? this.blueMat : this.driftSmoke;
    const small = kind === 'brake' || kind === 'land';
    const count = this.terrainParticlesEnabled ? (small ? 5 : 8) : small ? 0 : 4;
    for (let i = 0; i < count; i++) {
      const a = i * 2.4;
      const speed = small ? 1.8 : 3.2;
      this.emitParticle(pos.x + Math.cos(a) * .46, pos.y + .18, pos.z + Math.sin(a) * .46,
        Math.cos(a) * speed, (kind === 'reset' ? 3.5 : 1.1) + i % 3, Math.sin(a) * speed,
        small ? .37 : .48, small ? 1.1 : .83, material, kind === 'reset' ? 0 : -5,
        false, kind === 'wall' || kind === 'bump');
    }
  }

  spawnVolcanoImpactSmoke(pos: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      this.emitParticle(
        pos.x + (Math.random() - 0.5) * 7,
        pos.y + 0.3,
        pos.z + (Math.random() - 0.5) * 7,
        (Math.random() - 0.5) * 8.5,
        4.5 + Math.random() * 4.5,
        (Math.random() - 0.5) * 8.5,
        1.25 + Math.random() * 0.4,
        4.6 + Math.random() * 1.4,
        this.volcanoSmoke[3],
        0.55,
      );
    }
  }

  spawnVolcanoImpactSparks(pos: THREE.Vector3): void {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
      const sp = 5.5 + Math.random() * 9.5;
      this.emitParticle(
        pos.x,
        pos.y + 0.55,
        pos.z,
        Math.cos(a) * sp,
        5.0 + Math.random() * 7.5,
        Math.sin(a) * sp,
        0.5 + Math.random() * 0.32,
        1.5 + Math.random() * 1.1,
        i % 3 === 0 ? this.boostMat : this.orangeMat,
        -11.0,
      );
    }
  }

  spawnVolcanoPlume(pos: THREE.Vector3, strength: number): void {
    const limit = Math.floor(this.activePoolLimit * 0.42);
    let active = 0;
    for (const particle of this.particles) {
      if (particle.active && particle.plume && ++active >= limit) return;
    }
    this.emitParticle(pos.x + (Math.random() - 0.5) * 7, pos.y + 1.3, pos.z + (Math.random() - 0.5) * 7,
      3.5 + Math.random() * 3.0, 11 + Math.random() * 5, 1 + Math.random() * 2.5,
      4.4 + strength * 1.35, 22 + strength * 18, this.volcanoSmoke[3], -0.65);
  }

  spawnVolcanoTrail(pos: THREE.Vector3): void {
    this.emitParticle(pos.x, pos.y, pos.z, (Math.random() - 0.5) * 4.5, 1.2 + Math.random() * 2, (Math.random() - 0.5) * 4.5,
      0.52, 1.45 + Math.random() * 1.85, this.boomMat, -4.5);
    if (Math.random() < 0.72) {
      this.emitParticle(
        pos.x + (Math.random() - 0.5) * 1.4,
        pos.y + 0.25,
        pos.z + (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 3.2,
        3.2 + Math.random() * 2.5,
        (Math.random() - 0.5) * 3.2,
        1.1 + Math.random() * 0.55,
        3.6 + Math.random() * 2.2,
        this.volcanoSmoke[2],
        0.75,
      );
    }
  }

  spawnIceSlamPuff(pos: THREE.Vector3): void {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.2;
      const sp = 4.0 + Math.random() * 5.2;
      this.emitParticle(
        pos.x + Math.cos(a) * 1.1,
        pos.y + 0.3,
        pos.z + Math.sin(a) * 1.1,
        Math.cos(a) * sp,
        1.4 + Math.random() * 2.4,
        Math.sin(a) * sp,
        0.48 + Math.random() * 0.22,
        1.55 + Math.random() * 0.65,
        this.icePuffMat,
        -2.5,
      );
    }
  }

  /**
   * Emits golden dizzy sparks around a kart when passing through an NPC obstacle.
   */
  spawnStunSparks(pos: THREE.Vector3): void {
    this.spawnHitFlash(pos, 0xffe44d, 2.5);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const sp = 3.5 + Math.random() * 4.5;
      this.emitParticle(
        pos.x,
        pos.y + 1.0,
        pos.z,
        Math.cos(a) * sp,
        2.5 + Math.random() * 4.0,
        Math.sin(a) * sp,
        0.38 + Math.random() * 0.2,
        i % 2 === 0 ? 1.1 : 0.9,
        i % 2 === 0 ? this.starSpriteMat : this.sparkYellowMat,
        -4.0,
      );
    }
  }

  spawnFinishConfetti(pos: THREE.Vector3): void {
    const count = 48;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 9.5;
      const mat = this.confettiMats[i % this.confettiMats.length];
      this.emitParticle(
        pos.x + (Math.random() - 0.5) * 2.2,
        pos.y + 1.6 + Math.random() * 1.4,
        pos.z + (Math.random() - 0.5) * 2.2,
        Math.cos(a) * sp,
        7.0 + Math.random() * 8.5,
        Math.sin(a) * sp,
        1.4 + Math.random() * 0.9,
        1.0 + Math.random() * 0.45,
        mat,
        -7.2,
        true,
      );
    }
  }

  private getOffroadTerrainMaterial(trackId?: string): THREE.Material {
    const key = trackId ? baseTrackKey(trackId) : '';
    if (trackId && isGlacierTrack(trackId)) return this.snowMat;
    if (key === 'port' || key === 'volcano') return this.sandMat;
    return Math.random() < 0.55 ? this.grassMat : this.mudMat;
  }

  update(karts: KartEntity[], dt: number, elapsed: number, camera: THREE.Camera, trackId?: string,
    heroSurface?: { kart: KartEntity; material: TireSurface }): void {
    this.cameraPosition.copy(camera.position);
    const ice = trackId !== undefined && isGlacierTrack(trackId);
    for (const impact of this.impacts) {
      if (impact.life <= 0) continue;
      impact.life = Math.max(0, impact.life - dt);
      const { mesh } = impact;
      const progress = 1 - impact.life / 0.42;
      mesh.scale.setScalar(1.1 + (1 - (1 - progress) ** 2) * impact.growth);
      mesh.material.opacity = (1 - progress) ** 2 * 0.78;
      mesh.visible = impact.life > 0;
    }
    for (const dome of this.blastDomes) {
      if (dome.life <= 0) continue;
      dome.life = Math.max(0, dome.life - dt);
      const progress = 1 - dome.life / Math.max(0.1, dome.duration);
      const ease = 1 - (1 - progress) ** 3;
      dome.group.scale.setScalar(0.55 + ease * dome.maxScale);
      dome.ringMesh.scale.setScalar(0.9 + ease * 0.45);
      dome.ringMesh.rotation.y += dt * 4.8;
      dome.outer.opacity = (1 - progress) ** 1.6 * 0.52;
      dome.inner.opacity = (1 - progress) ** 2.3 * 0.78;
      dome.ringMat.opacity = (1 - progress) ** 1.4 * 0.88;
      dome.baseMat.opacity = (1 - progress) ** 1.8 * 0.55;
      dome.group.visible = dome.life > 0;
    }
    for (const bolt of this.lightningBolts) {
      if (bolt.life <= 0) continue;
      bolt.life = Math.max(0, bolt.life - dt);
      const ratio = bolt.life / 0.40;
      const flicker = 0.55 + 0.45 * Math.sin(elapsed * 75 + bolt.life * 40);
      bolt.mat.opacity = ratio * Math.max(0.25, flicker);
      bolt.group.rotation.y += dt * 11;
      bolt.group.visible = bolt.life > 0;
    }
    for (const flash of this.hitFlashes) {
      if (flash.life <= 0) continue;
      flash.life = Math.max(0, flash.life - dt);
      const p = 1 - flash.life / 0.24;
      const s = 0.65 + (1 - (1 - p) ** 2) * flash.maxScale;
      flash.mesh.quaternion.copy(camera.quaternion);
      flash.mesh.rotateZ(p * 1.4);
      flash.mesh.scale.setScalar(s);
      flash.mesh.material.opacity = (1 - p) ** 1.5 * 0.96;
      flash.mesh.visible = flash.life > 0;
    }
    for (const wave of this.waves) {
      if (wave.life <= 0) continue;
      wave.life = Math.max(0, wave.life - dt);
      const progress = 1 - wave.life / 0.55;
      const radius = 2 + progress * 35;
      wave.root.scale.set(radius, 1 + progress * 3, radius);
      wave.material.opacity = (1 - progress) ** 2 * 0.38;
      wave.root.visible = wave.life > 0;
    }
    for (let i = 0; i < karts.length; i++) {
      const k = karts[i];
      const v = k.visual;
      const near = camera.position.distanceToSquared(k.renderPos) < 70 ** 2;
      const surface = heroSurface?.kart === k ? heroSurface.material : undefined;

      // Ground shadow
      const sh = this.shadows[i];
      if (sh && this.drawLegacyShadows) {
        sh.position.set(k.renderPos.x, k.renderPos.y + 0.06, k.renderPos.z);
        sh.rotation.y = k.renderYaw;
        const sc = k.scaleBigTimer > 0 ? 1.65 : k.scaleSmallTimer > 0 ? 0.6 : 1.0;
        sh.scale.setScalar(sc);
      }

      // 1) Autopilot Missile Transformation
      const isMissile = k.autopilotTimer > 0;
      for (let c = 0; c < v.chassisGroup.children.length; c++) {
        const ch = v.chassisGroup.children[c];
        if (ch !== v.missileMesh && ch !== v.flameL && ch !== v.flameR) {
          ch.visible = !isMissile;
        }
      }
      v.driverGroup.visible = !isMissile;
      if (v.missileMesh) {
        v.missileMesh.visible = isMissile;
        if (isMissile) {
          v.missileMesh.rotation.z += dt * 5.2;
        }
      }
      const cone = this.missileCones[i];
      if (cone) {
        cone.visible = isMissile;
        if (isMissile) {
          cone.position.set(
            k.renderPos.x + Math.sin(k.renderYaw) * 0.45,
            k.renderPos.y + 0.58,
            k.renderPos.z + Math.cos(k.renderYaw) * 0.45,
          );
          cone.rotation.set(0, k.renderYaw, 0);
          cone.scale.setScalar(1 + Math.sin(elapsed * 24) * 0.08);
        }
      }

      // 2) Thunder Cloud Overhead (real 3D prop_thundercloud mesh if available, else fallback sphere cloud)
      const hasCloud = k.thunderCloudTimer > 0;
      if (this.prevThunderActive[i] && !hasCloud && (k.spinoutTimer > 0.3 || k.scaleSmallTimer > 0.3)) {
        this.spawnLightningBolt(k.renderPos);
      }
      this.prevThunderActive[i] = hasCloud;
      const urgentCloud = hasCloud && k.thunderCloudTimer < 2.4;
      if (v.cloudMesh) {
        v.cloudMesh.visible = hasCloud;
        if (hasCloud) {
          v.cloudMesh.position.y = 1.95 + Math.sin(elapsed * (urgentCloud ? 16 : 8)) * (urgentCloud ? 0.2 : 0.14);
          v.cloudMesh.rotation.y = elapsed * (urgentCloud ? 4.2 : 2.0);
        }
        if (this.clouds[i]) this.clouds[i].visible = false;
      } else {
        const cl = this.clouds[i];
        if (cl) {
          if (hasCloud) {
            cl.visible = true;
            cl.position.set(
              k.renderPos.x,
              k.renderPos.y + 2.6 + Math.sin(elapsed * (urgentCloud ? 16 : 8)) * (urgentCloud ? 0.2 : 0.15),
              k.renderPos.z,
            );
            cl.rotation.y = elapsed * (urgentCloud ? 4.2 : 2.0);
          } else {
            cl.visible = false;
          }
        }
      }

      // 3) Lucky Star Rainbow Shimmer across matColors
      if (k.invincibleTimer > 0) {
        const hue = ((this.starHues[i] ?? 0) + dt * 2.4) % 1;
        this.starHues[i] = hue;
        this.tmpColor.setHSL(hue, 0.9, 0.68);
        this.tmpEmissive.setHSL(hue, 0.95, 0.35);
        for (let m = 0; m < v.matColors.length; m++) {
          const mc = v.matColors[m];
          mc.mat.color.copy(this.tmpColor);
          if ('emissive' in mc.mat && mc.mat.emissive) {
            mc.mat.emissive.copy(this.tmpEmissive);
          }
        }
        this.activeRainbowMats[i] = v.matColors;
        this.wasRainbow[i] = true;
      } else if (this.wasRainbow[i]) {
        for (let m = 0; m < v.matColors.length; m++) {
          const mc = v.matColors[m];
          mc.mat.color.copy(mc.baseColor);
          if ('emissive' in mc.mat && mc.mat.emissive && mc.baseEmissive) {
            mc.mat.emissive.copy(mc.baseEmissive);
          }
        }
        this.activeRainbowMats[i] = null;
        this.wasRainbow[i] = false;
      }

      // 4) Exhaust Flames on tailL / tailR
      const slipstreamActive = Boolean((k as { slipstreamActive?: boolean }).slipstreamActive);
      const showFlames =
        k.boostTimer > 0 ||
        k.invincibleTimer > 0 ||
        k.autopilotTimer > 0 ||
        slipstreamActive;
      if (v.flameL && v.flameR) {
        v.flameL.visible = showFlames;
        v.flameR.visible = showFlames;
        if (showFlames) {
          const power = k.boostTimer > 0 || k.autopilotTimer > 0 ? 1 : 0.72;
          const pulse = elapsed * 39 + i;
          const flickXY = 0.94 + Math.sin(pulse * 0.59) * 0.09;
          v.flameL.scale.set(flickXY, flickXY, power * (1.07 + Math.sin(pulse) * 0.16));
          v.flameR.scale.set(flickXY, flickXY, power * (1.07 + Math.sin(pulse + 0.8) * 0.16));

          const theme = getCharacterFlameTheme(k.character.key);
          const flameHex = k.invincibleTimer > 0
            ? 0xffe44d
            : k.autopilotTimer > 0
              ? 0xff7020
              : v.flameColor ?? theme.core;
          (v.flameL.material as THREE.MeshBasicMaterial).color.setHex(flameHex);
          (v.flameR.material as THREE.MeshBasicMaterial).color.setHex(flameHex);
          if (near && k.boostTimer > 0 && Math.random() < 1 - Math.exp(-15 * dt)) {
            const sparkHex = v.flameColor ?? theme.spark;
            let mat = this.charFlameMaterials.get(sparkHex);
            if (!mat) {
              mat = this.canvasSprite(this.glowSpriteTex, sparkHex, 0.92, true);
              this.charFlameMaterials.set(sparkHex, mat);
            }
            const sinY = Math.sin(k.renderYaw);
            const cosY = Math.cos(k.renderYaw);
            const nozzle = Math.random() < 0.5 ? -0.26 : 0.26;
            this.emitParticle(
              k.renderPos.x - sinY * 1.15 + cosY * nozzle + (Math.random() - 0.5) * 0.14,
              k.renderPos.y + 0.34 + Math.random() * 0.12,
              k.renderPos.z - cosY * 1.15 - sinY * nozzle + (Math.random() - 0.5) * 0.14,
              -sinY * 5.2 + (Math.random() - 0.5) * 1.6,
              0.8 + Math.random() * 1.2,
              -cosY * 5.2 + (Math.random() - 0.5) * 1.6,
              0.24,
              0.52,
              mat,
            );
          }
        }
      }

      // 5) Jump-Pad Air Trick 360° Flip (rotations are driven by KartPhysics.updateVisual)
      const airTrickTimer = (k as { airTrickTimer?: number }).airTrickTimer ?? 0;
      if (airTrickTimer > 0) {
        const progress = 1 - Math.min(1, airTrickTimer / 0.55);
        v.chassisGroup.rotation.x = -progress * Math.PI * 2;
      }

      // 5b) Victim-side Hit State Transitions & Ongoing VFX (Squash, Launch Smoke, Spinout Dust, Shock Arcs, Ink Drips)
      const isFlat = k.scaleFlatTimer > 0;
      if (!this.prevFlatActive[i] && isFlat) {
        this.spawnHitImpact(k.renderPos, 'flat');
      }
      this.prevFlatActive[i] = isFlat;

      const isLaunched = k.launchTimer > 0;
      if (!this.prevLaunchActive[i] && isLaunched) {
        this.spawnHitImpact(k.renderPos, 'launch');
      }
      this.prevLaunchActive[i] = isLaunched;
      if (near && isLaunched && Math.random() < 1 - Math.exp(-16 * dt)) {
        const sparkEmber = Math.random() < 0.35;
        this.emitParticle(
          k.renderPos.x + (Math.random() - 0.5) * 0.7,
          k.renderPos.y + 0.55,
          k.renderPos.z + (Math.random() - 0.5) * 0.7,
          (Math.random() - 0.5) * 1.8,
          1.4 + Math.random() * 1.6,
          (Math.random() - 0.5) * 1.8,
          sparkEmber ? 0.38 : 0.62,
          sparkEmber ? 0.95 : 1.65,
          sparkEmber ? this.sparkOrangeMat : this.volcanoSmoke[2],
        );
      }

      if (near && k.spinoutTimer > 0 && k.grounded && Math.random() < 1 - Math.exp(-12 * dt)) {
        const side = Math.random() * Math.PI * 2;
        const isStar = Math.random() < 0.42;
        this.emitParticle(
          k.renderPos.x + Math.cos(side) * 0.75,
          k.renderPos.y + (isStar ? 1.15 : 0.2),
          k.renderPos.z + Math.sin(side) * 0.75,
          Math.cos(side) * 2.2,
          isStar ? 2.4 : 0.85,
          Math.sin(side) * 2.2,
          isStar ? 0.38 : 0.46,
          isStar ? 0.92 : 1.15,
          isStar ? this.starSpriteMat : this.driftSmoke,
          isStar ? -6 : 0,
        );
      }

      if (near && k.scaleSmallTimer > 0) {
        const shockRate = k.scaleSmallTimer > 2.5 ? 15 : 6;
        if (Math.random() < 1 - Math.exp(-shockRate * dt)) {
          const ang = Math.random() * Math.PI * 2;
          const isArc = Math.random() < 0.55;
          this.emitParticle(
            k.renderPos.x + Math.cos(ang) * 0.55,
            k.renderPos.y + 0.55 + Math.random() * 0.45,
            k.renderPos.z + Math.sin(ang) * 0.55,
            Math.cos(ang) * 3.2,
            2.0 + Math.random() * 2.2,
            Math.sin(ang) * 3.2,
            0.24,
            isArc ? 1.1 : 0.72,
            isArc ? this.shockArcMat : this.sparkBlueMat,
            -4,
          );
        }
      }

      const isInked = k.inkedTimer > 0;
      if (!this.prevInkedActive[i] && isInked) {
        this.spawnHitImpact(k.renderPos, 'ink');
      }
      this.prevInkedActive[i] = isInked;
      if (near && isInked && Math.random() < 1 - Math.exp(-9 * dt)) {
        const ang = Math.random() * Math.PI * 2;
        this.emitParticle(
          k.renderPos.x + Math.cos(ang) * 0.65,
          k.renderPos.y + 1.15 + Math.random() * 0.45,
          k.renderPos.z + Math.sin(ang) * 0.65,
          (Math.random() - 0.5) * 1.4,
          0.6 + Math.random() * 0.8,
          (Math.random() - 0.5) * 1.4,
          0.44,
          0.95,
          this.inkSplatMat,
          -10,
        );
      }

      // 6) Orbiting Dizzy Stars on Spinout / NPC Stun
      const dizzy = this.dizzyGroups[i];
      if (dizzy) {
        const isStunned = k.spinoutTimer > 0 || k.npcStunTimer > 0;
        dizzy.visible = isStunned;
        if (isStunned) {
          const scaleY = k.scaleBigTimer > 0 ? 1.55 : k.scaleSmallTimer > 0 ? 0.65 : k.scaleFlatTimer > 0 ? 0.45 : 1.0;
          dizzy.position.set(k.renderPos.x, k.renderPos.y + 2.1 * scaleY, k.renderPos.z);
          dizzy.rotation.y = elapsed * 7.5;
          for (let s = 0; s < dizzy.children.length; s++) {
            const pulse = 0.42 + Math.sin(elapsed * 9 + s * 2.1) * 0.08;
            dizzy.children[s].scale.setScalar(pulse);
            dizzy.children[s].position.y = Math.sin(elapsed * 7 + s * 2.0) * 0.1;
          }
        }
      }

      const backX = -Math.sin(k.renderYaw);
      const backZ = -Math.cos(k.renderYaw);
      const rightX = Math.cos(k.renderYaw);
      const rightZ = -Math.sin(k.renderYaw);

      while (this.tireTrails.length <= i * 2 + 1) {
        this.tireTrails.push({
          left: new THREE.Vector3(),
          right: new THREE.Vector3(),
          active: false,
        });
      }
      if (this.skidmarksEnabled && k.drifting && k.grounded && k.respawnBlinkTimer <= 0 && Math.abs(k.forwardSpeed) > 8) {
        const scale = k.scaleBigTimer > 0 ? 1.45 : k.scaleSmallTimer > 0 ? 0.65 : 1;
        this.updateTireTrail(i * 2, k, -0.62 * scale, scale);
        this.updateTireTrail(i * 2 + 1, k, 0.62 * scale, scale);
      } else {
        this.tireTrails[i * 2].active = false;
        this.tireTrails[i * 2 + 1].active = false;
      }

      if (near && this.terrainParticlesEnabled && k.drifting && k.grounded && k.respawnBlinkTimer <= 0 && Math.random() < 1 - Math.exp(-12 * dt)) {
        const water = surface === 'water' || k.surface === 'water_shallow';
        const smoke = water ? this.driftSpray : ice || surface === 'snow' ? this.driftIce :
          surface === 'grass' ? this.driftGrass : surface === 'sand' || surface === 'gravel' ? this.driftSand :
          surface === 'dirt' || surface === 'mud' || k.surface === 'offroad' ? this.driftDirt : this.driftSmoke;
        for (let wheel = 0; wheel < 2; wheel++) {
          const side = wheel === 0 ? -0.57 : 0.57;
          const anchor = v.rearWheels[wheel];
          if (anchor) anchor.getWorldPosition(this.wheelContact);
          else this.wheelContact.set(side, .3, -.82).applyQuaternion(v.root.quaternion).add(k.renderPos);
          this.wheelContact.y = Math.max(k.renderPos.y + 0.11, this.wheelContact.y - 0.22);
          this.emitParticle(this.wheelContact.x, this.wheelContact.y, this.wheelContact.z,
            backX * 2.2 + rightX * side * 0.95 - k.vel.x * .035, water ? 1.5 : .53,
            backZ * 2.2 + rightZ * side * 0.95 - k.vel.z * .035, water ? .32 : .61, .52, smoke,
            water ? -5.2 : 0);
        }
      }

      this.driftCharges[i]?.update(k, dt, elapsed, near, (pos, level, burst) => {
        const mat = level >= 2 ? this.orangeMat : this.blueMat;
        const count = burst ? (this.terrainParticlesEnabled ? 5 : 3) : 1;
        for (let p = 0; p < count; p++) {
          const outward = (Math.random() - 0.5) * (burst ? 7 : 3);
          const wake = 4 + Math.random() * (burst ? 9 : 3);
          this.emitParticle(pos.x, pos.y, pos.z, backX * wake + rightX * outward, 0.6 + Math.random() * 2.7,
            backZ * wake + rightZ * outward, burst ? 0.36 : 0.20, burst ? 1.13 : 0.78, mat, -6.5, false, true);
        }
      });
      if (near && (k.invincibleTimer > 0 || k.thunderCloudTimer > 0) && Math.random() < 1 - Math.exp(-(k.thunderCloudTimer > 0 && k.thunderCloudTimer < 2.4 ? 16 : 9) * dt)) {
        const electrical = k.thunderCloudTimer > 0;
        const side = Math.sin(elapsed * 8 + i) * 0.6;
        const mat = electrical
          ? this.blueMat
          : this.confettiMats[Math.floor(elapsed * 12 + i) % this.confettiMats.length];
        this.emitParticle(k.renderPos.x + rightX * side, k.renderPos.y + (electrical ? 2.4 : 0.85),
          k.renderPos.z + rightZ * side, backX * 2, electrical ? -5 : 1.6, backZ * 2,
          0.3, electrical ? 0.9 : 1.05, mat, electrical ? 0 : -4, !electrical, electrical);
      }

      // 8) Boost / Slipstream Particles
      if (this.terrainParticlesEnabled) {
        this.exhaust[i]?.update(k, elapsed, near && showFlames && Math.abs(k.forwardSpeed) > 7 && k.respawnBlinkTimer <= 0);
      }
      if (slipstreamActive && k.boostTimer <= 0 && k.autopilotTimer <= 0 && Math.random() < 1 - Math.exp(-14 * dt)) {
        const side = (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.35);
        this.emitParticle(
          k.renderPos.x + rightX * side - backX * 0.4,
          k.renderPos.y + 0.55 + Math.random() * 0.55,
          k.renderPos.z + rightZ * side - backZ * 0.4,
          backX * 8,
          0.2,
          backZ * 8,
          0.16,
          0.8,
          this.terrainParticlesEnabled ? this.speedStreak : this.windMat,
        );
      }

      // 9) Grounded Terrain Particles (Offroad Grass/Mud/Sand/Snow & Shallow Water Splashes)
      if (near && this.terrainParticlesEnabled && k.grounded && Math.abs(k.forwardSpeed) > 6 && Math.random() < 1 - Math.exp(-19 * dt)) {
        if (k.surface === 'water_shallow') {
          for (let w = 0; w < 2; w++) {
            const side = w === 0 ? -0.58 : 0.58;
            this.emitParticle(
              k.renderPos.x + backX * 0.65 + rightX * side + (Math.random() - 0.5) * 0.25,
              k.renderPos.y + 0.16,
              k.renderPos.z + backZ * 0.65 + rightZ * side + (Math.random() - 0.5) * 0.25,
              rightX * side * 2.4 + (Math.random() - 0.5) * 1.5,
              3.2 + Math.random() * 2.4,
              rightZ * side * 2.4 + (Math.random() - 0.5) * 1.5,
              0.32,
              1.35,
              this.waterMat,
              -12.5,
            );
          }
        } else if (k.surface === 'offroad') {
          const tMat = this.getOffroadTerrainMaterial(trackId);
          const side = (Math.random() < 0.5 ? -1 : 1) * 0.58;
          this.emitParticle(
            k.renderPos.x + backX * 0.72 + rightX * side + (Math.random() - 0.5) * 0.25,
            k.renderPos.y + 0.14,
            k.renderPos.z + backZ * 0.72 + rightZ * side + (Math.random() - 0.5) * 0.25,
            backX * 2.0 + (Math.random() - 0.5) * 2.2,
            2.4 + Math.random() * 1.8,
            backZ * 2.0 + (Math.random() - 0.5) * 2.2,
            0.34,
            1.1,
            tMat,
            -11.0,
          );
        }
      }
    }

    // Ambient drifting dark-gray volcanic ash & ember haze near camera
    if (trackId && /(?:^|_)volcano$/.test(trackId) && this.activePoolLimit > 48) {
      this.volcanoAshTimer += dt;
      while (this.volcanoAshTimer >= 0.085) {
        this.volcanoAshTimer -= 0.085;
        const cx = camera.position.x + (Math.random() - 0.5) * 95;
        const cy = camera.position.y + (Math.random() - 0.35) * 28;
        const cz = camera.position.z + (Math.random() - 0.5) * 95;
        const isEmber = Math.random() < 0.22;
        this.emitParticle(
          cx,
          cy,
          cz,
          1.8 + (Math.random() - 0.5) * 2.4,
          isEmber ? 1.4 + Math.random() * 1.6 : -0.45 + Math.random() * 0.65,
          1.2 + (Math.random() - 0.5) * 2.4,
          1.8 + Math.random() * 1.3,
          isEmber ? 0.55 + Math.random() * 0.35 : 0.72 + Math.random() * 0.55,
          isEmber ? this.orangeMat : this.volcanoAshMat,
          0,
          !isEmber,
        );
      }
    }

    if ((ice || trackId === 'abyss' || trackId === 'cavern') && this.terrainParticlesEnabled) {
      this.climateTimer += dt;
      if (this.climateTimer >= 0.13) {
        this.climateTimer -= 0.13;
        camera.getWorldDirection(this.cameraForward);
        const pos = this.atmosphere.copy(camera.position).addScaledVector(this.cameraForward, 14 + Math.random() * 22);
        pos.x += (Math.random() - 0.5) * 32;
        pos.y += (Math.random() - 0.35) * 14;
        pos.z += (Math.random() - 0.5) * 32;
        this.emitParticle(pos.x, pos.y, pos.z, ice ? 1.8 : 0.35, ice ? -0.75 : 0.5, 0.2,
          2.8, ice ? 0.58 : 0.4, ice ? this.snowMat : trackId === 'abyss' ? this.waterMat : this.windMat);
      }
    }

    // Update particles from pool
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
      } else {
        if (p.gravity !== 0) {
          p.vel.y += p.gravity * dt;
        }
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.flutter) {
          p.vel.x += Math.sin(elapsed * 9 + i) * 2.5 * dt;
          p.vel.z += Math.cos(elapsed * 7 + i) * 2.5 * dt;
          p.mesh.rotation.x += 7.5 * dt;
          p.mesh.rotation.y += 5.2 * dt;
        }
        const ratio = p.life / p.maxLife;
        p.mesh.scale.setScalar(ratio * p.baseScale * 1.25);
        if (p.streak) {
          p.mesh.quaternion.setFromUnitVectors(this.streakUp, this.streakDirection.copy(p.vel).normalize());
          p.mesh.scale.x *= 0.31;
          p.mesh.scale.z *= 0.31;
          p.mesh.scale.y *= 1.7 + Math.min(1.3, p.vel.length() * 0.1);
        } else if (p.mesh.geometry === this.effectGeo) {
          p.mesh.quaternion.copy(camera.quaternion);
          if (p.mesh.material === this.speedStreak) {
            p.mesh.rotateZ(Math.PI / 2);
            p.mesh.scale.x *= 0.9;
            p.mesh.scale.y *= 0.4;
          } else if (p.plume) {
            const fade = Math.min(1, (1 - ratio) * 6, ratio * 2.4);
            p.mesh.material = this.volcanoSmoke[Math.min(3, Math.floor(fade * 4))];
            p.mesh.scale.setScalar(p.baseScale * (0.4 + (1 - ratio) * 1.15));
            p.mesh.scale.y *= 1.13;
            p.mesh.rotateZ(i * 0.73 + p.life * 0.25);
          } else {
            p.mesh.scale.setScalar(p.baseScale * (0.68 + 1.18 * (1 - ratio)) * Math.min(1, ratio * 4));
            p.mesh.rotateZ(i * 0.43 + p.life * 0.9);
          }
        }
        p.mesh.updateMatrix();
      }
    }
  }

  public reset(karts?: KartEntity[]): void {
    for (const charge of this.driftCharges) charge.reset();
    this.climateTimer = 0;
    this.volcanoAshTimer = 0;
    for (const impact of this.impacts) {
      impact.life = 0;
      impact.mesh.visible = false;
    }
    for (const dome of this.blastDomes) {
      dome.life = 0;
      dome.group.visible = false;
    }
    for (const bolt of this.lightningBolts) {
      bolt.life = 0;
      bolt.group.visible = false;
    }
    for (const flash of this.hitFlashes) {
      flash.life = 0;
      flash.mesh.visible = false;
    }
    for (const cone of this.missileCones) {
      cone.visible = false;
    }
    for (let i = 0; i < this.prevThunderActive.length; i++) {
      this.prevThunderActive[i] = false;
      this.prevFlatActive[i] = false;
      this.prevLaunchActive[i] = false;
      this.prevInkedActive[i] = false;
    }
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.active = false;
      p.life = 0;
      p.mesh.visible = false;
    }

    for (const trail of this.exhaust) trail.reset();
    for (const wave of this.waves) {
      wave.life = 0;
      wave.root.visible = false;
    }
    this.skidCursor = 0;
    this.skidGeo.setDrawRange(0, 0);
    for (const trail of this.tireTrails) trail.active = false;

    for (let i = 0; i < this.dizzyGroups.length; i++) {
      this.dizzyGroups[i].visible = false;
    }
    for (let i = 0; i < this.clouds.length; i++) {
      this.clouds[i].visible = false;
    }

    const restoreMatColors = (mats: AssembledKart['matColors'] | null | undefined) => {
      if (!mats) return;
      for (let m = 0; m < mats.length; m++) {
        const mc = mats[m];
        mc.mat.color.copy(mc.baseColor);
        if ('emissive' in mc.mat && mc.mat.emissive && mc.baseEmissive) {
          mc.mat.emissive.copy(mc.baseEmissive);
        }
      }
    };

    for (let i = 0; i < this.wasRainbow.length; i++) {
      if (this.wasRainbow[i]) {
        restoreMatColors(this.activeRainbowMats[i]);
        if (karts && karts[i]) {
          restoreMatColors(karts[i].visual.matColors);
        }
      }
      this.wasRainbow[i] = false;
      this.activeRainbowMats[i] = null;
      this.starHues[i] = i * 0.15;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.group.parent?.remove(this.group);
    this.effectGeo.dispose();
    this.chargeGlow.dispose();
    for (const charge of this.driftCharges) charge.dispose();
    this.impactGeometry.dispose();
    for (const impact of this.impacts) impact.mesh.material.dispose();
    for (const dome of this.blastDomes) {
      dome.outer.dispose();
      dome.inner.dispose();
      dome.ringMat.dispose();
      dome.baseMat.dispose();
    }
    this.blastOuterGeo.dispose();
    this.blastRingGeo.dispose();
    this.blastBaseGeo.dispose();
    this.lightningBoltGeo.dispose();
    for (const bolt of this.lightningBolts) bolt.mat.dispose();
    for (const flash of this.hitFlashes) flash.mesh.material.dispose();
    this.dizzySpriteMat.dispose();
    this.missileConeGeo.dispose();
    this.missileConeMat.dispose();
    for (const trail of this.exhaust) trail.dispose();
    this.exhaustMaterial.map?.dispose();
    this.exhaustMaterial.dispose();
    for (const tex of this.ownedEffectTextures) tex.dispose();
    this.ownedEffectTextures.length = 0;
    this.effectMaps.clear();
    this.charFlameMaterials.clear();
    for (const material of this.sprites) material.dispose();
    for (const wave of this.waves) {
      wave.material.dispose();
    }
    this.fallbackSphereGeo.dispose();
    this.sparkGeo.dispose();
    this.confettiGeo.dispose();
    this.starGeo.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.shadowTex.dispose();
    this.cloudGeo.dispose();
    this.cloudMat.dispose();
    this.skidGeo.dispose();
    this.skidMat.dispose();
    this.blueMat.dispose();
    this.orangeMat.dispose();
    this.boostMat.dispose();
    this.boomMat.dispose();
    this.greenShellGlow.dispose();
    this.inkDropMat.dispose();
    this.volcanoAshMat.dispose();
    this.icePuffMat.dispose();
    this.windMat.dispose();
    this.grassMat.dispose();
    this.mudMat.dispose();
    this.sandMat.dispose();
    this.snowMat.dispose();
    this.waterMat.dispose();
    this.dizzyMat.dispose();
    for (const m of this.confettiMats) m.dispose();
  }
}
/*! @preserve provenance:NyxKy */
