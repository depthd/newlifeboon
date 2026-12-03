import type { Car, Controls } from '../car/car.ts';
import { NIVA, type Passport } from '../car/passport.ts';
import { FOREST_ROAD_BOUNDS, forestRoadAt, forestRoadPoint } from './forest-road.ts';
export { forestRoadHeight as trailHeight, forestRoadSoftness as trailSoftness } from './forest-road.ts';

export const TRAIL_BOUNDS = FOREST_ROAD_BOUNDS;
export const TRAIL_VERGE = { xMin: 70, xMax: 83, zMin: -30, zMax: -28 };
export const TRAIL_POOL = { xMin: 40, xMax: 60, zMin: -27, zMax: -5 };
export const TRAIL_START = forestRoadPoint(25);
export const TRAIL_FINISH = 77;
export const TRAIL_SECONDS = 19;
export const TRAIL_THROTTLE = 0.72;
export type TrailLine = 'inside' | 'outside';

export function trailFinished(car: Pick<Car, 'x' | 'z'>) {
  if (car.x < TRAIL_FINISH || car.x > TRAIL_FINISH + 1.5) return false;
  const road = forestRoadAt(car.x, car.z);
  return Math.abs(road.offsetM) <= road.halfWidthM;
}

function ramp(x: number, start: number, end: number) {
  const u = Math.max(0, Math.min(1, (x - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

/** The demo driver aims at a point on the road and works the pedals. Manual driving uses no part of this controller. */
export function trailInput(car: Car, steady = false, line: TrailLine = 'inside', vehicle: Passport = NIVA): Controls {
  const speed = Math.hypot(car.vx, car.vz);
  const ahead = 3.1 + 0.22 * speed;
  const station = car.x + ahead * Math.cos(car.yaw);
  const offset = (line === 'inside' ? -1.05 : 1.05) * ramp(station, 46, 53) * (1 - ramp(station, 61, 71));
  const target = forestRoadPoint(station, offset);
  const dx = target.x - car.x, dz = target.z - car.z;
  const error = Math.atan2(dz, dx) - car.yaw;
  const steer = Math.atan2(2 * vehicle.wheelbase * Math.sin(error), Math.hypot(dx, dz)) / vehicle.steerLock;
  const targetSpeed = 5.65 - 0.65 * ramp(car.x, 34, 43) + 1.3 * ramp(car.x, 54, 66);
  const gas = 0.44 + 0.25 * (targetSpeed - speed);
  return {
    throttle: steady ? 0.28 : Math.max(0.10, Math.min(0.9, gas)),
    brake: steady ? 0 : Math.min(0.25, Math.max(0, (speed - targetSpeed - 1) * 0.12)),
    steer: steady ? 0 : Math.max(-1, Math.min(1, steer)),
    handbrake: false, assist: false, lowRange: !!vehicle.transferCase, diffLock: vehicle.привод === 'полный', direction: 'forward',
  };
}

/** A new driver per run lets the pedal lift start at the actual bog on a rutted replay. */
export function createTrailDriver(strategy: string, vehicle: Passport = NIVA) {
  let liftAt: number | undefined;
  return (car: Car, seconds: number): Controls => {
    const input = trailInput(car, strategy === 'steady', strategy === 'outside' ? 'outside' : 'inside', vehicle);
    if (strategy === 'recover') {
      if (liftAt === undefined && car.x >= 55) liftAt = seconds;
      if (liftAt !== undefined && seconds - liftAt < 2.5) return { ...input, throttle: 0.08 };
    }
    return input;
  };
}
