import assert from 'node:assert/strict';
import { generateDistrict, type District } from '../src/city/moscow/district.ts';
import { busBerths } from '../src/city/moscow/bus-platforms.ts';
import { dist, mix, project, segmentDistance, sidewalkWidth, type P } from '../src/city/moscow/geometry.ts';
import type { Link } from '../src/city/moscow/access.ts';
import { junctionLimits } from '../src/city/moscow/street-surface.ts';
import { elevation } from '../src/city/moscow/terrain.ts';
import { connectTransit, publicJourney, type TransitBlueprint } from '../src/city/moscow/transit.ts';

function checkService(plan: District) {
  const transit = plan.transit, limits = junctionLimits(plan.streets);
  const lines = transit.lines.filter((l) => l.kind === 'bus');
  assert.ok(lines.length > 0);
  assert.deepEqual(transit.issues.filter((i) => i.reason !== 'missing-entrance'), []);

  for (const line of lines) {
    const out = transit.runs.find((r) => r.lineId === line.id && r.direction === 1)!;
    const back = transit.runs.find((r) => r.lineId === line.id && r.direction === -1)!;
    assert.deepEqual(out.calls.map((c) => c.placeId), line.placeIds);
    assert.deepEqual(back.calls.map((c) => c.placeId), line.placeIds.slice().reverse());
    for (const run of [out, back]) {
      assert.ok(run.calls.length >= 2);
      for (const [i, call] of run.calls.entries()) {
        assert.equal(call.portalIds.length, 1);
        assert.ok(i === 0 || call.chainageM > run.calls[i - 1].chainageM);
        const portal = transit.portals.find((p) => p.id === call.portalIds[0])!;
        assert.equal(portal.direction, run.direction);
        assert.equal(portal.placeId, call.placeId);
        const platform = portal.platform!;
        const road = plan.streets[platform.streetIndex], half = road.width / 2;
        assert.ok(line.streetIndices.includes(platform.streetIndex));
        assert.ok(Math.abs(dist(platform.a, platform.b) - 16) < 0.001);
        assert.ok(plan.links.some((l) => l.blockId === portal.blockIndex && l.kind === 'sidewalk' &&
          Math.min(dist(portal.at, l.a), dist(portal.at, l.b)) < 0.00001),
        'Площадка должна быть вершиной тротуарной сети, доступной маршрутизатору');
        const right = { x: -portal.heading.z, z: portal.heading.x };
        const lateral = (p: P) => {
          const foot = project(p, road.a, road.b);
          return (p.x - foot.x) * right.x + (p.z - foot.z) * right.z;
        };
        assert.ok(Math.abs(lateral(portal.at) - half - sidewalkWidth(half) / 2) < 0.1);
        assert.ok(Math.abs(lateral(call.at) - half + 1.75) < 0.001);
        for (const p of [platform.a, platform.b]) {
          assert.ok(Math.abs(lateral(p) - half) < 0.001);
          const foot = project(p, road.a, road.b), reach = limits[platform.streetIndex];
          assert.ok(dist(foot, road.a) >= reach[0] + 3 - 0.001 && dist(foot, road.b) >= reach[1] + 3 - 0.001);
        }
        for (let j = 0; j < 4; j++) {
          const a = mix(platform.a, platform.b, j / 4), b = mix(platform.a, platform.b, (j + 1) / 4);
          assert.ok(Math.abs(elevation(plan.site, a.x, a.z) - elevation(plan.site, b.x, b.z)) <= 0.160001);
        }
        for (const cross of plan.crossings.filter((c) => c.streetIndex === platform.streetIndex)) {
          const distance = (p: P) => (p.x - cross.at.x) * portal.heading.x + (p.z - cross.at.z) * portal.heading.z;
          assert.ok(distance(platform.b) <= -cross.width / 2 - 15 + 0.001 ||
            distance(platform.a) >= cross.width / 2 + 5 - 0.001);
        }
      }
    }
  }
  return lines.reduce((n, l) => n + l.placeIds.length, 0);
}

for (const [mode, seed] of [
  ['city', 3475202427], ['city', 6], ['city', 42], ['city', 44], ['city', 123],
  ['center', 3475202427], ['micro', 42], ['estate', 44],
] as const) {
  const plan = generateDistrict(mode, seed);
  const count = checkService(plan);
  if (mode === 'city' && seed === 3475202427) {
    const transit = plan.transit;
    const stop = transit.places.find((p) => p.lineId === 'bus-2' && p.name === 'Малая аллея')!;
    assert.equal(stop.id, 'bus-2-5');
    const portals = transit.portals.filter((p) => p.placeId === stop.id);
    assert.deepEqual(portals.map((p) => p.direction).sort(), [-1, 1]);
    const forward = portals.find((p) => p.direction === 1)!;
    const platform = forward.platform!;
    // The serviced drive now stays behind the boulevard sidewalk; the curb at
    // the stop is free here. Test the occupied-curb fallback explicitly below.
    assert.ok(dist(stop.at, project(forward.at, platform.a, platform.b)) < 36, 'Доступна ближняя площадка');
    assert.ok(dist(stop.at, mix(platform.a, platform.b, 0.5)) < 100);
    const drives = plan.links.filter((l) => l.blockId === forward.blockIndex && l.kind === 'drive');
    assert.ok(drives.length && Math.min(...drives.map((l) => segmentDistance(platform.a, platform.b, l.a, l.b))) >= 9.99);
    const walk = publicJourney(transit, plan.links, portals[0].at, portals[1].at, { walkOnly: true });
    assert.ok(walk && walk.distanceM < 300, 'Между направлениями нужен путь по настоящему переходу');
    for (const portal of portals) {
      const run = transit.runs.find((r) => r.lineId === 'bus-2' && r.direction === portal.direction)!;
      const next = run.calls[run.calls.findIndex((c) => c.placeId === stop.id) + 1];
      const goal = transit.portals.find((p) => p.id === next.portalIds[0])!;
      const route = publicJourney({ ...transit, runs: [run] }, plan.links, portal.at, goal.at, { requireTransit: true });
      assert.equal(route?.legs.find((l) => l.kind === 'board')?.portalId, portal.id);
      assert.equal(route?.waitSeconds, 270);
    }
    console.log('м36 · Малая аллея: две площадки, пешком между ними', Math.round(walk.distanceM), 'м.');
  }
  if (mode === 'center' && seed === 3475202427) {
    const stop = plan.transit.places.find((p) => p.id === 'bus-1-0')!;
    const line = plan.transit.lines.find((l) => l.id === stop.lineId)!;
    const stops = plan.transit.portals.filter((p) => p.placeId === stop.id);
    assert.equal(stops.length, 2);
    for (const p of stops) assert.equal(p.platform?.streetIndex, line.streetIndices[stop.segment]);
  }
  console.log(mode, seed, count, 'парных остановок');
}

