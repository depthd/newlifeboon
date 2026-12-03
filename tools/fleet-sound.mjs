// Exercise the game adapter and render its actual worklet mixer in audio-sized blocks.
import assert from 'node:assert/strict';
import { createCar, PHYSICS_STEP, step } from '../src/car/car.ts';
import { LOGAN, NIVA, VIPER } from '../src/car/passport.ts';
import { vehicleSoundFrame } from '../src/audio/tyres/frame.ts';
import { TrialMix } from '../src/audio/tyres/mix.js';

const rate = 48000;
const rms = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
function render(mix, n, stem) {
  const x = new Float32Array(n);
  const out = new Float32Array(128);
  for (let i = 0; i < n; i += 128) {
    const dst = x.subarray(i, i + 128);
    if (stem === 'tyres') mix.render(out.subarray(0, dst.length), undefined, dst);
    else mix.render(dst);
  }
  return x;
}
function amplitude(x, hz, sr) {
  let a = 0, b = 0;
  for (let i = 0; i < x.length; i++) {
    const angle = 2 * Math.PI * hz * i / sr;
    a += x[i] * Math.cos(angle);
    b += x[i] * Math.sin(angle);
  }
  return 2 * Math.hypot(a, b) / x.length;
}

for (const p of [LOGAN, VIPER]) {
  const car = createCar(p, 0, 0, 0);
  const frame = () => vehicleSoundFrame(car, p, false, true);
  assert.equal(frame().model, p.ярлык);
  const pull = { ...frame(), wheels: [], engine: { rpm: 3000, load: 0.9, throttle: 0.8, gear: 2 } };
  const stationary = (engine, sr = rate, cabin = false) => {
    const mix = new TrialMix(sr);
    mix.setState({ ...pull, cabin, engine: { ...pull.engine, ...engine } });
    return render(mix, sr).subarray(sr / 2);
  };
  const a = rms(stationary({}));
  const lift = rms(stationary({ throttle: 0, load: -0.3 }));
  assert(a > 2 * lift && lift > 0.001);
  assert(a > 1.3 * rms(stationary({ load: 0.1 }))); // same pedal and RPM
  assert(rms(stationary({ throttle: 0, load: -0.3, gear: 0 })) > lift);
  assert(a > 2 * rms(stationary({ fuelCut: true })));
  assert(a > 2 * rms(stationary({ shifting: true })));
  assert(a > rms(stationary({}, rate, true)));
  assert(rms(stationary({ rpm: p.idleRpm, load: 0, throttle: 0 })) > 0.004);
  assert.equal(rms(stationary({ running: false })), 0);

  if (p === LOGAN) {
    // Cabin blip in Drom's 82 hp Access, 6:03.9–6:04.3. See docs/fleet-audio.md.
    const blip = stationary({ rpm: 3360, load: 0.23, throttle: 0.32, gear: 0 }, rate, true);
    for (const [multiple, referenceDb] of [[2, -18.6], [3, -11.9]]) {
      const ratio = amplitude(blip, 112 * multiple, rate) / amplitude(blip, 112, rate);
      assert(Math.abs(20 * Math.log10(ratio) - referenceDb) < 5);
    }
  }

  // The K7M fires twice per turn. Both the individual 2.5/turn side pipe
  // and the combined five/turn cadence must be audible on the V10.
  for (const sr of [24000, 44100, rate, 96000]) {
    for (const rpm of [1680, 3000, 4800, p.cutoffRpm]) {
      const x = stationary({ rpm }, sr);
      assert(x.every(v => Number.isFinite(v) && Math.abs(v) < 0.99));
      const order = n => amplitude(x, rpm / 60 * n, sr);
      if (p === LOGAN) {
        assert(order(2) > 0.015 && order(2) > 4 * order(2.5));
      } else {
        assert(order(2.5) > 0.015 && order(5) > 0.015);
        assert(order(2.5) > 4 * order(2));
      }
    }
  }

  // Real vehicle step and contacts on asphalt, through launch, shift and lift.
  const road = () => ({ height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' });
  const control = { throttle: 0, brake: 0, steer: 0, handbrake: false, assist: false, autoReverse: false };
  const mix = new TrialMix(rate);
  let topRpm = 0, topGear = 0, shifts = 0, inShift = false, rolling = 0;
  for (let tick = 0; tick < 14 * 60; tick++) {
    control.throttle = tick >= 60 && tick < 660 ? 1 : 0;
    for (let i = 0; i < 10; i++) step(car, p, p.шина, road, control, PHYSICS_STEP);
    const f = frame();
    const e = f.engine;
    assert.equal(e.load, car.netEngineLoad);
    assert.equal(e.throttle, car.engineThrottle);
    assert.equal(e.fuelCut, car.limiterActive);
    assert.equal(e.shifting, car.shiftLeft > 0);
    if (e.shifting && !inShift) shifts++;
    inShift = e.shifting;
    topGear = Math.max(topGear, e.gear);
    topRpm = Math.max(topRpm, e.rpm);
    mix.setState(f);
    const tyres = rms(render(mix, rate / 60, 'tyres'));
    if (tick > 100 && f.wheels.some(w => w.down && Math.abs(w.along) > 3)) {
      assert(tyres > 0);
      rolling++;
    }
  }
  assert(shifts > 0 && topGear > 1 && topRpm > 4500 && rolling > 60);
  car.transmissionNeutral = true;
  assert.equal(frame().engine.gear, 0);
  car.transmissionNeutral = false;
  car.reverse = true;
  assert.equal(frame().engine.gear, -1);
  assert.equal(vehicleSoundFrame(car, p, true, false).engine, undefined);
  console.log(p.name, { shifts, topGear, topRpm: Math.round(topRpm), pullOverLiftDb: +(20 * Math.log10(a / lift)).toFixed(1) });
}

// Change car at full load with all four tyres scrubbing. After the de-click,
// compare samples with a completely fresh instance (including tyres and cabin).
const wheel = { down: true, load: 3000, spin: 46, radius: 0.32, material: 'asphalt', use: 1.3, along: 9, across: 3 };
const active = p => ({ model: p.ярлык, wheels: Array(4).fill(wheel), staticLoad: 3000, cabin: true,
  engine: { rpm: 3600, throttle: 0.95, load: 0.8, gear: 3 } });
const silent = { wheels: [], cabin: false, staticLoad: 0 };
const mix = new TrialMix(rate);
for (const [from, to] of [[NIVA, VIPER], [VIPER, LOGAN], [LOGAN, NIVA]]) {
  mix.setState(active(from));
  const last = render(mix, 12000).at(-1);
  mix.setState(active(to));
  const fresh = new TrialMix(rate);
  fresh.setState(active(to));
  const switched = render(mix, 4096);
  assert.equal(switched[0], last);
  assert.deepEqual(switched.subarray(256), render(fresh, 4096).subarray(256));
  mix.setState(silent);
  assert(render(mix, 1024).subarray(256).every(v => v === 0));
  mix.setState(active(to));
  const resumed = render(mix, 4096);
  const restart = new TrialMix(rate);
  restart.setState(active(to));
  assert.deepEqual(resumed.subarray(256), render(restart, 4096).subarray(256));
}
const unknown = { ...active(LOGAN), model: 'unknown' };
const unsupported = new TrialMix(rate);
unsupported.setState({ ...unknown, wheels: [] });
assert.equal(rms(render(unsupported, 4096)), 0);
unsupported.setState(unknown);
assert(rms(render(unsupported, 4096)) > 0.001);
console.log('RPM orders, release, interruption, contact motion, pause and clean vehicle changes passed.');
