// CHROMIUM_PATH=/usr/bin/chromium node tools/trial-exercises.mjs https://…/trial.html
// Set TRIAL_QA_DIR to save screenshots and the measured traces to a local directory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PHYSICS_STEP, step } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createOffroadCar, LOCK_START, offroadGround } from '../src/trial/offroad.ts';

const url = new URL(process.argv[2] ?? 'http://localhost:5199/trial.html');
url.searchParams.delete('drive');
url.searchParams.delete('exercise');
const output = process.env.TRIAL_QA_DIR;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
const errors = [];
const report = { browser: browser.version(), source: url.href, geometry: {}, results: {} };

async function open(viewport, touch = false, address = url) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T12:01:00Z'));
  await page.goto(address.href);
  return page;
}

async function screenshot(page, name) {
  if (output) await page.screenshot({ path: join(output, name + '.png'), animations: 'allow' });
}

async function checkGeometry(page, device) {
  const sizes = await page.evaluate(() => {
    const box = id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    return { inside: box('cab'), outside: box('scene'), rim: box('rim'), windshield: box('windshield'),
      viewport: innerWidth, documentWidth: document.documentElement.scrollWidth };
  });
  const { inside, outside, rim, windshield } = sizes;
  assert.ok(inside.width > 0 && outside.width > 0, `${device}: both camera panels must be visible`);
  assert.ok(inside.right <= outside.x + 1, `${device}: cockpit on the left, chase camera on the right`);
  const overlap = Math.min(inside.bottom, outside.bottom) - Math.max(inside.y, outside.y);
  assert.ok(overlap > .8 * Math.min(inside.height, outside.height), `${device}: cameras share a row`);
  assert.ok(rim.width >= 44 && rim.x >= inside.x - 1 && rim.right <= inside.right + 1, `${device}: draggable wheel fits the cockpit`);
  assert.ok(windshield.width > 0 && windshield.height > 0 && windshield.right <= inside.right + 1);
  assert.ok(sizes.documentWidth <= page.viewportSize().width + 1, `${device}: no sideways page scrolling`);
  assert.ok(outside.right <= page.viewportSize().width + 1, `${device}: both live views fit the screen`);
  report.geometry[device] = sizes;
}

async function lastRun(page) {
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8')).runs.at(-1);
}

async function exercise(page, name, settings = {}) {
  await page.locator('#exercise').selectOption(name);
  for (const [id, value] of Object.entries(settings)) {
    const node = page.locator('#' + id);
    if (typeof value === 'boolean') await node.setChecked(value);
    else await node.selectOption(value);
  }
  await page.locator('#restart').click();
}

async function demo(page, name, settings, duration, label) {
  await exercise(page, name, settings);
  await page.locator('#demo').click();
  await page.clock.runFor(duration);
  await screenshot(page, label);
  for (const id of ['run-hint', 'body-reading', 'grip-reading']) {
    assert.ok(await page.locator('#' + id).isVisible(), `${label}: #${id} is shown`);
  }
  const hint = await page.locator('#run-hint').innerText();
  const body = await page.locator('#body-reading').innerText();
  const grip = await page.locator('#grip-reading').innerText();
  const run = await lastRun(page);
  assert.equal(run.exercise, name);
  assert.equal(run.demonstration, true);
  const recordedMs = name === 'road' && run.laps.length ? 1000 * run.laps[0] : duration;
  assert.ok(run.samples.length >= Math.floor(recordedMs / 100) - 2, `${label}: demo produces the requested trace`);
  assert.ok(body.trim() && grip.trim() && hint.trim(), `${label}: readouts and driving instructions are visible`);
  for (const sample of run.samples) {
    assert.ok([sample.x, sample.z, sample.kmh, sample.rollDeg, sample.pitchDeg, sample.slipDeg].every(Number.isFinite));
    for (const key of ['travelMm', 'wheelLoadsN']) {
      assert.ok(Array.isArray(sample[key]) && sample[key].length === 4 && sample[key].every(Number.isFinite), `${label}: per-wheel ${key}`);
    }
    assert.ok(sample.wheelLoadsN.every(force => force >= 0));
  }
  if (output) await writeFile(join(output, label + '.json'), JSON.stringify({ hint, body, grip, run }, null, 2));
  const span = field => {
    const values = run.samples.map(s => s[field]);
    return [Math.min(...values), Math.max(...values)];
  };
  report.results[label] = { samples: run.samples.length, pitchDeg: span('pitchDeg'), rollDeg: span('rollDeg'),
    slipDeg: span('slipDeg'), kmh: span('kmh'), finish: { x: run.samples.at(-1).x, z: run.samples.at(-1).z }, hint, body, grip };
  return run;
}

