// The surveyed lane meets the two street frontages at an acute angle.
// Check the full approach, including the yard end between the usual edge probes.
import assert from 'node:assert/strict';
import { createCar, PHYSICS_STEP, settleOnGround, step } from '../src/car/car.ts';
import { LOGAN } from '../src/car/passport.ts';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, mix } from '../src/city/moscow/geometry.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';

const seed = 81, block = 39, plan = generateDistrict('city', seed);
const terminal = { x: 413.6417924, z: 1258.4716344 };
const links = plan.links.filter(l => l.blockId === block && l.kind === 'drive' && l.surveyRole === 'street-join');
const path = [terminal];
for (let link; (link = links.find(l => dist(l.b, path[0]) < 0.001));) {
  assert.ok(path.every(p => dist(p, link.a) > 0.001), 'Cycle in the survey entrance');
  path.unshift(link.a);
}
assert.ok(path.length >= 3, 'Missing street or sidewalk leg');
assert.ok(plan.links.some(l => l.blockId === block && l.kind === 'drive' && l.surveyRole === 'mapped'
  && Math.min(dist(terminal, l.a), dist(terminal, l.b)) < 0.001), 'Missing mapped lane at the yard end');

const ground = terrainSampler(plan.site), surfaces = new Surfaces(ground, () => {}, () => {});
surfaces.paint.tri = surfaces.soil.tri = () => {};
urbanGround(plan, surfaces);
const sample = surfaces.compileSampler();
let checks = 0, maxStepM = 0;
for (let i = 1; i < path.length; i++) {
  const a = path[i - 1], b = path[i], length = dist(a, b), n = Math.ceil(length / 0.04);
  for (const wheel of [-0.78, 0, 0.78]) {
    let previous;
    for (let j = 0; j <= n; j++) {
      const p = mix(a, b, j / n);
      const x = p.x - wheel * (b.z - a.z) / length, z = p.z + wheel * (b.x - a.x) / length;
      const ref = ground(x, z), hit = sample(x, z, ref), level = hit.height - ref;
      assert.ok(hit.material === 'asphalt' || hit.material === 'sidewalk', `Unpaved drive at (${x}, ${z})`);
      if (previous !== undefined) {
        const change = Math.abs(level - previous);
        assert.ok(change < 0.011, `Step at (${x}, ${z}) on the survey approach: ${change} m`);
        maxStepM = Math.max(maxStepM, change);
        checks++;
      }
      previous = level;
    }
  }
}

const start = path[0], dx = terminal.x - start.x, dz = terminal.z - start.z, length = dist(start, terminal);
const car = createCar(LOGAN, start.x, start.z, Math.atan2(dz, dx));
car.y = sample(start.x, start.z, ground(start.x, start.z)).height + LOGAN.cgHeight;
const road = (x, z) => sample(x, z, car.y);
settleOnGround(car, LOGAN, road);
let travelM = 0, ticks = 0, minLoaded = 4;
while (travelM < length && ticks < 6000) {
  step(car, LOGAN, LOGAN.шина, road, { steer: 0, throttle: 0.25, brake: 0, handbrake: false, assist: false }, PHYSICS_STEP);
  travelM = ((car.x - start.x) * dx + (car.z - start.z) * dz) / length;
  minLoaded = Math.min(minLoaded, car.wheels.filter(w => w.down && w.load > 0).length);
  ticks++;
}
assert.ok(travelM >= length && minLoaded === 4, 'Logan must reach the mapped lane on all four wheels');
console.log(JSON.stringify({ seed, block, checks, maxStepM, travelM, minLoaded, ticks }));
