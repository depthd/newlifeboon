import { TrialMix } from './mix.js';
class TrialSound extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mix = new TrialMix(sampleRate);
    this.disposed = false;
    this.port.onmessage = ({ data }) => {
      if (data === null) this.disposed = true;
      else this.mix.setState(data);
    };
  }
  process(_, outputs) {
    if (this.disposed) return false;
    if (outputs[0]?.[0]) this.mix.render(outputs[0][0]);
    return true;
  }
}
registerProcessor('trial-vehicle-sound', TrialSound);
