import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { ordinaryCourtRoute } from '../src/city/moscow/courtyard-start.ts';
import { area, dist, inside, project } from '../src/city/moscow/geometry.ts';

const seeds = process.argv.slice(2).map(Number);
const layouts = new Set();
for (const seed of seeds.length ? seeds : [44, 70, 152, 81]) {
  const plan = generateDistrict('city', seed);
  const uses = new Set();
  const houseDistances = [];
  const fiveStorey = new Set(plan.buildings.filter(b => b.series).map(b => b.blockId));
  const types = new Set(plan.equipment.map(e => e.kind));
  let houses = 0, doors = 0, arrivals = 0;

  for (const id of fiveStorey) {
    const homes = plan.buildings.filter(b => b.blockId === id && b.kind === 'house');
    const plots = plan.yards.filter(y => y.blockId === id && y.use);
    assert.ok(plots.length, `seed ${seed}, block ${id}: public space missing`);
    for (const plot of plots) {
      uses.add(plot.use);
      assert.ok(area(plot.poly) > 24);
      assert.ok(plot.servedHouses?.some(id => homes.some(h => h.id === id)));
    }
    const block = plan.blocks[id];
    const drives = plan.links.filter(l => l.blockId === id && l.kind === 'drive');
    const roads = drives.concat(block.poly.map((a, i) => ({ a, b: block.poly[(i + 1) % block.poly.length] })));
    const entry = ordinaryCourtRoute(plan, id);
    assert.ok(entry?.drivePath.length > 1 && entry.walkPath.length > 1);
    const last = entry.walkPath.at(-1);
    assert.ok(homes.some(h => h.entrances.some(e => e.kind === 'stairwell' && dist(e.at, last) < 0.02)));
    for (const h of homes) {
      assert.equal(h.floors, 5);
      assert.ok(h.doors.length >= 2 && h.doors.length <= 6);
      for (const door of h.doors) {
        houseDistances.push(Math.min(...roads.map(l => dist(door, project(door, l.a, l.b)))));
        doors++;
      }
      houses++;
    }
    const lots = plan.parking.filter(l => l.blockId === id);
    assert.ok(lots.length && lots.some(l => l.spaces.length));
    const signature = [homes.length, plots.length, drives.length, lots.length, ...plots.map(y => y.use)].join('/');
    assert.ok(!layouts.has(signature), 'Repeated complete courtyard layout');
    layouts.add(signature);
  }
  for (const estate of plan.protectedCourts) {
    const id = estate.blockId;
    const homes = plan.buildings.filter(h => h.blockId === id && h.kind === 'house');
    if (!homes.length) continue;
    const r = ordinaryCourtRoute(plan, id);
    assert.ok(r?.drivePath.length > 1 && r.walkPath.length > 1, `seed ${seed}, estate ${id}: no arrival to a door`);
    const protectedPlots = plan.yards.filter(y => y.blockId === id);
    for (const p of r.drivePath) assert.ok(!protectedPlots.some(y => inside(p, y.poly)));
    assert.ok(homes.some(h => h.entrances.some(e => dist(r.walkPath.at(-1), e.at) < 0.02)));
    const visitorLots = plan.parking.filter(lot => lot.blockId === id && lot.visitor);
    const capacity = visitorLots.reduce((n, lot) => n + lot.spaces.length, 0);
    if (capacity >= 6) {
      const parked = plan.parkedCars.filter(car => plan.parking[car.lot].blockId === id && plan.parking[car.lot].visitor);
      assert.ok(parked.length > 0 && parked.length < capacity, `seed ${seed}, estate ${id}: visitor parking occupancy`);
    }
    arrivals++;
  }
  assert.ok(fiveStorey.size >= 2 && uses.size >= 4);
  for (const kind of ['drying-frame','shade-bench','ping-pong']) assert.ok(types.has(kind));
  houseDistances.sort((a,b) => a-b);
  const p90 = houseDistances[Math.floor(0.9 * houseDistances.length)];
  assert.ok(p90 < 35, `seed ${seed}: most entrances should have a local drop-off within a short walk`);
  console.log({seed, blocks:fiveStorey.size, houses, doors, uses:[...uses], protectedArrivals:arrivals, doorToDriveP90M:+p90.toFixed(1)});
}
