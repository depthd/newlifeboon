import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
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
  await page.waitForTimeout(1350);
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(1550);
  const accelerated = await readSpeed();
  assert.ok(accelerated > 3, 'Niva accelerates under throttle');

  const box = await page.locator('#rim').boundingBox();
  assert.ok(box);
  const focalLength = Math.min(box.width * 0.82, box.height * 0.69);
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height * 0.38 + focalLength * 0.33 / 0.86;
  const radius = focalLength * 0.193 / 0.86;
  const move = angle => page.mouse.move(centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle));
  async function turn(start, step, count) {
    await move(start);
    await page.mouse.down();
    for (let i = 1; i <= count; i++) {
      await move(start + i * step);
      await page.waitForTimeout(15);
    }
    const steering = await page.locator('#steering-angle').innerText();
    await screenshot(step > 0 ? 'first-grip' : 'opposite-grip');
    await page.mouse.up();
    return steering;
  }
  const first = await turn(-2.77, 0.12, 26);
  assert.match(first, /→/);
  const opposite = await turn(-0.37, -0.14, 30);
  assert.match(opposite, /←/);

  await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');
  await page.waitForTimeout(2400);
  const braked = await readSpeed();
  assert.ok(braked < accelerated, 'Niva slows under braking');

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
  assert.match(await page.locator('#steering-angle').innerText(), /^0°$/);
  assert.deepEqual(errors, []);
  console.log({ accelerated, first, opposite, braked });
} finally {
  await browser.close();
}
