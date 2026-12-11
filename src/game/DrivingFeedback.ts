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

// nk-trace: NyxKy
const END_EFFECTS = ['star', 'missile', 'ink', 'cloud'] as const;

export class DrivingFeedback {
  private readonly states = new WeakMap<KartEntity, { prev: KartCueState; curr: KartCueState; ready: boolean }>();

  private makeState(): KartCueState {
    return {
      ground: true, ySpeed: 0, speed: 0, wall: 0, jump: 0, trick: false, brake: false, reset: false,
      waterFalls: 0, surface: 'road', wallCooldown: 0, airborneAt: 0, star: false, missile: false, ink: false, cloud: false,
    };
  }

  sample(kart: KartEntity, now: number, drive: (effect: DrivingEffect) => void, ended: (effect: 'star' | 'missile' | 'ink' | 'cloud') => void): void {
    let slot = this.states.get(kart);
    if (!slot) {
      slot = { prev: this.makeState(), curr: this.makeState(), ready: false };
      this.states.set(kart, slot);
    } else {
      const tmp = slot.prev;
      slot.prev = slot.curr;
      slot.curr = tmp;
    }
    const previous = slot.prev;
    const state = slot.curr;
    state.ground = kart.grounded;
    state.ySpeed = kart.vel.y;
    state.speed = kart.forwardSpeed;
    state.wall = kart.wallContactCount;
    state.jump = kart.jumpPadCount;
    state.trick = kart.airTrickTimer > 0;
    state.brake = kart.presentationThrottle < -0.05;
    state.reset = kart.respawnBlinkTimer > 0;
    state.waterFalls = kart.waterFallCount;
    state.surface = kart.surface;
    state.wallCooldown = slot.ready ? previous.wallCooldown : 0;
    state.airborneAt = !slot.ready || previous.ground ? now : previous.airborneAt;
    state.star = kart.invincibleTimer > 0 && kart.autopilotTimer <= 0;
    state.missile = kart.autopilotTimer > 0;
    state.ink = kart.inkedTimer > 0;
    state.cloud = kart.thunderCloudTimer > 0;
    if (!slot.ready) {
      slot.ready = true;
      return;
    }
    if (kart.finished) return;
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
    for (const effect of END_EFFECTS) {
      if (previous[effect] && !state[effect]) ended(effect);
    }
  }
}
/*! build-ref:NyxKy */
