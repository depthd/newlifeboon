import { Exhaust, inRange } from './exhaust.js';

const tau = Math.PI * 2;
const smooth = (rate, seconds) => -Math.expm1(-1 / (rate * seconds));

// Constant peak gain resonator for intake, valve train and vibrating block.
class Band {
  constructor(rate, hz, q) {
    const w = (tau * hz) / rate,
      alpha = Math.sin(w) / (2 * q);
    this.b = alpha / (1 + alpha);
    this.a1 = (2 * Math.cos(w)) / (1 + alpha);
    this.a2 = (alpha - 1) / (1 + alpha);
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  next(x) {
    const y = this.b * (x - this.x2) + this.a1 * this.y1 + this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function angles(parts, field) {
  const table = new Map();
  for (const part of parts) {
    if (typeof part.id !== 'string' || !part.id || table.has(part.id))
      throw new Error('У рядов и шеек должны быть уникальные имена');
    table.set(part.id, inRange(part[field], -360, 360, field));
  }
  return table;
}

export class Motor {
  constructor(rate, engine, exhaust, voice, texture = null) {
    this.rate = rate;
    this.voice = voice;
    this.texture = texture;
    this.texturePos = 0;
    if (!Array.isArray(engine.cylinders) || !engine.cylinders.length || engine.cylinders.length > 24)
      throw new Error('Допустимо от 1 до 24 цилиндров');
    const bore = inRange(engine.boreMm, 25, 180, 'Диаметр цилиндра');
    const stroke = inRange(engine.strokeMm, 25, 200, 'Ход поршня');
    this.volumeScale = ((bore / 82) ** 2 * stroke) / 75.6;
    this.compression = inRange(engine.compression, 5, 25, 'Степень сжатия');
    this.valves = inRange(engine.valvesPerCylinder, 2, 6, 'Клапаны');
    this.exhaustOpen = inRange(engine.exhaustOpenDeg, 0, 360, 'Фаза выпуска');
    this.intakeOpen = inRange(engine.intakeOpenDeg, 0, 719.99, 'Фаза впуска');
    this.exhaust = new Exhaust(
      exhaust,
      engine.cylinders.map((c) => c.port),
      rate,
    );
    const banks = angles(engine.banks, 'angleDeg'),
      pins = angles(engine.crankPins, 'tdcDeg');
    this.cylinders = engine.cylinders.map((c) => {
      if (!banks.has(c.bank) || !pins.has(c.pin) || ![0, 1].includes(c.compressionTurn))
        throw new Error('Проверьте ряд, шейку коленвала и оборот сжатия каждого цилиндра');
      // Pin TDC is expressed in the zero-angle bank; the bank angle shifts the TDC.
      const tdc = (pins.get(c.pin) + banks.get(c.bank) + 720) % 360;
      return {
        fire: tdc + 360 * c.compressionTurn,
        strength: inRange(c.strength, 0.25, 1.7, 'Баланс цилиндра'),
        pressure: 0,
        attack: 0,
        intake: 0,
        tick: 0,
      };
    });
    this.seed = 17032611;
    this.phase = 0;
    this.rpm = 840;
    this.targetRpm = 840;
    this.load = 0.1;
    this.targetLoad = 0.1;
    this.throttle = 0.04;
    this.targetThrottle = 0.04;
    this.fuel = true;
    this.aRpm = smooth(rate, 0.024);
    this.aLoad = smooth(rate, 0.017);
    this.rise = Math.exp(-1 / (rate * voice.riseMs * 0.001));
    this.decay = Math.exp(-1 / (rate * voice.pulseMs * 0.001));
    this.intakeDecay = Math.exp(-1 / (rate * 0.01));
    this.tickDecay = Math.exp(-1 / (rate * 0.0013));
    this.speedFlutter = 0;
    this.slowNoise = 0;
    this.colour = 0;
    this.dc = 0;
    this.lowAlpha = smooth(rate, 0.00013);
    this.dcAlpha = smooth(rate, 0.01);
    this.intakeBody = new Band(rate, 228 / Math.cbrt(this.volumeScale), 1.25);
    this.intakeEdge = new Band(rate, 780 / Math.cbrt(this.volumeScale), 1.65);
    this.head = new Band(rate, (1620 * 82) / bore, 1.2);
    this.block = new Band(rate, (455 * 75.6) / stroke, 1.4);
    this.output = 0;
    this.outAlpha = smooth(rate, 1 / (tau * 6400));
    this.events = 0;
  }
  // Physical simulation supplies current crank speed, normalized combustion load,
  // throttle opening and fuel cut independently. The audition supplies the same fields.
  setOperatingPoint({ rpm, load, throttle, combustion }) {
    this.targetRpm = inRange(rpm, 0, 16000, 'об/мин');
    this.targetLoad = inRange(load, 0, 1, 'Нагрузка');
    this.targetThrottle = inRange(throttle, 0, 1, 'Дроссель');
    this.fuel = !!combustion;
  }
  next(recordedDrive = 0) {
    const v = this.voice,
      rate = this.rate;
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    const noise = (this.seed >>> 0) / 2147483648 - 1;
    this.rpm += this.aRpm * (this.targetRpm - this.rpm);
    this.load += this.aLoad * (this.targetLoad - this.load);
    this.throttle += this.aLoad * (this.targetThrottle - this.throttle);
    const idle = Math.max(0, 1 - Math.max(0, this.rpm - 850) / 850);
    this.slowNoise += ((noise - this.slowNoise) * 0.0004 * 48000) / rate;
    // The mean comes from telemetry. Individual firings slightly speed up the crank at idle.
    this.speedFlutter *= 1 - (0.0011 * 48000) / rate;
    const averageKick = this.fuel ? (0.016 * this.rpm * this.cylinders.length) / (120 * 52.8) : 0;
    const speed = this.rpm * (1 + idle * (this.slowNoise * 0.45 + this.speedFlutter - averageKick));
    const advance = (speed * 6) / rate;
    this.phase = (this.phase + advance) % 720;
    this.colour += this.lowAlpha * (noise - this.colour);
    let induction = 0,
      mechanics = 0,
      impact = 0;
    for (let i = 0; i < this.cylinders.length; i++) {
      const c = this.cylinders[i];
      const angle = (this.phase - c.fire + 720) % 720;
      if (angle < advance) {
        if (this.fuel) this.speedFlutter += 0.016;
        this.events++;
        c.tick += 0.15;
      }
      if ((angle - this.exhaustOpen + 720) % 720 < advance) {
        const excitation =
          this.volumeScale *
          (this.compression / 11) ** 0.5 *
          (this.fuel ? 0.26 + 1.35 * this.load : 0.026) *
          c.strength *
          (1 + noise * v.scatter * (0.35 + idle));
        c.pressure += excitation;
        c.attack += excitation;
        c.tick += 0.35;
      }
      if ((angle - this.intakeOpen + 720) % 720 < advance) {
        c.intake += 0.4 + 0.95 * this.throttle;
        c.tick += 0.4;
      }
      const pulse = c.pressure - c.attack;
      this.exhaust.inputs[i].drive = pulse * (1 + v.air * this.colour * 2.8 + recordedDrive);
      induction += c.intake;
      impact += pulse;
      mechanics += c.tick;
      c.pressure *= this.decay;
      c.attack *= this.rise;
      c.intake *= this.intakeDecay;
      c.tick *= this.tickDecay;
    }
    const exhaust = this.exhaust.sample();
    const air = induction * (0.65 + (1.2 + this.throttle) * this.colour);
    const intake = 1.7 * this.intakeBody.next(air) + 0.85 * this.intakeEdge.next(air);
    const block =
      this.block.next(impact) + this.valves * 0.35 * this.head.next(mechanics * (noise + 0.5));
    let texture = 0;
    if (this.texture && v.recording > 0) {
      const p = this.texturePos | 0,
        part = this.texturePos - p,
        buf = this.texture;
      texture = buf[p] + part * (buf[(p + 1) % buf.length] - buf[p]);
      // Only the broadband mechanical residue is resampled. All firing and exhaust timing stays procedural.
      this.texturePos =
        (this.texturePos + (24000 / rate) * Math.min(2.8, Math.max(0.2, this.rpm / 840))) % buf.length;
    }
    const rotation = Math.min(1, this.rpm / 300);
    const mix =
      (v.exhaust * exhaust +
        v.induction * intake +
        v.mechanism * block +
        v.recording * texture * (0.65 + 0.55 * this.load)) *
      rotation;
    this.dc += this.dcAlpha * (mix - this.dc);
    this.output += this.outAlpha * (mix - this.dc - this.output);
    return this.output;
  }
}

export function decodeTexture(buffer) {
  return Float32Array.from(new Int16Array(buffer), (x) => x / 32768);
}
