// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-night-review.mjs sites|routes|frames|bench|live output [checkout]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const [job, output, checkout = '.'] = process.argv.slice(2);
assert.ok(['sites', 'routes', 'frames', 'bench', 'live'].includes(job) && output, 'Pass sites|routes|frames|bench|live and an output directory');
const out = resolve(output), root = resolve(checkout);
process.chdir(root);
await mkdir(out, { recursive: true });
function replace(s, marker, value) {
  assert.equal(s.split(marker).length, 2, 'Probe requires one occurrence of ' + marker);
  return s.replace(marker, value);
}
// Use the main player, both native camera paths and the normal pedestrian postprocessing.
// The test controls the frame clock and waits for a GL readback when timing submissions.
const probe = {
  name: 'night-review', enforce: 'pre',
  transform(code, id) {
    if (job === 'sites' && id === root + '/src/city/moscow/native-world.ts') {
      return replace(code, 'const lights = facadeLights(plan,thresholdGround);', `
        const doors = plan.buildings.flatMap(b => b.entrances.map(e=>e.at));
        let minDoor = Infinity, minOther = Infinity;
        for (const p of courtPoles) {
          if (sample(p.x,p.z).material !== 'grass' || !blocked(p,0.01,p.y)) throw Error('Unsupported or passable lamp');
          for (const d of doors) minDoor = Math.min(minDoor, Math.hypot(d.x-p.x,d.z-p.z));
          for (const q of props.lamps) if (p.x !== q.x || p.z !== q.z)
            minOther = Math.min(minOther, Math.hypot(q.x-p.x,q.z-p.z));
        }
        window.sites = { court: courtPoles.length, minDoor, minOther };
        const lights = facadeLights(plan,thresholdGround);`);
    }
    if (id === root + '/src/city/moscow/night-light.ts') {
      return replace(code, 'atlas = bake(plan, lamps, ground);', `
        const started = performance.now();
        atlas = bake(plan, lamps, ground);
        const counts = {};
        for (const p of lamps) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
        window.baked = { counts, ms:performance.now()-started,
          width:atlas.texture.image.width, height:atlas.texture.image.height, bytes:atlas.texture.image.data.byteLength };
      `);
    }
    if (id !== root + '/src/render.ts') return;
    code = replace(code, "let безКадра = new URLSearchParams(location.search).get('кадр') === 'нет';", 'let безКадра = true;');
    code = replace(code, 'кадр(Math.min(0.1, dt), dt);', 'if (!window.review?.held) кадр(Math.min(0.1, dt), dt);');
    return replace(code, 'const кадр = (dt: number, elapsed: number): void => {', `
      window.review = {
        held: false,
        step() { кадр(1/60,1/60); },
        pools(on) { scenery.night.set(on); },
        lampInfo() {
          const g = scenery.night.group;
          return { ...window.baked, lenses:g.children[0]?.geometry.attributes.position.count, visible:g.visible };
        },
        draw(photo = false) {
          const gl = renderer.getContext(), pixel = new Uint8Array(4);
          const t = performance.now();
          безКадра = false; renderer.info.reset();
          кадр(0,0);
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          безКадра = true;
          return { ms:performance.now()-t, ...renderer.info.render, camera:camera.position.toArray(),
            shadow:sun.castShadow, size:[gl.drawingBufferWidth,gl.drawingBufferHeight],
            image:photo ? renderer.domElement.toDataURL('image/webp',.94).split(',')[1] : undefined };
        }
      };
      const кадр = (dt: number, elapsed: number): void => {`);
  },
};
const server = await createServer({ root, plugins: job === 'live' ? [] : [probe], server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
    args: process.env.MOSCOW_HARDWARE === '1' ? ['--use-gl=angle','--use-angle=gl','--disable-software-rasterizer']
      : ['--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
  const errors = [], result = [];
  const page = await browser.newPage({ viewport: ['bench','live'].includes(job) ? { width: 608, height: 360 } : { width: 900, height: 520 } });
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('console', m => { if (m.type() === 'error' && /shader|webgl/i.test(m.text())) errors.push(m.text()); });
  await page.route(/https:\/\/fonts\./, route => route.abort());
  async function open(query) {
    await page.goto(server.resolvedUrls.local[0] + '?' + query + '&quality=high', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ready && window.__moscow?.(), null, { timeout: 240000 });
    const data = await page.evaluate(() => {
      if (window.review) {
        window.review.held = true;
        window.__времяТравы(1);
      } else window.__кадр(false);
      const gl = document.querySelector('canvas').getContext('webgl2');
      return { ...window.__moscow(), renderer: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) };
    });
    if (process.env.MOSCOW_HARDWARE === '1') assert.doesNotMatch(data.renderer, /swiftshader|llvmpipe|software/i);
    assert.ok(await page.locator('#moscow-light').isVisible());
    return data;
  }
  async function move(key, meters, walking) {
    await page.keyboard.down(key);
    try {
      return await page.evaluate(({ meters, walking }) => {
        const pos = walking ? window.__walker : window.__car, origin = pos();
        let distance = 0, ticks = 0;
        while (distance < meters && ticks < (walking ? 1500 : 3000)) {
          window.review.step(); ticks++;
          const p = pos();
          distance = Math.hypot(p.x-origin.x,p.z-origin.z);
        }
        if (!(distance >= meters)) throw Error('Route stopped at ' + distance + ' / ' + meters);
        return { ticks, distance, from: [origin.x,origin.z], to: [pos().x,pos().z] };
      }, { meters, walking });
    } finally { await page.keyboard.up(key); }
  }
  async function capture(label) {
    const { image, ...frame } = await page.evaluate(() => window.review.draw(true));
    await writeFile(resolve(out, label + '.webp'), Buffer.from(image, 'base64'));
    return frame;
  }
  async function setLight(info, light) {
    if (info.light === undefined) await page.evaluate(() => document.getElementById('moscow-light').click());
    else await page.locator('#moscow-light').selectOption(light);
  }
  const frames = [
    ['centre','mode=center&seed=44'],
    ['shop','mode=center&seed=44&building=center-0-3&door=0'],
    ['yard','mode=micro&seed=58921&building=m0-1&look=out'],
  ];
  if (job === 'sites') {
    await page.route('**/site-check', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    for (const [mode, seed] of [['city',44],['city',76193],['micro',58921],['estate',77341],['micro',3986731]]) {
      await page.goto(server.resolvedUrls.local[0] + 'site-check');
      const audit = await page.evaluate(async ({ mode, seed }) => {
        const { generateDistrict } = await import('/src/city/moscow/district.ts');
        const { buildMoscowWorld } = await import('/src/city/moscow/native-world.ts');
        buildMoscowWorld(generateDistrict(mode,seed), new URLSearchParams());
        return window.sites;
      }, { mode, seed });
      assert.ok(audit.court > 0 && audit.minDoor >= 8 && audit.minOther >= 25);
      result.push({ mode, seed, ...audit });
      console.log(mode, seed, audit);
    }
  }
  if (job === 'frames') for (const [label, query] of frames) {
    const info = await open(query);
    if (label === 'shop') await move('s', 7, true); // Step out far enough to take in the facade.
    const modes = info.light === undefined ? ['day','evening'] : ['day','evening','night'];
    const views = {};
    for (const light of modes) {
      if (light !== 'day') await setLight(info, light);
      if (info.light !== undefined) assert.equal(await page.evaluate(() => window.__moscow().light), light);
      views[light] = await capture(label + '-' + light);
      console.log(label, light);
    }
    await setLight(info, 'day');
    if (info.light !== undefined) {
      assert.equal(await page.evaluate(() => window.__moscow().light), 'day');
      assert.equal(new URL(page.url()).searchParams.has('light'), false);
    }
    result.push({ label, query, info, views });
  }
  const routes = [
    ['fixed-drive','mode=city&seed=2354163086&street=city-79&along=0.08&direction=1',150,false],
    ['fixed-walk','mode=city&seed=44&building=m20-1&door=4',9,true],
    ['independent-drive','mode=city&seed=76193&street=city-13&along=0.1&direction=1',100,false],
    ['independent-walk','mode=micro&seed=58921&building=m0-1&look=out',18,true],
  ];
  if (job === 'routes') for (const [label, query, meters, walking] of routes) {
    const info = await open(query + '&light=night');
    assert.equal(info.light, 'night');
    assert.equal(info.driving, !walking);
    if (label === 'fixed-walk') await page.evaluate(() => window.__turn(-160.33));
    const first = await capture(label + '-start');
    const legs = [];
    for (let i=0; i<2; i++) {
      const travel = await move('w', meters/2, walking), frame = await capture(label + '-' + (i+1));
      assert.ok(frame.triangles > 10000);
      legs.push({ ...travel, frame });
    }
    const lamps = await page.evaluate(() => window.review.lampInfo());
    assert.ok(lamps.visible && lamps.lenses > 10 && lamps.counts.court > 0);
    result.push({ label, query, info, lamps, first, legs });
    console.log(label, legs.map(x=>x.distance), lamps);
  }
  if (job === 'live') for (const [label, query] of [frames[0], frames[2]]) {
    const info = await open(query + '&light=night');
    await page.keyboard.down('w');
    try {
      const trace = await page.evaluate(async () => {
        const pos = window.__walker() ? window.__walker : window.__car;
        const times = [], triangles = [], start = pos();
        window.__кадр(true);
        // Keep the native animation loop, frame clock, renderer, walker postprocessing and input active.
        for (let i=0; i<12; i++) {
          const t = await new Promise(requestAnimationFrame);
          times.push(t); triangles.push(window.__стоимостьКадра().треугольников);
        }
        window.__кадр(false);
        const end = pos();
        return { intervals:times.slice(1).map((t,i)=>t-times[i]), triangles,
          fps:1000*(times.length-1)/(times.at(-1)-times[0]), distance:Math.hypot(end.x-start.x,end.z-start.z) };
      });
      assert.ok(trace.distance > 0.2 && trace.triangles.slice(1).every(n => n > 10000));
      result.push({ label, query, info, ...trace });
      console.log(label, trace.fps, trace.distance);
    } finally { await page.keyboard.up('w'); }
  }
  if (job === 'bench') for (const [label, query] of [frames[0], frames[2]]) {
    const info = await open(query + '&light=night'), lamps = await page.evaluate(() => window.review.lampInfo());
    const samples = await page.evaluate(() => {
      const v = window.review, samples = [];
      // Freeze the pose, the blades, the time of day and shadow policy. Only the baked local
      // lighting and its one lamp-head submission change. Warm both programs first.
      for (const enabled of [false,true]) { v.pools(enabled); v.draw(); }
      for (let i=0;i<6;i++) for (const enabled of (i%2 ? [true,false] : [false,true])) {
        v.pools(enabled);
        v.draw(); // Exclude the material change and shader lookup from steady-state cost.
        samples.push({ pair:i,enabled,...v.draw() });
      }
      v.pools(true);
      return samples;
    });
    for (const f of samples) {
      assert.deepEqual(f.camera, samples[0].camera);
      assert.deepEqual(f.size, [608,360]);
    }
    const presets = [];
    // The existing dusk preset uses a cached directional shadow. Include the normal
    // three-frame update cadence in each sample of the complete lighting presets.
    for (const light of ['evening', 'night', 'night', 'evening']) {
      await setLight(info, light);
      const batch = await page.evaluate(() => {
        window.review.draw();
        return Array.from({ length: 3 }, () => window.review.draw());
      });
      presets.push({ light, batch });
    }
    result.push({ label, query, info, lamps, samples, presets });
    console.log(label, samples.map(s => [s.enabled, s.ms.toFixed(1), s.calls]));
    await writeFile(resolve(out, 'bench.json'), JSON.stringify(result,null,2));
  }
  assert.deepEqual(errors, []);
  await writeFile(resolve(out, job + '.json'), JSON.stringify(result, null, 2));
} finally { await browser?.close(); await server.close(); }
