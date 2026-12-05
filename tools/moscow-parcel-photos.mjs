import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const [root, output, ...seeds] = process.argv.slice(2);
if (!root || !output) throw Error('Pass game checkout and output folder');
const survey = JSON.parse(
  await readFile(new URL('../docs/moscow-parcel-boundaries/sites.json', import.meta.url)),
);
const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  logLevel: 'error',
});
await server.listen();
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const poses = [];
try {
  for (const f of survey.filter((f) => !seeds.length || seeds.includes(String(f.seed)))) {
    const page = await browser.newPage({ viewport: { width: 880, height: 550 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(
      (url) => url.pathname === '/src/main.ts',
      async (route) => {
        const response = await route.fetch();
        const game = await response.text();
        const physics = 'step(car, ';
        assert.equal(game.split(physics).length, 2);
        // Hold the settled car while the software renderer records the paired still.
        const scene = game.replace(physics, 'if (!window.surveyStatic) ' + physics);
        const hook = `\nwindow.surveyView=v=>{
    window.surveyStatic=true;
    if(v.mode==='car'){
      if(walker) afoot(false);
      car=placePlayerCar(v.x,v.z,v.yaw);
      eye='из салона'; seat(true);
    }else{
      seat(false); afoot(true,{x:v.x,z:v.z,курс:v.yaw,y:moscow.sample(v.x,v.z).height});
      walker.headPitch=walker.wantPitch=-v.pitch;
    }
   }; window.surveyPose=()=>walker? {mode:'walk',...eyesOf(walker),lids:walker.lids}: {mode:eye,x:car.x,y:car.y,z:car.z,yaw:car.yaw};\n`;
        await route.fulfill({ response, body: scene + hook });
      },
    );
    const url = new URL(server.resolvedUrls.local[0]);
    url.search = new URLSearchParams({
      scene: 'Москва',
      mode: 'city',
      seed: String(f.seed),
      bare: '1',
      час: '11',
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 240000 });
    await page.waitForFunction(
      (seed) => window.__ready && window.__moscow?.().seed === seed && window.surveyView,
      f.seed,
      { timeout: 240000 },
    );
    for (const view of f.views) {
      await page.evaluate((v) => window.surveyView(v), view);
      await page.waitForFunction(
        (v) => {
          const p = window.surveyPose();
          return (
            p.mode === (v.mode === 'walk' ? 'walk' : 'из салона') &&
            Math.hypot(p.x - v.x, p.z - v.z) < 0.25 &&
            (v.mode === 'car' || p.lids < 0.04)
          );
        },
        view,
        { timeout: 180000 },
      );
      await page.evaluate(async () => {
        for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      });
      await page.screenshot({
        path: join(output, f.seed + '-' + view.id + '.jpg'),
        quality: 88,
        timeout: 240000,
        style: 'body > :not(canvas):not(:has(canvas)){visibility:hidden!important}',
      });
      const pose = await page.evaluate(() => window.surveyPose());
      poses.push({ seed: f.seed, id: view.id, pose });
      console.log(f.seed, view.id, JSON.stringify(pose));
      await writeFile(join(output, 'poses.json'), JSON.stringify(poses, null, 2) + '\n');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
