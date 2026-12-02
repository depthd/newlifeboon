// Inputs are the self-contained HTML builds. The test drives the ordinary keyboard entry point.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  build: { type: 'string' }, old: { type: 'string' }, out: { type: 'string', default: 'build/rut-response-ui' },
} });
if (!values.build) throw Error('Pass --build <standalone HTML> and optionally --old <published clay HTML>');
await mkdir(values.out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const measurements = [];
try {
  for (const [label, file] of [['forest', values.build], ['clay', values.old]]) {
    if (!file) continue;
    const html = await readFile(file), hash = createHash('sha256').update(html).digest('hex');
    const server = createServer((_request, reply) => {
      reply.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      reply.end(html);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      for (const layout of label === 'forest' ? ['driver'] : ['classic','driver']) {
        let gate = 2, reference;
        for (const name of label === 'forest' ? ['straight','turn','turn-pulse','correct'] : ['straight','turn']) {
          const page = await browser.newPage({ viewport: { width: 1100, height: 750 } });
          const errors = [];
          page.on('pageerror', e => errors.push(e.message));
          const start = new Date('2026-01-02T00:00:00Z');
          await page.clock.install({ time: start });
          await page.clock.pauseAt(new Date(start.getTime() + 1000));
          const terrain = label === 'forest' ? 'forest-trail' : 'clay';
          const url = new URL('http://127.0.0.1:' + server.address().port);
          url.search = new URLSearchParams({ car: 'niva', exercise: 'mud', drive: layout, terrain, line: 'edge', pedal: 'gentle' });
          await page.goto(url.href);
          assert.equal(await page.locator('#terrain-preset').inputValue(), terrain);
          const advance = async seconds => {
            for (let i = 0; i < Math.round(10 * seconds); i++) await page.clock.fastForward(100);
          };
          const pulse = name === 'turn-pulse' || name === 'correct';
          await page.locator('#start').click({ force: true });
          await page.keyboard.down('KeyW');
          await advance(gate);
          if (name !== 'straight') await page.keyboard.down('KeyD');
          if (pulse) await page.keyboard.down('ShiftLeft');
          await advance(.6);
          await page.keyboard.up('KeyD');
          await page.keyboard.up('ShiftLeft');
          if (pulse) await page.keyboard.down('KeyS');
          if (name === 'correct') await page.keyboard.down('KeyA');
          await advance(.6);
          await page.keyboard.up('KeyS');
          await page.keyboard.up('KeyA');
          await advance(8 - gate - 1.2);
          await page.keyboard.press('KeyP');
          await page.keyboard.up('KeyW');
          const downloaded = page.waitForEvent('download');
          await page.locator('#export').click({ force: true });
          const run = JSON.parse(await readFile(await (await downloaded).path())).runs.at(-1);
          const samples = run.samples.map(({ t,x,z,kmh,steer,wheelAngle,gas,brake,slipDeg }) =>
            ({ t,x,z,kmh,steer,wheelAngle,gas,brake,slipDeg }));
          assert.deepEqual(errors, []);
          assert.ok(samples.at(-1).t > 7.8 && samples.every(s => s.brake === 0));
          if (!reference) {
            reference = samples;
            if (label === 'forest') gate = Math.ceil(reference.find(s => s.x >= 52).t * 10) / 10;
          } else {
            assert.deepEqual(samples.filter(s => s.t < gate), reference.filter(s => s.t < gate));
            assert.ok(samples.some(s => s.steer > .3));
          }
          const id = [label,layout,name].join('-'), end = samples.at(-1);
          measurements.push({ id, sha256: hash, gate, entry: samples.find(s => s.t >= gate),
            dx: end.x - run.start_m, end, peakGas: Math.max(...samples.map(s => s.gas)) });
          await writeFile(join(values.out, id + '.json'), JSON.stringify(samples) + '\n');
          await page.close();
        }
      }
    } finally { server.close(); }
  }
  await writeFile(join(values.out, 'summary.json'), JSON.stringify(measurements, null, 2) + '\n');
  console.log(measurements.length, 'manual browser runs passed');
} finally { await browser.close(); }
