import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GrantaVoice } from '../audio-16v/granta/voice.js';

const dir = new URL('../audio-16v/granta/', import.meta.url);
const profile = JSON.parse(readFileSync(new URL('timbre.json', dir)));
const rate = 24000;
const n = 3 * rate;
const gap = Math.round(0.28 * rate);
const passes = [];
const floatInput = ['-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', '-'];
function ffmpeg(samples, args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...floatInput, ...args], {
    input: Buffer.from(samples.buffer),
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) throw Error(result.stderr.toString());
  return result.stderr.toString();
}
for (const load of [1, 2, 0]) {
  const voice = new GrantaVoice(profile, rate, 3000, load);
  for (let i = 0; i < rate / 3; i++) voice.next();
  const audio = Float32Array.from({ length: n }, (_, i) => {
    const fade = Math.min(1, i / (0.018 * rate), (n - 1 - i) / (0.035 * rate));
    return voice.next() * fade;
  });
  const result = ffmpeg(audio, ['-af', 'loudnorm=print_format=json', '-f', 'null', '-']);
  const levels = JSON.parse(result.slice(result.lastIndexOf('{'), result.lastIndexOf('}') + 1));
  passes.push({ audio, lufs: Number(levels.input_i), peak: Number(levels.input_tp) });
}
const target = Math.min(-18, ...passes.map(({ lufs, peak }) => lufs - peak - 2.5));
const output = new Float32Array(3 * n + 2 * gap);
for (const [j, { audio, lufs }] of passes.entries()) {
  const gain = 10 ** ((target - lufs) / 20);
  output.set(
    audio.map((x) => gain * x),
    j * (n + gap),
  );
}
ffmpeg(output, ['-c:a', 'libmp3lame', '-b:a', '160k', fileURLToPath(new URL('three-loads.mp3', dir))]);
console.log(
  'Native loudness (light, hill, lift):',
  passes.map((p) => p.lufs),
  'comparison target:',
  target,
);
