// Run with Node 24. Append --json report.json to keep the measurements.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { step, createCar, forwardSpeed, точкаКузова, углыКузова } from '../src/car/car.ts';
import { NIVA, LOGAN, VIPER, bodyInertia } from '../src/car/passport.ts';
import { SURFACE_GRIP } from '../src/car/tyre.ts';
import { resolveBodyPair } from '../src/car/two-body.ts';
import {
  createTowRig,
  stepTowRig,
  towEndpoints,
  towImpulse,
  createOffroadCar,
  offroadGround,
  OFFROAD_OBSTACLES,
  LOCK_START,
} from '../src/trial/offroad.ts';

const { values } = parseArgs({ options: { json: { type: 'string' } } });
const rates = [300, 600, 1200];
const flat = { height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' };
const pavement = () => flat;
const neutral = { steer: 0, throttle: 0, brake: 0, handbrake: false, assist: false, autoReverse: false };
const rows = [];

function observe(scenario, measurements, checks) {
  rows.push({ scenario, measurements, checks });
}

function finite(car) {
  const values = [
    car.x,
    car.y,
    car.z,
    car.vx,
    car.vy,
    car.vz,
    ...Object.values(car.q),
    ...Object.values(car.вращение),
  ];
  return (
    values.every(Number.isFinite) &&
    Math.abs(Math.hypot(...Object.values(car.q)) - 1) < 1e-6 &&
    car.wheels.every(
      (w) => Number.isFinite(w.load) && w.load >= 0 && Number.isFinite(w.travel) && Number.isFinite(w.spin),
    )
  );
}

function settled(passport, hz) {
  const car = createCar(passport, 0, 0, 0);
  const dt = 1 / hz;
  for (let n = 0; n < 2 * hz; n++) step(car, passport, passport.шина, pavement, neutral, dt);
  return car;
}

// LADA Niva Legend 1.7, base three-door, AVTOVAZ brochure (2021), p. 7.
// The tolerances below are project regression limits on nominal brochure data.
{
  const hz = 600,
    car = settled(NIVA, hz);
  const controls = { ...neutral, throttle: 1, lowRange: false, diffLock: false };
  let t100 = null,
    previous = 0,
    maxSpeed = 0;
  for (let n = 0; n < 160 * hz; n++) {
    step(car, NIVA, NIVA.шина, pavement, controls, 1 / hz);
    const speed = 3.6 * forwardSpeed(car);
    if (t100 === null && speed >= 100) t100 = (n + (100 - previous) / (speed - previous)) / hz;
    previous = speed;
    maxSpeed = Math.max(maxSpeed, speed);
  }
  observe(
    'niva-brochure',
    {
      hz,
      t100_s: t100,
      max_speed_kmh: maxSpeed,
      brochure_s: 17,
      brochure_kmh: 142,
      project_window_s: 1,
      project_window_kmh: 4,
      reference: 'https://static.lada.ru/files/brochures/models_pdf/2021/Niva_Legend-brochures.pdf',
    },
    {
      finite: finite(car),
      acceleration: t100 !== null && Math.abs(t100 - 17) <= 1,
      topSpeed: Math.abs(maxSpeed - 142) <= 4,
    },
  );
}

function runCrawl(hz, locked, weakAhead) {
  const car = settled(NIVA, hz);
  const weak = { ...flat, material: 'mud' };
  const onSplit = (x) => ((weakAhead ? x > 0 : x < 0) ? weak : flat);
  const controls = { ...neutral, throttle: 0.75, lowRange: true, diffLock: locked };
  let maxAxleGap = 0,
    endAxleGap = 0,
    stable = true;
  for (let n = 0; n < hz; n++) {
    step(car, NIVA, NIVA.шина, onSplit, controls, 1 / hz);
    stable &&= finite(car);
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.spin);
    endAxleGap = Math.abs((fl + fr - rl - rr) / 2);
    maxAxleGap = Math.max(maxAxleGap, endAxleGap);
  }
  return {
    distance_m: car.x,
    speed_mps: car.vx,
    max_axle_gap_radps: maxAxleGap,
    end_axle_gap_radps: endAxleGap,
    stable,
  };
}

