import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const sections = process.argv.includes('--sections');
const reference = process.env.BASELINE_SECTIONS
  ? (await readFile(process.env.BASELINE_SECTIONS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  : null;
const server = await createServer({
  root: process.env.WORLD_ROOT,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.CHROMIUM_PATH });
  const seeds = [44, 170121, 3911727596, 1731380363];
  if (!sections) seeds.push(1367993042);
  for (const seed of seeds) {
    const page = await browser.newPage();
    try {
      await page.route('**/frontage-check', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<title>Frontages</title>' }),
      );
      await page.goto(server.resolvedUrls.local[0] + 'frontage-check');
      const result = await page.evaluate(
        async ({ seed, sections }) => {
          const { generateDistrict } = await import('/src/city/moscow/district.ts');
          const { buildMoscowWorld } = await import('/src/city/moscow/native-world.ts');
          const { полеТравы, растётЛи } = await import('/src/растения/поле.ts');
          const { center, dist, mix, project, inset, inside, sidewalkWidth } = await import(
            '/src/city/moscow/geometry.ts'
          );
          const p = generateDistrict('city', seed),
            w = buildMoscowWorld(p, new URLSearchParams());
          if (sections) {
            const samples = [];
            for (const [i, block] of p.blocks.entries()) {
              if (block.fabric !== 'center') continue;
              const back = inset(
                block.poly,
                block.widths.map((v) => v + sidewalkWidth(v)),
              );
              for (const h of p.buildings.filter((b) => b.blockId === i))
                h.poly.forEach((a, j) => {
                  const b = h.poly[(j + 1) % h.poly.length],
                    length = dist(a, b);
                  if (length < 8) return;
                  back.forEach((c, k) => {
                    const d = back[(k + 1) % back.length],
                      e = project(a, c, d),
                      f = project(b, c, d);
                    const depth = Math.max(dist(a, e), dist(b, f));
                    if (
                      depth <= 5 ||
                      depth > 10 ||
                      dist(e, f) < length * 0.96 ||
                      inside(mix(mix(a, b, 0.5), mix(e, f, 0.5), 0.05), h.poly)
                    )
                      return;
                    for (let l = 0; l < 3; l++)
                      for (let v = 0; v < 3; v++) {
                        const u = (l + 0.5) / 3,
                          at = mix(mix(a, b, u), mix(e, f, u), (v + 0.5) / 3);
                        samples.push([h.id, j, k, l, v, w.sample(at.x, at.z).material]);
                      }
                  });
                });
            }
            return { seed, samples };
          }
          const opt = { покрытие: w.grassCover, растётВ: w.grassGrowsAt };
          const turf = (at) =>
            растётЛи(
              полеТравы(
                w.surface,
                null,
                { x0: Math.floor(at.x) - 1, z0: Math.floor(at.z) - 1, ширина: 3, глубина: 3 },
                opt,
              ),
              at.x,
              at.z,
            );
          const failures = [],
            counts = { beds: 0, parkBeds: 0, rails: 0, aprons: 0, doorSteps: 0, clearGrass: 0, curbJoins: 0 };
          const check = (ok, type, at) => {
            if (!ok) failures.push({ type, at });
          };
          const sample = (list) =>
            list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 14)) === 0).slice(0, 16);
          const root = new Map(w.plantings.map((s) => [s.x + ',' + s.z, s]));
          let maxLip = 0;
          for (const fabric of ['center', 'micro', 'estate']) {
            const blocks = p.frontages.filter((_, i) => p.blocks[i].fabric === fabric);
            for (const bed of sample(blocks.flatMap((b) => b.gardens))) {
              const mid = center(bed.poly);
              check(!turf(mid), 'lawn through mulch', mid);
              counts.beds++;
              check(
                bed.shrubs.every((s) => root.has(s.at.x + ',' + s.at.z)),
                'missing native plant',
                mid,
              );
              if (bed.rail) {
                const at = mix(bed.rail.a, bed.rail.b, 0.5);
                check(w.blocked(at, 0.25), 'rail has no collision', at);
                counts.rails++;
              }
              const h = p.buildings.find((b) => b.id === bed.building),
                e = h.entrances[bed.door],
                l = p.links[e.linkIndex];
              const far = dist(l.a, e.at) > dist(l.b, e.at) ? l.a : l.b,
                range = dist(far, e.at);
              for (let d = 0.8; d < Math.min(7, range); d += 0.65) {
                const at = mix(e.at, far, d / range);
                check(!w.blocked(at, 0.3), 'blocked door route', at);
                check(!turf(at), 'grass through door route', at);
                counts.doorSteps++;
              }
            }
            for (const v of sample(blocks.flatMap((b) => b.pavements))) {
              if (!v.poly.length) continue;
              const at = center(v.poly);
              // Narrow strips can be smaller than a 25 cm native grass cell.
              if (v.poly.every((a, i) => dist(at, project(at, a, v.poly[(i + 1) % v.poly.length])) > 0.3)) {
                check(!turf(at), 'grass through paving', at);
                counts.aprons++;
              }
            }
            for (const patch of sample(blocks.flatMap((b) => b.pavements).filter((p) => p.joinsSidewalk))) {
              const [a, b, c, d] = patch.poly;
              for (const t of [0.15, 0.5, 0.85]) {
                const edge = mix(c, d, t), inner = mix(b, a, t), len = dist(edge, inner);
                if (len < 0.4) continue;
                const x = mix(edge, inner, 0.045 / len), y = mix(edge, inner, -0.045 / len);
                const left = w.sample(x.x, x.z), right = w.sample(y.x, y.z);
                if (right.material !== 'sidewalk' || w.blocked(x, 0.3) || w.blocked(y, 0.3)) continue;
                const diff = Math.abs(left.height - right.height);
                maxLip = Math.max(maxLip, diff);
                counts.curbJoins++;
                check(diff < 0.045, 'vertical edge at sidewalk', edge);
              }
            }
            const trees = p.trees.filter((t) => p.blocks[t.blockId].fabric === fabric && !t.streetRow);
            for (const t of sample(trees)) {
              const at = t.at;
              check(
                [
                  [1, 0],
                  [-1, 0],
                  [0, 1],
                  [0, -1],
                ].some(([x, z]) => turf({ x: at.x + x, z: at.z + z })),
                'lost lawn around tree',
                at,
              );
              counts.clearGrass++;
            }
          }
          for (const park of p.parkAvenues)
            for (const b of sample(park.beds)) {
              const at = center(b.poly);
              check(!turf(at), 'grass through park bed', at);
              counts.parkBeds++;
            }
          return { seed, counts, maxLip, failures };
        },
        { seed, sections },
      );
      if (sections && reference) {
        const previous = reference.find((s) => s.seed === seed)?.samples;
        assert(previous && previous.length === result.samples.length);
        const transitions = {};
        for (const [i, sample] of result.samples.entries()) {
          const old = previous[i];
          assert.deepEqual(old.slice(0, -1), sample.slice(0, -1));
          const from = old.at(-1),
            to = sample.at(-1);
          if (from === 'asphalt')
            assert.equal(to, from, 'Paving encroached on a driveway at ' + old.slice(0, -1));
          const key = from + '_' + to;
          transitions[key] = (transitions[key] ?? 0) + 1;
        }
        console.log(JSON.stringify({ seed, samples: previous.length, transitions }));
        continue;
      }
      console.log(JSON.stringify(result));
      if (sections) continue;
      assert(result.counts.beds > 3 && result.counts.rails && result.counts.doorSteps && result.counts.curbJoins);
      assert.deepEqual(result.failures, []);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
