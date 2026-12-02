// Sample the geometry submitted to WebGL and the two real cameras on a single lasting field.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 1160, height: 420 }, deviceScaleFactor: 1 });
  await page.route('**/soil-bench', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<style>main{display:flex}section{width:560px;height:370px;position:relative}canvas{position:absolute;inset:0;width:100%;height:100%}</style><main><section id="outside"><canvas></canvas></section><section id="cab"><canvas></canvas></section></main>',
    }),
  );
  await page.goto(server.resolvedUrls.local[0] + 'soil-bench');
  const results = await page.evaluate(async () => {
    const { forestWorld } = await import('/src/trial/forest-render.ts');
    const { TrackView } = await import('/src/trial/view.ts');
    const { createMudField, createMudCar, stepMud } = await import('/src/trial/mud.ts');
    const { NIVA } = await import('/src/car/passport.ts');
    const { PHYSICS_STEP: dt } = await import('/src/car/car.ts');
    const { createTrailDriver, trailFinished } = await import('/src/trial/forest-trail.ts');
    const canvas = Array.from(document.querySelectorAll('canvas'));
    const views = [new TrackView(canvas[0]), new TrackView(canvas[1], true)];
    function checkGeometry(world, field) {
      let heightErrorM = 0,
        normalError = 0,
        triangles = 0,
        marked = 0;
      // Use the actual submitted index prefix. Height, slope and sign are compared
      // at a point strictly inside every triangle, including all displaced clay.
      for (const { geom, pos, layer } of world.patches) {
        const index = geom.index.array;
        for (let k = 0; k < geom.drawRange.count; k += 3) {
          const a = index[k],
            b = index[k + 1],
            c = index[k + 2];
          const x = 0.21 * pos.getX(a) + 0.32 * pos.getX(b) + 0.47 * pos.getX(c);
          const z = 0.21 * pos.getZ(a) + 0.32 * pos.getZ(b) + 0.47 * pos.getZ(c);
          const p = field.sample(x, z);
          const y = 0.21 * pos.getY(a) + 0.32 * pos.getY(b) + 0.47 * pos.getY(c);
          const u = [pos.getX(b) - pos.getX(a), pos.getY(b) - pos.getY(a), pos.getZ(b) - pos.getZ(a)];
          const v = [pos.getX(c) - pos.getX(a), pos.getY(c) - pos.getY(a), pos.getZ(c) - pos.getZ(a)];
          const nx = v[1] * u[2] - v[2] * u[1],
            ny = v[2] * u[0] - v[0] * u[2],
            nz = v[0] * u[1] - v[1] * u[0];
          const n = Math.hypot(nx, ny, nz);
          heightErrorM = Math.max(heightErrorM, Math.abs(y - p.height));
          normalError = Math.max(normalError, Math.hypot(nx / n - p.nx, ny / n - p.ny, nz / n - p.nz));
          if (Math.max(layer.getX(a), layer.getX(b), layer.getX(c)) > 0.001) marked++;
          triangles++;
        }
      }
      return { triangles, marked, heightErrorM, normalError };
    }
    const rows = [];
    for (const line of ['outside', 'inside']) {
      const field = createMudField('forest-trail'),
        world = forestWorld(field, canvas[0]);
      const stems = world.setting.plants.filter((p) => p.height > 1.6);
      const cameraDraw = world.draw.bind(world);
      let car, cameraClearM, bodyClearM;
      world.draw = (ctx, eye, ...rest) => {
        if (ctx.canvas === canvas[0]) {
          const dx = eye.x - car.x,
            dz = eye.z - car.z;
          for (const p of stems) {
            const px = p.x - car.x,
              pz = p.z - car.z,
              t = Math.max(0, Math.min(1, (px * dx + pz * dz) / (dx * dx + dz * dz)));
            cameraClearM = Math.min(cameraClearM, Math.hypot(px - dx * t, pz - dz * t));
            bodyClearM = Math.min(bodyClearM, Math.hypot(px, pz));
          }
        }
        return cameraDraw(ctx, eye, ...rest);
      };
      for (let pass = 1; pass <= (line === 'outside' ? 1 : 12); pass++) {
        car = createMudCar(NIVA, field);
        for (const view of views) view.reset(car.yaw);
        cameraClearM = bodyClearM = Infinity;
        const driver = createTrailDriver(line);
        let frame = 0,
          elapsed = 0,
          physicsMs = 0,
          sampleFrames = [];
        while (!trailFinished(car) && elapsed < 19) {
          const start = performance.now();
          for (let sub = 0; sub < 20 && !trailFinished(car); sub++) {
            stepMud(car, NIVA, field, driver(car, elapsed), dt);
            elapsed += dt;
          }
          physicsMs += performance.now() - start;
          // One real rendered frame every ten fixed simulation frames. This
          // measures a cross-section of the route without waiting out twelve laps.
          if (frame++ % 10 === 0 || trailFinished(car)) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const t = performance.now();
            for (const view of views) view.draw(car, NIVA, 1 / 3, [], true, { offroad: true, mud: field });
            sampleFrames.push(performance.now() - t);
          }
        }
        sampleFrames.sort((a, b) => a - b);
        const geometry = pass === 1 || pass === 12 ? checkGeometry(world, field) : undefined;
        const capacity = world.patches.reduce((n, p) => n + p.geom.index.count, 0);
        rows.push({
          line,
          pass,
          finish: trailFinished(car),
          geometry,
          capacity,
          spray: field.spray.length,
          ripples: field.ripples.length,
          cameraClearM,
          bodyClearM,
          physicsMsPer20: physicsMs / frame,
          frames: sampleFrames.length,
          drawP50Ms: sampleFrames[Math.floor(sampleFrames.length * 0.5)],
          drawP95Ms: sampleFrames[Math.floor(sampleFrames.length * 0.95)],
        });
      }
    }
    return rows;
  });
  for (const row of results) {
    console.log(JSON.stringify(row));
    assert.ok(row.finish && row.cameraClearM > 1.5 && row.bodyClearM > 3);
    assert.ok(row.capacity === results[0].capacity && row.spray <= 192 && row.ripples <= 40);
    if (row.geometry)
      assert.ok(
        row.geometry.marked > 0 && row.geometry.heightErrorM < 0.00001 && row.geometry.normalError < 0.00015,
      );
  }
} finally {
  await browser?.close();
  await server.close();
}
