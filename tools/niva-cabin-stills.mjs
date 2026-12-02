import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://127.0.0.1:5199/trial.html?drive=cockpit&exercise=mud&line=edge';
const output = process.argv[3] ?? '/tmp/niva-cabin-stills';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  assert.equal(await page.locator('[data-car=niva]').getAttribute('aria-pressed'), 'true');
  await page.locator('#viewport').screenshot({ path: join(output, 'split.png') });

  async function checkHitTarget(look) {
    const { tested, misses } = await page.evaluate(async (yaw) => {
      const { cabinCamera, wheelPoint, rimRadius } = await import('/src/trial/niva-layout.ts');
      const rim = document.querySelector('#rim'), box = rim.getBoundingClientRect();
      const camera = cabinCamera(rim.clientWidth, rim.clientHeight, yaw);
      let tested = 0, misses = 0;
      for (let i = 0; i < 180; i++) {
        const a = i * Math.PI / 90;
        const p = camera.screen(wheelPoint(rimRadius * Math.cos(a), rimRadius * Math.sin(a)));
        if (p.x < 10 || p.x > box.width - 10 || p.y < 10 || p.y > box.height - 10) continue;
        tested++;
        const target = document.elementFromPoint(box.left + p.x, box.top + p.y);
        if (!rim.contains(target)) misses++;
      }
      return { tested, misses };
    }, look);
    assert.ok(tested > 20);
    assert.equal(misses, 0, 'visible rubber accepts DOM pointer input up to the pane edges');
  }
  await checkHitTarget(0);

  // Exercise the real heading keys without starting the physics clock.
  for (const [key, name] of [
    ['KeyJ', 'look-left'],
    ['KeyL', 'look-right'],
  ]) {
    await page.keyboard.down(key);
    await page.waitForTimeout(600);
    await page.locator('#windshield').screenshot({ path: join(output, name + '.png') });
    await checkHitTarget(key === 'KeyJ' ? -0.65 : 0.65);
    await page.keyboard.up(key);
    await page.waitForTimeout(600);
  }
  assert.equal(await page.locator('#speed').innerText(), '0');

  // Use the same TrackView, stock car and mud as the live pane. Pose the
  // hands independently of wall time to make the transfer exactly repeatable.
  const frames = await page.evaluate(async () => {
    const { TrackView } = await import('/src/trial/view.ts');
    const { createMudField, createMudCar, MUD_EDGE_Z } = await import('/src/trial/mud.ts');
    const { NIVA } = await import('/src/car/passport.ts');
    const field = createMudField(),
      car = createMudCar(NIVA, field, MUD_EDGE_Z);
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:695px;height:543px;position:fixed;left:0;top:0';
    document.body.append(canvas);
    const view = new TrackView(canvas, true),
      result = {};
    for (const [name, look, turn] of [
      ['forward', 0, 0],
      ['transfer', 0, 1.34],
      ['transfer-left', -0.65, 1.34],
      ['transfer-right', 0.65, 1.34],
    ]) {
      view.reset(0);
      if (turn) {
        const grip = view.nivaCabin.grips;
        grip.hold(-2.77, 0);
        for (let i = 1; i <= 35; i++) grip.step((turn * i) / 35, 1 / 60);
      }
      view.draw(car, NIVA, 1 / 60, [], true, { mud: field, offroad: true, nivaLook: look, wheelAngle: turn });
      result[name] = canvas.toDataURL();
    }
    canvas.remove();
    return result;
  });
  for (const [name, url] of Object.entries(frames))
    await writeFile(join(output, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('#viewport').screenshot({ path: join(output, 'compact.png') });
  await checkHitTarget(0);
  assert.deepEqual(errors, []);
  console.log(output);
} finally {
  await browser.close();
}
