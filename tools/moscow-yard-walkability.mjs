import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
for (const seed of [44, 70, 152]) {
  const p = generateDistrict('micro', seed, 'inland-upland', true, 'five-storey');
  const ground = terrainSampler(p.site),
    sg = new Surfaces(ground, () => {});
  urbanGround(p, sg);
  const sample = sg.compileSampler(),
    hit = obstacles(p);
  const ox = 150,
    oz = 140,
    step = 0.5,
    nx = 349,
    nz = 275;
  const ix = (x, z) => Math.round((x - ox) / step) + nx * Math.round((z - oz) / step);
  const from = p.kirov.views.playGate,
    start = ix(from.x, from.z);
  const queue = [start],
    seen = new Uint8Array(nx * nz);
  seen[start] = 1;
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i],
      u = k % nx,
      v = Math.floor(k / nx);
    for (const [a, b] of [
      [u + 1, v],
      [u - 1, v],
      [u, v + 1],
      [u, v - 1],
    ]) {
      if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
      const j = a + nx * b;
      if (seen[j]) continue;
      const x = ox + a * step,
        z = oz + b * step,
        y = ground(x, z),
        g = sample(x, z, y);
      seen[j] = 2;
      if (!['sidewalk', 'asphalt', 'curb', 'marking'].includes(g.material) || hit({ x, z }, 0.31, y)) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  let count = 0;
  for (const house of p.buildings.filter((b) => b.blockId === 4 && b.kind === 'house')) {
    for (const e of house.entrances) {
      const x = e.at.x + e.outward.x * 0.85,
        z = e.at.z + e.outward.z * 0.85;
      assert.ok(seen[ix(x, z)] === 1, 'unreachable ' + seed + ' ' + house.id + ' ' + [x, z]);
      count++;
    }
  }
  console.log(
    seed,
    count,
    'entrance aprons reached from playground approach on continuous hard surfaces; disc 0.62 m',
  );
}
