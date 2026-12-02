import { forestRoadPoint } from '../src/trial/forest-road.ts';
import { TRAIL_VERGE } from '../src/trial/forest-trail.ts';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PHYSICS_STEP, step, type Controls } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudCar, createMudField, MUD_START, MUD_FRESH_Z, stepMud, terrainContact, type TerrainPreset } from '../src/trial/mud.ts';
import { createOffroadCar } from '../src/trial/offroad.ts';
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
      for (const { point } of w.patches ?? []) {
        rut = Math.max(rut, field.depthAt(point.x, point.z));
        water = Math.max(water, field.waterAt(point.x, point.z));
      }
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
// Optional cross-sections use exactly the same runs and sampling coordinates as the checks.
const profileFile = process.argv.find(arg => arg.startsWith('--profiles='))?.slice('--profiles='.length);
const sections: string[] = ['pass,x_m,offset_m,displacement_cm'];
function recordSection(label: string, field: ReturnType<typeof createMudField>, station: number, center: number) {
  if (!profileFile) return;
  for (let i = -65; i <= 65; i++) {
    const offset = i / 50;
    sections.push([label, station, offset, 100 * field.offsetAt(station, center + offset)].join(','));
  }
}
// Прогрев тех же путей кода до измерений.
pass(createMudField());
const field = createMudField();
const first = pass(field);
recordSection('clay-first', field, 43, MUD_START.z);
recordSection('neighbour-before', field, 43, MUD_FRESH_Z);
const oldFloor = field.sample(43, MUD_START.z + NIVA.trackFront / 2).height;
assert.ok(oldFloor < -0.003);
const away = createOffroadCar(NIVA, { x: 70, z: -5.5, yaw: 0 }, field.sample);
for (let i = 0; i < 600; i++) field.advance(away, NIVA, PHYSICS_STEP);
assert.equal(field.sample(43, MUD_START.z + NIVA.trackFront / 2).height, oldFloor);
assert.equal(field.depthAt(43, MUD_FRESH_Z + NIVA.trackFront / 2), 0);
const second = pass(field);
recordSection('clay-second', field, 43, MUD_START.z);
assert.ok(Math.abs(second.pathM - first.pathM) > 0.1);
const fresh = pass(field, MUD_FRESH_Z);
recordSection('neighbour-after', field, 43, MUD_FRESH_Z);
for (const key of ['pathM', 'advanceM', 'rutCm'] as const) assert.ok(Math.abs(first[key] - fresh[key]) < 0.002, key);
const full = pass(createMudField(), MUD_START.z, 1);
console.table({ first, second, fresh, full });

// Один автомобиль проходит отметку обеими осями, покидает весь участок,
// тормозит и возвращается задним ходом. Между фазами ничего не пересоздаётся.
function driveBack() {
  const bed = createMudField(), car = createMudCar(NIVA, bed);
  const marker = 46;
  const input = { ...controls };
  const measure = (index: number) => {
    const wheel = car.wheels[index];
    return terrainContact(bed, car, wheel) ?? undefined;
  };
  let front: ReturnType<typeof measure>, rear: ReturnType<typeof measure>;
  let awayHeight: number | undefined;
  for (let tick = 0; tick < 40 / PHYSICS_STEP; tick++) {
    stepMud(car, NIVA, bed, input, PHYSICS_STEP);
    if (awayHeight === undefined) {
      const firstAxle = measure(0), lastAxle = measure(2);
      if (!front && firstAxle && firstAxle.x >= marker) front = firstAxle;
      if (!rear && lastAxle && lastAxle.x >= marker) rear = lastAxle;
      if (car.x < 66) continue;
      assert.ok(front && rear);
      assert.ok(Math.hypot(front.x - rear.x, front.z - rear.z) < 0.02);
      assert.ok(rear.y < front.y - 0.005);
      awayHeight = bed.sample(marker, front.z).height;
      input.brake = 1;
      input.throttle = 0;
    } else if (input.direction === 'forward') {
      assert.equal(bed.sample(marker, front!.z).height, awayHeight);
      if (Math.hypot(car.vx, car.vz) >= 0.1) continue;
      input.direction = 'reverse';
      input.throttle = controls.throttle;
      input.brake = 0;
    } else {
      const returning = measure(2);
      if (!returning || returning.x > marker) continue;
      assert.ok(front && rear && returning.y < -0.015 && Math.abs(returning.z - front.z) < 0.1);
      assert.ok(bed.offsetAt(marker, front.z + MUD_FRESH_Z - MUD_START.z) === 0);
      return { frontCm: -front.y * 100, rearCm: -rear.y * 100,
        awayCm: -awayHeight * 100, returningCm: -returning.y * 100, returnTimeS: (tick + 1) * PHYSICS_STEP };
    }
  }
  assert.fail('Машина должна вернуться к той же отметке');
}
console.log(driveBack());

