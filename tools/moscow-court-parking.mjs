// Fixed comparison sample plus five uint32 values drawn before evaluating the change.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [checkout, output] = process.argv.slice(2);
if (!checkout || !output) throw Error('Pass the checkout to measure and an output directory');
const from = (name) => import(pathToFileURL(resolve(checkout, name)));
const geom = 'src/city/moscow/';
const { generateDistrict } = await from(geom + 'district.ts');
const { inside, center, area, dist, mix, inset, rect, project, sidewalkWidth } = await from(
  geom + 'geometry.ts',
);
const { courtyardDetails, shape, conflict } = await from(geom + 'courtyard.ts');
const { Surfaces, Instances } = await from(geom + 'scene-geometry.ts');
const { urbanGround, streetLamps } = await from(geom + 'urban-scene.ts');
const { courtyardLamps } = await from(geom + 'night-light.ts');
const { terrainSampler } = await from(geom + 'terrain.ts');
const { driveCorners } = await from(geom + 'street-surface.ts');
const { publicSpaces, staticCollisions } = await from('tools/moscow-acceptance/internals.mjs');
const { глубинаКузова, глубинаКруга } = await from('src/city/твердь.ts');
const { createCar, settleOnGround, step, PHYSICS_STEP } = await from('src/car/car.ts');
const { LOGAN } = await from('src/car/passport.ts');
const { зерно } = await from('src/city/plan.ts');
const seeds = [595722793, 4026347063, 992448573, 981359888, 1628351313, 4198892227, 2720338, 3220184841];
const baseline = process.argv.includes('--baseline');
const measureOccupancy = process.argv.includes('--measure-occupancy');
const q = (x, z) => ({ x, z });
const key = (p) => p.x.toFixed(3) + ',' + p.z.toFixed(3);
const tidy = (n) => +n.toFixed(2);
const measurePoint = (p) => q(tidy(p.x), tidy(p.z));
const local = (o, a, x, z) =>
  q(o.x + Math.cos(a) * x - Math.sin(a) * z, o.z + Math.sin(a) * x + Math.cos(a) * z);
const checkPoint = (p, poly) =>
  inside(p, poly) || poly.some((a, i) => dist(p, project(p, a, poly[(i + 1) % poly.length])) < 0.001);

function controls() {
  const ring = [q(0, 0), q(112, 0), q(112, 32), q(0, 32)];
  const block = { id: 1, poly: ring, widths: [3, 3, 3, 3] },
    drive = { a: q(0, 16), b: q(112, 16), kind: 'drive' };
  const select = (links = [drive], yards = [], houses = [], barriers = []) =>
    courtyardDetails(block, houses, yards, links, 'center', зерно(48), barriers).parking.filter(
      (l) => l.layout === 'parallel',
    );
  assert.ok(select().length, 'positive straight street-to-street drive');
  const foot = (x) => ({ a: q(x, 2), b: q(x, 30), kind: 'foot' });
  const bothSides = [10.5, 21.5].map((z) => rect(q(56, z), 0, 100, 2));
  const failures = {
    footOnly: select([{ ...drive, kind: 'foot' }]),
    deadEnd: select([{ ...drive, b: q(96, 16) }]),
    disconnected: select([
      { ...drive, b: q(53, 16) },
      { ...drive, a: q(54, 16) },
    ]),
    crossingPaths: select([drive, ...Array.from({ length: 13 }, (_, i) => foot(8 + i * 8))]),
    gardens: select(
      [drive],
      bothSides.map((poly) => ({ kind: 'garden', poly })),
    ),
    windowWalls: select(
      [drive],
      [],
      bothSides.map((poly, i) => ({ kind: 'house', id: 'h' + i, poly, floors: 3, doors: [] })),
    ),
    doors: select(
      [drive],
      [],
      [
        {
          kind: 'service',
          id: 's',
          poly: rect(q(4, 4), 0, 2, 2),
          floors: 1,
          doors: Array.from({ length: 12 }, (_, i) => q(12 + i * 8, 16)),
        },
      ],
    ),
    fenceOrGate: select(
      [drive],
      [],
      [],
      [12, 20].map((z) => ({ a: q(3, z), b: q(109, z) })),
    ),
    narrowedLane: select([drive], [], [], [{ a: q(0, 17.8), b: q(112, 17.8) }]),
  };
  for (const [k, v] of Object.entries(failures)) assert.equal(v.length, 0, k);
  return Object.keys(failures);
}

