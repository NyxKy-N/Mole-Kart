/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';

type Reaction = 'throw-front' | 'throw-back' | 'hit' | 'land' | 'win' | 'lose' | 'preview-select';

interface DrivingPose {
  steer: number;
  drift: number;
  speed: number;
  boosting: boolean;
  grounded: boolean;
  hit: boolean;
  finished: boolean;
  rank: number;
}

const LAYERED_RACE_CLIPS = [
  'race-idle',
  'turn-left',
  'turn-right',
  'drift-left',
  'drift-right',
  'boost',
  'reverse',
] as const;

export class DriverAnimator {
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly targetWeights = new Map<string, number>();
  private active?: THREE.AnimationAction;
  private reaction?: Reaction;
  private preview = false;
  private airborne = 0;
  private wasHit = false;
  private wasFinished = false;

  constructor(
    public readonly model: THREE.Object3D,
    public readonly clips: THREE.AnimationClip[],
  ) {
    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.mixer.addEventListener('finished', ({ action }) => {
      if (action === this.active && this.reaction !== 'win' && this.reaction !== 'lose') {
        this.reaction = undefined;
      }
    });
    this.resetRace();
  }

  private play(name: string, loop: boolean): boolean {
    const action = this.actions.get(name);
    if (!action) return false;
    if (action === this.active && loop) return true;
    const previous = this.active;
    this.active = action;
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (previous && previous !== action) action.crossFadeFrom(previous, 0.13, false);
    return true;
  }

  private playReaction(name: Reaction, loop = false, timeScale = 1.0): void {
    const fallbacks: Record<Reaction, string[]> = {
      win: ['win', 'preview-select', 'boost', 'race-idle'],
      lose: ['lose', 'hit', 'preview-idle', 'race-idle'],
      'throw-front': ['throw-front', 'boost'],
      'throw-back': ['throw-back', 'turn-left'],
      hit: ['hit'],
      land: ['land'],
      'preview-select': ['preview-select', 'win'],
    };
    const candidates = fallbacks[name] ?? [name];
    let picked: string | undefined;
    for (const candidate of candidates) {
      if (this.actions.has(candidate)) {
        picked = candidate;
        break;
      }
    }
    if (!picked) return;

    const action = this.actions.get(picked)!;
    this.reaction = name;
    this.active = action;
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = !loop;
    action.setEffectiveTimeScale(timeScale).setEffectiveWeight(1).play();
    if (loop) {
      for (const [, other] of this.actions) {
        if (other !== action) {
          other.stop();
          other.setEffectiveWeight(0);
        }
      }
    }
  }

  startPreview(animateSelection: boolean): void {
    this.mixer.stopAllAction();
    this.active = undefined;
    this.reaction = undefined;
    this.preview = true;
    if (!this.play('preview-idle', true)) this.play('race-idle', true);
    this.mixer.update(0);
    if (animateSelection) this.playReaction('preview-select');
  }

  updatePreview(dt: number): void {
    if (!this.reaction) {
      if (!this.play('preview-idle', true)) this.play('race-idle', true);
    }
    this.mixer.update(dt);
  }

  resetRace(): void {
    this.mixer.stopAllAction();
    this.active = undefined;
    this.reaction = undefined;
    this.preview = false;
    this.airborne = 0;
    this.wasHit = false;
    this.wasFinished = false;
    this.targetWeights.clear();
    for (const name of LAYERED_RACE_CLIPS) {
      const action = this.actions.get(name);
      if (!action) continue;
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.setEffectiveTimeScale(name === 'boost' ? 1.18 : 1.0);
      action.setEffectiveWeight(name === 'race-idle' ? 1 : 0);
      action.play();
      this.targetWeights.set(name, name === 'race-idle' ? 1 : 0);
    }
    this.active = this.actions.get('race-idle');
    this.mixer.update(0);
  }

  throwItem(forward: boolean): void {
    if (!this.preview && !this.wasFinished && this.reaction !== 'hit') {
      this.playReaction(forward ? 'throw-front' : 'throw-back', false, 1.05);
    }
  }

  finish(winner: boolean): void {
    if (!this.wasFinished) {
      this.wasFinished = true;
      this.playReaction(winner ? 'win' : 'lose', true, winner ? 1.02 : 0.94);
    }
  }

  public getActiveWeights(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [name, action] of this.actions) {
      if (!action.isRunning()) continue;
      const w = action.getEffectiveWeight();
      if (w > 0.005) out[name] = +w.toFixed(3);
    }
    return out;
  }

  updateDriving(dt: number, pose: DrivingPose): void {
    if (pose.finished) this.finish(pose.rank <= 3);
    const landed = pose.grounded && this.airborne > 0.18;
    this.airborne = pose.grounded ? 0 : this.airborne + dt;

    if (!pose.finished) {
      if (pose.hit && !this.wasHit) {
        this.playReaction('hit', true, 1.05);
      } else if (!pose.hit && this.reaction === 'hit') {
        const hitAct = this.actions.get('hit');
        hitAct?.stop();
        hitAct?.setEffectiveWeight(0);
        this.reaction = undefined;
      } else if (landed && !this.reaction) {
        this.playReaction('land', false, 1.05);
      }
    }
    this.wasHit = pose.hit;

    if (!this.wasFinished) {
      const supressBlend = this.reaction ? 0.18 : 1.0;
      for (const name of LAYERED_RACE_CLIPS) this.targetWeights.set(name, 0);

      if (pose.speed < -1.5 && this.actions.has('reverse')) {
        this.targetWeights.set('reverse', supressBlend);
      } else {
        const steerMag = Math.min(1, Math.max(0, (Math.abs(pose.steer) - 0.08) / 0.72));
        const driftMag = Math.min(1, Math.max(0, (Math.abs(pose.drift) - 0.12) / 0.65));

        if (driftMag > 0.01) {
          const driftKey = pose.drift > 0 ? 'drift-left' : 'drift-right';
          this.targetWeights.set(driftKey, driftMag * supressBlend);
        }
        if (steerMag > 0.01) {
          const turnKey = pose.steer > 0 ? 'turn-left' : 'turn-right';
          const leanCap = pose.boosting ? 0.35 : driftMag > 0.1 ? 0.3 : 1.0;
          this.targetWeights.set(turnKey, steerMag * leanCap * supressBlend);
        }
        if (pose.boosting && this.actions.has('boost')) {
          this.targetWeights.set('boost', (driftMag > 0.25 ? 0.45 : 0.92) * supressBlend);
        }
      }

      let layerSum = 0;
      for (const name of LAYERED_RACE_CLIPS) {
        if (name !== 'race-idle') layerSum += this.targetWeights.get(name) ?? 0;
      }
      const idleTarget = this.reaction
        ? 0.08
        : Math.max(0.16, 1 - Math.min(1, layerSum) * 0.84);
      this.targetWeights.set('race-idle', idleTarget);

      const alpha = 1 - Math.exp(-12 * Math.max(0.001, dt));
      for (const name of LAYERED_RACE_CLIPS) {
        const action = this.actions.get(name);
        if (!action) continue;
        if (!action.isRunning()) action.play();
        const cur = action.getEffectiveWeight();
        const target = this.targetWeights.get(name) ?? 0;
        action.setEffectiveWeight(cur + (target - cur) * alpha);
      }
    }

    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    const skeletons = new Set<THREE.Skeleton>();
    this.model.traverse(object => {
      if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
    });
    skeletons.forEach(skeleton => skeleton.dispose());
  }
}
/*! nk-origin:NyxKy */
