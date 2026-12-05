// From this checkout: node tools/moscow-crown-route.mjs /path/to/903d895
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

if (!process.argv[2]) throw Error('Pass the baseline checkout with dependencies installed.');
const baseline = resolve(process.argv[2]);
const root = resolve('.');
const runFilters = 'for (const фильтр of фильтрыКрон) фильтр();';
function replaceOnce(source, marker, replacement) {
  assert.equal(source.split(marker).length, 2, 'Expected one ' + marker);
  return source.replace(marker, replacement);
}
// Attach the recorder only to the test server. Replay the production frustum
// tests and repacking of both instance buffers for the same cameras.
const probe = {
  name: 'crown-route', enforce: 'pre',
  transform(code, id) {
    if (id === root + '/src/растения/деревья.ts') {
      code = replaceOnce(code, 'lod = far ? crownLevels(', 'lod = far ? choose(');
      code = replaceOnce(code, runFilters, `
        ${runFilters}
        if (window.poses) window.poses.push([зрениеКрон.clone(), uniforms.uCam.value.clone()]);
        window.replay ??= ([frustum, eye]) => {
          зрениеКрон.copy(frustum); uniforms.uCam.value.copy(eye);
          ${runFilters}
        };
      `);
      return code + `
        import { crownLevels as reference } from ${JSON.stringify('/@fs' + baseline + '/src/растения/crown-impostor.ts')};
        let choose = crownLevels;
        window.useCrowns = mode => {
          choose = mode === 'old' ? reference : mode === 'new' ? crownLevels : (...args) => {
            const level = crownLevels(...args);
            if (level !== reference(...args)) throw Error('Different crown level at ' + args[1].toArray());
            window.levels[level]++;
            return level;
          };
        };
      `;
    }
    if (id === root + '/src/render.ts') return replaceOnce(code, 'if (безКадра) return;', `
      window.checkFrame?.(renderer, scene, camera);
      if (безКадра) return;`);
  },
};
const server = await createServer({ root, logLevel: 'error', plugins: [probe],
  server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [root, baseline] } } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 620 }, deviceScaleFactor: 1 });
  const failed = new Promise((_, reject) => page.once('pageerror', reject));
  const until = (fn, timeout) => Promise.race([page.waitForFunction(fn, undefined, { timeout }), failed]);
  const query = '?scene=Москва&mode=city&seed=2354163086&street=city-79&along=0.08&direction=1&кадр=нет';
  await Promise.race([page.goto(server.resolvedUrls.local[0] + query, { waitUntil: 'domcontentloaded' }), failed]);
  await until(() => window.__ready && window.__moscow?.()?.driving && window.replay, 240000);
  await page.evaluate(() => {
    window.originCar = window.__car();
    window.poses = [];
    window.levels = [0, 0, 0, 0];
    window.framesChecked = [];
    window.useCrowns('verify');
    window.checkFrame = (renderer, scene, camera) => {
      const car = window.__car(), origin = window.originCar;
      const distance = Math.hypot(car.x - origin.x, car.z - origin.z);
      if (distance < window.framesChecked.length * 75 || window.framesChecked.length === 5) return;
      const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      function pixels(mode) {
        window.useCrowns(mode);
        window.replay(window.poses.at(-1));
        renderer.shadowMap.needsUpdate = true;
        renderer.render(scene, camera);
        const data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      }
      const a = pixels('old'), b = pixels('new');
      if (!a.some((v, i) => v !== a[i % 4])) throw Error('Blank framebuffer at ' + distance);
      const mismatch = a.findIndex((v, i) => v !== b[i]);
      if (mismatch >= 0) throw Error('Framebuffer mismatch at ' + distance + ' m, byte ' + mismatch);
      window.framesChecked.push([distance, w, h]);
      window.useCrowns('verify');
    };
  });
  await page.keyboard.down('w');
  await until(() => window.framesChecked.length === 5, 180000);
  await page.keyboard.up('w');
  const results = await page.evaluate(() => {
    const poses = window.poses;
    window.poses = window.checkFrame = undefined;
    function time(mode) {
      window.useCrowns(mode);
      window.replay(poses.at(-1));
      const start = performance.now();
      for (const pose of poses) window.replay(pose);
      return Number((performance.now() - start).toFixed(1));
    }
    for (const mode of ['old', 'new', 'new', 'old']) time(mode);
    const times = [];
    for (let i = 0; i < 10; i++) {
      const order = i % 2 ? ['new', 'old'] : ['old', 'new'];
      const pair = order.map(time);
      times.push(i % 2 ? pair.reverse() : pair);
    }
    return { poses: poses.length, levels: window.levels, framesChecked: window.framesChecked, times };
  });
  console.log(JSON.stringify({ browser: browser.version(), ...results }));
} finally {
  await browser.close();
  await server.close();
}
