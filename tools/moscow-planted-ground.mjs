import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { inside } from '../src/city/moscow/geometry.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';

for (const seed of [44, 70, 152]) {
  const plan = generateDistrict('micro', seed, 'inland-upland', true, true);
  const base = terrainSampler(plan.site);
  const surfaces = new Surfaces(base, () => {});
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler(),
    blocked = obstacles(plan);
  const origin = plan.blocks[4].poly[0];
  const spot = (u, v) => {
    const x = origin.x + u,
      z = origin.z + v,
      y = base(x, z),
      hit = sample(x, z, y);
    return { type: hit.material, rise: hit.height - y };
  };
  // Cross from the through walk, over its stone edge, onto the tree shoulder.
  const path = spot(60, 77),
    curb = spot(58.89, 77),
    bank = spot(55.8, 76.45);
  assert.equal(path.type, 'asphalt');
  assert.equal(curb.type, 'curb');
  assert.equal(bank.type, 'grass');
  assert.ok(curb.rise > path.rise + 0.065 && bank.rise > curb.rise + 0.1);
  const west = plan.yards.filter((y) => y.blockId === 4)[1];
  if (west.kind === 'garden') {
    for (const seat of plan.frontages[4].seats.filter(s => inside(s.at,west.poly))) {
      for (const point of [seat.at, seat.bin]) assert.equal(sample(point.x,point.z,base(point.x,point.z)).material,'asphalt');
    }
  }
  const gate = (Math.min(...west.poly.map((p) => p.x)) + Math.max(...west.poly.map((p) => p.x))) / 2 - origin.x;
  for (let z = 74; z <= 78.5; z += 0.25) {
    const q = { x: origin.x + gate, z: origin.z + z };
    assert.ok(!blocked(q, 0.33, base(q.x, q.z)), 'gate blocked ' + seed);
    assert.ok(spot(gate, z).rise < 0.15, 'bank crossed gate');
  }
  for (const z of [77, 82.65, 91, 97]) {
    const q = { x: origin.x + 60, z: origin.z + z };
    assert.ok(!blocked(q, 0.35, base(q.x, q.z)));
    assert.ok(!plan.pavedPlots[4].some((p) => inside(q, p.outline) && !p.holes.some((h) => inside(q, h))));
  }
  console.log(seed, 'walk / curb / planted bank (m)', [path, curb, bank].map((s) => s.rise.toFixed(3)).join(' / '));
}
