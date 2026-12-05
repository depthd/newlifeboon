import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist } from '../src/city/moscow/geometry.ts';
import { cycleNetwork } from '../src/city/moscow/cycling.ts';
import { transitWayfinding } from '../src/city/moscow/transit-wayfinding.ts';
import { transportMarkings } from '../src/city/moscow/transport-markings.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { зерно } from '../src/city/plan.ts';

for (const seed of [6, 42, 44]) {
  const p = generateDistrict('city', seed), t = p.transit;
  const guide = transitWayfinding(t);
  const byId = new Map(t.portals.map(q => [q.id, q]));
  const paths = t.transfers.flatMap(x => x.paths);
  const exits = t.portals.filter(q => q.kind === 'metro-entrance');
  const stops = new Set<string>();
  for (const exit of exits) {
    const directory = guide.get(exit.siteId)!;
    const indexes = new Set<string>();
    for (const platform of directory.platforms) {
      assert.match(platform.index, new RegExp('^' + directory.exit + '[A-Z]+$'));
      assert.ok(!indexes.has(platform.index) && !stops.has(platform.siteId));
      indexes.add(platform.index);
      stops.add(platform.siteId);
      assert.deepEqual(guide.get(platform.siteId)!.platforms, [platform]);
      const walks = paths.filter(w =>
        (w.fromPortalId === exit.id && byId.get(w.toPortalId)!.siteId === platform.siteId) ||
        (w.toPortalId === exit.id && byId.get(w.fromPortalId)!.siteId === platform.siteId));
      assert.ok(walks.length);
      assert.equal(platform.distanceM, Math.min(...walks.map(w => w.distanceM)));
      const walk = walks.find(w => w.distanceM === platform.distanceM)!;
      const length = walk.polyline.slice(1).reduce((sum, at, i) => sum + dist(at, walk.polyline[i]), 0);
      assert.ok(Math.abs(platform.distanceM - length) < 0.001);
    }
    const to = p.cycling.destinations.findIndex(d => d.portalId === exit.id);
    assert.ok(to >= 0 && p.cycling.routes.some(r => r.to === to), 'Нет маршрута к выходу метро');
    assert.ok(dist(p.cycling.destinations[to].at, exit.at) < 0.001);
  }
  assert.ok(stops.size > 1, 'Нужны действительные пересадки в нескольких павильонах');
  for (const r of t.runs.filter(r => t.lines.find(l => l.id === r.lineId)!.kind === 'bus')) {
    const code = t.lines.find(l => l.id === r.lineId)!.code;
    r.calls.forEach((c, i) => {
      const expected = t.places.find(p => p.id === r.calls[i + 1]?.placeId)?.name;
      assert.ok(guide.get(byId.get(c.portalIds[0])!.siteId)!.services.some(s => s.code === code && s.next === expected));
    });
  }
  // With the foot transfers removed, being close in plan cannot produce a platform index.
  assert.ok([...transitWayfinding({ ...t, transfers: [] }).values()].every(g => !g.platforms.length));
  const detached = { ...exits[0], at: { x: -30000, z: -30000 } };
  const cycles = cycleNetwork(p.blocks, p.streets, p.parks, p.links, p.shore?.bikeParkAnchor ?? null,
    зерно(seed ^ 0x68bb), [detached]);
  assert.ok(!cycles.destinations.some(d => d.portalId), 'Веломаршрут перескочил на оторванный выход');
  console.log('Город', seed, 'выходов', exits.length, 'площадок с индексом', stops.size);
}

// A bicycle deck passes over another asphalt roadway. Ink follows the deck,
// while a zebra with the same plan footprint must stay free of bicycle symbols.
const plan = generateDistrict('city', 6);
assert.ok(plan.shore);
const a = { x: 0, z: 0, y: 8 }, b = { x: 24, z: 0, y: 8 };
const deck = { ...plan.shore.paths.find(p => p.kind === 'bike')!, id: 'cycle-deck',
  kind: 'bike' as const, widthM: 3.2, points: [a, b], deckDepthM: 0.7 };
const surfaces = new Surfaces(() => 0);
for (const y of [0, 8]) {
  surfaces.polygon([{ x: -2, z: -4 }, { x: 26, z: -4 }, { x: 26, z: 4 }, { x: -2, z: 4 }], () => y, '#888888', 'asphalt');
}
const empty = { ...plan, destinations: { ...plan.destinations, signs: [] }, cycling: { ...plan.cycling, paths: [] } };
const shore = { ...plan.shore, paths: [deck], crossings: [] };
const symbols = transportMarkings({ ...empty, shore }, surfaces);
assert.equal(symbols.children.length, 1);
const patch = symbols.children[0];
assert.ok(patch instanceof THREE.Mesh);
const vertices = patch.geometry.getAttribute('position');
assert.equal(vertices.count, 8, 'Для двух направлений нужны два отпечатка');
for (let i = 0; i < vertices.count; i++) assert.ok(Math.abs(vertices.getY(i) - 8.012) < 1e-5,
  'Разметка сорвалась на нижнюю дорогу');
const crossing = transportMarkings({ ...empty, shore: { ...shore,
  crossings: [{ ...plan.shore.crossings[0], pathId: deck.id }] } }, surfaces);
assert.equal(crossing.children.length, 0, 'Разметка велодорожки попала на переход');
