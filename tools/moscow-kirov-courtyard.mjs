import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { elevation } from '../src/city/moscow/terrain.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { зерно } from '../src/city/plan.ts';
import { ВИДЫ, вырастить } from '../src/растения/дерево.ts';

const species = { linden: 'липа', maple: 'клён', birch: 'берёза' };
const skeletons = new Map();

for (const seed of [44, 70, 152, 1, 7, 21, 2026]) {
  const plan = generateDistrict('micro', seed, 'inland-upland', true, true);
  const { views, entrances } = plan.kirov;
  const doors = plan.buildings.find(b => b.id === 'kirov-slab').entrances;
  const types = entrances['kirov-slab'].map(p => p.canopy);
  assert.equal(new Set(types).size, 3);
  assert.ok(types.every((type, i) => i === 0 || types[i - 1] !== type));
  const obstaclesAt = obstacles(plan);
  const blocked = (p,r) => obstaclesAt(p,r,elevation(plan.site,p.x,p.z));
  for (const door of doors) for (let d = 0.6; d <= 4.65; d += 0.2) {
    assert.ok(!blocked({ x: door.at.x, z: door.at.z + d }, 0.33), 'obstacle at door ' + door.doorIndex);
  }
  for (const p of plan.kirov.planters) assert.ok(blocked(p, 0.1));
  assert.deepEqual(views.walk, views.walkEntries[0]);
  const laneZ = views.drive.z;
  const canopy = [new Set(), new Set()];
  const random = зерно(seed);
  // Same near-tree templates and rotation as the native plan, including random draws for ordinary trees.
  for (const tree of plan.trees.filter(tree => !tree.streetRow)) {
    const variant = Math.floor(random() * 2);
    const heading = tree.crownHeading;
    if (heading === undefined) { random(); continue; }
    if (tree.blockId !== 4) continue; // Only the pilot trees line this particular carriageway.
    const kind = species[tree.species], key = kind + variant;
    if (!skeletons.has(key)) skeletons.set(key, вырастить(kind, variant + 3, { кПроезду: true }));
    const scale = tree.heightM / ВИДЫ[kind].высота;
    const c = Math.cos(heading), s = Math.sin(heading);
    const side = tree.at.z > laneZ ? 1 : 0;
    assert.ok(Math.abs(tree.at.z - laneZ) > 2.4);
    for (const leaf of skeletons.get(key).листья) {
      const z = tree.at.z + scale * (s * leaf.x + c * leaf.z);
      if (Math.abs(z - laneZ) > 0.5) continue;
      const x = tree.at.x + scale * (c * leaf.x - s * leaf.z);
      canopy[side].add(Math.floor(x));
      assert.ok(scale * leaf.y > 2.6, 'low crown across the driving line');
    }
  }
  assert.ok(canopy.every(side => side.size > 0));
  const overlap = [...canopy[0]].filter(x => canopy[1].has(x)).length;
  if (seed === 44) {
    assert.ok(overlap > 0);
    assert.ok(Math.abs(views.drive.x - 186.670688143) < 1e-6);
    assert.ok(Math.abs(views.walk.x - 195.14658670697827) < 1e-6);
  }
  console.log(JSON.stringify({ seed, doors: types, overlap, planters: plan.kirov.planters.length }));
}