// Compare the UI controller to the same four-second, fixed-pedal stand as tools/offroad-audit.mjs.
function verifyHill(run, locked, label) {
  const car = createOffroadCar(NIVA, LOCK_START);
  const start = car.x;
  const input = { steer: 0, throttle: .75, brake: 0, handbrake: false, assist: false, autoReverse: false, lowRange: true, diffLock: locked };
  for (let tick = 0; tick < Math.round(4 / PHYSICS_STEP); tick++) step(car, NIVA, NIVA.шина, offroadGround, input, PHYSICS_STEP);
  const expected = car.x - start;
  assert.ok(run.samples.every(s => s.gas === .75 && s.brake === 0 && s.diffLock === locked), `${label}: prescribed pedals and differential setting`);
  const finish = run.samples.at(-1);
  assert.ok(Math.abs(finish.t - 4) < 1e-7, `${label}: export includes the exact four-second endpoint`);
  const distance = finish.x - run.start_m;
  assert.ok(Math.abs(distance - expected) <= .1, `${label}: exported ${distance} m, independent stand measured ${expected} m`);
  const match = /([−+-]?\d+(?:[.,]\d+)?)\s*м(?:[.\s]|$)/u.exec(report.results[label].hint);
  assert.ok(match, `${label}: end-of-demonstration HUD displays a signed distance in metres`);
  const displayed = Number(match[1].replace('−', '-').replace(',', '.'));
  assert.ok(Math.abs(displayed - expected) <= .1, `${label}: HUD shows ${displayed} m, independent stand measured ${expected} m`);
  Object.assign(report.results[label], { referenceM: expected, exportedM: distance, displayedM: displayed, finalTimeS: finish.t });
}

async function panelHash(page, selector) {
  const pixels = await page.locator(selector).evaluate(canvas => canvas.toDataURL());
  return createHash('sha256').update(pixels).digest('hex');
}

