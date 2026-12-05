import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, inset, inside, mix, project, sidewalkWidth } from '../src/city/moscow/geometry.ts';
import { entranceLandings } from '../src/city/moscow/urban-scene.ts';

const [beforeWorktree, ...specified] = process.argv.slice(2);
assert.ok(beforeWorktree, 'Usage: node tools/moscow-architecture-audit.mjs BASE_WORKTREE [SEED ...]');
const base = await import(pathToFileURL(resolve(beforeWorktree, 'src/city/moscow/district.ts')));
const seeds = specified.length ? specified.map(Number) : [306050186, 3270427717, 3974987321, 44, 31492487, 117640133, 2657470198];
const unsigned = n => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
assert.ok(seeds.every(unsigned));
function routingHash(plan) {
  const { buildings, links, places, venues, addresses } = plan;
  return createHash('sha256').update(JSON.stringify({ buildings, links, places, venues, addresses })).digest('hex');
}
function blockBack(block) { return inset(block.poly, block.widths.map(w => w + sidewalkWidth(w))); }
function entries(plan) {
  return plan.buildings.flatMap(b => b.entrances.filter(e => e.kind === 'stairwell').map(entry => ({ b, entry })));
}
const report = [];
for (const seed of seeds) {
  const plan = generateDistrict('city', seed);
  const before = base.generateDistrict('city', seed);
  const identity = routingHash(plan);
  assert.equal(identity, routingHash(before), `Door, place, volume, address or venue moved on seed ${seed}`);
  const landings = entranceLandings(plan);
  const adjacent = plan.blocks.map(blockBack);
  const families = Object.fromEntries(['historic', 'panel', 'estate'].map(k => [k, {
    entrances: 0, widened: 0, widthsM: [], streetSetbacksM: [],
  }]));
  let doorSpaceSamples = 0;
  for (const { b, entry } of entries(plan)) {
    const { at, outward: n, linkIndex } = entry;
    const family = families[b.housingType];
    family.entrances++;
    const matches = adjacent[b.blockId].map((p, i, ring) => project(at, p, ring[(i + 1) % ring.length]));
    const setback = Math.min(...matches.filter(p => {
      const d = dist(p, at);
      return d > 0.01 && ((p.x - at.x) * n.x + (p.z - at.z) * n.z) / d > 0.97;
    }).map(p => dist(at, p)));
    if (setback <= 4.2) family.streetSetbacksM.push(setback);
    const landing = landings.get(linkIndex);
    if (!landing) continue;
    family.widened++;
    const [left, , endLeft, endRight, , right] = landing.poly;
    const width = dist(left, right);
    assert.ok(Math.abs(width - landing.width) < 1e-8);
    assert.ok(width > 1.45 && width <= 2.44 + 1e-8);
    assert.ok(Math.abs(dist(endLeft, endRight) - 1.45) < 1e-8);
    assert.ok(dist(at, mix(left, right, 0.5)) < 0.005);
    family.widthsM.push(width);
    // Sample the central walking line and both corners ahead of the actual wall.
    for (const t of [0.12, 0.5, 0.98]) for (const s of [0.01, 0.5, 0.99]) {
      const point = mix(mix(left, endLeft, t), mix(right, endRight, t), s);
      assert.ok(!inside(point, b.poly), `Landing folds into ${b.id} on seed ${seed}`);
      doorSpaceSamples++;
    }
  }
  assert.equal(Object.values(families).reduce((n, f) => n + f.widened, 0), landings.size);
  const range = a => a.length ? [Math.min(...a), Math.max(...a)].map(n => Math.round(n * 100) / 100) : null;
  report.push({ seed, identity, buildings: plan.buildings.length, places: plan.places.length, venues: plan.venues.length,
    doorSpaceSamples, families: Object.fromEntries(Object.entries(families).map(([k, f]) => [k, {
      entrances: f.entrances, widened: f.widened, widthRangeM: range(f.widthsM),
      streetFacingEntrances: f.streetSetbacksM.length, streetSetbackRangeM: range(f.streetSetbacksM),
    }])) });
}
console.log(JSON.stringify(report, null, 2));
