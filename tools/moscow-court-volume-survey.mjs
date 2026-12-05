// Run from either checkout to measure identical street lines before and after a change.
import assert from 'node:assert/strict';
import Clipper from 'clipper-lib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [root, output] = process.argv.slice(2);
if (!root || !output) throw Error('Pass a checkout and an output directory');
const from = (name) => import(pathToFileURL(resolve(root, 'src/city/moscow/', name + '.ts')));
const acceptance = (name) => import(pathToFileURL(resolve(root, 'tools/moscow-acceptance', name + '.mjs')));
const { arrivals } = await acceptance('arrivals');
const { walkKey, walkNetwork } = await acceptance('internals');
const { generateDistrict } = await from('district');
const { center, inside, dist, mix, inset, sidewalkWidth, project, area } = await from('geometry');
const seeds = [595722793, 4026347063, 992448573];
mkdirSync(output, { recursive: true });

for (const seed of seeds) {
  const p = generateDistrict('city', seed);
  const blocks = p.blocks.filter((b) => b.fabric === 'center' && b.use !== 'park');
  const filled = [],
    gaps = [],
    sides = [];
  const stock = p.buildings.filter((h) => blocks.some((b) => b.id === h.blockId));
  const historicLots = p.parking.filter((lot) => blocks.some((b) => b.id === lot.blockId));
  const floorCounts = {};
  for (const h of stock) floorCounts[h.floors] = (floorCounts[h.floors] ?? 0) + 1;
  const parts = Object.fromEntries(
    ['street-house', 'court-wing', 'service'].map((k) => [
      k,
      stock.filter((h) => h.historicPart === k).length,
    ]),
  );
  const grossFloorM2 = stock.reduce((sum, h) => sum + area(h.poly) * h.floors, 0);
  let built = 0,
    land = 0;
  for (const b of blocks) {
    const houses = p.buildings.filter((h) => h.blockId === b.id);
    land += area(b.poly);
    built += houses.reduce((s, h) => s + area(h.poly), 0);
    const inner = inset(
      b.poly,
      b.widths.map((w) => w + sidewalkWidth(w)),
    );
    const walls = houses.flatMap((h) => h.poly.map((v, i) => [v, h.poly[(i + 1) % h.poly.length]]));
    for (const [i, a] of b.poly.entries()) {
      const z = b.poly[(i + 1) % b.poly.length],
        length = dist(a, z),
        ux = (z.x - a.x) / length,
        uz = (z.z - a.z) / length;
      const back = b.widths[i] + sidewalkWidth(b.widths[i]);
      const origin = (t) => ({ x: a.x + ux * t - uz * back, z: a.z + uz * t + ux * back });
      const local = (q) => ({
        s: (q.x - a.x) * ux + (q.z - a.z) * uz,
        d: -(q.x - a.x) * uz + (q.z - a.z) * ux - back,
      });
      const spans = [];
      for (const [v, w] of walls) {
        const c = local(v),
          d = local(w);
        if (Math.max(c.d, d.d) < -0.01 || Math.min(c.d, d.d) > 6) continue;
        const cut = (t) => Math.max(0, Math.min(1, t));
        const first = Math.abs(d.d - c.d) < 1e-8 ? 0 : cut((-0.01 - c.d) / (d.d - c.d));
        const last = Math.abs(d.d - c.d) < 1e-8 ? 1 : cut((6 - c.d) / (d.d - c.d));
        const bounds = [c.s + first * (d.s - c.s), c.s + last * (d.s - c.s)].sort((u, v) => u - v);
        spans.push(bounds);
      }
      const n = Math.ceil(length),
        step = length / n;
      let start = 0,
        prev = null;
      function flush(end) {
        if (prev === null) return;
        (prev ? filled : gaps).push({
          block: b.id,
          side: i,
          at: origin(start * step),
          fromM: +(start * step).toFixed(2),
          lengthM: +((end - start) * step).toFixed(2),
        });
      }
      for (let j = 0; j < n; j++) {
        const s = (j + 0.5) * step,
          q = origin(s);
        const valid = inside({ x: q.x - 0.03 * uz, z: q.z + 0.03 * ux }, inner);
        const state = valid ? spans.some(([lo, hi]) => s >= lo && s <= hi) : null;
        if (state !== prev) {
          flush(j);
          start = j;
          prev = state;
        }
      }
      flush(n);
      sides.push({ block: b.id, side: i, a, b: z });
    }
  }
  if (process.argv.includes('--blocks')) {
    const metres = (runs, id) => runs.filter((r) => r.block === id).reduce((sum, r) => sum + r.lengthM, 0);
    const rows = blocks.map((b) => {
      const houses = stock.filter((h) => h.blockId === b.id);
      // Clip the union to the street axes, as in the independent OSM survey.
      const ring = (poly) => poly.map((q) => ({ X: Math.round(q.x * 10000), Y: Math.round(q.z * 10000) }));
      const clip = new Clipper.Clipper();
      clip.AddPaths(
        houses.map((h) => ring(h.poly)),
        Clipper.PolyType.ptSubject,
        true,
      );
      clip.AddPath(ring(b.poly), Clipper.PolyType.ptClip, true);
      const polygons = [];
      clip.Execute(
        Clipper.ClipType.ctIntersection,
        polygons,
        Clipper.PolyFillType.pftNonZero,
        Clipper.PolyFillType.pftNonZero,
      );
      const built = Math.abs(polygons.reduce((n, p) => n + Clipper.Clipper.Area(p), 0)) / 1e8;
      const sum = houses.reduce((n, h) => n + area(h.poly), 0);
      assert.ok(Math.abs(built - sum) < 0.1, 'Overlapping or off-parcel footprints in block ' + b.id);
      const front = metres(filled, b.id);
      return {
        id: b.id,
        outline: b.poly,
        land: area(b.poly),
        built,
        front,
        eligible: front + metres(gaps, b.id),
        houses: houses.map(({ poly }) => ({ poly })),
        drives: p.links.filter((l) => l.blockId === b.id && l.kind === 'drive').map(({ a, b }) => [a, b]),
        yards: p.yards.filter((y) => y.blockId === b.id).map((y) => y.poly),
        parking: historicLots
          .filter((lot) => lot.blockId === b.id)
          .flatMap((lot) => lot.spaces.map((s) => s.poly)),
      };
    });
    writeFileSync(join(output, seed + '-blocks.json'), JSON.stringify({ seed, rows }));
  }
  const eligible = blocks.filter((b) => p.buildings.some((h) => h.blockId === b.id && h.kind === 'house'));
  const core = { x: p.site.ageCenterX, z: p.site.ageCenterZ };
  const b = eligible.sort(
    (a, b) => dist(center(a.poly), core) - dist(center(b.poly), core) || a.id - b.id,
  )[0];
  const side = sides
    .filter((s) => s.block === b.id)
    .sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b) || a.side - b.side)[0];
  const a = side.a,
    z = side.b,
    length = dist(a, z),
    u = { x: (z.x - a.x) / length, z: (z.z - a.z) / length };
  const near = mix(a, z, 0.27);
  const street = p.streets
    .map((s, i) => ({ s, i, d: dist(near, project(near, s.a, s.b)) }))
    .sort((a, b) => a.d - b.d)[0];
  if (street.d > 0.01) throw Error('Missing street at chosen block');
  const forward = (street.s.b.x - street.s.a.x) * u.x + (street.s.b.z - street.s.a.z) * u.z > 0;
  const half = b.widths[side.side],
    foot = mix(a, z, 0.47),
    walk = half + sidewalkWidth(half) * 0.5;
  const eye = { x: foot.x + u.z * walk, z: foot.z - u.x * walk };
  const target = mix(a, z, 0.58);
  target.x -= u.z * (half + sidewalkWidth(half) + 8);
  target.z += u.x * (half + sidewalkWidth(half) + 8);
  const camera = {
    block: b.id,
    side: side.side,
    street: street.i,
    along: dist(street.s.a, near) / dist(street.s.a, street.s.b),
    direction: forward ? 1 : -1,
    eye: { ...eye, yaw: Math.atan2(target.z - eye.z, target.x - eye.x) },
    target,
  };
  function lengths(rows) {
    const v = rows.map((r) => r.lengthM).sort((a, b) => a - b);
    return {
      runs: v.length,
      metres: Math.round(v.reduce((a, b) => a + b, 0)),
      p50: v[Math.floor(v.length * 0.5)],
      p90: v[Math.floor(v.length * 0.9)],
      over20: v.filter((n) => n >= 20).length,
    };
  }
  const houses = p.buildings.filter((h) => h.blockId === b.id);
  const checks = { doors: 0, openServiceArrivals: 0, openHouses: 0, parkingPolygons: 0, gardens: 0 };
  const examples = [];
  if (process.argv.includes('--verify')) {
    const { graph } = walkNetwork(p.streets, p.links);
    const start = p.links.find((l) => l.kind === 'sidewalk').a;
    const seen = new Set([walkKey(start)]);
    for (const n of seen) for (const e of graph.get(n) ?? []) seen.add(e.id);
    const services = [];
    for (const h of stock) {
      for (const d of h.entrances) {
        assert.ok(seen.has(walkKey(d.at)), h.id + ' disconnected');
        assert.ok(
          d.linkIndex !== null &&
            dist(d.at, project(d.at, p.links[d.linkIndex].a, p.links[d.linkIndex].b)) < 0.05,
          h.id,
        );
        checks.doors++;
        if (h.kind === 'service') {
          assert.equal(d.kind, 'secondary');
          assert.ok(!p.venues.some((v) => v.buildingId === h.id), h.id);
          services.push({ kind: 'service', id: h.id, buildingId: h.id, doorIndex: d.doorIndex, at: d.at });
        }
      }
      if (h.historicPart && !examples.some((v) => v.part === h.historicPart)) {
        const d = h.entrances[0],
          address = p.addresses.buildings[h.id];
        examples.push({
          id: h.id,
          part: h.historicPart,
          floors: h.floors,
          era: h.era,
          at: d.at,
          address: p.addresses.names[address.streetId] + ', ' + address.number,
          routeLink: d.linkIndex,
        });
      }
    }
    const check = (name, passed, details) => {
      assert.ok(passed, seed + ' ' + name + ' ' + JSON.stringify(details));
      if (name === 'arrival_service') checks.openServiceArrivals++;
      if (name === 'arrival_home') checks.openHouses++;
    };
    arrivals({ ...p, places: [...p.places, ...services] }, { check, metrics: {} });
    function overlaps(a, b) {
      const xy = (q) => ({ X: Math.round(q.x * 1000), Y: Math.round(q.z * 1000) });
      const clip = new Clipper.Clipper();
      clip.AddPath(a.map(xy), Clipper.PolyType.ptSubject, true);
      clip.AddPath(b.map(xy), Clipper.PolyType.ptClip, true);
      const out = [];
      clip.Execute(Clipper.ClipType.ctIntersection, out);
      return out.some((r) => Math.abs(Clipper.Clipper.Area(r)) > 2e4);
    }
    for (const b of blocks) {
      const buildings = stock.filter((h) => h.blockId === b.id);
      for (const lot of p.parking.filter((l) => l.blockId === b.id)) {
        for (const poly of [lot.connection.poly, lot.aisle, ...lot.spaces.map((s) => s.poly)]) {
          assert.ok(
            !buildings.some((h) => overlaps(h.poly, poly)),
            'Parking overlaps house in block ' + b.id,
          );
          checks.parkingPolygons++;
        }
      }
      for (const y of p.yards.filter((y) => y.blockId === b.id)) {
        assert.ok(!buildings.some((h) => overlaps(h.poly, y.poly)), 'Yard overlaps house in block ' + b.id);
        checks.gardens++;
      }
    }
  }
  const sample = {
    seed,
    camera,
    checks,
    examples,
    metrics: {
      blocks: blocks.length,
      frontage: lengths(filled),
      gaps: lengths(gaps),
      coverage: built / land,
      houses: stock.length,
      floorCounts,
      parkingLots: historicLots.length,
      parkingSpaces: historicLots.reduce((n, lot) => n + lot.spaces.length, 0),
      footprintM2: Math.round(built),
      landM2: Math.round(land),
      grossFloorM2: Math.round(grossFloorM2),
      parts,
      partyPairs: stock.filter((h) => h.partyNeighbour).length / 2,
    },
    gaps,
    filled,
    plan: {
      outline: b.poly,
      houses: houses.map((h) => ({
        id: h.id,
        kind: h.kind,
        part: h.historicPart,
        poly: h.poly,
        floors: h.floors,
        height: h.heightM,
        era: h.era,
        doors: h.entrances.map((d) => ({ at: d.at, link: d.linkIndex, kind: d.kind })),
      })),
      yards: p.yards.filter((y) => y.blockId === b.id),
      paths: p.links.filter((l) => l.blockId === b.id),
      parking: p.parking.filter((l) => l.blockId === b.id).flatMap((l) => l.spaces.map((s) => s.poly)),
    },
  };
  writeFileSync(join(output, seed + '.json'), JSON.stringify(sample) + '\n');
  console.log(seed, b.id, JSON.stringify(sample.metrics));
}
