import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { inside, dist, project } from '../src/city/moscow/geometry.ts';
import { venuePoint } from '../src/city/moscow/commerce.ts';
import type { Landform } from '../src/city/moscow/terrain.ts';
import type { Mode } from '../src/city/moscow/district.ts';

const cases: [Mode, number, Landform][] = [
  ['city', 44, 'auto'],
  ['city', 6, 'inland-upland'],
  ['city', 42, 'river-terrace'],
  ['center', 1, 'auto'],
  ['micro', 42, 'auto'],
  ['estate', 17, 'auto'],
];
for (const [mode, seed, landscape] of cases) {
  const plan = generateDistrict(mode, seed, landscape),
    b = plan.addresses;
  if (landscape !== 'auto') assert.equal(plan.site.kind, landscape);
  assert.equal(!!plan.shore, mode === 'city' && plan.site.kind === 'river-terrace');
  assert.equal(b.segments.filter(Boolean).length, plan.streets.length);
  assert.equal(b.names.length, new Set(b.names).size);
  assert.equal(Object.keys(b.buildings).length, plan.buildings.length);
  const keys = Object.values(b.buildings).map((a) => a.streetId + '/' + a.number);
  assert.equal(keys.length, new Set(keys).size);
  assert.equal(plan.places.length, new Set(plan.places.map((p) => p.id)).size);
  for (const p of plan.places) {
    const l = plan.links[p.linkIndex];
    assert(l, p.id + ' is disconnected');
    assert(dist(p.at, project(p.at, l.a, l.b)) < 0.7, p.id + ' is detached from its footway');
  }
  assert.equal(
    plan.places.filter((p) => p.kind === 'metro' || p.kind === 'bus').length,
    plan.transit.portals.length,
  );
  assert.equal(plan.places.filter((p) => p.kind === 'retail').length, plan.venues.length);
  const all = plan.buildings.flatMap((b) => (b.sections ?? [b]).filter((s) => s.storefront));
  assert.equal(plan.venues.length, all.length, 'An advertised shop lacks an entrance or a sales floor');
  for (const v of plan.venues) {
    const building = plan.buildings.find((b) => b.id === v.buildingId)!;
    const footprint =
      building.sections?.find((s) => s.storefront && dist(s.storefront.entrance, v.origin) < 0.02)?.poly ??
      building.poly;
    assert.equal(building.entrances[v.doorIndex].linkIndex, v.linkIndex);
    for (const x of [v.left, (v.right + v.left) / 2, v.right])
      for (const z of [0.18, v.depth / 2, v.depth])
        assert(
          inside(venuePoint(v.origin, v.inward, x, z), footprint),
          v.id + ' extends outside its footprint',
        );
  }
  console.log(
    mode,
    seed,
    plan.site.kind,
    b.names.length,
    'улиц,',
    plan.venues.length,
    'общественных помещений,',
    plan.places.length,
    'точек назначения',
  );
}
