import {landform} from './terrain.ts';
import { generateDistrict, type Mode } from './district.ts';

self.onmessage = ({ data }: MessageEvent<{ mode: Mode; seed: number; landscape?: string; signalsEnabled?:boolean; kirov?:boolean | 'five-storey' }>) => {
  try {
    const start = performance.now(),
      plan = generateDistrict(data.mode, data.seed,landform(data.landscape??null),data.signalsEnabled,data.kirov);
    self.postMessage({ plan, generationMs: performance.now() - start });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
