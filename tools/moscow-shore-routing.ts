import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, mix, project } from '../src/city/moscow/geometry.ts';
import { isShoreWalkLink, shoreWalkLinks } from '../src/city/moscow/shore-routing.ts';
import { publicJourney, type ConnectedTransit } from '../src/city/moscow/transit.ts';
import type { WaterfrontPath } from '../src/city/moscow/waterfront.ts';

// At one x,z an upper path endpoint is directly over the middle of the lower path.
// Neither an explicit high endpoint nor an unqualified map click may join the decks.
function overlappingLevels(transit: ConnectedTransit) {
  const lower = [{ x: -10, z: 0, y: 0 }, { x: 10, z: 0, y: 0 }];
  const upper = [{ x: 0, z: 0, y: 5 }, { x: 0, z: 10, y: 5 }];
  const paths: WaterfrontPath[] = [lower, upper].map((points, i) => ({
    id: 'walk-' + i, from: 'start-' + i, to: 'end-' + i, kind: 'walk', widthM: 2, twoWay: true, points,
  }));
  const edges = shoreWalkLinks({ paths, crossings: [] }, []);
  const walk = (a: { x: number; z: number; y?: number }, b: typeof a) =>
    publicJourney(transit, edges, a, b, { walkOnly: true });
  assert.equal(walk(lower[0], upper[1]), null);
  const below = { x: 0, z: 0, y: 0 };
  assert.equal(walk(upper[0], below), null);
  assert.equal(walk(below, lower[1])?.distanceM, 10);
  assert.equal(walk(upper[0], upper[1])?.distanceM, 10);
  assert.equal(walk({ x: 0, z: 0 }, upper[1]), null);
}

for (const seed of [44, 6, 1]) {
  const p = generateDistrict('city', seed);
  const w = p.shore!;
  const foot = p.links.filter(isShoreWalkLink);
  const firstShore = p.links.indexOf(foot[0]);
  assert.ok(firstShore > 0 && p.links.length === firstShore + foot.length);
  const city = p.links.slice(0, firstShore);
  const door = p.buildings.find(b => b.id === 'm42-2')!.entrances[0];
  assert.equal(door.kind, 'stairwell');
  for (const b of p.buildings) for (const e of b.entrances) {
    assert.ok(e.linkIndex !== null && e.linkIndex < firstShore);
    const l = city[e.linkIndex];
    assert.ok(dist(e.at, project(e.at, l.a, l.b)) < 0.05);
  }
  for (const zebra of p.crossings) {
    const l = city[zebra.linkIndex];
    assert.equal(l.kind, 'crossing');
    for (const curb of zebra.curbs) assert.ok(dist(curb, project(curb, l.a, l.b)) < 0.01);
  }

  const paths = w.paths.filter(path => path.kind === 'walk');
  // The walkable far-bank loop is surveyed with the fringe and joins the same route graph.
  const expectedFootways = paths.map(({ id, points }) => ({ id, points }));
  if (p.fringe && p.fringe.trail.length > 1)
    expectedFootways.push({ id: 'woodland-loop', points: p.fringe.trail });
  assert.equal(foot.length, expectedFootways.reduce((sum, path) => sum + path.points.length - 1, 0));
  for (const path of expectedFootways) {
    const edges = foot.filter(l => l.shorePathId === path.id);
    assert.equal(edges.length, path.points.length - 1);
    const crossing = w.crossings.some(c => c.pathId === path.id);
    for (const [i, edge] of edges.entries()) {
      assert.equal(edge.kind, crossing ? 'crossing' : 'foot');
      for (const [a, b] of [[edge.a, path.points[i]], [edge.b, path.points[i + 1]]]) {
        assert.ok(dist(a, b) < 1e-8 && a.y === b.y);
      }
    }
  }

  const lookup = (id: string) => paths.find(path => path.id === id)!;
  const landing = lookup('walk-city-sidewalk').points.at(-1)!;
  assert.ok(city.some(l => l.kind === 'sidewalk' && dist(landing, project(landing, l.a, l.b)) < 0.0001));
  const promenade = lookup('walk-bank-1').points[1];
  const targets = [promenade, lookup('walk-lower-terrace').points[4]];
  if (seed !== 44) {
    const far = lookup('far-walk-east').points;
    targets.push({ ...mix(far[far.length - 2], far.at(-1)!, 0.4), y: far.at(-1)!.y });
  }
  const severed = p.links.filter(l => !('shorePathId' in l && l.shorePathId === 'walk-city-cross'));
  for (const target of targets) {
    assert.ok(dist(door.at, target) > 800);
    const there = publicJourney(p.transit, p.links, door.at, target, { walkOnly: true });
    const back = publicJourney(p.transit, p.links, target, door.at, { walkOnly: true });
    assert.ok(there && back, 'Нет обратимого пути от двери на берег, зерно ' + seed);
    assert.ok(Math.abs(there.walkM - back.walkM) < 0.001);
    for (const trip of [there, back]) {
      assert.equal(trip.legs.length, 1);
      const leg = trip.legs[0];
      assert.equal(leg.kind, 'walk');
      const shoreEnd = trip === there ? leg.to : leg.from;
      assert.ok(shoreEnd.y !== undefined && Math.abs(shoreEnd.y - target.y) < 0.001);
      assert.ok(dist(leg.from, trip === there ? door.at : target) < 0.0001);
      assert.ok(dist(leg.to, trip === there ? target : door.at) < 0.0001);
      assert.ok(leg.polyline.some(v => dist(v, landing) < 0.0001), 'Маршрут обошёл вход с тротуара');
    }
    assert.equal(publicJourney(p.transit, severed, door.at, target, { walkOnly: true }), null);
    if (target === promenade) console.log(seed, 'm42-2, дверь 0 → walk-bank-1 и обратно:', there.walkM.toFixed(1), 'м в сторону');
  }
  if (seed === 44) {
    const withRide = publicJourney(p.transit, p.links, door.at, promenade, { requireTransit: true });
    assert.ok(withRide?.legs.some(l => l.kind === 'ride') && withRide.legs.at(-1)?.kind === 'walk');
    overlappingLevels(p.transit);
  } else {
    const noDeck = p.links.filter(l => !('shorePathId' in l && l.shorePathId === 'walk-bridge'));
    assert.equal(publicJourney(p.transit, noDeck, door.at, targets.at(-1)!, { walkOnly: true }), null);
  }
}
