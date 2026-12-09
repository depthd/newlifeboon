import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { inside, dist, mix, project } from '../src/city/moscow/geometry.ts';
import { elevation } from '../src/city/moscow/terrain.ts';
const fingerprints = new Set(),
  layouts = new Set();
for (const seed of [44, 70, 152, 1, 7, 21, 2026]) {
  const plan = generateDistrict('micro', seed, 'inland-upland', true, 'five-storey');
  const { renewal, views, accessType } = plan.kirov;
  assert.ok(plan.buildings.filter((b) => b.blockId === 4 && b.floors === 5).length >= 2);
  assert.ok(plan.buildings.filter((b) => b.series === 'five-storey-brick').every((b) => b.era === '1956-1970'));
  assert.ok(plan.cityId.includes('/five-storey/'));
  const links = plan.links.filter((l) => l.blockId === 4),
    drives = links.filter((l) => l.kind === 'drive');
  const nearDrive = (p) => Math.min(...drives.map((l) => dist(p, project(p, l.a, l.b))));
  for (const repair of renewal.repairs) for (const corner of repair.outline) assert.ok(nearDrive(corner) < 2.4);
  const blocked = obstacles(plan),
    key = (p) => [p.x, p.z].map((v) => v.toFixed(5)).join(',');
  const clear = (q, r) => !blocked(q, r, elevation(plan.site, q.x, q.z));
  const graph = new Map();
  for (const l of links)
    for (const [a, b] of [
      [l.a, l.b],
      [l.b, l.a],
    ]) {
      if (!graph.has(key(a))) graph.set(key(a), new Set());
      graph.get(key(a)).add(key(b));
    }
  const seen = new Set([key(plan.entries.find((e) => e.blockId === 4).at)]);
  for (const k of seen) for (const n of graph.get(k) ?? []) seen.add(n);
  for (const h of plan.buildings.filter((b) => b.blockId === 4 && b.kind === 'house'))
    for (const en of h.entrances) {
      assert.ok(seen.has(key(en.at)), h.id);
      assert.ok(
        clear({ x: en.at.x + en.outward.x * 0.85, z: en.at.z + en.outward.z * 0.85 }, 0.3),
        seed + ' apron ' + h.id,
      );
    }
  for (const l of drives)
    for (let d = 0; d <= dist(l.a, l.b); d += 0.6) assert.ok(clear(mix(l.a, l.b, d / dist(l.a, l.b)), 0.92));
  for (const p of [views.alley, views.playGate]) assert.ok(clear(p, 0.32));
  const play = plan.yards.find((y) => y.blockId === 4 && y.kind === 'play');
  const gate = links.find((l) => l.kind === 'foot' && inside(l.b, play.poly));
  assert.ok(gate && seen.has(key(gate.a)));
  for (let t = 0; t <= 1; t += 0.05) assert.ok(clear(mix(gate.a, gate.b, t), 0.3), 'play entry ' + seed);
  for (const ring of renewal.rings) {
    const gap = Math.min(
      ...links
        .filter((l) => l.kind === 'foot')
        .map((l) => dist(ring.at, project(ring.at, l.a, l.b)) - (l.widthM ?? 1.45) / 2),
    );
    assert.ok(gap >= ring.radius, 'ring on walking route');
  }
  const rel = renewal.rings.map((r) => Math.round((r.at.x - views.walk.x) * 10));
  fingerprints.add(JSON.stringify(rel));
  layouts.add(accessType);
  console.log(
    seed,
    accessType,
    'doors, play gate and drives clear;',
    renewal.rings.length,
    'rings,',
    renewal.repairs.length,
    'repairs',
  );
}
assert.equal(layouts.size, 3);
assert.ok(fingerprints.size >= 3);
