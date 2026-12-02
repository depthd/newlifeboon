import assert from 'node:assert/strict';
import { PHYSICS_STEP as dt, wheelFrame, type Car } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudField, createMudCar, CROSS_RUT_SPEED, crossRutInput, stepMud, terrainContact, type MudField } from '../src/trial/mud.ts';

// Independent geometric witness on the lower half of the same rounded tread
// used by treadOffset. This measures clearance only, never applies forces.
function clearance(car: Car, field: MudField) {
  const w = car.wheels[1], { hub, forward, up, axle } = wheelFrame(car, w);
  const crown = NIVA.wheelFront.width / 2;
  let gap = Infinity;
  for (let i = -24; i <= 24; i++) {
    const angle = i * Math.PI / 48, sin = Math.sin(angle), cos = Math.cos(angle);
    for (let j = -8; j <= 8; j++) {
      const arc = j * Math.PI / 16, side = crown * Math.sin(arc), radius = w.radius - crown + crown * Math.cos(arc);
      const x = hub.x + (forward.x * sin - up.x * cos) * radius + axle.x * side;
      const y = hub.y + (forward.y * sin - up.y * cos) * radius + axle.y * side;
      const z = hub.z + (forward.z * sin - up.z * cos) * radius + axle.z * side;
      gap = Math.min(gap, y - field.sample(x, z).height);
    }
  }
  return gap;
}

function drive(field: MudField) {
  const car = createMudCar(NIVA, field);
  car.vx = CROSS_RUT_SPEED;
  for (const w of car.wheels) w.spin = car.vx / w.radius;
  const wheel = car.wheels[1];
  return Array.from({ length: 10 / dt }, (_, i) => {
    stepMud(car, NIVA, field, crossRutInput(i * dt), dt);
    const contact = terrainContact(field, car, wheel);
    return { t: (i + 1) * dt, x: car.x, z: car.z, speed: Math.hypot(car.vx, car.vz),
      down: wheel.down, travel: wheel.travel, loadN: wheel.load,
      gap: wheel.down ? 0 : clearance(car, field),
      slipSide: contact?.lateralMps ?? 0, wallZN: contact?.wallZN ?? 0, wallXN: contact?.wallXN ?? 0,
      tyreFxN: contact?.tyreFxN ?? 0, rollDeg: car.roll * 180 / Math.PI };
  });
}
const ruts = drive(createMudField('clay-ruts')), flat = drive(createMudField());
assert.ok(flat.filter(p => p.x <= 58.5).every(p => p.down), 'контрольная свежая полоса');
const off = ruts.findIndex(p => !p.down);
assert.ok(off > 0);
const duration = ruts.slice(off).findIndex(p => p.down);
assert.ok(duration * dt > 0.030);
const airborne = ruts.slice(off, off + duration);
const clearSteps = airborne.filter(p => p.gap > 0.008);
assert.ok(clearSteps.length * dt >= 0.020, 'зазор по нижней поверхности протектора');
assert.ok(airborne.every(p => p.travel === 0 && p.tyreFxN === 0 && p.loadN === 0));
const wall = ruts.findIndex((p, i) => i >= off + duration && p.wallXN < -500 && Math.abs(p.slipSide) > 0.2 &&
  p.wallZN * p.slipSide < -150 && p.tyreFxN > 100);
assert.ok(wall >= 0, 'нагруженное колесо скользит в стенку под тягой');
const recovery = ruts.findIndex((_, i) => i > wall && i + 30 <= ruts.length &&
  ruts.slice(i, i + 30).every(p => p.down && p.loadN > 1200 && p.tyreFxN > 100));
assert.ok(recovery > wall, 'зацеп держится ≥50 мс');
const exit = ruts.find(p => p.x >= 58.5);
assert.ok(exit, 'машина выходит за пределы глины');
console.table({ release: ruts[off], deepestGap: airborne.reduce((a,b) => a.gap > b.gap ? a : b),
  wall: ruts[wall], recovery: ruts[recovery], exit });
console.log({ airborneMs: duration * dt * 1000, clearanceAbove8mmMs: clearSteps.length * dt * 1000,
  freshAirborneMs: flat.filter(p => p.x <= 58.5 && !p.down).length * dt * 1000, flatXAtExitTime: flat[Math.round(exit.t / dt) - 1].x });
if (process.argv.includes('--trace')) for (const row of ruts) console.log(JSON.stringify(row));
