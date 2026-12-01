/**
 * Powered-slide comparison on the same solver and scripted inputs as the UI.
 * Node 24: node tools/slide-audit.ts [output-directory]
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { step, type SlideAssist } from '../src/car/car.ts';
import type { Spot } from '../src/car/ground.ts';
import { VIPER, LOGAN, type Passport } from '../src/car/passport.ts';
import {
  TRAINER,
  SLIDE_DURATION,
  SLIDE_LIFT_SECONDS,
  SLIDE_START_KMH,
  slideExerciseStart,
  slideExerciseInput,
} from '../src/trial/road-feel.ts';

const folder = resolve(process.argv[2] ?? 'build/slide-audit');
mkdirSync(folder, { recursive: true });
const flat: Spot = { height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' };
const road = () => flat;
const degrees = 180 / Math.PI;
type Mode = SlideAssist | 'manual' | 'standard';
function exercise(p: Passport, mode: Mode, hz: number, direction: number, saveTrace = false) {
  const dt = 1 / hz;
  const car = slideExerciseStart(p);
  const trace = [
    'time_s,x_m,z_m,speed_kmh,road_wheel_deg,command_normalized,gas,brake,handbrake,body_sideslip_deg,yaw_rate_deg_s,rear_wheel_slip_ratio',
  ];
  let peakDeg = 0,
    sustainedS = 0,
    activeS = 0,
    counterSteerS = 0,
    maxRearSlip = 0;
  let stableTime = 0,
    recoveredS: number | null = null,
    manualBrake = false;
  let lastBeta = 0,
    area = 0;
  for (let i = 0; i < Math.round(SLIDE_DURATION * hz); i++) {
    const t = i * dt;
    const command = slideExerciseInput(t, p, mode === 'hold' ? 'hold' : 'catch');
    const input = {
      ...command,
      steer: direction * command.steer,
      assist: mode !== 'manual',
      slideAssist: mode === 'manual' || mode === 'standard' ? undefined : mode,
    };
    step(car, p, p.шина, road, input, dt);
    const angle = Math.atan2(car.vz, car.vx) - car.yaw;
    lastBeta = Math.atan2(Math.sin(angle), Math.cos(angle)) * degrees;
    const beta = Math.abs(lastBeta);
    const yawRate = car.yawRate * degrees;
    const speed = Math.hypot(car.vx, car.vz) * 3.6;
    const rearSlip = (car.wheels[2].slip + car.wheels[3].slip) / 2;
    if (![car.x, car.z, car.y, speed, beta, rearSlip, yawRate].every(Number.isFinite))
      throw Error('Non-finite slide state');
    manualBrake ||= input.brake !== 0 || input.handbrake;
    peakDeg = Math.max(peakDeg, beta);
    maxRearSlip = Math.max(maxRearSlip, rearSlip);
    if (t >= 1.25 && t < SLIDE_LIFT_SECONDS) {
      area += beta * dt;
      if (beta >= 14 && beta <= 38 && direction * yawRate > 0 && rearSlip > 0.12) {
        activeS += dt;
        sustainedS = Math.max(sustainedS, activeS);
      } else activeS = 0;
      if (car.steer * direction < -3 / degrees) counterSteerS += dt;
    }
    // Last crossing, not a transient moment of zero slip during a spin.
    if (t >= SLIDE_LIFT_SECONDS) {
      if (beta < 3 && Math.abs(yawRate) < 6 && speed > 25) {
        stableTime += dt;
        if (stableTime >= 0.35 && recoveredS === null)
          recoveredS = (i + 1) * dt - stableTime - SLIDE_LIFT_SECONDS;
      } else {
        stableTime = 0;
        recoveredS = null;
      }
    }
    if (saveTrace && (i + 1) % (hz / 20) === 0) {
      trace.push(
        [
          (i + 1) * dt,
          car.x,
          car.z,
          speed,
          car.steer * degrees,
          input.steer,
          input.throttle,
          input.brake,
          Number(input.handbrake),
          lastBeta,
          yawRate,
          rearSlip,
        ]
          .map((value) => value.toFixed(6))
          .join(','),
      );
    }
  }
  if (saveTrace) writeFileSync(join(folder, p.ярлык + '-' + mode + '.csv'), trace.join('\n') + '\n');
  return {
    vehicle: p.ярлык,
    mode,
    hz,
    direction,
    peakDeg,
    sustainedS,
    meanPowerSlipDeg: area / (SLIDE_LIFT_SECONDS - 1.25),
    counterSteerS,
    recoveredS,
    maxRearSlip,
    manualBrake,
    finalBetaDeg: lastBeta,
    finishX: car.x,
    finishZ: car.z,
  };
}

const samples = ([300, 600, 1200] as const).flatMap((hz) =>
  [1, -1].flatMap((direction) =>
    (['catch', 'hold'] as const).map((mode) =>
      exercise(TRAINER, mode, hz, direction, hz === 600 && direction === 1),
    ),
  ),
);
const comparisons = (['manual', 'standard'] as const).map((mode) =>
  exercise(TRAINER, mode, 600, 1, true),
);
const roadCars = [LOGAN, VIPER].flatMap((p) =>
  (['catch', 'hold'] as const).map((mode) => exercise(p, mode, 600, 1)),
);
const at = (mode: SlideAssist, hz: number, direction: number) =>
  samples.find((s) => s.mode === mode && s.hz === hz && s.direction === direction)!;
const checks = {
  viperRespectsShorterSteeringLock: roadCars
    .filter((s) => s.vehicle === VIPER.ярлык)
    .every(
      (s) =>
        s.peakDeg < 26 &&
        s.recoveredS !== null &&
        (s.mode === 'catch' ? s.peakDeg < 14 : s.sustainedS > 1.4),
    ),
  bothModesAgreeOnFrontDrive:
    Math.abs(roadCars[0].peakDeg - roadCars[1].peakDeg) < 0.001 && roadCars[1].maxRearSlip < 0.03,
  poweredRearAxle: samples.every((s) => s.maxRearSlip > 0.15 && !s.manualBrake),
  catchLimitsAngle: samples
    .filter((s) => s.mode === 'catch')
    .every((s) => s.peakDeg < 14 && s.recoveredS !== null && s.recoveredS < 1.2),
  holdsPoweredSlide: samples
    .filter((s) => s.mode === 'hold')
    .every((s) => s.sustainedS > 1.6 && s.peakDeg >= 18 && s.peakDeg < 38 && s.counterSteerS > 1.5),
  recoversAfterLift: samples
    .filter((s) => s.mode === 'hold')
    .every((s) => s.recoveredS !== null && s.recoveredS < 1.6 && Math.abs(s.finalBetaDeg) < 1),
  separatesProfiles: [300, 600, 1200].every((hz) =>
    [1, -1].every((d) => at('hold', hz, d).meanPowerSlipDeg - at('catch', hz, d).meanPowerSlipDeg > 7),
  ),
  mirrorSymmetry: samples
    .filter((s) => s.direction === 1)
    .every(
      (s) =>
        Math.hypot(
          s.finishX - at(s.mode as SlideAssist, s.hz, -1).finishX,
          s.finishZ + at(s.mode as SlideAssist, s.hz, -1).finishZ,
        ) < 0.25,
    ),
  timestepSensitivity: samples.every(
    (s) => Math.abs(s.peakDeg - at(s.mode as SlideAssist, 600, s.direction).peakDeg) < 3,
  ),
};
const root = resolve(import.meta.dirname, '..');
const files = [
  'src/trial/road-feel.ts',
  'src/car/car.ts',
  'src/car/awd.ts',
  'src/car/brakes.ts',
  'src/car/contacts.ts',
  'src/car/contact-impulse.ts',
  'src/car/contact-math.ts',
  'src/car/tyre.ts',
  'src/car/passport.ts',
  'tools/slide-audit.ts',
];
const sourceHashes = Object.fromEntries(
  files.map((f) => [
    f,
    createHash('sha256')
      .update(readFileSync(join(root, f)))
      .digest('hex'),
  ]),
);
const report = {
  startKmh: SLIDE_START_KMH,
  trialSeconds: SLIDE_DURATION,
  liftBeginsS: SLIDE_LIFT_SECONDS,
  protocol:
    'Flat asphalt. Same 6° road-wheel request and throttle trace, rolling start initialized in second gear, automatic shifts enabled. No handbrake or imposed motion. Sustained slide = uninterrupted 14–38° body sideslip, yaw into turn, and mean driven rear-wheel longitudinal slip >0.12. Recovery = |body slip| <3° and |yaw rate| <6°/s at speed >25 km/h maintained 0.35s or more through the end. All thresholds are task-specific engineering checks for a fictional trainer.',
  sourceHashes,
  samples,
  comparisons,
  roadCars,
  checks,
};
writeFileSync(join(folder, 'slide-audit.json'), JSON.stringify(report, null, 2) + '\n');
console.table(
  [...samples.filter((r) => r.hz === 600 && r.direction === 1), ...comparisons].map((s) => ({
    mode: s.mode,
    peakDeg: s.peakDeg.toFixed(2),
    continuousPoweredSlideS: s.sustainedS.toFixed(2),
    recoveryS: s.recoveredS?.toFixed(2) ?? 'unrecovered',
    rearSlip: s.maxRearSlip.toFixed(2),
  })),
);
console.table(checks);
if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
