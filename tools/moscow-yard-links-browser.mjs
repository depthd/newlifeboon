// Run against a built game with its neighbouring moscow.html map.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4173/';
const group = process.argv[3] ?? 'all';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--use-gl=angle', '--ignore-gpu-blocklist'] });
const court = { id: 'yard/play/11326/143396', at: [103.83224430097087, 1433.9595091153844], yaw: 0 };
const sport = { id: 'yard/pitch/72530/17073', at: [736.1691581829455, 168.41495438331918], yaw: 2.931650152665431 };
const tower = { id: 'yard/play/182935/14292', at: [1834.0118985397953, 148.81632632078487], yaw: -2.2394578971346375 };
const url = (seed, place, path = 'index.html') => {
  const u = new URL(path, base);
  u.search = new URLSearchParams({ mode: 'city', seed: String(seed), ...(place ? { place } : {}) }).toString();
  return u.href;
};
async function walking(page, seed, expected) {
  await page.waitForFunction(() => window.__ready && window.__walker?.() && !document.getElementById('загрузка'), null, { timeout: 180000 });
  await page.waitForFunction(at => Math.hypot(window.__walker().x - at[0], window.__walker().z - at[1]) < 0.02,
    expected.at, { timeout: 15000 });
  const result = await page.evaluate(() => ({ game: window.__moscow(), foot: window.__walker() }));
  assert.equal(result.game.seed, seed);
  assert.equal(result.game.driving, false);
  assert.ok(Math.cos(result.foot.body + result.foot.neck + result.foot.eyeYaw - expected.yaw) > 0.999);
  assert.equal(new URL(page.url()).searchParams.get('place'), expected.id);
}
async function test(label, run) {
  const page = await browser.newPage({ viewport: { width: 720, height: 480 } });
  page.setDefaultTimeout(150000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route(/https:\/\/fonts\./, route => route.abort());
    await run(page);
    assert.deepEqual(errors, []);
    console.log(label, page.url());
  } catch (error) {
    console.error(label, page.url(), errors, await page.locator('#загрузка').allTextContents());
    throw error;
  } finally { await page.close(); }
}

try {
  if (group === 'all' || group === 'direct') {
    for (const [seed, alias, expected] of [[616422570, 'yard/37/235', court], [616422570, 'yard/37/228', court],
      [44, 'yard/26/79', sport], [3222181716, 'yard/27/101', tower]]) {
      await test(alias, async page => {
        await page.goto(url(seed, alias), { waitUntil: 'domcontentloaded' });
        await walking(page, seed, expected);
      });
    }
  }
  if (group === 'all' || group === 'choice') {
    await test('Reused number', async page => {
      await page.goto(url(616422570, 'yard/37/238'), { waitUntil: 'domcontentloaded' });
      const links = page.locator('#загрузка a[href*="place="]');
      await links.first().waitFor();
      assert.equal(await links.count(), 2);
      await links.filter({ hasText: '90080ad' }).click();
      await walking(page, 616422570, court);
    });
    await test('Removed yard', async page => {
      await page.goto(url(616422570, 'yard/16/53'), { waitUntil: 'domcontentloaded' });
      const map = page.getByRole('link', { name: 'Открыть карту города' });
      await map.waitFor();
      assert.equal(await page.locator('#загрузка a').count(), 1);
      const target = new URL(await map.getAttribute('href'));
      assert.ok(target.pathname.endsWith('/moscow.html'));
      assert.equal(target.searchParams.get('seed'), '616422570');
    });
  }
  if (group === 'all' || group === 'map') {
    await test('Map, game, embedded map and reload', async page => {
      const seed = 44;
      await page.goto(url(seed, null, 'moscow.html'), { waitUntil: 'domcontentloaded' });
      await page.locator('#placeKind').selectOption('court');
      await page.locator('#placeTarget').selectOption(sport.id);
      assert.equal(new URL(await page.locator('#visitPlace').getAttribute('href')).searchParams.get('place'), sport.id);
      await page.locator('#visitPlace').click();
      await walking(page, seed, sport);
      await page.locator('#moscow-map').click();
      const frame = page.frameLocator('dialog iframe');
      await frame.locator('#placeKind').selectOption('court');
      const alternate = await frame.locator('#placeTarget option').evaluateAll((opts, prev) =>
        opts.find(o => o.value && o.value !== prev).value, sport.id);
      await frame.locator('#placeTarget').selectOption(alternate);
      await frame.locator('#visitPlace').click();
      await page.locator('dialog').waitFor({ state: 'detached' });
      assert.equal(new URL(page.url()).searchParams.get('place'), alternate);
      const foot = await page.evaluate(() => window.__walker());
      await page.reload({ waitUntil: 'domcontentloaded' });
      await walking(page, seed, { id: alternate, at: [foot.x, foot.z], yaw: foot.body + foot.neck + foot.eyeYaw });
    });
  }
} finally { await browser.close(); }
