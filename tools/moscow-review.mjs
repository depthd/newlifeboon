// Exercise a predeclared sample through the shipped cockpit, pedestrian controller and city map.
// Usage: node tools/moscow-review.mjs <game URL> <output folder> [seed ...]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { yardDestinations } from '../src/city/moscow/yard-links.ts';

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
assert.equal(new Set(seeds).size, seeds.length, 'Each seed must identify a different city');
await writeFile(join(out, 'seeds.json'), JSON.stringify(seeds), { flag: 'wx' });
const baseline = process.env.MOSCOW_REVIEW_BASELINE
  ? JSON.parse(await readFile(process.env.MOSCOW_REVIEW_BASELINE, 'utf8'))
  : undefined;
if (baseline) await mkdir(join(out, 'before'), { recursive: true });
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
    page.on('pageerror', (e) => {
      errors.push({ seed, error: e.message });
      console.error(seed, e.message);
    });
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

      record.build = await page.locator('#build').textContent();
      record.viewport = page.viewportSize();
      const earlier = baseline?.results.find((r) => r.seed === seed);
      if (baseline) assert(earlier, 'Missing baseline seed ' + seed);

      async function capture(kind, place, baselineView) {
        await page.waitForFunction(() => !window.__walker() || window.__walker().lids < 0.04);
        await page.evaluate(async () => {
          for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
        });
        const file = seed + '-' + kind + '.jpg';
        // Hide the buttons for the evidence photographs only. The image is the unmodified game canvas.
        const pixels = await page.screenshot({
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
        const exposure = await page.evaluate(async (jpeg) => {
          const image = new Image();
          image.src = 'data:image/jpeg;base64,' + jpeg;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = 64;
          canvas.height = 40;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          const rgb = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const levels = [];
          for (let i = 0; i < rgb.length; i += 4)
            levels.push(0.21 * rgb[i] + 0.72 * rgb[i + 1] + 0.07 * rgb[i + 2]);
          levels.sort((a, b) => a - b);
          return [0.05, 0.5, 0.95].map((p) => Math.round(levels[Math.floor(p * levels.length)]));
        }, pixels.toString('base64'));
        assert(exposure[2] - exposure[0] > 22, kind + ' shows a blank or occluded frame');
        assert.equal(data.city.seed, seed);
        assert(data.frame.треугольников > 500);
        const link = new URL(url);
        if (place) link.searchParams.set('place', place.id);
        const previous = baselineView ?? earlier?.views.find((v) => v.kind === kind && v.place === place?.id);
        let before;
        if (previous?.file && basename(previous.file) === previous.file) {
          try {
            await copyFile(join(dirname(process.env.MOSCOW_REVIEW_BASELINE), previous.file), join(out, 'before', file));
            before = 'before/' + file;
          } catch (error) {
            // A manifest shared without photographs still identifies the original destinations.
            if (error.code !== 'ENOENT') throw error;
          }
        }
        record.views.push({
          kind,
          file,
          place: place?.id,
          label: place?.label,
          url: link.href,
          at: data.walker ? { x: data.walker.x, z: data.walker.z } : { x: data.car.x, z: data.car.z },
          triangles: data.frame.треугольников,
          exposure,
          before,
        });
        console.log(seed, kind, place?.id ?? 'spawn');
      }
      async function map() {
        await page.locator('#moscow-map').click();
        const frame = page.frameLocator('iframe[title="План Москвы"]');
        await frame.locator('#placeKind option[value=retail]').waitFor({ state: 'attached', timeout: 90000 });
        return frame;
      }
      const gpu = await page.evaluate(() => {
        const gl = document.querySelector('canvas').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      record.gpu = gpu;
      await capture('drive');
      const start = await page.evaluate(() => window.__car());
      await page.keyboard.down('w');
      try {
        record.drive = await page.evaluate(async (start) => {
          const times = [], drivingFrames = [],
            started = performance.now();
          let distance = 0;
          while (performance.now() - started < 35000 && distance < 25) {
            times.push(await new Promise(requestAnimationFrame));
            const car = window.__car();
            distance = Math.hypot(car.x - start.x, car.z - start.z);
            if (distance >= 4) drivingFrames.push(times.at(-1));
          }
          const deltas = times
            .slice(1)
            .map((t, i) => t - times[i])
            .sort((a, b) => a - b);
          return {
            distance,
            meanFps: (1000 * (times.length - 1)) / (times.at(-1) - times[0]),
            rollingFps: (1000 * (drivingFrames.length - 1)) / (drivingFrames.at(-1) - drivingFrames[0]),
            p95Ms: deltas[Math.floor(deltas.length * 0.95)],
            frame: window.__стоимостьКадра(),
          };
        }, start);
        assert(record.drive.distance >= 24.9, 'The car could not drive 25 m from its ordinary start');
      } finally {
        await page.keyboard.up('w');
      }
      await page.keyboard.down('Space');
      await page.waitForFunction(() => Math.abs(window.__car().speed) < 0.1, null, { timeout: 15000 });
      const carOrigin = await page.evaluate(() => window.__car());
      await page.keyboard.up('Space');
      let frame = await map();
      const received = page.waitForEvent('download', { timeout: 180000 });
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
      const list = ['center', 'micro', 'estate'].map((fabric) => {
        const pool = homes.filter((p) => plan.blocks[buildings.get(p.buildingId).blockId].fabric === fabric);
        return [fabric, choose(pool, seed, fabric)];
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
      list.push([
        'street',
        choose(
          plan.places.filter((p) => p.kind === 'street'),
          seed,
          'street',
        ),
      ]);
      for (const [kind, candidate] of list) {
        try {
          const previous = earlier?.views.find((v) => v.kind === kind);
          let place = previous?.place ? plan.places.find((p) => p.id === previous.place) : candidate;
          if (!place && kind === 'court' && previous?.place) {
            const choices = yardDestinations(plan, previous.place);
            const matches = choices.filter(c => c.revisions.some(r => earlier.build?.includes(r)));
            const known = matches.length ? matches : choices;
            if (known.length === 1) place = known[0].place;
            else if (previous.at) {
              const nearby = known.filter(({ place: p }) => p && [p.at, p.approach].some(at =>
                at && Math.hypot(previous.at.x - at.x, previous.at.z - at.z) < 0.02));
              if (nearby.length === 1) place = nearby[0].place;
            }
          }
          assert(place, 'Cannot identify original destination ' + previous?.place);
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
            await page.locator('#moscow-door').waitFor({ state: 'visible' });
            const label = await page.locator('#moscow-door').textContent();
            assert(
              label?.includes(place.label.split(' · ')[0]),
              'Door prompt differs from the selected shop: ' + label,
            );
            const entered = Date.now();
            await page.keyboard.press('f');
            await page.waitForFunction((id) => window.__moscow().venue === id, place.id, { timeout: 30000 });
            record.shopEntryMs = Date.now() - entered;
          }
          await capture(kind, place, previous);
        } catch (error) {
          const info = await page.evaluate(() => ({
            city: window.__moscow(),
            walker: window.__walker(),
            door: document.querySelector('#moscow-door')?.textContent,
            frame: document.querySelector('iframe')?.title,
          }));
          errors.push({ seed, kind, error: String(error), info });
          console.error(seed, kind, String(error), JSON.stringify(info));
          await page.screenshot({ path: join(out, seed + '-' + kind + '-failure.jpg'), quality: 88 });
          if (info.frame === 'Исследование подъезда')
            await page.frameLocator('iframe[title="Исследование подъезда"]').locator('#leave').click();
        }
        if (!(await page.locator('dialog[open]').count())) frame = await map();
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
// Keep a browsable, local record even for a rejected batch.
const titles = {
  drive: 'Старт за рулём',
  street: 'Улица с тротуара',
  center: 'Исторический центр',
  micro: 'Панельный микрорайон',
  estate: 'Современный ЖК',
  court: 'Двор',
  park: 'Парк',
  waterfront: 'Набережная',
  metro: 'Метро',
  transit: 'Общественный транспорт',
  retail: 'Внутри заведения',
};
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const sections = results.map((city) => {
  const failures = errors
    .filter((e) => e.seed === city.seed)
    .map((e) => '<p>Сбой проверки — ' + escape(e.error) + '</p>')
    .join('');
  const photos = city.views
    .map(
      (v) =>
        '<figure><a href="' +
        escape(v.file) +
        '"><img loading="lazy" src="' +
        escape(v.file) +
        '" alt="' +
        escape(titles[v.kind] ?? v.kind) +
        '"></a><figcaption><strong>' +
        escape(titles[v.kind] ?? v.kind) +
        '</strong><br>' +
        escape(v.label ?? '') +
        '<br><a href="' +
        escape(v.url) +
        '">Открыть место в игре</a></figcaption>' +
        (v.before ? '<details><summary>Предыдущая проверка этого места</summary><img loading="lazy" src="' +
          escape(v.before) + '" alt="То же место в предыдущей сборке"></details>' : '') + '</figure>',
    )
    .join('');
  return '<section><h2>Город ' + city.seed + '</h2><p>' + escape(city.build ?? '') + '</p>' + failures + '<div>' + photos + '</div></section>';
});
await writeFile(
  join(out, 'index.html'),
  '<!doctype html><html lang="ru"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Проверка генерации Москвы</title>' +
    '<style>body{font:16px/1.5 system-ui,sans-serif;background:#1a2222;color:#edf0e9;margin:24px}a{color:#acd7c2}' +
    'section div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:18px}' +
    'figure{margin:0}img{width:100%;height:auto}h2{border-top:1px solid #53615b;padding-top:16px}</style>' +
    '<h1>Проверка генерации Москвы</h1><a href="review.json">Координаты, замеры и ошибки</a>' +
    sections.join('') +
    '</html>',
);
assert.deepEqual(errors, []);
