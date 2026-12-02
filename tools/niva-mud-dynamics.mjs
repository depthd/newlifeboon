// Node 24. Optional --baseline /path/to/9279a6f enables A/B and a shared frozen rut.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, out: { type: 'string', default: 'build/niva-mud-dynamics' },
} });
await mkdir(values.out, { recursive: true });
const root = resolve(import.meta.dirname, '..');
async function load(root) {
  const module = path => import(pathToFileURL(resolve(root, 'src', path)));
  const { NIVA } = await module('car/passport.ts');
  return { p: NIVA, ...await module('car/car.ts'), ...await module('car/contacts.ts'), ...await module('trial/mud.ts') };
}
const candidate = await load(root);
const baseline = values.baseline && await load(values.baseline);
const hz = 600, dt = 1 / hz, deg = 180 / Math.PI;
const controls = { steer: 0, brake: 0, handbrake: false, assist: false, lowRange: true, diffLock: true, direction: 'forward' };
const cases = [
  { id: 'edge-full', edge: true, gas: 1 }, { id: 'center-full', gas: 1 },
  { id: 'center-gentle', gas: .28 }, { id: 'edge-gentle', edge: true, gas: .28, lift: 5, end: 8 },
  { id: 'dirt-full', soil: 'dirt', gas: 1, lift: 2, end: 3 },
  { id: 'dirt-gentle', soil: 'dirt', gas: .28, lift: 2, end: 5 },
  { id: 'dirt-coast', soil: 'dirt', gas: 1, lift: .6, end: 10 },
  { id: 'dirt-rest', soil: 'dirt', gas: 0 },
];
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const range = a => Math.max(...a) - Math.min(...a);

async function exercise(version, sim, config, snapshot) {
  const { id, gas, lift = 12, end = 20 } = config;
  const field = snapshot?.field ?? sim.createMudField(config.soil ?? 'clay');
  const car = snapshot ? snapshot.car
    : sim.createMudCar(sim.p, field, config.edge ? sim.MUD_EDGE_Z : sim.MUD_START.z);
  const xStart = sim.MUD_START.x, rows = [];
  const corners = sim.углыКузова(sim.p);
  for (let tick = snapshot?.tick ?? 0; tick < end * hz; tick++) {
    const input = { ...controls, throttle: tick < lift * hz ? gas : 0 };
    if (snapshot) sim.step(car, sim.p, sim.p.шина, field.sample, input, dt);
    else sim.stepMud(car, sim.p, field, input, dt);
    if ((tick + 1) % 5) continue;
    const patches = car.wheels.flatMap(w => w.patches ?? []);
    let hull = 0;
    sim.hullContacts(corners.map(v => sim.точкаКузова(car, ...v)), field.sample,
      () => hull++, car.wheels.filter(w => w.down).length / 4);
    rows.push({ t: (tick + 1) / hz, xM: car.x - xStart, yM: car.y, kmh: 3.6 * Math.hypot(car.vx, car.vz),
      rollDeg: car.roll * deg, pitchDeg: car.pitch * deg, rollRateDegS: car.вращение.x * deg,
      gear: car.gear + 1, rpm: car.rpm, clutchNm: car.clutchTorqueNm,
      treadMps: mean(car.wheels.map(w => Math.abs(w.spin * w.radius))),
      slowestRadS: Math.min(...car.wheels.map(w => w.spin)),
      pullN: patches.reduce((sum, p) => sum + p.longitudinalForceN * p.forward.x, 0),
      slopeN: patches.reduce((sum, p) => sum + p.loadN * p.normal.x, 0),
      tyreSupportN: patches.reduce((sum, p) => sum + p.loadN * p.normal.y, 0),
      hull, patches: patches.length, rutCm: field.maxDepth * 100 });
  }
  await writeFile(join(values.out, version + '-' + id + '.csv'), [
    Object.keys(rows[0]).join(','), ...rows.map(row => Object.values(row).join(',')),
  ].join('\n') + '\n');
  function window(a, b) {
    const s = rows.filter(r => r.t > a && r.t <= b);
    const get = k => s.map(row => row[k]), last = s.at(-1);
    return { xM: last.xM, kmh: last.kmh, rollDeg: range(get('rollDeg')), pitchDeg: range(get('pitchDeg')),
      heaveMm: 1000 * range(get('yM')), rutCm: last.rutCm,
      shifts: s.slice(1).filter((row, i) => row.gear !== s[i].gear).length,
      minSpinRadS: Math.min(...get('slowestRadS')), meanTreadMps: mean(get('treadMps')),
      rmsRollRateDegS: Math.sqrt(mean(get('rollRateDegS').map(v => v * v))),
      meanPullN: mean(get('pullN')), meanSlopeN: mean(get('slopeN')),
      meanTyreSupportN: mean(get('tyreSupportN')), maxHullContacts: Math.max(...get('hull')) };
  }
  return { drive: window(Math.max(0, lift - 3), lift), lift: window(lift, Math.min(end, lift + 3)),
    final: window(Math.max(lift, end - 3), end) };
}

