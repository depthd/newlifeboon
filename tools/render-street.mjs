import { writeFileSync } from 'node:fs';
import { renderStreet, streetBuild, wav } from '../audio-16v/street.js';

for (const name of ['stock', 'pipe']) {
  const audio = renderStreet(streetBuild(name === 'pipe'));
  const path = new URL('../audio-16v/clips/street-' + name + '.wav', import.meta.url);
  writeFileSync(path, Buffer.from(wav(audio)));
}
