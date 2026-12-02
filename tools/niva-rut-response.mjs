// Node 24. --source lets this driver test another checkout that includes forest-trail.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  source: { type: 'string', default: resolve(import.meta.dirname, '..') },
  out: { type: 'string', default: 'build/niva-rut-response' },
} });
await mkdir(values.out, { recursive: true });
const module = file => import(pathToFileURL(resolve(values.source, 'src', file)));
const { NIVA: p } = await module('car/passport.ts');
const { PHYSICS_STEP: dt, step, wheelFrame, точкаКузова, углыКузова } = await module('car/car.ts');
const { hullContacts } = await module('car/contacts.ts');
const { createOffroadCar } = await module('trial/offroad.ts');
const { createMudCar, createMudField } = await module('trial/mud.ts');
const { TRAIL_START } = await module('trial/forest-trail.ts');
const corners = углыКузова(p);
const deg = 180 / Math.PI, gateX = 52;
const rutSlope = .11, centre = x => -7.55 + rutSlope * (x - gateX);
const controls = { brake: 0, handbrake: false, assist: false, diffLock: true, lowRange: true, direction: 'forward' };
const noSide = { ...p.шина, gripY: 0 };
const wetName = 'forest';
const surface = (kind, x, z) => ({ height: 0, nx: 0, ny: 1, nz: 0,
  material: kind, ...(kind === 'dirt' && { soil: { x, z, grip: .74, resistance: .02, depth: 0 } }) });

function motion(c, previous) {
  // Difference the two actual rear hubs across a physics tick. This includes
  // axle articulation and body roll as well as translation and yaw.
  const l = wheelFrame(c, c.wheels[2]).hub, r = wheelFrame(c, c.wheels[3]).hub;
  const rearX = (l.x + r.x) / 2, rearZ = (l.z + r.z) / 2;
  const rx = previous ? (rearX - previous.rearX) / dt : c.vx;
  const rz = previous ? (rearZ - previous.rearZ) / dt : c.vz;
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const rearU = rx * cs + rz * sn, rearV = -rx * sn + rz * cs;
  return { x: c.x, z: c.z, rearX, rearZ, u: c.vx * cs + c.vz * sn, v: -c.vx * sn + c.vz * cs,
    rearU, rearV, rearDeg: Math.atan2(rearV, rearU) * deg, yawDeg: c.yaw * deg, steerDeg: c.steer * deg };
}

function forces(c, ground) {
  const sideways = v => (v.z - rutSlope * v.x) / Math.hypot(1, rutSlope);
  let normalN = 0, tyreSideN = 0, driveN = 0, resistanceN = 0, wetWheels = 0, loadN = 0;
  let wetRearWheels = 0, normalsAbsN = 0, frontNormalN = 0;
  let bankForwardN = 0, treadForwardN = 0, resistanceForwardN = 0;
  const alongRut = v => (v.x + rutSlope * v.z) / Math.hypot(1, rutSlope);
  for (const [i, wheel] of c.wheels.entries()) {
    const patches = wheel.patches ?? [];
    const wet = patches.some(p => p.material === 'mud' && p.loadN > 1);
    wetWheels += +wet;
    if (i >= 2) wetRearWheels += +wet;
    for (const face of patches) {
      const n = face.loadN * sideways(face.normal);
      normalN += n;
      normalsAbsN += Math.abs(n);
      if (i < 2) frontNormalN += n;
      tyreSideN += face.lateralForceN * sideways(face.right);
      const resistance = (face.soil?.resistance ?? 0) * face.loadN * face.alongMps / Math.max(.13, Math.abs(face.alongMps));
      driveN += (face.longitudinalForceN + resistance) * sideways(face.forward);
      resistanceN -= resistance * sideways(face.forward);
      bankForwardN += face.loadN * alongRut(face.normal);
      treadForwardN += (face.longitudinalForceN + resistance) * alongRut(face.forward) + face.lateralForceN * alongRut(face.right);
      resistanceForwardN -= resistance * alongRut(face.forward);
      loadN += face.loadN * face.normal.y;
    }
  }
  let hull = 0;
  hullContacts(corners.map(v => точкаКузова(c, ...v)), ground, () => hull++, c.wheels.filter(w => w.down).length / 4);
  return { normalN, normalsAbsN, frontNormalN, tyreSideN, driveN, resistanceN, wetWheels, wetRearWheels, loadN, hull, bankForwardN, treadForwardN, resistanceForwardN };
}

