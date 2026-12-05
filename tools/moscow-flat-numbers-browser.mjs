// Run against the normal game and map served from the same build.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { residentialInterior } from '../src/city/moscow/interiors.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:5199/';
const evidence = process.env.MOSCOW_FLAT_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });
const entranceFrame = 'iframe[title="Исследование подъезда"]';
const rangeLabel = (first, last) => 'КВ. ' + first + (last > first ? '–' + last : '');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [seed, building, door, fromMap, floors] of [
    [31492487, 'center-0-0', 1, false, [1, 2, 3]],
    [44, 'estate-21-0-0', 2, true, [1, 2]],
  ]) {
    const plan = generateDistrict('city', seed);
    const house = plan.buildings.find(b => b.id === building);
    const target = interiorTarget(house, door, seed, plan.venues);
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    page.setDefaultTimeout(180000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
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
          win.plaqueUploads = new Set();
          const texts = new WeakMap();
          const proto = win.CanvasRenderingContext2D.prototype, draw = proto.fillText, clear = proto.clearRect;
          proto.clearRect = function (...args) {
            if (this.canvas.id === 'map') win.mapText.clear();
            return clear.apply(this, args);
          };
          proto.fillText = function (text, x, y, ...rest) {
            if (this.canvas.id === 'map') win.mapText.set(text, { x, y });
            else if (this.canvas.width === 384 && this.canvas.height === 144) {
              texts.set(this.canvas, text);
              win.plaques.add(text);
            }
            return draw.call(this, text, x, y, ...rest);
          };
          const gl = win.WebGL2RenderingContext.prototype;
          for (const key of ['texSubImage2D', 'texImage2D']) {
            const upload = gl[key];
            gl[key] = function (...args) {
              const text = texts.get(args.at(-1));
              if (text) win.plaqueUploads.add(text);
              return upload.apply(this, args);
            };
          }
        }
      };
    });
    try {
      const query = new URLSearchParams({ mode: 'city', seed: String(seed), building, door: String(door) });
      async function openFromMap() {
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
      }
      if (fromMap) await openFromMap();
      else {
        await page.goto(new URL('?' + query, base).href, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ready && window.__walker?.() && !document.getElementById('moscow-door').hidden);
        await page.keyboard.press('f');
      }
      const frame = page.frameLocator(entranceFrame);
      const map = frame.locator('#map');
      const range = target.building.apartmentNumbers;
      const targetEntrance = seed === 31492487;
      if (targetEntrance) {
        assert.equal(target.entranceNumber, 2);
        assert.deepEqual([range.first, range.last], [16, 24]);
      }
      async function checkFloor(floor, saveEvidence = true) {
        const model = residentialInterior(target.building, target.housingClass, () => 0.5, target.doorIndex, floor);
        await frame.getByText('Подъезд ' + target.entranceNumber + ' · Этаж ' + floor + ' из ' + model.floors, { exact: true }).waitFor();
        const numbers = model.apartments.map(a => a.number);
        if (targetEntrance) assert.deepEqual(numbers, [[16, 17, 18], [19, 20, 21], [22, 23, 24]][floor - 1]);
        const { plaques, mapNumbers } = await map.evaluate(canvas => ({
          plaques: [...canvas.ownerDocument.defaultView.plaques],
          mapNumbers: [...canvas.ownerDocument.defaultView.mapText.keys()].filter(t => /^\d+$/.test(t)).map(Number),
        }));
        assert.deepEqual(mapNumbers.toSorted((a, b) => a - b), numbers);
        for (const flat of model.apartments) assert.ok(plaques.includes('КВ. ' + flat.number), flat.id);
        const expected = floor === 1 ? rangeLabel(range.first, range.last) : rangeLabel(numbers[0], numbers.at(-1));
        assert.ok(plaques.includes(expected), `${seed} ${building} дверь ${door} этаж ${floor}: ${expected}`);
        if (floor > 1) assert.ok(plaques.includes('ЭТАЖ ' + floor));
        if (targetEntrance) {
          await page.waitForFunction(({ selector, text }) =>
            document.querySelector(selector)?.contentWindow?.plaqueUploads.has(text),
          { selector: entranceFrame, text: expected }, { timeout: 10000 });
          if (evidence && saveEvidence) await page.screenshot({ path: join(evidence, `${seed}-door-${door}-floor-${floor}.png`) });
        }
        console.log(seed, building, door, 'этаж', floor, 'карта', mapNumbers, 'табличка', expected);
      }
      await frame.locator('#mapSize').evaluate(button => button.click());
      await checkFloor(1);
      if (!fromMap) {
        // Check the same outside door through the city plan as well. Run the
        // stairs there so the exterior renderer does not compete for frames.
        await openFromMap();
        await frame.locator('#mapSize').evaluate(button => button.click());
        await checkFloor(1, false);
      }
      const stair = await map.evaluate(canvas => canvas.ownerDocument.defaultView.mapText.get('↑'));
      await map.click({ position: stair });
      for (const floor of floors.slice(1)) {
        await frame.getByRole('button', { name: 'Подняться на ' + floor, exact: true }).click();
        await checkFloor(floor);
      }
      await page.goto(new URL('moscow.html?mode=city&seed=' + seed, base).href, { waitUntil: 'domcontentloaded' });
      await page.locator('#placeKind option[value=home]').waitFor({ state: 'attached' });
      const downloading = page.waitForEvent('download');
      await page.locator('#openData').click();
      const download = await downloading;
      const data = JSON.parse(await readFile(await download.path(), 'utf8'));
      assert.equal(data.seed, seed);
      const entry = data.apartmentNumbers.find(r => r.buildingId === building && r.doorIndex === door);
      assert.equal(entry?.entranceNumber, target.entranceNumber);
      for (const [key, value] of Object.entries(range)) assert.equal(entry[key], value, key);
      for (const floor of floors) {
        const model = residentialInterior(target.building, target.housingClass, () => 0.5, target.doorIndex, floor);
        assert.deepEqual(entry.apartments.filter(a => a.floor === floor),
          model.apartments.map(a => ({ id: a.id, floor, number: a.number })));
      }
      assert.deepEqual(errors, []);
      console.log(seed, 'экспорт', entry.first, entry.last);
    } catch (error) {
      console.error(seed, building, door, 'ошибка проверки', error.message);
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
