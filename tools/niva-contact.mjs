// Run from any directory with Node 24. Tests use the actual fixed-step physics and terrain consumers.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createCar, step, wheelFrame } from '../src/car/car.ts';
import { NIVA as p } from '../src/car/passport.ts';
import { wheelPatches, wheelSoundContact } from '../src/car/wheel-contact.ts';
import { readVehicleSignals } from '../src/car/signals.ts';
import { add, subtract, scale, dot } from '../src/car/contact-math.ts';
import { terrainContact, createMudField } from '../src/trial/mud.ts';
import { carFaces } from '../src/trial/view-car.ts';
import { nivaCabinAnchors, nivaRimHit, nivaRimPoint } from '../src/car/niva-cabin-anchors.ts';

const g = 9.80665,
  input = { throttle: 0, brake: 0, steer: 0, neutral: true, handbrake: false, assist: false, autoReverse: false };
const zero = { x: 0, y: 0, z: 0 };
function spot(x, z, height = 0, grade = 0, resistance = 0) {
  const d = Math.hypot(1, grade);
  return {
    height,
    nx: 0,
    ny: 1 / d,
    nz: -grade / d,
    material: 'mud',
    soil: { x, z, grip: 0, resistance, depth: 0 },
  };
}
const flat = (x, z) => spot(x, z);
const run = (car, road, hz) => step(car, p, p.шина, road, input, 1 / hz);
const settled = (hz) => {
  const c = createCar(p, 0, 0, 0);
  for (let i = 0; i < 2 * hz; i++) run(c, flat, hz);
  return c;
};
const close = (a, b, tol, title) => assert.ok(Math.abs(a - b) <= tol, title + ' ' + a + ' vs ' + b);
const report = [];
const trace = ['hz,time_s,wall_normal_N,floor_normal_N,rear_travel_m'];
for (const hz of [300, 600, 1200]) {
  const initial = settled(hz);
  close(
    initial.wheels.reduce((v, w) => v + w.load, 0),
    p.mass * g,
    1,
    'static load',
  );
  const w0 = initial.wheels[3],
    hub0 = wheelFrame(initial, w0).hub;
  const rubber = carFaces(initial, p, initial)
    .filter((f) => f.part === 'wheel')
    .flatMap((f) => f.points)
    .filter((pt) => Math.abs(pt.x - hub0.x) < 0.4 && Math.abs(pt.z - hub0.z) < 0.11);
  close(Math.min(...rubber.map((pt) => pt.y)), 0, 0.0001, 'flattened tread on floor');
  const footprint = rubber.filter((v) => Math.abs(v.y) < 1e-5);
  assert.ok(Math.max(...footprint.map((v) => v.x)) - Math.min(...footprint.map((v) => v.x)) > 0.08);
  const compression = w0.patches[0].compressionM;
  close(w0.freeRadius - hub0.y, compression, 1e-6, 'loaded radius');
  assert.ok(compression > 0.01 && compression < 0.025);
  const outcomes = [];
  for (const sign of [-1, 1])
    for (const gap of [0.04, 0.14]) {
      const car = settled(hz),
        wi = sign > 0 ? 3 : 2,
        w = car.wheels[wi],
        z0 = wheelFrame(car, w).hub.z;
      const road = (x, z) => {
        const h = (sign * (z - z0) - gap) * Math.tan(Math.PI / 3);
        return spot(x, z, Math.min(0.12, Math.max(0, h)), h > 0 && h < 0.12 ? sign * Math.tan(Math.PI / 3) : 0);
      };
      run(car, road, hz);
      const floor = w.patches.find((b) => b.normal.y > 0.99),
        wall = w.patches.find((b) => b.normal.y < 0.7);
      assert.ok(floor && floor.loadN > 1);
      assert.equal(Boolean(wall), gap === 0.04);
      const lateral = car.vz * hz,
        vertical = w.patches.reduce((n, b) => n + b.normal.y * b.loadN, 0);
      // Closed-body horizontal momentum equals the sum of *all* external contact forces.
      const expected = car.wheels.flatMap((w) => w.patches).reduce((n, b) => n + b.normal.z * b.loadN, 0);
      close(lateral * p.mass, expected, 1e-5, 'horizontal reaction');
      const axleVelocity = (w) => w.verticalMotion.carrierSpeed + w.verticalMotion.rate;
      const verticalMomentumRate =
        (p.mass - 4 * p.unsprung) * (car.vy - initial.vy) * hz +
        p.unsprung *
          car.wheels.reduce((v, w, i) => v + (axleVelocity(w) - axleVelocity(initial.wheels[i])) * hz, 0);
      const externalY =
        car.wheels.flatMap((w) => w.patches).reduce((v, q) => v + q.loadN * q.normal.y, 0) - p.mass * g;
      close(verticalMomentumRate, externalY, 1e-4, 'vertical momentum of body + four unsprung masses');
      if (wall) {
        assert.ok(lateral * sign < 0 && floor.loadN < w0.load && vertical > 0);
        close(wall.point.y, road(wall.point.x, wall.point.z).height, 1e-10, 'wall position');
        const result = readVehicleSignals(car, p).wheels[wi];
        close(result.contacts.length, 2, 0, 'both surfaces in telemetry');
      } else close(lateral, 0, 1e-7, 'clear wall');
      outcomes.push({
        sign,
        gap,
        floorN: floor.loadN,
        wallN: wall?.loadN ?? 0,
        verticalN: vertical,
        accel: lateral,
      });
    }
  close(outcomes[0].accel, -outcomes[2].accel, 1e-6, 'mirrored wall');
  // Same world hub velocity: exactly cancel body heave using the suspension guide.
  const heave = [0, 0.6].map((v) => {
    const car = settled(hz);
    car.vy = v;
    for (const w of car.wheels) {
      w.verticalMotion.rate = -v;
      w.verticalMotion.carrierSpeed = v;
    }
    const road = (x, z) => {
      const grade = Math.tan(Math.PI / 6),
        h = grade * (z - (Math.sign(z) * p.trackRear) / 2);
      return spot(x, z, Math.min(0.09, Math.max(-0.09, h)), Math.abs(h) < 0.09 ? grade : 0);
    };
    run(car, road, hz);
    return car.wheels[3].patches[0].lateralMps;
  });
  close(heave[0], heave[1], 1e-7, 'independent hub motion');
  const yaw = settled(hz);
  yaw.вращение.y = 1;
  for (let i = 0; i < hz; i++) run(yaw, flat, hz);
  close(yaw.вращение.y, 1, 1e-6, 'no passive yaw torque with zero grip');
  const transverse = settled(hz);
  transverse.vz = 1;
  run(transverse, (x, z) => spot(x, z, 0, 0, 0.437), hz);
  close(transverse.vz, 1, 1e-8, 'longitudinal resistance does not glue wheel to flat ground sideways');
  // Drift across a flat floor into a 60-degree lip, then let its reaction unload the shoulder.
  const mirrors = [-1, 1].map((sign) => {
    const car = settled(hz),
      wi = sign > 0 ? 3 : 2,
      start = wheelFrame(car, car.wheels[wi]).hub.z;
    car.vz = 0.65 * sign;
    let impulseNs = 0,
      peakN = 0,
      first = Infinity,
      last = 0;
    const bank = (x, z) => {
      const h = (sign * (z - start) - 0.14) * Math.tan(Math.PI / 3);
      return spot(x, z, Math.max(0, Math.min(0.12, h)), h > 0 && h < 0.12 ? sign * Math.tan(Math.PI / 3) : 0);
    };
    for (let i = 0; i < hz; i++) {
      run(car, bank, hz);
      if (sign === 1) {
        const patches = car.wheels[wi].patches;
        trace.push(
          [
            hz,
            i / hz,
            patches.find((b) => Math.abs(b.normal.z) > 0.8)?.loadN ?? 0,
            patches.find((b) => b.normal.y > 0.99)?.loadN ?? 0,
            car.wheels[wi].travel,
          ].join(','),
        );
      }
      for (const patch of car.wheels[wi].patches)
        if (Math.abs(patch.normal.z) > 0.8) {
          first = Math.min(first, i / hz);
          last = i / hz;
          peakN = Math.max(peakN, patch.loadN);
          impulseNs += (patch.loadN * Math.abs(patch.normal.z)) / hz;
        }
    }
    assert.ok(first > 0 && first < 0.5 && last > first && last < 0.99);
    return { impulseNs, peakN, first, last };
  });
  close(mirrors[0].impulseNs, mirrors[1].impulseNs, 0.01, 'dynamic mirror impulse');
  const firstContact = [];
  for (const vy of [0, -1, 1]) {
    const car = settled(hz);
    for (const w of car.wheels) {
      w.patches = [];
      w.down = false;
      w.load = 0;
      w.verticalMotion.tyreCompression = 0;
      w.verticalMotion.rate = 0;
      w.verticalMotion.carrierSpeed = vy;
    }
    car.vy = vy;
    run(car, flat, hz);
    const patch = car.wheels[3].patches[0];
    const elastic = patch.compressionM * p.suspensionGeometry.rearContactStiffness;
    const damper = patch.loadN - elastic;
    const expected = -vy * 2 * 0.03 * Math.sqrt(p.unsprung * p.suspensionGeometry.rearContactStiffness);
    close(damper, expected, 1e-4, 'first-touch damping');
    firstContact.push(damper);
  }
  run(initial, (x, z) => ({ ...flat(x, z), present: false }), hz);
  assert.ok(initial.wheels.every((w) => w.patches.length === 0 && w.load === 0 && !w.down));
  const freeHub = wheelFrame(initial, w0).hub;
  const airborne = carFaces(initial, p, initial)
    .filter((f) => f.part === 'wheel')
    .flatMap((f) => f.points)
    .filter((pt) => Math.abs(pt.x - freeHub.x) < 0.4 && Math.abs(pt.z - freeHub.z) < 0.11);
  close(freeHub.y - Math.min(...airborne.map((pt) => pt.y)), w0.freeRadius, 1e-6, 'rubber rebounds in air');
  report.push({
    hz,
    wallImpulseNs: mirrors[0].impulseNs,
    wallPeakN: mirrors[0].peakN,
    wallReleaseS: mirrors[0].last,
    shoulderN: outcomes[2].wallN,
    floorN: outcomes[2].floorN,
    verticalN: outcomes[2].verticalN,
    wallAccel: outcomes[2].accel,
    clearAccel: outcomes[3].accel,
    heaveSlip: heave[1] - heave[0],
    yaw1s: yaw.вращение.y,
    compressionMm: 1000 * compression,
    impactDampingN: firstContact[1],
  });
}
for (const row of report)
  close(row.wallImpulseNs, report[2].wallImpulseNs, 0.02 * report[2].wallImpulseNs, 'dynamic impulse convergence');
