// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-static-route.mjs report.json
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = resolve('.'), output = process.argv[2], updatesOnly = process.argv[3] === '--updates';
assert.ok(output, 'Pass the path for the JSON report');
const base = 'f16ffcd562333b888ee861dfc290bc8fa9510b65';
const reference = execFileSync('git', ['show', base + ':src/city/moscow/ground-tiles.ts'], { encoding: 'utf8' });
const referencePath = '/src/city/moscow/ground-reference-for-test.ts';
function replaceOnce(source, marker, value) {
  assert.equal(source.split(marker).length, 2, 'Probe requires one occurrence of ' + marker);
  return source.replace(marker, value);
}
const probe = {
  name: 'static-ground-review', enforce: 'pre',
  resolveId(id) { if (id === referencePath) return root + id; },
  load(id) { if (id === root + referencePath) return reference; },
  transform(code, id) {
    if (id !== root + '/src/render.ts') return;
    code = "import { groundTiles as referenceGround } from '" + referencePath + "';\n" + code;
    code = replaceOnce(code, 'cityGround = groundTiles(geometry, materials);', `
      cityGround = groundTiles(geometry, materials);
      const current = cityGround, original = referenceGround(geometry, materials);
      const target = current.mesh, ground = target.geometry, before = target.onBeforeShadow, after = target.onAfterShadow;
      window.startUpdateProfile = () => {
        const times = { original: 0, candidate: 0, frames: 0 };
        window.updateTimes = times;
        window.timeUpdates = () => {
          const reverse = times.frames++ % 2 === 1;
          const start = performance.now();
          (reverse ? current : original).update(camera, sun);
          const middle = performance.now();
          (reverse ? original : current).update(camera, sun);
          const end = performance.now();
          times[reverse ? 'candidate' : 'original'] += middle - start;
          times[reverse ? 'original' : 'candidate'] += end - middle;
        };
      };
      window.selectGround = useNew => {
        target.geometry = useNew ? ground : original.mesh.geometry;
        target.onBeforeShadow = useNew ? before : original.mesh.onBeforeShadow;
        target.onAfterShadow = useNew ? after : original.mesh.onAfterShadow;
        (useNew ? current : original).update(camera, sun);
      };`);
    code = replaceOnce(code, 'cityGround?.update(camera, sun);', 'if (window.timeUpdates) window.timeUpdates(); else cityGround?.update(camera, sun);');
    code = replaceOnce(code, "let безКадра = new URLSearchParams(location.search).get('кадр') === 'нет';", 'let безКадра = true;');
    code = replaceOnce(code, 'кадр(Math.min(0.1, dt), dt);', 'if (!window.holdDrive) кадр(Math.min(0.1, dt), dt);');
    return replaceOnce(code, 'const кадр = (dt: number, elapsed: number): void => {', `
      const gl = renderer.getContext(), direct = renderer.renderBufferDirect;
      const categories = new Map(), pixel = new Uint8Array(4);
      let counts, isolate = false;
      renderer.renderBufferDirect = function (cam, sc, g, mat, obj, group) {
        const shadow = cam === sun.shadow.camera;
        if (isolate && (!shadow || obj !== cityGround.mesh)) return;
        const triangles = renderer.info.render.triangles;
        direct.call(this, cam, sc, g, mat, obj, group);
        if (!counts) return;
        const category = obj === cityGround.mesh ? 'ground' : (categories.get(obj) ?? 'other');
        const pass = shadow ? counts.shadow : counts.color;
        pass[category] = (pass[category] ?? 0) + renderer.info.render.triangles - triangles;
      };
      function renderGround(useNew, image) {
        window.selectGround(useNew);
        renderer.shadowMap.needsUpdate = true;
        counts = { shadow: {}, color: {} };
        const t = performance.now();
        renderer.render(scene, camera);
        const data = image ? new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4) : pixel;
        gl.readPixels(0, 0, image ? gl.drawingBufferWidth : 1, image ? gl.drawingBufferHeight : 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
        const ms = performance.now() - t, passes = counts;
        counts = undefined;
        return { data, ms, passes };
      }
      window.staticProbe = {
        step() { кадр(1/60,1/60); },
        setup() {
          window.holdDrive = true;
          window.__времяТравы(1);
          for (const group of scenery.group.children) group.traverse(o => categories.set(o, group.name || 'furniture'));
          return {
            renderer: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
            bytes: cityGround.mesh.geometry.index.array.byteLength,
          };
        },
        compare() {
          // Warm both index buffers and let Three initialise the shadow camera.
          renderGround(false, false);
          const ref = renderGround(false, true), candidate = renderGround(true, true);
          if (!ref.data.some((v, i) => v !== ref.data[i % 4])) throw Error('Blank framebuffer');
          const mismatch = ref.data.findIndex((v,i) => v !== candidate.data[i]);
          if (mismatch !== -1) throw Error('Different framebuffer at byte ' + mismatch);
          return {
            camera: camera.position.toArray(), quaternion: camera.quaternion.toArray(),
            pixels: [gl.drawingBufferWidth,gl.drawingBufferHeight], lightCastsShadow: sun.castShadow,
            original: ref.passes, candidate: candidate.passes, fullFrameReadbackMs: [ref.ms, candidate.ms]
          };
        },
        shadowTimes() {
          const hidden = scene.children.filter(o => o.visible && o !== cityGround.mesh && !o.isLight && o !== sun.target);
          hidden.forEach(o => o.visible = false);
          isolate = true;
          try {
            for (const mode of [false,true,true,false]) renderGround(mode, false);
            const original = [], candidate = [];
            for (let i=0; i<4; i++) for (const mode of [false,true,true,false]) {
              (mode ? candidate : original).push(renderGround(mode, false).ms);
            }
            return { original, candidate };
          } finally {
            isolate = false; hidden.forEach(o => o.visible = true);
            window.selectGround(true); renderer.shadowMap.needsUpdate = true;
          }
        }
      };
      const кадр = (dt: number, elapsed: number): void => {`);
  },
};
const server = await createServer({ root, plugins: [probe], server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  const hardware = process.env.MOSCOW_HARDWARE === '1';
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
    args: hardware ? ['--use-gl=angle','--use-angle=gl','--disable-software-rasterizer']
      : ['--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
  const result = { base, routes: [] };
  for (const [seed,street,along,light] of [[2354163086,'city-79',0.08,'day'],[76193,'city-13',0.1,'day'],[2354163086,'city-79',0.08,'night']]) {
    const page = await browser.newPage({ viewport: { width: 608, height: 360 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /shader|webgl/i.test(m.text())) errors.push(m.text()); });
    await page.route(/https:\/\/fonts\./, route => route.abort());
    const query = new URLSearchParams({ mode: 'city', seed: String(seed), street, along: String(along), direction: '1', quality: 'high', light });
    await page.goto(server.resolvedUrls.local[0] + '?' + query, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ready && window.__moscow?.()?.driving, null, { timeout: 240000 });
    const environment = await page.evaluate(() => window.staticProbe.setup());
    if (hardware) assert.doesNotMatch(environment.renderer, /swiftshader|llvmpipe|software/i);
    assert.equal(await page.evaluate(() => window.__moscow().light), light);
    const origin = await page.evaluate(() => window.__car());
    const route = { query: query.toString(), environment, frames: [] };
    if (updatesOnly) await page.evaluate(() => window.startUpdateProfile());
    await page.keyboard.down('w');
    for (const at of [5,95,160]) {
      const travel = await page.evaluate(({origin, at}) => {
        let meters = 0, ticks = 0, p;
        while (meters < at && ticks < 2500) {
          window.staticProbe.step(); ticks++;
          p = window.__car();
          meters = Math.hypot(p.x - origin.x, p.z - origin.z);
        }
        if (meters < at) throw Error('Route stopped at ' + meters);
        return { meters, ticks, position: [p.x,p.z] };
      }, {origin, at});
      if (updatesOnly) {
        const updateMs = await page.evaluate(() => ({ ...window.updateTimes }));
        route.frames.push({ travel, cumulative: updateMs });
        continue;
      }
      const frame = await page.evaluate(() => window.staticProbe.compare());
      if (frame.lightCastsShadow) assert.ok(frame.candidate.shadow.ground < frame.original.shadow.ground);
      const shadowTimes = at === 95 && frame.lightCastsShadow ? await page.evaluate(() => window.staticProbe.shadowTimes()) : undefined;
      route.frames.push({ travel, ...frame, shadowTimes });
      console.log(street, light, travel.meters.toFixed(1), frame.original.shadow.ground, frame.candidate.shadow.ground);
    }
    await page.keyboard.up('w');
    assert.deepEqual(errors, []);
    result.routes.push(route);
    await writeFile(output, JSON.stringify(result, null, 2) + '\n');
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
