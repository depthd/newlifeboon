import assert from 'node:assert/strict';
import { PHYSICS_STEP as dt, step, wheelFrame, type Car } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { readVehicleSignals } from '../src/car/signals.ts';
import { createMudField, createMudCar, crossRutInput, stepMud, terrainContacts, MUD_DEMO_SECONDS, MUD_EXIT_X, type MudField } from '../src/trial/mud.ts';

// Independent geometric witness on the lower half of the same rounded tread
// used by treadOffset. This measures clearance only, never applies forces.
function clearance(car: Car, field: MudField) {
  const w = car.wheels[1], { hub, forward, up, axle } = wheelFrame(car, w);
  const crown = NIVA.wheelFront.width / 2;
  let gap = Infinity;
  for (let i = -24; i <= 24; i++) {
    const angle = i * Math.PI / 48, sin = Math.sin(angle), cos = Math.cos(angle);
    for (let j = -8; j <= 8; j++) {
      const arc = j * Math.PI / 16, side = crown * Math.sin(arc), radius = (w.freeRadius ?? w.radius) - crown + crown * Math.cos(arc);
      const x = hub.x + (forward.x * sin - up.x * cos) * radius + axle.x * side;
      const y = hub.y + (forward.y * sin - up.y * cos) * radius + axle.y * side;
      const z = hub.z + (forward.z * sin - up.z * cos) * radius + axle.z * side;
      gap = Math.min(gap, y - field.sample(x, z).height);
    }
  }
  return gap;
}

type Patch = ReturnType<typeof terrainContacts>[number];
const floor = (p: Patch) => p.normal.y > 0.98 && p.loadN > 100;
const wall = (p: Patch) => p.normal.y < 0.92 && p.loadN > 100;

function drive(field: MudField) {
  const car = createMudCar(NIVA, field);
  let pathM = 0, airSteps = 0, gapSteps = 0, peakGapM = 0, dualSteps = 0, peakWallZN = 0;
  let joint: { tick: number; t: number; floor: Patch; wall: Patch } | undefined;
  let ticks = 0;
  while (ticks * dt < MUD_DEMO_SECONDS && car.x < MUD_EXIT_X) {
    const x = car.x, z = car.z;
    stepMud(car, NIVA, field, crossRutInput(ticks * dt), dt);
    pathM += Math.hypot(car.x - x, car.z - z);
    const wheel = car.wheels[1], patches = terrainContacts(field, wheel);
    const low = patches.find(floor), bank = patches.find(wall);
    const t = (ticks + 1) * dt;
    if (low && bank) {
      dualSteps++;
      joint ??= { tick: ticks, t, floor: low, wall: bank };
    }
    for (const p of patches) if (wall(p)) peakWallZN = Math.max(peakWallZN, Math.abs(p.wallZN));
    assert.ok(Math.abs(wheel.load - patches.reduce((sum, p) => sum + p.loadN, 0)) < 1e-8);
    if (!wheel.down) {
      airSteps++;
      assert.equal(patches.length, 0);
      const gap = clearance(car, field);
      peakGapM = Math.max(peakGapM, gap);
      if (gap > 0.008) gapSteps++;
    }
    if (process.argv.includes('--trace')) console.log(JSON.stringify({ preset: field.preset, t, x: car.x,
      z: car.z, loadN: wheel.load, contacts: patches }));
    ticks++;
  }
  return { joint, pathM, x: car.x, z: car.z, seconds: ticks * dt, speedKmh: 3.6 * Math.hypot(car.vx, car.vz),
    exit: car.x >= MUD_EXIT_X, dualSteps, peakWallZN, airMs: 1000 * airSteps * dt,
    clearanceAbove8mmMs: 1000 * gapSteps * dt, peakGapM };
}

const ruts = drive(createMudField('clay-ruts')), fresh = drive(createMudField());
assert.ok(fresh.exit && !fresh.airMs && !fresh.dualSteps);
assert.ok(ruts.joint && ruts.dualSteps > 1 && ruts.clearanceAbove8mmMs > 20);
assert.ok(ruts.peakWallZN > 1000 && ruts.pathM < fresh.pathM);
const joint = ruts.joint;

// Replay the same history through the force solve at the first simultaneous
// floor/wall event. Remove one contribution ONLY while updating the soil.
function replay(omit?: 'floor' | 'wall') {
  const field = createMudField('clay-ruts'), car = createMudCar(NIVA, field);
  for (let i = 0; i < joint!.tick; i++) stepMud(car, NIVA, field, crossRutInput(i * dt), dt);
  step(car, NIVA, NIVA.шина, field.sample, crossRutInput(joint!.tick * dt), dt);
  const signals = readVehicleSignals(car, NIVA);
  for (const [i, wheel] of car.wheels.entries()) {
    const exported = terrainContacts(field, wheel), solver = signals.wheels[i].contacts;
    assert.equal(exported.length, solver.length);
    exported.forEach((face, k) => {
      const expected = solver[k];
      assert.deepEqual({ x: face.x, y: face.y, z: face.z }, expected.positionM);
      for (const key of ['normal', 'forward', 'right', 'loadN', 'longitudinalForceN', 'lateralForceN',
        'alongMps', 'hubSpeedMps', 'treadRelativeMps', 'lateralMps'] as const) assert.deepEqual(face[key], expected[key]);
      assert.equal(face.wallZN, expected.normal.z * expected.loadN);
    });
  }
  const wheel = car.wheels[1];
  if (omit) {
    const faces = terrainContacts(field, wheel);
    const index = faces.findIndex(omit === 'floor' ? floor : wall);
    assert.ok(index >= 0);
    wheel.patches = wheel.patches!.filter((_, i) => i !== index);
  }
  field.advance(car, NIVA, dt);
  return { floorY: field.sample(joint!.floor.x, joint!.floor.z).height,
    wallY: field.sample(joint!.wall.x, joint!.wall.z).height };
}
const both = replay(), noFloor = replay('floor'), noWall = replay('wall');
assert.equal(both.floorY, joint.floor.surfaceY);
assert.equal(both.wallY, joint.wall.surfaceY);
const floorChangeM = noFloor.floorY - both.floorY, wallChangeM = noWall.wallY - both.wallY;
assert.ok(floorChangeM > 1e-9 && wallChangeM > 1e-9, JSON.stringify({ floorChangeM, wallChangeM }));
const { joint: event, ...rutSummary } = ruts;
const { joint: _single, ...freshSummary } = fresh;
console.table({ ruts: rutSummary, fresh: freshSummary });
console.log('First simultaneous floor/wall contacts at', event!.t, 's');
console.table([event!.floor, event!.wall].map(p => ({ x: p.x, y: p.y, z: p.z, ny: p.normal.y,
  loadN: p.loadN, longitudinalN: p.longitudinalForceN, lateralN: p.lateralForceN, normalZN: p.wallZN })));
console.log({ floorChangeM, wallChangeM });