// Send the upright car sideways into a 30 cm bank. Gravity and contact alone
// determine the rotation after impact; a flipped body has a downward roof normal.
function trip(sim) {
  const car = sim.createCar(sim.p, 0, 0, 0);
  const ground = (_x, z) => {
    const a = z - 1.6, slope = a > 0 && a < .1 ? 3 : 0, norm = Math.hypot(1, slope);
    return { height: Math.min(.3, Math.max(0, 3 * a)), nx: 0, ny: 1 / norm, nz: -slope / norm, material: 'asphalt' };
  };
  const neutral = { ...controls, neutral: true, throttle: 0 };
  for (let i = 0; i < 2 * hz; i++) sim.step(car, sim.p, sim.p.шина, ground, neutral, dt);
  car.vz = 5;
  let minUp = 1, maxRollDeg = 0;
  for (let i = 0; i < 3 * hz; i++) {
    sim.step(car, sim.p, sim.p.шина, ground, neutral, dt);
    minUp = Math.min(minUp, 1 - 2 * (car.q.x ** 2 + car.q.z ** 2));
    maxRollDeg = Math.max(maxRollDeg, Math.abs(car.roll * deg));
  }
  return { minUp, maxRollDeg };
}
function freezeRut() {
  const field = baseline.createMudField('clay');
  const car = baseline.createMudCar(baseline.p, field, baseline.MUD_EDGE_Z);
  for (let tick = 0; tick < 3 * hz; tick++)
    baseline.stepMud(car, baseline.p, field, { ...controls, throttle: 1 }, dt);
  return { car, field, tick: 3 * hz };
}
const result = {};
for (const [label, sim] of Object.entries({ baseline, candidate })) {
  if (!sim) continue;
  const data = {};
  for (const config of cases) data[config.id] = await exercise(label, sim, config);
  if (baseline) data.frozen = await exercise(label, sim, { id: 'frozen', edge: true, gas: 1 }, freezeRut());
  data.trip = trip(sim);
  result[label] = data;
}
await writeFile(join(values.out, 'summary.json'), JSON.stringify(result, null, 2) + '\n');
const current = result.candidate;
assert.equal(current['edge-full'].drive.shifts, 0);
assert.ok(current['edge-full'].drive.rollDeg < 1);
assert.ok(current['center-full'].drive.xM < .15 && current['center-full'].drive.maxHullContacts > 0);
assert.ok(current['center-full'].final.meanTreadMps < .02);
for (const name of ['edge-full', 'center-full', 'center-gentle'])
  assert.ok(current[name].lift.minSpinRadS > -1, name + ': wheel should not be launched backwards on lift');
assert.ok(current['dirt-coast'].final.kmh < .1);
assert.ok(current['center-gentle'].lift.rutCm - current['center-gentle'].drive.rutCm < 1);
assert.ok(current['center-gentle'].lift.heaveMm < 25);
assert.ok(current['edge-gentle'].drive.xM > 4);
assert.ok(current['dirt-full'].drive.xM > 5 && current['dirt-rest'].final.heaveMm < 1);
assert.ok(current.trip.minUp < 0);
if (baseline) {
  assert.ok(current.frozen.drive.rollDeg < result.baseline.frozen.drive.rollDeg);
  assert.ok(result.baseline.trip.minUp < 0);
}
console.log('Mud, lift-off, firm ground, body support and rollover checks passed.');
