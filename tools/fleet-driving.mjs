// node tools/fleet-driving.mjs [--root path/to/checkout] [--observe] [--json results.json] [--compare baseline.json]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  root: { type: 'string', default: '.' }, observe: { type: 'boolean' }, json: { type: 'string' }, compare: { type: 'string' },
} });
const load = file => import(pathToFileURL(resolve(values.root, file)).href);
const { createCar, step, forwardSpeed, PHYSICS_STEP: dt } = await load('src/car/car.ts');
const { LOGAN, VIPER, NIVA } = await load('src/car/passport.ts');
const { TRAINER } = await load('src/trial/road-feel.ts');
const { createMudField, createMudCar, stepMud } = await load('src/trial/mud.ts');
const { readVehicleSignals } = await load('src/car/signals.ts');
const flat = { height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' };
const road = () => flat;
const idle = { throttle: 0, steer: 0, brake: 0, assist: false, handbrake: false, autoReverse: false };
const deg = 180 / Math.PI;
function run(c, p, seconds, input = idle, sample = road) {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(c, p, p.шина, sample, input, dt);
}
function parked(p) {
  const c = createCar(p, 0, 0, 0);
  run(c, p, 2);
  return c;
}
function powertrain(p) {
  const c = parked(p);
  step(c, p, p.шина, road, { ...idle, throttle: 0.1 }, dt);
  const firstPedalRpm = c.rpm;
  let cutTicks = 0, cutLoad = -Infinity;
  for (let i = 0; i < 2 / dt; i++) {
    step(c, p, p.шина, road, { ...idle, neutral: true, throttle: 1 }, dt);
    if (c.limiterActive) { cutTicks++; cutLoad = Math.max(cutLoad, c.netEngineLoad); }
  }
  const blip = readVehicleSignals(c, p);
  run(c, p, 0.12, { ...idle, neutral: true });
  const lift = readVehicleSignals(c, p);
  // Winding the crank in neutral must not charge the driveline.
  const neutralTravel = Math.hypot(c.x, c.z);
  const air = () => ({ ...flat, present: false });
  const free = parked(p);
  run(free, p, 1, { ...idle, throttle: 0.35, direction: 'reverse' }, air);
  const wheels = free.wheels.map(w => w.spin);
  const reverse = flags => {
    const car = parked(p);
    run(car, p, 2, { ...idle, throttle: 0.42, direction: 'reverse', ...flags });
    return { m: car.x, kmh: 3.6 * forwardSpeed(car), gear: readVehicleSignals(car, p).gear };
  };
  const drive = parked(p);
  let pullingLoad = 0, cutDuringShift = false;
  for (let i = 0; i < 12 / dt; i++) {
    step(drive, p, p.шина, road, { ...idle, throttle: 1 }, dt);
    if (drive.clutchEngagement > .9) pullingLoad = Math.max(pullingLoad, drive.netEngineLoad);
    cutDuringShift ||= drive.shiftLeft > 0 && drive.engineThrottle === 1 && drive.netEngineLoad < 0 && drive.clutchTorqueNm === 0;
  }
  run(drive, p, 0.1);
  return { pullingLoad, cutDuringShift, coastLoad: drive.netEngineLoad, firstPedalRpm, neutralRpm: blip.rpm, neutralThrottle: blip.throttle, liftLoad: lift.netEngineLoad,
    neutralTravel, cutTicks, cutLoad: cutTicks ? cutLoad : null, freeWheelsRadS: wheels,
    reverse: reverse({}), with4x4Switches: reverse({ lowRange: true, diffLock: true }) };
}
// The starting keyboard pedal setting on the road is 35%.
function streetStart(p) {
  const c = parked(p), driven = c.wheels.filter(w => w.driven);
  let peakSlip = 0;
  for (let i = 0; i < 4 / dt; i++) {
    step(c, p, p.шина, road, { ...idle, throttle: .35 }, dt);
    if (forwardSpeed(c) > 1) peakSlip = Math.max(peakSlip, (driven[0].slip + driven[1].slip) / 2);
  }
  return { kmh: 3.6 * forwardSpeed(c), peakSlip };
}
// A single 8 cm rounded mound under the right wheels, on a level gravel road.
function mound(x, z) {
  const h = 0.08, start = 4, length = 1.6;
  if (z <= 0 || x <= start || x >= start + length) return { ...flat, material: 'gravel' };
  const theta = (x - start) * Math.PI / length;
  const grade = h * Math.PI / length * Math.sin(2 * theta);
  const norm = Math.hypot(1, grade);
  return { height: h * Math.sin(theta) ** 2, nx: -grade / norm, ny: 1 / norm, nz: 0, material: 'gravel' };
}
function bump(p) {
  const c = parked(p);
  c.vx = 6;
  for (const w of c.wheels) w.spin = c.vx / w.radius;
  let rollDeg = 0, pitchDeg = 0, wheelSpreadMm = 0, rearTiltDifferenceDeg = 0, patchCount = 0;
  let maxLoadedN = 0;
  for (let i = 0; i < 3 / dt; i++) {
    step(c, p, p.шина, mound, { ...idle, neutral: true }, dt);
    const [fl, fr, rl, rr] = c.wheels;
    rollDeg = Math.max(rollDeg, Math.abs(c.roll) * deg);
    pitchDeg = Math.max(pitchDeg, Math.abs(c.pitch) * deg);
    wheelSpreadMm = Math.max(wheelSpreadMm, Math.abs(fr.travel - fl.travel) * 1000);
    rearTiltDifferenceDeg = Math.max(rearTiltDifferenceDeg, Math.abs(rr.axleTilt - rl.axleTilt) * deg);
    patchCount = Math.max(patchCount, ...c.wheels.map(w => w.patches?.length ?? 0));
    maxLoadedN = Math.max(maxLoadedN, ...c.wheels.map(w => w.load));
  }
  return { rollDeg, pitchDeg, wheelSpreadMm, rearTiltDifferenceDeg, maxLoadedN, patchCount,
    endRollDeg: c.roll * deg, travelledM: c.x };
}
// Let the suspension settle on an identical ridge between the wheel tracks.
function ridge(p, height) {
  const c = parked(p);
  const initialY = c.y;
  const field = (_x, z) => ({ ...flat, height: Math.abs(z) < 0.17 ? height : 0 });
  run(c, p, 1.5, idle, field);
  return { liftMm: (c.y - initialY) * 1000, carriedByWheels: c.wheels.reduce((v, w) => v + w.load, 0) / (p.mass * 9.80665) };
}
function soilStart(p, preset) {
  const f = createMudField(preset), c = createMudCar(p, f);
  const x = c.x;
  let loadedTicks = 0, drivenSlip = 0, maxRollDeg = 0;
  for (let i = 0; i < Math.round(6 / dt); i++) {
    stepMud(c, p, f, { ...idle, throttle: .55 }, dt);
    if (c.wheels.some(w => w.patches?.some(q => q.soil && q.loadN > 1))) loadedTicks++;
    drivenSlip = Math.max(drivenSlip, ...c.wheels.filter(w => w.driven).map(w => Math.abs(w.slip)));
    maxRollDeg = Math.max(maxRollDeg, Math.abs(c.roll) * deg);
  }
  return { metres: c.x - x, rutCm: f.maxDepth * 100, loadedTicks, drivenSlip, maxRollDeg };
}
// Compatibility signature uses public signals and actual controls, including shifts and overrun.
function trace(p) {
  const c = parked(p), hash = createHash('sha256');
  for (let i = 0; i < 7200; i++) {
    step(c, p, p.шина, mound, { ...idle, throttle: i < 4800 ? .7 : 0,
      steer: .12 * Math.sin(i / 800), brake: i > 6200 ? .3 : 0 }, dt);
    if (i % 60 === 0) hash.update(JSON.stringify(readVehicleSignals(c, p)));
  }
  return hash.digest('hex');
}
const results = [LOGAN, VIPER].map(p => ({
  model: p.name, street: streetStart(p), power: powertrain(p), gravel: bump(p), ridge150: ridge(p, .15), ridge185: ridge(p, .185), clay: soilStart(p, 'clay'), dirt: soilStart(p, 'dirt'),
}));
const preserved = { niva: trace(NIVA), existingCoupe: trace(TRAINER) };
console.log(JSON.stringify({ results, preserved }, null, 2));
if (values.json) writeFileSync(values.json, JSON.stringify({ results, preserved }, null, 2) + '\n');
if (values.compare) assert.deepEqual(preserved, JSON.parse(readFileSync(values.compare, 'utf8')).preserved);
if (!values.observe) for (const [i, r] of results.entries()) {
  const p = i === 0 ? LOGAN : VIPER, e = r.power;
  assert.ok(e.firstPedalRpm >= p.idleRpm && e.firstPedalRpm < p.idleRpm + 100);
  assert.ok(e.cutTicks > 0 && e.cutLoad <= 0 && e.liftLoad < 0 && e.neutralThrottle === 1);
  assert.ok(e.neutralTravel < .02 && e.neutralRpm > .97 * p.cutoffRpm);
  assert.ok(r.street.kmh > 15 && r.street.peakSlip < p.шина.peakSlip);
  assert.ok(e.pullingLoad > .9 && e.cutDuringShift && e.coastLoad < 0);
  assert.deepEqual(e.with4x4Switches, e.reverse);
  assert.ok(e.reverse.m < -1 && e.reverse.kmh < -4 && e.reverse.gear === -1);
  for (const [k, spin] of e.freeWheelsRadS.entries()) {
    if ((k < 2) === (p.привод === 'перед')) assert.ok(spin < -1);
    else assert.ok(Math.abs(spin) < .02);
  }
  assert.ok(r.gravel.wheelSpreadMm > 25 && r.gravel.rollDeg > .5 && Math.abs(r.gravel.endRollDeg) < .5);
  assert.ok(r.gravel.travelledM > 10 && r.gravel.patchCount >= 1);
  assert.ok(r.clay.loadedTicks > 50 && r.clay.rutCm > .2 && Math.abs(r.clay.metres) < 1);
  assert.ok(r.dirt.metres > 10 && r.dirt.rutCm < r.clay.rutCm);
  assert.ok(r.ridge185.liftMm > 5 && r.ridge185.carriedByWheels < .98);
  if (p === VIPER) assert.ok(r.ridge150.liftMm > 10 && r.gravel.rearTiltDifferenceDeg > .5);
  else assert.ok(Math.abs(r.ridge150.liftMm) < 1 && r.gravel.rearTiltDifferenceDeg < 1e-8);
}
