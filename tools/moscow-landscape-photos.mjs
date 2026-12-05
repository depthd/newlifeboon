import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
const [base, output] = process.argv.slice(2);
const views = JSON.parse(
  await readFile(new URL('../docs/moscow-residential-landscape/views.json', import.meta.url)),
);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--ignore-gpu-blocklist'],
});
try {
  for (const { seed, fabric, building, door, place, turn, walkM } of views) {
    if (process.env.PHOTO_SEED && seed !== Number(process.env.PHOTO_SEED)) continue;
    if (process.env.PHOTO_FABRIC && fabric !== process.env.PHOTO_FABRIC) continue;
    const page = await browser.newPage({ viewport: { width: 1040, height: 660 } });
    try {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(
        base +
          '?' +
          new URLSearchParams({ mode: 'city', seed, ...(place ? { place } : { building, door, look: 'out' }) }),
        { waitUntil: 'domcontentloaded' },
      );
      await page.waitForFunction(
        () => window.__ready && window.__walker?.() && !document.getElementById('загрузка'),
        null,
        { timeout: 180000 },
      );
      await page.evaluate((deg) => window.__turn(deg), turn);
      await page.evaluate(async () => {
        for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
      });
      if (walkM) {
        const origin = await page.evaluate(() => window.__walker());
        await page.keyboard.down('Shift');
        await page.keyboard.down('w');
        try {
          await page.waitForFunction(
            ({ origin, walkM }) => {
              const w = window.__walker();
              return Math.hypot(w.x - origin.x, w.z - origin.z) >= walkM;
            },
            { origin, walkM },
            { timeout: 180000 },
          );
        } finally {
          await page.keyboard.up('w');
          await page.keyboard.up('Shift');
        }
        await page.waitForFunction(() => window.__walker().speed < 0.05, null, { timeout: 30000 });
      }
      await page.waitForFunction(() => window.__walker().lids < 0.04);
      const measured = await page.evaluate(() => ({
        walker: window.__walker(),
        grass: window.__стоимостьКадра().трава.травинок,
      }));
      assert(measured.grass > 0);
      assert.deepEqual(errors, []);
      console.log(seed, fabric, JSON.stringify(measured));
      await page.screenshot({
        path: output + '/' + seed + '-' + fabric + '.jpg',
        quality: 90,
        style: 'body > :not(canvas):not(:has(canvas)){visibility:hidden!important}',
      });
      if (process.env.CHECK_ENTRY && seed === 44 && building) {
        await page.evaluate((deg) => window.__turn(-deg), turn);
        const origin = measured.walker;
        const distance = (p) => Math.hypot(p.x - origin.x, p.z - origin.z);
        await page.keyboard.down('w');
        try {
          await page.waitForFunction(
            (p) => {
              const w = window.__walker();
              return Math.hypot(w.x - p.x, w.z - p.z) > 2.25;
            },
            origin,
            { timeout: 60000 },
          );
        } finally {
          await page.keyboard.up('w');
        }
        const walkedOut = distance(await page.evaluate(() => window.__walker()));
        await page.keyboard.down('s');
        try {
          await page.waitForFunction(
            (p) => {
              const w = window.__walker();
              return Math.hypot(w.x - p.x, w.z - p.z) < 0.85;
            },
            origin,
            { timeout: 60000 },
          );
        } finally {
          await page.keyboard.up('s');
        }
        const back = distance(await page.evaluate(() => window.__walker()));
        await page.keyboard.press('f');
        await page.waitForFunction(() => window.__moscow().indoors, null, { timeout: 45000 });
        assert.deepEqual(errors, []);
        console.log('entry', seed, building, door, JSON.stringify({ walkedOut, back, inside: true }));
      }
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
