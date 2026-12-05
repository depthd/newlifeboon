// node tools/moscow-terrain.ts [/path/to/baseline] > survey.json
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { зерно } from '../src/city/plan.ts';
import * as terrain from '../src/city/moscow/terrain.ts';

type Terrain = typeof terrain;
const fixed = [44, 2354163086, 306050186, 3974987321];
// Chosen before looking at the terrain of these independent seeds.
const random = зерно(1903717139);
const independent = Array.from({ length: 256 }, () => Math.floor(random() * 2 ** 32));
const seeds = [...fixed, ...independent];
const sizes = [[2100, 1600], [1200, 900]];
const forms = ['river-terrace', 'inland-upland'] as const;

function profile(api: Terrain, seed: number, width: number, height: number, form: typeof forms[number]) {
  const site = api.moscowSite(зерно(seed ^ 0x5591), width, height, form);
  const h = api.terrainSampler(site), step = api.TERRAIN_STEP;
  let min = Infinity, max = -Infinity, slope = 0;
  for (let x = 0; x < width; x += step) for (let z = 0; z < height; z += step) {
    const a = h(x, z), b = h(x + step, z), c = h(x + step, z + step), d = h(x, z + step);
    // These are the gradients of the two actual contact planes.
    slope = Math.max(slope, Math.hypot(b - a, c - b) / step, Math.hypot(c - d, d - a) / step);
    for (const [px, pz] of [[x, z], [Math.min(x + step, width), z], [x, Math.min(z + step, height)],
      [Math.min(x + step, width), Math.min(z + step, height)]]) {
      min = Math.min(min, h(px, pz));
      max = Math.max(max, h(px, pz));
    }
  }
  return { min, max, relief: max - min, slope,
    sections: [0.2, 0.5, 0.8].map(t => Array.from({ length: 101 }, (_, i) => h(width * t, height * i / 100))) };
}
function run(api: Terrain, verify: boolean) {
  return sizes.flatMap(([width, height]) => forms.map(form => {
    const surveys = seeds.map(seed => profile(api, seed, width, height, form));
    const slopes = surveys.map(p => p.slope).sort((a, b) => a - b);
    const relief = surveys.map(p => p.relief).sort((a, b) => a - b);
    if (verify) {
      assert.ok(slopes.at(-1)! < 0.055, `${form} ${width}: inland slope >5.5%`);
      assert.ok(relief[0] > height * 0.0105, `${form} ${width}: insufficient relief`);
      for (const p of surveys) for (const section of p.sections) {
        if (form === 'river-terrace') {
          assert.equal(section[0], 0, 'River rim disconnected from the city datum');
          assert.ok(section[48] > section[10], 'Terrace does not rise inland');
        } else {
          const peak = Math.max(...section);
          assert.ok(peak - section[0] > 4 && peak - section.at(-1)! > 0.5, 'Watershed must descend on both sides');
        }
      }
    }
    return { width, height, form,
      maxSlope: slopes.at(-1), medianMaxSlope: slopes[Math.floor(slopes.length / 2)],
      minRelief: relief[0], medianRelief: relief[Math.floor(relief.length / 2)], maxRelief: relief.at(-1),
      profiles: fixed.map((seed, i) => ({ seed, ...surveys[i] })) };
  }));
}
const baseline = process.argv[2];
const before = baseline ? run(await import(pathToFileURL(resolve(baseline, 'src/city/moscow/terrain.ts')).href), false) : undefined;
console.log(JSON.stringify({ seeds, before, after: run(terrain, true) }, null, 2));
