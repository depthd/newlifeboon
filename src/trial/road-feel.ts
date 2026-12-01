import { createCar, PHYSICS_STEP, step, type Car, type Controls, type SlideAssist } from '../car/car.ts';
import type { Spot } from '../car/ground.ts';
import { SETUPS, type Passport } from '../car/passport.ts';

export type { SlideAssist };

const massKg = 1230;
const wheelbaseM = 2.55;
const frontShare = 0.53;
const tyre = { radius: 0.312, inertia: 1.15, width: 0.215 };

/** Fictional learning coupe: design targets, with a driver aboard. */
export const TRAINER: Passport = {
  name: 'Учебное купе 2.0T',
  ярлык: 'coupe',
  mass: massKg,
  frontShare,
  wheelbase: wheelbaseM,
  trackFront: 1.52,
  trackRear: 1.52,
  cgHeight: 0.48,
  yawInertia: massKg * wheelbaseM ** 2 * frontShare * (1 - frontShare),
  length: 4.24,
  width: 1.78,
  height: 1.32,
  torqueCurve: [
    [800, 110],
    [1500, 160],
    [2500, 265],
    [3500, 310],
    [4500, 306],
    [5500, 277],
    [6200, 245],
    [6700, 205],
  ],
  idleRpm: 850,
  cutoffRpm: 6800,
  gears: [3.33, 2.16, 1.54, 1.18, 1.0, 0.82],
  finalDrive: 4.1,
  driveline: 0.9,
  engineInertia: 0.14,
  diffLock: 95,
  wheelFront: tyre,
  wheelRear: tyre,
  brakeFront: 1850,
  brakeRear: 950,
  dragArea: 0.64,
  liftArea: 0,
  rollingResistance: 0.012,
  steerLock: (38 * Math.PI) / 180,
  steerRate: 1.8,
  unsprung: 25,
  suspension: SETUPS.дорога,
  шина: {
    gripX: 1.01,
    gripY: 0.98,
    loadRef: 3000,
    loadPower: 0.86,
    peakSlip: 0.11,
    peakAngle: (7 * Math.PI) / 180,
    relaxation: 0.48,
  },
  привод: 'зад',
  переключение: { вверх: 6550, вниз: 2150 },
  abs: true,
  рулевое: 15.2,
  свесПеред: 0.82,
  силуэт: [
    [0, 0.22],
    [0.14, 0.56],
    [1.2, 0.68],
    [1.83, 1.24],
    [2.62, 1.28],
    [3.36, 0.8],
    [4.19, 0.65],
    [4.24, 0.25],
    [3.94, 0.16],
    [0.17, 0.16],
  ],
  стёкла: { от: 1.55, до: 3.28, низ: 0.77, верх: 1.22 },
  глаз: [2.1, 1.08],
  цвет: 0x24717b,
};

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
