/* @internal nk-ref:NyxKy */
import * as THREE from 'three';
import type { KartEntity } from './KartPhysics';

export const DRIFT_COLORS = [0xc1ebff, 0x4bddff, 0xffab43] as const;

export function makeChargeGlow(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  const light = context.createRadialGradient(32, 32, 1, 32, 32, 31);
  light.addColorStop(0, 'rgba(255,255,255,1)');
  light.addColorStop(0.25, 'rgba(255,255,255,.62)');
  light.addColorStop(0.62, 'rgba(255,255,255,.13)');
  light.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = light;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

export class DriftChargeVfx {
  private readonly nozzles: THREE.Sprite[];
  private readonly world = new THREE.Vector3();
  private level = 0;
  private flash = 0;
  private wasDrifting = false;
  private emitTime = 0;

  constructor(root: THREE.Group, texture: THREE.Texture) {
    this.nozzles = [0, 1].map(() => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      sprite.visible = false;
      root.add(sprite);
      return sprite;
    });
  }

  update(kart: KartEntity, dt: number, elapsed: number, nearby: boolean,
    cast: (position: THREE.Vector3, level: number, burst: boolean) => void): void {
    const drifting = kart.drifting && kart.grounded && kart.respawnBlinkTimer <= 0;
    const level = Math.min(2, kart.driftLevel);
    const charge = kart.driftCharge;
    const release = this.wasDrifting && !kart.drifting && kart.boostTimer > 0 && this.level > 0 &&
      kart.respawnBlinkTimer <= 0 && kart.spinoutTimer <= 0;
    const burst = drifting && level > this.level;
    if (burst) this.flash = 0.24;
    if (release) this.flash = 0.19;
    this.flash = Math.max(0, this.flash - dt);
    this.emitTime = Math.max(0, this.emitTime - dt);
    const strength = THREE.MathUtils.clamp(charge * 0.75 + this.flash * 1.6, 0, 1);
    const tint = drifting ? level : this.level;
    const anchors = [kart.visual.flameL ?? kart.visual.tailL, kart.visual.flameR ?? kart.visual.tailR];
    for (let i = 0; i < this.nozzles.length; i++) {
      const sprite = this.nozzles[i];
      const anchor = anchors[i];
      sprite.visible = Boolean(anchor && nearby && ((drifting && charge > 0.06) || this.flash > 0));
      if (!sprite.visible) continue;
      anchor!.getWorldPosition(this.world);
      sprite.position.copy(this.world);
      sprite.material.color.setHex(DRIFT_COLORS[tint]);
      sprite.material.opacity = Math.min(0.96, 0.18 + strength * 0.85);
      const pulse = 0.76 + 0.24 * Math.sin(elapsed * (20 + tint * 7) + i * 0.9);
      const scale = 0.43 + strength * (0.63 + pulse * .28);
      sprite.scale.set(scale, scale * 0.85, 1);
      if ((burst || release || (drifting && tint > 0 && this.emitTime <= 0))) cast(this.world, tint, burst || release);
    }
    if (this.emitTime <= 0) this.emitTime = level >= 2 ? 0.045 : 0.075;
    if (drifting || this.flash <= 0) this.level = level;
    this.wasDrifting = drifting;
  }

  reset(): void {
    this.level = this.flash = this.emitTime = 0;
    this.wasDrifting = false;
    for (const sprite of this.nozzles) sprite.visible = false;
  }

  dispose(): void { for (const sprite of this.nozzles) sprite.material.dispose(); }
}
/*! @preserve nk-sig:NyxKy */