function run({ approach = 'centre', kind = wetName, mode = 'straight', gas = .72, entryGas = gas,
  diagnostic, onlyEntry = false, recovery = false }) {
  const field = kind === wetName ? createMudField('forest-trail') : undefined;
  let gate, trigger, wall, previous, correctionSign = 0;
  let reference;
  if (['shape-only', 'material-only'].includes(diagnostic))
    reference = run({ approach, kind, gas, entryGas, onlyEntry: 'field' });
  const ground = (x, z) => {
    if (!field) return surface(kind, x, z);
    const current = field.sample(x, z);
    if (!gate || !reference) return current;
    // The independently replayed reference stops just before the intervention.
    // Use one field's contact surface and the other field's material at that world point.
    const initial = reference.sample(x, z);
    const [shape, material] = diagnostic === 'shape-only' ? [current, initial] : [initial, current];
    return { ...shape, material: material.material, soil: material.soil };
  };
  const c = field ? createMudCar(p, field) : createOffroadCar(p, TRAIL_START, ground);
  const rows = [];
  for (let tick = 0; tick < 25 / dt; tick++) {
    const m = motion(c, previous);
    previous = m;
    if (!gate && c.x >= gateX) {
      gate = { tick, ...m, ...forces(c, ground), spin: c.wheels.map(w => w.spin), rutM: field?.maxDepth ?? 0 };
      if (onlyEntry) return onlyEntry === 'field' ? field : gate;
    }
    const age = gate ? (tick - gate.tick) * dt : -1;
    let steer = 0, throttle = gate ? gas : entryGas;
    if (!gate && approach === 'centre') {
      // Common approach lines the wheels up with the two old grooves before the pulse.
      const target = centre(Math.max(47, c.x + 5));
      steer = Math.max(-.5, Math.min(.5, 1.7 * (Math.atan2(target - c.z, 5) - c.yaw)));
    }
    if (age >= 0 && age < .7) {
      if (recovery || ['pulse', 'turn-pulse'].includes(mode)) throttle = 1;
      if (!recovery && ['turn', 'turn-pulse'].includes(mode)) steer = .50;
    }
    if (recovery && !trigger && age > .15 && m.rearU > 2 && Math.abs(m.rearDeg) >= 6) {
      trigger = { tick, age, ...m, ...forces(c, ground) };
      correctionSign = Math.sign(m.rearV);
    }
    if (field && !diagnostic && !onlyEntry && !recovery && gate && mode === 'turn-pulse') {
      if (!wall && age >= .05) {
        const contacts = c.wheels.slice(0, 2).flatMap(w => w.patches ?? []);
        const face = contacts.filter(p => p.material === 'mud' && p.loadN > 1000 && Math.abs(p.normal.z) > .25)
          .sort((a, b) => b.loadN - a.loadN)[0];
        if (face) {
          const {x, z} = face.point, s = field.sample(x, z);
          if (Math.abs(s.nz) > .25)
            wall = { tick, x, z, age, heightM: s.height, gradeZ: -s.nz / s.ny, loadN: face.loadN };
        }
      }
      if (wall && tick - wall.tick === Math.round(.5 / dt)) {
        // At fixed x, follow the nearest crossing of the original height with the same slope sign.
        // On this triangulated surface, interpolate within a 2 mm bracket.
        const roots = [], radius = .30, spacing = .002;
        let za = wall.z - radius, ya = field.sample(wall.x, za).height - wall.heightM;
        for (let i = 1; i <= 2 * radius / spacing; i++) {
          const zb = wall.z - radius + i * spacing, yb = field.sample(wall.x, zb).height - wall.heightM;
          if (ya * yb <= 0 && (yb - ya) * wall.gradeZ > 0) roots.push(za - ya * (zb - za) / (yb - ya));
          za = zb; ya = yb;
        }
        roots.sort((a, b) => Math.abs(a - wall.z) - Math.abs(b - wall.z));
        wall.roots = roots.length;
        wall.shiftMm = roots.length ? 1000 * (roots[0] - wall.z) : null;
        wall.verticalMm = 1000 * (field.sample(wall.x, wall.z).height - wall.heightM);
      }
    }
    const afterSlip = trigger ? (tick - trigger.tick) * dt : -1;
    if (afterSlip >= 0 && afterSlip < .8) {
      if (mode === 'ease' || mode === 'catch') throttle = .42;
      if (mode === 'countersteer' || mode === 'catch') steer = correctionSign * .48;
    }
    if (tick % 6 === 0 || gate?.tick === tick || trigger?.tick === tick)
      rows.push({ t: tick * dt, age, afterSlip, ...m, steer, throttle, ...forces(c, ground) });
    if (age >= 4 || afterSlip >= 1.8) break;
    const tyre = gate && diagnostic === 'no-tyre-side' ? noSide : p.шина;
    step(c, p, tyre, ground, { ...controls, steer, throttle }, dt);
    if (field && !(gate && diagnostic === 'frozen')) field.advance(c, p, dt);
  }
  assert.ok(gate, 'did not reach the rut entrance');
  return { rows, gate, trigger, wall };
}

