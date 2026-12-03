import { Niva17Voice } from '../niva17/voice.js';
import { FleetVoice } from '../fleet/voice.js';
import { k7m, viper } from '../fleet/profiles.js';
import { TyreVoice } from './voice.js';

const profiles = new Map([['логан', k7m], ['viper', viper]]);
const stopped = { rpm: 0, running: false };
function createEngine(model, rate, rpm) {
  if (model === 'niva') return new Niva17Voice(rate, { rpm: 850, running: false });
  const profile = profiles.get(model);
  return profile ? new FleetVoice(rate, profile, rpm) : undefined;
}

// Exposes the same dry stems to the reviewer that feed the game mix.
export class TrialMix {
  constructor(rate) {
    this.rate = rate;
    this.model = 'niva';
    this.engine = createEngine(this.model, rate);
    this.rampSamples = Math.ceil(0.005 * rate);
    this.remaining = 0;
    this.lastEngine = this.lastTyre = this.fromEngine = this.fromTyre = 0;
    this.tyres = new TyreVoice(rate);
    this.engineOn = false;
    this.cabin = this.targetCabin = 0;
    this.cabinStep = -Math.expm1(-1 / (0.06 * rate));
    this.tyreLow = this.engineLow = 0;
    this.tyreK = -Math.expm1((-2 * Math.PI * 1380) / rate);
    this.engineK = -Math.expm1((-2 * Math.PI * 1120) / rate);
    this.engineBlock = new Float32Array(128);
    this.tyreBlock = new Float32Array(128);
  }
  setState(s) {
    const audibleEngine = s.engine && s.engine.running !== false;
    const model = !audibleEngine && !s.wheels?.length ? null : s.model ?? 'niva';
    if (model !== this.model) {
      // A stopped/suspended context may have rendered none of its release.
      // Discard both histories; just bridge the last sample to avoid a click.
      this.model = model;
      this.fromEngine = this.lastEngine;
      this.fromTyre = this.lastTyre;
      this.remaining = this.rampSamples;
      this.engine = createEngine(model, this.rate, s.engine?.rpm);
      this.engineOn = false;
      this.tyres = model === null ? undefined : new TyreVoice(this.rate);
      this.tyreLow = this.engineLow = this.cabin = 0;
    }
    this.engine?.setState(s.engine ?? stopped, s.cabin);
    if (audibleEngine && this.engine) this.engineOn = true;
    this.tyres?.setState(s.wheels, s.staticLoad);
    this.targetCabin = s.cabin ? 1 : 0;
  }
  render(out, engineStem, tyreStem) {
    if (this.tyreBlock.length !== out.length) {
      this.tyreBlock = new Float32Array(out.length);
      this.engineBlock = new Float32Array(out.length);
    }
    const e = this.engineBlock,
      t = this.tyreBlock;
    if (this.engineOn) {
      this.engine.render(e);
      if (!this.engine.state.running && this.engine.level < 1e-6) this.engineOn = false;
    } else e.fill(0);
    if (this.tyres) this.tyres.render(t);
    else t.fill(0);
    for (let i = 0; i < out.length; i++) {
      this.cabin += this.cabinStep * (this.targetCabin - this.cabin);
      this.engineLow += this.engineK * (e[i] - this.engineLow);
      this.tyreLow += this.tyreK * (t[i] - this.tyreLow);
      let motor = 0.74 * (e[i] + this.cabin * (0.55 * this.engineLow - 0.73 * e[i]));
      let wheel = 0.8 * (t[i] + this.cabin * (0.63 * this.tyreLow - 0.83 * t[i]));
      if (this.remaining > 0) {
        const old = this.remaining-- / this.rampSamples;
        motor += old * (this.fromEngine - motor);
        wheel += old * (this.fromTyre - wheel);
      }
      this.lastEngine = motor;
      this.lastTyre = wheel;
      if (engineStem) engineStem[i] = motor;
      if (tyreStem) tyreStem[i] = wheel;
      out[i] = Math.max(-0.99, Math.min(0.99, motor + wheel));
    }
  }
}
