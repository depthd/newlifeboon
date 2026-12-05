// Exercise a predeclared sample through the shipped cockpit, pedestrian controller and city map.
// Usage: node tools/moscow-review.mjs <game URL> <output folder> [seed ...]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';

const [home, folder, ...requested] = process.argv.slice(2);
if (!home || !folder) throw Error('Pass the game URL and a new capture directory.');
const out = resolve(folder);
await mkdir(out, { recursive: true });
const seeds = requested.length
  ? requested.map((n) => {
      assert(/^\d+$/.test(n) && Number(n) <= 0xffffffff);
      return Number(n);
    })
  : Array.from({ length: 3 }, () => randomBytes(4).readUInt32LE());
await writeFile(join(out, 'seeds.json'), JSON.stringify(seeds), { flag: 'wx' });
const results = [],
  errors = [];
function choose(list, seed, key) {
  assert(list.length, key + ' is missing');
  let hash = seed;
  for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  return list.slice().sort((a, b) => a.id.localeCompare(b.id))[hash % list.length];
}
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-software-rasterizer'],
});
try {
  for (const [number, seed] of seeds.entries()) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push({ seed, error: e.message }));
    page.on('console', (m) => {
      if (m.type() === 'error' && /shader|WebGLProgram/i.test(m.text()))
        errors.push({ seed, error: m.text().slice(0, 320) });
    });
    const url = new URL(home);
    url.search = new URLSearchParams({ mode: 'city', seed: String(seed) }).toString();
    const record = { seed, views: [] };
    results.push(record);
    try {
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 150000 });
      await page.waitForFunction(
        () => window.__ready && window.__moscow().driving && !document.getElementById('загрузка'),
        null,
        { timeout: 210000 },
      );
      const carOrigin = await page.evaluate(() => window.__car());
      async function capture(kind, place) {
        await page.waitForFunction(() => !window.__walker() || window.__walker().lids < 0.04);
        await page.evaluate(async () => {
          for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
        });
        const file = seed + '-' + kind + '.jpg';
        // Hide the buttons for the evidence photographs only. The image is the unmodified game canvas.
        await page.screenshot({
          path: join(out, file),
          quality: 92,
          style: 'body > :not(canvas):not(:has(canvas)){visibility:hidden!important}',
        });
        const data = await page.evaluate(() => ({
          walker: window.__walker(),
          car: window.__car(),
          city: window.__moscow(),
          frame: window.__стоимостьКадра(),
        }));
        assert.equal(data.city.seed, seed);
        assert(data.frame.треугольников > 500);
        const link = new URL(url);
        if (place) link.searchParams.set('place', place.id);
        record.views.push({
          kind,
          file,
          place: place?.id,
          label: place?.label,
          url: link.href,
          at: data.walker ? { x: data.walker.x, z: data.walker.z } : { x: data.car.x, z: data.car.z },
          triangles: data.frame.треугольников,
        });
        console.log(seed, kind, place?.id ?? 'spawn');
      }
      async function map() {
        await page.locator('#moscow-map').click();
        const frame = page.frameLocator('iframe[title="План Москвы"]');
        await frame.locator('#placeKind option[value=retail]').waitFor({ state: 'attached', timeout: 90000 });
        return frame;
      }
      await capture('drive');
      let frame = await map();
      const received = page.waitForEvent('download');
      await frame.locator('#openData').click();
      const download = await received,
        plan = JSON.parse(await readFile(await download.path(), 'utf8'));
      assert.equal(plan.seed, seed);
      assert.equal(plan.buildings.length, (await page.evaluate(() => window.__moscow())).buildings);
      record.counts = {
        buildings: plan.buildings.length,
        parks: plan.parks.length,
        places: plan.places.length,
        shops: plan.venues.length,
        streets: plan.addresses.names.length,
        land: plan.site.kind,
        metro: plan.transit.portals.filter((p) => p.kind === 'metro-entrance').length,
      };
      const buildings = new Map(plan.buildings.map((b) => [b.id, b]));
      const homes = plan.places.filter((p) => p.kind === 'home');
      const list = ['center', 'micro', 'estate'].flatMap((fabric) => {
        const pool = homes.filter((p) => plan.blocks[buildings.get(p.buildingId).blockId].fabric === fabric);
        return pool.length ? [[fabric, choose(pool, seed, fabric)]] : [];
      });
      list.push(
        [
          'court',
          choose(
            plan.places.filter((p) => p.kind === 'court'),
            seed,
            'court',
          ),
        ],
        [
          'park',
          choose(
            plan.places.filter((p) => p.kind === 'park'),
            seed,
            'park',
          ),
        ],
        [
          'transit',
          choose(
            plan.places.filter((p) => p.kind === (number % 2 ? 'bus' : 'metro')),
            seed,
            'transit',
          ),
        ],
        [
          'retail',
          choose(
            plan.places.filter((p) => p.kind === 'retail'),
            seed,
            'retail',
          ),
        ],
      );
      if (plan.places.some((p) => p.kind === 'waterfront'))
        list.push([
          'waterfront',
          choose(
            plan.places.filter((p) => p.kind === 'waterfront'),
            seed,
            'waterfront',
          ),
        ]);
      for (const [kind, place] of list) {
        await frame.locator('#placeKind').selectOption(place.kind);
        await frame.locator('#placeTarget').selectOption(place.id);
        await frame.locator('#visitPlace').click();
        await page.locator('dialog').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !!window.__walker() && !window.__moscow().driving);
        const pos = await page.evaluate(() => window.__walker());
        assert(
          Math.hypot(pos.x - place.at.x, pos.z - place.at.z) < 23,
          kind + ' did not reach its real approach',
        );
        if (['center', 'micro', 'estate'].includes(kind)) {
          // Identical street inspection at every residential door, irrespective of how it looks.
          await page.keyboard.down('s');
          await page.waitForTimeout(2100);
          await page.keyboard.up('s');
          await page.evaluate(() => window.__turn(52));
        } else if (kind === 'retail') {
          await page.keyboard.press('f');
          await page.waitForFunction((id) => window.__moscow().venue === id, place.id, { timeout: 8000 });
        }
        await capture(kind, place);
        frame = await map();
      }
      await page.getByRole('button', { name: 'Вернуться в игру · Esc' }).click();
      const end = await page.evaluate(() => window.__car());
      assert(
        Math.hypot(end.x - carOrigin.x, end.z - carOrigin.z) < 2,
        'Opening the map moved the parked car',
      );
    } catch (error) {
      errors.push({ seed, error: String(error) });
      console.error(seed, error.message);
    } finally {
      await page.close();
      await writeFile(join(out, 'review.json'), JSON.stringify({ results, errors }, null, 2));
    }
  }
} finally {
  await browser.close();
}
assert.deepEqual(errors, []);