// Split the *finished* drive network at its physical crossings and at the parking
// connection. Removing that node separates the two directions of approach.
function access(p, lot) {
  const carrier = p.links[lot.connection.driveIndex],
    at = lot.connection.at;
  const links = p.links.filter((l) => l.kind === 'drive' && l.blockId === lot.blockId);
  const gates = p.entries.filter((e) => e.blockId === lot.blockId);
  assert.equal(carrier.kind, 'drive');
  assert.ok(dist(at, project(at, carrier.a, carrier.b)) < 0.001);
  const adj = new Map(),
    forks = [];
  for (const l of links) {
    const cuts = [l.a, l.b],
      dx = l.b.x - l.a.x,
      dz = l.b.z - l.a.z;
    if (l === carrier) cuts.push(at);
    for (const n of links) {
      if (n === l) continue;
      for (const v of [n.a, n.b]) if (dist(v, project(v, l.a, l.b)) < 0.001) cuts.push(v);
      const ux = n.b.x - n.a.x,
        uz = n.b.z - n.a.z,
        det = dx * uz - dz * ux;
      if (Math.abs(det) < 1e-8) continue;
      const x = n.a.x - l.a.x,
        z = n.a.z - l.a.z,
        t = (x * uz - z * ux) / det,
        u = (x * dz - z * dx) / det;
      if (t > 0 && t < 1 && u > 0 && u < 1) cuts.push(mix(l.a, l.b, t));
    }
    cuts.sort((a, b) => dist(a, l.a) - dist(b, l.a));
    for (let i = 1; i < cuts.length; i++) {
      const a = key(cuts[i - 1]),
        b = key(cuts[i]);
      if (a === b) continue;
      if (l === carrier && (a === key(at) || b === key(at))) forks.push(a === key(at) ? b : a);
      if (a === key(at) || b === key(at)) continue;
      for (const [a0, b0] of [
        [a, b],
        [b, a],
      ]) {
        if (!adj.has(a0)) adj.set(a0, []);
        adj.get(a0).push(b0);
      }
    }
  }
  assert.equal(forks.length, 2);
  function ends(start) {
    const seen = new Set([start]);
    for (const v of seen) for (const w of adj.get(v) ?? []) seen.add(w);
    return gates.filter((port) => seen.has(key(port.at)));
  }
  for (const a of ends(forks[0]))
    for (const b of ends(forks[1]))
      if (dist(a.at, b.at) > 8)
        return [a, b].map((port) => ({ street: port.streetId, at: measurePoint(port.at) }));
  throw Error('No two street entrances for ' + p.seed + ' ' + JSON.stringify(lot.connection));
}