for (const hz of rates)
  for (const weakFront of [true, false]) {
    const open = runCrawl(hz, false, weakFront),
      locked = runCrawl(hz, true, weakFront);
    observe(
      'split-traction',
      { hz, weakFront, open, locked },
      {
        finite: open.stable && locked.stable,
        mudIsSlipperier: SURFACE_GRIP.mud < SURFACE_GRIP.asphalt,
        progresses: locked.distance_m > 0 && open.distance_m >= 0,
        differentialActs:
          open.max_axle_gap_radps > 1 && locked.max_axle_gap_radps < open.max_axle_gap_radps * 0.5,
        improvesCrawl: locked.distance_m > open.distance_m + 0.03,
      },
    );
  }

// Fixed engine, tyres, terrain and throttle; change the transfer range only.
function rangeLaunch(lowRange) {
  const hz = 600;
  const car = settled(NIVA, hz);
  const rock = { ...flat, material: 'rock' };
  const controls = { ...neutral, throttle: 0.2, diffLock: true, lowRange };
  for (let n = 0; n < 1.5 * hz; n++) step(car, NIVA, NIVA.шина, () => rock, controls, 1 / hz);
  return { progress_m: car.x, speed_mps: car.vx, stable: finite(car) };
}
{
  const high = rangeLaunch(false),
    low = rangeLaunch(true);
  observe(
    'transfer-range-launch',
    { hz: 600, high, low },
    {
      finite: high.stable && low.stable,
      bothLaunch: high.progress_m > 0,
      lowIncreasesInitialPull: low.progress_m > high.progress_m * 1.1,
    },
  );
}

// The centre lock ties the two axle carriers. The left and right half-shafts
// of each open axle must still be free to spin at different speeds.
{
  const hz = 600,
    car = settled(NIVA, hz),
    mud = { ...flat, material: 'mud' };
  const ground = (_x, z) => (z > 0 ? mud : flat);
  let maxAxleGap = 0,
    maxLeftRightGap = 0;
  for (let n = 0; n < hz; n++) {
    step(
      car,
      NIVA,
      NIVA.шина,
      ground,
      { ...neutral, throttle: 0.75, diffLock: true, lowRange: true },
      1 / hz,
    );
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.spin);
    maxAxleGap = Math.max(maxAxleGap, Math.abs((fl + fr - rl - rr) / 2));
    maxLeftRightGap = Math.max(maxLeftRightGap, Math.abs(fl - fr), Math.abs(rl - rr));
  }
  observe(
    'open-axle-under-centre-lock',
    { hz, max_axle_gap_radps: maxAxleGap, max_left_right_gap_radps: maxLeftRightGap },
    { finite: finite(car), centreCouplesCarriers: maxAxleGap < 1e-6, sideGearsFree: maxLeftRightGap > 1 },
  );
}

// Bring two diagonally opposite wheel pads up smoothly. The four wheel centres
// stay in the neighbourhood of fixed pads during settling.
for (const hz of rates) {
  const car = settled(NIVA, hz);
  let height = 0,
    stable = true;
  const surface = (x, z) => ({ ...flat, height: x * z > 0 ? height : -height });
  const controls = { ...neutral, handbrake: true };
  let finalPositiveLoad = 0,
    finalNegativeLoad = 0,
    finalTravel = 0,
    lowestRatio = 1;
  const trace = [];
  for (let n = 1; n <= 3 * hz; n++) {
    height = (0.12 * (1 - Math.cos(Math.PI * Math.min(1, n / hz)))) / 2;
    step(car, NIVA, NIVA.шина, surface, controls, 1 / hz);
    const [fl, fr, rl, rr] = car.wheels;
    finalPositiveLoad = fr.load + rl.load;
    finalNegativeLoad = fl.load + rr.load;
    finalTravel = (fr.travel + rl.travel - (fl.travel + rr.travel)) / 2;
    if (n >= hz)
      lowestRatio = Math.min(lowestRatio, finalNegativeLoad / (finalPositiveLoad + finalNegativeLoad));
    stable &&= finite(car);
    if (hz === 600 && n % 30 === 0)
      trace.push({
        t_s: n / hz,
        height_m: height,
        travel_m: car.wheels.map((w) => w.travel),
        load_N: car.wheels.map((w) => w.load),
      });
  }
  observe(
    'diagonal-articulation',
    {
      hz,
      travel_difference_m: finalTravel,
      unloaded_diagonal_fraction: lowestRatio,
      final_high_N: finalPositiveLoad,
      final_low_N: finalNegativeLoad,
      trace,
      body_speed_mps: Math.hypot(car.vx, car.vy, car.vz),
    },
    {
      finite: stable,
      travelResponds: finalTravel > 0.08,
      loadTransfers: finalPositiveLoad > finalNegativeLoad * 2,
      twoCornersLighten: lowestRatio < 0.15,
      recoversEquilibrium: Math.hypot(car.vx, car.vy, car.vz) < 0.1,
    },
  );
}

