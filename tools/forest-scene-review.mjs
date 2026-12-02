// CHROMIUM_PATH=/usr/bin/chromium node tools/forest-scene-review.mjs build/trial.html output [manual|inside|outside|fps]
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { NIVA } from '../src/car/passport.ts';
import { forestRoadAt, forestRoadPoint } from '../src/trial/forest-road.ts';
import { trailFinished } from '../src/trial/forest-trail.ts';
import { cabinCamera, wheelPoint, rimRadius } from '../src/trial/niva-layout.ts';

const [entry, folder, mode = 'manual'] = process.argv.slice(2);
if (!entry || !folder) throw Error('Provide the standalone HTML and an output directory');
const bytes = await readFile(entry);
const server = createServer((_, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(bytes);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const root = 'http://127.0.0.1:' + server.address().port + '/';
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 780 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const measured = mode === 'fps' || mode === 'fps-split',
    manual = mode === 'manual';
  if (!measured) {
    const t = new Date('2026-01-01T10:00:00Z');
    await page.clock.install({ time: t });
    await page.clock.pauseAt(new Date(t.getTime() + 60000));
  }
  await page.goto(
    root +
      '?car=niva&drive=' +
      (mode === 'fps' ? 'driver' : 'cockpit') +
      '&exercise=mud&terrain=forest-trail&strategy=' +
      (mode === 'outside' ? 'outside' : 'momentum'),
  );
  const run = async () => {
    const download = page.waitForEvent('download');
    await page.locator('#export').press('Enter');
    const file = await download;
    const record = JSON.parse(await readFile(await file.path(), 'utf8')).runs.at(-1);
    await file.delete();
    return record;
  };
  if (manual) await page.locator('#start').click({ force: true });
  else await page.locator('#demo').click({ force: true });
  if (measured) {
    const timing = await page.evaluate(async () => {
      const frame = [];
      let first = 0,
        previous = 0;
      await new Promise((resolve) => {
        function at(t) {
          if (!first) first = t;
          if (previous) frame.push(t - previous);
          previous = t;
          if (t - first < 11000) requestAnimationFrame(at);
          else resolve();
        }
        requestAnimationFrame(at);
      });
      frame.sort((a, b) => a - b);
      return {
        frames: frame.length,
        elapsedMs: previous - first,
        avgFps: (1000 * frame.length) / (previous - first),
        p50Ms: frame[Math.floor(0.5 * frame.length)],
        p95Ms: frame[Math.floor(0.95 * frame.length)],
        viewport: [innerWidth, innerHeight],
        canvas: [document.querySelector('#windshield').width, document.querySelector('#windshield').height],
      };
    });
    console.log(JSON.stringify(timing));
    await writeFile(join(folder, mode + '.json'), JSON.stringify(timing, null, 2));
  } else {
    const box = await page.locator('#rim').boundingBox();
    const camera = cabinCamera(box.width, box.height, 0),
      lock = NIVA.steerLock * NIVA.рулевое;
    let angle = -Math.PI * 0.5,
      command = 0,
      finished = false;
    const hand = async (rad) => {
      const p = camera.screen(wheelPoint(rimRadius * Math.cos(rad), rimRadius * Math.sin(rad)));
      await page.mouse.move(box.x + p.x, box.y + p.y);
    };
    if (manual) {
      await page.keyboard.down('w');
      await hand(angle);
      await page.mouse.down();
    }
    let record;
    for (let i = 0; i < 105; i++) {
      await page.clock.fastForward(100);
      await page.clock.fastForward(100);
      if ([0, 13, 22, 30, 39, 49, 56].includes(i))
        await page
          .locator('#viewport')
          .screenshot({ path: join(folder, mode + '-' + i + '.jpg'), quality: 93 });
      if (manual) {
        record = await run();
        const s = record.samples.at(-1),
          p = s.wheelTerrainPatches
            .slice(2)
            .flat()
            .find((p) => p.loadN > 200);
        const yaw = p ? Math.atan2(p.forward.z, p.forward.x) : forestRoadAt(s.x, s.z).headingRad;
        const speedLimit = s.x < 40 ? 18 : s.x < 55 ? 16.8 : 20.5;
        if (s.kmh > speedLimit) await page.keyboard.up('w');
        else await page.keyboard.down('w');
        const ahead = 3.6 + (0.23 * s.kmh) / 3.6;
        const target = forestRoadPoint(
          s.x + ahead * Math.cos(yaw),
          -0.65 * Math.max(0, Math.min(1, (s.x - 44) / 5, (69 - s.x) / 6)),
        );
        const dx = target.x - s.x,
          dz = target.z - s.z;
        // A short look-ahead from the downloaded measurement. Only the pointer
        // changes steering. The game's own driver reads W and the rim normally.
        const want = Math.max(
          -0.88,
          Math.min(
            0.88,
            Math.atan2(2 * NIVA.wheelbase * Math.sin(Math.atan2(dz, dx) - yaw), Math.hypot(dx, dz)) /
              NIVA.steerLock,
          ),
        );
        const delta = (want - command) * lock,
          segments = Math.max(1, Math.ceil(Math.abs(delta) / 0.27));
        for (let j = 1; j <= segments; j++) await hand(angle + (delta * j) / segments);
        angle += delta;
        command = want;
        if (trailFinished(s)) {
          finished = true;
          break;
        }
      } else if ((await page.locator('#state').textContent()) === 'ПОКАЗ ЗАВЕРШЁН') break;
    }
    if (manual) {
      await page.mouse.up();
      await page.keyboard.up('w');
    }
    record = await run();
    await writeFile(join(folder, mode + '-trace.json'), JSON.stringify(record));
    const s = record.samples,
      end = s.at(-1),
      water = s.flatMap((row) => row.wheelTerrainPatches.flat()).filter((p) => p.waterM > 0.01);
    const maxOffset = Math.max(...s.map((p) => Math.abs(forestRoadAt(p.x, p.z).offsetM)));
    const summary = {
      mode,
      demonstration: record.demonstration,
      finish: finished || trailFinished(end),
      x: end.x,
      z: end.z,
      t: end.t,
      kmh: end.kmh,
      maxOffset,
      wetContacts: water.length,
      rutCm: end.rutMaxCm,
      maxSteer: Math.max(...s.map((p) => Math.abs(p.steer))),
    };
    console.log(JSON.stringify(summary));
    await writeFile(join(folder, mode + '.json'), JSON.stringify(summary, null, 2));
    assert.equal(record.demonstration, !manual);
    assert.ok(summary.finish && summary.maxSteer > 0.05 && water.length > 0);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
