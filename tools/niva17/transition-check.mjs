// Measure rendered pressure changes at fixed RPM. Units and thresholds are independent of the voice internals.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = process.argv[2] ?? fileURLToPath(new URL('../../', import.meta.url));
const mod = (file) => import(pathToFileURL(resolve(root, file)));
const { Niva17Voice } = await mod('src/audio/niva17/voice.js');
const { TrialMix } = await mod('src/audio/tyres/mix.js');
const sampleRate = 48000;
const state = (load, throttle) => ({ rpm: 2400, gear: 2, load, throttle });
const light = state(0.13, 0.15),
  pull = state(0.83, 0.78),
  lift = state(-0.5, 0);
function fill(voice, out) {
  for (let i = 0; i < out.length; i += 128) voice.render(out.subarray(i, i + 128));
}
function change(from, to) {
  const voice = new Niva17Voice(sampleRate, from);
  fill(voice, new Float32Array(sampleRate));
  voice.setState(to);
  const x = new Float32Array(sampleRate / 2);
  fill(voice, x);
  return x;
}
function db(x, start = 0, size = x.length) {
  let energy = 0;
  for (let i = start; i < start + size; i++) energy += x[i] * x[i];
  return 10 * Math.log10(Math.max(1e-14, energy / size));
}
function edge(from, to) {
  const steadyFrom = change(from, from),
    steadyTo = change(to, to),
    step = change(from, to);
  const window = sampleRate * 0.025,
    hop = sampleRate * 0.005;
  let t10 = null,
    t90 = null;
  for (let i = 0; i + window <= step.length; i += hop) {
    // All three voices have the same seed, phase and RPM. Endpoints share the noise sequence.
    const a = db(steadyFrom, i, window),
      b = db(steadyTo, i, window);
    const fraction = (db(step, i, window) - a) / (b - a),
      ms = ((i + window / 2) * 1000) / sampleRate;
    if (t10 === null && fraction >= 0.1) t10 = ms;
    if (t90 === null && fraction >= 0.9) t90 = ms;
  }
  assert(t10 !== null && t90 !== null && t10 <= t90);
  return { t10_ms: t10, t90_ms: t90, steady_delta_db: +(db(steadyTo) - db(steadyFrom)).toFixed(3) };
}
function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b),
    p = (sorted.length - 1) * fraction,
    i = Math.floor(p);
  return sorted[i] + (p - i) * (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]);
}
const idleSpreads = [];
for (let seed = 1; seed <= 12; seed++) {
  const rate = 16000,
    mix = new TrialMix(rate);
  mix.engine = new Niva17Voice(rate, { rpm: 850, running: false }, seed);
  mix.setState({
    engine: { rpm: 850, load: 0.04, throttle: 0.03, gear: 0, running: true },
    wheels: [],
    cabin: true,
  });
  fill(mix, new Float32Array(rate / 4));
  const idle = new Float32Array(rate * 1.2);
  fill(mix, idle);
  const windows = Array.from({ length: 12 }, (_, i) => db(idle, i * 1600, 1600));
  idleSpreads.push(percentile(windows, 0.9) - percentile(windows, 0.1));
}
const positive = state(0.00001, 0),
  negative = state(-0.00001, 0);
const signedEdge = Math.abs(db(change(positive, positive)) - db(change(negative, negative)));
const rpmLevel = (rpm) => {
  const s = { ...light, rpm };
  return db(change(s, s));
};
const stats = {
  signed_load_zero_delta_db: +signedEdge.toFixed(5),
  idle_p90p10_12_seeds_db: [0.1, 0.5, 0.9].map((p) => +percentile(idleSpreads, p).toFixed(3)),
  steady_900_to_2700_db: +(rpmLevel(2700) - rpmLevel(900)).toFixed(3),
  pickup: edge(light, pull),
  lift: edge(pull, lift),
  cut: edge(lift, { ...lift, fuelCut: true }),
};
if (!process.argv[2]) {
  assert(signedEdge < 0.03, 'no discontinuity at zero signed torque');
  assert(stats.steady_900_to_2700_db > 0);
  assert(stats.pickup.t90_ms > stats.pickup.t10_ms && stats.lift.t90_ms > stats.lift.t10_ms);
}
console.log(JSON.stringify(stats, null, 2));
