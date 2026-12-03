const tau = 2 * Math.PI;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const bounded = (x, fallback, lo, hi) => Number.isFinite(x) ? clamp(x, lo, hi) : fallback;
const smooth = (seconds, rate) => -Math.expm1(-1 / (seconds * rate));

// Unity-gain bandpass at resonance. Fixed pipe dimensions keep the formants
// in place while the frequency of the exhaust pulses follows the crankshaft.
class Resonance {
  constructor(hz, q, rate) {
    const w = tau * hz / rate;
    const alpha = Math.sin(w) / (2 * q);
    this.gain = alpha / (1 + alpha);
    this.a = 2 * Math.cos(w) / (1 + alpha);
    this.b = (alpha - 1) / (1 + alpha);
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  step(x) {
    const y = this.gain * (x - this.x2) + this.a * this.y1 + this.b * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class Outlet {
  constructor([bodyHz, edgeHz], rate) {
    this.body = new Resonance(bodyHz, 0.92, rate);
    this.edge = new Resonance(edgeHz, 1.35, rate);
    this.age = 720;
    this.strength = 1;
  }
  step(degrees, width, edgeGain) {
    this.age += degrees;
    const u = Math.min(1, this.age / width);
    // Finite blowdown followed by a slower return to ambient pressure.
    const pulse = this.strength * 6.75 * u * (1 - u) ** 2;
    return 0.35 * pulse + 1.25 * this.body.step(pulse) + edgeGain * this.edge.step(pulse);
  }
}

// Dry mono motor. RPM is authoritative even in neutral or reverse.
// Load, pedal and interrupted delivery shape the sound independently of RPM.
export class FleetVoice {
  constructor(rate, profile, rpm) {
    this.rate = rate;
    this.profile = profile;
    this.outlets = profile.outlets.map((formants) => new Outlet(formants, rate));
    this.cabinMode = profile.cabinNotchHz ? new Resonance(profile.cabinNotchHz, 2.8, rate) : null;
    this.intake = new Resonance(profile.intakeHz, 0.85, rate);
    this.valves = new Resonance(2300, 1.28, rate);
    this.state = { rpm: bounded(rpm, 800, 0, 10000), running: false, drive: 0, drag: 0, fuel: 1, cabin: 0 };
    this.rpm = this.state.rpm;
    this.level = this.charge = this.drag = this.fuel = this.inside = 0;
    this.dc = 0;
    this.ignition = 0;
    this.toIgnition = this.age = 0;
    this.variation = 0;
    this.seed = 214031;
    this.rpmStep = smooth(0.018, rate);
    this.levelStep = smooth(0.012, rate);
    this.fill = smooth(0.048, rate);
    this.drain = smooth(0.072, rate);
    this.cutStep = smooth(0.006, rate);
    this.cabinStep = smooth(0.06, rate);
    this.dcStep = -Math.expm1(-tau * 19 / rate);
    this.noiseGain = Math.sqrt(rate / 48000);
  }

  setState(s, cabin = false) {
    const state = this.state;
    state.rpm = bounded(s.rpm, state.rpm, 0, 10000);
    const pedal = bounded(s.throttle, 0, 0, 1);
    const load = bounded(s.load, pedal, -1, 1);
    const inGear = Number.isFinite(s.gear) && s.gear !== 0;
    const shifting = s.shifting === true;
    state.running = s.running !== false && state.rpm >= 80;
    state.drive = shifting ? 0 : 0.76 * Math.max(0, load) + 0.24 * pedal;
    state.drag = inGear ? Math.min(1, Math.max(0, -load) * 2.5) : 0;
    state.fuel = s.fuelCut ? 0 : shifting ? 0.13 : 1;
    state.cabin = cabin ? 1 : 0;
  }

  render(out) {
    const p = this.profile, s = this.state;
    const near = this.outlets[0], far = this.outlets[1];
    const idleRoughness = clamp((1450 - this.rpm) / 650, 0, 1);
    const chargeStep = s.drive > this.charge ? this.fill : this.drain;
    for (let i = 0; i < out.length; i++) {
      this.rpm += this.rpmStep * (s.rpm - this.rpm);
      this.level += this.levelStep * ((s.running ? 1 : 0) - this.level);
      this.charge += chargeStep * (s.drive - this.charge);
      this.fuel += this.cutStep * (s.fuel - this.fuel);
      this.drag += this.drain * (s.drag - this.drag);
      let seed = this.seed;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      this.seed = seed;
      const random = (seed >>> 0) / 2147483648 - 1;
      const noise = random * this.noiseGain;
      const degrees = 6 * this.rpm / this.rate * (1 + idleRoughness * 0.006 * this.variation);
      this.toIgnition -= degrees;
      this.age += degrees;
      if (this.toIgnition <= 0) {
        const outlet = far && (this.ignition % 2) ? far : near;
        // Carry the fractional sample into the new event and the next interval.
        this.age = -this.toIgnition;
        outlet.age = this.age - degrees;
        this.variation = random;
        outlet.strength = p.cylinderGain[this.ignition] * (1 + random * (0.025 + 0.075 * idleRoughness));
        this.toIgnition += p.spacing[this.ignition];
        this.ignition = (this.ignition + 1) % p.spacing.length;
      }

      const width = p.softWidth + (p.hardWidth - p.softWidth) * this.charge;
      const edge = p.upperGain * (0.38 + this.charge);
      let pipe = near.step(degrees, width, edge);
      this.inside += this.cabinStep * (s.cabin - this.inside);
      if (far) {
        // Driver-side pipe predominates in the cabin; both sides reach the street.
        pipe += (0.70 - 0.40 * this.inside) * far.step(degrees, width, edge);
      }
      const pulsePressure = this.fuel * (0.21 + 0.65 * this.charge) * (1 - 0.62 * this.drag);
      const valveWindow = Math.max(0, 1 - this.age / 32);
      const tick = this.valves.step(noise * valveWindow) * p.mechanical;
      const intake = this.intake.step(noise) * (0.035 + 0.23 * this.charge) * (0.48 + valveWindow);
      let motor = pipe * (pulsePressure + 0.045 + 0.024 * this.drag) + tick + intake;
      if (this.cabinMode) motor -= 0.78 * this.inside * this.cabinMode.step(motor);
      this.dc += this.dcStep * (motor - this.dc);
      const speedGain = Math.sqrt(clamp(this.rpm, 600, 6500) / 2400);
      const v = (motor - this.dc) * this.level * speedGain * p.outputGain;
      out[i] = 0.90 * Math.tanh(v / 0.90);
    }
  }
}