// Two tangent circular arcs of the rear axle, then a short straight pull-forward.
// The conservative body is wider and longer than the in-game Logan.
const carSize = { длина: 4.45, ширина: 1.86 };
function poses() {
  const R = 5.1,
    angle = Math.acos(1 - (3.65 - 0.45) / (2 * R)),
    run = 2 * R * Math.sin(angle);
  const localPoses = [];
  for (let i = 0; i <= 64; i++) {
    const a = angle * (i <= 32 ? i / 32 : 2 - i / 32);
    const rx = -1.05 - 1.325 + (i <= 32 ? R * Math.sin(a) : run - R * Math.sin(a));
    const ry = i <= 32 ? 3.65 - R * (1 - Math.cos(a)) : 0.45 + R * (1 - Math.cos(a));
    localPoses.push({ x: rx + 1.325 * Math.cos(a), z: ry - 1.325 * Math.sin(a) - 3.65, yaw: -a });
  }
  localPoses.reverse();
  for (let i = 1; i <= 8; i++) localPoses.push({ x: -1.05 * (1 - i / 8), z: 0, yaw: 0 });
  return localPoses;
}
const path = poses();
function maneuver(space, lot, sample, solidAt) {
  const yaw = space.headingRad,
    d = lot.aisle[0],
    e = lot.aisle[1];
  assert.ok(Math.abs((e.x - d.x) * Math.sin(yaw) - (e.z - d.z) * Math.cos(yaw)) < 0.001);
  assert.ok(Math.abs(dist(lot.aisle[1], lot.aisle[2]) - 4.8) < 0.001);
  const paved = [lot.aisle, space.poly];
  for (const pose of path) {
    const c = local(space.at, yaw, pose.x, pose.z),
      angle = yaw + pose.yaw;
    const ring = rect(c, angle, carSize.длина, carSize.ширина);
    for (const [i, a] of ring.entries())
      for (let k = 0; k < 10; k++) {
        const pt = mix(a, ring[(i + 1) % 4], k / 10);
        assert.ok(
          paved.some((poly) => checkPoint(pt, poly)),
          'swept body outside its own bay and carriageway at ' + key(pt),
        );
      }
    const hit = sample(c);
    assert.equal(
      глубинаКузова(solidAt(hit.height), { ...c, yaw: angle }, carSize),
      0,
      'car contact ' + key(c),
    );
    for (const axle of [1.32, -1.32])
      for (const side of [0.75, -0.75]) {
        const p = local(c, angle, axle, side);
        assert.equal(sample(p).material, 'asphalt', 'wheel off asphalt ' + key(p));
      }
  }
}

function wheelRun(lot, sample, solidAt) {
  const mid = center(lot.aisle),
    yaw = lot.spaces[0].headingRad,
    at = local(mid, yaw, -4, 0);
  const car = createCar(LOGAN, at.x, at.z, yaw);
  car.y = sample(at).height + LOGAN.cgHeight;
  const road = (x, z) => sample(q(x, z));
  settleOnGround(car, LOGAN, road);
  let length = 0,
    ticks = 0;
  while (ticks < 6000 && length < 8) {
    step(
      car,
      LOGAN,
      LOGAN.шина,
      road,
      { steer: 0, throttle: 0.35, brake: 0, handbrake: false, assist: false },
      PHYSICS_STEP,
    );
    assert.equal(car.wheels.filter((w) => w.down && w.load > 0).length, 4);
    assert.equal(глубинаКузова(solidAt(car.y), car, { длина: LOGAN.length, ширина: LOGAN.width }), 0);
    length = (car.x - at.x) * Math.cos(yaw) + (car.z - at.z) * Math.sin(yaw);
    ticks++;
  }
  assert.ok(length >= 8);
  return { metres: tidy(length), ticks, loadedWheels: 4 };
}

