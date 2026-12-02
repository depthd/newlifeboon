import assert from 'node:assert/strict';
import { createCar, step, wheelFrame } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';

const input = { throttle: 0, steer: 0, brake: 0, assist: false, handbrake: false, neutral: true };
const flat = () => ({ height: 0, nx: 0, ny: 1, nz: 0, material: 'rock',
  soil: { x: 0, z: 0, grip: 0, resistance: 0, depth: 0 } });

function test(side, shoulderDistance, hz) {
  const car = createCar(NIVA, 0, 0, 0);
  for (let i = 0; i < 2 * hz; i++) step(car, NIVA, NIVA.шина, flat, input, 1 / hz);
  const rear = car.wheels[side === 1 ? 3 : 2];
  const hub = wheelFrame(car, rear).hub;
  const edge = side * hub.z + shoulderDistance;
  const slope = Math.sqrt(3);
  const surface = (x, z) => {
    const d = side * z - edge, spot = flat();
    if (x >= 0 || d <= 0) return spot;
    return { ...spot, height: d * slope, ny: 0.5, nz: -side * slope / 2 };
  };
  const oldVz = car.vz;
  step(car, NIVA, NIVA.шина, surface, input, 1 / hz);
  return { side, shoulderDistance, hz, lateralAccel: (car.vz - oldVz) * hz };
}
const results = [];
for (const hz of [300,600,1200]) {
  const right = test(1, .04, hz), left = test(-1, .04, hz), clear = test(1, .14, hz);
  results.push(right,left,clear);
}
console.table(results);
for (let i=0;i<results.length;i+=3) {
  const [right,left,clear] = results.slice(i,i+3);
  assert.ok(right.lateralAccel < -0.05 && left.lateralAccel > 0.05, 'both shoulders react toward the rut centre');
  assert.ok(Math.abs(right.lateralAccel + left.lateralAccel) < .02, 'mirrored wall reaction');
  assert.ok(Math.abs(clear.lateralAccel) < .005, 'clearance gives no wall force');
}
