import { Niva17Voice } from '../niva17/voice.js';
import { TyreVoice } from './voice.js';

// Exposes the same dry stems to the reviewer that feed the game mix.
export class TrialMix {
  constructor(rate) {
    this.engine = new Niva17Voice(rate, { rpm: 850, running: false });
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
    this.engine.setState(s.engine ?? { rpm: 0, running: false });
    if (s.engine && s.engine.running !== false) this.engineOn = true;
    this.tyres.setState(s.wheels, s.staticLoad);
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
    this.tyres.render(t);
    for (let i = 0; i < out.length; i++) {
      this.cabin += this.cabinStep * (this.targetCabin - this.cabin);
      this.engineLow += this.engineK * (e[i] - this.engineLow);
      this.tyreLow += this.tyreK * (t[i] - this.tyreLow);
      const motor = 0.74 * (e[i] + this.cabin * (0.55 * this.engineLow - 0.73 * e[i]));
      const wheel = 0.8 * (t[i] + this.cabin * (0.63 * this.tyreLow - 0.83 * t[i]));
      if (engineStem) engineStem[i] = motor;
      if (tyreStem) tyreStem[i] = wheel;
      out[i] = Math.max(-0.99, Math.min(0.99, motor + wheel));
    }
  }
}