function residual(p, b, lots, world) {
  const inner = inset(
    b.poly,
    b.widths.map((w) => w + sidewalkWidth(w)),
  );
  const links = p.links.filter((l) => l.blockId === b.id),
    drive = links.filter((l) => l.kind === 'drive');
  // The raised crossing includes a 1.8 m descent behind the sidewalk. Ramp.poly
  // holds only its curb-side slope; the road renderer also lays the back slope.
  const rampSurfaces = p.ramps.filter(r => r.blockId === b.id && r.kind === 'drive').map(r => {
    const yaw = Math.atan2(r.b.z - r.a.z, r.b.x - r.a.x);
    const back = r.sidewalkWidthM + (r.riseM ? 1.8 : 0);
    return [r.a, r.b, local(r.b, yaw, 0, back), local(r.a, yaw, 0, back)];
  });
  const polygons = [
    ...rampSurfaces,
    ...p.yards.filter((y) => y.blockId === b.id).map((y) => y.poly),
    ...p.frontages[b.id].gardens.map((g) => g.poly),
    ...p.frontages[b.id].pavements.map((g) => g.poly),
    ...lots.flatMap((l) => [l.aisle, l.connection.poly, ...l.spaces.map((s) => s.poly)]),
    ...driveCorners(drive),
  ];
  const known = links.map((l) =>
    shape([l.a, l.b], l.kind === 'drive' ? 2.4 : l.kind === 'foot' ? 0.725 : 1.8),
  );
  const authorized = [...polygons.map((poly) => shape(poly)), ...known];
  const radius = Math.hypot(carSize.длина, carSize.ширина) / 2;
  const nodes = new Map(),
    reach = new Set(),
    stride = 4;
  const valid = (p) => глубинаКруга(world.solidAt(world.base(p.x, p.z)), p.x, p.z, radius) === 0;
  const lo = (axis) => Math.ceil(Math.min(...inner.map((p) => p[axis])) / stride) * stride;
  const hi = (axis) => Math.max(...inner.map((p) => p[axis]));
  for (let x = lo('x'); x < hi('x'); x += stride)
    for (let z = lo('z'); z < hi('z'); z += stride) {
      const pt = q(x, z);
      if (!inside(pt, inner) || !valid(pt)) continue;
      const k = x + ',' + z;
      nodes.set(k, pt);
      if (drive.some((l) => dist(pt, project(pt, l.a, l.b)) < 2.4)) reach.add(k);
    }
  for (const k of reach) {
    const a = nodes.get(k);
    for (const [dx, dz] of [
      [0, stride],
      [0, -stride],
      [stride, 0],
      [-stride, 0],
    ]) {
      const next = a.x + dx + ',' + (a.z + dz),
        end = nodes.get(next);
      if (end && !reach.has(next) && [0.25, 0.5, 0.75].every((t) => valid(mix(a, end, t)))) reach.add(next);
    }
  }
  const unassigned = { grass: 0, asphalt: 0 },
    example = {};
  for (const k of reach) {
    const pt = nodes.get(k),
      probe = shape([pt]);
    if (authorized.some((region) => conflict(probe, region))) continue;
    const mat = world.sample(pt).material;
    if (mat === 'grass' || mat === 'asphalt') {
      unassigned[mat] += stride * stride;
      example[mat] ??= pt;
    }
  }
  const large = [];
  for (const l of lots) {
    if (l.layout === 'parallel') continue;
    const size = area(l.aisle) + area(l.connection.poly) + l.spaces.reduce((a, s) => a + area(s.poly), 0);
    const c = center(l.aisle),
      edge = Math.min(...inner.map((a, i) => dist(c, project(c, a, inner[(i + 1) % inner.length]))));
    if (size >= 100 && edge >= 20)
      large.push({ block: b.id, at: measurePoint(c), areaM2: tidy(size), setbackM: tidy(edge) });
  }
  return { unassigned, example, large };
}

