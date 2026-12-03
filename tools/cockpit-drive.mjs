// Browser check against either the standalone build or the served trial.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { cabinCamera, rimRadius, wheelPoint } from '../src/trial/niva-layout.ts';
import { LOGAN, VIPER } from '../src/car/passport.ts';

const url = new URL(process.argv[2] ?? 'http://localhost:5199/trial.html');
url.searchParams.set('drive', 'cockpit');
if (!url.searchParams.has('car')) url.searchParams.set('car', 'logan');
if (!url.searchParams.has('exercise')) url.searchParams.set('exercise', 'road');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
  await page.goto(url.href);
  const el = id => page.locator('#' + id);
  const number = async id => parseFloat(await el(id).innerText());
  // Each canvas contains both road and sky. Both must move when the single car moves.
  const cameras = () => page.evaluate(() => ['scene', 'windshield'].map(id => {
    const c = document.getElementById(id);
    return c.toDataURL();
  }));
  assert.ok(await el('cab').isVisible());
  assert.equal(await el('start-speed').inputValue(), '0');
  await el('start').click();
  await page.clock.runFor(160);
  const before = await cameras();
  await page.keyboard.down('w');
  await page.clock.runFor(2400);
  assert.ok(await number('speed') >= 5);
  assert.equal(await number('pedal'), 35);
  assert.ok(await number('offset') <= 5, 'straight launch stays in the marked lane');
  const after = await cameras();
  assert.ok(after.every((pixels, i) => pixels !== before[i]));
  await page.keyboard.down('ShiftRight');
  await page.clock.runFor(540);
  await page.keyboard.up('ShiftRight');
  const high = await number('setting');
  assert.ok(high >= 55 && high <= 70);
  await page.keyboard.down('s');
  await page.clock.runFor(300);
  await page.keyboard.up('s');
  const low = await number('setting');
  assert.ok(low < high && low > 35);
  await page.keyboard.up('w');
  await page.clock.runFor(320);
  assert.equal(await number('pedal'), 0);
  assert.ok(Math.abs(await number('setting') - low) <= 4);
  await page.keyboard.down('w');
  await page.clock.runFor(300);
  assert.ok(Math.abs(await number('pedal') - low) <= 4);
  const box = await el('rim').boundingBox();
  const camera = cabinCamera(box.width, box.height, 0);
  const hand = async degrees => {
    const a = degrees * Math.PI / 180;
    const point = camera.screen(wheelPoint(rimRadius * Math.sin(a), -rimRadius * Math.cos(a)));
    await page.mouse.move(box.x + point.x, box.y + point.y, { steps: 4 });
  };
  await hand(0);
  await page.mouse.down();
  await hand(45);
  await page.clock.runFor(180);
  assert.match(await el('steering-angle').innerText(), /→/);
  await hand(-45);
  await page.clock.runFor(200);
  assert.match(await el('steering-angle').innerText(), /←/);
  await page.mouse.up();
  const readRim = () => el('rim').locator('.rim-face').evaluate(n => parseFloat(n.style.transform.slice(7)));
  await page.clock.runFor(1000);
  assert.ok(Math.abs(await readRim()) < 0.018);
  await page.keyboard.up('w');
  await page.keyboard.down('Space');
  await page.clock.runFor(3600);
  assert.equal(await el('speed').innerText(), '0');
  assert.equal(await el('gear').innerText(), '1', 'holding the brake at rest must not select reverse');
  await page.keyboard.up('Space');
  await page.keyboard.press('p');
  assert.equal(await el('state').innerText(), 'ПАУЗА');
  await page.keyboard.press('p');
  await page.clock.runFor(150);
  assert.ok(Math.abs(await number('setting') - low) <= 4);
  await page.keyboard.press('p');
  const download = page.waitForEvent('download');
  await el('export').click();
  const log = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  const run = log.runs.at(-1);
  assert.equal(run.layout, 'cockpit');
  assert.ok(run.samples.some(s => s.gas > 0.35 && s.brake === 0));
  assert.ok(run.samples.some(s => s.brake > 0.8));
  assert.ok(run.samples.some(s => Math.abs(s.z - 1.8) > 0.01), 'turning the rim must change the path');
  console.log('Cockpit trial:', run.samples.length, 'samples, gas settings', high, low);
  if (process.env.COCKPIT_SHOT) await page.screenshot({ path: process.env.COCKPIT_SHOT });
  await page.locator('[data-layout="classic"]').click();
  assert.equal(await el('cab').isVisible(), false);
  assert.equal(await el('start-speed').inputValue(), '45');
  await el('start').click();
  await page.keyboard.down('s');
  await page.clock.runFor(900);
  assert.ok(await number('speed') < 38);
  await page.keyboard.up('s');
  // Approach the same bend at 60 km/h. Trigger by distance; a coasting V10
  // covers less ground than the sedan in the same number of seconds.
  // Read the same speed and lane marker that the player sees.
  await page.locator('[data-layout="cockpit"]').click();
  await el('start-speed').selectOption('60');
  await el('start').click();
  let travelled = 0;
  const advance = async ms => {
    const before = await number('speed');
    await page.clock.runFor(ms);
    travelled += ((before + await number('speed')) / 2 / 3.6) * ms / 1000;
  };
  for (let i = 0; i < 160 && travelled < 104; i++) await advance(80); // start x=12; turn begins at x=120
  await hand(0);
  await page.mouse.down();
  const vehicle = url.searchParams.get('car') === 'viper' ? VIPER : LOGAN;
  const nominalAngle = Math.atan(vehicle.wheelbase / 36.2) * vehicle.рулевое * 180 / Math.PI;
  for (let i = 1; i <= 20; i++) {
    await advance(20);
    await hand(nominalAngle * i / 20);
  }
  let previousOffset = 0, accumulatedOffset = 0;
  for (let i = 0; i < 150 && travelled < 171; i++) {
    await advance(100);
    const reading = await el('offset').innerText();
    const offset = parseInt(reading, 10) / 100 * (reading.includes('←') ? -1 : 1);
    const lateralSpeed = (offset - previousOffset) / 0.1;
    previousOffset = offset;
    accumulatedOffset = Math.max(-2, Math.min(2, accumulatedOffset + offset * 0.1));
    await hand(Math.max(35, Math.min(125, nominalAngle - 25 * offset - 28 * lateralSpeed - 5 * accumulatedOffset)));
  }
  await page.keyboard.press('p');
  await page.mouse.up();
  await page.keyboard.up('w');
  const downloadBend = page.waitForEvent('download');
  await el('export').click();
  const bend = JSON.parse(await readFile(await (await downloadBend).path(), 'utf8')).runs.at(-1);
  const deviation = Math.max(...bend.samples.map(({ x, z }) =>
    Math.abs(Math.hypot(Math.max(0, x - 120), z - 38) - 36.2)));
  console.log('Quarter turn: final z', bend.samples.at(-1).z.toFixed(2), 'max deviation', deviation.toFixed(2));
  assert.ok(bend.samples.at(-1).z > 38, 'the car must complete the first quarter-turn');
  assert.ok(deviation < 0.65, 'a smooth wheel input should keep the car in the lane throughout');
  console.log('First 90 degrees:', (100 * deviation).toFixed(0), 'cm max centre error,',
    bend.samples.at(-1).kmh.toFixed(1), 'km/h at exit');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
