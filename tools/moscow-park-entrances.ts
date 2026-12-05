import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { зерно } from '../src/city/plan.ts';
import { generatePark } from '../src/city/moscow/park.ts';
import { parkAvenues } from '../src/city/moscow/park-avenues.ts';
import { obstacleOutlines } from '../src/city/moscow/drive-space.ts';
import { center, dist, fits, inside, inset, mix, segmentDistance, sidewalkWidth, type P } from '../src/city/moscow/geometry.ts';
import { parkScene } from '../src/city/moscow/park-scene.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';

const fixtures = new Map<number, string>([
  [2354163086, 'park/26/1'], [3222181716, 'park/40/0'], [616422570, 'park/26/2'],
  [306050186, 'park/30/2'], [3270427717, 'park/24/0'], [3974987321, 'park/32/1'],
]);
const seeds = [...fixtures.keys()];
// Fixed draw so an additional plan that breaks clearance can be revisited.
let state = 0xc14a9187;
for (let i = 0; i < 16; ++i) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  seeds.push(state);
}

function gap(poly: P[], a: P, b: P, width: number) {
  if (inside(a, poly) || inside(b, poly)) return -width / 2;
  return Math.min(...poly.map((p, i) => segmentDistance(p, poly[(i + 1) % poly.length], a, b))) - width / 2;
}

let gates = 0, bays = 0, fixturesChecked = 0;
const seen = new Set<string>();
for (const seed of seeds) {
  const plan = generateDistrict('city', seed);
  const solid = new Set(obstacleOutlines(plan).map(s => s.poly));
  for (const [i, park] of plan.parks.entries()) {
    const details = plan.parkAvenues[i];
    assert.equal(details.entrances.length, park.entries.length);
    assert.ok(details.entrances.filter(e => e.kind === 'forecourt').length <= 1);
    const reserved = [...park.zones.map(z => z.poly), ...details.beds.map(b => b.poly), ...details.restBays.map(b => b.poly)];
    // Independently sample the actual triangles used for contact and the grass exclusion mask.
    const grassMask: P[][] = [], entryPaving: P[][] = [];
    const surfaces = new Surfaces(() => 0, undefined, (a, b, c, mat) => {
      if (mat === 'sidewalk') {
        grassMask.push([a, b, c]);
        if (Math.abs(a.y - 0.151) < 1e-8) entryPaving.push([a, b, c]);
      }
    });
    parkScene([park], [], [], surfaces, new Instances(), () => 0, [details]);
    const sample = surfaces.compileSampler();
    for (const [j, entry] of details.entrances.entries()) {
      ++gates;
      const id = 'park/' + park.blockId + '/' + j;
      const place = plan.places.find(p => p.id === id)!;
      const path = entry.path;
      assert.deepEqual(place.at, path.a);
      assert.deepEqual(place.facing, {x: path.b.x-path.a.x, z: path.b.z-path.a.z});
      assert.ok(park.paths.includes(path) && path.role === 'entry');
      // Inside the entry and its round junction, only one surface can supply
      // the finish. Two coplanar faces alternate as the pedestrian moves.
      const station = mix(path.b, path.a, 0.317 / dist(path.a, path.b));
      const probe = { x: station.x + 0.037, z: station.z + 0.013 };
      assert.equal(entryPaving.filter(poly => inside(probe, poly)).length, 1, seed + ' ' + id + ' path overlap');
      if (fixtures.get(seed) === id) seen.add(entry.kind);
      if (entry.kind === 'side') assert.equal(entry.bays.length, 0);
      if (entry.kind === 'sport') assert.ok(park.zones.some(z =>
        (z.kind === 'court' || z.kind === 'fitness') && dist(z.entry, path.b) <= 48));
      for (const bay of entry.bays) {
        ++bays;
        const why = seed + ' ' + id;
        assert.ok(fits(bay.poly, park.boundary, reserved, 0.1), why + ' occupied apron');
        reserved.push(bay.poly);
        for (const tree of park.trees)
          assert.ok(gap(bay.poly, tree.at, tree.at, Math.max(0.7, tree.crownM * 0.16)) > 0.2, why + ' tree trunk');
        for (const furniture of park.furniture)
          assert.ok(gap(bay.poly, furniture.at, furniture.at, furniture.radiusM * 2) > 0.16, why + ' existing furniture');
        for (const road of plan.streets) assert.ok(gap(bay.poly, road.a, road.b, road.width) > 0, why + ' roadway');
        for (const p of park.paths) if (p !== path)
          assert.ok(gap(bay.poly, p.a, p.b, p.widthM) > 0.37, why + ' adjacent path');
        for (const c of plan.cycling.paths) if (c.kind === 'track' || c.kind === 'crossing')
          assert.ok(gap(bay.poly, c.a, c.b, c.widthM) > 0.6, why + ' cycle surface');
        for (const at of [center(bay.poly), mix(bay.poly[0],bay.poly[1],0.5)]) {
          assert.equal(sample(at.x,at.z,0).material, 'sidewalk', why + ' missing pavement');
          assert.ok(grassMask.some(poly => inside(at, poly)), why + ' unmasked grass');
        }
        const used: P[][] = [];
        for (const item of bay.items) {
          ++fixturesChecked;
          assert.ok(solid.has(item.footprint), why + ' missing collision outline');
          assert.ok(fits(item.footprint, bay.poly, used, 0.08), why + ' fixture off pavement');
          used.push(item.footprint);
          for (const p of park.paths) assert.ok(gap(item.footprint,p.a,p.b,p.widthM) > 0.35, why + ' path obstruction');
          for (const c of plan.cycling.paths) assert.ok(gap(item.footprint,c.a,c.b,c.widthM) > 0.35, why + ' cycle obstruction');
        }
      }
    }
  }
}
assert.deepEqual([...seen].sort(), ['forecourt','promenade','side','sport']);
// The city sample has district parks. The same avenue-sized street at a
// pocket green must still get a compact local entrance.
for (const length of [85, 145]) {
  const edge = [{x:0,z:0},{x:length,z:0},{x:length,z:length},{x:0,z:length}];
  const block = {id:0, poly:edge, widths:[6,6,6,6]};
  const walk = inset(edge, 6 + sidewalkWidth(6) / 2);
  const links = walk.map((a,i) => ({ a, b:walk[(i+1)%walk.length], kind:'sidewalk' as const }));
  const streets = edge.map((a,i) => ({ a, b:edge[(i+1)%4], kind:'avenue' as const, width:12 }));
  const park = { ...generatePark(block, links, зерно(53)), blockId:0 };
  const detail = parkAvenues(park, [], streets);
  assert.equal(park.type, length === 85 ? 'pocket' : 'square');
  assert.equal(detail.entrances.length, 4);
  if (park.type === 'pocket') assert.ok(detail.entrances.every(e => e.kind === 'side'));
  else assert.ok(detail.entrances.some(e => e.kind === 'forecourt' && e.bays.length > 0));
}
console.log({plans:seeds.length, gates, bays, fixturesChecked, smallParkFixtures:2});
