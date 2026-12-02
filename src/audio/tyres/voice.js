import { mudSliding } from '../../car/tread-motion.ts';
// Four contact patches drive three continuously crossfaded sound sources.
// One wheel is the unit of load, contact and material, including split surfaces.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (lo, hi, x) => {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
const finite = (x) => (Number.isFinite(x) ? x : 0);
const TAU = Math.PI * 2;
const bounded = (x) => x / (1 + x);
const surfaces = {
  asphalt: [1, 0, 0],
  marking: [1, 0, 0],
  concrete: [0.88, 0, 0],
  rock: [0.45, 0.14, 0],
  gravel: [0, 1, 0],
  dirt: [0, 0.48, 0.12],
  grass: [0, 0.12, 0.19],
  mud: [0, 0, 1],
  snow: [0, 0.16, 0],
};

function resonator(rate, hz, q) {
  const w = (TAU * hz) / rate,
    alpha = Math.sin(w) / (2 * q);
  return {
    a: (2 * Math.cos(w)) / (1 + alpha),
    b: (alpha - 1) / (1 + alpha),
    gain: alpha / (1 + alpha),
    y: 0,
    z: 0,
  };
}
function ring(r, input) {
  const y = r.a * r.y + r.b * r.z + r.gain * input;
  r.z = r.y;
  r.y = y;
  return y;
}
function patch(rate, index) {
  return {
    seed: (0x1234adf + index * 4261877) | 0,
    level: [0, 0, 0, 0],
    target: [0, 0, 0, 0],
    squeak: resonator(rate, 920 + 53 * index, 6.2),
    rasp: resonator(rate, 1640 + 67 * index, 4.4),
    stone: resonator(rate, 2300 + 101 * index, 2.1),
    wet: resonator(rate, 380 + 21 * index, 1.35),
    low: 0,
    mid: 0,
    oldNoise: 0,
    particle: 0,
    splash: 0,
    slide: 0,
    hz: 960,
    gravelRate: 0,
    mudRate: 0,
  };
}
export class TyreVoice {
  constructor(rate) {
    this.rate = rate;
    this.wheels = Array.from({ length: 4 }, (_, i) => patch(rate, i));
    this.attack = -Math.expm1(-1 / (0.045 * rate));
    this.release = -Math.expm1(-1 / (0.057 * rate));
    this.lowK = -Math.expm1((-TAU * 240) / rate);
    this.midK = -Math.expm1((-TAU * 2150) / rate);
    this.stoneDecay = Math.exp(-1 / (0.0042 * rate));
    this.mudDecay = Math.exp(-1 / (0.023 * rate));
  }
  setState(wheels, staticLoad = 3200) {
    for (let i = 0; i < 4; i++) {
      const w = wheels?.[i],
        p = this.wheels[i];
      if (!w?.down || !(w.load > 0)) {
        p.target.fill(0);
        continue;
      }
      const weights = surfaces[w.material] || [0, 0.16, 0];
      const along = finite(w.along),
        across = finite(w.across);
      const tread = finite(w.spin) * finite(w.radius);
      const roll = Math.hypot(along, across);
      const rel = Math.hypot(tread - along, across);
      const motion = bounded(roll / 6);
      const load = Math.sqrt(clamp(w.load / Math.max(1, staticLoad), 0, 2.5));
      const use = clamp(finite(w.use), 0, 4);
      const scrub = smooth(0.42, 1.48, use) * bounded((rel + roll * Math.min(1, use) * 0.12) / 1.45);
      const churn = mudSliding(finite(w.spin), finite(w.radius), along, across);
      const depth = clamp(finite(w.soilDepth), 0, 0.22);
      const water = smooth(0, 0.2, finite(w.waterDepth));
      p.target[0] = weights[0] * load * motion * 0.044; // ordinary rolling noise
      p.target[1] = weights[0] * load * scrub * 0.3;
      p.target[2] = weights[1] * load * (motion * 0.27 + bounded(rel / 4) * 0.31);
      p.target[3] =
        load *
        (weights[2] * (motion * 0.056 + bounded(churn / 4) * (0.21 + depth * 0.45)) +
          water * (0.17 * motion + 0.12 * bounded(rel / 4)));
      p.gravelRate = (12 + 3.1 * roll + 4 * Math.min(rel, 20)) / this.rate;
      p.mudRate = (5 + 1.4 * roll + 3.3 * Math.min(churn, 25)) / this.rate;
      p.slide = scrub;
      p.hz = 765 + i * 47 + 310 * scrub + 75 * bounded(rel / 8);
    }
  }
  render(out) {
    out.fill(0);
    for (const p of this.wheels) {
      if (p.target.every((x) => x === 0) && p.level.every((x) => x < 1e-6)) continue;
      const w = (TAU * p.hz) / this.rate,
        alpha = Math.sin(w) / (2 * (4 + 7 * p.slide));
      p.squeak.a = (2 * Math.cos(w)) / (1 + alpha);
      p.squeak.b = (alpha - 1) / (1 + alpha);
      p.squeak.gain = alpha / (1 + alpha);
      const g = p.level,
        target = p.target;
      for (let n = 0; n < out.length; n++) {
        for (let j = 0; j < 4; j++)
          g[j] += (target[j] - g[j]) * (target[j] > g[j] ? this.attack : this.release);
        let seed = p.seed;
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        p.seed = seed;
        const u = (seed >>> 0) / 4294967296,
          noise = 2 * u - 1;
        p.low += this.lowK * (noise - p.low);
        p.mid += this.midK * (noise - p.mid);
        const band = p.mid - p.low,
          delta = noise - p.oldNoise;
        p.oldNoise = noise;
        const rubber = ring(p.squeak, delta) + 0.55 * ring(p.rasp, delta);
        // Excite many unstable friction modes with noise, avoiding a sustained musical oscillator.
        const rough = band * 0.25 + rubber * 3.3;
        if (u < p.gravelRate) p.particle = 0.38 + (0.62 * u) / p.gravelRate;
        if (1 - u < p.mudRate) p.splash = 0.5 + (0.5 * (1 - u)) / p.mudRate;
        const hit = p.particle;
        p.particle *= this.stoneDecay;
        p.splash *= this.mudDecay;
        const grit = band * 0.23 + hit * (0.5 * band + 0.22 * delta) + 2.4 * ring(p.stone, hit * delta);
        const mud = p.low * 0.28 + p.splash * (band * 0.26 + 1.7 * ring(p.wet, noise - p.low));
        out[n] += g[0] * band + g[1] * rough + g[2] * grit + g[3] * mud;
      }
    }
  }
}
