import type { Car, Controls } from '../car/car.ts';

// Metres in trial coordinates. The wet hollow drains into two oblique logging ruts.
export const TRAIL_BOUNDS = { xMin: 22, xMax: 82, zMin: -12, zMax: -3 };
export const TRAIL_VERGE = { xMin: 70, xMax: 81, zMin: -4, zMax: -3 };
export const TRAIL_POOL = { xMin: 41, xMax: 47, zMin: -10.5, zMax: -4.5 };
export const TRAIL_START = { x: 25, z: -7.65, yaw: 0.065 };
export const TRAIL_FINISH = 77;
export const TRAIL_SECONDS = 19;
export const TRAIL_THROTTLE = 0.72;

const unit = (value: number) => Math.max(0, Math.min(1, value));
const band = (x: number, from: number, to: number, ramp: number) =>
  unit(Math.min(x - from, to - x) / ramp);
const middle = (x: number) => -7.55 + 0.11 * (x - 52);
const pocket = (x: number, z: number) => band(x, 48, 65, 2) * unit((2.3 - Math.abs(z - middle(x))) / 0.9);

export function trailSoftness(x: number, z: number) {
  const edges = band(x, TRAIL_BOUNDS.xMin, TRAIL_BOUNDS.xMax, 1) * band(z, -12, -3, 0.6);
  const approach = band(x, 38, 53, 3) * band(z, -11, -4, 1);
  const bank = band(x, 47, 69, 3) * band(z, -11, -4, 1);
  return edges * Math.min(1, 0.04 + 0.38 * approach + 0.18 * bank + 0.80 * pocket(x, z));
}

export function trailHeight(x: number, z: number, underlying: number) {
  const pool = TRAIL_POOL;
  const water = unit(Math.min(x - pool.xMin, pool.xMax - x, z - pool.zMin, pool.zMax - z) / 0.9);
  const ruts = band(x, 48, 66, 2);
  const cross = z - middle(x);
  const groove = unit((0.58 - Math.abs(Math.abs(cross) - 0.74)) / 0.35);
  const ridge = unit(1 - Math.abs((x - 36 + (z + 7.5) * 0.55) / 1.4));
  const lip = unit(1 - Math.abs((x - 63) / 1.45));
  const lane = band(z, -12, -3, 0.8);
  return underlying + lane * (0.13 * ridge - 0.12 * water
    - ruts * (0.045 + 0.14 * groove) * unit((3 - Math.abs(cross)) / 0.9)
    + lip * (0.06 + 0.22 * pocket(x, z)));
}

/** A driver uses only gas and steering, with a look-ahead towards the lighter shoulder. */
export function trailInput(car: Car, steady = false): Controls {
  const x = car.x;
  const targetZ = TRAIL_START.z + 2.55 * band(x + 4, 42, 75, 7);
  const desiredYaw = Math.atan2(targetZ - car.z, 3.8);
  return { throttle: steady ? 0.28 : x < 47 ? TRAIL_THROTTLE : x < 64 ? 0.86 : 0.60,
    steer: steady ? 0 : Math.max(-0.55, Math.min(0.55, 1.55 * (desiredYaw - car.yaw))),
    brake: 0, handbrake: false, assist: false, lowRange: true, diffLock: true, direction: 'forward' };
}
