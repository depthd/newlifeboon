import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist } from '../src/city/moscow/geometry.ts';
import type { InteriorHouse } from '../src/city/moscow/interior-profile.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { residentialInterior, type HousingClass, type InteriorPlan } from '../src/city/moscow/interiors.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
const lifts = (plan: InteriorPlan) => plan.vertical.filter((node) => node.kind === 'lift');
const types = (plan: InteriorPlan) => lifts(plan).map((node) => node.car);
function floor(building: InteriorHouse, tier: HousingClass, level: number, door = 0) {
  const plan = residentialInterior(building, tier, () => 0.5, door, level);
  assert.notEqual(plan.status, 'unavailable', plan.notes.join(' '));
  return plan;
}

const house: InteriorHouse = {
  kind: 'house', id: 'test',
  poly: [{ x: -13, z: 0 }, { x: 13, z: 0 }, { x: 13, z: 16 }, { x: -13, z: 16 }],
  doors: [{ x: 0, z: 0 }],
  roof: 'flat', era: 'post1991', floors: 12, heightM: 39.25, firstStoreyM: 4.6,
};

for (const [era, floors, cars] of [
  ['pre1917', 5, []],
  ['1917-1955', 7, ['passenger']],
  ['1956-1970', 5, []],
  ['1956-1970', 9, ['passenger']],
  ['1971-1991', 9, ['passenger']],
  ['1971-1991', 12, ['passenger', 'service']],
] as const) {
  const p = floor({ ...house, era, floors, heightM: floors * 3, firstStoreyM: undefined }, 'standard', 1);
  assert.deepEqual(types(p), cars);
}
const profiles = new Set<string>();
for (const tier of ['standard', 'comfort', 'business', 'premium'] as const) {
  const ground = floor(house, tier, 1), second = floor(house, tier, 2), top = floor(house, tier, 12);
  profiles.add(ground.finish.title);
  near(ground.storeyHeightM, 4.6);
  near(second.floorElevationM, 4.6);
  near(top.floorElevationM + top.storeyHeightM, house.heightM);
  assert.deepEqual(types(ground), ['passenger', 'service']);
  assert.ok(ground.portals.some((p) => p.kind === 'entrance'));
  assert.ok(!second.portals.some((p) => p.kind === 'entrance'));
  const landing = ground.portals.filter((p) => p.kind === 'lift').map((p) => p.from);
  assert.equal(landing[0], landing[1], 'Обе кабины выходят на одну площадку');
  assert.ok(second.apartments[0].number > ground.apartments.at(-1)!.number);
  for (const core of ground.vertical) {
    const next = second.spaces.find((room) => room.id === core.spaceId)!;
    near(dist(core.pathUp.at(-1)!, next.center), 0);
    near(core.pathUp.at(-1)!.yM, second.floorElevationM);
  }
  assert.ok(top.vertical.every((core) => core.pathUp.length === 0));
}
assert.equal(profiles.size, 4);

const center = generateDistrict('center', 42);
const corner = center.buildings.find((b) => b.id === 'center-12-1')!;
const target = interiorTarget(corner, 0, center.seed)!;
const p = floor(target.building, target.housingClass, 1, target.doorIndex);
const upper = floor(target.building, target.housingClass, 2, target.doorIndex);
near(dist(p.entrance, corner.entrances[0].at), 0);
near(dist(p.vertical[0].pathUp.at(-1)!, upper.spaces.find((room) => room.id === 'stairs')!.center), 0);
near(upper.floorElevationM, target.building.eavesM / target.building.floors);
assert.equal(target.building.era, corner.era);

const newQuarter = generateDistrict('estate', 42);
const sectioned = newQuarter.buildings.find((b) => b.sections && b.sections.length > 1)!;
for (const section of sectioned.sections!) {
  const index = sectioned.entrances.findIndex((e) => dist(e.at, section.entry) < 0.02);
  const target = interiorTarget(sectioned, index, newQuarter.seed)!;
  assert.equal(target.building.floors, section.floors);
  near(target.building.heightM, section.height);
}
const publicDoor = sectioned.entrances.findIndex((e) => e.kind === 'public');
if (publicDoor >= 0) assert.equal(interiorTarget(sectioned, publicDoor, newQuarter.seed), undefined);
console.log('Москва: этажность, входы и лифты пяти эпох и четырёх классов.');
