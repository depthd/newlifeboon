// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-facade-fronts.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage();
  await page.route('**/facade-check', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(new URL('/facade-check', server.resolvedUrls.local[0]).href);
  for (const reversed of [false, true]) {
    const result = await page.evaluate(async reversed => {
      const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
      const p = (x, z) => ({ x, z });
      const rect = (lo, hi) => {
        const ring = [p(lo, 0), p(hi, 0), p(hi, 12), p(lo, 12)];
        return reversed ? ring.reverse() : ring;
      };
      const a = rect(0, 24), b = rect(24, 48);
      const sections = [{ poly: a, height: 14 }, { poly: b, height: 22 }];
      const shop = { kind: 'coffee', name: 'Кофейня', entrance: p(7, 0) };
      // The parent carries doors for all sections; a section's first local door is its courtyard lobby.
      const doors = [p(12, 12), p(7, 0), p(15, 0)];
      const entrances = [p(36, 12), ...doors].map((at, i) => ({
        at, doorIndex: i, kind: i === 2 ? 'public' : 'stairwell', widthM: i === 2 ? 1.8 : 1.25,
      }));
      const base = { blockId: 1, kind: 'house', era: 'post1991', roof: 'flat', baseM: 2,
        groundFloorHeight: 4.6, housingClass: 'business', sections, entrances };
      const city = cityFacades([
        { ...base, id: 'a', poly: a, doors, floors: 4, eavesM: 13.45, heightM: 14, storefront: shop },
        { ...base, id: 'b', poly: b, doors: [p(36, 12)], floors: 6, eavesM: 21.45, heightM: 22 },
      ], 42);
      const glass = [], label = [], party = [];
      for (const m of city.children) {
        const pos = m.geometry.getAttribute('position'), ix = m.geometry.index.array;
        for (let i = 0; i < ix.length; i += 3) {
          const points = [ix[i], ix[i+1], ix[i+2]].map(n => [pos.getX(n), pos.getY(n) - 2, pos.getZ(n)]);
          if (m.material.name === 'city-shop-windows') glass.push(...points);
          if (m.material.name === 'city-shop-signs') {
            const normal = m.geometry.getAttribute('normal');
            label.push({ normal: [normal.getX(ix[i]), normal.getZ(ix[i])], points });
          }
          if (points.every(q => Math.abs(q[0] - 24) < 0.001)) party.push(...points.map(q => q[1]));
        }
      }
      city.userData.dispose();
      const panel = cityFacades([{ ...base, sections: undefined, groundFloorHeight: undefined,
        housingClass: undefined, era: '1971-1991', id: 'slab', poly: rect(0, 40),
        doors: [p(20, 0)], floors: 9, eavesM: 26.4, heightM: 27 }], 42);
      const endSpans = [], frontSpans = [];
      for (const m of panel.children.filter(m => m.material.name === 'city-wall-panel')) {
        const { position, uv } = m.geometry.attributes;
        for (let i = 0; i < position.count; i += 4) {
          const points = [0, 1, 2, 3].map(j => i + j);
          const us = points.map(j => uv.getX(j));
          const span = Math.max(...us) - Math.min(...us);
          if (points.every(j => Math.abs(position.getX(j)) < 0.001)) endSpans.push(span);
          if (points.every(j => Math.abs(position.getZ(j)) < 0.001)) frontSpans.push(span);
        }
      }
      panel.userData.dispose();
      return {
        blindEnd: endSpans.length > 1 && endSpans.every(u => u < 0.04) && frontSpans.some(u => u >= 1),
        allGlassOnStreet: glass.length > 0 && glass.every(([x, , z]) => z < 0 && x < 15 - 1.25 / 2),
        glassHead: Math.max(...glass.map(q => q[1])),
        lowestParty: Math.min(...party), highestParty: Math.max(...party),
        boardX: label.filter(t => t.normal[1] < -0.99).flatMap(t => t.points.map(q => q[0])),
        blade: [-1, 1].map(side => label.some(t => side * t.normal[0] > 0.99 && t.points.every(q => q[2] < -0.15))),
        disposed: city.children.length === 0,
      };
    }, reversed);
    assert.ok(result.blindEnd, 'Short closed panel gable must sample seams, and the long front must retain windows');
    assert.ok(result.allGlassOnStreet, 'Retail must face its entrance and leave the neighbouring doorway clear');
    assert.ok(Math.abs(result.glassHead - 3.75) < 0.01, 'Glazing must follow the generated 4.6 m ground storey');
    assert.ok(Math.abs(result.lowestParty - 13.84) < 0.01 && result.highestParty === 22, 'Expose only the height step');
    assert.ok(Math.abs((Math.min(...result.boardX) + Math.max(...result.boardX)) / 2 - 7) < 0.01, 'Sign above shop door');
    assert.deepEqual(result.blade, [true, true], 'A driver approaching from either side can see the blade');
    assert.ok(result.disposed);
  }
  console.log('Facade geometry OK: both ring windings, party wall, street/shop door, neighbouring entrance, two-sided sign.');
} finally {
  await browser?.close();
  await server.close();
}
