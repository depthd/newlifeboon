// Verify that audio observes the loaded contact used by the current physics step.
import assert from 'node:assert/strict';
import { createCar, step } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudField, terrainContact } from '../src/trial/mud.ts';
import { vehicleSoundFrame } from '../src/audio/tyres/frame.ts';

const p = NIVA,
  field = createMudField('water-rock', 0.18),
  car = createCar(p, 47, -5.5, 0);
const input = {
  throttle: 0,
  brake: 0,
  steer: 0,
  neutral: true,
  handbrake: false,
  assist: false,
  autoReverse: false,
};
for (let i = 0; i < 600; i++) step(car, p, p.шина, field.sample, input, 1 / 600);
car.vx = 2.2;
car.vz = 0.3;
for (const w of car.wheels) w.spin = 11;
step(car, p, p.шина, field.sample, input, 1 / 600);
const terrain = car.wheels.map((w) => terrainContact(field, car, w));
for (const sampled of [undefined, terrain]) {
  const frame = vehicleSoundFrame(car, p, true, true, sampled);
  for (const [i, s] of frame.wheels.entries()) {
    const observed = car.wheels[i].patches[0];
    assert.ok(Math.abs(s.spin * s.radius - s.along - observed.treadRelativeMps) < 1e-8);
    assert.equal(s.across, observed.lateralMps);
    assert.equal(s.load, observed.loadN);
    assert.equal(s.waterDepth, sampled?.[i].waterM);
  }
}
const air = (x, z) => ({ ...field.sample(x, z), present: false });
step(car, p, p.шина, air, input, 1 / 600);
assert.ok(vehicleSoundFrame(car, p, true, true).wheels.every((w) => !w.down && w.load === 0));
console.log('Audio matched physics with and without water data, and after lift-off.');