// The named intermediate stop has space in just one direction. The public
// schedule and portal set must both omit it, while retaining the two good pairs.
const at = (x: number, z = 0): P => ({ x, z });
const street = { a: at(0), b: at(1100), width: 7.16, kind: 'street' as const };
const sites = [145, 550, 940];
const line = {
  id: 'bus', name: 'Проверка', code: '1', color: '#000', kind: 'bus' as const,
  headwaySeconds: 600, speedMps: 6, continuesBeyond: [false, false] as [boolean, boolean],
  polyline: [street.a, street.b], streetIndices: [0], placeIds: ['west', 'middle', 'east'],
};
const blueprint: TransitBlueprint = {
  streets: [street], lines: [line], blockIds: [1, 2], transfers: [], catchments: [],
  places: line.placeIds.map((id, i) => ({
    id, name: id, lineId: line.id, kind: 'bus', at: at(sites[i]), chainageM: sites[i], segment: 0,
  })),
};
const side = street.width / 2 + sidewalkWidth(street.width / 2) / 2;
const walkLink = (a: number, b: number, side: number): Link => ({ a: at(a, side), b: at(b, side), kind: 'sidewalk' });
const probe = connectTransit(blueprint, [
  [walkLink(0, 280, side), walkLink(546, 554, side), walkLink(820, 1100, side)],
  [walkLink(0, 1100, -side)],
], [wireCrossing(200), wireCrossing(900)]);
function wireCrossing(x: number): Link {
  return { a: at(x, side), b: at(x, -side), kind: 'crossing' };
}
assert.deepEqual(probe.issues.map(({ placeId, direction, reason }) => [placeId, direction, reason]),
  [['middle', 1, 'no-boarding-area']]);
assert.deepEqual(probe.places.map((p) => p.id), ['west', 'east']);
assert.ok(probe.portals.every((p) => p.placeId !== 'middle'));
assert.deepEqual(probe.runs.map((r) => r.calls.map((c) => c.placeId)), [['west', 'east'], ['east', 'west']]);

// Two-way service must still find a far-side berth when several real driveway
// mouths occupy the preferred curb. The opposing curb is available at the stop.
const mouths: Link[] = [520, 550, 580].map((x) => ({ a: at(x, 0), b: at(x, 12), kind: 'drive' }));
const remote = connectTransit(blueprint, [
  [walkLink(0, 1100, side), ...mouths], [walkLink(0, 1100, -side)],
], [wireCrossing(200), wireCrossing(475), wireCrossing(625), wireCrossing(900)]);
const middle = remote.portals.filter((p) => p.placeId === 'middle');
assert.deepEqual(middle.map((p) => p.direction).sort(), [-1, 1]);
const far = middle.find((p) => p.direction === 1)!.platform!;
const near = middle.find((p) => p.direction === -1)!.platform!;
const location = at(550);
const farOffset = dist(location, mix(far.a, far.b, 0.5));
assert.ok(farOffset > 36 && farOffset < 100);
assert.ok(dist(location, mix(near.a, near.b, 0.5)) < 36);
assert.ok(mouths.every((d) => segmentDistance(far.a, far.b, d.a, d.b) >= 9.99));
assert.deepEqual(remote.runs.map((r) => r.calls.map((c) => c.placeId)),
  [['west', 'middle', 'east'], ['east', 'middle', 'west']]);

// Curb geometry alone cannot join two sidewalks across an inaccessible road.
const disconnected = connectTransit(blueprint, [
  [walkLink(0, 1100, side)], [walkLink(0, 1100, -side)],
]);
assert.equal(disconnected.runs.length, 0);
assert.ok(disconnected.issues.every((i) => i.reason === 'unpaired-platform'));

// With a 5.5% grade through the first block, both berths move to the
// adjoining level block. Keep the relocation check independent of zoning.
const axis = [at(0), at(110), at(400)];
const berths = busBerths({ axis, streetIndices: [0, 1], cum: [0, 110, 400] }, {
  roads: [{ ...street, b: axis[1] }, { ...street, a: axis[1], b: axis[2] }],
  sidewalks: [side, -side].map((offset, blockIndex) => {
    const link = walkLink(0, 400, offset);
    return { link, members: [link], blockIndex };
  }),
  drives: [[], []], crossings: [], installed: [], walkComponent: () => 'crossing',
}, { limits: [[0, 0], [0, 0]], ground: p => Math.min(p.x, 110) * 0.055 });
assert.deepEqual(berths(85, -200, 400).pair?.map(b => b.platform.streetIndex), [1, 1]);
