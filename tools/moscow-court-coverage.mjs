import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { area, inside as inRegion, intersect } from '../src/surface/clip.ts';
import { dist, mix, project } from '../src/city/moscow/geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { edgeIndex } from '../src/city/moscow/court-floor.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { ordinaryCourtRoute } from '../src/city/moscow/courtyard-start.ts';

const seeds = process.argv.slice(2).map(Number);
for (const seed of seeds.length ? seeds : [44, 70, 152]) {
  const plan = generateDistrict('city', seed);
  const covered = [
    ...plan.courtFloors.map((f) => f.blockId),
    ...plan.sourcePlacements.map((f) => f.blockId),
    ...plan.blocks.filter((b) => b.use === 'park').map((b) => b.id),
  ];
  assert.deepEqual(
    covered.toSorted((a, b) => a - b),
    plan.blocks.map((b) => b.id),
    'Every urban block needs one ground plan',
  );
  const ground = terrainSampler(plan.site),
    surfaces = new Surfaces(
      ground,
      () => {},
      () => {},
    );
  // Keep the real contact triangles and skip the colour buffers in this
  // headless test. The browser comparison exercises the visible meshes.
  surfaces.paint.tri = surfaces.soil.tri = () => {};
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler();
  const level = (p) => sample(p.x, p.z, ground(p.x, p.z)).height - ground(p.x, p.z);
  const kinds = new Set(),
    emptyDistances = [],
    doors = new Set();
  let testedMouths = 0,
    passedMouths = 0,
    kerbs = 0,
    raised = 0,
    seats = 0,
    checkedEntrances = 0;
  let roadArea = 0,
    walkArea = 0;
  const perBlock = [];
  for (const f of plan.courtFloors) {
    const block = plan.blocks[f.blockId],
      houses = plan.buildings.filter((b) => b.blockId === f.blockId);
    assert.ok(area(f.boundary) > 0 && area(f.soft) >= 0);
    assert.ok(
      Math.abs(area(intersect(f.road, f.walk))) < 0.08,
      'Road and walk share an area in block ' + block.id,
    );
    assert.ok(Math.abs(area(intersect(f.road, f.soft))) < 0.08, 'Soil on the road in block ' + block.id);
    roadArea += area(f.road);
    walkArea += area(f.walk);
    kinds.add(f.profile.kind);
    const shrubs = plan.shrubs.filter((b) => b.blockId === f.blockId),
      trees = plan.trees.filter((b) => b.blockId === f.blockId && !b.streetRow);
    const isSoft = inRegion(f.soft),
      edge = edgeIndex(f.soft);
    const landmarks = [
      ...trees.map((t) => t.at),
      ...shrubs.map((s) => s.at),
      ...plan.frontages[f.blockId].seats.map((s) => s.at),
    ];
    // Count the distance in actual green space to a root, a planted shrub, a
    // sitting place or a real edge. Large painted grass sheets fail this measure.
    const softGaps = [];
    const outer = block.poly,
      xs = outer.map((p) => p.x),
      zs = outer.map((p) => p.z);
    for (let x = Math.min(...xs) + 4; x < Math.max(...xs); x += 10)
      for (let z = Math.min(...zs) + 4; z < Math.max(...zs); z += 10) {
        if (!isSoft(x, z)) continue;
        let gap = edge({ x, z }, 20);
        for (const q of landmarks) gap = Math.min(gap, Math.hypot(q.x - x, q.z - z));
        softGaps.push(gap);
        emptyDistances.push(gap);
      }
    const front = plan.frontages[f.blockId];
    seats += front.seats.length;
    for (const seat of front.seats)
      assert.ok(dist(seat.at, seat.bin) > 0.9 && dist(seat.at, seat.bin) < 2.4, 'Bin outside sitting pocket');
    for (const s of f.thresholds) {
      doors.add(s.kind);
      const q = { x: s.at.x + s.normal.x * 0.53, z: s.at.z + s.normal.z * 0.53 },
        actual = level(q);
      const minimum =
        0.048 +
        f.profile.curb +
        (s.kind === 'double-tread' ? 0.178 : s.kind === 'single-tread' ? 0.093 : 0.065);
      assert.ok(
        actual > minimum - 0.035,
        'Unsupported threshold in ' + s.building + ' at ' + actual.toFixed(3),
      );
      checkedEntrances++;
    }
    for (const h of houses)
      for (const entrance of h.entrances) {
        if (entrance.linkIndex === null || entrance.kind !== 'stairwell') continue;
        const link = plan.links[entrance.linkIndex];
        assert.ok(
          link && link.blockId === f.blockId && dist(entrance.at, project(entrance.at, link.a, link.b)) < 2.1,
          'Door detached from access graph',
        );
      }
    const roadEdge = edgeIndex(f.road);
    const inWalk = inRegion(f.walk),
      inRoad = inRegion(f.road),
      inMouth = inRegion(f.mouths),
      mouthEdge = edgeIndex(f.mouths);
    let rampsHere = 0,
      kerbsHere = 0;
    for (const ring of f.road)
      for (const [i, a] of ring.entries()) {
        const b = ring[(i + 1) % ring.length],
          len = dist(a, b);
        if (len < 0.38) continue;
        const nx = (b.z - a.z) / len,
          nz = (a.x - b.x) / len;
        for (let s = Math.min(0.46, len * 0.5); s < len; s += 1.45) {
          const m = mix(a, b, s / len),
            at = (u) => ({ x: m.x + nx * u, z: m.z + nz * u });
          const lane = at(-0.38),
            lip = at(0.08);
          if (!inRoad(lane.x, lane.z) || !inWalk(lip.x, lip.z)) continue;
          if (!inMouth(m.x, m.z)) {
            if (kerbsHere >= 18 || mouthEdge(m, 1.2) < 1 || !inWalk(at(0.3).x, at(0.3).z)) continue;
            const rise = level(lip) - level(lane);
            raised += Number(rise >= f.profile.curb - 0.033 && rise < f.profile.curb + 0.04);
            kerbsHere++;
            kerbs++;
            continue;
          }
          if (rampsHere >= 18) continue;
          const upper = at(1.72),
            mid = at(0.8);
          if (!inWalk(upper.x, upper.z) || !inWalk(mid.x, mid.z)) continue;
          const bottom = level(lane),
            low = level(lip) - bottom,
            high = level(upper) - bottom,
            middle = level(mid) - bottom;
          // A narrow island between two dropped crossings stays low on BOTH
          // sides. Its crest is determined by the nearer carriageway.
          const targetRise = (p) =>
            f.profile.curb *
            Math.min(1, Math.max(roadEdge(p, 1.75), inMouth(p.x, p.z) ? 0 : mouthEdge(p, 1.75)) / 1.75);
          if (
            low < 0.038 &&
            Math.abs(high - targetRise(upper)) < 0.037 &&
            Math.abs(middle - targetRise(mid)) < 0.037
          )
            passedMouths++;
          rampsHere++;
          testedMouths++;
        }
      }
    const lots = plan.parking.filter((b) => b.blockId === block.id),
      spots = lots.reduce((n, l) => n + l.spaces.length, 0);
    const cars = plan.parkedCars.filter((c) => plan.parking[c.lot].blockId === block.id).length;
    perBlock.push({
      block: block.id,
      type: f.profile.kind,
      entrances: f.thresholds.length,
      carSpaces: spots,
      sharedUses: f.commons.map((c) => c.kind),
      parked: cars,
      seats: front.seats.length,
      softArea: Math.round(area(f.soft)),
      maxGreenGapM: +Math.max(0, ...softGaps).toFixed(1),
      dropsSampled: rampsHere,
    });
  }
  let supportedActivityRooms = 0;
  for (const f of plan.courtFloors) {
    const path = inRegion(f.walk), road = inRegion(f.road), pathEdge = edgeIndex(f.walk);
    for (const room of plan.yards.filter(y => y.blockId === f.blockId && y.use)) {
      const plot = inRegion([room.poly]), stone = edgeIndex([room.poly]);
      const xs = room.poly.map(p => p.x), zs = room.poly.map(p => p.z);
      let checked = false;
      for (let x = Math.min(...xs) + 1; x < Math.max(...xs) && !checked; x += 2)
        for (let z = Math.min(...zs) + 1; z < Math.max(...zs) && !checked; z += 2) {
          const p = {x, z};
          if (!plot(x,z) || path(x,z) || road(x,z) || stone(p,0.4) < 0.39 || pathEdge(p,1.3) < 1.2) continue;
          const actual = sample(x,z,ground(x,z));
          assert.ok(actual.material === 'sidewalk' && Math.abs(level(p)-0.115) < 0.02,
            `Unsupported activity surface in ${seed}/${f.blockId} ${room.use} at ${x},${z}: ${actual.material} ${level(p)}`);
          checked = true;
        }
      if (checked) supportedActivityRooms++;
    }
  }
  assert.ok(supportedActivityRooms > 20);
  emptyDistances.sort((a, b) => a - b);
  const p95 = emptyDistances[Math.floor(emptyDistances.length * 0.95)];
  console.log(
    JSON.stringify({
      seed,
      blocks: covered.length,
      procedural: plan.courtFloors.length,
      surveyed: plan.sourcePlacements.length,
      parks: plan.blocks.filter((b) => b.use === 'park').length,
      supportedActivityRooms,
      roadArea: Math.round(roadArea),
      walkArea: Math.round(walkArea),
      seats,
      checkedEntrances,
      doorTypes: [...doors],
      testedMouths,
      passedMouths,
      kerbs,
      raised,
      greenSamples: emptyDistances.length,
      greenP95M: +p95.toFixed(1),
      perBlock,
    }),
  );
  assert.ok(kinds.has('panel') && kinds.has('passage') && kinds.has('estate'));
  assert.ok(doors.size === 3 && checkedEntrances > 100 && seats > 40);
  assert.ok(p95 < 10 && testedMouths > 50 && kerbs > 50);
  assert.ok(passedMouths / testedMouths >= 0.92, 'Dropped crossings must physically descend to the lane');
  assert.ok(raised / kerbs >= 0.92, 'Full-height kerb absent between driveway and sidewalk');
  if (seed === 44) {
    const house = perBlock.find((b) => b.block === 18);
    assert.ok(
      house.carSpaces >= 12 && house.parked >= 9 && house.seats >= 3 && house.dropsSampled > 0,
      'Reproduced off-route block left empty',
    );
    assert.ok(
      ordinaryCourtRoute(plan, 18)?.walkPath.length > 1,
      'Ordinary bookmark needs to reach a real entrance',
    );
  }
}
