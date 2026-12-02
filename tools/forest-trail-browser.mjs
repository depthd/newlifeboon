// CHROMIUM_PATH=/usr/bin/chromium node tools/forest-trail-browser.mjs build/trial.html [comparison.mp4] [--wall]
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const wall = process.argv.includes('--wall');
const [path = 'build/trial.html', video] = process.argv.slice(2).filter(arg => arg !== '--wall');
const wallModes = ['wall-straight', 'wall-turn', 'wall-detail'];
const captions = { steady: 'Постоянный газ 28% · прямо', momentum: 'С хода · правый край',
  'wall-straight': 'Прямо · 85% газа', 'wall-turn': 'Руль после нагрузки на стенку', 'wall-detail': 'Тот же поворот · заднее левое колесо' };
const bytes = await readFile(path);
const server = createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(bytes); });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const directory = await mkdtemp(join(tmpdir(), 'niva-trail-'));
const errors = [], runs = {}, approaches = {};
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  for (const mode of wall ? wallModes : ['momentum', 'steady', 'manual']) {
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
    const strategy = mode === 'wall-detail' ? 'wall-turn' : mode;
    if (mode !== 'manual') await page.locator('#trail-drive').selectOption(strategy);
    if (mode === 'wall-detail') await page.locator('#inspection').selectOption('soil');
    const startMs = performance.now();
    if (mode === 'manual') {
      await page.locator('#start').click();
      await page.keyboard.down('w');
    } else await page.locator('#demo').click();

    const record = video && mode !== 'manual';
    const interval = record ? 40 : 100;
    let encoder, encoderDone, cdp, clip;
    if (record) {
      const view = page.locator(wall ? '#outside' : '#viewport');
      await view.scrollIntoViewIfNeeded();
      clip = await view.evaluate(el => {
        const b = el.getBoundingClientRect();
        return { x: Math.floor(b.x + scrollX), y: Math.floor(b.y + scrollY),
          width: 2 * Math.floor(b.width / 2), height: 2 * Math.floor(b.height / 2), scale: 1 };
      });
      cdp = await page.context().newCDPSession(page);
      const caption = captions[mode];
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
      for (let elapsed = 0; mode !== 'manual' && elapsed < 19200; elapsed += interval) {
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
    if (mode === 'manual') await page.keyboard.up('w');
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    const run = JSON.parse(await readFile(await (await download).path(), 'utf8')).runs.at(-1);
    const end = run.samples.at(-1);
    assert.equal(run.start_m, 25);
    assert.equal(run.start_kmh, 0);
    assert.equal(run.initialRutMaxCm, 0);
    assert.equal(run.demonstration, mode !== 'manual');
    assert.equal(run.terrainPreset, 'forest-trail');
    assert.ok(run.samples.some(s => s.wheelTerrainPatches.flat().some(p => p.waterM > 0.1 && p.loadN > 0)));
    if (mode === 'steady') assert.ok(end.kmh < 0.1 && end.x < 64 && end.rutMaxCm > 20);
    else assert.ok(end.x >= 77 && end.kmh > 25);
    if (wall) {
      assert.equal(run.trailStrategy, strategy);
      assert.ok(run.wallEntry.loadN > 350 && Math.abs(run.wallEntry.normal.z) > 0.28);
      approaches[mode] = run.samples.filter(s => s.t <= run.wallEntry.timeS);
      assert.ok(approaches[mode].length >= 40 && approaches[mode].every(s => s.gas === 0.85));
      if (mode !== 'wall-straight') assert.ok(run.samples.some(s => s.gas === 0.68 && s.t > run.wallEntry.timeS));
    }
    runs[mode] = { entry: run.wallEntry, start: [run.start_m, run.start_z], endSec: end.t, x: end.x, z: end.z, kmh: end.kmh, rutCm: end.rutMaxCm, ...(mode === 'manual' && { wallSec: runWallSeconds }) };
    await page.close();
  }
  assert.deepEqual(errors, []);
  if (wall) {
    for (const mode of wallModes.slice(1)) {
      assert.deepEqual(runs[mode].entry, runs['wall-straight'].entry);
      assert.deepEqual(approaches[mode], approaches['wall-straight']);
    }
    assert.equal(runs['wall-turn'].z, runs['wall-detail'].z);
    assert.ok(Math.abs(runs['wall-turn'].z - runs['wall-straight'].z) > 5);
  }
  console.log(browser.version(), runs);
  if (video && wall) {
    const inputs = wallModes.flatMap(mode => ['-i', join(directory, mode + '.mp4')]);
    execFileSync('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', ...inputs,
      '-filter_complex', 'hstack=inputs=3', '-c:v', 'libx264', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', resolve(video)]);
  } else if (video) {
    await writeFile(join(directory, 'clips.txt'), "file 'momentum.mp4'\nfile 'steady.mp4'\n");
    execFileSync('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0',
      '-i', join(directory, 'clips.txt'), '-c', 'copy', '-movflags', '+faststart', resolve(video)]);
  }
} finally {
  await browser?.close();
  server.close();
  await rm(directory, { recursive: true, force: true });
}
