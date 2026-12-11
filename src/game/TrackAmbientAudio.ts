/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';
import { baseTrackKey } from '../types';
import type { AudioManager } from './AudioManager';

interface AmbientEmitter {
  soundId: number;
  pos: THREE.Vector3;
  maxDist: number;
  vol: number;
  interval: number;
  cooldown: number;
}

export class TrackAmbientAudio {
  private readonly emitters: AmbientEmitter[] = [];
  private sampleTimer = 0;
  public lastPlayedId: number | null = null;

  constructor(
    trackId: string,
    visualScene: THREE.Group,
  ) {
    const key = baseTrackKey(trackId);
    const mirrorSign = visualScene.scale.x < 0 ? -1 : 1;
    const add = (soundId: number, x: number, y: number, z: number, maxDist = 72, vol = 0.34, interval = 7.5) => {
      this.emitters.push({
        soundId,
        pos: new THREE.Vector3(x * mirrorSign, y, z),
        maxDist,
        vol,
        interval,
        cooldown: (this.emitters.length * 1.37) % interval,
      });
    };

    const collectWorldCenters = (pattern: RegExp, maxCount = 6): THREE.Vector3[] => {
      const box = new THREE.Box3();
      const out: THREE.Vector3[] = [];
      visualScene.updateMatrixWorld(true);
      visualScene.traverse((obj) => {
        if (out.length >= maxCount || !obj.name || !pattern.test(obj.name)) return;
        box.setFromObject(obj);
        if (!box.isEmpty()) {
          out.push(box.getCenter(new THREE.Vector3()));
        }
      });
      return out;
    };

    switch (key) {
      case 'port':
        // Exact SceneSoundConfig__1.txt harbor & stadium emitters (20101 waves, 20104 fountain, 20105 crowd, 20102 seagulls)
        add(20101, -56.42, 1.08, -19.43, 85, 0.36, 7.2);
        add(20101, -36.87, 3.44, 135.55, 85, 0.36, 7.8);
        add(20101, 50.90, 3.44, 175.19, 85, 0.36, 7.4);
        add(20104, 79.54, 20.20, 32.70, 62, 0.34, 5.8);
        add(20104, -44.07, 1.27, 122.52, 62, 0.34, 6.2);
        add(20105, 67.23, 20.20, -23.03, 72, 0.30, 8.5);
        add(20105, 104.25, 20.20, -99.10, 72, 0.30, 9.0);
        add(20105, 67.29, 20.20, -99.10, 72, 0.30, 8.7);
        add(20102, 0, 18, 60, 95, 0.28, 10.5);
        break;
      case 'farm': {
        const windmills = collectWorldCenters(/^wmil_mov/i, 2);
        if (windmills.length > 0) {
          for (const p of windmills) {
            this.emitters.push({ soundId: 20201, pos: p, maxDist: 75, vol: 0.34, interval: 7.0, cooldown: 0.8 });
            this.emitters.push({ soundId: 20203, pos: p.clone().add(new THREE.Vector3(-25 * mirrorSign, 0, 25)), maxDist: 78, vol: 0.28, interval: 9.2, cooldown: 3.1 });
          }
        } else {
          add(20201, 197, 22, -84, 80, 0.34, 7.0);
        }
        add(20204, 0, 10, 0, 110, 0.26, 9.8);
        break;
      }
      case 'sky':
        add(20301, 0, 45, 0, 150, 0.28, 8.0);
        add(20302, 85, 40, -65, 130, 0.28, 9.5);
        break;
      case 'manor': {
        const fires = collectWorldCenters(/^(?:bonfire_7_sta|tents_7_mov)/i, 3);
        for (const p of fires) {
          this.emitters.push({ soundId: 20401, pos: p, maxDist: 82, vol: 0.32, interval: 7.4, cooldown: 1.5 });
        }
        add(20402, 0, 18, 0, 140, 0.30, 9.6);
        add(20403, 95, 22, -40, 115, 0.28, 10.5);
        break;
      }
      case 'volcano':
        add(20501, 0, 12, 0, 160, 0.36, 7.5);
        add(20502, -65, 10, 55, 130, 0.34, 8.4);
        break;
      case 'ice': {
        const bears = collectWorldCenters(/^bearking_world/i, 3);
        for (const p of bears) {
          this.emitters.push({ soundId: 20601, pos: p, maxDist: 72, vol: 0.30, interval: 8.6, cooldown: 1.8 });
        }
        add(20602, 0, 8, 0, 135, 0.28, 9.0);
        break;
      }
      case 'mogu': {
        const plats = collectWorldCenters(/^mrpf_mov/i, 3);
        for (const p of plats) {
          this.emitters.push({ soundId: 20701, pos: p, maxDist: 75, vol: 0.28, interval: 8.5, cooldown: 1.2 });
        }
        add(20702, 0, 8, 0, 125, 0.26, 9.8);
        break;
      }
      case 'maple':
        add(20801, 0, 10, 0, 130, 0.28, 8.8);
        break;
      case 'factory': {
        const lamps = collectWorldCenters(/^factory_lamp_0[12]/i, 6);
        const factoryIds = [20901, 20902, 20903, 20905, 20906, 20907];
        if (lamps.length > 0) {
          for (let i = 0; i < lamps.length; i++) {
            this.emitters.push({
              soundId: factoryIds[i % factoryIds.length],
              pos: lamps[i],
              maxDist: 68,
              vol: 0.34,
              interval: 6.4 + (i % 3) * 0.9,
              cooldown: (i * 1.1) % 5.5,
            });
          }
        } else {
          for (let i = 0; i < factoryIds.length; i++) {
            add(factoryIds[i], (i - 2.5) * 45, 0, 0, 95, 0.32, 7.2);
          }
        }
        break;
      }
    }
  }

  public getEmitterCount(): number {
    return this.emitters.length;
  }

  public reset(): void {
    this.sampleTimer = 0;
    this.lastPlayedId = null;
    for (let i = 0; i < this.emitters.length; i++) {
      const em = this.emitters[i];
      em.cooldown = (i * 1.37) % em.interval;
    }
  }

  public update(
    dt: number,
    listenerPos: THREE.Vector3,
    listenerRight: THREE.Vector3,
    audio: AudioManager,
  ): void {
    if (this.emitters.length === 0) return;
    for (let i = 0; i < this.emitters.length; i++) {
      if (this.emitters[i].cooldown > 0) {
        this.emitters[i].cooldown = Math.max(0, this.emitters[i].cooldown - dt);
      }
    }
    this.sampleTimer += dt;
    if (this.sampleTimer < 0.2) return;
    this.sampleTimer = 0;

    for (let i = 0; i < this.emitters.length; i++) {
      const em = this.emitters[i];
      if (em.cooldown > 0) continue;
      if (em.pos.distanceToSquared(listenerPos) > em.maxDist * em.maxDist) continue;
      em.cooldown = em.interval;
      this.lastPlayedId = em.soundId;
      void audio.playSpatialSfx(em.soundId, em.pos, listenerPos, listenerRight, em.vol, em.maxDist);
    }
  }

  public dispose(): void {
    this.emitters.length = 0;
    this.sampleTimer = 0;
    this.lastPlayedId = null;
  }
}
/*! build-ref:NyxKy */
