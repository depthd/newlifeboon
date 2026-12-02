import profile from './profile.js';

const tau = 2 * Math.PI;
const tableSize = 1024;
// Estimated on the independent 1200L idle take by tools/niva17/fit-dynamics.py.
const idlePressureVariation = 0.148;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const bounds = (value, fallback, lo, hi) => (Number.isFinite(value) ? clamp(value, lo, hi) : fallback);

function rng(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
}

function makeTables() {
  const rand = rng(21214);
  const phase = profile.phase.map((p) => p ?? rand() * Math.PI);
  return profile.knots.map((knot) => {
    // Smooth bipolar load filter. The measured profile is the middle position.
    const soft = new Float32Array(tableSize + 1);
    const hard = new Float32Array(tableSize + 1);
    for (let k = 0; k < phase.length; k++) {
      const order = (k + 1) / 2;
      const tilt = order / (order + 3);
      for (let i = 0; i < tableSize; i++) {
        const sample = knot.orders[k] * Math.cos((tau * (k + 1) * i) / tableSize + phase[k]);
        soft[i] += sample * (1 - 0.6 * tilt);
        hard[i] += sample * (1 + 0.65 * tilt);
      }
    }
    soft[tableSize] = soft[0];
    hard[tableSize] = hard[0];
    return { soft, hard };
  });
}
const tables = makeTables();
const initial = { rpm: 850, throttle: 0, load: 0, gear: 0, fuelCut: false, running: true };

// Mono, near-source motor/exhaust. Pose, distance and Doppler belong to the game mixer.
export class Niva17Voice {
  constructor(sampleRate, state = initial, seed = 19317) {
    if (!Number.isFinite(sampleRate) || sampleRate < 12000) throw Error('Unsupported sample rate');
    this.rate = sampleRate;
    this.random = rng(seed);
    this.pressureRandom = rng(seed ^ 0x46be57);
    this.state = { ...initial };
    this.setState(state);
    this.rpm = this.state.rpm;
    this.charge = 0;
    this.fuel = 1;
    this.drag = 0;
    this.pressure = this.nextPressure = 0;
    this.fillStep = -Math.expm1(-1 / (0.065 * sampleRate));
    this.drainStep = -Math.expm1(-1 / (0.095 * sampleRate));
    this.pressureStep = -Math.expm1(-1 / (0.032 * sampleRate));
    this.level = 0;
    this.phase = 0;
    this.wander = this.nextWander = 0;
    this.rpmStep = -Math.expm1(-1 / (0.016 * sampleRate));
    this.envelopeStep = -Math.expm1(-1 / (0.024 * sampleRate));
    this.bands = [];
    for (let k = 0; k < profile.bandEdges.length - 1; k++) {
      const lo = profile.bandEdges[k],
        hi = profile.bandEdges[k + 1];
      const center = Math.sqrt(lo * hi);
      if (center >= sampleRate * 0.47) break;
      const w = (tau * center) / sampleRate;
      const alpha = (0.5 * Math.sin(w) * (hi - lo)) / center;
      this.bands.push({
        b: alpha / (1 + alpha),
        a1: (2 * Math.cos(w)) / (1 + alpha),
        a2: (alpha - 1) / (1 + alpha),
        norm: Math.sqrt((3 * (1 + alpha)) / alpha),
        x1: 0,
        x2: 0,
        y1: 0,
        y2: 0,
        gain: 0,
      });
    }
  }

  setState(s) {
    const old = this.state;
    old.rpm = bounds(s.rpm, old.rpm, 0, 8000);
    old.throttle = bounds(s.throttle, old.throttle, 0, 1);
    // Negative load is engine braking. An omitted measured load uses the pedal as a proxy.
    old.load = bounds(s.load, old.throttle, -1, 1);
    old.gear = Math.round(bounds(s.gear, old.gear, -1, 5));
    old.fuelCut = s.fuelCut === true;
    old.running = s.running !== false;
  }

  render(out) {
    const state = this.state;
    const hz = this.rpm / 30;
    const keys = profile.firingHz;
    let left = 0;
    while (left < keys.length - 2 && hz > keys[left + 1]) left++;
    const blend = clamp((hz - keys[left]) / (keys[left + 1] - keys[left]), 0, 1);
    const a = tables[left],
      b = tables[left + 1];
    const idle = clamp((1550 - this.rpm) / 550, 0, 1);
    const pressureDepth = 0.018 + (idlePressureVariation - 0.018) * idle;
    const demand = 0.7 * Math.max(0, state.load) + 0.3 * state.throttle;
    const chargeStep = demand >= this.charge ? this.fillStep : this.drainStep;
    const drag = state.gear === 0 ? 0 : Math.max(0, -state.load);
    const fuel = state.fuelCut ? 0 : 1;
    // At fixed energy per firing, mean power scales with firings/second.
    // The compressed training recording cannot set a free high-RPM gain curve.
    const level = state.running && state.rpm >= 80 ? Math.sqrt(clamp(state.rpm, 700, 4000) / 1800) : 0;
    for (let k = 0; k < this.bands.length; k++) {
      const band = this.bands[k];
      band.gain = band.norm * mix(profile.knots[left].noise[k], profile.knots[left + 1].noise[k], blend);
    }
    for (let n = 0; n < out.length; n++) {
      this.rpm += this.rpmStep * (state.rpm - this.rpm);
      this.level += this.envelopeStep * (level - this.level);
      this.charge += chargeStep * (demand - this.charge);
      this.fuel += this.envelopeStep * (fuel - this.fuel);
      this.drag += this.drainStep * (drag - this.drag);
      this.pressure += this.pressureStep * (this.nextPressure - this.pressure);
      this.wander += this.envelopeStep * (this.nextWander - this.wander);
      // One table spans two firing periods; four-cylinder four-stroke cadence is rpm / 30 Hz.
      this.phase += (this.rpm / (60 * this.rate)) * (1 + (0.003 + 0.009 * idle) * this.wander);
      if (this.phase >= 1) {
        this.phase -= 1;
        this.nextWander = this.random();
        this.nextPressure = this.pressureRandom();
      }
      const p = this.phase * tableSize,
        i = Math.floor(p),
        f = p - i;
      const soft = mix(mix(a.soft[i], a.soft[i + 1], f), mix(b.soft[i], b.soft[i + 1], f), blend);
      const hard = mix(mix(a.hard[i], a.hard[i + 1], f), mix(b.hard[i], b.hard[i + 1], f), blend);
      let noise = 0;
      for (const band of this.bands) {
        const x = this.random();
        const y = band.b * (x - band.x2) + band.a1 * band.y1 + band.a2 * band.y2;
        band.x2 = band.x1;
        band.x1 = x;
        band.y2 = band.y1;
        band.y1 = y;
        noise += y * band.gain;
      }
      const pulse = 1 + 0.26 * Math.cos(2 * tau * this.phase);
      const mechanical = 0.04 * (0.8 * soft + 0.7 * noise);
      const firing = mix(soft, hard, 0.12 + 0.8 * this.charge) + noise * pulse;
      const chargeGain = (0.11 + 0.23 * this.charge) * (1 - 0.3 * this.drag);
      const v = mechanical + this.fuel * chargeGain * (1 + pressureDepth * this.pressure) * firing;
      out[n] = 0.83 * Math.tanh((this.level * v) / 0.83);
    }
    return out;
  }
}
