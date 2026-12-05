// Capture the shipped street scene at fixed pedestrian eye positions on a Vite dev server.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
const [base, output] = process.argv.slice(2);
if (!base || !output) throw Error('Pass the Vite dev URL and an output directory');
const views = JSON.parse(await readFile(new URL('../docs/moscow-street-interfaces/views.json', import.meta.url)));
await mkdir(output, {recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
  args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const measurements = [], cameras = [];
  for (const seed of new Set(views.map(v => v.seed))) {
    const page = await browser.newPage({viewport:{width:960,height:620}, deviceScaleFactor:1});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // The usual Moscow startup seats the driver on the next frame. Expose only its
    // existing pedestrian positioning and look controls to the test after startup.
    await page.route(url => url.pathname === '/src/main.ts', async route => {
      const response = await route.fetch();
      const hook = `\nwindow.streetWorld = moscow;\nwindow.streetEye = () => eyesOf(walker);\nwindow.streetPhoto = (v) => {
        afoot(true, { x:v.x, z:v.z, курс:v.yaw, y:moscow.sample(v.x,v.z).height });
        walker.wantPitch = walker.headPitch = -v.pitch;
      };\n`;
      await route.fulfill({response,body:await response.text() + hook});
    });
    const url = new URL(base);
    url.search = new URLSearchParams({scene:'Москва',mode:'city',seed:String(seed),bare:'1','час':'11'});
    await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:180000});
    await page.waitForFunction(seed => window.__ready && window.__moscow?.().seed === seed && window.streetPhoto,
      seed,{timeout:210000});
    measurements.push(await page.evaluate(async () => {
      const {plan, sample} = window.streetWorld;
      const {terrainSampler} = await import('/src/city/moscow/terrain.ts');
      const {dist, mix, center, project, sidewalkWidth} = await import('/src/city/moscow/geometry.ts');
      const ground = terrainSampler(plan.site);
      const offset = p => sample(p.x, p.z, ground(p.x,p.z)).height - ground(p.x,p.z);
      let driveSamples = 0, dropsOver20mm = 0, maxDriveStep = 0;
      let parkingSamples = 0, parkingErrorsOver2mm = 0, maxParkingError = 0;
      for (const r of plan.ramps.filter(r => r.kind === 'drive')) {
        const c = mix(r.a,r.b,.5), ux=(r.b.x-r.a.x)/r.widthM, uz=(r.b.z-r.a.z)/r.widthM;
        const block = plan.blocks[r.blockId];
        const distances = block.poly.map((p,i) => Math.abs(dist(c,project(c,p,block.poly[(i+1)%block.poly.length]))-block.widths[i]));
        const width = r.sidewalkWidthM ?? sidewalkWidth(block.widths[distances.indexOf(Math.min(...distances))]);
        for (const wheel of [-.78,0,.78]) {
          let previous;
          for(let depth = -.12; depth <= width + (width > 2.5 ? 1.8 : 0) + .1; depth += .04) {
            const h = offset({x:c.x+ux*wheel-uz*depth,z:c.z+uz*wheel+ux*depth});
            driveSamples++;
            if (previous !== undefined) {
              const step = Math.abs(h-previous);
              maxDriveStep = Math.max(maxDriveStep,step);
              if (step > .02) dropsOver20mm++;
            }
            previous=h;
          }
        }
      }
      for(const lot of plan.parking) for(const poly of [lot.connection.poly,lot.aisle,...lot.spaces.map(s=>s.poly)]) {
        const c = center(poly);
        const deck = plan.humps ? .048 : poly === lot.connection.poly ? .092 : .09;
        for(const at of [c,...poly.map(v=>mix(c,v,.8))]) {
          const err = Math.abs(offset(at)-deck);
          maxParkingError = Math.max(maxParkingError,err);
          if(err > .002) parkingErrorsOver2mm++;
          parkingSamples++;
        }
      }
      return {seed:plan.seed,driveSamples,dropsOver20mm,maxDriveStep,parkingSamples,parkingErrorsOver2mm,maxParkingError};
    }));
    await writeFile(join(output,'surface.json'),JSON.stringify(measurements,null,2)+'\n');
    for (const view of views.filter(v => v.seed === seed)) {
      await page.evaluate(v => window.streetPhoto(v),view);
      await page.waitForFunction(v => {
        const w = window.__walker();
        return w && Math.hypot(w.x-v.x,w.z-v.z) < 0.02 && w.lids < 0.04 && Math.abs(window.streetEye().pitch + v.pitch) < .002;
      }, view, {timeout:150000});
      await page.evaluate(async () => {for(let n=0;n<4;n++) await new Promise(requestAnimationFrame);});
      await page.screenshot({path:join(output,view.id+'.jpg'),quality:90,timeout:180000,
        style:'body > :not(canvas):not(:has(canvas)){visibility:hidden!important}'});
      const eye = await page.evaluate(() => window.streetEye());
      cameras.push({id:view.id,seed,eye});
      await writeFile(join(output,'cameras.json'),JSON.stringify(cameras,null,2)+'\n');
      console.log(view.id, eye);
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally { await browser.close(); }
