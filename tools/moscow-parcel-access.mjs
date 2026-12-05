import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.env.WORLD_ROOT ?? '.');
const source = (path) => import(pathToFileURL(resolve(root, path)).href);
const { generateDistrict } = await source('src/city/moscow/district.ts');
const { urbanGround, streetLamps } = await source('src/city/moscow/urban-scene.ts');
const { staticCollisions, publicSpaces } = await source('tools/moscow-acceptance/internals.mjs');
const { courtyardLamps } = await source('src/city/moscow/night-light.ts');
const { Surfaces, Instances } = await source('src/city/moscow/scene-geometry.ts');
const { terrainSampler } = await source('src/city/moscow/terrain.ts');
const { shape, conflict } = await source('src/city/moscow/courtyard.ts');
const { cross, dist, mix, project, segmentDistance, sidewalkWidth } = await source(
  'src/city/moscow/geometry.ts',
);
const { глубинаКузова, глубинаКруга, упереть, пройти } = await source('src/city/твердь.ts');
const { createCar, PHYSICS_STEP, settleOnGround, step } = await source('src/car/car.ts');
const { LOGAN } = await source('src/car/passport.ts');
const sites = JSON.parse(
  await readFile(new URL('../docs/moscow-parcel-boundaries/sites.json', import.meta.url)),
);
const baseline = process.argv.includes('--before');
const extra = process.argv
  .slice(2)
  .filter((s) => !s.startsWith('--'))
  .map(Number);
