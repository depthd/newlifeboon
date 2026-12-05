// Probe the playable surface at door-to-street strips and on both sides of courtyard drives.
import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { dist, inside, inset, mix, project, sidewalkWidth } from '../src/city/moscow/geometry.ts';

const aggregate = {};
const seeds =
  process.argv.length > 2 ? process.argv.slice(2).map(Number) : [595722793, 4026347063, 992448573];
for (const seed of seeds) {
  const city = generateDistrict('city', seed);
  const base = terrainSampler(city.site);
  const surfaces = new Surfaces(base, () => {});
  urbanGround(city, surfaces);
  const sample = surfaces.compileSampler();
  const stats = {};
  for (const [i, block] of city.blocks.entries()) {
    if (block.use === 'park') assert.equal(city.pavedPlots[i].length, 0);
    const boundary = inset(
      block.poly,
      block.widths.map((w) => w + sidewalkWidth(w)),
    );
    const buildings = city.buildings.filter((b) => b.blockId === i);
    const yards = city.yards.filter((y) => y.blockId === i);
    const trees = city.trees.filter((t) => t.blockId === i);
    function record(p, kind) {
      if (
        !inside(p, boundary) ||
        buildings.some((b) => inside(p, b.poly)) ||
        yards.some((y) => inside(p, y.poly)) ||
        trees.some((t) => dist(t.at, p) < 1.9)
      )
        return;
      const key = block.fabric + '/' + kind;
      const green = sample(p.x, p.z, base(p.x, p.z)).material === 'grass';
      for (const counts of [stats, aggregate]) {
        const c = (counts[key] ??= { samples: 0, grass: 0 });
        c.samples++;
        if (green) c.grass++;
      }
    }
    for (const b of buildings)
      for (const [j, a] of b.poly.entries()) {
        const end = b.poly[(j + 1) % b.poly.length],
          length = dist(a, end);
        for (const [k, c] of boundary.entries()) {
          const d = boundary[(k + 1) % boundary.length],
            e = project(a, c, d),
            f = project(end, c, d);
          const mid = mix(a, end, 0.5);
          if (
            dist(e, f) < length * 0.88 ||
            Math.max(dist(a, e), dist(end, f)) > 18 ||
            Math.min(dist(a, e), dist(end, f)) < 0.5 ||
            inside(mix(mid, mix(e, f, 0.5), 0.05), b.poly)
          )
            continue;
          for (const along of [0.18, 0.43, 0.7, 0.9])
            for (const depth of [0.22, 0.52, 0.83])
              record(mix(mix(a, end, along), mix(e, f, along), depth), 'front');
          break;
        }
      }
    if (block.fabric !== 'center' && block.use !== 'employment') continue;
    for (const l of city.links) {
      if (l.blockId !== i || l.kind !== 'drive') continue;
      const dx = l.b.x - l.a.x,
        dz = l.b.z - l.a.z,
        length = Math.hypot(dx, dz);
      if (length < 8) continue;
      for (const along of [0.25, 0.5, 0.75])
        for (const side of [-1, 1])
          for (const offset of [3.1, 4.2, 5.5]) {
            const mid = mix(l.a, l.b, along);
            record(
              { x: mid.x - (side * dz * offset) / length, z: mid.z + (side * dx * offset) / length },
              'service',
            );
          }
    }
  }
  console.log(JSON.stringify({ seed, stats }));
}
// These bounds describe the three fixed cities. Other seeds report measurements
// even if there is no historic street or service yard in the generated district.
if (process.argv.length === 2) {
  const fraction = (key) => aggregate[key].grass / aggregate[key].samples;
  assert.ok(fraction('center/front') < 0.08, 'Пешеходная полоса у исторического фасада заросла');
  assert.ok(fraction('center/service') < 0.28, 'Служебные дворы снова стали сплошным газоном');
  assert.ok(fraction('micro/front') > 0.25, 'Микрорайон потерял озеленённые отступы');
}
