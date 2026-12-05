import { resolvePlace } from '../src/city/moscow/yard-links.ts';
import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, inside, project } from '../src/city/moscow/geometry.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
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
  const blocked = obstacles(city);
  for (const tree of fringe.trees) {
    assert.ok(blocked(tree.at, 0.28, tree.at.y));
    assert.ok(inside(tree.at, fringe.boundary));
    if (city.shore) assert.ok(!inside(tree.at, city.shore.water.points));
    assert.ok(fringe.trail.every((p,i) => !i ||
      dist(tree.at, project(tree.at, fringe.trail[i-1], p)) >= tree.radius + 2.4));
  }
  if (city.shore && fringe.trail.length) {
    const routed = city.links.filter(l => 'shorePathId' in l && l.shorePathId === 'woodland-loop');
    assert.equal(routed.length, fringe.trail.length - 1);
    for (const end of [fringe.trail[0], fringe.trail.at(-1)!]) {
      assert.ok(city.shore.paths.some(p => p.points.some(q => dist(q,end) < 0.001 && Math.abs(q.y-end.y) < 0.001)));
    }
  }
  for (const item of city.equipment) assert.ok(inside(item.at, city.yards[item.yardIndex].poly));
  const address = seed === 3222181716 ? 'yard/27/101' : seed === 616422570 ? 'yard/37/235' : undefined;
  if (address) {
    const court = resolvePlace(city, address);
    assert.ok(court?.yardIndex !== undefined);
    const kits = city.equipment.filter(item => item.yardIndex === court.yardIndex);
    assert.ok(kits.some(item => item.kind === (seed === 3222181716 ? 'bridge-tower' : 'toddler-house')));
    assert.ok(kits.filter(item => item.kind.includes('sandbox')).length <= 1);
    assert.ok(new Set(kits.map(item=>item.kind)).size >= 3);
    for (const [i, a] of kits.entries()) for (const b of kits.slice(i+1))
      assert.ok(dist(a.at, b.at) >= a.clearRadiusM + b.clearRadiusM);
  }
  console.log(seed, fringe.trees.length, 'fringe trees,', fringe.trail.length, 'trail points,', city.equipment.length, 'yard fixtures');
}