const shift = (at, n, d) => ({ x: at.x + n.x * d, z: at.z + n.z * d });
const body = { длина: LOGAN.length, ширина: LOGAN.width };
for (const seed of extra.length ? extra : sites.map((s) => s.seed)) {
  const plan = generateDistrict('city', seed),
    base = terrainSampler(plan.site);
  const ground = new Surfaces(base, () => {}),
    props = new Instances();
  urbanGround(plan, ground);
  streetLamps(plan, props);
  const { rails, occupied } = publicSpaces(plan, ground, props, (p) => base(p.x, p.z));
  const compiled = ground.compileSampler(),
    support = (p) => compiled(p.x, p.z, base(p.x, p.z));
  const lamps = courtyardLamps(plan, props, (x, z) => compiled(x, z, base(x, z)), occupied);
  const { solidAt } = staticCollisions(plan, rails, lamps);
  const failures = [];
  const check = (ok, why, at) => {
    if (!ok && failures.length < 50) failures.push({ why, at });
  };
  const sitesOnMap = plan.parcelBoundaries ?? [],
    sample = (at, r) => глубинаКруга(solidAt(support(at).height), at.x, at.z, r);
  const dossier = {
    seed,
    sites: sitesOnMap.length,
    parks: plan.parks.length,
    enclosedParks: 0,
    activeCourts: 0,
    openCourts: 0,
    railsM: 0,
    gates: { walk: 0, drive: 0 },
    bollards: 0,
    checkSolid: 0,
    walkChecks: 0,
    cycleChecks: 0,
    driveChecks: 0,
    lampChecks: 0,
  };
  dossier.walkOnlyGates = { guarded: 0, backedByBuilding: 0, open: 0 };
  dossier.minBehindSidewalkM = null;
  dossier.parkingPolygons = 0;
  dossier.playAreas = 0;
  dossier.parkPathChecks = 0;
  dossier.terrain = { panels: 0, maxMidpointErrorM: 0, maxLevelOffsetM: 0 };
  for (const site of sitesOnMap) {
    if (site.kind === 'park') dossier.enclosedParks++;
    if (site.kind === 'court') dossier.activeCourts++;
    dossier.bollards += site.bollards.length;
    for (const s of site.spans) {
      dossier.railsM += dist(s.a, s.b);
      for (const t of [0.05, 0.5, 0.95]) {
        const pt = mix(s.a, s.b, t);
        check(sample(pt, 0.3) > 0.22, 'missing rail body', pt);
        dossier.checkSolid++;
      }
    }
    for (const b of site.bollards) {
      check(sample(b, 0.3) > 0.25, 'missing bollard', b);
      dossier.checkSolid++;
    }
    const boundaryShapes = [
      ...site.spans.map((s) => shape([s.a, s.b], 0.045)),
      ...site.bollards.map((p) => shape([p], 0.1)),
      ...site.gates.flatMap((g) => [g.a, g.b]).map((p) => shape([p], 0.135)),
    ];
    const block = plan.blocks[site.blockId];
    for (const obstacle of boundaryShapes)
      for (const point of obstacle.points) {
        const clearance = Math.min(
          ...block.poly.map((a, i) => {
            const b = block.poly[(i + 1) % block.poly.length],
              w = block.widths[i];
            return cross(a, b, point) / dist(a, b) - w - sidewalkWidth(w) - obstacle.pad;
          }),
        );
        dossier.minBehindSidewalkM = Math.min(dossier.minBehindSidewalkM ?? Infinity, clearance);
        check(clearance > 0.65, 'fence inside through sidewalk', point);
      }
    const park = plan.parks.find((p) => p.blockId === site.blockId);
    for (const lot of plan.parking.filter((l) => l.blockId === site.blockId))
      for (const poly of [lot.connection.poly, lot.aisle, ...lot.spaces.map((s) => s.poly)]) {
        check(
          boundaryShapes.every((s) => !conflict(s, shape(poly, 0.6))),
          'parking access or manoeuvring area',
          poly[0],
        );
        dossier.parkingPolygons++;
      }
    for (const poly of [
      ...plan.yards.filter((y) => y.blockId === site.blockId).map((y) => y.poly),
      ...(park?.zones ?? []).map((z) => z.poly),
    ]) {
      check(
        boundaryShapes.every((s) => !conflict(s, shape(poly, 0.3))),
        'yard or park activity area',
        poly[0],
      );
      dossier.playAreas++;
    }
    for (const path of park?.paths ?? []) {
      for (const span of site.spans)
        check(
          segmentDistance(path.a, path.b, span.a, span.b) >= path.widthM / 2,
          'rail crosses park path',
          path.a,
        );
      for (const b of site.bollards)
        check(dist(b, project(b, path.a, path.b)) >= 0.68, 'bollard blocks park path', b);
      dossier.parkPathChecks++;
    }
    for (const span of site.spans) {
      const panels = Math.ceil(dist(span.a, span.b) / (site.kind === 'verge' ? 2.6 : 2.4));
      let a = span.a,
        ya = support(a).height;
      for (let i = 1; i <= panels; i++) {
        const b = mix(span.a, span.b, i / panels),
          mid = mix(a, b, 0.5),
          yb = support(b).height,
          ym = support(mid).height;
        const offset = Math.abs(ym - base(mid.x, mid.z));
        dossier.terrain.maxLevelOffsetM = Math.max(dossier.terrain.maxLevelOffsetM, offset);
        dossier.terrain.maxMidpointErrorM = Math.max(
          dossier.terrain.maxMidpointErrorM,
          Math.abs((ya + yb) / 2 - ym),
        );
        check(offset < 1.6, 'fence outside native collision height', mid);
        dossier.terrain.panels++;
        a = b;
        ya = yb;
      }
    }
    // Check generated edges against each reserved navigation corridor.
    const paths = plan.links.filter((l) => l.blockId === site.blockId);
    const routes = [
      ...paths.map((l) => ({
        l,
        gap: l.kind === 'drive' ? 2.43 : l.kind === 'foot' ? 0.76 : 0.6,
        tag: l.kind === 'drive' ? 'driveChecks' : 'walkChecks',
      })),
      ...plan.cycling.paths
        .filter((c) => c.blockId === site.blockId)
        .map((l) => ({ l, gap: l.kind === 'track' ? l.widthM / 2 : 0.51, tag: 'cycleChecks' })),
    ];
    for (const { l, gap, tag } of routes) {
      for (const s of site.spans) check(segmentDistance(l.a, l.b, s.a, s.b) >= gap, 'rail on ' + l.kind, l.a);
      for (const b of site.bollards)
        check(dist(b, project(b, l.a, l.b)) >= (l.kind === 'foot' ? 0.7 : gap), 'bollard on ' + l.kind, b);
      dossier[tag]++;
    }
    for (const lamp of lamps) {
      check(
        site.spans.every((s) => dist(lamp, project(lamp, s.a, s.b)) > 1.08) &&
          site.bollards.every((p) => dist(lamp, p) > 1.08),
        'court lamp on fence',
        lamp,
      );
      dossier.lampChecks++;
    }
    for (const g of site.gates) {
      dossier.gates[g.kind]++;
      if (g.kind === 'walk') {
        const drive = plan.links.some(
          (l) => l.blockId === site.blockId && l.kind === 'drive' && dist(g.at, project(g.at, l.a, l.b)) < 4,
        );
        const cycle = plan.cycling.paths.some(
          (l) => l.kind === 'track' && dist(g.at, project(g.at, l.a, l.b)) < l.widthM / 2 + 1.6,
        );
        if (!drive && !cycle) {
          const n = { x: g.source.b.x - g.source.a.x, z: g.source.b.z - g.source.a.z },
            len = Math.hypot(n.x, n.z);
          n.x /= len;
          n.z /= len;
          const yaw = Math.atan2(n.z, n.x);
          const carAt = (pt) => глубинаКузова(solidAt(support(pt).height), { ...pt, yaw }, body);
          const guarded = site.bollards.some((b) => dist(g.at, b) < 2) && carAt(g.at) > 0.005;
          const backing = plan.buildings.some(
            (h) =>
              h.blockId === site.blockId &&
              h.poly.some((a, i) => dist(g.at, project(g.at, a, h.poly[(i + 1) % h.poly.length])) < 2),
          );
          if (guarded) dossier.walkOnlyGates.guarded++;
          else if (backing) dossier.walkOnlyGates.backedByBuilding++;
          else {
            const pass = Array.from({ length: 41 }, (_, i) => shift(g.at, n, (i - 20) * 0.2)).every(
              (p) => carAt(p) < 0.005,
            );
            if (pass) {
              dossier.walkOnlyGates.open++;
              check(false, 'vehicle crosses walk-only gate', {
                site: site.kind,
                block: site.blockId,
                at: g.at,
                w: dist(g.a, g.b),
              });
            }
          }
        }
      }
      check(sample(g.at, g.kind === 'drive' ? 1.0 : 0.52) === 0, 'blocked gate axis ' + g.kind, g.at);
    }
  }
  // The vehicle turns from the signed travel lane, rather than starting in
  // the gate. Sweep the full sedan plus rear overhang through a 5.5 m arc.
  dossier.turns = { tested: 0, clear: 0, maxDepth: 0 };
  for (const entry of plan.entries) {
    const site = sitesOnMap.find((s) => s.blockId === entry.blockId && s.kind === 'court');
    if (!site) continue;
    const gate = site.gates
      .filter((g) => g.kind === 'drive')
      .sort((a, b) => dist(a.at, entry.at) - dist(b.at, entry.at))[0];
    if (!gate || dist(gate.at, entry.at) > 15) continue;
    const street = plan.streets[entry.streetId],
      span = dist(street.a, street.b);
    const t = {
      x: (entry.direction * (street.b.x - street.a.x)) / span,
      z: (entry.direction * (street.b.z - street.a.z)) / span,
    };
    const len = dist(entry.at, gate.at),
      n = { x: (gate.at.x - entry.at.x) / len, z: (gate.at.z - entry.at.z) / len };
    const start = shift(entry.at, t, -5.5);
    let deepest = 0,
      where;
    for (let i = 0; i <= 70; i++) {
      const theta = ((Math.min(i, 48) / 48) * Math.PI) / 2,
        beyond = (Math.max(0, i - 48) / 22) * Math.max(0, len + LOGAN.length / 2 + 0.15 - 5.5);
      const at = shift(shift(start, t, 5.5 * Math.sin(theta)), n, 5.5 * (1 - Math.cos(theta)) + beyond);
      const yaw = Math.atan2(
        t.z * Math.cos(theta) + n.z * Math.sin(theta),
        t.x * Math.cos(theta) + n.x * Math.sin(theta),
      );
      const d = глубинаКузова(solidAt(support(at).height), { ...at, yaw }, body);
      if (d > deepest) {
        deepest = d;
        where = at;
      }
    }
    dossier.turns.tested++;
    dossier.turns.maxDepth = Math.max(dossier.turns.maxDepth, deepest);
    if (deepest < 0.001) dossier.turns.clear++;
    check(deepest < 0.001, 'vehicle turn', { block: site.blockId, gate: gate.at, where, deepest });
  }
  dossier.openCourts =
    plan.blocks.filter((b) => plan.buildings.some((h) => h.kind === 'house' && h.blockId === b.id)).length -
    dossier.activeCourts;
  dossier.openParks = [];
  for (const park of plan.parks.filter(
    (p) => p.status === 'ready' && !sitesOnMap.some((s) => s.blockId === p.blockId),
  )) {
    let clear = 0,
      total = 0;
    for (const path of park.paths.filter((p) => p.role === 'entry')) {
      const length = dist(path.a, path.b);
      const start = path.a,
        end = mix(start, path.b, Math.min(1, 5 / length));
      let pos = start;
      for (let i = 1; i <= 60; i++) {
        const target = mix(start, end, i / 60);
        pos = пройти(solidAt(support(pos).height), pos.x, pos.z, target.x, target.z, 0.52);
      }
      total++;
      if (dist(pos, end) < 0.005) clear++;
    }
    dossier.openParks.push({ block: park.blockId, clear, total });
    check(clear === total && clear > 0, 'unfenced park entrance', park.blockId);
  }
  const f = sites.find((s) => s.seed === seed);
  function trial(label, gate, from, to, throttle, expectBlocked) {
    const n = gate.n,
      at = shift(gate.at, n, from),
      car = createCar(LOGAN, at.x, at.z, Math.atan2(n.z, n.x));
    car.y = support(at).height + LOGAN.cgHeight;
    const road = (x, z) => compiled(x, z, car.y);
    settleOnGround(car, LOGAN, road);
    let progress = from,
      maxDepth = 0,
      impact = 0,
      contact = 0,
      peak = 0,
      ticks = 0;
    while (ticks < 5600 && progress < to) {
      step(
        car,
        LOGAN,
        LOGAN.шина,
        road,
        { steer: 0, throttle, brake: 0, handbrake: false, assist: false },
        PHYSICS_STEP,
      );
      const solid = solidAt(car.y - LOGAN.cgHeight);
      const speed = упереть(solid, car, body, LOGAN.mass, LOGAN.yawInertia);
      if (speed > 0.001) contact++;
      impact = Math.max(impact, speed);
      peak = Math.max(peak, Math.hypot(car.vx, car.vz));
      maxDepth = Math.max(maxDepth, глубинаКузова(solid, car, body));
      progress = (car.x - gate.at.x) * n.x + (car.z - gate.at.z) * n.z;
      ticks++;
    }
    check(expectBlocked ? progress < -0.5 && impact > 0.2 : progress >= to && impact < 0.15, label, {
      at: gate.at,
      progress,
      impact,
    });
    return {
      start: from,
      goal: to,
      stoppedAt: progress,
      travelled: progress - from,
      contactTicks: contact,
      impactMps: impact,
      maxDepthM: maxDepth,
      peakKmh: peak * 3.6,
      ticks,
    };
  }
  if (f) {
    dossier.bypass = trial('car through lawn', f.bypass, -8, 18, 0.53, !baseline);
    dossier.entry = trial('real vehicle gate', f.drive, -4.8, 4.0, 0.38, false);
    dossier.exit = trial(
      'vehicle gate toward street',
      { ...f.drive, n: { x: -f.drive.n.x, z: -f.drive.n.z } },
      -4.8,
      4.0,
      0.38,
      false,
    );
    dossier.parkCar = trial('car at pedestrian park gate', f.walk, -4.2, 4.5, 0.4, !baseline);
    const p = f.walk;
    const start = shift(p.at, p.n, -2.1),
      end = shift(p.at, p.n, 4.5);
    let pos = start,
      blocked = 0;
    for (let i = 1; i <= 88; i++) {
      const target = mix(start, end, i / 88),
        level = support(pos).height;
      pos = пройти(solidAt(level), pos.x, pos.z, target.x, target.z, 0.52);
      if (dist(pos, target) > 0.005) blocked++;
    }
    dossier.stroller = { metres: dist(start, pos), error: dist(pos, end), blocked, diameter: 1.04 };
    check(dossier.stroller.error < 0.005 && !blocked, 'stroller at park gate', p.at);
    // A conservative 1.85 m by 0.78 m envelope, rolled along the gate axis.
    let max = 0;
    for (let i = 0; i <= 88; i++) {
      const pt = mix(start, end, i / 88);
      max = Math.max(
        max,
        глубинаКузова(
          solidAt(support(pt).height),
          { ...pt, yaw: Math.atan2(p.n.z, p.n.x) },
          { длина: 1.85, ширина: 0.78 },
        ),
      );
    }
    dossier.bike = { metres: dist(start, end), maxPenetration: max };
    check(max < 0.001, 'cycle envelope at gate', p.at);
  }
  console.log(JSON.stringify({ ...dossier, failures }));
  if (failures.length) process.exitCode = 1;
}
