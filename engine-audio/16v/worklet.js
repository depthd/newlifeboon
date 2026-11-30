import { Motor } from './motor.js';
import { voices } from './profile.js';

class ExhaustAudition extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.texture = options.processorOptions.texture;
    this.motor = null;
    this.previous = null;
    this.fade = 0;
    this.port.onmessage = ({ data }) => {
      try {
        if (data.type === 'build') {
          const next = new Motor(
            sampleRate,
            data.engine,
            data.exhaust,
            voices[data.voice],
            this.texture,
          );
          next.setOperatingPoint(data.point);
          if (this.motor) {
            next.phase = this.motor.phase;
            next.rpm = this.motor.rpm;
          }
          this.previous = this.motor;
          this.motor = next;
          this.fade = 0;
          this.port.postMessage({ type: 'ready', id: data.id });
        } else if (data.type === 'point' && this.motor) this.motor.setOperatingPoint(data.point);
      } catch (e) {
        this.port.postMessage({ type: 'error', message: e.message, id: data.id });
      }
    };
  }
  process(_, outputs) {
    const out = outputs[0][0];
    if (!this.motor) return true;
    for (let i = 0; i < out.length; i++) {
      let x = this.motor.next();
      if (this.fade < 1) {
        x = this.fade * x + (1 - this.fade) * (this.previous?.next() ?? 0);
        this.fade = Math.min(1, this.fade + 1 / (sampleRate * 0.06));
      } else this.previous = null;
      out[i] = 0.88 * Math.tanh(2.7 * x);
    }
    return true;
  }
}
registerProcessor('configurable-engine-audition', ExhaustAudition);
