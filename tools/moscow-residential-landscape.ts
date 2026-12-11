import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { area, dist, inside, project, segmentDistance, type P } from '../src/city/moscow/geometry.ts';

const fixed = [44, 170121];
const heldOut = [3911727596, 1731380363, 655482730, 3659113256, 2634654805, 2263649685, 139958717, 3176873915];
const baseline = process.env.BASELINE_ROOT
  ? (await import(pathToFileURL(resolve(process.env.BASELINE_ROOT, 'src/city/moscow/district.ts')).href))
      .generateDistrict
  : undefined;
const clearance = { foot: 1.32, drive: 3.15, sidewalk: 1.85, crossing: 2.45 };
const records = [];
const across = (poly: P[], a: P, b: P) =>
  inside(a, poly) || inside(b, poly)
    ? 0
    : Math.min(...poly.map((p, i) => segmentDistance(p, poly[(i + 1) % poly.length], a, b)));
for (const seed of process.argv.includes('--quick') ? fixed.slice(0, 1) : [...fixed, ...heldOut]) {
  const plan = generateDistrict('city', seed);
  if (baseline) {
    const old = baseline('city', seed);
    assert.deepEqual(plan.buildings, old.buildings);
    assert.deepEqual(plan.links, old.links);
    assert.deepEqual(plan.parks, old.parks);
    assert.deepEqual(plan.parking, old.parking);
  }
  const metrics = () => ({
    gardens: 0,
    rails: 0,
    landings: 0,
    frontageM2: 0,
    woodyPlants: 0,
    crownsM: [] as number[],
  });
  const byFabric = { center: metrics(), micro: metrics(), estate: metrics() };
  let footGap = Infinity,
    driveGap = Infinity,
    doorGap = Infinity,
    doors = 0;
  for (const [i, block] of plan.blocks.entries()) {
    const value = byFabric[block.fabric],
      links = plan.links.filter((l) => l.blockId === i),
      land = plan.frontages[i];
    const houses = plan.buildings.filter((b) => b.blockId === i);
    for (const house of houses)
      for (const entry of house.entrances) {
        assert(entry.linkIndex !== null);
        const l = plan.links[entry.linkIndex];
        assert(dist(entry.at, project(entry.at, l.a, l.b)) < 0.05);
        doors++;
      }
    for (const bed of land.gardens) {
      value.gardens++;
      value.woodyPlants += bed.shrubs.length;
      assert(bed.poly.every((p) => inside(p, block.poly)));
      assert(bed.shrubs.every((s) => inside(s.at, bed.poly)));
      const owner = houses.find((b) => b.id === bed.building)!;
      assert(owner.entrances[bed.door].linkIndex !== null);
      if (bed.rail) {
        value.rails++;
        assert.ok(block.fabric === 'micro' || block.fabric === 'center');
        assert(inside(bed.rail.a, bed.poly) && inside(bed.rail.b, bed.poly));
      }
      for (const l of links) {
        const gap = across(bed.poly, l.a, l.b);
        assert(gap >= clearance[l.kind] - 1e-5, seed + ' ' + owner.id + ' ' + l.kind);
        if (l.kind === 'foot') footGap = Math.min(footGap, gap);
        if (l.kind === 'drive') driveGap = Math.min(driveGap, gap);
      }
      for (const house of houses)
        for (const e of house.entrances) {
          const gap = across(bed.poly, e.at, e.at);
          assert(gap >= 2.65);
          doorGap = Math.min(doorGap, gap);
        }
    }
    for (const p of land.pavements) {
      assert(area(p.poly) > 0.02);
      if (p.kind === 'landing') value.landings++;
      else {
        assert.equal(block.fabric, 'center');
        value.frontageM2 += area(p.poly);
      }
    }
    value.crownsM.push(...plan.trees.filter((t) => t.blockId === i && !t.streetRow).map((t) => t.crownM));
  }
  const row = {
    seed,
    fixed: fixed.includes(seed),
    doors,
    minM: { foot: footGap, drive: driveGap, door: doorGap },
    parks: plan.parks.length,
    parkBeds: plan.parkAvenues.reduce((sum, p) => sum + p.beds.length, 0),
    fabrics: Object.fromEntries(
      Object.entries(byFabric).map(([fabric, { crownsM, ...m }]) => [
        fabric,
        {
          ...m,
          frontageM2: Math.round(m.frontageM2),
          trees: crownsM.length,
          meanCrownM: crownsM.length
            ? Number((crownsM.reduce((a, b) => a + b) / crownsM.length).toFixed(2))
            : null,
        },
      ]),
    ),
  };
  records.push(row);
}
console.log(JSON.stringify(records, null, 2));
