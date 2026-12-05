// Exercise the same triangle layers and per-cell grass mask as the game.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chromium' });
  for (const [mode, seed] of [['city',44], ['center',6], ['estate',17], ['micro',42]]) {
    const page = await browser.newPage();
    await page.route('**/lawn-test', r => r.fulfill({ contentType: 'text/html', body: '<title>Lawn test</title>' }));
    await page.goto(server.resolvedUrls.local[0] + 'lawn-test');
    const result = await page.evaluate(async ({mode, seed}) => {
      const { generateDistrict } = await import('/src/city/moscow/district.ts');
      const { buildMoscowWorld } = await import('/src/city/moscow/native-world.ts');
      const { полеТравы, растётЛи } = await import('/src/растения/поле.ts');
      const plan = generateDistrict(mode, seed), world = buildMoscowWorld(plan, new URLSearchParams());
      const probes = (p) => {
        const field = полеТравы(world.surface, null, { x0: Math.floor(p.x)-2, z0: Math.floor(p.z)-2,
          ширина: 5, глубина: 5 }, { покрытие: world.grassCover });
        return [[0,0],[1,0],[-1,0],[0,1],[0,-1]].map(([x,z]) => растётЛи(field,p.x+x,p.z+z));
      };
      const trees = plan.trees.filter(t => mode !== 'city' || plan.blocks[t.blockId].fabric === 'center');
      const failures = trees.filter(t => !probes(t.at).slice(1).some(Boolean));
      const middle = (a,b) => ({x:(a.x+b.x)/2,z:(a.z+b.z)/2});
      const streets = plan.streets.slice(0,12).map(s => middle(s.a,s.b));
      const spaces = plan.parking.slice(0,10).map(p => p.spaces[0].at);
      const pavements = plan.links.filter(l=>l.kind==='foot').slice(0,16).map(l=>middle(l.a,l.b));
      const hardLeaks = [...streets,...spaces,...pavements].filter(p=>probes(p)[0]);
      const oldRowan = mode === 'city' && seed === 44 ? probes({x:1112.046,z:798.851}) : null;
      let boundsChecked = 0, roofTiles = 0;
      if (mode === 'city' && seed === 44) {
        const { lawnBounds } = await import('/src/растения/показ.ts');
        const { selectedSpawn } = await import('/src/city/moscow/drive-space.ts');
        const at = selectedSpawn(plan, 'city-25', 0.7);
        const x0 = Math.floor((at.x-54)/6)*6, z0 = Math.floor((at.z-54)/6)*6;
        const field = полеТравы(world.surface, null, {x0,z0,ширина:108,глубина:108}, {покрытие:world.grassCover});
        for (let j=0;j<18;j++) for(let i=0;i<18;i++) {
          const x=x0+i*6, z=z0+j*6, sphere=lawnBounds(field,x/6,z/6,6);
          const stride=field.nx+1, oldCenter=field.высоты[(j*24+12)*stride+i*24+12];
          let wasTooHigh = false;
          for(let iz=0;iz<24;iz++) for(let ix=0;ix<24;ix++) {
            const col=i*24+ix, row=j*24+iz;
            if(!field.растёт[row*field.nx+col]) continue;
            const y=field.высоты[row*stride+col];
            if (Math.hypot(ix*.25-3,y-sphere.center.y,iz*.25-3) > sphere.radius) throw Error('A lawn root is outside its drawing bounds');
            if (oldCenter-y>7.32) wasTooHigh=true;
            boundsChecked++;
          }
          if (wasTooHigh) roofTiles++;
        }
      }
      return {mode,seed,total:trees.length, failures:failures.slice(0,8), missing:failures.length, hardLeaks, oldRowan, boundsChecked, roofTiles};
    }, {mode,seed});
    console.log(JSON.stringify(result));
    assert(result.total > 0);
    assert.deepEqual(result.hardLeaks, []);
    if (result.oldRowan) {
      assert(result.oldRowan.every(Boolean));
      assert(result.boundsChecked > 100 && result.roofTiles > 0);
    }
    assert.equal(result.missing,0);
    await page.close();
  }
} finally { await browser?.close(); await server.close(); }