try {
  const page = await open({ width: 1366, height: 850 });
  assert.deepEqual(await page.locator('#exercise option').evaluateAll(nodes => nodes.map(n => n.value).sort()),
    ['mud', 'offroad', 'road', 'slide', 'tow', 'weight']);
  assert.equal(await page.locator('#exercise').inputValue(), 'mud');
  assert.equal(await page.locator('#terrain-preset').inputValue(), 'forest-trail');
  await page.locator('#exercise').selectOption('road');
  await checkGeometry(page, 'desktop');
  await screenshot(page, 'desktop-road');

  const lap = await demo(page, 'road', {}, 60000, 'road-lap');
  assert.ok(lap.laps.length && lap.laps[0] > 35 && lap.laps[0] < 60, 'the shown road manoeuvre completes a counted circuit');
  report.results['road-lap'].firstLapS = lap.laps[0];
  assert.match(await page.locator('#start').innerText(), /Попробовать самому/i);
  await page.locator('#start').click();
  await page.clock.runFor(350);
  const fresh = await lastRun(page);
  assert.equal(fresh.demonstration, false, 'after the completed demonstration the player starts a fresh run');
  assert.ok(fresh.samples.at(-1).t < .5);
  await page.locator('[data-car="viper"]').click();
  await page.locator('#start-speed').selectOption('30');
  await page.locator('#start').click();
  await page.keyboard.down('d');
  await page.clock.runFor(420);
  await page.keyboard.up('d');
  const viper = await lastRun(page);
  assert.equal(viper.model, 'viper');
  assert.ok(viper.samples.some(s => s.wheelAngle > .015), 'manual steering moves the selected Viper’s front wheels');

  // Same timed inputs, same physical trace. Exaggerated body motion only changes the view.
  const weight = await demo(page, 'weight', { 'body-view': 'natural' }, 6500, 'weight-natural');
  const natural = await Promise.all(['#scene', '#windshield'].map(id => panelHash(page, id)));
  const timeBeforeToggle = await page.locator('#simclock').innerText();
  await page.locator('#body-view').selectOption('amplified');
  assert.equal(await page.locator('#simclock').innerText(), timeBeforeToggle, 'visual setting preserves the running clock');
  await page.clock.runFor(160);
  assert.notEqual(await page.locator('#simclock').innerText(), timeBeforeToggle, 'the running exercise continues');
  const amplified = await demo(page, 'weight', { 'body-view': 'amplified' }, 6500, 'weight-amplified');
  const exaggerated = await Promise.all(['#scene', '#windshield'].map(id => panelHash(page, id)));
  const comparable = Math.min(weight.samples.length, amplified.samples.length);
  assert.ok(Math.abs(weight.samples.length - amplified.samples.length) <= 1);
  const samePhysics = run => run.samples.slice(0, comparable).map(s => [s.t, s.x, s.z, s.kmh, s.pitchDeg, s.rollDeg]);
  assert.deepEqual(samePhysics(amplified), samePhysics(weight), 'body camera setting preserves the physical trace');
  assert.ok(exaggerated.some((pixels, i) => pixels !== natural[i]), 'amplified body motion changes the actual camera image');
  const accel = weight.samples.filter(s => s.gas > .7 && s.brake < .01);
  const brake = weight.samples.filter(s => s.brake > .8);
  const front = s => s.wheelLoadsN[0] + s.wheelLoadsN[1];
  assert.ok(accel.length && brake.length, 'demo exercises both acceleration and braking');
  assert.ok(Math.max(...brake.map(front)) > Math.min(...accel.map(front)) + 300, 'braking shifts load to the front axle');
  assert.ok(weight.samples.some(s => s.rollDeg > .2) && weight.samples.some(s => s.rollDeg < -.2), 'left and right steering transfer load in both directions');

  const caught = await demo(page, 'slide', { 'slide-aid': 'catch' }, 7500, 'slide-catch');
  const held = await demo(page, 'slide', { 'slide-aid': 'hold' }, 7500, 'slide-hold');
  assert.equal(caught.model, 'viper');
  assert.equal(caught.slideAid, 'catch');
  assert.equal(held.slideAid, 'hold');
  assert.ok(held.samples.some(s => Math.abs(s.slipDeg) > 4), 'slide exercise produces a measurable body slip angle');
  assert.ok(held.samples.some((s, i) => Math.abs(s.slipDeg - caught.samples[i].slipDeg) > 1), 'slide modes lead to different yaw responses');

  await page.locator('#exercise').selectOption('offroad');
  assert.equal(await page.locator('[data-car="viper"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#diff-lock').isVisible(), false);
  await page.locator('[data-car="niva"]').click();
  const crossing = await demo(page, 'offroad', { 'offroad-start': 'articulation', 'diff-lock': false }, 8200, 'offroad-ridges');
  const maxTravelSpread = Math.max(...crossing.samples.map(s => Math.max(...s.travelMm) - Math.min(...s.travelMm)));
  assert.ok(maxTravelSpread > 40, 'crossing the diagonal ridges articulates the four wheels');
  assert.ok(crossing.samples.every(s => s.kmh < 18), 'the ridge crossing demonstrates suspension travel at low speed');
  report.results['offroad-ridges'].maxTravelSpreadMm = maxTravelSpread;

  const openDiff = await demo(page, 'offroad', { 'offroad-start': 'lock', 'diff-lock': false }, 4050, 'offroad-open');
  const locked = await demo(page, 'offroad', { 'offroad-start': 'lock', 'diff-lock': true }, 4050, 'offroad-locked');
  assert.equal(locked.model, 'niva');
  verifyHill(openDiff, false, 'offroad-open');
  verifyHill(locked, true, 'offroad-locked');
  // At the 1045ecc review baseline the Niva rolled back 63 cm open and 7 cm locked.
  // Compare signed travel at the same four-second endpoint as verifyHill.
  for (const [run, baseline] of [[openDiff, -0.63], [locked, -0.07]]) {
    assert.ok(Math.abs(run.samples.at(-1).x - run.start_m - baseline) < 0.1, 'split-grip climb matches the published Niva');
  }

  const tow = await demo(page, 'tow', { 'diff-lock': true }, 8500, 'tow');
  assert.ok(tow.samples.every(s => [s.tensionN, s.towedX, s.towedZ].every(Number.isFinite)));
  assert.ok(tow.samples.every(s => s.tensionN >= 0) && tow.samples.some(s => s.tensionN > 100), 'rope develops positive tension');
  const first = tow.samples[0], last = tow.samples.at(-1);
  const trailerTravel = Math.hypot(last.towedX - first.towedX, last.towedZ - first.towedZ);
  assert.ok(trailerTravel > .1, 'tension moves the towed load');
  report.results.tow.movedM = trailerTravel;
  report.results.tow.peakTensionN = Math.max(...tow.samples.map(s => s.tensionN));

  assert.match(await page.locator('#demo').innerText(), /Взять управление/i);
  await page.locator('#demo').click();
  await page.keyboard.down('Space');
  await page.clock.runFor(520);
  await page.keyboard.up('Space');
  const manual = await lastRun(page);
  assert.ok(manual.takeover_s > 8 && manual.takeover_s < 9, 'history preserves the time at which the player took over');
  assert.ok(manual.samples.slice(-4).some(s => s.brake >= .8), 'taking over the demo gives the player real braking');

  // Exercise selection and the two touch cameras must remain usable on a narrow phone.
  const deepLink = new URL(url);
  deepLink.searchParams.set('exercise', 'slide');
  deepLink.searchParams.set('demo', '1');
  const phone = await open({ width: 390, height: 844 }, true, deepLink);
  assert.equal(await phone.locator('#exercise').inputValue(), 'slide', 'public deep link opens the requested exercise');
  await phone.clock.runFor(350);
  assert.match(await phone.locator('#demo').innerText(), /Взять управление/i, 'demo deep link starts playing without another tap');
  await checkGeometry(phone, 'mobile');
  await exercise(phone, 'road', { 'start-speed': '0' });
  assert.equal(await phone.locator('#speed').innerText(), '0');
  const gas = phone.locator('.touch [data-key="KeyW"]');
  assert.ok(await gas.isVisible());
  await gas.scrollIntoViewIfNeeded();
  const target = await gas.boundingBox();
  const point = { x: target.x + target.width * .5, y: target.y + target.height * .5 };
  const input = await phone.context().newCDPSession(phone);
  await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await phone.clock.runFor(2000);
  await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.ok(Number(await phone.locator('#speed').innerText()) >= 3, 'touch pedal starts and accelerates the real car');
  await screenshot(phone, 'mobile-road');
  const touchRun = await lastRun(phone);
  assert.ok(touchRun.samples.some(s => s.gas > .2), 'telemetry records the touch throttle input');
  report.results.mobile = { startKmh: touchRun.start_kmh, lastKmh: touchRun.samples.at(-1).kmh };
  await phone.locator('#exercise').selectOption('tow');
  assert.ok(await phone.locator('#diff-lock').isVisible(), 'towing setup stays selectable on the phone');
  await phone.setViewportSize({ width: 320, height: 690 });
  await phone.clock.runFor(100);
  await checkGeometry(phone, 'mobile320');
  assert.deepEqual(errors, []);
  if (output) await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
