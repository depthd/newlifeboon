import assert from 'node:assert/strict';
import { PHYSICS_STEP, type Controls } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { tyreForce } from '../src/car/tyre.ts';
import { createMudField, MUD_START, stepMud, terrainContact } from '../src/trial/mud.ts';
import { createOffroadCar } from '../src/trial/offroad.ts';

const field = createMudField();
const seed = createOffroadCar(NIVA, { ...MUD_START, x: 46 }, field.sample);
// Готовим один и тот же профиль штатным обновлением грунта. Следы
// отпечатывает стендовый контакт с постоянной нагрузкой и движением протектора.
for (const wheel of seed.wheels) wheel.down = false;
const stamp = seed.wheels[0];
stamp.down = true;
stamp.load = 3300;
stamp.spin = 2 / stamp.radius;
for (let column = 0; column < 50; column++) {
  for (const z of [-6.22, -4.78]) {
    stamp.soil = field.sample(43 + column * 0.2, z).soil;
    for (let tick = 0; tick < 90; tick++) field.advance(seed, NIVA, PHYSICS_STEP);
  }
}
const initialRutCm = field.maxDepth * 100;
const car = createOffroadCar(NIVA, { x: 45, z: -5.42, yaw: 0 }, field.sample);
// Фиксируем начальную фазу сноса, чтобы повтор не зависел от реакции водителя.
car.vx = 2.5;
car.vz = 1.8;
for (const wheel of car.wheels) wheel.spin = (car.vx + 0.35) / wheel.radius;
const input: Controls = { steer: 0, throttle: 0.42, brake: 0, handbrake: false,
  assist: false, lowRange: true, diffLock: true, direction: 'forward' };
const wheel = car.wheels[1]; // Переднее правое.
const trace = Array.from({ length: 360 }, (_, index) => {
  const tick = index + 1;
  stepMud(car, NIVA, field, input, PHYSICS_STEP);
  const contact = terrainContact(field, car, wheel);
  const spot = contact && field.sample(contact.x, contact.z);
  const tyre = tyreForce(NIVA.шина, { load: wheel.down ? wheel.load : 0, angle: wheel.angle,
    slip: wheel.slip, grip: wheel.soil?.grip ?? 1 }, 0);
  return { tick, s: tick * PHYSICS_STEP, loadN: wheel.down ? wheel.load : 0,
    x: car.x, z: car.z, rollDeg: car.roll * 180 / Math.PI, lateralMps: contact?.lateralMps, treadMps: contact?.treadRelativeMps,
    wallNormalZ: spot?.nz, atZ: contact?.z, tyreFxN: tyre.x, gear: car.gear + 1 };
});
const hit = trace.findIndex(row => row.loadN > 2500 && (row.lateralMps ?? 0) > 1 &&
  (row.wallNormalZ ?? 0) < -0.5 && row.tyreFxN > 100);
assert.ok(hit >= 0, 'колесо должно войти под тягой в стенку против бокового сноса');
const unload = trace.findIndex((row, i) => i > hit && row.loadN === 0);
assert.ok(unload > hit, 'после удара колесо разгружается');
const regain = trace.findIndex((row, i) => i > unload && trace.slice(i, i + 12).length === 12 &&
  trace.slice(i, i + 12).every(p => p.loadN > 1500 && p.tyreFxN > 100 && Math.abs(p.lateralMps ?? Infinity) < 0.95));
assert.ok(regain > unload, 'нагрузка и продольная тяга восстанавливаются не менее чем на 20 мс');
assert.ok(trace[regain].x > trace[hit].x);
assert.ok(trace.slice(0, regain + 12).every(row => row.gear === 1));
const unloadedTicks = trace.slice(hit, regain).filter(row => row.loadN === 0).length;
console.log({ initialRutCm, gas: input.throttle, wheel: 'front right', unloadedTicks });
console.table({ wall: trace[hit], unloaded: trace[unload], regained: trace[regain], end: trace.at(-1) });
if (process.argv.includes('--trace')) {
  for (const row of trace) console.log(JSON.stringify(row));
}
