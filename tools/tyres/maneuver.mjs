import { createCar, PHYSICS_STEP, step } from '../../src/car/car.ts';
import { NIVA } from '../../src/car/passport.ts';
import { vehicleSoundFrame } from '../../src/audio/tyres/frame.ts';

// One dry physics run. All three auditions replay exactly this array.
export function maneuver() {
  const ground = () => ({ height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' });
  const c = createCar(NIVA, 0, 0, 0);
  const neutral = { throttle: 0, steer: 0, brake: 0, handbrake: false, assist: false };
  for (let i = 0; i < 600; i++) step(c, NIVA, NIVA.шина, ground, neutral, PHYSICS_STEP);
  c.vx = 12;
  c.gear = 1;
  for (const w of c.wheels) w.spin = c.vx / w.radius;
  const frames = [];
  for (let i = 0; i < 3600; i++) {
    const t = i * PHYSICS_STEP;
    const steer =
      t < 1 ? 0 : t < 2 ? (t - 1) * 0.52 : t < 2.8 ? 0.52 : t < 3.7 ? (0.52 * (3.7 - t)) / 0.9 : 0;
    const input = { ...neutral, throttle: t < 3.5 ? 0.24 : 0.12, steer, handbrake: t >= 2.0 && t < 2.65 };
    step(c, NIVA, NIVA.шина, ground, input, PHYSICS_STEP);
    if (i % 10 === 0) frames.push(vehicleSoundFrame(c, NIVA, true, true));
  }
  return frames;
}
