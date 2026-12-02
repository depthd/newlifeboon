import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';

// Read the actual signal after the one AudioWorkletNode wired by the trial.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const servers = [];
try {
  const dev = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  servers.push(dev);
  await dev.listen();
  const production = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  servers.push(production);
  const local = (server) => 'http://127.0.0.1:' + server.httpServer.address().port + '/trial.html';
  const urls = [local(dev), local(production)];
  if (process.argv[2]) urls.push(local(production).replace('/trial.html', '/single-file.html'));
  for (const [i, url] of urls.entries()) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(e.message));
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect;
      window.probes = [];
      AudioNode.prototype.connect = function (...args) {
        if (!(this instanceof AudioWorkletNode)) return connect.apply(this, args);
        const probe = this.context.createAnalyser();
        window.probes.push(probe);
        connect.call(this, probe);
        return connect.apply(probe, args);
      };
      window.level = () => {
        const probe = window.probes.at(-1);
        if (!probe) return 0;
        const buffer = new Float32Array(probe.fftSize);
        probe.getFloatTimeDomainData(buffer);
        return Math.max(...buffer.map(Math.abs));
      };
    });
    const requests = [];
    if (i === 2)
      await page.route(/^https?:/, (route) => {
        if (route.request().isNavigationRequest()) {
          return route.fulfill({ path: resolve(process.argv[2]), contentType: 'text/html' });
        }
        requests.push(route.request().url());
        return route.abort();
      });
    await page.goto(url + '?exercise=mud&terrain=water-rock');
    await page.locator('#demo').click();
    await page.waitForFunction(() => window.level() > 0.005, {}, { timeout: 8000 });
    assert.equal(await page.evaluate(() => window.probes.length), 1);
    await page.locator('#trial-sound').click();
    await page.waitForFunction(
      () => window.level() < 0.001 || window.probes[0].context.state === 'suspended',
    );
    await page.locator('#trial-sound').click();
    await page.waitForFunction(() => window.probes[0].context.state === 'running' && window.level() > 0.005);
    assert.equal(await page.evaluate(() => window.probes.length), 1);
    if (i === 0) {
      await page.locator('#trial-sound').click();
      const state = await page.evaluate(async () => {
        const { createTrialVehicleAudio } = await import('/src/audio/tyres/player.ts');
        const context = new AudioContext(),
          bus = context.createGain();
        bus.connect(context.destination);
        const player = createTrialVehicleAudio(context, bus);
        await player.activate();
        player.stop();
        player.dispose();
        const result = context.state;
        await context.close();
        return result;
      });
      assert.equal(state, 'running');
    }
    assert.deepEqual(requests, []);
    await page.close();
    console.log(['Vite dev', 'Vite build', 'Offline HTML'][i] + ' — signal, mute and resume OK');
  }
} finally {
  await browser.close();
  for (const server of servers) await server.close();
}
