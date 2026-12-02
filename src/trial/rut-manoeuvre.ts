import type { Car, Controls } from '../car/car.ts';
import { trailSoftness } from './forest-trail.ts';

export const WALL_ENTRY_THROTTLE = 0.85;
export const wallStrategy = (name: string) => name === 'wall-turn' || name === 'wall-straight';

/** Use a solved, loaded lateral face in the wet logging ruts. */
export function wetWallEntry(car: Car, timeS: number) {
  for (const [wheel, w] of car.wheels.entries()) {
    if (!w.down) continue;
    for (const patch of w.patches ?? []) {
      const { x, z } = patch.point;
      if (x < 50 || x > 63 || patch.material !== 'mud' || trailSoftness(x, z) <= 0.65
        || Math.abs(patch.normal.z) <= 0.28 || patch.loadN <= 350) continue;
      return { timeS, x: car.x, z: car.z, yaw: car.yaw, speedKmh: 3.6 * Math.hypot(car.vx, car.vz),
        wheel, point: { ...patch.point }, normal: { ...patch.normal }, loadN: patch.loadN };
    }
  }
}

/** From rest to first wall load both programmes use the same physical controls.
 * Steer left into the hollow, ease the pedal, then steer back onto the shelf. */
export function wallInput(car: Car, turn: boolean, sinceEntry: number | undefined): Controls {
  let steer = 0, throttle = WALL_ENTRY_THROTTLE;
  if (turn && sinceEntry !== undefined) {
    if (sinceEntry < 0.48) {
      steer = -0.32;
      throttle = 0.68;
    } else {
      const desiredYaw = Math.atan2(-5.4 - car.z, 4.8);
      steer = Math.max(-0.55, Math.min(0.55, 1.55 * (desiredYaw - car.yaw)));
    }
  }
  return { throttle, steer, brake: 0, handbrake: false, assist: false, lowRange: true, diffLock: true, direction: 'forward' };
}
