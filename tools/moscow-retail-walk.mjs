// node tools/moscow-retail-walk.mjs URL OUTPUT-DIR seed:building:door ...
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [base, out, ...targets] = process.argv.slice(2);
assert(base && out && targets.length);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
const results = [];
try {
  for (const spec of targets) {
    const [seed, building, door] = spec.split(':');
    const id = building + '/shop/' + door;
    const url = new URL(base);
    url.search = new URLSearchParams({ mode: 'city', seed, place: id });
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    page.setDefaultTimeout(150000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => window.__ready && window.__walker?.() && !document.querySelector('#moscow-door').hidden,
      );
      const button = page.locator('#moscow-door');
      const sign = await button.innerText();
      const start = await page.evaluate(() => window.__walker());
      const gapFrom = (pt) =>
        page.evaluate((pt) => {
          const w = window.__walker();
          return Math.hypot(w.x - pt.x, w.z - pt.z);
        }, pt);
      const beyond = (pt, limit) =>
        page.waitForFunction(
          ([pt, limit]) => {
            const w = window.__walker();
            return Math.hypot(w.x - pt.x, w.z - pt.z) >= limit;
          },
          [pt, limit],
        );
      // Back out of activation range, then walk to the same door under ordinary collision.
      await page.keyboard.down('s');
      await beyond(start, 2.8);
      await page.keyboard.up('s');
      await button.waitFor({ state: 'hidden' });
      const back = await gapFrom(start);
      const prefix = join(out, [seed, building, door].join('-'));
      await page.screenshot({
        path: prefix + '-street.jpg',
        type: 'jpeg',
        quality: 78,
        style: '.layer { visibility: hidden }',
      });
      await page.keyboard.down('w');
      await button.waitFor({ state: 'visible' });
      await page.keyboard.up('w');
      assert.equal(await button.innerText(), sign);
      await page.keyboard.press('f');
      await page.waitForFunction((id) => window.__moscow().venue === id, id);
      const inside = await page.evaluate(() => window.__walker());
      await page.keyboard.down('w');
      await beyond(inside, 1);
      await page.keyboard.up('w');
      const walked = await gapFrom(inside);
      await page.screenshot({
        path: prefix + '-room.jpg',
        type: 'jpeg',
        quality: 78,
        style: '.layer { visibility: hidden }',
      });
      await page.keyboard.down('s');
      await button.waitFor({ state: 'visible' });
      await page.keyboard.up('s');
      await page.keyboard.press('f');
      await page.waitForFunction(() => !window.__moscow().indoors && !!window.__walker());
      assert.deepEqual(errors, []);
      const result = {
        seed: Number(seed),
        id,
        sign,
        backedM: +back.toFixed(2),
        walkedInsideM: +walked.toFixed(2),
      };
      results.push(result);
      console.log(result);
      await writeFile(join(out, 'walk.json'), JSON.stringify(results, null, 2) + '\n');
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
