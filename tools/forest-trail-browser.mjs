import { forestRoadAt } from '../src/trial/forest-road.ts';
import { trailFinished, TRAIL_SECONDS } from '../src/trial/forest-trail.ts';
// CHROMIUM_PATH=/usr/bin/chromium node tools/forest-trail-browser.mjs build/trial.html [comparison.mp4]
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

// A recorded keyboard-only lap. In each list adjacent ticks press and release
// the key. W is held throughout, one tick is 150 ms of the normal game clock.
const keyboardLap = {
  a: [20, 21, 22, 24, 25, 26, 27, 28, 29, 30, 32, 33, 51, 52],
  d: [41, 42, 43, 44, 45, 46, 49, 50, 56, 57, 58, 59, 60, 67, 68, 70, 71, 72],
  s: [1, 3, 17, 22, 65, 67],
  Shift: [24, 28, 35, 38],
};

const [path = 'build/trial.html', video] = process.argv.slice(2);
const bytes = await readFile(path);
const server = createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(bytes); });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const directory = await mkdtemp(join(tmpdir(), 'niva-trail-'));
const errors = [], runs = {};
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  for (const mode of ['momentum', 'outside', 'recover', 'steady', 'manual', 'keyboard']) {
    const page = await browser.newPage({ viewport: { width: 1080, height: 800 }, deviceScaleFactor: 1 });
    page.on('pageerror', e => errors.push(e.message));
    if (mode !== 'manual') {
      await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
      await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
    }
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    assert.equal(await page.locator('#exercise').inputValue(), 'mud');
    assert.equal(await page.locator('#terrain-preset').inputValue(), 'forest-trail');
    assert.equal(await page.locator('#inspection').inputValue(), 'chase');
    const player = mode === 'manual' || mode === 'keyboard';
    if (!player) await page.locator('#trail-drive').selectOption(mode);
    const startMs = performance.now();
    if (player) {
      await page.locator('#start').click();
      await page.keyboard.down('w');
    } else await page.locator('#demo').click();

    const record = video && (mode === 'momentum' || mode === 'outside');
    const interval = record ? 40 : 100;
    let encoder, encoderDone, cdp, clip;
    if (record) {
      await page.locator('#viewport').scrollIntoViewIfNeeded();
      clip = await page.locator('#viewport').evaluate(el => {
        const b = el.getBoundingClientRect();
        return { x: Math.floor(b.x + scrollX), y: Math.floor(b.y + scrollY),
          width: 2 * Math.floor(b.width / 2), height: 2 * Math.floor(b.height / 2), scale: 1 };
      });
      cdp = await page.context().newCDPSession(page);
      const caption = mode === 'outside' ? 'Наружная линия · мягкий грунт' : 'Внутренняя линия · мокрая колея';
      encoder = spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '25',
        '-i', 'pipe:0', '-vf', 'pad=iw:ih+32:0:0:color=black,drawtext=font=Noto Sans:text=' + caption + ':expansion=none:fontcolor=white:fontsize=19:x=12:y=h-26',
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p', join(directory, mode + '.mp4')],
      { stdio: ['pipe', 'ignore', 'inherit'] });
      encoderDone = once(encoder, 'close');
    }
    try {
      if (mode === 'manual') {
        await page.waitForFunction(() => document.querySelector('#simclock')?.textContent >= '0:09.0', null, { timeout: 35000 });
      }
      if (mode === 'keyboard') {
        for (let tick = 1; tick <= 80; tick++) {
          await page.clock.fastForward(150);
          for (const [key, changes] of Object.entries(keyboardLap)) {
            const index = changes.indexOf(tick);
            if (index >= 0) await page.keyboard[index % 2 ? 'up' : 'down'](key);
          }
        }
      }
      for (let elapsed = 0; !player && elapsed < (TRAIL_SECONDS + 1) * 1000; elapsed += interval) {
        if (record) {
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90, clip });
          if (!encoder.stdin.write(Buffer.from(data, 'base64'))) await once(encoder.stdin, 'drain');
        }
        await page.clock.fastForward(interval);
        if (await page.locator('#state').textContent() === 'ПОКАЗ ЗАВЕРШЁН') break;
      }
    } finally {
      if (encoder) {
        encoder.stdin.end();
        assert.equal((await encoderDone)[0], 0);
      }
    }
    const runWallSeconds = (performance.now() - startMs) / 1000;
    if (player) await page.keyboard.up('w');
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    const run = JSON.parse(await readFile(await (await download).path(), 'utf8')).runs.at(-1);
    const end = run.samples.at(-1);
    assert.equal(run.start_m, 25);
    assert.equal(run.start_kmh, 0);
    assert.equal(run.initialRutMaxCm, 0);
    assert.equal(run.demonstration, !player);
    assert.equal(run.terrainPreset, 'forest-trail');
    assert.ok(run.samples.some(s => s.wheelTerrainPatches.flat().some(p => p.waterM > 0.1 && p.loadN > 0)));
    const firstExit = run.samples.find(s => s.x >= 77);
    assert.ok(firstExit);
    if (mode === 'keyboard') {
      assert.ok(run.samples.some(trailFinished), 'W/A/D and pedal trim must be sufficient to drive through the gate');
      assert.ok(run.samples.filter(s => s.x < 77).every(s => Math.abs(forestRoadAt(s.x, s.z).offsetM) < 2.6));
    } else if (mode === 'steady' || mode === 'manual') {
      assert.ok(Math.abs(forestRoadAt(firstExit.x, firstExit.z).offsetM) > 5);
      assert.ok(!run.samples.some(trailFinished));
    } else {
      assert.ok(trailFinished(end) && end.kmh > 15);
      const split = run.samples.find(s => s.x >= 55);
      assert.ok(split && (mode === 'outside' ? 1 : -1) * forestRoadAt(split.x, split.z).offsetM > 0.7);
      assert.equal(run.trailStrategy, mode);
      if (mode === 'recover') {
        assert.ok(run.samples.some(s => s.x > 55 && s.kmh < 2.5));
        assert.ok(run.samples.some(s => s.x > 55 && s.gas === 0.08));
      }
    }
    runs[mode] = { start: [run.start_m, run.start_z], endSec: end.t, x: end.x, z: end.z, kmh: end.kmh, rutCm: end.rutMaxCm, ...(mode === 'manual' && { wallSec: runWallSeconds }) };
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log(browser.version(), runs);
  if (video) {
    await writeFile(join(directory, 'clips.txt'), "file 'momentum.mp4'\nfile 'outside.mp4'\n");
    execFileSync('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
      '-i', join(directory, 'clips.txt'), '-c', 'copy', '-movflags', '+faststart', resolve(video)]);
  }
} finally {
  await browser?.close();
  server.close();
  await rm(directory, { recursive: true, force: true });
}
