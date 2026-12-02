import { forestRoadAt, forestRoadPoint } from '../src/trial/forest-road.ts';
import { nivaCabinAnchors } from '../src/car/niva-cabin-anchors.ts';
import assert from 'node:assert/strict';
import { PHYSICS_STEP as dt, точкаКузова } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudCar, createMudField, stepMud } from '../src/trial/mud.ts';
import { TRAIL_FINISH, TRAIL_SECONDS, TRAIL_START, TRAIL_THROTTLE, TRAIL_POOL, trailFinished, createTrailDriver } from '../src/trial/forest-trail.ts';
import { SPRAY_CAPACITY } from '../src/trial/terrain-spray.ts';

type Strategy = 'inside' | 'outside' | 'recover' | 'steady' | 'straight72';
function drive(field: ReturnType<typeof createMudField>, strategy: Strategy) {
  const car = createMudCar(NIVA, field);
  const driver = createTrailDriver(strategy === 'straight72' ? 'steady' : strategy);
  let crawlSeconds = 0;
  assert.deepEqual([car.x, car.z, car.vx, car.vz], [TRAIL_START.x, TRAIL_START.z, 0, 0]);
  assert.ok(Math.abs(car.yaw - TRAIL_START.yaw) < 0.015);
  let waterEntry: number[] | undefined, maxOffset = 0, splitOffset = 0, minGrip = 1;
  let maxRoll = 0, minPitch = 0, maxPitch = 0;
  let t = 0, travelled = 0, moving = 0, entry = 0, maxWater = 0, maxSlip = 0, maxSide = 0, travelSpread = 0;
  let minLooseSpeed = Infinity, waterWheels = 0, mudWheels = 0;
  let deepest = { depth: 0, x: 0, z: 0 };
  for (let tick = 0; tick < Math.round(TRAIL_SECONDS / dt) && !trailFinished(car) && car.x < TRAIL_FINISH + 2; tick++) {
    const controls = driver(car, tick * dt);
    const input = strategy === 'straight72' ? { ...controls, throttle: TRAIL_THROTTLE } : controls;
    const { x, z } = car;
    stepMud(car, NIVA, field, input, dt);
    travelled += Math.hypot(car.x - x, car.z - z);
    t = (tick + 1) * dt;
    const speed = Math.hypot(car.vx, car.vz);
    if (speed > 2) moving += dt;
    if (car.x >= 55 && speed * 3.6 < 4) crawlSeconds += dt;
    if (x < 41 && car.x >= 41) entry = speed;
    const offset = forestRoadAt(car.x, car.z).offsetM;
    maxOffset = Math.max(maxOffset, Math.abs(offset));
    if (x < 55 && car.x >= 55) splitOffset = offset;
    maxRoll = Math.max(maxRoll, Math.abs(car.roll * 180 / Math.PI));
    minPitch = Math.min(minPitch, car.pitch * 180 / Math.PI);
    maxPitch = Math.max(maxPitch, car.pitch * 180 / Math.PI);
    if (car.x >= 40 && car.x <= 68) {
      minLooseSpeed = Math.min(minLooseSpeed, speed);
      if (speed > 2) maxSide = Math.max(maxSide, Math.abs(Math.atan2(car.vz, car.vx) - car.yaw));
      const travel = car.wheels.map(w => w.travel);
      travelSpread = Math.max(travelSpread, Math.max(...travel) - Math.min(...travel));
    }
    for (const w of car.wheels) for (const p of w.patches ?? []) {
      const { x, z } = p.point, depth = field.depthAt(x, z), water = field.waterAt(x, z);
      if (depth > deepest.depth) deepest = { depth, x, z };
      maxWater = Math.max(maxWater, water);
      if (water > 0.01 && p.loadN > 0 && !waterEntry) waterEntry = [tick, car.x, car.z, car.yaw, car.vx, car.vz];
      if (p.soil && p.material === 'mud' && p.loadN > 0) minGrip = Math.min(minGrip, p.soil.grip);
      if (p.material === 'mud') maxSlip = Math.max(maxSlip, Math.hypot(p.treadRelativeMps, p.lateralMps));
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
  const endSide = Math.abs(Math.atan2(car.vz, car.vx) - car.yaw) * 180 / Math.PI;
  const exitGrip = Math.min(...car.wheels.flatMap(w => w.patches?.map(p => p.soil?.grip ?? 1) ?? []));
  return { t, crawlSeconds, finished: trailFinished(car), waterEntry, maxOffset, splitOffset, maxRoll, minPitch, maxPitch,
    endSide, minGrip, exitGrip, x: car.x, z: car.z, travelled, entryKmh: entry * 3.6, endKmh: Math.hypot(car.vx, car.vz) * 3.6,
    moving, minLooseKmh: minLooseSpeed * 3.6, maxSideDeg: maxSide * 180 / Math.PI, travelSpreadCm: travelSpread * 100,
    maxSlip, waterCm: maxWater * 100, maxRutCm: field.maxDepth * 100, waterWheels, mudWheels, deepest };
}

const fresh = () => createMudField('forest-trail');
const innerField = fresh(), outerField = fresh();
const inside = drive(innerField, 'inside'), outside = drive(outerField, 'outside');
const recover = drive(fresh(), 'recover');
const straight = drive(fresh(), 'straight72'), steady = drive(fresh(), 'steady');
const { x, z } = outside.deepest;
const untouched = fresh();
const imprint = untouched.sample(x, z).height - outerField.sample(x, z).height;
const shoulder = forestRoadPoint(54, -2.7);
assert.equal(outerField.sample(shoulder.x, shoulder.z).height, untouched.sample(shoulder.x, shoulder.z).height);
const replay = drive(outerField, 'outside');
for (const [mode, { deepest, ...metrics }] of Object.entries({ inside, outside, recover, straight, steady, replay })) {
  console.log(mode, JSON.stringify(metrics));
}
assert.ok(inside.waterEntry && outside.waterEntry);
assert.deepEqual(inside.waterEntry, outside.waterEntry, 'Both lines enter the water in the same physical state');
assert.ok(outside.splitOffset - inside.splitOffset > 1.7);
for (const r of [inside, outside]) {
  assert.ok(r.finished && r.maxOffset < 2.5 && r.endKmh > 15);
  assert.ok(r.maxSideDeg > 2.3 && r.endSide < 1.2 && r.exitGrip > r.minGrip + 0.18);
  assert.ok(r.maxRoll > 6 && r.minPitch < -5 && r.maxPitch > 5 && r.travelSpreadCm > 10);
  assert.ok(r.waterCm > 10 && r.maxSlip > 1);
  assert.equal(r.waterWheels, 15);
  assert.ok((r.mudWheels & 3) && (r.mudWheels & 12), 'Loaded front and rear tyres must eject clay');
}
assert.ok(recover.finished && recover.minLooseKmh < 2.5 && recover.crawlSeconds > 1 && recover.endKmh > 15);
assert.equal(recover.mudWheels, 15);
assert.ok(!straight.finished && !steady.finished && straight.maxOffset > 8 && steady.maxOffset > 8);
assert.ok(outside.maxRutCm > inside.maxRutCm + 5 && imprint > 0.06);
assert.ok(replay.maxRutCm > outside.maxRutCm + 1 && Math.abs(replay.t - outside.t) > 0.1);

const ground = fresh(), car = createMudCar(NIVA, ground);
const local = nivaCabinAnchors(NIVA).eye, eye = точкаКузова(car, local.x, local.y, local.z);
const height = (x: number) => ground.sample(x, forestRoadPoint(x).z).height;
let length = 0, minYaw = 0, last = TRAIL_START;
for (let i = 1; i <= 520; i++) {
  const p = forestRoadPoint(TRAIL_START.x + i / 10);
  length += Math.hypot(p.x - last.x, p.z - last.z);
  minYaw = Math.min(minYaw, p.yaw);
  last = p;
  const edge = forestRoadPoint(p.x, 1.1);
  assert.ok(Math.abs(forestRoadAt(edge.x, edge.z).offsetM - 1.1) < 1e-10);
}
assert.ok(length > 56 && length < 60 && minYaw * 180 / Math.PI < -40 && last.yaw * 180 / Math.PI > 12);
assert.ok(height(25) - height(47) > 2.4 && height(77) - height(47) > 2.5);
for (const x of [44, 47, 53]) {
  const p = forestRoadPoint(x), y = height(x);
  assert.ok(Math.abs(Math.atan2(p.z - eye.z, x - eye.x) - car.yaw) < 0.44);
  for (let i = 0; i < 100; i++) {
    const t = i / 100, rayY = (1 - t) * eye.y + t * y;
    assert.ok(rayY > ground.sample(eye.x + t * (x - eye.x), eye.z + t * (p.z - eye.z)).height, 'The crest hides the bend');
  }
}
const pool = TRAIL_POOL;
for (let t = 0; t <= 1; t += 0.01) {
  const x = pool.xMin + t * (pool.xMax - pool.xMin), z = pool.zMin + t * (pool.zMax - pool.zMin);
  assert.ok(Math.max(ground.waterAt(x, pool.zMin), ground.waterAt(x, pool.zMax),
    ground.waterAt(pool.xMin, z), ground.waterAt(pool.xMax, z)) < 0.001);
}
console.log('Road', { length, minYawDeg: minYaw * 180 / Math.PI, startM: height(25), hollowM: height(47), exitM: height(77), imprintCm: imprint * 100 });
