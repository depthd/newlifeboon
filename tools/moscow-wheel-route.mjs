// node tools/moscow-wheel-route.mjs /path/to/baseline [route-query] [metres]
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

const baseline = process.argv[2];
if (!baseline) throw Error('Pass the baseline checkout with its npm dependencies installed.');
const query = process.argv[3] ?? '';
const metres = Number(process.argv[4] ?? 32);
if (!(metres > 0 && Number.isFinite(metres))) throw Error('Expected a positive distance in metres.');
const seed = Number(process.env.SEED ?? new URLSearchParams(query).get('seed') ?? 2354163086);
const pairs = Number(process.env.PAIRS ?? 12);

// Use the normal production transform, including the Moscow layout worker.
async function bundle(root) {
  const entry = resolve(root, 'wheel-route-api.js');
  const [{ output }] = await build({ root, configFile: false, logLevel: 'error',
    plugins: [{
      name: 'wheel-route-api',
      resolveId: id => id === entry ? '\0' + entry : null,
      load: id => id === '\0' + entry ? [
        "export { loadMoscowPlan, buildMoscowWorld } from '/src/city/moscow/native-world.ts'",
        "export { createCar, step, settleOnGround, PHYSICS_STEP } from '/src/car/car.ts'",
        "export { LOGAN } from '/src/car/passport.ts'",
        "export { createDriver } from '/src/car/controls.ts'",
        "export { упереть } from '/src/city/твердь.ts'",
      ].join('\n') : null,
    }],
    build: { write: false, target: 'es2022', lib: { entry, formats: ['es'], fileName: 'route' } },
  });
  assert.equal(output.length, 1);
  return output[0].code;
}
const oldCode = await bundle(resolve(baseline));
const newCode = await bundle(resolve('.'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.route('http://localhost/route/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'old.js' || name === 'new.js') return route.fulfill({
      contentType: 'application/javascript', body: name === 'old.js' ? oldCode : newCode,
    });
    return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
  });
  await page.goto('http://localhost/route/');
  const result = await page.evaluate(async ({ seed, pairs, query, metres }) => {
    async function prepare(api) {
      const { LOGAN: p, PHYSICS_STEP: dt } = api;
      const world = api.buildMoscowWorld(await api.loadMoscowPlan('city', seed), new URLSearchParams(query));
      const { x, z, y, yaw } = world.spawn;
      return function drive(count) {
        // yaw, pitch, roll and yawRate are live accessors on the native car.
        const car = api.createCar(p, x, z, yaw);
        car.y = y + p.cgHeight;
        api.settleOnGround(car, p, (x, z) => world.sample(x, z, car.y));
        const road = (x, z) => world.sample(x, z, car.y);
        road.singlePlane = (x, y, z, r) => world.singlePlane(x, y, z, r, car.y);
        const stats = { samples: 0, planes: 0, proven: 0 };
        const counted = (x, z) => { stats.samples++; return road(x, z); };
        counted.singlePlane = (...args) => {
          stats.planes++;
          const yes = road.singlePlane(...args);
          if (yes) stats.proven++;
          return yes;
        };
        const sample = count ? counted : road;
        const driver = api.createDriver(document.body, undefined, 'cockpit');
        dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        return { car, stats, close: () => driver.detach(), distance: () => Math.hypot(car.x - x, car.z - z),
          tick() {
            const controls = driver.read(dt, Math.hypot(car.vx, car.vz), null);
            controls.direction = 'forward';
            api.step(car, p, p.шина, sample, controls, dt);
            api.упереть(world.solidAt(car.y - p.cgHeight), car, { длина: p.length, ширина: p.width }, p.mass, p.yawInertia);
          },
        };
      };
    }
    const before = await prepare(await import('./old.js'));
    const after = await prepare(await import('./new.js'));
    // Check every property, including signed zero and optional contact/soil fields.
    function same(a, b) {
      if (Object.is(a, b)) return true;
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
      if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
      if (Array.isArray(a) && a.length !== b.length) return false;
      const keys = Object.keys(a);
      return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
    }
    const a = before(true), b = after(true);
    let ticks = 0;
    for (;;) {
      if (!same(a.car, b.car)) throw Error('Car state differs at tick ' + ticks);
      if (a.distance() >= metres) break;
      if (++ticks > 15000 * Math.max(1, metres / 32)) throw Error('Car did not complete ' + metres + ' m');
      a.tick();
      b.tick();
    }
    a.close();
    b.close();
    function time(make) {
      const run = make(false);
      const start = performance.now();
      for (let i = 0; i < ticks; i++) run.tick();
      const elapsed = performance.now() - start;
      run.close();
      if (!same(run.car, a.car)) throw Error('Timed route ended in a different state');
      return Number(elapsed.toFixed(1));
    }
    // Let both solvers reach the steady JIT tier before taking samples.
    for (let warmup = 0; pairs > 0 && warmup < 5; warmup++) {
      for (const make of [before, after, after, before]) time(make);
    }
    const times = [];
    for (let i = 0; i < pairs; i++) {
      const order = i % 2 === 0 ? [before, after] : [after, before];
      const ms = order.map(time);
      times.push(i % 2 === 0 ? ms : ms.reverse());
    }
    return { ticks, distance: a.distance(), before: a.stats, after: b.stats, times };
  }, { seed, pairs, query, metres });
  console.log(JSON.stringify({ chromium: browser.version(), seed, ...result }, null, 2));
} finally { await browser.close(); }