for (const row of report)
  close(row.shoulderN, report[0].shoulderN, 0.05, 'wall at matched poses across frequencies');

// One wheel rolls at 4 m/s up an analytic plane. Feed the exact force-step patch into clay and audio.
// A narrow symmetric groove can support both sides at once. The resultant has no side bias.
{
  const w = createCar(p, 0, 0, 0).wheels[3],
    hub = { x: 0, y: 0.33, z: 0 };
  const frame = { hub, forward: { x: 1, y: 0, z: 0 }, axle: { x: 0, y: 0, z: 1 } };
  for (const side of ['z', 'x']) {
    const grade = side === 'z' ? Math.sqrt(3) : 1,
      gap = side === 'z' ? 0.048 : 0.09;
    const terrain = (x, z) => {
      const u = side === 'z' ? z : x,
        h = (Math.abs(u) - gap) * grade;
      const slope = h > 0 && h < 0.3 ? grade * Math.sign(u) : 0;
      const d = Math.hypot(1, slope);
      return {
        height: Math.min(0.3, Math.max(0, h)),
        ny: 1 / d,
        material: 'rock',
        nz: side === 'z' ? -slope / d : 0,
        nx: side === 'x' ? -slope / d : 0,
      };
    };
    const patches = wheelPatches(w, frame, 0.345, 0.0925, terrain, zero, zero, 195000, 34);
    assert.ok(patches.some((q) => q.normal[side] > 0.5) && patches.some((q) => q.normal[side] < -0.5));
    close(
      patches.reduce((v, q) => v + q.normal[side] * q.loadN, 0),
      0,
      0.01,
      'symmetric narrow groove',
    );
  }
}
const pureRoll = [];
for (const degrees of [0, 40]) {
  const field = createMudField(),
    car = createCar(p, 47, -5.5, 0),
    w = car.wheels[3];
  const a = (degrees * Math.PI) / 180,
    n = { x: -Math.sin(a), y: Math.cos(a), z: 0 },
    f = { x: Math.cos(a), y: Math.sin(a), z: 0 };
  const radius = 0.345,
    compression = 0.016,
    point = { x: 47, y: 0, z: -5.5 },
    hub = add(point, scale(n, radius - compression));
  const road = (x, z) => ({ ...field.sample(x, z), height: (x - point.x) * Math.tan(a), nx: n.x, ny: n.y, nz: 0 });
  w.spin = 4 / (radius - compression);
  w.patches = wheelPatches(
    w,
    { hub, forward: f, axle: { x: 0, y: 0, z: 1 } },
    radius,
    p.wheelRear.width / 2,
    road,
    scale(f, 4),
    zero,
    p.suspensionGeometry.rearContactStiffness,
    p.unsprung,
  );
  assert.equal(w.patches.length, 1);
  const patch = w.patches[0];
  w.load = patch.loadN;
  w.soil = patch.soil;
  w.down = true;
  const dto = readVehicleSignals(car, p).wheels[3],
    ground = terrainContact(field, car, w),
    sound = wheelSoundContact(w);
  close(patch.treadRelativeMps, 0, 1e-8, 'pure rolling');
  close(ground.treadRelativeMps, dto.contacts[0].treadRelativeMps, 1e-8, 'terrain and physics');
  close(sound.spin * sound.radius - sound.along, ground.treadRelativeMps, 1e-8, 'audio and physics');
  close(dot(n, patch.forward), 0, 1e-8, 'contact force frame');
  field.advance(car, p, 1 / 600);
  pureRoll.push(field.depthAt(47, -5.5));
}
close(pureRoll[0], pureRoll[1], 1e-9, 'equal compaction, zero artificial shear on grade');
const cabin = nivaCabinAnchors(p);
close(cabin.hub.x - cabin.eye.x, 0.54, 1e-8, 'estimated driving position');
for (let i = 0; i < 360; i++) {
  const h = Math.sin((i * Math.PI) / 180) * cabin.rimRadiusM;
  const point = add(cabin.hub, scale(cabin.rimUp, h)),
    glassX = 0.802 - 0.7 * (point.y - 0.33);
  const angle = (i * Math.PI) / 180;
  const rim = nivaRimPoint(cabin, angle);
  const hit = nivaRimHit(cabin, cabin.eye, subtract(rim, cabin.eye));
  close(hit.radiusM, cabin.rimRadiusM, 1e-9, 'mouse ray on rim');
  close(Math.cos(hit.angle - angle), 1, 1e-9, 'mouse angle agrees with drawn rim');
  assert.ok(glassX - point.x > 0.3);
}
const traceOption = process.argv.indexOf('--trace');
if (traceOption >= 0) writeFileSync(process.argv[traceOption + 1], trace.join('\n') + '\n');
console.table(report);
console.log({ pureRollCompactionMm: pureRoll.map((d) => 1000 * d), cabin });
