// Run against a standalone review HTML or a URL. Uses the public controls and JSON download.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright';

const [entry, output] = process.argv.slice(2);
if (!entry || !output) throw Error('Usage: node tools/niva-mud-release-ui.mjs <review.html|URL> <output-directory>');
let url, server;
if (/^https?:/.test(entry)) url = new URL(entry);
else {
  const html = await readFile(entry);
  server = createServer((_request, reply) => {
    reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    reply.end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = new URL('http://127.0.0.1:' + server.address().port);
}
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const cases = [
  ['clay', 'edge', 'full'], ['clay', 'center', 'full'], ['clay', 'center', 'gentle'],
  ['clay', 'edge', 'gentle'], ['dirt', 'center', 'full'], ['dirt', 'center', 'gentle'],
  ['clay', 'edge', 'full', 'amplified'],
];
const summary = [];
let naturalCabin;
const extent = a => Math.max(...a) - Math.min(...a);
try {
  for (const [soil, line, gas, pose = 'natural'] of cases) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 780 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const clockStart = new Date('2026-01-01T10:00:00Z');
    await page.clock.install({ time: clockStart });
    await page.clock.pauseAt(new Date(clockStart.getTime() + 1000));
    await page.goto(url.href);
    const select = (id, value) => page.locator('#' + id).selectOption(value, { force: true });
    assert.equal(await page.locator('#exercise').inputValue(), 'mud');
    assert.equal(await page.locator('#body-view').inputValue(), 'natural');
    assert.equal(await page.locator('#mud-line').inputValue(), 'edge');
    await select('terrain-preset', soil);
    await select('mud-line', line);
    await select('mud-throttle', gas);
    await select('body-view', pose);
    const advance = async seconds => {
      // Ten rendered frames per virtual second. The production loop integrates 60 ticks per frame.
      for (let frame = 0; frame < seconds * 10; frame++) await page.clock.fastForward(100);
    };
    await page.locator('#demo').click({ force: true });
    const short = soil === 'dirt' || (line === 'edge' && gas === 'gentle');
    const lift = short ? 2 : 12;
    await advance(lift);
    const label = [soil, line, gas, pose].join('-');
    if (line === 'edge' && gas === 'full') {
      const frame = await page.locator('#viewport').screenshot({ path: join(output, label + '.png') });
      if (pose === 'natural') naturalCabin = frame;
      else assert.ok(!frame.equals(naturalCabin), 'visual gain should change the rendered view');
    }
    // W takes over the demonstration; releasing it before the next tick sets the pedal to zero.
    await page.keyboard.press('KeyW');
    await advance(short ? 1 : 8);
    await page.keyboard.press('KeyP');
    const pending = page.waitForEvent('download');
    await page.locator('#export').click({ force: true });
    const download = await pending;
    const data = JSON.parse(await readFile(await download.path(), 'utf8'));
    const run = data.runs.at(-1), samples = run.samples;
    const switchTime = run.takeover_s;
    assert.ok(Math.abs(switchTime - lift) < 0.1, 'takeover at target time: ' + switchTime);
    const before = samples.filter(s => s.t < switchTime);
    const after = samples.filter(s => s.t > switchTime);
    assert.ok(after.at(-1).t > lift + (short ? 0.8 : 7.8));
    assert.ok(before.every(s => Math.abs(s.gas - (gas === 'full' ? 1 : .28)) < 1e-8));
    assert.ok(after.every(s => s.gas === 0 && s.brake === 0));
    assert.ok(samples.every(s => s.poseScale === (pose === 'natural' ? 1 : 2.5)));
    assert.deepEqual(errors, []);
    const window = before.filter(s => s.t > switchTime - (short ? 1 : 3));
    const settling = after.filter(s => s.t < switchTime + 3);
    const end = after.at(-1);
    const row = { label, lift: switchTime, driveM: before.at(-1).x - run.start_m,
      driveRollDeg: extent(window.map(s => s.rollDeg)), liftRollDeg: extent(settling.map(s => s.rollDeg)),
      rutCm: end.rutMaxCm, endKmh: end.kmh, endM: end.x - run.start_m, samples: samples.length };
    summary.push(row);
    console.log(JSON.stringify(row));
    await page.close();
  }
  const [natural, amplified] = [summary[0], summary.at(-1)];
  assert.equal(natural.driveRollDeg, amplified.driveRollDeg);
  assert.equal(natural.endM, amplified.endM);
  await writeFile(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
} finally {
  await browser.close();
  server?.close();
}
