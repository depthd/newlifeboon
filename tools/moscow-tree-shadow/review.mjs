// node tools/moscow-tree-shadow/review.mjs <output-directory>
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
assert.ok(process.argv[2], 'Pass the directory for frames and the CPU replay.');
const path = resolve(process.argv[2]),
  root = resolve('.');
mkdirSync(path, { recursive: true });
const dist = mkdtempSync(join(tmpdir(), 'moscow-tree-shadow-'));
const hook = readFileSync(new URL('capture.js', import.meta.url), 'utf8');
function insert(source, before, replacement) {
  assert.equal(source.split(before).length, 2, before);
  return source.replace(before, () => replacement);
}
const plugin = {
  name: 'tree-shadow-review',
  enforce: 'pre',
  transform(code, id) {
    if (id !== root + '/src/render.ts') return;
    code = insert(code, 'if (безКадра) return;', 'if (безКадра || window.surveyQuiet) return;');
    code = insert(code, 'кадр(Math.min(0.1, dt), dt);', 'if (!window.surveyHold) кадр(Math.min(0.1,dt),dt);');
    const marker = 'const кадр = (dt: number, elapsed: number): void => {';
    return insert(code, marker, hook + '\n' + marker);
  },
};
let b, server;
try {
  await build({
    configFile: false,
    root,
    base: './',
    plugins: [plugin],
    logLevel: 'error',
    build: { outDir: dist, target: 'es2022', rollupOptions: { output: { inlineDynamicImports: true } } },
  });
  server = await preview({
    configFile: false,
    root,
    logLevel: 'error',
    build: { outDir: dist },
    preview: { host: '127.0.0.1', port: 0 },
  });
  b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--use-gl=angle', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  });
  const p = await b.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 1 });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (e) => {
    if (e.type() === 'error' && /shader|webgl|texture/i.test(e.text())) errors.push(e.text());
  });
  await p.goto(
    server.resolvedUrls.local[0] +
      '?mode=city&seed=2354163086&street=city-79&along=0.08&direction=1&quality=high',
    { waitUntil: 'domcontentloaded' },
  );
  await p.waitForFunction(() => window.__ready && window.__moscow?.().driving && window.pair, null, {
    timeout: 150000,
  });
  const origin = await p.evaluate(() => {
    window.surveyHold = true;
    return window.__car();
  });
  console.log('ready', origin.x, origin.z);
  const out = { renderer: await p.evaluate(() => window.surveyRenderer()), frames: [] };
  await p.keyboard.down('w');
  for (const [dist, angle, radius, wind, time, save, isolated] of [
    [0, 0, 96, 0.6, 1, true, false],
    [0, 0, 96, 0.6, 1, false, true],
    [0, 0, 170, 0.6, 1, false, false],
    [50, 0, 96, 0.6, 4, false, false],
    [100, -90, 96, 1.1, 7, false, false],
    [150, 0, 96, 0.6, 10, true, false],
    [150, 180, 96, 2.4, 11, false, true],
    [200, 90, 96, 0.6, 13, false, false],
    [250, 0, 96, 0, 15, false, false],
    [300, 0, 96, 0.6, 18, true, false],
    [300, 0, 170, 0.6, 18, false, false],
    [300, -64, 96, 1.1, 19, false, true],
  ]) {
    const pos = await p.evaluate(
      ({ origin, dist }) => {
        for (let i = 0; i < 2000; i++) {
          const c = window.__car();
          if (Math.hypot(c.x - origin.x, c.z - origin.z) >= dist) return [c.x, c.z];
          window.surveyStep();
        }
        throw Error('stuck');
      },
      { origin, dist },
    );
    if (dist === 300 && angle === -64) await p.locator('#moscow-light').selectOption('evening');
    const result = await p.evaluate(
      (args) => window.pair(...args),
      [radius, angle, wind, time, save, isolated],
    );
    for (const key of ['ref', 'new']) {
      if (result[key])
        writeFileSync(path + '/' + dist + '-' + key + '.png', Buffer.from(result[key], 'base64'));
      delete result[key];
    }
    out.frames.push({ dist, pos, ...result });
    writeFileSync(path + '/results.json', JSON.stringify(out, null, 2));
    console.log(
      dist,
      angle,
      radius,
      result.colorDiff,
      result.depthDiff,
      JSON.stringify(result.before.shadow),
      JSON.stringify(result.after.shadow),
    );
    assert.equal(result.colorDiff, 0, 'Colour changed');
    assert.equal(result.depthDiff, 0, 'Shadow depth changed');
    assert.deepEqual(result.after.color, result.before.color);
    if (radius === 170) assert.deepEqual(result.after.shadow, result.before.shadow);
    else
      for (const category of ['листья', 'кора'])
        assert.ok(result.after.shadow[category][1] < result.before.shadow[category][1]);
  }
  writeFileSync(path + '/replay-input.json', JSON.stringify(await p.evaluate(() => window.treeReplay())));
  assert.deepEqual(errors, []);
} finally {
  await b?.close();
  await server?.close();
  rmSync(dist, { recursive: true, force: true });
}
