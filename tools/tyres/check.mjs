import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { TyreVoice } from '../../src/audio/tyres/voice.js';
import { TrialMix } from '../../src/audio/tyres/mix.js';
import { mudSliding } from '../../src/car/tread-motion.ts';
import { NIVA } from '../../src/car/passport.ts';
import { createMudCar, createMudField, terrainContact, stepMud } from '../../src/trial/mud.ts';
import { PHYSICS_STEP, step } from '../../src/car/car.ts';
import { vehicleSoundFrame } from '../../src/audio/tyres/frame.ts';
import { maneuver } from './maneuver.mjs';

const rate = 48000,
  block = 128,
  out = new Float32Array(block);
const contact = {
  down: true,
  load: 3200,
  use: 1.55,
  spin: 42,
  radius: 0.35,
  along: 10,
  across: 2,
  material: 'asphalt',
  soilDepth: 0.08,
};
const four = Array.from({ length: 4 }, () => ({ ...contact }));
function level(contacts, cabin = false, sr = rate) {
  const voice = new TrialMix(sr);
  voice.setState({ wheels: contacts, cabin, staticLoad: 3200 });
  const scratch = new Float32Array(block);
  let energy = 0,
    peak = 0,
    n = 0;
  for (let i = 0; i < Math.ceil((sr / block) * 0.45); i++) {
    voice.render(scratch);
    if (i < (sr * 0.12) / block) continue;
    for (const v of scratch) {
      energy += v * v;
      peak = Math.max(peak, Math.abs(v));
      n++;
    }
  }
  assert(Number.isFinite(peak) && peak < 0.99);
  return Math.sqrt(energy / n);
}
assert.equal(mudSliding(10 / 0.35, 0.35, 10, 0), 0);
assert.equal(mudSliding(0, 0.35, 0, 0), 0);
assert(mudSliding(20, 0.35, 0, 0) > 6.8);
for (const material of ['asphalt', 'gravel', 'mud']) {
  const wheels = four.map((w) => ({ ...w, material }));
  for (const sr of [24000, 44100, 48000, 96000]) assert(level(wheels, false, sr) > 1e-4);
  assert(level(wheels, true) < level(wheels, false));
  for (const field of [{ down: false }, { load: 0 }, { spin: 0, along: 0, across: 0 }]) {
    assert.equal(level(wheels.map((w) => ({ ...w, ...field }))), 0);
  }
  assert(level(wheels.map((w) => ({ ...w, load: 100 }))) < 0.25 * level(wheels));
}
const recovery = new TyreVoice(rate);
recovery.setState(four);
for (let i = 0; i < 180; i++) recovery.render(out);
recovery.setState([]);
for (let i = 0; i < 360; i++) recovery.render(out);
assert(Math.max(...out.map(Math.abs)) < 1e-6);
const rollback = four.map((w) => ({
  ...w,
  material: 'mud',
  along: -w.along,
  across: -w.across,
  spin: -w.spin,
}));
assert.equal(level(rollback), level(four.map((w) => ({ ...w, material: 'mud' }))));
const mud = four.map((w) => ({ ...w, material: 'mud', spin: 10 / 0.35, along: 10, across: 0 }));
assert(level(mud.map((w) => ({ ...w, spin: w.spin * 2 }))) > level(mud) * 1.8);
const split = four.map((w, i) => ({ ...w, down: i === 1, material: i === 1 ? 'gravel' : 'mud' }));
assert.equal(level(split), level(split.map((w) => ({ ...w, material: 'gravel' }))));
// A real ford contact, including the terrain producer's units and a missing soil record on dry road.
const bed = createMudField('water-rock', 0.18);
const car = createMudCar(NIVA, bed);
car.x = 48;
for (let i = 0; i < 600; i++)
  stepMud(car, NIVA, bed, { throttle: 0, steer: 0, handbrake: false, brake: 0, assist: false }, PHYSICS_STEP);
