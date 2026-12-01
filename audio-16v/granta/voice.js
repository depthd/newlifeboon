// Quarter orders span one 720-degree cycle of an even-firing four-cylinder engine.
// The seven columns were measured at firing rates 105, 115, ... 165 Hz.
const size = 1024;
const mask = size - 1;
const tau = 2 * Math.PI;
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const lerp = (a, b, t) => a + t * (b - a);

function randomGenerator(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  };
}

// A closed throttle strongly reduces exhaust pulses; the uneven half-orders
// and mechanical whir remain. Open throttle adds energy to the higher orders.
function orderGain(order, regime) {
  const high = order / (order + 2.6);
  if (regime === 0) return 0.14 + 0.26 * high + (Number.isInteger(order) ? 0 : 0.18);
  if (regime === 1) return 0.8 - 0.37 * high;
  return 1.05 + 0.86 * high;
}

function banks(profile) {
  const random = randomGenerator(9617);
  const tables = Array.from({ length: 21 }, () => new Float32Array(size * 2));
  for (let k = 0; k < profile.amps.length; k++) {
    const order = (k + 1) / 4;
    const phase = profile.phases[k] ?? Math.PI * random();
    const spread = profile.spreads[k] * (random() < 0 ? -1 : 1);
    const partial = Float32Array.from({ length: size }, (_, i) =>
      Math.cos((tau * (k + 1) * i) / size + phase),
    );
    for (let regime = 0; regime < 3; regime++) {
      for (let bin = 0; bin < 7; bin++) {
        const amp = profile.amps[k][bin] * orderGain(order, regime);
        const table = tables[regime * 7 + bin];
        for (let i = 0; i < size; i++) {
          const v = amp * partial[i];
          table[i] += v;
          table[i + size] += v * spread;
        }
      }
    }
  }
  return tables;
}

function read(table, i, j, frac, drift) {
  const a = table[i] + drift * table[i + size];
  const b = table[j] + drift * table[j + size];
  return lerp(a, b, frac);
}

export class GrantaVoice {
  constructor(profile, rate, rpm = 3000, load = 1) {
    this.rate = rate;
    this.profile = profile;
    this.tables = banks(profile);
    this.random = randomGenerator(681293);
    this.phase = 0.07;
    this.rpm = this.targetRpm = rpm;
    this.load = this.targetLoad = load;
    this.drift = this.driftTarget = 0;
    this.driftStep = -Math.expm1(-1 / (0.03 * rate));
    this.smoothRpm = -Math.expm1(-1 / (0.043 * rate));
    this.smoothLoad = -Math.expm1(-1 / (0.068 * rate));
    this.count = 0;
    this.rotation = 0;
    this.limitGain = 1;
    const ratio = (11400 / 32) ** (1 / profile.noise.length);
    const audibleBands = profile.noise.filter((_, i) => 32 * ratio ** (i + 0.5) < rate / 2);
    this.bands = audibleBands.map((levels, i) => {
      const lo = 32 * ratio ** i;
      const hz = Math.sqrt(ratio) * lo;
      const q = Math.sqrt(ratio) / (ratio - 1);
      const w = (tau * hz) / rate;
      const alpha = Math.sin(w) / (2 * q);
      return {
        levels,
        b: alpha / (1 + alpha),
        a1: (2 * Math.cos(w)) / (1 + alpha),
        a2: (alpha - 1) / (1 + alpha),
        norm: Math.sqrt((3 * (1 + alpha)) / alpha),
        hi: hz / (hz + 800),
        y1: 0,
        y2: 0,
        x1: 0,
        x2: 0,
        gain: 0,
      };
    });
  }

  setPoint(rpm, load) {
    this.targetRpm = clamp(rpm, 800, 6500);
    this.targetLoad = clamp(load, 0, 2);
  }

