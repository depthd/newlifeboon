// The asset stores consecutive, phase-aligned ignition intervals, 256 PCM samples each.
// Advance by firings rather than elapsed time; an uneven firing order stretches each
// interval individually. Simultaneous ignitions share an interval in the body recording.
const width = 256;
export const recordingUrl = new URL('./elantra-cruise.pcm', import.meta.url);

export function decodeRecording(bytes) {
  if (!bytes.byteLength || bytes.byteLength % (width * 2 * 4))
    throw new Error('Повреждена запись двигателя.');
  return Float32Array.from(new Int16Array(bytes), (value) => value / 32768);
}

export class RecordedEngine {
  constructor(samples, cylinders) {
    this.samples = samples;
    this.starts = [...new Set(cylinders.map((c) => c.fire))].sort((a, b) => a - b);
    this.cycle = 0;
    this.previousAngle = -1;
  }

  read(angle) {
    if (angle < this.previousAngle) this.cycle += this.starts.length;
    this.previousAngle = angle;
    const next = this.starts.findIndex((start) => start > angle);
    const last = this.starts.length - 1;
    const segment = next > 0 ? next - 1 : last;
    const start = this.starts[segment];
    const end = segment === last ? this.starts[0] + 720 : this.starts[next];
    const beforeFirst = next === 0;
    const part = (angle + (beforeFirst ? 720 : 0) - start) / (end - start);
    const period = this.cycle + segment - (beforeFirst ? this.starts.length : 0);
    const size = this.samples.length;
    const cursor = ((((period * width) % size) + size) % size) + part * width;
    const i = Math.floor(cursor);
    const a = this.samples[i % size],
      b = this.samples[(i + 1) % size];
    return a + (cursor - i) * (b - a);
  }
}
