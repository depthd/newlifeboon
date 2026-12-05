// Run against the normal game and map served from the same build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { residentialInterior } from '../src/city/moscow/interiors.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:5199/';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [seed, building, door, takeStairs] of [
    [44, 'estate-21-0-0', 2, true],
    [31492487, 'center-0-0', 1, false],
  ]) {
    const plan = generateDistrict('city', seed);
    const house = plan.buildings.find(b => b.id === building);
    const target = interiorTarget(house, door, seed, plan.venues);
    const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
    page.setDefaultTimeout(180000);
    page.on('pageerror', error => console.error(seed, error.message));
    // Observe the text actually submitted to the 3D plaque textures and the floor map.
    // The interior creates its same-origin frame and draws before the next browser task.
    await page.addInitScript(() => {
      const append = Element.prototype.append;
      Element.prototype.append = function (...nodes) {
        append.apply(this, nodes);
        for (const frame of nodes) {
          if (frame.title !== 'Исследование подъезда') continue;
          const win = frame.contentWindow;
          win.plaques = new Set();
          win.mapText = new Map();
          const proto = win.CanvasRenderingContext2D.prototype, draw = proto.fillText;
          proto.fillText = function (text, x, y, ...rest) {
            if (this.canvas.id === 'map') win.mapText.set(text, { x, y });
            else if (this.canvas.width === 384 && this.canvas.height === 144) win.plaques.add(text);
            return draw.call(this, text, x, y, ...rest);
          };
        }
      };
    });
    try {
      const query = new URLSearchParams({ mode: 'city', seed: String(seed), building, door: String(door) });
      if (takeStairs) {
        // The city plan centres the selected exterior door. Click just inside
        // its footprint to pick that entrance and open it through the map UI.
        await page.goto(new URL('moscow.html?' + query, base).href, { waitUntil: 'domcontentloaded' });
        await page.locator('#placeKind').selectOption('home');
        await page.locator('#placeTarget').selectOption(building + '/door/' + door);
        const point = await page.locator('#map').evaluate((canvas, outward) => ({
          x: canvas.clientWidth / 2 - outward.x * 2,
          y: canvas.clientHeight / 2 - outward.z * 2,
        }), house.entrances[door].outward);
        await page.locator('#map').click({ position: point });
        await page.locator('#housePlan').click();
      } else {
        await page.goto(new URL('?' + query, base).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ready && window.__walker?.() && !document.getElementById('moscow-door').hidden);
        await page.keyboard.press('f');
      }
      const frame = page.frameLocator('iframe[title="Исследование подъезда"]');
      await frame.locator('#mapSize').evaluate(button => button.click());
      const map = frame.locator('#map');
      async function checkFloor(floor) {
        const model = residentialInterior(target.building, target.housingClass, () => 0.5, target.doorIndex, floor);
        await frame.getByText('Подъезд ' + target.entranceNumber + ' · Этаж ' + floor + ' из ' + model.floors, { exact: true }).waitFor();
        const { plaques, mapNumbers } = await map.evaluate(canvas => ({
          plaques: [...canvas.ownerDocument.defaultView.plaques],
          mapNumbers: [...canvas.ownerDocument.defaultView.mapText.keys()].filter(t => /^\d+$/.test(t)).map(Number),
        }));
        assert.deepEqual(mapNumbers.toSorted((a, b) => a - b), model.apartments.map(a => a.number));
        for (const flat of model.apartments) assert.ok(plaques.includes('КВ. ' + flat.number), flat.id);
        console.log(seed, building, door, 'этаж', floor, 'карта и таблички', mapNumbers);
        return plaques;
      }
      const plaques = await checkFloor(1);
      const range = target.building.apartmentNumbers;
      assert.ok(plaques.includes('КВ. ' + range.first + '–' + range.last));
      if (takeStairs) {
        const stair = await map.evaluate(canvas => canvas.ownerDocument.defaultView.mapText.get('↑'));
        await map.click({ position: stair });
        const up = frame.getByRole('button', { name: 'Подняться на 2' });
        await up.waitFor();
        await map.evaluate(canvas => { canvas.ownerDocument.defaultView.mapText.clear(); });
        await up.evaluate(button => button.click());
        await frame.getByText('Подъезд 2 · Этаж 2 из ' + target.building.floors, { exact: true }).waitFor();
        // Clear labels from the previous floor and force an ordinary redraw.
        await frame.locator('#mapSize').evaluate(button => button.click());
        await map.evaluate(canvas => { canvas.ownerDocument.defaultView.mapText.clear(); });
        await frame.locator('#mapSize').evaluate(button => button.click());
        await checkFloor(2);
      }
      await page.goto(new URL('moscow.html?mode=city&seed=' + seed, base).href, { waitUntil: 'domcontentloaded' });
      await page.locator('#placeKind option[value=home]').waitFor({ state: 'attached' });
      const downloading = page.waitForEvent('download');
      await page.locator('#openData').click();
      const download = await downloading;
      const data = JSON.parse(await readFile(await download.path(), 'utf8'));
      assert.equal(data.seed, seed);
      const entry = data.apartmentNumbers.find(r => r.buildingId === building && r.doorIndex === door);
      for (const [key, value] of Object.entries(range)) assert.equal(entry[key], value, key);
      for (const floor of takeStairs ? [1, 2] : [1]) {
        const model = residentialInterior(target.building, target.housingClass, () => 0.5, target.doorIndex, floor);
        assert.deepEqual(entry.apartments.filter(a => a.floor === floor),
          model.apartments.map(a => ({ id: a.id, floor, number: a.number })));
      }
      console.log(seed, 'экспорт', entry.first, entry.last);
    } catch (error) {
      console.error(await Promise.all(page.frames().map(async frame =>
        ({ url: frame.url(), text: (await frame.locator('body').innerText({ timeout: 5000 })).slice(-1200) }))));
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