mkdirSync(output, { recursive: true });
if (!baseline) console.log('Negative controls:', controls());
for (const seed of seeds) {
  const p = generateDistrict('city', seed),
    blocks = p.blocks.filter((b) => b.fabric === 'center' && b.use !== 'park');
  const base = terrainSampler(p.site),
    surfaces = new Surfaces(base),
    props = new Instances();
  urbanGround(p, surfaces);
  streetLamps(p, props);
  const { rails, occupied } = publicSpaces(p, surfaces, props, (v) => base(v.x, v.z));
  const cache = surfaces.compileSampler(),
    sample = (pt) => cache(pt.x, pt.z, base(pt.x, pt.z));
  const poles = courtyardLamps(p, props, (x, z) => sample(q(x, z)), occupied);
  const { solidAt } = staticCollisions(p, rails, poles);
  const emptyAt = measureOccupancy ? staticCollisions({ ...p, parkedCars: [] }, rails, poles).solidAt : solidAt;
  const blockedByParkedCar = [];
  const rows = [],
    large = [],
    unassigned = { grass: 0, asphalt: 0 },
    example = {};
  let conventional = 0;
  for (const b of blocks) {
    const lots = p.parking.filter((l) => l.blockId === b.id);
    for (const l of lots) {
      if (l.layout !== 'parallel') {
        conventional += l.spaces.length;
        continue;
      }
      const gates = access(p, l),
        a = l.aisle[0],
        z = l.aisle[1];
      for (const t of [0.1, 0.5, 0.9]) {
        const c = mix(l.outerCurb.a, l.outerCurb.b, t), hit = sample(c);
        assert.equal(hit.material, 'curb');
        assert.ok(Math.abs(hit.height - base(c.x, c.z) - 0.048 - l.outerCurb.riseM) < 0.002);
      }
      assert.ok(l.spaces.length >= 1 && l.spaces.length <= 3);
      if (!rows.length) {
        const space = l.spaces.at(-1), angle = space.headingRad;
        const turned = { ...space, headingRad: angle + Math.PI / 2 };
        assert.throws(() => maneuver(turned, l, sample, emptyAt));
        const short = rect(local(space.at, angle, 0, -3.65), angle, 7.4, 4.8);
        assert.throws(() => maneuver(space, { ...l, aisle: short }, sample, emptyAt), /swept body/);
      }
      for (const space of l.spaces) {
        assert.ok(space.poly.every((v) => inside(v, b.poly)));
        maneuver(space, l, sample, emptyAt);
        if (measureOccupancy) {
          try {
            maneuver(space, l, sample, solidAt);
          } catch (error) {
            if (!(error instanceof assert.AssertionError) || !error.message.startsWith('car contact')) throw error;
            blockedByParkedCar.push({ block: b.id, at: measurePoint(space.at) });
          }
        }
        for (const house of p.buildings.filter((h) => h.blockId === b.id)) {
          assert.ok(
            !conflict(
              shape(space.poly),
              shape(house.poly, house.kind === 'school' || house.kind === 'nursery' ? 10 : 6),
            ),
          );
          assert.ok(house.doors.every((v) => !conflict(shape(space.poly), shape([v], 7))));
        }
      }
      const drive = p.links[l.connection.driveIndex],
        bearing = Math.atan2(drive.b.z - drive.a.z, drive.b.x - drive.a.x);
      assert.ok(Math.abs(Math.sin(bearing - l.spaces[0].headingRad)) < 0.001);
      rows.push({
        block: b.id,
        drive: l.connection.driveIndex,
        gates,
        at: l.spaces.map((s) => measurePoint(s.at)),
        headingDeg: tidy((l.spaces[0].headingRad * 180) / Math.PI),
        lengthM: tidy(dist(a, z)),
        ...(!rows.length ? { physics: wheelRun(l, sample, emptyAt) } : {}),
      });
    }
    const result = residual(p, b, lots, { base, sample, solidAt });
    large.push(...result.large);
    for (const k of ['grass', 'asphalt']) {
      unassigned[k] += result.unassigned[k];
      example[k] ??= result.example[k];
    }
  }
  const parallel = rows.reduce((n, r) => n + r.at.length, 0);
  if (!baseline) assert.ok(rows.length > 0, 'No parallel parking in sample city ' + seed);
  const report = {
    seed,
    blocks: blocks.length,
    conventional,
    parallel,
    rows,
    large,
    unassigned,
    example,
    posesPerBay: path.length,
    ...(measureOccupancy ? { passableWithCars: parallel - blockedByParkedCar.length, blockedByParkedCar } : {}),
  };
  writeFileSync(join(output, seed + '.json'), JSON.stringify(report) + '\n');
  console.log(seed, conventional, parallel, rows.length, large.length, unassigned);
}
