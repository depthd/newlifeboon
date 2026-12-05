import { generateDistrict, type Mode } from './district.ts';

self.onmessage = ({ data }: MessageEvent<{ mode: Mode; seed: number; signalsEnabled?: boolean }>) => {
  try {
    const start = performance.now(),
      plan = generateDistrict(data.mode, data.seed, data.signalsEnabled);
    self.postMessage({ plan, generationMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
