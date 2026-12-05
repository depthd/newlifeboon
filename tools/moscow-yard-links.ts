import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { center, dist } from '../src/city/moscow/geometry.ts';
import { cityPlaces, yardPlaceId } from '../src/city/moscow/places.ts';
import { resolvePlace, yardDestinations } from '../src/city/moscow/yard-links.ts';

const fixtures = [
  { seed: 44, aliases: ['yard/26/79'], id: 'yard/pitch/72530/17073', x: 736.1691581829455, z: 168.41495438331918 },
  { seed: 616422570, aliases: ['yard/37/228', 'yard/37/235'], id: 'yard/play/11326/143396', x: 103.83224430097087, z: 1433.9595091153844 },
  { seed: 3222181716, aliases: ['yard/27/101'], id: 'yard/play/182935/14292', x: 1834.0118985397953, z: 148.81632632078487 },
];
for (const fixture of fixtures) {
  const plan = generateDistrict('city', fixture.seed);
  const target = resolvePlace(plan, fixture.id);
  assert.ok(target?.approach && dist(target.approach, fixture) < 1e-8);
  for (const alias of fixture.aliases) assert.equal(resolvePlace(plan, alias), target);
  if (fixture.seed === 616422570) {
    // At 350013f, ordinal 238 was an actual different, surviving playground.
    const options = yardDestinations(plan, 'yard/37/238');
    assert.deepEqual(options.map(x => [x.id, x.revisions]), [
      ['yard/play/17581/143022', ['350013f']], [fixture.id, ['90080ad']],
    ]);
    assert.ok(options.every(c => c.place?.yardIndex !== undefined));
    assert.equal(resolvePlace(plan, 'yard/37/238'), undefined);
    // The historic site has no physical equivalent in the integrated city.
    const removed = yardDestinations(plan, 'yard/16/53');
    assert.equal(removed.length, 1);
    assert.equal(removed[0].id, 'yard/play/143957/93890');
    assert.equal(removed[0].place, undefined);
  }
}

// Rebuild real place menus with all global and block-local ordinals reversed.
for (const seed of [621037, 1742021, 9752471]) {
  const p = generateDistrict('city', seed), reversed = [...p.yards].reverse();
  const original = p.places.filter(c => c.kind === 'court');
  const reordered = cityPlaces([], [], [], reversed, p.transit, p.links, { names: [], segments: [], buildings: {} }, [])
    .filter(c => c.kind === 'court');
  const byId = new Map(reordered.map(c => [c.id, c]));
  assert.equal(byId.size, original.length);
  for (const place of original) {
    const found = byId.get(place.id);
    assert.ok(found?.yardIndex !== undefined && place.yardIndex !== undefined);
    assert.equal(reversed[found.yardIndex], p.yards[place.yardIndex]);
    const yard = p.yards[place.yardIndex];
    assert.equal(place.id, yardPlaceId(yard.kind, center(yard.poly)));
    assert.deepEqual(found.approach, place.approach);
    assert.deepEqual(found.facing, place.facing);
  }
  console.log(seed, original.length, 'stable yard addresses');
}
