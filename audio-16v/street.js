// Roadside scene. Geometry is in metres. The microphone is stationary.
import { Motor } from './motor.js?hybrid=1';
import { RecordedEngine } from './recorded-engine.js';
import { engine, buildExhaust } from './profile.js';

export const rate = 24000;
export const duration = 10.36;
const speed = 13.1;
const curb = 3.6;
const closest = 5.03;
const soundSpeed = 343;
const voice = {
  pulseMs: 4.6,
  riseMs: 0.68,
  exhaust: 1,
  induction: 0.065,
  mechanism: 0.043,
  scatter: 0.12,
  air: 0.13,
  recording: 0,
};

export function streetBuild(open = false) {
  const exhaust = buildExhaust();
  if (open) {
    const chamber = exhaust.pipes.find((pipe) => pipe.role === 'silencer');
    chamber.diameterMm = 46;
    chamber.absorption = 0.1;
    chamber.role = 'pipe';
  }
  return { engine: structuredClone(engine), exhaust };
}

function smoothStep(lo, hi, value) {
  const x = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
  return x * x * (3 - 2 * x);
}

// RBJ low-pass, high-pass, peak and constant-peak band-pass biquads.
function filter(type, hz, q, db = 0) {
  const w = (2 * Math.PI * hz) / rate,
    c = Math.cos(w),
    s = Math.sin(w) / (2 * q);
  const g = 10 ** (db / 40);
  let a0 = 1 + s,
    a2 = 1 - s,
    b0,
    b1,
    b2;
  if (type === 'peak') {
    a0 = 1 + s / g;
    a2 = 1 - s / g;
    b0 = 1 + s * g;
    b1 = -2 * c;
    b2 = 1 - s * g;
  } else if (type === 'band') {
    b0 = s;
    b1 = 0;
    b2 = -s;
  } else {
    const sign = type === 'low' ? 1 : -1;
    b0 = (1 - sign * c) / 2;
    b1 = 2 * sign * b0;
    b2 = b0;
  }
  b0 /= a0;
  b1 /= a0;
  b2 /= a0;
  const a1 = (-2 * c) / a0;
  a2 /= a0;
  let z1 = 0,
    z2 = 0;
  return (x) => {
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return y;
  };
}

// Broad band levels relative to the firing tone, estimated ahead of and behind the
// published Priora pass. The noise is generated afresh, independently of the engine.
const roadBands = [
  [54, -22, -18],
  [116, -23, -23],
  [218, -20, -20],
  [427, -19, -23],
  [840, -15, -29],
  [1680, -15, -35],
  [3360, -20, -40],
  [6610, -25, -43],
];

function roadSurface() {
  let seed = 6839041;
  function white() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2147483648 - 1;
  }
  const bands = roadBands.map(([hz, front, rear]) => {
    const q = 1.45,
      band = filter('band', hz, q);
    // Normalise for unit-variance excitation before setting each octave's level.
    const alpha = Math.sin((2 * Math.PI * hz) / rate) / (2 * q);
    const gain = Math.sqrt((3 * (1 + alpha)) / alpha);
    return { band, front: gain * 10 ** (front / 20), rear: gain * 10 ** (rear / 20) };
  });
  const tread = filter('low', 21, 0.7);
  return (direction) => {
    const contact = 1 + 3.6 * tread(white());
    let result = 0;
    for (const { band, front, rear } of bands)
      result += band(white()) * (rear + direction * (front - rear));
    return result * contact;
  };
}

// Invert arrival = emission + distance(emission)/c. The fractional read creates
// the Doppler shift; attenuation and orientation use that same emission position.
function atReceiver(signal, time, offset) {
  const x = speed * (time - closest) + offset;
  const distance =
    (Math.hypot(x, curb * Math.sqrt(1 - (speed / soundSpeed) ** 2)) - (x * speed) / soundSpeed) /
    (1 - (speed / soundSpeed) ** 2);
  const index = (time - distance / soundSpeed) * rate;
  const i = Math.floor(index);
  if (i < 0 || i + 1 >= signal.length) return 0;
  const front = (1 - (x - (speed * distance) / soundSpeed) / distance) * 0.5;
  const falloff = 1.3 - 0.4 * front;
  return (signal[i] + (index - i) * (signal[i + 1] - signal[i])) * (curb / distance) ** falloff;
}

export function renderStreet(build, recording = null) {
  if (!build?.engine || !build?.exhaust) throw new Error('Укажите двигатель (engine) и выпуск (exhaust).');
  const n = Math.round(duration * rate);
  const power = new Float32Array(n),
    road = new Float32Array(n),
    scene = new Float32Array(n);
  const motor = new Motor(rate, build.engine, build.exhaust, voice);
  const recordedEngine = recording && new RecordedEngine(recording, motor.cylinders);
  const block = recording && new Float32Array(n);
  // Fitted to the relative strength of the firing tone and the next five harmonics
  // in the field pass. Identical radiation filters for every exhaust configuration.
  const rumble = filter('high', 28, 0.7),
    body = filter('peak', 211, 0.78, -10);
  const upper = filter('peak', 420, 0.8, -5),
    air = filter('low', 870, 0.72);
  const tires = roadSurface();
  for (let i = -rate / 2; i < n; i++) {
    const t = i / rate;
    if (i % 96 === 0) {
      const lift = smoothStep(5.2, 7.2, t);
      const rpm = 2440 + 72 * smoothStep(3.9, 5.18, t) - 154 * lift;
      motor.setOperatingPoint({
        rpm,
        load: 0.31 - 0.085 * lift,
        throttle: 0.22 - 0.06 * lift,
        combustion: true,
      });
    }
    // Each firing colours its own exhaust port. A second component radiates
    // from the engine bay, ahead of the tailpipe, and follows crank speed and load.
    const recorded = recordedEngine ? recordedEngine.read(motor.phase) : 0;
    const engineSample = air(upper(body(rumble(motor.next(recorded * 1.1))))) * 18;
    const x = speed * (t - closest) + 1.15;
    const front = (1 - x / Math.hypot(x, curb)) * 0.5;
    const rolling = tires(front) * 0.38;
    if (i >= 0) {
      power[i] = block ? 0.9 * engineSample : engineSample;
      if (block) block[i] = recorded * (0.4 + 0.7 * motor.load) * (0.82 + 0.18 * front);
      road[i] = rolling;
    }
  }
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const edge = smoothStep(0.44, 1.55, t) * (1 - smoothStep(7.2, 8.48, t));
    const engineBay = block ? atReceiver(block, t, 1.3) : 0;
    scene[i] = edge * (atReceiver(power, t, -0.65) + atReceiver(road, t, 1.15) + engineBay);
  }
  return scene;
}

export function wav(samples) {
  const bytes = new ArrayBuffer(44 + 2 * samples.length);
  const view = new DataView(bytes);
  const label = (at, value) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  label(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, 'WAVE');
  label(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, 2 * rate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, 2 * samples.length, true);
  // Common headroom for the stock and pipe presets. Protect unusually loud custom builds.
  let peak = 0;
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  const gain = Math.min(1, 0.94 / Math.max(peak, 0.0001));
  for (let i = 0; i < samples.length; i++)
    view.setInt16(44 + 2 * i, Math.round(samples[i] * gain * 32767), true);
  return bytes;
}
