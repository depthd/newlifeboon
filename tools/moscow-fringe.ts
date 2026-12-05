import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { cityFringe, fringeScene } from '../src/city/moscow/fringe.ts';
import { dist, inside, mix, project } from '../src/city/moscow/geometry.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { waterfrontScene } from '../src/city/moscow/waterfront-scene.ts';
import { elevation } from '../src/city/moscow/terrain.ts';
import { зерно } from '../src/city/plan.ts';

const controls = [
  { seed: 3222181716, id: 'shore/far-walk-link', at: { x: 775.2649678574875, z: -457.7104170557293 } },
  { seed: 2354163086, id: 'street/35', at: { x: 688.1895146484851, z: 1595.22 } },
  { seed: 2354163086, id: 'shore/walk-to-water', at: { x: 845.5694398134947, z: -243.28222771049246 } },
];
for (const seed of [3222181716, 2354163086, 616422570, 6, 42, 44]) {
  const plan = generateDistrict('city', seed);
  const fringe = plan.fringe!;
  assert.ok(fringe.trees.length > 230 && fringe.trees.length < 720, 'Плотность лесопарка');
  assert.ok(fringe.surfaces.reduce((n, rows) => n + (rows.length - 1) * (rows[0].length - 1), 0) < 2800);
  for (const c of controls.filter(c => c.seed === seed))
    assert.deepEqual(plan.places.find(p => p.id === c.id)?.at, c.at, c.id);
  if (seed === 3222181716) assert.deepEqual(fringe, cityFringe(plan.site, plan.streets, plan.shore, зерно(seed ^ 0x7d89)));

  const layers = new Surfaces(() => -99);
  const rails = plan.shore ? waterfrontScene(plan.shore, layers, new Instances(), plan.shoreFurniture) : [];
  fringeScene(fringe, layers);
  const support = layers.compileSampler();
  for (const t of fringe.trees) {
    assert.ok(inside(t.at, fringe.boundary));
    assert.ok(!plan.shore || !inside(t.at, plan.shore.water.points), 'Дерево в реке');
    const spot = support(t.at.x, t.at.z, t.at.y);
    assert.equal(spot.material, 'grass');
    assert.ok(Math.abs(spot.height - t.at.y) < 1e-6, 'Ствол не закреплён в грунте');
  }
  // The hillside's first row meets the original terrain without a step.
  for (const x of [15.3, plan.width / 2, plan.width - 1.5]) {
    const z = plan.height, before = elevation(plan.site, x, z) - 0.05;
    assert.ok(Math.abs(support(x, z, before).height - before) < 1e-6);
  }
  for (let z = 2.5; z < plan.height; z += 7) {
    const x = plan.width, before = elevation(plan.site, x, z) - 0.05;
    assert.ok(Math.abs(support(x, z, before).height - before) < 1e-6, 'Ступень на восточной границе');
  }
  const trail = fringe.trail;
  const shore = plan.shore;
  if (shore?.variant === 'crossing' || shore?.variant === 'interchange') {
    assert.ok(trail.length > 25);
    const walk = shore.paths.filter(p => p.id.startsWith('far-walk-'));
    for (const end of [trail[0], trail.at(-1)!]) {
      assert.ok(walk.some(p => p.points.some(t => dist(t, end) === 0 && t.y === end.y)));
    }
    // Both tie-ins are already on the landward side of the road and track.
    const traffic = [...shore.roads, ...shore.paths.filter(p => p.kind === 'bike' || p.deckDepthM)];
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1], b = trail[i], p = mix(a, b, 0.5), y = (a.y + b.y) / 2;
      assert.ok(Math.abs(a.y - b.y) < 0.175 * dist(a, b));
      assert.ok(!inside(p, shore.water.points));
      assert.ok(traffic.every(s => s.points.slice(1).every((b, i) =>
        dist(p, project(p, s.points[i], b)) > s.widthM / 2 + 1.4)),
      'Лесная тропа пересекла транспортную трассу');
      assert.ok(rails.every(({ a, b }) => dist(p, project(p, a, b)) > 0.4));
      const spot = support(p.x, p.z, y);
      assert.equal(spot.material, 'sidewalk', 'Потеряна опора на прогулочной петле');
      assert.ok(Math.abs(spot.height - y) < 0.12);
    }
  } else assert.equal(trail.length, 0, 'У тропы без переправы нет привязки');
  console.log(seed, plan.site.kind, plan.shore?.variant, fringe.trees.length, trail.length);
}