  next() {
    this.rpm += this.smoothRpm * (this.targetRpm - this.rpm);
    this.load += this.smoothLoad * (this.targetLoad - this.load);
    const hz = this.rpm / 30;
    const bin = clamp((hz - 105) / 10, 0, 6);
    const left = Math.min(5, Math.floor(bin)),
      blend = bin - left;
    // At idle fuel is still supplied on a closed throttle.
    const load = Math.max(this.load, 0.62 * clamp((1550 - this.rpm) / 750, 0, 1));
    const reg = load < 1 ? 0 : 1;
    const base = reg * 7 + left;
    if (this.count++ % 96 === 0) {
      for (const band of this.bands) {
        const gains =
          load < 1 ? lerp(0.2 + 0.2 * band.hi, 0.7, load) : lerp(0.7, 1.25 + 0.46 * band.hi, load - 1);
        band.gain = band.norm * lerp(band.levels[left], band.levels[left + 1], blend) * gains;
      }
    }
    this.drift += this.driftStep * (this.driftTarget - this.drift);
    const idle = clamp((1500 - this.rpm) / 700, 0, 1);
    this.phase += (hz + this.profile.jitter_hz * (1 + 1.6 * idle) * this.drift) / (4 * this.rate);
    if (this.phase >= 1) {
      this.phase -= 1;
      this.rotation++;
      this.driftTarget = this.random() * 1.7;
    }
    const p = this.phase * size,
      i = p | 0,
      j = (i + 1) & mask,
      frac = p - i;
    const tables = this.tables,
      drift = this.drift;
    const a = lerp(read(tables[base], i, j, frac, drift), read(tables[base + 1], i, j, frac, drift), blend);
    const b = lerp(
      read(tables[base + 7], i, j, frac, drift),
      read(tables[base + 8], i, j, frac, drift),
      blend,
    );
    const rasppos = this.phase * 64 - 0.5;
    const raspi = Math.floor(rasppos);
    const rasp = lerp(this.profile.rasp[raspi & 15], this.profile.rasp[(raspi + 1) & 15], rasppos - raspi);
    let hiss = 0;
    for (const band of this.bands) {
      const x = this.random();
      const y = band.b * (x - band.x2) + band.a1 * band.y1 + band.a2 * band.y2;
      band.x2 = band.x1;
      band.x1 = x;
      band.y2 = band.y1;
      band.y1 = y;
      hiss += y * band.gain;
    }
    const cut = this.rpm > 6390 && load > 1.3 && this.rotation % 4 === 3;
    this.limitGain += Math.min(1, 8 * this.smoothLoad) * ((cut ? 0.16 : 1) - this.limitGain);
    const extrapolatedGain = clamp((hz / 105) ** 0.32, 0.56, 1);
    return (
      0.69 *
      Math.tanh(
        (lerp(a, b, load - reg) * this.limitGain + hiss * lerp(1, rasp, 0.65)) * extrapolatedGain * 1.35,
      )
    );
  }
}

// Seconds, RPM, load. Gear and lift transitions are operating-point commands, not sound clips.
const path = [
  [0, 850, 0.55],
  [1, 850, 0.55],
  [1.32, 1130, 1.75],
  [2.55, 2910, 2],
  [4.1, 5100, 2],
  [4.22, 5000, 0.05],
  [4.54, 3200, 0.12],
  [4.74, 3250, 1.85],
  [6.8, 4900, 2],
  [7.05, 4850, 0],
  [8.4, 3230, 0],
  [9.65, 1860, 0.1],
  [10.7, 850, 0.55],
  [11.4, 850, 0.55],
];
export const scenarioDuration = path.at(-1)[0];
export function scenario(t) {
  let index = 1;
  while (index < path.length - 1 && t > path[index][0]) index++;
  const a = path[index - 1],
    b = path[index];
  const s = clamp((t - a[0]) / (b[0] - a[0]), 0, 1);
  const v = s * s * (3 - 2 * s);
  return [lerp(a[1], b[1], v), lerp(a[2], b[2], v)];
}
