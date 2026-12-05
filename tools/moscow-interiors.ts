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

// The commerce module lives in the integrating branch. Reconstruct the four
// contracted world corners here, independently of the floor planner's cuts.
type Shop = import('../src/city/moscow/interior-profile.ts').CommercialRoom;
type Point = import('../src/city/moscow/geometry.ts').P;
function shopCorners(s: Shop) {
  return [[s.left, .18], [s.right, .18], [s.right, s.depth], [s.left, s.depth]].map(([x, z]) => ({
    x: s.origin.x + s.inward.z * x + s.inward.x * z,
    z: s.origin.z - s.inward.x * x + s.inward.z * z,
  }));
}
function overlap(a: Point[], b: Point[]) {
  // Separating-axis test: touching a shop wall is valid, positive area inside it is not.
  for (const poly of [a, b]) for (const [i, p] of poly.entries()) {
    const q = poly[(i + 1) % poly.length], l = dist(p, q);
    if (l < 1e-8) continue;
    const project = (v: Point) => ((v.x - p.x) * (p.z - q.z) + (v.z - p.z) * (q.x - p.x)) / l;
    const x = a.map(project), y = b.map(project);
    if (Math.min(Math.max(...x), Math.max(...y)) - Math.max(Math.min(...x), Math.min(...y)) <= 1e-6) return false;
  }
  return true;
}
function checkStack(ground: InteriorPlan, second: InteriorPlan, shops: Shop[]) {
  const footprints = shops.map(shopCorners);
  const residential = [...ground.section, ...ground.spaces.map(s => s.poly), ...ground.apartments.map(a => a.poly)];
  assert.ok(residential.every(poly => footprints.every(shop => !overlap(poly, shop))), ground.buildingId);
  assert.deepEqual(ground.vertical.map(v => v.spaceId), second.vertical.map(v => v.spaceId));
  for (const v of ground.vertical) {
    const here = ground.spaces.find(s => s.id === v.spaceId)!, there = second.spaces.find(s => s.id === v.spaceId)!;
    assert.deepEqual(here.poly, there.poly);
    near(dist(v.pathUp.at(-1)!, there.center), 0);
  }
  const reached = new Set(['outside']);
  for (const id of reached) for (const p of ground.portals) {
    if (id === p.from) reached.add(p.to);
    if (id === p.to) reached.add(p.from);
  }
  assert.ok(ground.spaces.every(s => reached.has(s.id)));
  for (const plan of [ground, second]) for (const flat of plan.apartments) {
    assert.ok(flat.rooms.every(r => plan.spaces.find(s => s.id === r)?.apartment === flat.id));
  }
  if (second.apartments.length) assert.equal(second.apartments[0].number, (ground.apartmentNumbers?.first ?? 1) + ground.apartments.length);
}
const city = generateDistrict('city', 44);
const stores: Shop[] = city.buildings.filter(b => b.kind === 'house').flatMap(b =>
  b.entrances.filter(e => e.kind === 'public').map(e => ({
    buildingId: b.id, doorIndex: e.doorIndex, origin: e.at, inward: { x: -e.outward.x, z: -e.outward.z },
    left: -4.5, right: 4.5, depth: 6.8,
  })));
const ids = new Set<string>(), addresses = new Set<string>();
let sections = 0, upperOverStore = 0;
for (const b of city.buildings) {
  const local = stores.filter(s => s.buildingId === b.id);
  if (!local.length) continue;
  for (const e of b.entrances.filter(e => e.kind === 'stairwell')) {
    const t = interiorTarget(b, e.doorIndex, city.seed, stores)!;
    const get = (n: number) => residentialInterior(t.building, t.housingClass, () => .5, t.doorIndex, n);
    const ground = get(1), upper = get(2);
    const ordinary = interiorTarget(b, e.doorIndex, city.seed)!;
    const before = residentialInterior(ordinary.building, t.housingClass, () => .5, t.doorIndex, 1);
    if (before.status !== 'unavailable') {
      assert.notEqual(ground.status, 'unavailable', b.id);
      assert.notEqual(upper.status, 'unavailable', b.id);
    }
    checkStack(ground, upper, local);
    if (b.id === 'estate-21-0-0') {
      assert.ok(ground.apartments.length > 0);
      assert.equal(ground.doorIndex, e.doorIndex);
      assert.equal(ground.sectionIndex, b.sections!.findIndex(s => dist(s.entry, e.at) < .02));
      sections++;
    }
    if (upper.apartments.some(a => local.some(s => overlap(a.poly, shopCorners(s))))) upperOverStore++;
    for (const plan of [ground, upper]) for (const flat of plan.apartments) {
      const tuple = [plan.buildingId, plan.doorIndex, plan.sectionIndex, plan.floorNumber, flat.number];
      const key = JSON.stringify(tuple);
      assert.ok(!ids.has(flat.id) && !addresses.has(key), key);
      ids.add(flat.id);
      addresses.add(key);
    }
  }
}
assert.equal(sections, 3);
assert.ok(upperOverStore > 0);
const tight: InteriorHouse = { ...house, id: 'tight', floors: 8, heightM: 26, firstStoreyM: 3.5,
  poly: [{x:-8,z:0},{x:8,z:0},{x:8,z:13},{x:-8,z:13}] };
const sideStore: Shop = { buildingId: 'tight', doorIndex: 1, origin: {x:8,z:6.5},
  inward:{x:-1,z:0}, left:-6,right:5,depth:5.5 };
const oblique: Shop = { buildingId:'tight',doorIndex:2,origin:{x:-6,z:13},
  inward:{x:.28,z:-.96},left:-1,right:2.1,depth:3.8 };
const blocked: Shop = { ...sideStore, origin:{x:0,z:0},inward:{x:0,z:1},left:-8,right:8,depth:13 };
for (const shops of [[sideStore], [oblique], [sideStore, oblique], [sideStore, {...sideStore, depth:4}]]) {
  const mixed = { ...tight, shops };
  checkStack(floor(mixed, 'standard', 1), floor(mixed,'standard',2), shops);
}
const unusable = residentialInterior({...tight,shops:[blocked]},'standard',()=>.5,0,1);
assert.equal(unusable.status,'unavailable');
assert.equal(unusable.apartments.length,0);
assert.deepEqual(floor({...tight,shops:[{...blocked,buildingId:'other'}]},'standard',1),
  floor(tight,'standard',1));
const fullFront = { ...sideStore, origin: { x: 0, z: 14 }, inward: { x: 0, z: -1 }, left: -7, right: 7, depth: 7 };
const narrow: InteriorHouse = {
  ...tight, heightM: 25, firstStoreyM: undefined,
  poly: [{ x: -7, z: 0 }, { x: 7, z: 0 }, { x: 7, z: 14 }, { x: -7, z: 14 }], shops: [fullFront],
};
const streetFloor = floor(narrow, 'standard', 1);
assert.equal(streetFloor.apartments.length, 0);
const numbers: number[] = [];
for (let n = 2; n <= narrow.floors; n++) {
  const upstairs = floor(narrow, 'standard', n);
  assert.ok(upstairs.apartments.some(a => overlap(a.poly, shopCorners(fullFront))));
  numbers.push(...upstairs.apartments.map(a => a.number));
}
assert.deepEqual(numbers, Array.from({ length: streetFloor.apartmentCountInSection }, (_, i) => i + 1));
console.log('Москва: проверены совместные первые этажи, шахты и адреса.', { stores: stores.length, ids: ids.size, upperOverStore });
