// Render exactly the runtime DSP from control points. The reference baseline is
// a smooth four-cylinder pulse going through two fixed exhaust resonances.
import { readFileSync, writeFileSync } from 'node:fs';
import { Niva17Voice } from '../../src/audio/niva17/voice.js';

const [input, output, mode = 'profile'] = process.argv.slice(2);
const { rate, points, duration } = JSON.parse(readFileSync(input));
const block = 64;
const audio = new Float32Array(Math.round(rate * duration));
let phase = 0,
  left = 0;
function stateAt(t) {
  while (left < points.length - 2 && points[left + 1].t <= t) left++;
  const a = points[left],
    b = points[Math.min(left + 1, points.length - 1)];
  const blend = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  return {
    rpm: a.rpm + (b.rpm - a.rpm) * blend,
    throttle: a.throttle + (b.throttle - a.throttle) * blend,
    load: a.load + (b.load - a.load) * blend,
    gear: a.gear,
    fuelCut: a.fuelCut === true,
    running: true,
  };
}
const voice = new Niva17Voice(rate, stateAt(0));
const cabinMix = mode === 'cabin' ? new (await import('../../src/audio/tyres/mix.js')).TrialMix(rate) : null;
function render(out, state) {
  if (cabinMix) {
    cabinMix.setState({engine: state, wheels: [], cabin: true});
    cabinMix.render(out);
    return;
  }
  if (mode === 'profile') {
    voice.setState(state);
    voice.render(out);
    return;
  }
  const f = state.rpm / 30;
  const amps = Array.from({ length: 24 }, (_, n) => {
    const hz = (n + 1) * f;
    const resonance = 1 + 2.6 / (1 + ((hz - 190) / 85) ** 2) + 1.2 / (1 + ((hz - 750) / 250) ** 2);
    return resonance / (n + 1) ** 1.35;
  });
  for (let i = 0; i < out.length; i++) {
    phase = (phase + f / rate) % 1;
    let v = 0;
    for (let n = 0; n < amps.length; n++) v += Math.cos(2 * Math.PI * phase * (n + 1)) * amps[n];
    out[i] = 0.65 * Math.tanh(v * (0.1 + 0.08 * Math.max(0, state.load)));
  }
}
for (let n = 0; n < Math.ceil((0.25 * rate) / block); n++) render(new Float32Array(block), stateAt(0));
for (let i = 0; i < audio.length; i += block) render(audio.subarray(i, i + block), stateAt(i / rate));
writeFileSync(output, Buffer.from(audio.buffer));