// A single smooth rock under the right-hand tyres separates the two axle responses in time.
function rock(x, z) {
  const gap = x - 4;
  if (z < 0 || Math.abs(gap) >= 0.65) return flat;
  const phase = (Math.PI * gap) / 0.65;
  const height = 0.07 * (1 + Math.cos(phase));
  const slope = (-0.07 * Math.PI * Math.sin(phase)) / 0.65;
  const norm = Math.hypot(slope, 1);
  return { height, nx: -slope / norm, ny: 1 / norm, nz: 0, material: 'rock' };
}

for (const locked of [false, true]) {
  const hz = 600;
  const car = settled(NIVA, hz);
  const firstHit = [null, null, null, null];
  const compression = [0, 0, 0, 0];
  const atRest = car.wheels.map((w) => w.travel);
  let peakRoll = 0,
    stable = true;
  const trace = [];
  for (let n = 0; n < 12 * hz; n++) {
    const gas = Math.min(0.5, Math.max(0, (1.6 - car.vx) * 0.4));
    step(car, NIVA, NIVA.шина, rock, { ...neutral, throttle: gas, diffLock: locked, lowRange: true }, 1 / hz);
    stable &&= finite(car);
    peakRoll = Math.max(peakRoll, Math.abs(car.roll));
    car.wheels.forEach((w, i) => {
      if (w.material !== 'rock' || w.load <= 0) return;
      if (firstHit[i] === null) firstHit[i] = n / hz;
      compression[i] = Math.max(compression[i], w.travel - atRest[i]);
    });
    if (n % 30 === 0)
      trace.push({
        t_s: n / hz,
        x_m: car.x,
        roll_rad: car.roll,
        travel_m: car.wheels.map((w) => w.travel),
        load_N: car.wheels.map((w) => w.load),
      });
    if (car.x > 7.5) break;
  }
  observe(
    'single-rock',
    {
      locked,
      first_hit_s: firstHit,
      compression_above_rest_m: compression,
      peak_roll_deg: (peakRoll * 180) / Math.PI,
      distance_m: car.x,
      trace,
    },
    {
      finite: stable,
      rightWheels:
        firstHit[0] === null && firstHit[2] === null && firstHit[1] !== null && firstHit[3] !== null,
      frontBeforeRear: firstHit[1] !== null && firstHit[3] !== null && firstHit[3] > firstHit[1] + 0.3,
      bothAxlesCompress: compression[1] > 0.02 && compression[3] > 0.02,
      visibleRoll: peakRoll > 0.01 && peakRoll < 0.5,
      completes: car.x > 7.5,
    },
  );
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Run the terrain and settled spawns used by the browser. The deterministic
// driver follows the centreline at walking speed, with no teleportation.
{
  const hz = 600,
    car = createOffroadCar(),
    end = Math.max(...OFFROAD_OBSTACLES.map((o) => o.x + o.length / 2)) + 4;
  const crossings = new Set(),
    materials = new Set();
  let stable = true,
    maxRoll = 0,
    minContacts = 4,
    lateralDrift = 0,
    elapsed = 0;
  for (let n = 0; n < 80 * hz && car.x <= end; n++) {
    const speed = forwardSpeed(car);
    const controls = {
      ...neutral,
      steer: clamp(-2.0 * car.yaw - 0.16 * car.z - 0.14 * car.vz, -1, 1),
      throttle: clamp(0.23 + 0.5 * (2.6 - speed), 0, 0.9),
      brake: clamp(0.14 * (speed - 3.5), 0, 0.45),
      lowRange: true,
      diffLock: true,
    };
    step(car, NIVA, NIVA.шина, offroadGround, controls, 1 / hz);
    elapsed = (n + 1) / hz;
    stable &&= finite(car);
    car.wheels.forEach((w) => materials.add(w.material));
    for (const o of OFFROAD_OBSTACLES)
      if (Math.abs(car.x - o.x) <= 0.2 && Math.abs(car.z - o.z) < o.width / 2) crossings.add(o.id);
    minContacts = Math.min(minContacts, car.wheels.filter((w) => w.load > 1).length);
    maxRoll = Math.max(maxRoll, Math.abs(car.roll));
    lateralDrift = Math.max(lateralDrift, Math.abs(car.z));
  }
  observe(
    'production-course',
    {
      hz,
      elapsed_s: elapsed,
      end_m: car.x,
      obstacles: [...crossings],
      materials: [...materials],
      peak_roll_deg: (maxRoll * 180) / Math.PI,
      minimum_loaded_wheels: minContacts,
      max_lateral_drift_m: lateralDrift,
    },
    {
      finite: stable,
      completed: car.x >= end,
      route: crossings.size === OFFROAD_OBSTACLES.length,
      terrains: ['dirt', 'rock', 'gravel', 'mud'].every((s) => materials.has(s)),
      staysUpright: maxRoll < Math.PI / 4,
    },
  );
}

function fromLockStart(locked) {
  const hz = 600,
    car = createOffroadCar(NIVA, LOCK_START),
    start = car.x;
  const initial = {
    pitch_deg: (car.pitch * 180) / Math.PI,
    vy_mps: car.vy,
    loads_N: car.wheels.map((w) => w.load),
  };
  let maxGap = 0,
    stable = true;
  const trace = [];
  for (let n = 0; n < hz * 4; n++) {
    step(
      car,
      NIVA,
      NIVA.шина,
      offroadGround,
      { ...neutral, throttle: 0.75, lowRange: true, diffLock: locked },
      1 / hz,
    );
    stable &&= finite(car);
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.spin);
    maxGap = Math.max(maxGap, Math.abs((fl + fr - rl - rr) / 2));
    if (n % 30 === 0) trace.push({ t_s: n / hz, delta_x_m: car.x - start });
  }
  return { initial, progress_m: car.x - start, max_axle_gap_radps: maxGap, stable, trace };
}
{
  const open = fromLockStart(false),
    locked = fromLockStart(true);
  observe(
    'production-split-hill',
    { open, locked },
    {
      finite: open.stable && locked.stable,
      startsAtRestOnFourWheels:
        open.initial.loads_N.every((load) => load > 500) && Math.abs(open.initial.vy_mps) < 0.05,
      improvesCrawl: locked.progress_m > open.progress_m + 0.1,
      centreCoupled: locked.max_axle_gap_radps < 1e-6 && open.max_axle_gap_radps > 1,
    },
  );
}

