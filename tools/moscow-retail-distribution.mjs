import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { walkingCatchment } from '../src/city/moscow/transit.ts';
import { area, center, dist } from '../src/city/moscow/geometry.ts';

// An unmodified reference checkout can supply the city and its own route planner.
const source = process.env.MOSCOW_RETAIL_BASE
  ? pathToFileURL(resolve(process.env.MOSCOW_RETAIL_BASE, 'src/city/moscow') + '/')
  : new URL('../src/city/moscow/', import.meta.url);
const { generateDistrict } = await import(new URL('district.ts', source));
const { publicJourney } = await import(new URL('transit.ts', source));

const auditDoors = process.argv.includes('--doors');
const doorSuites = auditDoors
  ? await Promise.all([
      import('./moscow-acceptance/arrivals.mjs'),
      import(new URL('interior-target.ts', source)),
      import(new URL('interiors.ts', source)),
    ])
  : undefined;
const fixed = [44, 2354163086, 3222181716, 616422570, 306050186, 3974987321];
// First 32 bits of SHA256("moscow-retail-holdout/" + i), i=0..5.
const independent = fixed.map((_, i) =>
  createHash('sha256')
    .update('moscow-retail-holdout/' + i)
    .digest()
    .readUInt32BE(),
);
for (const [sample, seeds] of Object.entries({ fixed, independent })) {
  const count = {
    sample,
    seeds,
    shells: 0,
    shops: 0,
    malls: 0,
    mallNear: 0,
    maxMallDistance: 0,
    orphanSigns: 0,
    near: [0, 0],
    other: [0, 0],
    thin: [0, 0],
    dense: [0, 0],
    fabrics: {},
    distancesToFood: [],
    doorWalksToFood: [],
    routedWalks: [],
  };
  for (const seed of seeds) {
    const p = generateDistrict('city', seed);
    if (doorSuites) {
      const [{ arrivals }, { interiorTarget }, { residentialInterior }] = doorSuites;
      count.clearArrivals ??= 0;
      count.mixedStairwells ??= 0;
      arrivals(p, {
        metrics: {},
        check(key, passed, details) {
          if (key !== 'arrival_retail') return;
          assert.ok(passed, JSON.stringify({ seed, ...details }));
          count.clearArrivals++;
        },
      });
      const mixed = new Set(p.venues.map((v) => v.buildingId));
      for (const b of p.buildings.filter((b) => b.kind === 'house' && mixed.has(b.id))) {
        for (const door of b.entrances.filter((e) => e.kind === 'stairwell')) {
          const t = interiorTarget(b, door.doorIndex, seed, p.venues);
          const ground = residentialInterior(t.building, t.housingClass, () => 0.5, t.doorIndex, 1);
          assert.ok(ground.status !== 'unavailable' && ground.apartmentCountInSection > 0, seed + ' ' + b.id);
          count.mixedStairwells++;
        }
      }
    }
    const nodes = p.junctions.filter(
      (j) => j.approaches.length >= 3 && j.approaches.some((a) => p.streets[a.streetIndex].kind === 'avenue'),
    );
    const metro = p.transit.portals.filter((t) => t.kind === 'metro-entrance');
    const bus = p.transit.portals.filter((t) => t.kind === 'bus-stop');
    const distance = (at, points) => Math.min(...points.map((t) => dist(at, t.at)));
    const near = (at) => distance(at, metro) <= 220 || distance(at, bus) <= 90 || distance(at, nodes) <= 100;
    const floorArea = p.blocks.map(() => 0);
    for (const b of p.buildings.filter((b) => b.kind === 'house'))
      floorArea[b.blockId] += (b.sections ?? [b]).reduce((sum, s) => sum + area(s.poly) * s.floors, 0);
    if (!process.argv.includes('--report-only')) {
      const malls = p.venues.filter((v) => v.kind === 'market');
      for (const [i, mall] of malls.entries()) {
        assert.ok(mall.depth >= 11 && mall.right - mall.left >= 13, mall.id);
        assert.ok(
          malls.slice(i + 1).every((other) => dist(mall.origin, other.origin) >= 570),
          mall.id,
        );
      }
    }
    const meals = p.venues.filter((v) => v.kind === 'grocery');
    const foodCatchment = walkingCatchment(p.streets, p.links);
    for (const v of meals) foodCatchment.add(v.origin);
    for (const b of p.buildings.filter((b) => b.kind === 'house')) {
      for (const e of b.entrances.filter((e) => e.kind === 'stairwell')) {
        const walk = foodCatchment.metres(e.at);
        assert.ok(Number.isFinite(walk), seed + ' ' + b.id + ' cannot reach groceries');
        count.doorWalksToFood.push(Math.round(walk));
      }
    }
    const routed = (from, to) => publicJourney(p.transit, p.links, from, to, { walkOnly: true })?.walkM;
    for (const fabric of ['center', 'micro', 'estate']) {
      const entrances = p.buildings
        .filter((b) => p.blocks[b.blockId].fabric === fabric && b.kind === 'house')
        .flatMap((b) => b.entrances.filter((e) => e.kind === 'stairwell' && e.linkIndex !== null));
      if (!entrances.length || !meals.length) continue;
      const from = entrances[Math.floor(entrances.length / 2)];
      const target = meals.toSorted((a, b) => dist(a.origin, from.at) - dist(b.origin, from.at))[0];
      const metres = routed(from.at, target.origin);
      assert.ok(Number.isFinite(metres), seed + ' ' + fabric + ' cannot walk to ' + target.id);
      count.routedWalks.push({ seed, fabric, id: target.id, metres: Math.round(metres) });
    }
    for (const b of p.buildings) {
      if (b.kind !== 'house' && b.kind !== 'shop') continue;
      const fabric = p.blocks[b.blockId].fabric;
      const stats = (count.fabrics[fabric] ??= {
        shells: 0,
        shops: 0,
        food: 0,
        services: 0,
        cafes: 0,
        malls: 0,
      });
      for (const shell of b.sections ?? [b]) {
        const at = center(shell.poly);
        const bands = [
          near(at) ? count.near : count.other,
          floorArea[b.blockId] / area(p.blocks[b.blockId].poly) >= 1.8 ? count.dense : count.thin,
        ];
        for (const band of bands) band[1]++;
        count.shells++;
        stats.shells++;
        if (b.kind === 'house')
          count.distancesToFood.push(Math.round(Math.min(...meals.map((v) => dist(at, v.origin)))));
        if (!shell.storefront) continue;
        const s = shell.storefront;
        const v = p.venues.find(
          (v) =>
            v.buildingId === b.id &&
            dist(v.origin, s.entrance) < 0.02 &&
            v.name === s.name &&
            v.kind === s.kind,
        );
        if (!v || !p.places.some((q) => q.id === v.id && q.label.startsWith(v.name + ' · ')))
          count.orphanSigns++;
        for (const band of bands) band[0]++;
        count.shops++;
        stats.shops++;
        if (s.kind === 'grocery') stats.food++;
        if (['pickup', 'atelier', 'salon', 'pharmacy'].includes(s.kind)) stats.services++;
        if (['coffee', 'cafe'].includes(s.kind)) stats.cafes++;
        if (s.kind === 'market') {
          stats.malls++;
          count.malls++;
          if (near(s.entrance)) count.mallNear++;
          count.maxMallDistance = Math.max(
            count.maxMallDistance,
            Math.round(
              Math.min(distance(s.entrance, metro), distance(s.entrance, bus), distance(s.entrance, nodes)),
            ),
          );
        }
      }
    }
  }
  const walks = count.distancesToFood.sort((a, b) => a - b);
  const networkWalks = count.doorWalksToFood.sort((a, b) => a - b);
  const { distancesToFood, doorWalksToFood, ...summary } = count;
  console.log(
    JSON.stringify({
      ...summary,
      stairwellWalkP50P90M: [0.5, 0.9].map((q) => networkWalks[Math.floor(q * networkWalks.length)]),
      homesWithinFiveMinutes: [networkWalks.filter((m) => m <= 405).length, networkWalks.length],
      foodDistanceP50P90M: [0.5, 0.9].map((q) => walks[Math.floor(q * walks.length)]),
    }),
  );
  if (!process.argv.includes('--report-only')) {
    assert.equal(count.orphanSigns, 0);
    assert.ok(count.malls >= seeds.length && count.malls === count.mallNear);
    const rate = ([shops, shells]) => shops / shells;
    assert.ok(rate(count.near) >= rate(count.other) * 1.3);
    assert.ok(rate(count.dense) > rate(count.thin));
    assert.ok(
      count.fabrics.micro.food / count.fabrics.micro.shops >
        count.fabrics.center.food / count.fabrics.center.shops,
    );
    assert.ok(
      count.fabrics.center.cafes / count.fabrics.center.shops >
        count.fabrics.micro.cafes / count.fabrics.micro.shops,
    );
  }
}
