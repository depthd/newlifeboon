// Run after npm run build. Exercise the public player with the shipped Vite worklet.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const assets = new URL('../dist/assets/', import.meta.url);
const bundle = (await readdir(assets)).find(name => /^trial-worklet-.*\.js$/.test(name));
assert(bundle, 'Build trial first with npm run build');
const processor = await readFile(new URL(bundle, assets));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
let loaded = 0;
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
  plugins: [{
    name: 'serve-built-audio-worklet',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        if (request.url === '/fleet-check') {
          response.setHeader('Content-Type', 'text/html');
          response.end('<button>Start audio</button>');
        } else if (request.url?.includes('trial-worklet.js') && request.url.includes('worker_file')) {
          loaded++;
          response.setHeader('Content-Type', 'application/javascript');
          response.end(processor);
        } else next();
      });
    },
  }],
});
try {
  await server.listen();
  const page = await browser.newPage();
  const url = server.resolvedUrls.local[0];
  await page.goto(url + 'fleet-check');
  await page.evaluate(async () => {
    const { createTrialVehicleAudio } = await import('/src/audio/tyres/player.ts');
    document.querySelector('button').onclick = () => {
      window.checked = (async () => {
        const ctx = new AudioContext({ sampleRate: 48000 });
        const meter = ctx.createAnalyser();
        meter.fftSize = 8192;
        meter.smoothingTimeConstant = 0;
        meter.connect(ctx.destination);
        const player = createTrialVehicleAudio(ctx, meter);
        const frame = model => ({ model, wheels: [], cabin: false, staticLoad: 0,
          engine: { rpm: 3000, load: 0.85, throttle: 0.8, gear: 2 } });
        async function read() {
          const until = ctx.currentTime + 0.31;
          const timeout = performance.now() + 4000;
          while (ctx.currentTime < until) {
            if (performance.now() > timeout) throw Error('Audio clock stalled');
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          const wave = new Float32Array(meter.fftSize);
          const bins = new Float32Array(meter.frequencyBinCount);
          meter.getFloatTimeDomainData(wave);
          meter.getFloatFrequencyData(bins);
          const at = hz => bins[Math.round(hz * meter.fftSize / ctx.sampleRate)];
          return { peak: wave.reduce((a,b) => Math.max(a, Math.abs(b)), 0), i4: at(100), v10: at(125) };
        }
        try {
          await player.activate();
          player.setState(frame('логан'));
          const logan = await read();
          player.setState(frame('viper'));
          const viper = await read();
          player.setState({ cabin: false, staticLoad: 0, wheels: [] });
          const pause = await read();
          player.setState(frame('viper'));
          player.stop();
          await player.activate();
          const restart = await read();
          player.setState(frame('логан'));
          const resumed = await read();
          // Drive the visibility handler with the same observable state/event as the tab.
          Object.defineProperty(document, 'hidden', { value: true, configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
          player.setState(frame('viper'));
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
          const visible = await read();
          return { logan, viper, pause, restart, resumed, visible };
        } finally {
          player.dispose();
          await ctx.close();
        }
      })();
    };
  });
  await page.click('button');
  const result = await page.evaluate(() => window.checked);
  assert.equal(loaded, 1, 'Must exercise the shipped processor');
  assert(result.logan.peak > 0.01 && result.logan.i4 > result.logan.v10 + 12);
  assert(result.viper.peak > 0.01 && result.viper.v10 > result.viper.i4 + 12);
  assert.equal(result.pause.peak, 0);
  assert.equal(result.restart.peak, 0);
  assert.equal(result.visible.peak, 0);
  assert(result.resumed.peak > 0.01 && result.resumed.i4 > result.resumed.v10 + 12);
  console.log('Chromium played both engine orders, went silent on pause and waited for fresh telemetry on restart.');
} finally {
  await browser.close();
  await server.close();
}