function hitchDistance(rig) {
  const { a, b } = towEndpoints(rig);
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function setUpPair(passport, hz) {
  const car = settled(NIVA, hz),
    trailer = settled(passport, hz);
  trailer.x = -10;
  const rig = { car, trailer, passport: NIVA, towedPassport: passport, ropeLength: 0, tensionN: 0 };
  const { a, b } = towEndpoints(rig);
  // Horizontal cable, for an exact check of horizontal linear momentum.
  trailer.y += a.y - b.y;
  return rig;
}

function axialMomentum(rig) {
  return rig.passport.mass * rig.car.vx + rig.towedPassport.mass * rig.trailer.vx;
}

for (const towedPassport of [LOGAN, VIPER])
  for (const hz of rates) {
    const rig = setUpPair(towedPassport, hz);
    const { car, trailer, passport } = rig;
    const length = hitchDistance(rig);
    car.vx = 1;
    trailer.vx = -1;
    const p0 = axialMomentum(rig);
    const slack = towImpulse(car, passport, trailer, towedPassport, length + 1, 1 / hz);
    const noForce = slack === 0 && car.vx === 1 && trailer.vx === -1;
    const tension = towImpulse(car, passport, trailer, towedPassport, length - 0.001, 1 / hz);
    const momentumError = Math.abs(axialMomentum(rig) - p0);
    const pullsBoth = car.vx < 1 && trailer.vx > -1;
    car.vx = -1;
    trailer.vx = 1;
    car.вращение = { x: 0, y: 0, z: 0 };
    trailer.вращение = { x: 0, y: 0, z: 0 };
    const approaching = towImpulse(car, passport, trailer, towedPassport, length - 0.001, 1 / hz);
    observe(
      'two-body-cable',
      {
        towed: towedPassport.name,
        hz,
        slack_N: slack,
        tension_N: tension,
        approaching_N: approaching,
        momentum_error_kg_mps: momentumError,
      },
      {
        slack: noForce,
        taut: tension > 0,
        bothBodies: pullsBoth,
        conservesAxialMomentum: momentumError < 1e-6,
        noPush: approaching === 0 && car.vx === -1 && trailer.vx === 1,
      },
    );
  }

// The follower starts one metre to the side. A force applied at the two actual
// hitch points produces both lateral impulses and a yaw moment on each body.
for (const towedPassport of [LOGAN, VIPER]) {
  const hz = 600,
    rig = setUpPair(towedPassport, hz);
  rig.trailer.z += 1;
  rig.car.vx = 3;
  const { car, trailer, passport } = rig;
  const tension = towImpulse(car, passport, trailer, towedPassport, hitchDistance(rig) - 0.001, 1 / hz);
  const lateralMomentumError = Math.abs(passport.mass * car.vz + towedPassport.mass * trailer.vz);
  observe(
    'offset-hitches',
    {
      hz,
      towed: towedPassport.name,
      tension_N: tension,
      lateral_momentum_error_kg_mps: lateralMomentumError,
      leader_yaw_rate_radps: car.yawRate,
      follower_yaw_rate_radps: trailer.yawRate,
    },
    {
      pullsOutward: tension > 0 && car.vz > 0 && trailer.vz < 0,
      bothRotate: Math.abs(car.yawRate) > 1e-6 && Math.abs(trailer.yawRate) > 1e-6,
      conservesLateralMomentum: lateralMomentumError < 1e-6,
    },
  );
}

function runRig(towedPassport, hz, connected) {
  const rig = createTowRig(NIVA, towedPassport);
  if (!connected) rig.ropeLength += 200;
  const startCar = { x: rig.car.x, z: rig.car.z },
    startTowed = { x: rig.trailer.x, z: rig.trailer.z };
  const yaw = rig.car.yaw,
    f = { x: Math.cos(yaw), z: Math.sin(yaw) };
  let maxStretch = 0,
    maxTension = 0,
    positiveSteps = 0,
    stable = true,
    observedSlack = false;
  const trace = [];
  for (let n = 0; n < 8 * hz; n++) {
    const controls = { ...neutral, throttle: n < hz ? 0.2 : 0.65, lowRange: true, diffLock: true };
    stepTowRig(rig, controls, 1 / hz);
    const extension = hitchDistance(rig) - rig.ropeLength;
    maxStretch = Math.max(maxStretch, extension);
    maxTension = Math.max(maxTension, rig.tensionN);
    if (rig.tensionN > 0) positiveSteps++;
    if (rig.tensionN === 0) observedSlack = true;
    if (hz === 600 && n % 30 === 0)
      trace.push({
        t_s: n / hz,
        extension_m: extension,
        tension_N: rig.tensionN,
        leader_mps: rig.car.vx * f.x + rig.car.vz * f.z,
        follower_mps: rig.trailer.vx * f.x + rig.trailer.vz * f.z,
      });
    stable &&= finite(rig.car) && finite(rig.trailer) && Number.isFinite(rig.tensionN) && rig.tensionN >= 0;
  }
  return {
    leader_progress_m: (rig.car.x - startCar.x) * f.x + (rig.car.z - startCar.z) * f.z,
    follower_progress_m: (rig.trailer.x - startTowed.x) * f.x + (rig.trailer.z - startTowed.z) * f.z,
    max_extension_m: maxStretch,
    max_tension_N: maxTension,
    taut_fraction: positiveSteps / (8 * hz),
    observedSlack,
    stable,
    rope_m: rig.ropeLength,
    trace,
  };
}

for (const towedPassport of [LOGAN, VIPER])
  for (const hz of rates) {
    const connected = runRig(towedPassport, hz, true),
      free = runRig(towedPassport, hz, false);
    observe(
      'tow-on-course',
      { towed: towedPassport.name, hz, connected, free },
      {
        finite: connected.stable && free.stable,
        unpoweredFollowerMoves: connected.follower_progress_m > free.follower_progress_m + 1,
        leaderProgress: connected.leader_progress_m > 1,
        reactsToLoad: free.leader_progress_m > connected.leader_progress_m + 0.3,
        tension: connected.max_tension_N > 0 && free.max_tension_N === 0,
        lengthBound: connected.max_extension_m < 0.15 * connected.rope_m,
      },
    );
  }

// Independent box/box distance. The 15 candidate axes consist of the six
// face normals and the nine pairs of crossed edge directions (3D SAT).
function boxOverlap(car, trailer, firstShape, secondShape) {
  const project = (body, shape) => shape.map((c) => точкаКузова(body, ...c));
  const a = project(car, firstShape),
    b = project(trailer, secondShape);
  function axes(corners) {
    return [1, 2, 4].map((i) => ({
      x: corners[i].x - corners[0].x,
      y: corners[i].y - corners[0].y,
      z: corners[i].z - corners[0].z,
    }));
  }
  const aAxes = axes(a),
    bAxes = axes(b),
    test = [...aAxes, ...bAxes];
  for (const u of aAxes)
    for (const v of bAxes)
      test.push({ x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x });
  let smallest = Infinity;
  for (const dir of test) {
    const length = Math.hypot(dir.x, dir.y, dir.z);
    if (length < 1e-7) continue;
    const dot = (v) => (dir.x * v.x + dir.y * v.y + dir.z * v.z) / length;
    const aa = a.map(dot),
      bb = b.map(dot);
    const depth = Math.min(Math.max(...aa) - Math.min(...bb), Math.max(...bb) - Math.min(...aa));
    if (depth <= 0) return 0;
    smallest = Math.min(smallest, depth);
  }
  return smallest;
}

for (const towedPassport of [LOGAN, VIPER])
  for (const hz of rates) {
    const rig = createTowRig(NIVA, towedPassport);
    const shapes = [углыКузова(NIVA), углыКузова(towedPassport)];
    let maxOverlap = 0,
      maxFollowerSpeed = 0,
      stable = true;
    for (let n = 0; n < 8 * hz; n++) {
      const accelerating = n < 3 * hz;
      stepTowRig(
        rig,
        {
          ...neutral,
          throttle: accelerating ? 0.7 : 0,
          brake: accelerating ? 0 : 1,
          handbrake: !accelerating,
          diffLock: true,
          lowRange: true,
        },
        1 / hz,
      );
      maxFollowerSpeed = Math.max(maxFollowerSpeed, Math.hypot(rig.trailer.vx, rig.trailer.vz));
      maxOverlap = Math.max(maxOverlap, boxOverlap(rig.car, rig.trailer, ...shapes));
      stable &&= finite(rig.car) && finite(rig.trailer);
    }
    observe(
      'trailer-catches-braking-leader',
      { hz, towed: towedPassport.name, max_box_overlap_m: maxOverlap, max_follower_mps: maxFollowerSpeed },
      { finite: stable, loadedRun: maxFollowerSpeed > 0.5, separateBodies: maxOverlap <= 0.05 },
    );
  }

// Isolate an off-centre impact from road forces. Both bodies start upright,
// so the inertia tensor is diagonal in the world axes as well.
for (const towedPassport of [LOGAN, VIPER]) {
  const car = createCar(NIVA, 0, 0, 0),
    trailer = createCar(towedPassport, -10, 0.45, 0);
  const { a, b } = towEndpoints({ car, trailer, passport: NIVA, towedPassport });
  trailer.x += a.x - b.x + 0.015;
  trailer.vx = 4;
  const momentumBefore = towedPassport.mass * trailer.vx;
  const energyBefore = 0.5 * towedPassport.mass * trailer.vx ** 2;
  const shapes = [углыКузова(NIVA), углыКузова(towedPassport)];
  const intrusionBefore = boxOverlap(car, trailer, ...shapes);
  resolveBodyPair(car, NIVA, trailer, towedPassport);
  const totalEnergy = (c, p) => {
    const inertia = bodyInertia(p);
    const rotational = ['x', 'y', 'z'].reduce((sum, axis) => sum + inertia[axis] * c.вращение[axis] ** 2, 0);
    return 0.5 * (p.mass * (c.vx ** 2 + c.vy ** 2 + c.vz ** 2) + rotational);
  };
  const momentumError = Math.abs(NIVA.mass * car.vx + towedPassport.mass * trailer.vx - momentumBefore);
  const energyAfter = totalEnergy(car, NIVA) + totalEnergy(trailer, towedPassport);
  observe(
    'offset-bumper-impact',
    {
      towed: towedPassport.name,
      intrusion_before_m: intrusionBefore,
      intrusion_after_m: boxOverlap(car, trailer, ...shapes),
      momentum_error_kg_mps: momentumError,
      energy_before_J: energyBefore,
      energy_after_J: energyAfter,
      leader_mps: car.vx,
      follower_mps: trailer.vx,
    },
    {
      separated: intrusionBefore > 0 && boxOverlap(car, trailer, ...shapes) < 1e-7,
      impulseOnBoth: car.vx > 0 && trailer.vx < 4,
      turnsBoth: Math.abs(car.yawRate) > 1e-5 && Math.abs(trailer.yawRate) > 1e-5,
      conservesMomentum: momentumError < 1e-6,
      dissipates: energyAfter <= energyBefore,
    },
  );
}

const failures = rows.filter((r) => Object.values(r.checks).includes(false));
if (values.json) {
  const files = [
    'car/car.ts',
    'car/awd.ts',
    'car/two-body.ts',
    'car/ground.ts',
    'car/brakes.ts',
    'car/contacts.ts',
    'car/contact-impulse.ts',
    'car/contact-math.ts',
    'car/passport.ts',
    'car/tyre.ts',
    'trial/offroad.ts',
  ]
    .map((file) => '../src/' + file)
    .concat('./offroad-audit.mjs');
  const sources_sha256 = Object.fromEntries(
    files.map((file) => [
      file,
      createHash('sha256')
        .update(readFileSync(new URL(file, import.meta.url)))
        .digest('hex'),
    ]),
  );
  mkdirSync(dirname(values.json), { recursive: true });
  writeFileSync(
    values.json,
    JSON.stringify(
      { passed: rows.length - failures.length, total: rows.length, sources_sha256, rows },
      null,
      2,
    ) + '\n',
  );
}
for (const r of failures)
  console.error(
    r.scenario,
    r.measurements.towed || '',
    r.measurements.hz,
    'Hz',
    Object.keys(r.checks)
      .filter((k) => !r.checks[k])
      .join(', '),
  );
console.log('Off-road:', rows.length - failures.length, '/', rows.length);
if (failures.length) process.exitCode = 1;
