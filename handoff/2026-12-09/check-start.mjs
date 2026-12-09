import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

// Run from the repository root after npm ci and npm run site.
const pages = resolve('build/pages');
if (!existsSync(resolve(pages, 'index.html'))) throw new Error('Сначала выполни npm run site');
const files = new Set(['/index.html', '/moscow.html', '/moscow-game.html', '/trial.html']);
const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const name = pathname === '/' ? '/index.html' : pathname;
  if (!files.has(name)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  createReadStream(resolve(pages, name.slice(1))).on('error', () => res.destroy()).pipe(res);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const useDesktopGL = process.env.LIVEBORN_DESKTOP_GL === '1';
  browser = await chromium.launch({
    executablePath: chromium.executablePath(),
    args: useDesktopGL ? ['--use-gl=angle','--use-angle=gl','--ignore-gpu-blocklist','--disable-software-rasterizer','--disable-dev-shm-usage'] : ['--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 560 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const url = new URL(`http://127.0.0.1:${server.address().port}/`);
  url.search = new URLSearchParams({ scene:'Москва', mode:'city', seed:'44', courtyard:'31', yardView:'exit', drive:'driver', 'час':'14.5' });
  await page.goto(url.href, { waitUntil:'domcontentloaded' });
  await page.waitForFunction(() => window.__ready && window.__car?.() && !document.querySelector('#загрузка'), null, {timeout:420_000});
  const start = await page.evaluate(() => ({ city:window.__moscow(), x:window.__car().x, z:window.__car().z }));
  assert.equal(start.city.mode, 'city');
  assert.equal(start.city.seed, 44);
  assert.equal(start.city.driving, true);
  assert.ok(Math.hypot(start.x-1687.1, start.z-869.6) < 3, 'Старт во дворе 31');
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(origin => Math.hypot(window.__car().x-origin.x,window.__car().z-origin.z)>4,start,{timeout:30_000});
  } finally { await page.keyboard.up('w'); }
  await page.keyboard.down('Space');
  try {
    await page.waitForFunction(() => Math.abs(window.__car().speed)<.2,null,{timeout:35_000});
  } finally { await page.keyboard.up('Space'); }
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.__walker?.() && !window.__moscow().driving,null,{timeout:20_000});
  assert.deepEqual(errors, []);
  console.log('Двор 31, сид 44. Машина тронулась, остановилась, водитель вышел. Домов на карте:', start.city.buildings);
} finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
