import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { зерно } from '../src/city/plan.ts';
import { ВИДЫ, вырастить } from '../src/растения/дерево.ts';
import { ВАРИАНТОВ } from '../src/растения/деревья.ts';
import { crownLevels } from '../src/растения/crown-impostor.ts';
import { cityStreets } from '../src/city/moscow/streets.ts';
import { dist, inside, mix, project } from '../src/city/moscow/geometry.ts';
import { landUse } from '../src/city/moscow/land-use.ts';
import { moscowSite } from '../src/city/moscow/terrain.ts';
import { waterfront } from '../src/city/moscow/waterfront.ts';
import { shorePlanting } from '../src/city/moscow/shore-planting.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { waterfrontScene } from '../src/city/moscow/waterfront-scene.ts';

const silhouettes = new Map(Object.entries(ВИДЫ).map(([species, form]) => {
  const radius = Math.max(...Array.from({ length: ВАРИАНТОВ }, (_, i) => {
    const tree = вырастить(species as keyof typeof ВИДЫ, i + 1);
    return tree.листья.reduce((r, l) => Math.max(r, Math.hypot(l.x, l.z) + l.длина), tree.размах);
  }));
  return [species, radius / form.высота];
}));
const counts = { quay: 0, crossing: 0, interchange: 0 };
let plants = 0, trails = 0;
const seeds = [2354163086, ...Array.from({ length: 60 }, (_, i) => i + 1)];
for (const seed of seeds) {
  const site = moscowSite(зерно(seed ^ 0x5591), 2100, 1600);
  if (site.kind !== 'river-terrace') continue;
  const { streets, blocks, width, height } = cityStreets(зерно(seed), site);
  const uses = landUse(blocks, site, 'city', зерно(seed ^ 0x767f));
  const geo = { ...site, jobs: uses.reduce((n, b) => n + b.demand.jobs, 0), homes: uses.reduce((n, b) => n + b.demand.homes, 0) };
  const w = waterfront(streets, width, height, зерно(seed ^ 0x46b1), geo);
  const fixtures = () => shorePlanting(w, зерно(seed ^ 0x6749));
  const planting = fixtures(), bank = planting.filter(p => p.kind === 'native');
  const label = `Зерно ${seed}, ${w.variant}`;
  assert.ok(bank.length > 95 && bank.length < 230, label + ': расстановка рощ');
  plants += bank.length;
  const shore = { points: w.water.points.slice(0, w.water.points.length / 2), widthM: 0 };
  const edges = [shore, ...w.roads, ...w.paths].flatMap(({ points, widthM }) => points.slice(1).map((b, i) => ({
    a: points[i], b, half: widthM / 2,
  })));
  for (const f of bank) {
    assert.ok(!inside(f.at, w.water.points));
    assert.ok(f.radius >= f.height * silhouettes.get(f.species)!, label + ': фактический размер кроны');
    assert.ok(edges.every(({ a, b, half }) => {
      const gap = f.radius + half + 0.79;
      return f.at.x < Math.min(a.x, b.x) - gap || f.at.x > Math.max(a.x, b.x) + gap ||
        f.at.z < Math.min(a.z, b.z) - gap || f.at.z > Math.max(a.z, b.z) + gap ||
        dist(f.at, project(f.at, a, b)) > gap;
    }), label + ': крона пересекла воду или транспортный коридор');
  }
  const trail = w.paths.find(p => p.id === 'walk-far-bank-trail');
  if (trail) {
    trails++;
    const access = w.paths.find(p => p.id === 'walk-far-bank-access')!;
    const bridge = w.paths.find(p => p.id === 'walk-bridge')!;
    assert.equal(access.from, bridge.to);
    assert.deepEqual(access.points[0], bridge.points.at(-1));
    assert.equal(access.to, trail.from);
    assert.deepEqual(access.points.at(-1), trail.points[0]);
    assert.ok([...access.points, ...trail.points].every(p => !inside(p, w.water.points)));
  }
  if (counts[w.variant]++ !== 0) continue;
  assert.deepEqual(fixtures(), planting);
  const layers = new Surfaces(() => -99);
  const rails = waterfrontScene(w, layers, new Instances(), planting);
  const sample = layers.compileSampler();
  for (const f of bank) {
    const support = sample(f.at.x, f.at.z, f.groundY);
    assert.equal(support.material, 'grass');
    assert.ok(Math.abs(support.height - f.groundY) < 1e-6, label + ': корень оторвался от откоса');
  }
  for (const path of w.paths.filter(p => p.finish === 'gravel'))
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1], b = path.points[i], p = mix(a, b, 0.5), y = (a.y + b.y) / 2;
      assert.ok(Math.abs(sample(p.x, p.z, y).height - y) < 0.02, label + ': тропа ушла под склон');
      assert.ok(rails.every(({ a, b }) =>
        Math.abs((a.y + b.y) / 2 - y) > 1.65 || dist(p, project(p, a, b)) > 0.38),
      label + ': ограда закрыла подход');
    }
}
assert.ok(Object.values(counts).every(n => n > 3));
assert.ok(trails >= 16);
const root = new Box3(new Vector3(0, 3, 0), new Vector3(0, 3, 0));
assert.deepEqual([225, 185, 145, 105].map(x => crownLevels(root, new Vector3(x, 6, 0), 120)), [2, 3, 1, 0]);
console.log({ seeds: seeds.length, ...counts, plants, trails });
