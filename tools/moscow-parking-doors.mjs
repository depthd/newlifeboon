import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [base, surveys, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage']
});
const errors = [];
function listen(page) {
  page.on('pageerror', e => errors.push(e.message));
  return page.route(/https:\/\/fonts\./, r => r.abort());
}
async function wait(page, fn, arg) {
  try { return await page.waitForFunction(fn, arg, { timeout: 240000, polling: 150 }); }
  catch (error) {
    console.error(String(fn), page.url(), await page.evaluate(() => ({ ready: window.__ready, game: window.__moscow?.(), walker: window.__walker?.(), camera: window.parkingCamera, loading: document.getElementById('загрузка')?.textContent })), errors);
    throw error;
  }
}
const separation = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const seeds = [595722793, 4026347063, 992448573];
try {
  for (const seed of seeds.filter(s => !process.env.ONLY || String(s) === process.env.ONLY)) {
    const report = JSON.parse(await readFile(join(surveys, seed + '.json'), 'utf8'));
    const site = report.candidates[Number(process.env.CANDIDATE ?? 0)];
    const page = await browser.newPage({ viewport: { width: 860, height: 520 } });
    await listen(page);
    // Observe the camera that drew the city, after its ordinary draw. No camera or game state is set.
    await page.addInitScript(() => {
      window.__THREE_DEVTOOLS__ = new EventTarget();
      window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail: scene }) => {
        if (!scene.isScene) return;
        const after = scene.onAfterRender;
        scene.onAfterRender = function(renderer, scene, camera) {
          after.apply(this, arguments);
          if (!camera.isPerspectiveCamera || !scene.getObjectByName('city-parked-cars')) return;
          const eye = camera.position.clone().setFromMatrixPosition(camera.matrixWorld);
          window.parkingCamera = { at: eye.toArray(), forward: camera.getWorldDirection(eye.clone()).toArray(), fov: camera.fov };
          window.screenPoint = p => eye.clone().set(p.x, p.y, p.z).project(camera).toArray();
        };
      });
    });
    const url = new URL(base); url.search = new URLSearchParams({ mode: 'city', seed, building: site.building, door: site.door, look: 'out', light: 'day' });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await wait(page, seed => window.__ready && window.__moscow?.().seed === seed && window.__walker?.() &&
      window.parkingCamera && !document.getElementById('загрузка') && window.__walker().lids < 0.08, seed);
    console.log('Door ready', seed, site.building, site.door);
    const state = await page.evaluate(points => ({
      camera: window.parkingCamera, walker: window.__walker(), game: window.__moscow(),
      projected: points.map(p => window.screenPoint(p))
    }), site.visible.map(c => ({ ...c.at, y: c.groundY + 0.8 })));
    assert.ok(separation(state.walker, site.at) < 0.02);
    const [dx, , dz] = state.camera.forward;
    assert.ok(Math.cos(Math.atan2(dz, dx) - site.yaw) > 0.995);
    assert.ok(!state.game.indoors && !state.game.driving);
    const aboveGround = state.camera.at[1] - site.groundReference;
    assert.ok(aboveGround > 1.45 && aboveGround < 1.95);
    assert.ok(state.projected.some(([x, y, z]) => Math.abs(x) < 0.96 && Math.abs(y) < 0.96 && z > 0 && z < 1));
    if (process.env.CANVAS === '1') {
      // Read the finished composited WebGL image within the game's next frame.
      const photo = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
        const canvas = document.querySelector('canvas');
        resolve(canvas.toDataURL('image/jpeg', 0.93).split(',')[1]);
      })));
      await writeFile(join(out, seed + '-scene.jpg'), Buffer.from(photo, 'base64'));
    } else await page.screenshot({ path: join(out, seed + '.jpg'), quality: 92, timeout: 180000 });
    await writeFile(join(out, seed + '-camera.json'), JSON.stringify({
      seed, query: url.search, building: site.building,
      door: site.door, aboveGround, expectedYaw: site.yaw, visible: site.visible, ...state
    }, null, 2) + '\n');
    console.log(seed, site.building, site.door, state.camera, aboveGround);
    await page.close();
  }
  if (!process.env.ONLY || process.env.ONLY === 'drive') {
    const page = await browser.newPage({ viewport: { width: 500, height: 300 } });
    await listen(page);
    const url = new URL(base); url.search = new URLSearchParams({ mode: 'city', seed: seeds[0], light: 'day' });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await wait(page, () => window.__ready && window.__moscow?.().driving && window.__car?.().sim > 0);
    const pose = () => page.evaluate(() => { const c = window.__car(); return { x: c.x, z: c.z, yaw: c.yaw, view: c.view, model: c.машина } });
    const start = await pose();
    assert.equal(start.model, 'логан'); assert.equal(start.view, 'из салона');
    await page.keyboard.down('w');
    try { await wait(page, a => Math.hypot(window.__car().x - a.x, window.__car().z - a.z) > 3, start); }
    finally { await page.keyboard.up('w'); }
    await page.keyboard.down('Space');
    try {
      await wait(page, () => Math.abs(window.__car().speed) < 0.2);
      await page.keyboard.press('e');
      await wait(page, () => window.__walker?.() && !window.__moscow().driving);
    } finally { await page.keyboard.up('Space'); }
    const left = await pose(), foot = await page.evaluate(() => window.__walker());
    assert.ok(separation(left, foot) > 0.7 && separation(left, foot) < 4);
    await page.keyboard.down('w');
    try { await wait(page, w => window.__walker().walked - w.walked > 0.65, foot); }
    finally { await page.keyboard.up('w'); }
    const walked = await page.evaluate(() => window.__walker());
    await page.keyboard.press('e');
    await wait(page, () => !window.__walker() && window.__moscow().driving);
    const returned = await pose();
    assert.equal(returned.model, start.model); assert.equal(returned.view, start.view);
    assert.ok(separation(returned, left) < 0.35);
    const result = {
      seed: seeds[0], start, left, foot, walked, returned, driveM: separation(start, left),
      walkM: separation(foot, walked), returnErrorM: separation(left, returned)
    };
    await writeFile(join(out, 'drive-walk-drive.json'), JSON.stringify(result, null, 2) + '\n');
    console.log('drive-walk-drive', result);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
