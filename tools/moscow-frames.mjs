// Run against a standalone build, a dev server or Pages. Pass several URLs to compare builds.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// --long-drive measures the 300 m avenue where grass-field rebuilds were first visible.
const longDrive = process.argv.includes('--long-drive');
const urls = process.argv.slice(2).filter(arg => arg !== '--long-drive');
const routes = longDrive
  ? [{ mode: 'avenue', query: 'seed=2354163086&street=city-79&along=0.08&direction=1', startM: 0, endM: 300 }]
  : [
      { mode: 'drive', query: 'seed=44', startM: 4, endM: 32 },
      { mode: 'walk', query: 'seed=44&building=m20-1&door=4', startM: 1, endM: 9 },
    ];
if (!urls.length) urls.push('http://127.0.0.1:5173/');
const browser = await chromium.launch({ channel: 'chromium', headless: process.env.MOSCOW_HEADED !== '1', args: [
  '--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-software-rasterizer',
] });
try {
  for (const home of urls) for (const route of routes) {
    const { mode } = route;
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /shader|WebGL/i.test(m.text())) errors.push(m.text()); });
    try {
      const url = new URL(home);
      url.search = 'mode=city&' + route.query;
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 240000 });
      await page.waitForFunction(mode => window.__ready && (mode === 'walk'
        ? window.__walker?.() : window.__moscow?.()?.driving), mode, { timeout: 240000 });
      if (mode !== 'walk') await page.keyboard.down('Space');
      else await page.evaluate(() => window.__turn(-160.33));
      await page.waitForFunction(() => window.__стоимостьКадра().деревья.листьев > 0);
      const gpu = await page.evaluate(() => {
        const gl = document.querySelector('canvas').getContext('webgl2');
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
      });
      assert.doesNotMatch(gpu, /swiftshader|llvmpipe|software/i);
      await page.evaluate(async () => { for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame); });
      if (mode !== 'walk') await page.keyboard.up('Space');
      const origin = await page.evaluate(mode => mode === 'walk' ? window.__walker() : window.__car(), mode);
      await page.keyboard.down('w');
      const trace = await page.evaluate(async ({ route, origin }) => {
        const { mode, startM, endM } = route;
        const points = [], walk = mode === 'walk', deadline = performance.now() + 120000;
        let pos, distance = 0, first;
        const vegetation = [];
        let nextMark = 0;
        while (performance.now() < deadline) {
          const t = await new Promise(requestAnimationFrame);
          pos = walk ? window.__walker() : window.__car();
          distance = Math.hypot(pos.x - origin.x, pos.z - origin.z);
          if (mode === 'avenue' && distance >= nextMark) {
            const cost = window.__стоимостьКадра();
            vegetation.push({ metres: Math.round(distance), trees: cost.деревья.деревьев, blades: cost.трава.травинок });
            nextMark += 25;
          }
          if (distance >= startM) { points.push(t); first ??= [pos.x, pos.z]; }
          if (distance >= endM) break;
        }
        if (distance < endM || points.length < 3) throw Error('Route incomplete');
        const times = points.slice(1).map((t, i) => t - points[i]).sort((a, b) => a - b);
        return { frames: times.length, fps: 1000 * times.length / (points.at(-1) - points[0]),
          medianMs: times[Math.floor(times.length * 0.5)], p95Ms: times[Math.floor(times.length * 0.95)],
          distanceM: distance, vegetation, first, last: [pos.x, pos.z], geometry: window.__стоимостьКадра() };
      }, { route, origin });
      await page.keyboard.up('w');
      if (mode === 'avenue') {
        assert.ok(trace.vegetation.length >= 12, 'Missing distance samples');
        assert.ok(trace.vegetation.every(sample => sample.blades > 0 && sample.trees > 0),
          'The reference avenue must retain its grass and trees during the trip');
      }
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ url: home, mode, gpu, ...trace }));
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
