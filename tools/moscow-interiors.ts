import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { area, cross, dist, inside, mix } from '../src/city/moscow/geometry.ts';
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

// Reconstruct the four real shop corners independently of the floor planner.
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
function checkShops(ground: InteriorPlan, shops: Shop[]) {
  const footprints = shops.map(shopCorners);
  const residential = [...ground.section, ...ground.spaces.map(s => s.poly), ...ground.apartments.map(a => a.poly)];
  assert.ok(residential.every(poly => footprints.every(shop => !overlap(poly, shop))), ground.buildingId);
}
function checkShafts(ground: InteriorPlan, second: InteriorPlan) {
  assert.deepEqual(ground.vertical.map(v => v.spaceId), second.vertical.map(v => v.spaceId));
  for (const v of ground.vertical) {
    const here = ground.spaces.find(s => s.id === v.spaceId)!, there = second.spaces.find(s => s.id === v.spaceId)!;
    assert.deepEqual(here.poly, there.poly);
    const [a, b, , d] = here.poly;
    if (v.kind === 'stairs') {
      const [width, length] = [dist(a, b), dist(a, d)].sort((x, y) => x - y);
      assert.ok(width >= 2.35 - 1e-6 && length >= 4.25 - 1e-6);
    }
    assert.ok(v.pathUp.every(p => inside(p, here.poly)));
    near(dist(v.pathUp[0], here.center), 0);
    near(v.pathUp[0].yM, ground.floorElevationM);
    near(dist(v.pathUp.at(-1)!, there.center), 0);
    near(v.pathUp.at(-1)!.yM, second.floorElevationM);
  }
}
function checkShell(plan: InteriorPlan, building: InteriorHouse, key: string) {
  const door = building.doors[plan.localDoorIndex];
  for (const room of plan.spaces) {
    // All four corners must belong to this facade door. The distance
    // bisectors are straight, so this also covers every interior point.
    for (const p of room.poly) {
      assert.ok(inside(p, building.poly), key);
      assert.ok(building.doors.every(other => dist(p, door) <= dist(p, other) + 1e-6), key);
    }
    // A re-entrant vertex or courtyard edge could still cut the rectangle.
    for (const [i, a] of building.poly.entries()) {
      const b = building.poly[(i + 1) % building.poly.length];
      for (const [j, c] of room.poly.entries()) {
        const d = room.poly[(j + 1) % room.poly.length];
        const straddles = (x: number, y: number) => Math.min(x, y) < -1e-6 && Math.max(x, y) > 1e-6;
        assert.ok(!(straddles(cross(a, b, c), cross(a, b, d)) && straddles(cross(c, d, a), cross(c, d, b))), key);
      }
    }
  }
}
function checkReachable(plan: InteriorPlan) {
  const reached = new Set([plan.floorNumber === 1 ? 'outside' : 'stairs']);
  for (const id of reached) for (const p of plan.portals) {
    if (id === p.from) reached.add(p.to);
    if (id === p.to) reached.add(p.from);
  }
  assert.ok(plan.spaces.every(s => reached.has(s.id)), plan.buildingId);
}
function checkStack(ground: InteriorPlan, second: InteriorPlan, shops: Shop[]) {
  checkShops(ground, shops);
  checkShafts(ground, second);
  checkReachable(ground);
  checkReachable(second);
  for (const plan of [ground, second]) for (const flat of plan.apartments) {
    assert.ok(flat.rooms.every(r => plan.spaces.find(s => s.id === r)?.apartment === flat.id));
  }
  if (second.apartments.length) assert.equal(second.apartments[0].number, (ground.apartmentNumbers?.first ?? 1) + ground.apartments.length);
}
// These shallow courtyard wings admitted a stair but had no apartment on
// any floor when each band's corridor had to follow its longest side.
for (const [seed, id] of [
  [2069688390, 'center-21-0'], [3724330785, 'center-18-0'], [4098561767, 'center-0-0'],
] as const) {
  const city = generateDistrict('city', seed);
  const house = city.buildings.find(b => b.id === id)!;
  const shops = city.venues.filter(v => v.buildingId === id);
  let sectionArea = 0, next = 1;
  for (const door of house.entrances.filter(e => e.kind === 'stairwell')) {
    const t = interiorTarget(house, door.doorIndex, seed, city.venues)!;
    const get = (n: number) => floor(t.building, t.housingClass, n, t.doorIndex);
    const ground = get(1);
    sectionArea += ground.areas.sectionM2;
    const opening = ground.portals.find(p => p.kind === 'entrance')!;
    near(dist(mix(opening.a, opening.b, .5), door.at), 0);
    checkShops(ground, shops);
    assert.ok(ground.vertical.some(v => v.kind === 'stairs'), id);
    assert.equal(lifts(ground).length,
      Number(ground.floors >= ground.profile.passengerAt) + Number(ground.floors >= ground.profile.sharedAt), id);
    assert.ok(ground.apartmentCountInSection > 0, id);
    assert.equal(ground.apartmentNumbers?.first, next, id);
    let previous = ground;
    for (let n = 1; n <= t.building.floors; n++) {
      const current = n === 1 ? ground : get(n);
      checkReachable(current);
      checkShell(current, t.building, id);
      if (n > 1) checkShafts(previous, current);
      for (const flat of current.apartments) {
        assert.equal(flat.number, next++);
        assert.ok(flat.areaM2 >= 22 - 1e-6);
        near(flat.areaM2, area(flat.poly));
        const rooms = current.spaces.filter(s => s.apartment === flat.id);
        assert.ok(rooms.some(s => s.role === 'living' || s.role === 'livingKitchen'), flat.id);
        assert.ok(rooms.every(s => s.poly.every(p => inside(p, flat.poly))), flat.id);
        near(flat.areaM2, rooms.reduce((sum, s) => sum + area(s.poly), 0));
      }
      previous = current;
    }
    assert.equal(ground.apartmentNumbers?.last, next - 1, id);
  }
  near(sectionArea + shops.reduce((sum, v) => sum + area(shopCorners(v)), 0), area(house.poly));
}

