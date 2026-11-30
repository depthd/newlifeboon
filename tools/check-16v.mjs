import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeRecording, recordingUrl, RecordedEngine } from '../audio-16v/recorded-engine.js';
import { renderStreet, streetBuild, wav } from '../audio-16v/street.js';
import { Motor } from '../audio-16v/motor.js';
import { engine, buildExhaust, voices } from '../audio-16v/profile.js';

const cruise = { rpm: 2400, load: 0.55, throttle: 0.6, combustion: true };
function render(geometry, build = engine, rate = 24000) {
  const motor = new Motor(rate, build, geometry, voices.a);
  motor.setOperatingPoint(cruise);
  for (let i = 0; i < rate; i++) motor.next();
  const before = motor.events;
  const samples = Float32Array.from({ length: rate }, () => motor.next());
  assert(samples.every(Number.isFinite));
  assert(Math.abs(motor.events - before - (2400 * build.cylinders.length) / 120) <= 1);
  return samples;
}
// Compare wave shapes after fitting a scalar gain. Loudness alone cannot pass.
function mismatch(ref, test) {
  let xx = 0,
    xy = 0,
    yy = 0;
  for (let i = 0; i < ref.length; i++) {
    xx += ref[i] ** 2;
    yy += test[i] ** 2;
    xy += ref[i] * test[i];
  }
  return Math.sqrt(Math.max(0, 1 - xy ** 2 / (xx * yy)));
}
const baseline = render(buildExhaust());
for (const args of [['4-2-1'], ['H'], ['X'], ['4-1', 1.8], ['4-1', 1.05, 60], ['4-1', 1.05, 46, 0.1]]) {
  assert(
    mismatch(baseline, render(buildExhaust(...args))) > 0.03,
    'Inaudible routing or geometry control ' + args,
  );
}
const unchanged = buildExhaust();
for (const pipe of unchanged.pipes) [pipe.from, pipe.to] = [pipe.to, pipe.from];
assert.deepEqual(render(unchanged), baseline);
const split = buildExhaust('H');
const original = split.pipes.find((p) => p.from === 'a' && p.to === 'b');
original.to = 'join';
split.nodes.push({ id: 'join', type: 'junction' }, { id: 'sealed', type: 'cap' });
split.pipes.push(
  { ...original, from: 'join', to: 'b' },
  { ...original, from: 'join', to: 'sealed', lengthM: 0.37 },
);
render(split, engine, 44100);
const v8 = structuredClone(engine),
  twin = buildExhaust('X');
v8.banks.push({ id: 'second', angleDeg: 90 });
for (const c of engine.cylinders) {
  const port = c.port + 'R';
  v8.cylinders.push({ ...c, port, bank: 'second' });
  twin.nodes.push({ id: port, type: 'port' });
  twin.pipes.push({ ...twin.pipes.find((p) => p.from === c.port), from: port });
}
render(twin, v8, 48000);
const broken = buildExhaust();
broken.pipes[0].to = 'missing';
assert.throws(() => render(broken), /соединения/);
console.log(
  'Checked firing rate, wave shape, reversible pipes, side branch, configurable banks and invalid topology.',
);

const recording = decodeRecording(Uint8Array.from(readFileSync(recordingUrl)).buffer);
const stock = {};
for (const [prefix, sample] of [
  ['street', null],
  ['hybrid', recording],
]) {
  const passes = [];
  for (const name of ['stock', 'pipe']) {
    const pass = renderStreet(streetBuild(name === 'pipe'), sample);
    assert(
      pass.every((x) => Number.isFinite(x) && Math.abs(x) < 0.94),
      'Street preset needs common headroom',
    );
    const file = new URL('../audio-16v/clips/' + prefix + '-' + name + '.wav', import.meta.url);
    assert.deepEqual(
      Buffer.from(wav(pass)),
      readFileSync(file),
      'Published preview differs from the renderer',
    );
    if (name === 'stock') stock[prefix] = pass;
    passes.push(pass);
  }
  assert(mismatch(...passes) > 0.08, 'The rear silencer should change the timbre of a pass');
}
assert(mismatch(stock.street, stock.hybrid) > 0.25, 'Recorded engine must be audible beyond a gain change');
// An uneven firing order with no firing at zero, including two cylinders at the same angle.
const ramp = Float32Array.from({ length: 1024 }, (_, i) => i);
const reader = new RecordedEngine(ramp, [{ fire: 90 }, { fire: 270 }, { fire: 270 }]);
for (const [angle, position] of [
  [90, 0],
  [180, 128],
  [270, 256],
  [540, 384],
  [0, 469 + 1 / 3],
  [90, 512],
]) {
  assert(Math.abs(reader.read(angle) - position) < 0.001, 'Sample phase lost at ' + angle + ' degrees');
}
console.log('Verified four roadside previews, recorded firing cadence, exhaust changes and unclipped PCM.');
