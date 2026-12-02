import assert from 'node:assert/strict';
import { PHYSICS_STEP, step, type Controls } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudCar, createMudField, MUD_START, MUD_FRESH_Z, terrainContact, type TerrainPreset } from '../src/trial/mud.ts';
import { mudFaces } from '../src/trial/view-ground.ts';

const controls: Controls = { throttle: 0.28, steer: 0, brake: 0, handbrake: false,
  assist: false, lowRange: true, diffLock: true, direction: 'forward' };
function pass(field: ReturnType<typeof createMudField>, z = MUD_START.z, throttle = controls.throttle) {
  const car = createMudCar(NIVA, field, z);
  let path = 0, load = 0, slip = 0, contacts = 0, ticks = 0, ms = 0, sampleMs = 0;
  let peak = 0, rut = 0, water = 0, crossingSec: number | undefined;
  const gears = new Set<number>();
  const input = { ...controls, throttle };
  while (ticks * PHYSICS_STEP < 8) {
    const { x, z } = car, now = performance.now();
    step(car, NIVA, NIVA.шина, field.sample, input, PHYSICS_STEP);
    const beginAdvance = performance.now();
    field.advance(car, NIVA, PHYSICS_STEP);
    sampleMs += performance.now() - beginAdvance;
    ms += performance.now() - now;
    path += Math.hypot(car.x - x, car.z - z);
    peak = Math.max(peak, Math.hypot(car.vx, car.vz));
    gears.add(car.gear + 1);
    for (const w of car.wheels) if (w.down && w.soil) {
      load += w.load;
      slip += Math.abs(w.slip);
      rut = Math.max(rut, field.depthAt(w.soil.x, w.soil.z));
      water = Math.max(water, field.waterAt(w.soil.x, w.soil.z));
      contacts++;
    }
    ticks++;
    if (car.x >= 56 && crossingSec === undefined) crossingSec = ticks * PHYSICS_STEP;
  }
  if (throttle === controls.throttle && field.preset === 'clay') assert.deepEqual([...gears], [1]);
  assert.ok(contacts > 0);
  return { crossingSec, waterCm: water * 100, gears: [...gears].join('/'), seconds: ticks * PHYSICS_STEP, pathM: path, advanceM: car.x - MUD_START.x,
    finalKmh: 3.6 * Math.hypot(car.vx, car.vz), peakKmh: 3.6 * peak,
    avgLoadN: load / contacts, avgAbsModelSlip: slip / contacts, rutCm: rut * 100,
    stepUs: ms * 1000 / ticks, deformUs: sampleMs * 1000 / ticks };
}
// Прогрев тех же путей кода до измерений.
pass(createMudField());
const field = createMudField();
const first = pass(field);
const second = pass(field);
const fresh = pass(field, MUD_FRESH_Z);
for (const key of ['pathM', 'advanceM', 'rutCm'] as const) assert.ok(Math.abs(first[key] - fresh[key]) < 0.002, key);
const full = pass(createMudField(), MUD_START.z, 1);
console.table({ first, second, fresh, full });

// Независимо меняем только нагрузку и скорость протектора одного колеса.
function footprint(load: number, treadMps: number) {
  const bed = createMudField(), car = createMudCar(NIVA, bed);
  const x = 43, z = MUD_START.z, w = car.wheels[0];
  car.вращение.x = car.вращение.y = car.вращение.z = 0;
  car.vx = car.vy = car.vz = 0;
  for (const other of car.wheels) other.down = false;
  w.down = true; w.load = load; w.spin = treadMps / w.radius;
  w.soil = bed.sample(x, z).soil;
  // Prescribe the observed contact on this material-only rig. No dynamics step follows.
  w.patches = [{ ...w.patches![0], point: { x, y: bed.sample(x,z).height, z }, soil: w.soil,
    loadN: load, alongMps: 0, lateralMps: 0, treadRelativeMps: treadMps }];
  for (let i = 0; i < 300; i++) bed.advance(car, NIVA, PHYSICS_STEP);
  return { load, treadMps, rutCm: bed.depthAt(x, z) * 100, grip: bed.sample(x, z).soil!.grip };
}
const light = footprint(2500, 0), heavy = footprint(4000, 0), spinning = footprint(2500, 2);
assert.ok(light.rutCm < heavy.rutCm);
assert.ok(light.rutCm < spinning.rutCm && spinning.grip < light.grip);
console.table({ light, heavy, spinning });

const conditions = [
  ['dirt', 0.18], ['snow-loose', 0.18], ['snow-packed', 0.18],
  ['water-rock', 0.10], ['water-rock', 0.18], ['water-clay', 0.18],
] as const satisfies readonly (readonly [TerrainPreset, number])[];
const results = conditions.map(([preset, depth]) => {
  const bed = createMudField(preset, depth);
  const x = 48, z = MUD_START.z;
  if (preset.startsWith('water-')) {
    assert.ok(Math.abs(bed.waterAt(x, z) - depth) < 1e-10);
    assert.ok(Math.abs(bed.sample(x, z).height + depth) < 1e-10);
    assert.equal(bed.waterAt(44, z), 0);
    assert.equal(bed.waterAt(41, z), 0);
    assert.equal(bed.sample(x, z).soil!.depth, 0);
    assert.equal(bed.sample(x, z).material, preset === 'water-rock' ? 'rock' : 'mud');
  }
  const car = createMudCar(NIVA, bed);
  assert.equal(terrainContact(bed, car, { ...car.wheels[0], down: false }), null);
  const run = pass(bed);
  verifyMesh(bed);
  return { preset, depth: preset.startsWith('water-') ? depth : undefined, ...run };
});

function verifyMesh(bed: ReturnType<typeof createMudField>) {
  const faces = mudFaces(bed, { x: 34, y: 1, z: -6 }, 1, 0, 3).flat();
  assert.ok(faces.length > 200);
  for (const face of faces) {
    if (face.detail) continue;
    const point = [0.2, 0.3, 0.5].reduce((sum, weight, i) => ({
      x: sum.x + weight * face.points[i].x,
      y: sum.y + weight * face.points[i].y,
      z: sum.z + weight * face.points[i].z,
    }), { x: 0, y: 0, z: 0 });
    const spot = bed.sample(point.x, point.z);
    assert.ok(Math.abs(spot.height - point.y) < 1e-8, JSON.stringify(point));
    const a = face.points[0];
    const perpendicular = (b: typeof a) => spot.nx * (b.x - a.x) + spot.ny * (b.y - a.y) + spot.nz * (b.z - a.z);
    assert.ok(Math.abs(perpendicular(face.points[1])) < 1e-8);
    assert.ok(Math.abs(perpendicular(face.points[2])) < 1e-8, JSON.stringify({ point, spot, face }));
  }
}
verifyMesh(field);
const [, loose, packed, rock10, rock18, soft18] = results;
assert.ok(loose.rutCm > 1 && packed.rutCm === 0);
assert.ok(rock10.pathM > rock18.pathM && rock18.pathM > soft18.pathM);
console.table(results);
