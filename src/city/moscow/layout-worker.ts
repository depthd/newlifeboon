import { generateDistrict, type Mode } from './district.ts';

self.onmessage = ({ data }: MessageEvent<{ mode: Mode; seed: number }>) => {
  try {
    const start = performance.now(),
      plan = generateDistrict(data.mode, data.seed);
    self.postMessage({ plan, generationMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
