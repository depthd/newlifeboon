import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [base, out] = process.argv.slice(2);
assert.ok(base && out, 'Usage: node tools/moscow-architecture-review.mjs URL OUTPUT');
const cases = [
  ['center-street', 3270427717, 'center-26-9/door/0', -25],
  ['panel-heldout', 3974987321, 'm23-6/door/1', 22],
  ['estate-heldout', 306050186, 'estate-47-2-3/door/2', 22],
  ['center-court', 31492487, 'center-0-0/door/1', 18],
  ['panel-series', 44, 'm19-2/door/1', 26],
  ['estate-sections', 44, 'estate-21-0-0/door/2', -24],
];
const mesa = process.env.MOSCOW_REVIEW_MESA === '1';
const executablePath = process.env.CHROMIUM_PATH;
const browser = await chromium.launch({ executablePath, headless: !mesa, args: mesa ?
  ['--ozone-platform=x11', '--use-gl=angle', '--use-angle=gles', '--ignore-gpu-blocklist'] :
  ['--enable-unsafe-swiftshader'] });
const report = [];
await mkdir(out, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  page.setDefaultTimeout(180000);
  for (const [name, seed, place, turn] of cases) {
    const errors = [];
    const onError = error => errors.push(error.message);
    page.on('pageerror', onError);
    try {
      const url = new URL(base);
      url.search = new URLSearchParams({ mode: 'city', seed: String(seed), place });
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready && window.__walker?.() && !document.getElementById('загрузка'));
      const build = (await page.locator('#build').textContent()).trim();
      if (process.env.MOSCOW_EXPECT_BUILD) assert.equal(build, process.env.MOSCOW_EXPECT_BUILD);
      const gpu = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      if (mesa) assert.match(gpu, /Mesa.*llvmpipe/);
      const prompt = await page.locator('#moscow-door').textContent();
      assert.match(prompt, /подъезд/i);
      const views = [];
      async function shot(view) {
        await page.waitForFunction(() => window.__walker().lids < 0.02 && window.__walker().speed < 0.04);
        const file = `${name}-${view}.jpg`;
        await page.screenshot({ path: join(out, file), quality: 91,
          style: 'body > :not(canvas):not(:has(canvas)){visibility:hidden!important}' });
        const pose = await page.evaluate(() => ({ walker: window.__walker(), frame: window.__стоимостьКадра() }));
        views.push({ view, file, ...pose });
      }
      await shot('door');
      // Advance the actual walking simulation and stop by travelled distance.
      await page.evaluate(() => new Promise(resolve => {
        const origin = window.__walker().walked;
        const key = type => window.dispatchEvent(new KeyboardEvent(type, { code: 'KeyS', key: 's' }));
        key('keydown');
        let ticks = 0;
        function poll() {
          if (window.__walker().walked - origin >= 6.35 || ++ticks >= 180) {
            key('keyup'); resolve();
          } else requestAnimationFrame(poll);
        }
        requestAnimationFrame(poll);
      }));
      const backed = await page.evaluate(() => window.__walker().walked) - views[0].walker.walked;
      assert.ok(backed >= 5.5, 'The sidewalk view must move away from the door');
      await page.evaluate(angle => window.__turn(angle), turn);
      await shot('facade');
      assert.deepEqual(errors, []);
      report.push({ name, seed, place, url: url.href, turn, build, gpu, prompt, views });
      console.log(name, seed, place, 'backed', backed.toFixed(2), 'm');
      await writeFile(join(out, 'captures.json'), JSON.stringify(report, null, 2) + '\n');
    } finally { page.off('pageerror', onError); }
  }
} finally { await browser.close(); }
