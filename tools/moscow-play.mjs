/** Play the ordinary game with a generated map. MOSCOW_URL also accepts the exported file or Pages URL. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { cabinCamera } from '../src/trial/niva-layout.ts';
import { nivaRimPoint } from '../src/car/niva-cabin-anchors.ts';
import { sedanSeat } from '../src/car/sedan-b/cabin.ts';

const server = process.env.MOSCOW_URL
  ? null
  : await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  if (server) await server.listen();
  const home = new URL(process.env.MOSCOW_URL || server.resolvedUrls.local[0]);
  home.search = home.hash = '';
  const shots = process.env.MOSCOW_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  const hardware = process.env.MOSCOW_HARDWARE === '1';
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    channel: hardware ? 'chromium' : undefined,
    args: hardware
      ? ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist', '--disable-software-rasterizer']
      : ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  // The legacy index optionally loads a web font. An offline export must work with all network access disabled.
  if (home.protocol === 'file:') await page.context().setOffline(true);
  await page.route(/https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
  const errors = [];
  page.on('pageerror', error => {
    errors.push(error.message);
    console.error('Ошибка страницы:', error);
  });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && new URL(frame.url()).pathname.endsWith('/moscow-game.html')) {
      errors.push('Главный вход перенаправил игрока в отдельную московскую игру');
    }
  });
  const ready = async (fn, arg) => {
    try {
      await page.waitForFunction(fn, arg, { timeout: 150000, polling: 120 });
    } catch (error) {
      console.error('Условие:', String(fn), 'ошибки:', errors);
      console.error('При остановке:', await page.evaluate(() => ({
        url: location.href, ready: window.__ready, city: window.__moscow?.(), car: window.__car?.(),
        walker: window.__walker?.(), geometry: window.__стоимостьКадра?.(),
      })));
      throw error;
    }
  };
  const car = () => page.evaluate(() => window.__car());
  const walker = () => page.evaluate(() => window.__walker());
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  async function screenshot(name) {
    if (shots) await page.screenshot({ path: resolve(shots, name + '.png'), timeout: 60000 });
  }
  async function open(parameters) {
    const url = new URL(home);
    url.search = new URLSearchParams(parameters).toString();
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await ready(() => window.__ready && typeof window.__чтоПоказано === 'function');
    assert.equal(new URL(page.url()).pathname, home.pathname, 'Нужна исходная страница основной игры');
    return page.evaluate(() => window.__чтоПоказано());
  }
  async function openCity(parameters) {
    const start = Date.now();
    const shown = await open(parameters);
    assert.equal(shown.scene, 'Москва');
    await ready(() => window.__moscow?.()?.driving && window.__car()?.sim > 0);
    const city = await page.evaluate(() => window.__moscow());
    assert.equal(city.mode, 'city');
    await ready(() => window.__стоимостьКадра().треугольников > 1000);
    assert.ok(Number.isInteger(city.seed) && city.seed >= 0);
    assert.ok(city.buildings > 100, 'Застройка из городского плана должна присутствовать в основной сцене');
    assert.equal(await walker(), null);
    assert.equal((await car()).controlLayout, 'cockpit');
    assert.equal((await car()).машина, 'логан');
    assert.deepEqual(await page.evaluate(() => window.__traffic()), []);
    console.log('Главная сцена, зерно', city.seed, 'зданий', city.buildings, 'запуск', Date.now() - start, 'мс');
    return city;
  }
  await openCity({});
  const city = await openCity({ seed: '44' });
  assert.equal(city.seed, 44);
  // The Moscow entry once skipped the native grass field and tree renderer entirely.
  await ready(() => {
    const { трава, деревья } = window.__стоимостьКадра();
    return трава.плиток > 0 && деревья.деревьев > 0 && деревья.листьев > 0;
  });
  assert.deepEqual(errors, []);
  const spawn = await car();
  const renderer = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  if (hardware) assert.doesNotMatch(renderer, /swiftshader|llvmpipe|software/i);
  console.log('Графика:', renderer);
  assert.equal(spawn.travel.length, 4);
  assert.equal(spawn.view, 'из салона');
  await screenshot('cockpit');
  await page.locator('[data-drive="parts"]').click();
  await page.selectOption('#sedan-part', 'door.FL');
  const toggle = page.locator('#sedan-toggle');
  assert.equal(await toggle.textContent(), 'Снять');
  await toggle.click();
  assert.equal(await toggle.textContent(), 'Установить');
  await screenshot('driver-door-removed');
  await toggle.click();
  assert.equal(await toggle.textContent(), 'Снять');
  await screenshot('driver-door-restored');
  await page.locator('#sedan-close').click();
  console.log('Проверяю поворот обода в штатном салоне');

  // Drag the actual projected steering wheel from its top to the right, with the same optics as the driver.
  const box = await page.locator('#city-cab').boundingBox();
  assert.ok(box?.width > 0 && box.height > 0);
  const camera = cabinCamera(box.width, box.height, 0, sedanSeat);
  async function hand(degrees) {
    const angle = degrees * Math.PI / 180;
    const point = camera.screen(nivaRimPoint(sedanSeat, angle - Math.PI / 2));
    await page.mouse.move(box.x + point.x, box.y + point.y, { steps: 4 });
  }
  await hand(0);
  await page.mouse.down();
  try {
    await hand(45);
    await ready(() => Math.abs(window.__car().command) > 0.025 && Math.abs(window.__car().steer) > 0.005);
  } finally { await page.mouse.up(); }
  await ready(() => Math.abs(window.__car().command) < 0.01);

  console.log('Переключаю камеру, разгоняюсь и торможу');
  await page.keyboard.press('c');
  await ready(() => window.__car().view === 'сзади' && document.getElementById('city-cab').hidden);
  await page.evaluate(() => window.__следКадров(true));
  await page.keyboard.down('w');
  try {
    await ready(p => {
      const c = window.__car();
      return c.speed > 2 && c.engineLoad > 0 && c.throttle > 0 && Math.hypot(c.x - p.x, c.z - p.z) > 8;
    }, spawn);
  } finally { await page.keyboard.up('w'); }
  const moving = await car();
  assert.ok(moving.loads.filter((load, index) => load > 0 && moving.materials[index] === 'asphalt').length >= 2,
    'Колёса с нагрузкой опираются на дорогу из сгенерированного плана');
  await page.keyboard.down('Space');
  try {
    await ready(() => {
      const c = window.__car();
      return c.brake > 0.3 && Math.hypot(c.vx, c.vz) < 0.15;
    });
    await screenshot('drive');
    const trail = await page.evaluate(() => window.__следКадров(false));
    assert.ok(trail.length >= 2 && trail.some(([, x,, z, carX,, carZ]) => Math.hypot(x - carX, z - carZ) > 2));
    assert.ok(Math.hypot(trail.at(-1)[1] - trail[0][1], trail.at(-1)[3] - trail[0][3]) > 1, 'Камера следует за машиной');

    // Keep the car stopped on a slope while the player leaves the seat.
    console.log('Выхожу из машины, иду и возвращаюсь за руль');
    await page.keyboard.press('e');
    await ready(() => !!window.__walker() && !window.__moscow().driving);
  } finally { await page.keyboard.up('Space'); }
  const left = await car();
  const foot = await walker();
  console.log('Вышел у машины, расстояние', distance(left, foot).toFixed(2), 'м');
  assert.ok(distance(left, foot) > 0.7 && distance(left, foot) < 4, 'Выход рядом с машиной');
  await page.mouse.click(640, 380);
  await ready(() => document.pointerLockElement === document.querySelector('canvas'));
  await page.keyboard.down('w');
  try {
    await ready(p => {
      const w = window.__walker();
      return w.speed > 0 && w.walked > 1 && Math.hypot(w.x - p.x, w.z - p.z) > 1;
    }, foot);
  } finally { await page.keyboard.up('w'); }
  const walked = await walker();
  console.log('Персонаж прошёл', walked.walked.toFixed(2), 'м');
  assert.ok(distance(left, await car()) < 0.2, 'Оставленная машина сохранила положение');
  await page.mouse.move(680, 380, { steps: 4 });
  const gaze = walked.body + walked.neck + walked.eyeYaw;
  await ready(before => {
    const w = window.__walker();
    return Math.abs(w.body + w.neck + w.eyeYaw - before) > 0.005;
  }, gaze);
  await screenshot('walk');
  await page.keyboard.press('e');
  await ready(() => !window.__walker() && window.__moscow().driving);
  const returned = await car();
  assert.ok(distance(left, returned) < 0.35, 'Посадка в оставленный автомобиль');
  assert.ok(distance(returned, spawn) > 5, 'Машина после посадки не вернулась на старт');
  console.log('Штатный руль, камеры, разгон и торможение. Проехали', distance(moving, spawn).toFixed(1), 'м. Пешком', walked.walked.toFixed(1), 'м. Посадка в ту же машину.');

  const legacy = await open({ scene: 'крест', view: 'road', 'трава': 'нет' });
  assert.equal(legacy.scene, 'крест');
  assert.equal(await page.evaluate(() => Boolean(window.__moscow?.())), false);
  assert.deepEqual(errors, []);
  console.log('Обычная испытательная сцена доступна.');
} finally {
  await browser?.close();
  await server?.close();
}
