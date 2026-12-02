// Exercise the published external audio consumer against this worktree using Node 24.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCar, step } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import { createMudField, terrainContact } from '../src/trial/mud.ts';

const root = resolve(import.meta.dirname, '..');
const revision = process.argv[2] ?? 'cc5f03bd66c95bd6a38330a23da5fdb773ccc255';
const dir = mkdtempSync(join(tmpdir(), 'niva-audio-contract-'));
try {
  cpSync(join(root, 'src/car'), join(dir, 'src/car'), { recursive: true });
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  mkdirSync(join(dir, 'src/audio/tyres'), { recursive: true });
  for (const path of ['src/audio/tyres/frame.ts', 'src/car/tread-motion.ts']) {
    writeFileSync(join(dir, path), execFileSync('git', ['show', revision + ':' + path], { cwd: root }));
  }
  const patch = join(root, 'docs/integration/niva-tyre-audio.patch');
  execFileSync('git', ['apply', '--check', patch], { cwd: dir });
  execFileSync('git', ['apply', patch], { cwd: dir });
  const { vehicleSoundFrame } = await import(pathToFileURL(join(dir, 'src/audio/tyres/frame.ts')).href);
  const p = NIVA,
    field = createMudField('water-rock', 0.18),
    car = createCar(p, 47, -5.5, 0);
  const input = {
    throttle: 0,
    brake: 0,
    steer: 0,
    neutral: true,
    handbrake: false,
    assist: false,
    autoReverse: false,
  };
  for (let i = 0; i < 600; i++) step(car, p, p.шина, field.sample, input, 1 / 600);
  car.vx = 2.2;
  car.vz = 0.3;
  for (const w of car.wheels) w.spin = 11;
  step(car, p, p.шина, field.sample, input, 1 / 600);
  const terrain = car.wheels.map((w) => terrainContact(field, car, w));
  for (const sampled of [undefined, terrain]) {
    const frame = vehicleSoundFrame(car, p, true, true, sampled);
    for (const [i, s] of frame.wheels.entries()) {
      const observed = car.wheels[i].patches[0];
      assert.ok(Math.abs(s.spin * s.radius - s.along - observed.treadRelativeMps) < 1e-8);
      assert.equal(s.across, observed.lateralMps);
      assert.equal(s.load, observed.loadN);
      assert.equal(s.waterDepth, sampled?.[i].waterM);
    }
  }
  const air = (x, z) => ({ ...field.sample(x, z), present: false });
  step(car, p, p.шина, air, input, 1 / 600);
  assert.ok(vehicleSoundFrame(car, p, true, true).wheels.every((w) => !w.down && w.load === 0));
  console.log('Audio adapter matched physics with and without terrain data, and after lift-off:', revision);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
