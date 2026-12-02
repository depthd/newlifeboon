import { TrialMix } from './mix.js';
class TrialSound extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mix = new TrialMix(sampleRate);
    this.port.onmessage = ({ data }) => this.mix.setState(data);
  }
  process(_, outputs) {
    if (outputs[0]?.[0]) this.mix.render(outputs[0][0]);
    return true;
  }
}
registerProcessor('trial-vehicle-sound', TrialSound);
