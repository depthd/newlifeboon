import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve('.'),
  where = process.argv[2];
assert.ok(where, 'Pass the directory created by review.mjs.');
const bundle = await build({
  stdin: {
    resolveDir: root,
    contents: `
import * as T from 'three';
import { создатьДеревья as old } from 'original-trees';
import { создатьДеревья as current } from './src/растения/деревья.ts';
import { replayTrees } from './tools/moscow-tree-shadow/replay.js';
window.replayTrees = input => replayTrees(T, old, current, input);
`,
  },
  write: false,
  bundle: true,
  format: 'iife',
  plugins: [
    {
      name: 'original-trees',
      setup(build) {
        build.onResolve({ filter: /^original-trees$/ }, () => ({
          path: 'original-trees',
          namespace: 'baseline',
        }));
        build.onLoad({ filter: /.*/, namespace: 'baseline' }, () => ({
          loader: 'ts',
          resolveDir: resolve(root, 'src/растения'),
          contents: execFileSync('git', ['show', '84f4c3b:src/растения/деревья.ts'], { encoding: 'utf8' }),
        }));
      },
    },
  ],
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--use-gl=angle', '--ignore-gpu-blocklist'],
});
try {
  const p = await browser.newPage();
  await p.addScriptTag({ content: bundle.outputFiles[0].text });
  const options = {
    world: JSON.parse(readFileSync(where + '/replay-input.json')),
    route: JSON.parse(readFileSync(where + '/results.json')).frames,
  };
  const result = await p.evaluate((options) => window.replayTrees(options), options);
  writeFileSync(where + '/cpu.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