function sampleAt(rows, field, target) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][field] < target) continue;
    if (i === 0 || rows[i][field] === target) return rows[i];
    const a = rows[i - 1], b = rows[i], f = (target - a[field]) / (b[field] - a[field]);
    return Object.fromEntries(Object.keys(a).map(k => [k, a[k] + f * (b[k] - a[k])]));
  }
  return null;
}
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const pick = row => row && Object.fromEntries(['x','z','u','rearU','rearV','rearDeg','yawDeg'].map(k => [k,row[k]]));
const output = {};
async function record(id, settings) {
  const { rows, gate, trigger, wall } = run(settings);
  const d = rows.filter(r => r.age >= 0), first = d.filter(r => r.age > 0 && r.age <= 1);
  const moving = d.filter(r => r.rearU >= 2 && r.x <= 66 && r.age <= 2);
  const peak = moving.reduce((a, r) => Math.abs(r.rearDeg) > Math.abs(a.rearDeg) ? r : a, moving[0]);
  const post = trigger ? d.filter(r => r.afterSlip >= 0) : [];
  const moment = t => pick(sampleAt(d, 'age', t));
  let recovered = null;
  for (let i = 0; i < post.length; i++) {
    if (post[i].afterSlip < .2) continue;
    const span = post.slice(i, i + 21);
    if (span.length === 21 && span.at(-1).t - span[0].t >= .195
      && span.every(r => r.rearU > 2 && Math.abs(r.rearDeg) < 3)) {
      recovered = { afterSlip: post[i].afterSlip, ...pick(post[i]) }; break;
    }
  }
  const station = x => pick(sampleAt(d, 'x', x));
  output[id] = { settings, gate, trigger, wall, peakMoving: { age: peak?.age, ...pick(peak) },
    halfSecond: moment(.5), oneSecond: moment(1), twoSeconds: moment(2), end: pick(d.at(-1)),
    x56: station(56), x58: station(58), x60: station(60), x64: station(64),
    slipPlus08: pick(sampleAt(post, 'afterSlip', .8)), slipPlus16: pick(sampleAt(post, 'afterSlip', 1.6)), recovered,
    firstSecond: { meanAbsNormalN: mean(first.map(r => Math.abs(r.normalN))), meanAbsTyreSideN: mean(first.map(r => Math.abs(r.tyreSideN))),
      meanAbsDriveN: mean(first.map(r => Math.abs(r.driveN))), meanAbsResistanceN: mean(first.map(r => Math.abs(r.resistanceN))),
      peakNormalN: Math.max(...first.map(r => Math.abs(r.normalN))),
      hullFraction: mean(first.map(r => +(r.hull > 0))), wetWheels: mean(first.map(r => r.wetWheels)) } };
  await writeFile(join(values.out, id + '.csv'), [Object.keys(rows[0]).join(','),
    ...rows.map(row => Object.values(row).join(','))].join('\n') + '\n');
  return gate;
}

for (const approach of ['centre', 'edge']) {
  let gate;
  for (const mode of ['straight', 'pulse', 'turn', 'turn-pulse']) {
    const next = await record(approach + '-' + mode, { approach, mode });
    if (gate) assert.deepEqual(next, gate);
    gate = next;
  }
}
for (const mode of ['none', 'ease', 'countersteer', 'catch'])
  await record('slip-' + mode, { approach: 'edge', mode, recovery: true });
for (const mode of ['ease', 'countersteer', 'catch'])
  assert.deepEqual(output['slip-' + mode].trigger, output['slip-none'].trigger);
assert.ok(output['slip-none'].trigger, 'slip occurred while moving');

for (const diagnostic of ['no-tyre-side', 'frozen', 'shape-only', 'material-only']) for (const mode of ['straight', 'turn-pulse']) {
  const gate = await record(diagnostic + '-' + mode, { diagnostic, mode });
  assert.deepEqual(gate, output['centre-straight'].gate);
}
for (const gas of [.28, .50])
  await record('centre-' + Math.round(100 * gas), { mode: 'turn-pulse', gas });

for (const kind of ['dirt', 'asphalt']) {
  // Match forward speed just before the intervention; every in-gate pedal programme is identical.
  const target = output['centre-straight'].gate.u;
  let lo = .05, hi = 1, entryGas, closest = Infinity;
  for (let i = 0; i < 12; i++) {
    const trialGas = (lo + hi) / 2;
    const gate = run({ kind, entryGas: trialGas, onlyEntry: true });
    if (!gate || !Number.isFinite(gate.u)) throw Error('control approach did not reach the gate');
    if (Math.abs(gate.u - target) < closest) {
      entryGas = trialGas; closest = Math.abs(gate.u - target);
    }
    if (gate.u < target) lo = trialGas;
    else hi = trialGas;
  }
  assert.ok(closest < .15, kind + ': matched entry speed');
  const straight = await record(kind + '-straight', { kind, mode: 'straight', entryGas });
  const turn = await record(kind + '-turn-pulse', { kind, mode: 'turn-pulse', entryGas });
  assert.deepEqual(straight, turn);
}
assert.equal(output['no-tyre-side-turn-pulse'].firstSecond.meanAbsTyreSideN, 0);
for (const kind of ['dirt','asphalt'])
  assert.ok(output[kind + '-turn-pulse'].x58.z > output[kind + '-straight'].x58.z);
const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: values.source, encoding: 'utf8' }).trim();
await writeFile(join(values.out, 'summary.json'), JSON.stringify({ source, dt, gateX, runs: output }, null, 2) + '\n');
console.log(Object.keys(output).length, 'runs at', source);
