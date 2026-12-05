import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, inside, project } from '../src/city/moscow/geometry.ts';
import { fringeFaces } from '../src/city/moscow/fringe.ts';

for (const seed of [3222181716, 616422570, 2354163086]) {
  const city = generateDistrict('city', seed);
  const fringe = city.fringe;
  assert.ok(fringe);
  for (const patch of fringe.surfaces) for (const [a, b, c, d] of fringeFaces(patch)) {
    assert.ok([a, b, c, d].every(p => Number.isFinite(p.y)));
    assert.ok(b.x > a.x && Math.abs(c.z - b.z) > 0);
  }
  assert.ok(fringe.trees.length > 0);
  for (const tree of fringe.trees) {
    assert.ok(inside(tree.at, fringe.boundary));
    if (city.shore) assert.ok(!inside(tree.at, city.shore.water.points));
    assert.ok(fringe.trail.every((p,i) => !i ||
      dist(tree.at, project(tree.at, fringe.trail[i-1], p)) >= tree.radius + 2.4));
  }
  if (city.shore && fringe.trail.length) {
    const loop = city.shore.paths.find(p => p.id === 'woodland-loop');
    assert.ok(loop && loop.points.length > 2);
    assert.ok(city.links.some(l => 'shorePathId' in l && l.shorePathId === loop.id));
    for (const end of [loop.points[0], loop.points.at(-1)!]) {
      assert.ok(city.shore.paths.some(p => p !== loop && p.points.some(q => dist(q,end) < 0.001 && Math.abs(q.y-end.y) < 0.001)));
    }
  }
  for (const item of city.equipment) assert.ok(inside(item.at, city.yards[item.yardIndex].poly));
  const courtId = seed === 3222181716 ? 101 : seed === 616422570 ? 228 : undefined;
  if (courtId !== undefined) {
    const kits = city.equipment.filter(item => item.yardIndex === courtId);
    assert.ok(kits.some(item => item.kind === (seed === 3222181716 ? 'bridge-tower' : 'toddler-house')));
    assert.ok(kits.filter(item => item.kind.includes('sandbox')).length <= 1);
    assert.ok(new Set(kits.map(item=>item.kind)).size >= 3);
    for (const [i, a] of kits.entries()) for (const b of kits.slice(i+1))
      assert.ok(dist(a.at, b.at) >= a.clearRadiusM + b.clearRadiusM);
  }
  console.log(seed, fringe.trees.length, 'fringe trees,', fringe.trail.length, 'trail points,', city.equipment.length, 'yard fixtures');
}