// Независимо меняем только нагрузку и скорость протектора одного колеса.
function footprint(load: number, treadMps: number) {
  const bed = createMudField(), car = createMudCar(NIVA, bed);
  const x = 43, z = MUD_START.z, w = car.wheels[0];
  car.вращение.x = car.вращение.y = car.вращение.z = 0;
  car.vx = car.vy = car.vz = 0;
  for (const other of car.wheels) other.down = false;
  w.down = true; w.load = load; w.spin = treadMps / w.radius;
  w.soil = bed.sample(x, z).soil;
  w.patches = [{ ...w.patches![0], point: { x, y: bed.sample(x, z).height, z }, soil: w.soil,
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
  const originalGrass = preset === 'dirt' ? grassBlades(bed) : [];
  const run = pass(bed);
  const water = preset.startsWith('water-');
  recordSection(water ? preset + '-' + depth : preset, bed, water ? 48 : 44, MUD_START.z);
  verifyMesh(bed);
  if (preset === 'dirt') {
    const currentGrass = grassBlades(bed);
    assert.ok(originalGrass.length > 100 && currentGrass.length === originalGrass.length);
    let mostBentM = 0, controlBlades = 0;
    for (let k = 0; k < originalGrass.length; k++) {
      const old = originalGrass[k], blade = currentGrass[k];
      const root = blade.points[0], tip = blade.points[2];
      const previousHeight = old.points[2].y - old.points[0].y;
      const loss = previousHeight - (tip.y - root.y);
      if (root.z >= MUD_START.z - 1.1 && root.z <= MUD_START.z + 1.1) mostBentM = Math.max(mostBentM, loss);
      if (Math.abs(root.z - MUD_FRESH_Z) < 0.9) {
        assert.deepEqual(blade.points, old.points);
        controlBlades++;
      }
    }
    assert.ok(mostBentM > 0.02 && controlBlades > 0);
    console.log({ grassHeightLossCm: mostBentM * 100, unchangedControlBlades: controlBlades });
  }
  if (preset === 'water-clay' || preset === 'water-rock') {
    // All post-pass depth samples are taken inside the basin, excluding grass tracks at the exit.
    let maxRut = 0;
    for (let i = 0; i < 80; i++) for (let j = 0; j < 20; j++) {
      const px = 45 + i * 0.1, pz = -6.5 + j * 0.1;
      maxRut = Math.max(maxRut, bed.depthAt(px, pz));
    }
    assert.ok(preset === 'water-rock' ? maxRut === 0 : maxRut > 0.005 && maxRut <= 0.12);
    assert.ok(bed.ripples.length > 0 && bed.ripples.length <= 40);
    const before = bed.maxDepth;
    bed.advance(away, NIVA, 1.0);
    assert.ok(bed.ripples.every(r => bed.time - r.born > 0.9));
    assert.equal(bed.maxDepth, before);
  }
  return { preset, depth: preset.startsWith('water-') ? depth : undefined, ...run };
});

function grassBlades(bed: ReturnType<typeof createMudField>) {
  return mudFaces(bed, { x: 54, y: 1, z: -7.5 }, 1, 0, 3).flat()
    .filter(face => face.detail && face.points.length === 3 && face.points[0].x > 57);
}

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
assert.ok(loose.rutCm > 1 && packed.rutCm > 0 && packed.rutCm < 0.91);
assert.ok(rock10.pathM > rock18.pathM && rock18.pathM > soft18.pathM);
console.table(results);

function press(preset: TerrainPreset, x: number, z: number, seconds: number) {
  const bed = createMudField(preset), car = createOffroadCar(NIVA, { x, z, yaw: 0 }, bed.sample);
  const w = car.wheels[0];
  for (const other of car.wheels) other.down = false;
  w.soil = bed.sample(x, z).soil;
  w.patches = [{ ...w.patches![0], point: { x, y: bed.sample(x, z).height, z }, soil: w.soil,
    loadN: 3300, alongMps: 0, lateralMps: 1.5, treadRelativeMps: 2 }];
  w.load = 3300; w.down = false;
  bed.advance(car, NIVA, PHYSICS_STEP);
  assert.equal(bed.depthAt(x, z), 0);
  w.down = true;
  for (let i = 0; i < seconds / PHYSICS_STEP; i++) bed.advance(car, NIVA, PHYSICS_STEP);
  return bed;
}
const clayStamp = press('clay', 44, -5.5, 6);
assert.ok(clayStamp.depthAt(44, -5.5) <= 0.255 && clayStamp.depthAt(44, -5.5) > 0.25);
const rightBank = clayStamp.offsetAt(43.9, -5.2), leftBank = clayStamp.offsetAt(43.9, -5.8);
assert.ok(rightBank > leftBank && rightBank > 0.005 && rightBank <= 0.055);
assert.equal(clayStamp.sample(43.9, -5.2).height, rightBank);
const verge = press('clay', 60, -6.5, 1);
assert.ok(verge.compressedAt(60, -6.5) > 0.8);
assert.equal(verge.compressedAt(60, -7.5), 0);
const grassGrip = verge.sample(60, -6.5).soil!.grip;
assert.ok(grassGrip > verge.sample(60, -7.5).soil!.grip);
console.log({ raisedBankCm: rightBank * 100, oppositeBankCm: leftBank * 100, grassBent: verge.compressedAt(60, -6.5), grassGrip });
verifyMesh(clayStamp);
verifyMesh(verge);
const bog = forestRoadPoint(54, 2.8);
const trailStamp = press('forest-trail', bog.x, bog.z, 0.5);
assert.ok(trailStamp.depthAt(bog.x, bog.z) > 0.08);
verifyMesh(trailStamp);
const grassX = (TRAIL_VERGE.xMin + TRAIL_VERGE.xMax) / 2, grassZ = (TRAIL_VERGE.zMin + TRAIL_VERGE.zMax) / 2;
const trailVerge = press('forest-trail', grassX, grassZ, 1);
assert.equal(trailVerge.sample(grassX, grassZ).material, 'grass');
assert.ok(trailVerge.compressedAt(grassX, grassZ) > 0.8);
assert.equal(trailVerge.compressedAt(grassX + 1, grassZ), 0);

if (profileFile) writeFileSync(profileFile, sections.join('\n') + '\n');
