// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-crossfall.mjs /path/to/baseline > crossfall.json
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const baseline = process.argv[2];
assert.ok(baseline, 'Expected the baseline checkout with npm dependencies');
const seeds = [2354163086, 351047172, 306050186];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const sides = {};
try {
  for (const [label, root] of [['before', resolve(baseline)], ['after', resolve('.')]]) {
    const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false } });
    try {
      await server.listen();
      sides[label] = [];
      for (const seed of seeds) {
        const page = await browser.newPage();
        try {
          await page.route('**/crossfall-test', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
          await page.goto(new URL('/crossfall-test', server.resolvedUrls.local[0]).href);
          const result = await page.evaluate(async seed => {
            const { buildMoscowWorld, loadMoscowPlan } = await import('/src/city/moscow/native-world.ts');
            const { selectedSpawn } = await import('/src/city/moscow/drive-space.ts');
            const { elevation } = await import('/src/city/moscow/terrain.ts');
            const { dist, mix } = await import('/src/city/moscow/geometry.ts');
            const plan = await loadMoscowPlan('city', seed);
            const world = buildMoscowWorld(plan, new URLSearchParams());
            const apron = [], driveways = [], crossings = [], bridge = [];
            const height = (x, z) => world.sample(x, z).height;
            function point(a, b, t, offset) {
              const p = mix(a, b, t), len = dist(a, b);
              return { x: p.x + (a.z - b.z) * offset / len, z: p.z + (b.x - a.x) * offset / len };
            }
            for (const s of plan.streets) if (s.width >= 15) {
              const half = s.width / 2;
              for (const t of [0.2, 0.38, 0.56, 0.74, 0.92]) for (const side of [-1, 1]) {
                for (const offset of [0.02, 0.4, 1.15, 2.1]) {
                  const q = point(s.a, s.b, t, side * (half + offset));
                  apron.push(height(q.x, q.z));
                }
              }
            }
            for (const e of plan.entries) {
              const { a, b, width } = plan.streets[e.streetId], len = dist(a, b);
              for (const d of [-3, 0, 3]) for (const v of [-width / 2 + 1.75, width / 2 - 1.75]) {
                const p = point(a, b, (e.stationM + d) / len, v);
                driveways.push(height(p.x, p.z));
              }
            }
            for (const c of plan.crossings) {
              const [a, b] = c.curbs;
              for (const t of [0.08, 0.26, 0.5, 0.74, 0.92]) {
                const p = mix(a, b, t);
                crossings.push(height(p.x, p.z));
              }
            }
            let curvedQuayTurn = 0;
            for (const road of plan.shore?.roads ?? []) {
              if (road.kind !== 'bridge' && road.kind !== 'ramp' && road.kind !== 'quay') continue;
              let turn = 0, previous;
              for (let i = 1; i < road.points.length; i++) {
                const a = road.points[i - 1], b = road.points[i];
                const yaw = Math.atan2(b.z - a.z, b.x - a.x);
                if (previous !== undefined) turn += Math.abs(Math.atan2(Math.sin(yaw - previous), Math.cos(yaw - previous)));
                previous = yaw;
                if (i % 7 !== 1) continue;
                const y = (a.y + b.y) / 2;
                for (const v of [-road.widthM / 4, road.widthM / 4]) {
                  const p = point(a, b, 0.5, v), hit = world.sample(p.x, p.z, y);
                  bridge.push(hit.height);
                }
              }
              if (road.kind === 'quay') curvedQuayTurn = Math.max(curvedQuayTurn, turn);
            }
            let control;
            if (seed === 2354163086) {
              const start = selectedSpawn(plan, 'city-79', 0.08, 1), road = plan.streets[79];
              const ux = Math.cos(start.yaw), uz = Math.sin(start.yaw), lane = road.width / 2 - 1.75;
              const at = (s, v) => ({ x: start.x + ux * s - uz * (v - lane), z: start.z + uz * s + ux * (v - lane) });
              const level = (s, v) => { const p = at(s, v); return height(p.x, p.z); };
              const natural = (s, v) => { const p = at(s, v); return elevation(plan.site, p.x, p.z); };
              const rows = [];
              for (let m = 0; m <= 300; m++) {
                const p = at(m, lane), hit = world.sample(p.x, p.z);
                rows.push({ m, y: hit.height, material: hit.material,
                  long: 1000 * (level(m + 1, lane) - level(m - 1, lane)) / 2,
                  cross: 1000 * (level(m, lane + 0.75) - level(m, lane - 0.75)) / 1.5,
                  left: 1000 * (level(m, -lane + 0.75) - level(m, -lane - 0.75)) / 1.5,
                  survey: 1000 * (natural(m, lane + 0.75) - natural(m, lane - 0.75)) / 1.5,
                  normal: 1000 * (hit.nx * uz - hit.nz * ux) / hit.ny,
                });
              }
              const { createCar, step, settleOnGround, PHYSICS_STEP } = await import('/src/car/car.ts');
              const { LOGAN } = await import('/src/car/passport.ts');
              const { createDriver } = await import('/src/car/controls.ts');
              function handsOff(isolate) {
                const p = LOGAN, dt = PHYSICS_STEP, car = createCar(p, start.x, start.z, start.yaw);
                car.y = level(0, lane) + p.cgHeight;
                const sample = isolate ? (x, z) => {
                  // Counterfactual with the very same longitudinal profile,
                  // extended perpendicular to its straight travel axis.
                  const s = ux * (x - start.x) + uz * (z - start.z);
                  const grade = level(s + 0.5, lane) - level(s - 0.5, lane), n = Math.hypot(1, grade);
                  return { height: level(s, lane), nx: -ux * grade / n, ny: 1 / n, nz: -uz * grade / n, material: 'asphalt' };
                } : (x, z) => world.sample(x, z, car.y);
                if (!isolate) sample.singlePlane = (x, y, z, r) => world.singlePlane(x, y, z, r, car.y);
                settleOnGround(car, p, sample);
                const driver = createDriver(document.body, undefined, 'cockpit');
                dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
                let m = 0, v = 0, halfLane = null;
                const trace = [];
                try {
                  for (let i = 0; i < 18000 && m < 300 && Math.abs(v) < 3.5; i++) {
                    const controls = driver.read(dt, Math.hypot(car.vx, car.vz), null);
                    step(car, p, p.шина, sample, { ...controls, direction: 'forward' }, dt);
                    m = ux * (car.x - start.x) + uz * (car.z - start.z);
                    v = ux * (car.z - start.z) - uz * (car.x - start.x);
                    if (Math.abs(v) >= 1.75 && halfLane === null) halfLane = m;
                    if (!trace.length || m - trace.at(-1).m > 20) trace.push({ m, v });
                  }
                } finally { driver.detach(); }
                return { m, v, halfLane, trace };
              }
              control = { width: road.width, length: dist(road.a, road.b), rows,
                naturalCar: handsOff(false), noCrossfall: handsOff(true) };
            }
            return { seed, triangles: world.surface.stats.triangles, apron, driveways, crossings, bridge,
              curvedQuayTurnDeg: curvedQuayTurn * 180 / Math.PI, control };
          }, seed);
          sides[label].push(result);
          process.stderr.write(`${label} ${seed}\n`);
        } finally { await page.close(); }
      }
    } finally { await server.close(); }
  }
} finally { await browser.close(); }

