import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Niva17Voice } from '../../src/audio/niva17/voice.js';

const scenario = JSON.parse(readFileSync(new URL('../../review/niva17/scenario.json', import.meta.url)));
for (const rate of [16000, 24000, 44100, 48000, 96000]) {
  const voice = new Niva17Voice(rate);
  const out = new Float32Array(128);
  let peak = 0;
  for (const point of scenario.points) {
    voice.setState(point);
    for (let i = 0; i < Math.ceil((0.08 * rate) / out.length); i++) {
      voice.render(out);
      for (const sample of out) peak = Math.max(peak, Math.abs(sample));
    }
  }
  assert(peak > 0.1 && peak <= 0.831, 'finite signal in range');
  voice.setState({ rpm: 0, running: false });
  for (let i = 0; i < Math.ceil((0.5 * rate) / out.length); i++) voice.render(out);
  assert(
    out.every((x) => Math.abs(x) < 0.00001),
    'engine mutes',
  );
}
// Changing gear alone does not reset the oscillator, change its pitch or inject a fake shift.
const fixed = { rpm: 2400, throttle: 0.25, load: 0.22, gear: 2 };
const a = new Niva17Voice(48000, fixed),
  b = new Niva17Voice(48000, fixed);
const samples = () => new Float32Array(128);
for (let i = 0; i < 70; i++) assert.deepEqual(a.render(samples()), b.render(samples()));
a.setState({ ...fixed, gear: 3 });
assert.deepEqual(a.render(samples()), b.render(samples()));
function rms(state) {
  const voice = new Niva17Voice(48000, state);
  voice.render(new Float32Array(10000));
  const steady = voice.render(new Float32Array(24000));
  return Math.sqrt(steady.reduce((sum, x) => sum + x * x, 0) / steady.length);
}
assert(rms({ ...fixed, load: 0.9 }) > rms(fixed));
assert(rms(fixed) > rms({ ...fixed, load: -0.5, throttle: 0, fuelCut: true }));
// Instantiate the production processor and deliver telemetry through its actual message port.
let Processor;
globalThis.sampleRate = 48000;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = {};
  }
};
globalThis.registerProcessor = (name, cls) => {
  assert.equal(name, 'niva-legend-17');
  Processor = cls;
};
await import('../../src/audio/niva17/worklet.js');
const worklet = new Processor({ processorOptions: { state: fixed } });
worklet.port.onmessage({ data: { ...fixed, rpm: 3000 } });
assert.equal(worklet.process([], [[samples()]]), true);
assert.equal(worklet.voice.state.rpm, 3000);
console.log('Niva 1.7: sample rates, signal, stop, gear continuity, load response, worklet OK.');
