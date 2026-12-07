import type { KartEntity } from './KartPhysics';
import type { SurfaceType } from '../types';

export type DrivingEffect = 'brake' | 'jump' | 'trick' | 'land' | 'wall' | 'water' | 'reset' | 'bump';

interface KartCueState {
  ground: boolean;
  ySpeed: number;
  speed: number;
  wall: number;
  jump: number;
  trick: boolean;
  brake: boolean;
  reset: boolean;
  waterFalls: number;
  surface: SurfaceType;
  wallCooldown: number;
  airborneAt: number;
  star: boolean;
  missile: boolean;
  ink: boolean;
  cloud: boolean;
}

export class DrivingFeedback {
  private readonly states = new WeakMap<KartEntity, KartCueState>();

  sample(kart: KartEntity, now: number, drive: (effect: DrivingEffect) => void, ended: (effect: 'star' | 'missile' | 'ink' | 'cloud') => void): void {
    const previous = this.states.get(kart);
    const state = {
      ground: kart.grounded, ySpeed: kart.vel.y, speed: kart.forwardSpeed, wall: kart.wallContactCount,
      jump: kart.jumpPadCount, trick: kart.airTrickTimer > 0, brake: kart.presentationThrottle < -0.05,
      reset: kart.respawnBlinkTimer > 0, waterFalls: kart.waterFallCount, surface: kart.surface,
      wallCooldown: previous?.wallCooldown ?? 0,
      airborneAt: previous?.ground || !previous ? now : previous.airborneAt,
      star: kart.invincibleTimer > 0 && kart.autopilotTimer <= 0,
      missile: kart.autopilotTimer > 0, ink: kart.inkedTimer > 0, cloud: kart.thunderCloudTimer > 0,
    };
    this.states.set(kart, state);
    if (!previous || kart.finished) return;
    if (state.waterFalls > previous.waterFalls || (state.surface === 'water_shallow' && previous.surface !== state.surface && state.speed > 5)) drive('water');
    if (state.reset && !previous.reset) drive('reset');
    if (!state.reset) {
      if (state.wall > previous.wall && previous.speed > 12 && now >= state.wallCooldown) {
        state.wallCooldown = now + .23;
        drive('wall');
      }
      if (state.jump > previous.jump || (previous.ground && !state.ground && state.ySpeed > 10)) drive('jump');
      if (state.trick && !previous.trick) drive('trick');
      if (state.ground && !previous.ground && (previous.ySpeed < -4.5 || now - previous.airborneAt > .35)) drive('land');
      if (state.brake && !previous.brake && state.ground && state.speed > 7) drive('brake');
    }
    for (const effect of ['star', 'missile', 'ink', 'cloud'] as const) {
      if (previous[effect] && !state[effect]) ended(effect);
    }
  }
}