const bySeed = [];
for (const [i, a] of sides.after.entries()) {
  const b = sides.before[i];
  const delta = k => {
    assert.equal(a[k].length, b[k].length);
    return a[k].reduce((max, v, j) => Math.max(max, Math.abs(v - b[k][j])), 0);
  };
  bySeed.push({ seed: a.seed, triangleDelta: a.triangles - b.triangles,
    apronDelta: delta('apron'), drivewayDelta: delta('driveways'), crossingDelta: delta('crossings'),
    bridgeDelta: delta('bridge'), curvedQuayTurnDeg: a.curvedQuayTurnDeg });
}
const after = sides.after[0].control, before = sides.before[0].control;
console.log(JSON.stringify({ bySeed, before, after }, null, 2));
assert.equal(after.rows.length, 301);
assert.ok(after.rows.every(r => r.material === 'asphalt' && Math.abs(r.cross + 20) < 0.9 && Math.abs(r.left - 20) < 0.9));
// Measure the downhill drift before the Logan reaches the curb.
const first100M = after.naturalCar.trace.find(({ m }) => m >= 100);
assert.ok(first100M && first100M.v > 0.3, 'Expected the unsteered Logan to drift toward the gutter in its first 100 m');
assert.ok(Math.abs(before.noCrossfall.v) < 0.005 && Math.abs(after.noCrossfall.v) < 0.005);
for (const s of bySeed) {
  assert.ok(s.apronDelta < 0.004 && s.drivewayDelta < 0.004 && s.crossingDelta < 0.004, JSON.stringify(s));
  assert.ok(s.bridgeDelta < 0.004, JSON.stringify(s));
}