const full = process.argv.includes('--all-floors');
let sections = 0, upperOverStore = 0;
for (const seed of [6, 44, 2354163086, 3222181716, 616422570]) {
  const city = generateDistrict('city', seed);
  const ids = new Set<string>(), addresses = new Set<string>();
  let doors = 0, levels = 0, flats = 0, groundWithoutFlats = 0, shopsInHouses = 0;
  for (const b of city.buildings.filter(b => b.kind === 'house')) {
    const shops = city.venues.filter(s => s.buildingId === b.id);
    shopsInHouses += shops.length;
    for (const door of b.entrances.filter(e => e.kind === 'stairwell')) {
      const key = [seed, b.id, door.doorIndex].join('/');
      const target = interiorTarget(b, door.doorIndex, city.seed, city.venues)!;
      const get = (n: number) => residentialInterior(target.building, target.housingClass, () => .5, target.doorIndex, n);
      const ground = get(1);
      doors++;
      assert.notEqual(ground.status, 'unavailable', key + ' ' + ground.notes.join(' '));
      assert.ok(ground.apartmentCountInSection > 0, key);
      assert.equal(ground.doorIndex, door.doorIndex, key);
      if (b.sections) assert.equal(ground.sectionIndex, b.sections.findIndex(s => dist(s.entry, door.at) < .02), key);
      assert.notEqual(door.linkIndex, null, key);
      const entrance = ground.portals.find(p => p.kind === 'entrance')!;
      near(dist(mix(entrance.a, entrance.b, .5), door.at), 0);
      near(dist(entrance.a, entrance.b), 1.2);
      const step = (d: number) => ({ x: door.at.x + door.outward.x * d, z: door.at.z + door.outward.z * d });
      const approach = step(.35), inward = step(-.35);
      assert.ok(inside(inward, target.building.poly) && !inside(approach, target.building.poly), key);
      assert.ok(!city.buildings.some(other => other !== b && (inside(approach, other.poly) || inside(inward, other.poly))), key);
      checkShops(ground, shops);
      if (!ground.apartments.length) groundWithoutFlats++;
      if (seed === 44 && b.id === 'estate-21-0-0') {
        assert.ok(ground.apartments.length, key);
        sections++;
      }
      const expectedLifts = Number(ground.floors >= ground.profile.passengerAt) + Number(ground.floors >= ground.profile.sharedAt);
      assert.equal(lifts(ground).length, expectedLifts, key);
      assert.equal(ground.vertical.filter(v => v.kind === 'stairs').length, Number(ground.floors > 1), key);

      // Exercise entire stacks on the oblique wings and the shop that used to
      // block its neighbouring stair. --all-floors also visits every other home.
      const historicRegression = b.id === 'center-17-0' || b.id === 'center-5-0' || b.id === 'center-6-1';
      const last = full || historicRegression || b.id === 'm31-3' ? ground.floors : Math.min(2, ground.floors);
      const first = ground.apartmentNumbers?.first ?? 1;
      let prev = ground, next = first;
      for (let n = 1; n <= last; n++) {
        const plan = n === 1 ? ground : get(n);
        assert.notEqual(plan.status, 'unavailable', key);
        assert.equal(plan.apartmentCountInSection, ground.apartmentCountInSection, key);
        checkReachable(plan);
        if (n > 1) checkShafts(prev, plan);
        if (n <= 2) checkShell(plan, target.building, key);
        if (n === 2 && plan.apartments.some(a => shops.some(s => overlap(a.poly, shopCorners(s))))) upperOverStore++;
        for (const flat of plan.apartments) {
          const address = JSON.stringify([b.id, flat.number]);
          assert.equal(flat.number, next++, key);
          assert.ok(!ids.has(flat.id) && !addresses.has(address), address);
          ids.add(flat.id);
          addresses.add(address);
          assert.ok(flat.areaM2 >= 22 - 1e-6 && flat.rooms.every(id => plan.spaces.find(s => s.id === id)?.apartment === flat.id), key);
        }
        flats += plan.apartments.length;
        levels++;
        prev = plan;
      }
      if (last === ground.floors) assert.equal(next - first, ground.apartmentCountInSection, key);
    }
  }
  console.log('Москва, проверка жилых входов', { seed, doors, levels, flats, groundWithoutFlats, shops: city.venues.length, shopsInHouses });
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
assert.deepEqual(unusable.vertical, []);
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
console.log('Москва: проверены совместные первые этажи, шахты и адреса.', { upperOverStore });
