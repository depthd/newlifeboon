// Run against a standalone build, a dev server or Pages. Pass several URLs to compare builds.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const urls = process.argv.slice(2);
if (!urls.length) urls.push('http://127.0.0.1:5173/');
const browser = await chromium.launch({ channel: 'chromium', headless: process.env.MOSCOW_HEADED !== '1', args: [
  '--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-software-rasterizer',
] });
try {
  for (const home of urls) for (const mode of ['drive', 'walk']) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /shader|WebGL/i.test(m.text())) errors.push(m.text()); });
    try {
      const url = new URL(home);
      url.search = 'mode=city&seed=44' + (mode === 'walk' ? '&building=m20-1&door=4' : '');
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 240000 });
      await page.waitForFunction(mode => window.__ready && (mode === 'walk'
        ? window.__walker?.() : window.__moscow?.()?.driving), mode, { timeout: 240000 });
      if (mode === 'drive') await page.keyboard.down('Space');
      else await page.evaluate(() => window.__turn(-160.33));
      await page.waitForFunction(() => window.__стоимостьКадра().деревья.листьев > 0);
      const gpu = await page.evaluate(() => {
        const gl = document.querySelector('canvas').getContext('webgl2');
        return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
      });
      assert.doesNotMatch(gpu, /swiftshader|llvmpipe|software/i);
      await page.evaluate(async () => { for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame); });
      if (mode === 'drive') await page.keyboard.up('Space');
      const origin = await page.evaluate(mode => mode === 'walk' ? window.__walker() : window.__car(), mode);
      await page.keyboard.down('w');
      const trace = await page.evaluate(async ({ mode, origin }) => {
        const points = [], walk = mode === 'walk', deadline = performance.now() + 120000;
        let pos, distance, first;
        while (performance.now() < deadline) {
          const t = await new Promise(requestAnimationFrame);
          pos = walk ? window.__walker() : window.__car();
          distance = Math.hypot(pos.x - origin.x, pos.z - origin.z);
          if (distance >= (walk ? 1 : 4)) { points.push(t); first ??= [pos.x, pos.z]; }
          if (distance >= (walk ? 9 : 32)) break;
        }
        if (distance < (walk ? 9 : 32) || points.length < 3) throw Error('Route incomplete');
        const times = points.slice(1).map((t, i) => t - points[i]).sort((a, b) => a - b);
        return { frames: times.length, fps: 1000 * times.length / (points.at(-1) - points[0]),
          medianMs: times[Math.floor(times.length * 0.5)], p95Ms: times[Math.floor(times.length * 0.95)],
          first, last: [pos.x, pos.z], geometry: window.__стоимостьКадра() };
      }, { mode, origin });
      await page.keyboard.up('w');
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ url: home, mode, gpu, ...trace }));
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
