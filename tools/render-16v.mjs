import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Motor, decodeTexture } from '../audio-16v/motor.js';
import { engine, buildExhaust, voices } from '../audio-16v/profile.js';
import { point, durations } from '../audio-16v/scenario.js';

const out = resolve(process.argv[2] ?? 'audio-16v/clips');
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'render-16v-'));
const rate = 48000;
const texture = decodeTexture(
  Uint8Array.from(readFileSync(fileURLToPath(new URL('../audio-16v/mechanical.pcm', import.meta.url))))
    .buffer,
);
function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw Error(r.stderr);
  return r.stderr;
}
function measure(args) {
  const log = ffmpeg([
    ...args,
    '-af',
    'loudnorm=I=-20:TP=-1:LRA=12:print_format=json',
    '-f',
    'null',
    '-',
  ]);
  const result = JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1));
  return { lufs: Number(result.input_i), truePeak: Number(result.input_tp) };
}
try {
  const report = {};
  for (const [mode, duration] of Object.entries(durations)) {
    const takes = [];
    for (const [id, voice] of Object.entries(voices)) {
      const motor = new Motor(rate, engine, buildExhaust(), voice, texture);
      const pcm = new Float32Array(Math.round(duration * rate));
      motor.setOperatingPoint(point(0, mode));
      for (let i = 0; i < rate; i++) motor.next();
      for (let i = 0; i < pcm.length; i++) {
        if (i % 96 === 0) motor.setOperatingPoint(point(i / rate, mode));
        const envelope = Math.min(1, i / (rate * 0.012), (pcm.length - 1 - i) / (rate * 0.035));
        pcm[i] = motor.next() * envelope;
        if (!Number.isFinite(pcm[i])) throw Error('Invalid sample');
      }
      const raw = join(tmp, id + '-' + mode + '.f32');
      writeFileSync(raw, Buffer.from(pcm.buffer));
      const args = ['-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', raw];
      takes.push({ id, args, ...measure(args) });
    }
    // Constant gain per clip; use the same achievable loudness for every voice in this comparison.
    const target = Math.min(-20, ...takes.map((t) => t.lufs - t.truePeak - 2.2));
    for (const t of takes) {
      const file = join(out, mode + '-' + t.id + '.mp3');
      ffmpeg([
        ...t.args,
        '-af',
        'volume=' + (target - t.lufs) + 'dB',
        '-c:a',
        'libmp3lame',
        '-q:a',
        '1',
        file,
      ]);
      report[mode + '-' + t.id] = { duration, target, ...measure(['-i', file]) };
    }
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
