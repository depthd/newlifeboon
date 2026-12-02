import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { cabinCamera, rimRadius, wheelPoint } from '../src/trial/niva-layout.ts';
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://127.0.0.1:5199/trial.html?drive=cockpit&exercise=mud&line=edge';
const output = process.argv[3];
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  const exercise = new URL(url).searchParams.get('exercise') ?? 'mud';
  assert.equal(await page.locator('#exercise').inputValue(), exercise);
  assert.equal(await page.locator('#mud-tools').isVisible(), exercise === 'mud');
  const viewport = page.locator('#viewport');
  const screenshot = async name => {
    if (output) await viewport.screenshot({ path: join(output, name + '.png') });
  };
  assert.equal(await page.locator('[data-car=niva]').getAttribute('aria-pressed'), 'true');
  await screenshot('stationary');

  const readSpeed = async () => Number(await page.locator('#speed').innerText());
  await page.locator('#start').click();
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  // The clay can stop the car during the two steering sweeps. Measure braking
  // on the straight approach while the car still has a measured entry speed.
  await page.waitForFunction(() => Number(document.querySelector('#speed').textContent) >= 6);
  const beforeBrake = await readSpeed();
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');
  await page.waitForFunction(speed => Number(document.querySelector('#speed').textContent) < speed - 1, beforeBrake);
  const braked = await readSpeed();
  assert.ok(braked < beforeBrake);
  await page.keyboard.up('Space');
  await page.keyboard.down('KeyW');

  const rim = page.locator('#rim');
  const box = await rim.boundingBox();
  assert.ok(box);
  const camera = cabinCamera(box.width, box.height, 0);
  const move = angle => {
    const p = camera.screen(wheelPoint(rimRadius * Math.cos(angle), rimRadius * Math.sin(angle)));
    return page.mouse.move(box.x + p.x, box.y + p.y);
  };
  async function turn(start, step, count) {
    await move(start);
    await page.mouse.down();
    for (let i = 1; i <= count; i++) {
      await move(start + i * step);
      await page.waitForTimeout(15);
    }
    const steering = await page.locator('#steering-angle').innerText();
    // Ground forces can temporarily steer the front wheels against the rim.
    const rimRadians = await rim.locator('.rim-face').evaluate(element =>
      Number.parseFloat(element.style.transform.slice('rotate('.length)));
    await screenshot(step > 0 ? 'first-grip' : 'opposite-grip');
    await page.mouse.up();
    return { steering, rimRadians };
  }
  const first = await turn(-2.77, 0.12, 26);
  assert.ok(first.rimRadians > 1, 'Clockwise grip turns the cabin rim clockwise');
  const opposite = await turn(-0.37, -0.14, 30);
  assert.ok(opposite.rimRadians < -0.5, 'Opposite grip reverses the cabin rim');

  await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');
  const canvas = page.locator('#windshield');
  const image = () => canvas.evaluate(element => element.toDataURL());
  for (const [key, name] of [['KeyJ', 'look-left'], ['KeyL', 'look-right']]) {
    const forward = await image();
    await page.keyboard.down(key);
    await page.waitForTimeout(440);
    assert.notEqual(await image(), forward);
    await screenshot(name);
    await page.keyboard.up(key);
    await page.waitForTimeout(420);
  }
  await page.keyboard.up('Space');
  await page.waitForFunction(() => {
    const transform = document.querySelector('#rim .rim-face').style.transform;
    return Math.abs(Number.parseFloat(transform.slice('rotate('.length))) < 0.02;
  });
  assert.deepEqual(errors, []);
  console.log({ first, opposite, beforeBrake, braked });
} finally {
  await browser.close();
}
