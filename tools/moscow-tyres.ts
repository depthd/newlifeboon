import assert from 'node:assert/strict';
import { createCar, PHYSICS_STEP, settleOnGround, step } from '../src/car/car.ts';
import { LOGAN } from '../src/car/passport.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';

// The full shoulder search is the reference. Exercise an open road, a curb
// and a deck above the route while steering, accelerating and braking.
for (const slope of [0, 0.025, -0.13]) {
  const surfaces = new Surfaces(() => -4);
  function addSurface(x0: number, z0: number, x1: number, z1: number, height: number, material: 'asphalt' | 'curb') {
    const point = (x: number, z: number) => ({ x, z, y: height + slope * x + 0.013 * z });
    const a = point(x0, z0), b = point(x1, z0), c = point(x1, z1), d = point(x0, z1);
    surfaces.triangle(a, b, c, '#333', material);
    surfaces.triangle(a, c, d, '#333', material);
  }
  addSurface(-100, -100, 100, 100, 1, 'asphalt');
  addSurface(5, -2, 7, 30, 1.08, 'curb');
  addSurface(-16, 3, 14, 9, 7, 'asphalt');

  const index = surfaces.compileSampler();
  const full = (x: number, z: number) => surfaces.sample(x, z, 2.4);
  const spawn = () => settleOnGround(createCar(LOGAN, -10, 0, 0.03), LOGAN, full);
  const reference = spawn(), optimized = spawn();
  let proven = 0;
  const fast = Object.assign((x: number, z: number) => index(x, z, 2.4), {
    singlePlane(x: number, y: number, z: number, radius: number) {
      const covered = index.singlePlane(x, y, z, radius, 2.4);
      if (covered) proven++;
      return covered;
    },
  });
  for (let tick = 0; tick < 2400; tick++) {
    const controls = { steer: 0.1 * Math.sin(tick / 300), throttle: tick < 1750 ? 0.7 : 0,
      brake: tick >= 2000 ? 0.5 : 0, handbrake: false, assist: false };
    step(reference, LOGAN, LOGAN.шина, full, controls, PHYSICS_STEP);
    step(optimized, LOGAN, LOGAN.шина, fast, controls, PHYSICS_STEP);
    if (tick % 200 === 0) assert.deepEqual(optimized, reference);
  }
  assert.deepEqual(optimized, reference);
  assert.ok(proven > 0);
  console.log('incline', slope, 'proven tyre contacts', proven);
}
