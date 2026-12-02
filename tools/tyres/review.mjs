import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { TrialMix } from '../../src/audio/tyres/mix.js';
import { maneuver } from './maneuver.mjs';

const out = resolve(process.argv[2] ?? 'review/tyres');
mkdirSync(out, { recursive: true });
const rate = 48000,
  block = 128,
  frames = maneuver(),
  surfaces = ['asphalt', 'gravel', 'mud'];
const bytes = (x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
function ff(args, pcm) {
  const p = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], {
    input: pcm,
    maxBuffer: 3000000,
  });
  if (p.status !== 0) throw Error(p.stderr.toString());
  return p;
}
function measure(x) {
  const r = ff(
    [
      '-f',
      'f32le',
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-i',
      '-',
      '-af',
      'loudnorm=print_format=json',
      '-f',
      'null',
      '-',
    ],
    bytes(x),
  ).stderr.toString();
  return JSON.parse(r.slice(r.lastIndexOf('{'), r.lastIndexOf('}') + 1));
}
function encode(name, x) {
  ff(
    [
      '-f',
      'f32le',
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-i',
      '-',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '112k',
      join(out, name + '.mp3'),
    ],
    bytes(x),
  );
}
function gain(x, f) {
  return x.map((v) => v * f);
}
function edgeFade(x) {
  for (let i = 0; i < 720; i++) {
    x[i] *= i / 720;
    x[x.length - 1 - i] *= i / 720;
  }
  return x;
}
function render(material, cabin) {
  const mix = new TrialMix(rate),
    size = rate * 6,
    all = new Float32Array(size),
    engine = new Float32Array(size),
    tyres = new Float32Array(size);
  let at = 0;
  for (const frame of frames) {
    mix.setState({ ...frame, cabin, wheels: frame.wheels.map((w) => ({ ...w, material })) });
    const end = at + rate / 60;
    while (at < end) {
      const n = Math.min(block, end - at);
      mix.render(all.subarray(at, at + n), engine.subarray(at, at + n), tyres.subarray(at, at + n));
      at += n;
    }
  }
  return { all: edgeFade(all), engine: edgeFade(engine), tyres: edgeFade(tyres) };
}
const report = {
  telemetrySHA256: createHash('sha256').update(JSON.stringify(frames)).digest('hex'),
  sampleRate: rate,
  frames: frames.length,
  surfaces: {},
};
{
  const cab = surfaces.map((mat) => render(mat, true));
  const stats = cab.map((result) => measure(result.tyres));
  const lufs = Math.min(-21, ...stats.map((s) => Number(s.input_i) - Number(s.input_tp) - 2));
  const matched = cab.map((r, i) => gain(r.tyres, 10 ** ((lufs - stats[i].input_i) / 20)));
  const gap = Math.round(0.45 * rate),
    total = new Float32Array(3 * rate * 6 + 2 * gap);
  for (const [i, material] of surfaces.entries()) {
    const r = cab[i];
    const exterior = render(material, false);
    encode(material + '-matched', matched[i]);
    encode(material + '-cabin-mix', r.all);
    total.set(matched[i], i * (r.all.length + gap));
    const dry = measure(r.engine),
      wheel = stats[i];
    const renderedPath = join(out, material + '-matched.mp3');
    const decoded = ff(['-i', renderedPath, '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-']).stdout;
    const decodedFloat = new Float32Array(
      decoded.buffer.slice(decoded.byteOffset, decoded.byteOffset + decoded.byteLength),
    );
    report.surfaces[material] = {
      cabinEngineLUFS: +dry.input_i,
      cabinTyresLUFS: +wheel.input_i,
      cabinMixTruePeakDb: +measure(r.all).input_tp,
      exteriorTyresLUFS: +measure(exterior.tyres).input_i,
      matchedMp3LUFS: +measure(decodedFloat).input_i,
    };
    if (material === 'asphalt') {
      encode('asphalt-outside-mix', exterior.all);
      encode('engine-only', r.engine);
    }
  }
  encode('three-surfaces-matched', total);
  const spin = new TrialMix(rate),
    pcm = new Float32Array(rate * 4);
  const base = frames[0].wheels[0];
  for (let i = 0; i < pcm.length; i += block) {
    const t = i / rate,
      on = t < 3.15;
    const speed = t < 0.5 ? 0 : t < 1.6 ? (t - 0.5) * 8 : 9;
    spin.setState({
      cabin: true,
      staticLoad: 3200,
      wheels: [
        {
          ...base,
          material: 'mud',
          soilDepth: 0.09,
          along: 0,
          across: 0,
          spin: speed / base.radius,
          use: speed,
          load: on ? 3200 : 0,
          down: on,
        },
      ],
    });
    spin.render(pcm.subarray(i, i + block));
  }
  const m = measure(pcm);
  encode(
    'mud-stationary-wheel',
    gain(edgeFade(pcm), 10 ** ((Math.min(-22, m.input_i - m.input_tp - 2) - m.input_i) / 20)),
  );
  writeFileSync(join(out, 'levels.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
