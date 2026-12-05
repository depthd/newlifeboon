import assert from 'node:assert/strict';
import { зерно } from '../src/city/plan.ts';
import { inside, mix } from '../src/city/moscow/geometry.ts';
import { landUse } from '../src/city/moscow/land-use.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { cityStreets } from '../src/city/moscow/streets.ts';
import { moscowSite } from '../src/city/moscow/terrain.ts';
import { waterfront, type Waterfront } from '../src/city/moscow/waterfront.ts';
import { waterfrontScene } from '../src/city/moscow/waterfront-scene.ts';

function reaches(shore: Waterfront, start: string, end: string) {
  const seen = new Set([start]);
  const queue = [start];
  for (const node of queue)
    for (const edge of shore.paths) {
      if (edge.kind !== 'walk') continue;
      const next = edge.from === node ? edge.to : edge.to === node ? edge.from : undefined;
      if (!next || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  return seen.has(end);
}

const counts = { quay: 0, crossing: 0, interchange: 0 };
for (let seed = 1; seed <= 160; seed++) {
  const site = moscowSite(зерно(seed ^ 0x5591), 2100, 1600);
  if (site.kind !== 'river-terrace') continue;
  const { streets, blocks, width, height } = cityStreets(зерно(seed), site);
  const uses = landUse(blocks, site, 'city', зерно(seed ^ 0x767f));
  const geo = {
    ...site,
    jobs: uses.reduce((sum, b) => sum + b.demand.jobs, 0),
    homes: uses.reduce((sum, b) => sum + b.demand.homes, 0),
  };
  const generate = () => waterfront(streets, width, height, зерно(seed ^ 0x46b1), geo);
  const shore = generate();
  const label = `Зерно ${seed}, ${shore.variant}`;
  assert.ok(reaches(shore, 'city-sidewalk', 'walk-west'), label + ': путь с улицы на променад');
  for (const end of ['terrace-0', 'terrace-1']) {
    assert.ok(reaches(shore, 'city-sidewalk', end), label + ': подход к нижней террасе');
  }
  const terrace = shore.paths.find((p) => p.id === 'walk-lower-terrace')!;
  const level = Math.min(...terrace.points.map((p) => p.y));
  assert.ok(level < -1.7 && level > shore.water.points[0].y + 1);
  assert.ok(terrace.points.every((p) => !inside(p, shore.water.points)));
  if (shore.variant !== 'quay') {
    assert.ok(reaches(shore, 'city-sidewalk', 'far-walk-east'), label + ': пешая переправа');
    const water = shore.water.points;
    for (const deck of [
      ...shore.roads.filter((r) => r.kind === 'bridge'),
      ...shore.paths.filter((p) => p.deckDepthM),
    ]) {
      const span = deck.points.filter((p) => inside(p, water));
      const core = span.slice(Math.floor(span.length * 0.43), Math.ceil(span.length * 0.57));
      assert.ok(core.length > 2);
      assert.ok(core.every((p) => p.y - deck.deckDepthM! - water[0].y >= 5), label + ': просвет над руслом');
    }
  }
  if (counts[shore.variant]++ !== 0) continue;
  assert.deepEqual(shore, generate());
  const layers = new Surfaces(() => -9);
  const rails = waterfrontScene(shore, layers, new Instances());
  const support = layers.compileSampler();
  for (const path of shore.paths.filter((p) => p.id.startsWith('walk-') && !p.id.endsWith('-cross'))) {
    for (let i = 1; i < path.points.length; i += 3) {
      const a = path.points[i - 1], b = path.points[i];
      const p = mix(a, b, 0.5), y = (a.y + b.y) / 2;
      assert.ok(Math.abs(support(p.x, p.z, y).height - y) < 0.08, label + ': опора ' + path.id);
    }
  }
  assert.ok(rails.some(({ a, b }) => a.y < -1.5 && b.y < -1.5), label + ': ограда у нижнего яруса');
}
assert.ok(Object.values(counts).every((count) => count > 10));
console.log('Берега, пешеходные связи и просвет переправ на зёрнах 1–160', counts);
