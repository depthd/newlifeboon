import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { residentialInterior } from '../src/city/moscow/interiors.ts';

// Open the last stairwell first, including its upper storey. Derive the
// expected sequence independently from each floor's unnumbered geometry.
for (const [seed, buildingId] of [[31492487, 'center-0-0'], [44, 'estate-21-0-0']] as const) {
  const town = generateDistrict('city', seed);
  const house = town.buildings.find(b => b.id === buildingId)!;
  const doors = house.entrances.filter(e => e.kind === 'stairwell');
  const actual = new Map<number, number[]>();
  for (const e of [...doors].reverse()) {
    const target = interiorTarget(house, e.doorIndex, seed, town.venues)!;
    const { apartmentNumbers: range, ...geometry } = target.building;
    const numbers: number[] = [];
    for (let level = geometry.floors; level >= 1; level--) {
      const numbered = residentialInterior(target.building, target.housingClass, () => .5, target.doorIndex, level);
      const bare = residentialInterior(geometry, target.housingClass, () => .5, target.doorIndex, level);
      assert.deepEqual(numbered.spaces, bare.spaces);
      assert.deepEqual(numbered.portals, bare.portals);
      assert.deepEqual(numbered.apartments.map(({ number, ...flat }) => flat),
        bare.apartments.map(({ number, ...flat }) => flat));
      numbers.unshift(...numbered.apartments.map(a => a.number));
    }
    assert.equal(range.first, numbers[0]);
    assert.equal(range.last, numbers.at(-1));
    actual.set(e.doorIndex, numbers);
  }
  const wholeHouse = doors.flatMap(e => actual.get(e.doorIndex)!);
  assert.deepEqual(wholeHouse, Array.from({ length: wholeHouse.length }, (_, i) => i + 1));
  assert.ok([...actual.values()].filter(numbers => numbers.length).length >= 2);
}
