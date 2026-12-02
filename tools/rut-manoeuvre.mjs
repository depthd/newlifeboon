// node tools/rut-manoeuvre.mjs [measurements.json]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { NIVA } from '../src/car/passport.ts';
import { PHYSICS_STEP as dt, step, центрКолеса } from '../src/car/car.ts';
import { atPoint } from '../src/car/two-body.ts';
import { createMudField, createMudCar, TERRAIN_SPACING } from '../src/trial/mud.ts';
import { TRAIL_BOUNDS, TRAIL_FINISH } from '../src/trial/forest-trail.ts';
import { wetWallEntry, wallInput } from '../src/trial/rut-manoeuvre.ts';

const sectionX = 56;
const zGrid = Array.from({ length: 141 }, (_, i) => -10 + 0.05 * i);
const profile = field => zGrid.map(z => field.sample(sectionX, z).height);
const newTrail = () => createMudField('forest-trail');
const stoneSpot = createMudField('water-rock', 0).sample(48, -6);
const inBank = x => x >= 50 && x <= 66;

// Keep the actual vehicle in the water calculation, including its angular
// and linear drag impulses. Withhold only plastic updates at selected patches.
function advanceWithoutSoilLoads(field, car, omit) {
  const wheels = car.wheels;
  car.wheels = wheels.map(w => ({ ...w, patches: w.patches?.map(p => omit(p.point.x) ? { ...p, soil: undefined } : p) }));
  try {
    field.advance(car, NIVA, dt);
  } finally {
    car.wheels = wheels;
  }
}

function mapDigest(field) {
  const values = [];
  const cols = Math.round((TRAIL_BOUNDS.xMax - TRAIL_BOUNDS.xMin) / TERRAIN_SPACING);
  const rows = Math.round((TRAIL_BOUNDS.zMax - TRAIL_BOUNDS.zMin) / TERRAIN_SPACING);
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const x = TRAIL_BOUNDS.xMin + TERRAIN_SPACING * i, z = TRAIL_BOUNDS.zMin + TERRAIN_SPACING * j;
    values.push(field.sample(x, z).height, field.compressedAt(x, z));
  }
  return createHash('sha256').update(Buffer.from(Float64Array.from(values).buffer)).digest('hex');
}

// Horizontal body-side velocity of the rigid body at each axle midpoint.
// This excludes tyre spin and vertical motion of the suspension.
function axleSpeeds(car) {
  const side = { x: -Math.sin(car.yaw), y: 0, z: Math.cos(car.yaw) };
  const speeds = car.wheels.map(w => atPoint(car, NIVA, центрКолеса(car, w, w.travel), side).speed);
  return { front: (speeds[0] + speeds[1]) / 2, rear: (speeds[2] + speeds[3]) / 2 };
}

function wallAtTenCm(section) {
  // Descending face of the right-hand rut. The 10 cm contour stays inside
  // this survey bracket in all runs. Interpolate along the contact mesh.
  const i = section.findIndex((y, i) => zGrid[i] >= -7.2 && zGrid[i] < -6.5 && y >= -0.10 && section[i + 1] < -0.10);
  assert.notEqual(i, -1);
  return zGrid[i] + (zGrid[i + 1] - zGrid[i]) * (-0.10 - section[i]) / (section[i + 1] - section[i]);
}

