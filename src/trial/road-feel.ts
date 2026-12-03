import { createCar, PHYSICS_STEP, step, type Car, type Controls, type SlideAssist } from '../car/car.ts';
import type { Spot } from '../car/ground.ts';
import type { Passport } from '../car/passport.ts';

export type { SlideAssist };

export const SLIDE_START_KMH = 50;
export const SLIDE_DURATION = 8;
export const SLIDE_LIFT_SECONDS = 4.75;
const flat: Spot = { height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' };
const neutral: Controls = {
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
  assist: false,
  autoReverse: false,
};

export function slideExerciseStart(passport: Passport, x = 0, z = 0, yaw = 0): Car {
  const c = createCar(passport, x, z, yaw);
  for (let tick = 0; tick < Math.round(1 / PHYSICS_STEP); tick++)
    step(c, passport, passport.шина, () => flat, neutral, PHYSICS_STEP);
  const speed = SLIDE_START_KMH / 3.6;
  c.vx = speed * Math.cos(yaw);
  c.vz = speed * Math.sin(yaw);
  for (const wheel of c.wheels) wheel.spin = speed / wheel.radius;
  c.gear = 1;
  c.rpm = Math.max(
    passport.idleRpm,
    ((speed / passport.wheelRear.radius) * passport.gears[c.gear] * passport.finalDrive * 60) /
      (2 * Math.PI),
  );
  return c;
}

export function slideExercisePhase(t: number): string {
  if (t < 0.5) return 'Вход на 50 км/ч';
  if (t < 1.25) return 'Поворот вправо';
  if (t < SLIDE_LIFT_SECONDS) return 'Газ в дуге';
  return 'Отпусти газ и распусти руль';
}

export function slideExerciseInput(t: number, passport: Passport, mode: SlideAssist): Controls {
  const ramp = (v: number) => Math.min(1, Math.max(0, v));
  const unwindEnd = SLIDE_LIFT_SECONDS + 0.4;
  const liftEnd = SLIDE_LIFT_SECONDS + 0.2;
  const steer =
    ((6 * Math.PI) / 180 / passport.steerLock) * ramp((t - 0.5) / 0.55) * ramp((unwindEnd - t) / 0.4);
  const throttle = (0.15 + 0.85 * ramp((t - 1.25) / 0.3)) * ramp((liftEnd - t) / 0.2);
  return {
    steer,
    throttle,
    brake: 0,
    handbrake: false,
    assist: true,
    slideAssist: mode,
    autoReverse: false,
  };
}
