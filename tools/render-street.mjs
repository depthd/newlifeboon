import { readFileSync, writeFileSync } from 'node:fs';
import { renderStreet, streetBuild, wav } from '../audio-16v/street.js';

import { decodeRecording, recordingUrl } from '../audio-16v/recorded-engine.js';

const recording = decodeRecording(Uint8Array.from(readFileSync(recordingUrl)).buffer);
for (const name of ['stock', 'pipe']) {
  const build = streetBuild(name === 'pipe');
  for (const [prefix, sample] of [
    ['street', null],
    ['hybrid', recording],
  ]) {
    const audio = renderStreet(build, sample);
    const path = new URL('../audio-16v/clips/' + prefix + '-' + name + '.wav', import.meta.url);
    writeFileSync(path, Buffer.from(wav(audio)));
  }
}
