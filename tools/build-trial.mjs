/** node tools/build-trial.mjs [файл.html] [--niva-review | --fleet-review] — автономная копия той же страницы. */
import { build } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
const root = fileURLToPath(new URL('../', import.meta.url));
const { values, positionals } = parseArgs({ options: { 'niva-review': { type: 'boolean' }, 'fleet-review': { type: 'boolean' } }, allowPositionals: true });
const output = resolve(positionals[0] ?? resolve(root, 'dist', 'trial-offline.html'));
const bundled = await build({
  root,
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    target: 'es2022',
    lib: { entry: resolve(root, 'src/trial/main.ts'), name: 'DrivingTrial', formats: ['iife'] },
  },
});
const outputBundle = Array.isArray(bundled) ? bundled[0] : bundled;
const script = outputBundle.output.find((chunk) => chunk.type === 'chunk' && chunk.isEntry);
if (!script) throw Error('Не найден сценарий полигона');
let code = script.code;
// Worker URL imports are emitted as separate files even in a single-entry library build.
for (const asset of outputBundle.output) {
  if (asset.type !== 'asset' || !asset.fileName.endsWith('.js')) continue;
  const url = JSON.stringify('/' + asset.fileName);
  if (!code.includes(url)) throw Error('Не найдена ссылка на ' + asset.fileName);
  const bytes = Buffer.from(asset.source);
  code = code.replaceAll(url, JSON.stringify('data:text/javascript;base64,' + bytes.toString('base64')));
}
if (values['niva-review'] || values['fleet-review']) {
  const start = values['fleet-review'] ? '?car=logan&drive=driver&exercise=road' : '?car=niva&drive=driver&exercise=mud&terrain=forest-trail';
  code = 'if (!location.search) { location.search = ' + JSON.stringify(start) + '; } else {\n' + code + '\n}';
}
const [html, css] = await Promise.all([
  readFile(resolve(root, 'trial.html'), 'utf8'),
  readFile(resolve(root, 'src/trial/style.css'), 'utf8'),
]);
const document = html
  .replace('<link rel="stylesheet" href="./src/trial/style.css">', () => '<style>' + css + '</style>')
  .replace(
    '<script type="module" src="./src/trial/main.ts"></script>',
    () => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '</script>',
  );
await mkdir(dirname(output), { recursive: true });
await writeFile(output, document);
console.log(output);
