// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-terrain-browser.mjs /path/to/baseline /path/to/new/output
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const [baseline, output, filter] = process.argv.slice(2);
assert.ok(baseline && output, 'Expected a baseline checkout with npm dependencies and an output path');
await mkdir(output, { recursive: true });
const routes = [
  { id: 'terrace', seed: 3974987321, street: 'city-73', along: 0.13, metres: 218, walk: 10 },
  { id: 'avenue', seed: 2354163086, street: 'city-79', along: 0.08, metres: 300, keepLane: true },
  { id: 'divide', seed: 306050186, street: 'city-117', along: 0.13, metres: 250 },
  { id: 'bridge', seed: 351047172, street: 'water-river-bridge', along: 0.09, metres: 160 },
  { id: 'viaduct', seed: 2354163086, street: 'water-high-bridge', along: 0.12, metres: 200 },
].filter(r => !filter || filter.split(',').includes(r.id));
assert.ok(routes.length, 'No matching routes');

function replaceOnce(source, marker, replacement) {
  assert.equal(source.split(marker).length, 2, `Missing test marker ${marker}`);
  return source.replace(marker, replacement);
}
function probes(root) {
  return {
    name: 'terrain-evidence', enforce: 'pre',
    transform(source, id) {
      if (id === root + '/src/main.ts') {
        const marker = 'const moscow = isMoscow ? await loadCity() : null;';
        return replaceOnce(source, marker, `${marker}
          Object.assign(window, { terrainWorld: moscow, terrainFoot: () => walker?.ground, terrainDriver: () => driver });`);
      }
      if (id === root + '/src/render.ts') {
        // Request one ordinary game frame and read it immediately before WebGL
        // clears its back buffer. Run the controllers at full speed between frames.
        const marker = 'if (безКадра) return;\n    renderer.render(scene, camera);';
        return replaceOnce(source, marker, `if (безКадра && !window.terrainCapture) return;
          renderer.render(scene, camera);
          if (window.terrainCapture) {
            const send = window.terrainCapture;
            window.terrainCapture = undefined;
            send({ data: renderer.domElement.toDataURL('image/jpeg', 0.92), cost: window.__стоимостьКадра() });
          }`);
      }
    },
  };
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'] });
const results = [];
try {
  for (const [label, root] of [['before', resolve(baseline)], ['after', resolve('.')]]) {
    const server = await createServer({ root, logLevel: 'error', plugins: [probes(root)],
      server: { host: '127.0.0.1', port: 0, hmr: false } });
    try {
      await server.listen();
      for (const route of routes) {
        const page = await browser.newPage({ viewport: { width: 1020, height: 640 }, deviceScaleFactor: 1 });
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => {
          if (m.type() === 'error' && /shader|WebGLProgram/i.test(m.text())) errors.push(m.text());
        });
        await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, r => r.abort());
        const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 150000, polling: 120 });
        async function capture(name) {
          const { data, cost } = await page.evaluate(() => new Promise(resolve => { window.terrainCapture = resolve; }));
          const file = `${route.id}-${label}-${name}.jpg`;
          const bytes = Buffer.from(data.split(',')[1], 'base64');
          assert.ok(bytes.length > 15000, 'Blank game frame');
          await writeFile(join(output, file), bytes);
          return { file, cost };
        }
        try {
          const url = new URL(server.resolvedUrls.local[0]);
          url.search = new URLSearchParams({ scene: 'Москва', mode: 'city', seed: route.seed, street: route.street,
            along: route.along, direction: 1, quality: 'high', кадр: 'нет' });
          await page.goto(url.href, { waitUntil: 'domcontentloaded' });
          await wait(() => window.__ready && window.__moscow?.()?.driving && window.__car().sim > 0);
          const geometry = await page.evaluate(async () => {
            const w = window.terrainWorld, p = w.plan;
            const { elevation } = await import('/src/city/moscow/terrain.ts');
            const { facadeThreshold } = await import('/src/city/moscow/facades-3d.ts');
            const { center, dist, mix } = await import('/src/city/moscow/geometry.ts');
            const base = (x, z) => elevation(p.site, x, z);
            let parkError = 0, parksMeasured = 0, treeError = 0, doorsMeasured = 0, thresholdRise = 0;
            let largestFootprintRelief = 0, bridgeGrade = 0, joinStep = 0, pierClearance = 0;
            for (const lot of p.parking) {
              const ctr = center(lot.aisle);
              for (const at of [ctr, ...lot.aisle.map(v => mix(ctr, v, 0.65))]) {
                const nominal = base(at.x, at.z), hit = w.sample(at.x, at.z, nominal);
                // Other raised features, such as a footpath, can cross the aisle.
                if (hit.material !== 'asphalt' && hit.material !== 'grass') continue;
                parkError = Math.max(parkError, Math.abs(hit.height - nominal - 0.048));
                parksMeasured++;
              }
            }
            for (const t of w.plantings) treeError = Math.max(treeError, Math.abs(w.sample(t.x, t.z, t.низ).height - t.низ));
            for (const b of p.buildings) {
              const ys = b.poly.map(at => base(at.x, at.z));
              largestFootprintRelief = Math.max(Math.max(...ys) - Math.min(...ys), largestFootprintRelief);
              for (const e of b.entrances) {
                const walk = w.pedestrianStart(new URLSearchParams({ building: b.id, door: e.doorIndex }));
                if (!walk) continue;
                const y = facadeThreshold((x, z) => w.sample(x, z).height, e.at, e.outward, e.widthM / 2).top;
                thresholdRise = Math.max(thresholdRise, Math.abs(y - walk.y));
                doorsMeasured++;
              }
            }
            for (const r of p.shore?.roads ?? []) for (let i = 1; i < r.points.length; i++) {
              const a = r.points[i - 1], b = r.points[i];
              bridgeGrade = Math.max(bridgeGrade, Math.abs(a.y - b.y) / dist(a, b));
            }
            for (const join of p.shore?.cityJoins ?? []) {
              const { x, z, y } = join.at;
              joinStep = Math.max(joinStep, Math.abs(w.sample(x, z + 0.12, y).height - w.sample(x, z - 0.12, y).height));
            }
            const level = p.shore?.gradeSeparation;
            if (level) {
              const { x, z } = level.at;
              pierClearance = w.sample(x, z, level.upperY).height - w.sample(x, z, level.lowerY).height;
            }
            return { kind: p.site.kind, shore: p.shore?.variant, buildings: p.buildings.length,
              nativeTriangles: w.surface.stats.triangles, coverTriangles: w.grassCover.stats.triangles,
              parkError, parksMeasured, treeError, plantsMeasured: w.plantings.length, doorsMeasured, thresholdRise,
              largestFootprintRelief, bridgeGrade, joinStep, pierClearance };
          });
          const start = await page.evaluate(() => window.__car());
          const entry = await capture('entry');
          await page.keyboard.down('w');
          const move = await page.evaluate(async ({ start, metres, keepLane }) => {
            const ends = performance.now() + 120000, trace = [], frames = [];
            const driver = keepLane ? window.terrainDriver() : undefined;
            let distance = 0, previous = performance.now(), steer = 0, maxDrift = 0;
            driver?.gripRim(true);
            try {
              while (distance < metres && performance.now() < ends) {
                const now = await new Promise(requestAnimationFrame);
                const c = window.__car(), ground = window.terrainWorld.sample(c.x, c.z, c.y);
                const dx = c.x - start.x, dz = c.z - start.z;
                const drift = dz * Math.cos(start.yaw) - dx * Math.sin(start.yaw);
                distance = Math.hypot(dx, dz);
                maxDrift = Math.max(maxDrift, Math.abs(drift));
                if (driver) {
                  // Apply small corrections through the cockpit rim controller,
                  // as the same crossfall can carry a hands-off car off the lane.
                  const angle = c.yaw - start.yaw;
                  const error = Math.atan2(Math.sin(angle), Math.cos(angle));
                  const next = Math.max(-0.15, Math.min(0.15, -0.045 * drift - 0.55 * error));
                  driver.turnRim(next - steer);
                  steer = next;
                }
                if (distance > 10) frames.push(now - previous);
                previous = now;
                if (!trace.length || distance >= trace.at(-1).distance + 5 || distance >= metres) {
                  trace.push({ distance, y: c.y, ground: ground.height, pitch: c.pitch, speed: c.speed,
                    loads: c.loads, material: c.materials });
                }
              }
            } finally { driver?.gripRim(false); }
            frames.sort((a, b) => a - b);
            return { trace, distance, maxDrift, frames: frames.length, medianMs: frames[Math.floor(frames.length / 2)],
              p95Ms: frames[Math.floor(frames.length * 0.95)] };
          }, { start, metres: route.metres, keepLane: route.keepLane });
          await page.keyboard.up('w');
          assert.ok(move.distance >= route.metres, `${route.id} only moved ${move.distance} m`);
          assert.ok(move.trace.every(s => s.loads.filter(load => load > 100).length >= 3), 'Wheels lost support');
          if (route.keepLane) assert.ok(move.maxDrift < 0.75, 'Lane control exceeded 0.75 m');
          const drive = await capture('drive');
          let walk, foot;
          if (route.walk) {
            await page.keyboard.down('Space');
            await wait(() => Math.abs(window.__car().speed) < 0.3);
            await page.keyboard.up('Space');
            await page.keyboard.press('e');
            await wait(() => window.__walker());
            const from = await page.evaluate(() => ({ ...window.__walker(), y: window.terrainFoot() }));
            await page.keyboard.down('w');
            await wait(({ x, z, metres }) => Math.hypot(window.__walker().x - x, window.__walker().z - z) >= metres,
              { ...from, metres: route.walk });
            await page.keyboard.up('w');
            foot = await page.evaluate(() => {
              const p = window.__walker(), y = window.terrainFoot();
              return { x: p.x, z: p.z, y, error: window.terrainWorld.sample(p.x, p.z, y).height - y };
            });
            walk = { distance: Math.hypot(foot.x - from.x, foot.z - from.z), rise: foot.y - from.y, error: foot.error };
            assert.ok(Math.abs(walk.error) < 0.015, 'Pedestrian left the supporting surface');
          }
          assert.deepEqual(errors, []);
          assert.ok(geometry.parksMeasured > 30 && geometry.doorsMeasured > 100 && geometry.plantsMeasured > 500);
          assert.ok(geometry.treeError < 0.04 && geometry.joinStep < 0.15 && geometry.bridgeGrade < 0.086);
          if (geometry.shore === 'interchange') assert.ok(geometry.pierClearance > 4.5);
          if (label === 'after') assert.ok(geometry.parkError < 0.003, 'Paved aisle diverges from its survey planes');
          const result = { label, ...route, geometry, entry, drive, move, walk };
          results.push(result);
          await writeFile(join(output, 'routes.json'), JSON.stringify({ browser: browser.version(), results }, null, 2));
          console.log(label, route.id, geometry, move.distance, walk);
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }
