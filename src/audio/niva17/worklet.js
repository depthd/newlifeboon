import { Niva17Voice } from './voice.js';

class Niva17Processor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.voice = new Niva17Voice(sampleRate, options.processorOptions?.state);
    this.port.onmessage = ({ data }) => this.voice.setState(data);
  }
  process(_, outputs) {
    if (outputs[0]?.[0]) this.voice.render(outputs[0][0]);
    return true;
  }
}
registerProcessor('niva-legend-17', Niva17Processor);
