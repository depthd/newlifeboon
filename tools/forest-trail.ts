import assert from 'node:assert/strict';
import { PHYSICS_STEP as dt } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudCar, createMudField, stepMud } from '../src/trial/mud.ts';
import { TRAIL_FINISH, TRAIL_SECONDS, TRAIL_START, TRAIL_THROTTLE, trailInput } from '../src/trial/forest-trail.ts';
import { SPRAY_CAPACITY } from '../src/trial/terrain-spray.ts';

type Strategy = 'momentum' | 'steady' | 'straight72';
function drive(field: ReturnType<typeof createMudField>, strategy: Strategy) {
  const car = createMudCar(NIVA, field);
  assert.deepEqual([car.x, car.z, car.vx, car.vz], [TRAIL_START.x, TRAIL_START.z, 0, 0]);
  assert.ok(Math.abs(car.yaw - TRAIL_START.yaw) < 0.001);
  let t = 0, travelled = 0, moving = 0, entry = 0, maxWater = 0, maxSlip = 0, maxSide = 0, travelSpread = 0;
  let minLooseSpeed = Infinity, waterWheels = 0, mudWheels = 0;
  let deepest = { depth: 0, x: 0, z: 0 };
  for (let tick = 0; tick < Math.round(TRAIL_SECONDS / dt) && car.x < TRAIL_FINISH; tick++) {
    const controls = trailInput(car, strategy !== 'momentum');
    const input = strategy === 'straight72' ? { ...controls, throttle: TRAIL_THROTTLE } : controls;
    const { x, z } = car;
    stepMud(car, NIVA, field, input, dt);
    travelled += Math.hypot(car.x - x, car.z - z);
    t = (tick + 1) * dt;
    const speed = Math.hypot(car.vx, car.vz);
    if (speed > 2) moving += dt;
    if (x < 41 && car.x >= 41) entry = speed;
    if (car.x >= 48 && car.x <= 68) {
      minLooseSpeed = Math.min(minLooseSpeed, speed);
      if (speed > 2) maxSide = Math.max(maxSide, Math.abs(Math.atan2(car.vz, car.vx) - car.yaw));
      const travel = car.wheels.map(w => w.travel);
      travelSpread = Math.max(travelSpread, Math.max(...travel) - Math.min(...travel));
    }
    for (const w of car.wheels) for (const p of w.patches ?? []) {
      const { x, z } = p.point, depth = field.depthAt(x, z), water = field.waterAt(x, z);
      if (depth > deepest.depth) deepest = { depth, x, z };
      maxWater = Math.max(maxWater, water);
      if (water < 0.01 && p.material === 'mud') maxSlip = Math.max(maxSlip, Math.hypot(p.treadRelativeMps, p.lateralMps));
    }
    assert.ok(field.spray.length <= SPRAY_CAPACITY);
    for (const drop of field.spray) {
      if (drop.born !== field.time) continue;
      const wheel = car.wheels[drop.wheel];
      assert.ok(wheel.down && wheel.patches?.some(p => p.loadN > 0 && p.point.x === drop.x && p.point.z === drop.z),
        'A drop must originate at a loaded patch on its emitting wheel');
      if (drop.material === 'water') waterWheels |= 1 << drop.wheel;
      if (drop.material === 'mud') mudWheels |= 1 << drop.wheel;
    }
  }
  return { t, x: car.x, z: car.z, travelled, entryKmh: entry * 3.6, endKmh: Math.hypot(car.vx, car.vz) * 3.6,
    moving, minLooseKmh: minLooseSpeed * 3.6, maxSideDeg: maxSide * 180 / Math.PI, travelSpreadCm: travelSpread * 100,
    maxSlip, waterCm: maxWater * 100, maxRutCm: field.maxDepth * 100, waterWheels, mudWheels, deepest };
}

const trail = createMudField('forest-trail');
const momentum = drive(trail, 'momentum');
const fresh = createMudField('forest-trail');
const { x, z } = momentum.deepest;
const imprint = fresh.sample(x, z).height - trail.sample(x, z).height;
assert.ok(imprint > 0.06, 'Compacted track must persist after departure');
assert.equal(trail.sample(55, -11.8).height, fresh.sample(55, -11.8).height);
const replay = drive(trail, 'momentum');
const steady = drive(fresh, 'steady');
const straight72 = drive(createMudField('forest-trail'), 'straight72');
assert.ok(momentum.x >= TRAIL_FINISH && momentum.endKmh > 25 && momentum.moving / momentum.t > 0.85);
assert.ok(momentum.maxSideDeg > 3 && momentum.travelSpreadCm > 15 && momentum.maxSlip > 3);
assert.ok(momentum.waterCm > 10 && momentum.maxRutCm > 8);
assert.equal(momentum.waterWheels, 15, 'All four wheels throw water during the crossing');
assert.equal(momentum.mudWheels, 15, 'All four wheels throw clay at some point');
assert.ok(steady.x < 64 && steady.endKmh < 0.1 && steady.maxRutCm > 20);
assert.ok(straight72.x >= TRAIL_FINISH && straight72.maxSideDeg > momentum.maxSideDeg);
for (const [run, { deepest: _, ...measurements }] of Object.entries({ momentum, steady, straight72, replay })) {
  console.log(run, JSON.stringify(measurements));
}
console.log('Retained depth at the deepest loaded contact of the first pass, cm:', (imprint * 100).toFixed(2));
assert.ok(Math.abs(momentum.endKmh - replay.endKmh) > 0.5 && replay.waterCm > momentum.waterCm + 0.5,
  'Driving the same programme on retained terrain must change the trajectory');
