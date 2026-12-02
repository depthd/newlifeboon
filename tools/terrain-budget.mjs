import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

// Dedicated blank page; the two production cameras and the terrain step are driven
// at a fixed simulation cadence. All passes share one field and its tile cache.
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  await page.route('**/bench.html', route => route.fulfill({ contentType: 'text/html',
    body: '<canvas style="width:560px;height:370px"></canvas><canvas style="width:560px;height:370px"></canvas>' }));
  await page.goto(server.resolvedUrls.local[0] + 'bench.html');
  const forestTrail = process.argv.includes('--trail');
  const results = await page.evaluate(async (forestTrail) => {
    const { TrackView } = await import('/src/trial/view.ts');
    const { NIVA } = await import('/src/car/passport.ts');
    const { PHYSICS_STEP } = await import('/src/car/car.ts');
    const { createMudField, createMudCar, stepMud, MUD_GENTLE_GAS } = await import('/src/trial/mud.ts');
    const canvases = document.querySelectorAll('canvas');
    const outside = new TrackView(canvases[0]), cockpit = new TrackView(canvases[1], true);
    const { trailFinished, trailInput } = await import('/src/trial/forest-trail.ts');
    const field = createMudField(forestTrail ? 'forest-trail' : 'clay');
    const finished = car => forestTrail ? trailFinished(car) : car.x >= 63;
    const input = { throttle: MUD_GENTLE_GAS, steer: 0, brake: 0, handbrake: false,
      assist: false, lowRange: true, diffLock: true, direction: 'forward' };
    const percentile = (sorted, p) => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
    const options = { offroad: true, inspection: forestTrail ? undefined : 'soil', mud: field };
    const summaries = [];
    for (let pass = 1; pass <= 12; pass++) {
      const car = createMudCar(NIVA, field);
      outside.reset(0); cockpit.reset(0);
      const frames = [], drawing = [];
      let stepMs = 0;
      // Drive from the shared start through the grass verge before restarting.
      // Timings include both cameras and exclude the wait for vsync.
      while (!finished(car) && frames.length < 30 * 30) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const start = performance.now();
        for (let k = 0; k < 20; k++) stepMud(car, NIVA, field, forestTrail ? trailInput(car) : input, PHYSICS_STEP);
        const draw = performance.now();
        stepMs += draw - start;
        outside.draw(car, NIVA, 1/30, [], true, options);
        cockpit.draw(car, NIVA, 1/30, [], true, options);
        const end = performance.now();
        drawing.push(end - draw);
        frames.push(end - start);
      }
      frames.sort((a, b) => a - b);
      drawing.sort((a, b) => a - b);
      summaries.push({ pass, reachedExit: finished(car), frames: frames.length, exitX: +car.x.toFixed(2),
        physicsMsPer20Steps: +(stepMs / frames.length).toFixed(2), drawP50Ms: percentile(drawing, 0.50),
        frameP50Ms: percentile(frames, 0.50), frameP95Ms: percentile(frames, 0.95),
        spraySlots: field.spray.length, rippleSlots: field.ripples.length, rutCm: +(field.maxDepth * 100).toFixed(2) });
    }
    return summaries;
  }, forestTrail);
  console.log('Chromium', browser.version(), 'two canvases 560x370, DPR 1'); console.table(results);
  assert.ok(results.every(row => row.reachedExit), 'Each pass must reach the exit');
  assert.ok(results.every(row => row.spraySlots <= 192 && row.rippleSlots <= 40));
} finally {
  await browser?.close();
  await server.close();
}
