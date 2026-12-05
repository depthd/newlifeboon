import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const [root, survey, output] = process.argv.slice(2);
if (!root || !survey || !output) throw Error('Pass checkout, baseline survey and output directories');
await mkdir(output, { recursive: true });
const server = await createServer({
  root: resolve(root),
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const records = [];
try {
  for (const seed of [595722793, 4026347063, 992448573]) {
    const { camera } = JSON.parse(await readFile(join(survey, seed + '.json'), 'utf8'));
    const page = await browser.newPage({ viewport: { width: 864, height: 540 } });
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(String(e));
      console.error(e.message);
    });
    page.setDefaultTimeout(180000);
    await page.route(
      (url) => url.pathname === '/src/main.ts',
      async (route) => {
        const response = await route.fetch();
        const hook = `\nwindow.courtEye = (v) => {
        afoot(true,{x:v.x,z:v.z,курс:v.yaw,y:moscow.sample(v.x,v.z).height});
        walker.wantPitch = walker.headPitch = 0;
      };\n`;
        await route.fulfill({ response, body: (await response.text()) + hook });
      },
    );
    const url = new URL(server.resolvedUrls.local[0]);
    url.search = new URLSearchParams({
      scene: 'Москва',
      mode: 'city',
      seed,
      street: 'city-' + camera.street,
      along: camera.along,
      direction: camera.direction,
      час: 11,
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () =>
        window.__ready &&
        window.__car?.()?.view === 'из салона' &&
        window.courtEye &&
        !document.getElementById('загрузка'),
    );
    const record = { seed };
    for (const mode of ['cab', 'eye']) {
      if (mode === 'eye') {
        await page.evaluate((v) => window.courtEye(v), camera.eye);
        await page.waitForFunction(
          (v) =>
            window.__walker?.() &&
            Math.hypot(window.__walker().x - v.x, window.__walker().z - v.z) < 0.1 &&
            window.__walker().lids < 0.04,
          camera.eye,
        );
      }
      await page.evaluate(async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      const name = seed + '-' + mode + '.jpg';
      await page.screenshot({
        path: join(output, name),
        quality: 87,
        style: '.layer{visibility:hidden!important}',
      });
      const pose = await page.evaluate((m) => (m === 'cab' ? window.__car() : window.__walker()), mode);
      record[mode] = {
        x: pose.x,
        z: pose.z,
        yaw: pose.yaw ?? pose.body,
        frame: await page.evaluate(() => {
          const v = window.__стоимостьКадра();
          return { drawCalls: v.вызовов, triangles: v.треугольников, pixelRatio: v.масштаб };
        }),
      };
      console.log(seed, mode, pose.x, pose.z);
    }
    assert.deepEqual(errors, []);
    records.push(record);
    await writeFile(join(output, 'cameras.json'), JSON.stringify(records, null, 2) + '\n');
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
