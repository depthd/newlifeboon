import { GrantaVoice, scenario, scenarioDuration } from './voice.js';

class GrantaProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { profile, rpm, load } = options.processorOptions;
    this.voice = new GrantaVoice(profile, sampleRate, rpm, load);
    this.elapsed = 0;
    this.auto = false;
    this.frames = 0;
    this.port.onmessage = ({ data }) => {
      this.auto = data.type === 'run';
      if (this.auto) this.elapsed = 0;
      else this.voice.setPoint(data.rpm, data.load);
    };
  }
  process(_, outputs) {
    const channel = outputs[0][0];
    if (this.auto) {
      this.voice.setPoint(...scenario(this.elapsed));
      this.elapsed += channel.length / sampleRate;
      if (this.elapsed >= scenarioDuration) {
        this.auto = false;
        this.port.postMessage({ type: 'end' });
      } else if (this.frames % 20 === 0) {
        this.port.postMessage({
          type: 'rpm',
          rpm: Math.round(this.voice.rpm),
          load: this.voice.targetLoad,
        });
      }
    }
    this.frames++;
    for (let i = 0; i < channel.length; i++) channel[i] = this.voice.next();
    return true;
  }
}
registerProcessor('granta-synth', GrantaProcessor);