const contacts = car.wheels.map((w) => terrainContact(bed, car, w));
assert(contacts.some((w) => w?.waterM > 0.1));
const live = vehicleSoundFrame(car, NIVA, true, true, contacts);
for (const [i, w] of live.wheels.entries()) {
  const ground = contacts[i];
  if (!ground) continue;
  assert.equal(w.material, ground.material);
  assert.equal(w.load, ground.loadN);
  assert.equal(w.waterDepth, ground.waterM);
  assert.equal(w.soilDepth, ground.rutM);
  assert(Math.abs(w.spin * w.radius - w.along - ground.treadRelativeMps) < 1e-8);
}
const rocks = four.map((w) => ({ ...w, material: 'rock', waterDepth: 0 }));
assert(level(rocks.map((w) => ({ ...w, waterDepth: 0.18 }))) > level(rocks));
const dry = vehicleSoundFrame(car, NIVA, false, false, [null, null, null, null]);
assert.equal(dry.engine, undefined);
assert.equal(dry.wheels[0].load, car.wheels[0].load);
const asphaltAt = (use) => level(four.map((w) => ({ ...w, use })));
assert(asphaltAt(0.2) < asphaltAt(0.78) && asphaltAt(0.78) < asphaltAt(1.25));
// Take the support away under one wheel and replay the real contact frames.
// The flat-road handbrake turn can unload a tyre while it still touches the road.
const rest = { throttle: 0, steer: 0, handbrake: false, brake: 0, assist: false };
const { x: centerX, z: centerZ } = car;
const gap = (x, z) => {
  const spot = bed.sample(x, z);
  return x < centerX && z > centerZ ? { ...spot, present: false } : spot;
};
assert(live.wheels.every(w => w.down));
for (let i = 0; i < 60; i++) step(car, NIVA, NIVA.шина, gap, rest, PHYSICS_STEP);
const lifted = vehicleSoundFrame(car, NIVA, true, true).wheels;
assert.deepEqual(lifted.map(w => w.down), [true, true, true, false]);
assert.equal(lifted[3].load, 0);
assert.equal(level([lifted[3]]), 0);
for (let i = 0; i < 600; i++) step(car, NIVA, NIVA.шина, bed.sample, rest, PHYSICS_STEP);
assert(vehicleSoundFrame(car, NIVA, true, true).wheels.every(w => w.down && w.load > 0));
const trace = maneuver();
assert(trace.some((f) => f.wheels.some((w) => w.load < 0.05 * f.staticLoad)));
assert(trace.at(-1).wheels.every((w) => w.use < 0.15));
console.log(
  'Four-wheel contact, lift, split surface, cabin, stationary wheelspin, reverse and grip recovery OK.',
);

if (process.argv[2]) {
  const n = 8500;
  const stats = {
    cpu: cpus()[0]?.model,
    node: process.version,
    rate,
    framesPerBlock: block,
    deadlineMs: (1000 * block) / rate,
    cases: {},
  };
  for (const mode of ['engine-only', 'four-tyres', 'combined']) {
    const mix = new TrialMix(rate);
    const frames = trace.map((f) => ({
      ...f,
      engine: mode === 'four-tyres' ? undefined : f.engine,
      wheels:
        mode === 'engine-only'
          ? []
          : f.wheels.map((w, i) => ({ ...w, material: ['asphalt', 'gravel', 'mud', 'asphalt'][i] })),
    }));
    let k = 0;
    function one(i) {
      if (i % 6 === 0) mix.setState(frames[k++ % frames.length]);
      mix.render(out);
    }
    for (let i = 0; i < 1800; i++) one(i);
    const measurements = [];
    for (let i = 0; i < n; i++) {
      const start = performance.now();
      one(i);
      measurements.push(performance.now() - start);
    }
    measurements.sort((a, b) => a - b);
    const round = (x) => +x.toFixed(4);
    stats.cases[mode] = {
      p50Ms: round(measurements[n >> 1]),
      p95Ms: round(measurements[Math.floor(0.95 * n)]),
      p99Ms: round(measurements[Math.floor(0.99 * n)]),
      maxMs: round(measurements[n - 1]),
      blocksOverDeadline: measurements.filter((v) => v > stats.deadlineMs).length,
      meanBudgetPercent: round((measurements.reduce((a, b) => a + b) / n / stats.deadlineMs) * 100),
    };
  }
  writeFileSync(process.argv[2], JSON.stringify(stats, null, 2) + '\n');
  console.log(stats);
}
