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

export class DriverAnimator {
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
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
      if (action === this.active) this.reaction = undefined;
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

  private playReaction(name: Reaction): void {
    if (this.play(name, false)) this.reaction = name;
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
    this.wasHit = this.wasFinished = false;
    this.play('race-idle', true);
    this.mixer.update(0);
  }

  throwItem(forward: boolean): void {
    if (!this.preview && !this.wasFinished && this.reaction !== 'hit') {
      this.playReaction(forward ? 'throw-front' : 'throw-back');
    }
  }

  finish(winner: boolean): void {
    if (!this.wasFinished) {
      this.wasFinished = true;
      this.playReaction(winner ? 'win' : 'lose');
    }
  }

  updateDriving(dt: number, pose: DrivingPose): void {
    if (pose.finished) this.finish(pose.rank <= 3);
    const landed = pose.grounded && this.airborne > 0.18;
    this.airborne = pose.grounded ? 0 : this.airborne + dt;
    if (!pose.finished) {
      if (pose.hit && !this.wasHit) this.playReaction('hit');
      else if (landed && !this.reaction) this.playReaction('land');
    }
    this.wasHit = pose.hit;

    if (!this.reaction && !this.wasFinished) {
      let action = 'race-idle';
      if (!pose.finished) {
        if (pose.speed < -1.5) action = 'reverse';
        else if (Math.abs(pose.drift) > 0.24) action = pose.drift > 0 ? 'drift-left' : 'drift-right';
        else if (pose.boosting) action = 'boost';
        else if (Math.abs(pose.steer) > 0.22) action = pose.steer > 0 ? 'turn-left' : 'turn-right';
      }
      if (!this.play(action, true)) this.play('race-idle', true);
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
