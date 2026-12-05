import { chromium } from 'playwright';
import { createServer } from 'vite';

const seeds = process.argv.slice(2).map(Number);
const server = await createServer({
  root: process.env.WORLD_ROOT,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.CHROMIUM_PATH });
  for (const seed of seeds.length
    ? seeds
    : [
        2354163086, 3222181716, 616422570, 306050186, 3270427717, 3974987321, 880720651, 419919375,
        3932510201, 4043431258, 484051484, 2612435707,
      ]) {
    const page = await browser.newPage();
    try {
      await page.route('**/walking-survey', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<title>Walking survey</title>' }),
      );
      await page.goto(server.resolvedUrls.local[0] + 'walking-survey');
      const report = await page.evaluate(async (seed) => {
        const { generateDistrict } = await import('/src/city/moscow/district.ts');
        const { buildMoscowWorld } = await import('/src/city/moscow/native-world.ts');
        const { terrainSampler } = await import('/src/city/moscow/terrain.ts');
        const { center, dist, mix, project } = await import('/src/city/moscow/geometry.ts');
        const { shape, conflict } = await import('/src/city/moscow/courtyard.ts');
        const { facadeThreshold } = await import('/src/city/moscow/facades-3d.ts');
        const plan = generateDistrict('city', seed);
        const world = buildMoscowWorld(plan, new URLSearchParams());
        const surface = (x, z) => world.sample(x, z).height;
        const terrain = terrainSampler(plan.site);
        const readings = {};
        function measure(kind, value, limit, detail) {
          const r = (readings[kind] ??= { samples: 0, failed: 0, max: 0, worst: null, firstFailure: null });
          r.samples++;
          if (value > r.max) {
            r.max = value;
            r.worst = detail;
          }
          if (value > limit) {
            r.failed++;
            r.firstFailure ??= detail;
          }
        }
        // The two footsteps span 9 cm of real pavement. Keep both absolute and
        // terrain-relative elevations so a hill is distinguishable from a lip.
        function seam(kind, foot, walk, feature, edge) {
          const from = world.sample(foot.x, foot.z),
            to = world.sample(walk.x, walk.z);
          if (!['sidewalk', 'curb', 'asphalt'].includes(to.material)) return;
          const dh = from.height - to.height;
          const residual = dh - (terrain(foot.x, foot.z) - terrain(walk.x, walk.z));
          const detail = {
            feature,
            edge,
            footY: from.height,
            walkY: to.height,
            residual,
            materials: [from.material, to.material],
          };
          measure(kind, Math.abs(dh), 0.045, detail);
          measure(kind + 'Residual', Math.abs(residual), 0.045, detail);
        }
        for (const [index, ramp] of plan.ramps.entries()) {
          if (ramp.kind !== 'drive') continue;
          const middle = mix(ramp.a, ramp.b, 0.5),
            ux = (ramp.b.x - ramp.a.x) / ramp.widthM,
            uz = (ramp.b.z - ramp.a.z) / ramp.widthM;
          const end = ramp.sidewalkWidthM + (ramp.riseM ? 1.8 : 0) + 0.1;
          for (const wheel of [-0.78, 0, 0.78]) {
            let previous;
            for (let depth = -0.12; depth <= end; depth += 0.04) {
              const x = middle.x + ux * wheel - uz * depth,
                z = middle.z + uz * wheel + ux * depth;
              const h = surface(x, z) - terrain(x, z);
              if (previous !== undefined)
                measure('driveStep', Math.abs(h - previous), 0.011, { index, x, z, wheel, depth });
              previous = h;
            }
          }
        }
        for (const [index, lot] of plan.parking.entries())
          for (const poly of [lot.connection.poly, lot.aisle, ...lot.spaces.map((s) => s.poly)]) {
            const c = center(poly);
            for (const at of [c, ...poly.map((v) => mix(c, v, 0.8))])
              measure('parkingHeight', Math.abs(surface(at.x, at.z) - terrain(at.x, at.z) - 0.048), 0.004, {
                index,
                at,
              });
          }
        for (const h of plan.humps) {
          for (const along of [-2.8, -2.2, -1.6, 0, 1.6, 2.2, 2.8])
            for (const across of [-h.width / 2 + 0.14, -1.8, 0, 1.8, h.width / 2 - 0.14]) {
              const x = h.at.x + h.axis.x * along - h.axis.z * across,
                z = h.at.z + h.axis.z * along + h.axis.x * across;
              const rise = Math.max(
                0,
                Math.min(
                  0.07,
                  ((2.8 - Math.abs(along)) * 0.07) / 1.2,
                  (h.width / 2 - Math.abs(across)) * 0.25,
                ),
              );
              measure('humpHeight', Math.abs(surface(x, z) - terrain(x, z) - 0.048 - rise), 1e-6, {
                crossing: h.crossingId,
                x,
                z,
              });
            }
        }
        for (const [block, front] of plan.frontages.entries()) {
          for (const p of front.pavements.filter((p) => p.joinsSidewalk)) {
            const [a, b, c, d] = p.poly,
              count = Math.max(2, Math.ceil(dist(c, d) / 0.5));
            for (let i = 0; i < count; i++) {
              const t = (i + 0.5) / count,
                edge = mix(d, c, t),
                inner = mix(a, b, t),
                depth = dist(edge, inner);
              if (depth < 0.15) continue;
              seam(
                'frontage',
                mix(edge, inner, 0.045 / depth),
                mix(edge, inner, -0.045 / depth),
                p.building,
                edge,
              );
            }
          }
          const links = plan.links.filter((l) => l.blockId === block);
          const curbs = plan.curbs.filter((c) => c.blockId === block);
          for (const link of links.filter((l) => l.kind === 'foot' && !('shorePathId' in l))) {
            const len = dist(link.a, link.b);
            for (const curb of curbs) {
              const span = dist(curb.a, curb.b),
                ux = (curb.b.x - curb.a.x) / span,
                uz = (curb.b.z - curb.a.z) / span;
              const depth = (p) => (p.z - curb.a.z) * ux - (p.x - curb.a.x) * uz - curb.sidewalkWidthM;
              const da = depth(link.a),
                db = depth(link.b);
              if (da * db >= 0) continue;
              const t = da / (da - db);
              if (Math.min(t, 1 - t) * len < 0.046) continue;
              const edge = mix(link.a, link.b, t),
                station = (edge.x - curb.a.x) * ux + (edge.z - curb.a.z) * uz;
              if (station < 0.08 || station > span - 0.08) continue;
              const delta = (Math.sign(db - da) * 0.045) / len;
              seam(
                'yardPath',
                mix(link.a, link.b, t + delta),
                mix(link.a, link.b, t - delta),
                plan.links.indexOf(link),
                edge,
              );
            }
          }
          const keepClear = [
            ...links
              .filter((l) => l.kind === 'drive')
              .map((l) => ({ kind: 'driveGarden', area: shape([l.a, l.b], 3.15) })),
            ...plan.parking
              .filter((lot) => lot.blockId === block)
              .flatMap((lot) =>
                [lot.connection.poly, lot.aisle, ...lot.spaces.map((s) => s.poly)].map((poly) => ({
                  kind: 'parkingGarden',
                  area: shape(poly, 0.5),
                })),
              ),
          ];
          for (const garden of front.gardens) {
            const bed = shape(garden.poly);
            for (const { kind, area } of keepClear)
              measure(kind, Number(conflict(bed, area)), 0, {
                building: garden.building,
                bed: bed.points[0],
                route: area.points[0],
              });
          }
        }
        for (const b of plan.buildings)
          for (const e of b.entrances) {
            const n = e.outward,
              at = e.at,
              front = { x: at.x + n.x * 0.36, z: at.z + n.z * 0.36 };
            const sill = facadeThreshold(surface, at, n, e.widthM / 2).top;
            measure('entryLip', Math.abs(sill - surface(front.x, front.z)), 0.1, {
              building: b.id,
              door: e.doorIndex,
              at: front,
            });
            if (e.linkIndex === null) continue;
            const link = plan.links[e.linkIndex],
              end = dist(at, link.a) > dist(at, link.b) ? link.a : link.b;
            const length = dist(at, end);
            for (let d = 0.8; d < Math.min(7, length); d += 0.35) {
              const point = mix(at, end, d / length);
              measure('blockedDoor', Number(world.blocked(point, 0.3)), 0, {
                building: b.id,
                door: e.doorIndex,
                at: point,
              });
            }
          }
        for (const sign of plan.signs.filter((s) => s.kind === 'speed-hump' || s.kind === 'speed-limit')) {
          const street = plan.streets[sign.streetIndex],
            road = project(sign.pole, street.a, street.b);
          const walk = mix(road, sign.pole, (street.width / 2 + 1.2) / dist(road, sign.pole));
          measure('blockedSign', Number(world.blocked(walk, 0.35)), 0, { sign: sign.id, at: walk });
        }
        return { seed, readings };
      }, seed);
      console.log(JSON.stringify(report));
      if (Object.values(report.readings).some((r) => r.failed)) process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