function drive(action, bank = 'wet', approachGas = 0.85, replay, record) {
  const field = newTrail(), car = createMudCar(NIVA, field);
  const localControl = newTrail();
  const common = createHash('sha256'), trace = [], stations = {};
  let entry, prefix, before, end, peak, movingSlideS = 0, minKmh = Infinity, wallImpulseNs = 0;
  let sectionLoadNs = 0, sectionPatch;
  for (let tick = 0; tick < (replay?.length ?? 19 / dt) && car.x < TRAIL_FINISH; tick++) {
    const t = tick * dt;
    if (!entry) {
      entry = wetWallEntry(car, t);
      if (entry) {
        prefix = { history: common.digest('hex'), map: mapDigest(field) };
        before = profile(field);
      }
    }
    const lag = entry && t - entry.timeS;
    let input = wallInput(car, action !== 'straight', lag);
    if (!entry || action === 'straight') input = { ...input, throttle: approachGas };
    if (action === 'steer-only') input = { ...input, throttle: approachGas };
    if (action === 'deep' && entry) input = { ...input, steer: lag < 0.85 ? -0.65 : 0, throttle: 0.85 };
    if (replay) input = replay[tick];
    record?.push(input);
    if (!entry) common.update(JSON.stringify([car.x, car.y, car.z, car.q, car.vx, car.vz, input,
      car.wheels.map(w => w.patches?.map(p => [p.point, p.loadN, p.lateralMps, p.treadRelativeMps]))]));
    const prev = { x: car.x, z: car.z };
    const locked = entry && bank !== 'wet';
    const sample = locked && bank === 'rock' ? (x, z) => {
      const spot = field.sample(x, z);
      return inBank(x) && spot.soil ? { ...spot, material: stoneSpot.material, soil: { ...stoneSpot.soil, x, z } } : spot;
    } : field.sample;
    step(car, NIVA, NIVA.шина, sample, input, dt);
    if (locked) advanceWithoutSoilLoads(field, car, inBank);
    else field.advance(car, NIVA, dt);
    // This field receives the very same solved loads. Only contacts within 1.2 m
    // of the survey plane are withheld. It never feeds back into the vehicle.
    const witness = { ...car, вращение: { ...car.вращение } };
    advanceWithoutSoilLoads(localControl, witness, x => Math.abs(x - sectionX) < 1.2);
    const kmh = Math.hypot(car.vx, car.vz) * 3.6;
    const axle = axleSpeeds(car);
    end = { t: (tick + 1) * dt, x: car.x, z: car.z, kmh, yaw: car.yaw, ...axle };
    if (entry && car.x <= 69) {
      minKmh = Math.min(minKmh, kmh);
      if (!peak || Math.abs(axle.rear) > Math.abs(peak.rear)) peak = end;
      if (Math.abs(axle.rear) > 1 && kmh > 5) movingSlideS += dt;
      for (const [wheel, w] of car.wheels.entries()) for (const p of w.patches ?? []) {
        if (inBank(p.point.x) && Math.abs(p.normal.z) > 0.28)
          wallImpulseNs += Math.abs(p.loadN * p.normal.z) * dt;
        if (Math.abs(p.point.x - sectionX) < 0.35) sectionLoadNs += p.loadN * dt;
        if (Math.abs(p.point.x - sectionX) <= 0.15 && p.point.z >= -7.2 && p.point.z <= -6.5) {
          const normalZN = p.loadN * p.normal.z;
          if (!sectionPatch || Math.abs(normalZN) > Math.abs(sectionPatch.normalZN)) {
            sectionPatch = { wheel, t: end.t, point: { ...p.point }, normal: { ...p.normal }, loadN: p.loadN, normalZN,
              treadMps: p.treadRelativeMps, lateralMps: p.lateralMps };
          }
        }
      }
    }
    for (const station of [56, 60, 64, 68, 77]) {
      if (prev.x < station && car.x >= station)
        stations[station] = prev.z + (car.z - prev.z) * (station - prev.x) / (car.x - prev.x);
    }
    if (tick % 12 === 0 || car.x >= TRAIL_FINISH) trace.push(end);
  }
  assert.ok(entry && before && end && peak);
  const after = profile(field), unloaded = profile(localControl);
  assert.deepEqual(unloaded, before, 'Identical cross-section without local wheel loads');
  const heights = after.map((v, i) => v - before[i]);
  return { action, bank, approachGas, prefix, entry, end, stations, peak, movingSlideS, minKmh, wallImpulseNs, sectionLoadNs, sectionPatch,
    wallBeforeZ: wallAtTenCm(before), wallAfterZ: wallAtTenCm(after), wallControlZ: wallAtTenCm(unloaded),
    before, after, unloaded, cutM: -Math.min(...heights), heaveM: Math.max(...heights), trace };
}

const commands = [];
const turning = drive('turn', 'wet', 0.85, undefined, commands);
const runs = {
  straight: drive('straight'), turn: turning, steerOnly: drive('steer-only'),
  frozenWet: drive('turn', 'frozen-wet', 0.85, commands), rock: drive('turn', 'rock', 0.85, commands), deep: drive('deep'),
};
const { straight, turn, frozenWet, rock, deep } = runs;
for (const [label, run] of Object.entries(runs)) {
  const { before, after, unloaded, trace, prefix, entry, ...summary } = run;
  console.log(label, JSON.stringify(summary));
}
console.log('Common entry', JSON.stringify(turn.entry), JSON.stringify(turn.prefix));
for (const run of Object.values(runs)) {
  assert.deepEqual(run.prefix, runs.turn.prefix);
  assert.deepEqual(run.entry, runs.turn.entry);
  assert.deepEqual(run.before, runs.turn.before);
}
assert.ok(turn.entry.loadN > 350 && Math.abs(turn.entry.normal.z) > 0.28);
assert.ok(Math.abs(turn.stations[60] - straight.stations[60]) > 0.35);
assert.ok(turn.end.x >= 77 && turn.end.kmh > 24 && Math.abs(turn.end.rear) < 0.85);
assert.ok(Math.abs(turn.peak.rear) > 1.5 && turn.movingSlideS > 0.1);
assert.ok(turn.sectionLoadNs > 50 && turn.cutM > 0.005 && turn.heaveM > 0.0005);
assert.ok(turn.wallBeforeZ - turn.wallAfterZ > 0.10 && Math.abs(turn.sectionPatch.normalZN) > 300);
assert.equal(turn.wallBeforeZ, turn.wallControlZ);
assert.deepEqual(rock.after, rock.before);
assert.deepEqual(frozenWet.after, frozenWet.before);
assert.ok(deep.end.x < 65 && deep.end.kmh < 0.5 && deep.trace.filter(p => p.t > 13).every(p => p.x < 64));
const slow = { straight: drive('straight', 'wet', 0.28), turn: drive('steer-only', 'wet', 0.28) };
assert.deepEqual(slow.turn.prefix, slow.straight.prefix);
assert.deepEqual(slow.turn.entry, slow.straight.entry);
assert.ok(Math.abs(slow.turn.stations[56] - slow.straight.stations[56]) < 0.4 && slow.turn.end.x < 60 && slow.straight.end.x < 60);
console.log('28% throttle throughout', JSON.stringify({ entry: slow.turn.entry, straight: slow.straight.end, turn: slow.turn.end,
  straightStations: slow.straight.stations, turnStations: slow.turn.stations }));
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify({ sectionX, zGrid, dt, runs, slow, turnCommands: commands.map(c => [c.throttle, c.steer]) }));
