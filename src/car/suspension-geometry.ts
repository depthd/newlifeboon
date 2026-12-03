import type { Car, ПозаКузова, Sampler, Wheel } from './car.ts';
import { add, scale, subtract, cross, повернуть, type Вектор } from './contact-math.ts';
import { bottomTravel, wheelPatches } from './wheel-contact.ts';
import type { Passport, RoadWheelGeometry, SuspensionGeometry } from './passport.ts';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const vertical = { x: 0, y: 1, z: 0 };
type Geometry = SuspensionGeometry | RoadWheelGeometry;

export function bodyPoint(pose: ПозаКузова, x: number, y: number, z: number): Вектор {
  const offset = повернуть(pose.q, { x, y, z });
  return { x: pose.x + offset.x, y: pose.y + offset.y, z: pose.z + offset.z };
}

export function suspensionHub(pose: ПозаКузова, w: Wheel, travel: number): Вектор {
  return bodyPoint(pose, w.ahead, w.крепление - w.rest + travel, w.right + w.hubShift);
}

function wheelAxle(pose: ПозаКузова, w: Wheel): Вектор {
  const cs = Math.cos(w.axleTilt);
  return повернуть(pose.q, {
    x: -Math.sin(w.steer) * cs,
    y: Math.sin(w.axleTilt),
    z: Math.cos(w.steer) * cs,
  });
}

/** The same orthonormal frame is used by the tread contact and the visible rim. */
export function wheelFrame(pose: ПозаКузова, w: Wheel) {
  const forward = повернуть(pose.q, { x: Math.cos(w.steer), y: 0, z: Math.sin(w.steer) });
  const axle = wheelAxle(pose, w);
  return { hub: suspensionHub(pose, w, w.travel), forward, up: cross(axle, forward), axle };
}

function configureWheels(car: Car, p: Passport, geometry: Geometry, staticTravel: readonly number[]) {
  const [fl, fr, rl, rr] = car.wheels;
  for (const w of [fl, fr]) {
    // Equal compression gives inward camber on both sides; positive axle angle means right end up.
    w.axleTilt = Math.sign(w.right) * clamp((w.travel - staticTravel[0]) * geometry.frontCamberGain, -0.14, 0.14);
  }
  if ('rearCamberGain' in geometry) {
    for (const w of [rl, rr])
      w.axleTilt = Math.sign(w.right) * clamp((w.travel - staticTravel[1]) * geometry.rearCamberGain, -0.14, 0.14);
    return;
  }
  // The two independent coordinates are the height of the beam centre and axle roll.
  // Spring travel specifies the vertical projection of the beam; its true length is fixed.
  const dy = rr.travel - rl.travel;
  const sine = clamp(dy / p.trackRear, -1, 1);
  const axleTilt = Math.asin(sine);
  const inset = ((1 - Math.sqrt(1 - sine * sine)) * p.trackRear) / 2;
  rl.hubShift = inset;
  rr.hubShift = -inset;
  rl.axleTilt = rr.axleTilt = axleTilt;
}

type CornerSpring = { k: number; c: number; mass: number };

/** Integrate four unsprung masses; rigid rear axle heave and roll retain distinct inertia. */
export function prepareSuspension(
  car: Car,
  p: Passport,
  geometry: Geometry,
  sample: Sampler,
  maximum: number,
  springs: readonly CornerSpring[],
  steerRate: number,
) {
  const gravity = 9.80665;
  const up = повернуть(car.q, vertical);
  const staticTravel = [0, 2].map(i => (springs[i].mass * gravity) / springs[i].k);
  const frameSpeed = (w: Wheel) => {
    const hub = suspensionHub(car, w, w.travel);
    const rotation = cross(car.вращение, { x: hub.x - car.x, y: hub.y - car.y, z: hub.z - car.z });
    return (car.vx + rotation.x) * up.x + (car.vy + rotation.y) * up.y + (car.vz + rotation.z) * up.z;
  };
  if (!car.wheels[0].verticalMotion) {
    // At spawn the radius in the passport is the rolling radius under nominal load.
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const travel = bottomTravel(
        wheelFrame(car, w),
        w,
        (i < 2 ? p.wheelFront : p.wheelRear).width / 2,
        up,
        sample,
      );
      w.travel = clamp(travel, 0, maximum);
      w.verticalMotion = { rate: 0, carrierSpeed: frameSpeed(w), tyreCompression: 0 };
    }
  }
  configureWheels(car, p, geometry, staticTravel);
  const velocity = car.wheels.map((w) => {
    const v = frameSpeed(w),
      state = w.verticalMotion!;
    // An acceleration of the body changes relative wheel speed without changing
    // wheel momentum. Using the measured delta also accounts for pitch and roll.
    const relative = state.rate + state.carrierSpeed - v;
    state.carrierSpeed = v;
    return relative;
  });
  const wheelSpring = (i: number, travel: number, rate: number) => {
    const { k, c } = springs[i];
    // Oil damper offers more resistance on extension than on compression.
    return k * travel + c * (rate < 0 ? 1.18 : 0.82) * rate;
  };
  const beam = 'rearSpringTrack' in geometry;
  const beamRatio = beam ? geometry.rearSpringTrack / p.trackRear : 1;
  const outer = (1 + beamRatio) / 2,
    inner = 1 - outer;
  const left = car.wheels[2].travel,
    right = car.wheels[3].travel;
  // B maps hub motion to the inboard seats; B transpose returns their reactions.
  const lf = wheelSpring(2, outer * left + inner * right, outer * velocity[2] + inner * velocity[3]);
  const rf = wheelSpring(3, inner * left + outer * right, inner * velocity[2] + outer * velocity[3]);
  const springForces = [
    wheelSpring(0, car.wheels[0].travel, velocity[0]),
    wheelSpring(1, car.wheels[1].travel, velocity[1]),
    outer * lf + inner * rf,
    inner * lf + outer * rf,
  ];
  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i],
      spring = springs[i];
    const over = Math.max(0, w.travel - p.suspension.travel);
    springForces[i] +=
      8 * spring.k * over + 0.45 * spring.c * Math.max(0, velocity[i]) * clamp(over / 0.025, 0, 1);
    // Progressive rebound buffer in the final 12 mm of droop.
    const stop = Math.max(0, 0.012 - w.travel);
    springForces[i] -= 9 * spring.k * stop + (0.5 * spring.c * Math.max(0, -velocity[i]) * stop) / 0.012;
  }
  for (const [a, b, bar] of [
    [0, 1, p.suspension.barFront],
    [2, 3, p.suspension.barRear],
  ]) {
    const twist = ((car.wheels[a].travel - car.wheels[b].travel) * bar) / 2;
    springForces[a] += twist;
    springForces[b] -= twist;
  }
  const rearTilt = car.wheels[2].axleTilt;
  const rearTiltRate = (velocity[3] - velocity[2]) / (p.trackRear * Math.max(0.1, Math.cos(rearTilt)));
  const corners = car.wheels.map((w, i) => {
    const frame = wheelFrame(car, w);
    const shiftRate = i < 2 || !beam ? 0 : (-Math.sign(w.right) * p.trackRear * Math.sin(rearTilt) * rearTiltRate) / 2;
    const relative = повернуть(car.q, { x: 0, y: velocity[i], z: shiftRate });
    const translation = { x: car.vx, y: car.vy, z: car.vz };
    const hubVelocity = add(add(translation, cross(car.вращение, subtract(frame.hub, car))), relative);
    const camberGain = i < 2 || beam ? geometry.frontCamberGain : geometry.rearCamberGain;
    const tiltRate =
      i >= 2 && beam
        ? rearTiltRate
        : Math.abs(w.axleTilt) < 0.14
          ? Math.sign(w.right) * camberGain * velocity[i]
          : 0;
    const carrierOmega = add(
      add(car.вращение, scale(frame.forward, -tiltRate)),
      scale(up, i < 2 ? -steerRate : 0),
    );
    const stiffness = beam ? geometry.rearContactStiffness : geometry.radialStiffness[i < 2 ? 0 : 1];
    w.freeRadius = w.radius + ((springs[i].mass + p.unsprung) * gravity) / stiffness;
    const patches = wheelPatches(
      w,
      frame,
      w.freeRadius,
      (i < 2 ? p.wheelFront : p.wheelRear).width / 2,
      sample,
      hubVelocity,
      carrierOmega,
      stiffness,
      p.unsprung,
      !beam,
    );
    w.patches = patches;
    w.load = patches.reduce((sum, patch) => sum + patch.loadN, 0);
    w.down = patches.length > 0;
    w.verticalMotion!.tyreCompression = Math.max(0, ...patches.map((p) => p.compressionM));
    return { hub: frame.hub, axialForce: 0 };
  });
  return { up, velocity, springForces, corners, staticTravel };
}

/** Split applied loads along the wheel guide and transmit its constraints at the hub. */
export function finishSuspension(
  car: Car,
  p: Passport,
  geometry: Geometry,
  maximum: number,
  state: ReturnType<typeof prepareSuspension>,
  dt: number,
  apply: (point: Вектор, force: Вектор) => void,
) {
  const { up, velocity, springForces, corners } = state;
  const accel = corners.map((corner, i) => (corner.axialForce - springForces[i]) / p.unsprung - 9.80665 * up.y);
  // A uniform beam has one third of the roll inertia of the same mass at
  // its ends; the remaining wheel-end masses retain their full roll inertia.
  const angularRatio = 'beamMassFraction' in geometry ? 1 - (2 * geometry.beamMassFraction) / 3 : 1;
  const heave = (accel[2] + accel[3]) / 2,
    roll = (accel[3] - accel[2]) / (2 * angularRatio);
  accel[2] = heave - roll;
  accel[3] = heave + roll;
  const stopDelta: number[] = [];
  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i];
    const trial = velocity[i] + accel[i] * dt;
    const final = clamp(trial, -w.travel / dt, (maximum - w.travel) / dt);
    stopDelta[i] = (trial - final) / dt;
    w.verticalMotion!.rate = final;
    w.travel = clamp(w.travel + final * dt, 0, maximum);
  }
  // Body receives the equal and opposite hard-stop impulse; the coupled
  // mass matrix includes both ends of a live axle.
  const stopHeave = (stopDelta[2] + stopDelta[3]) / 2,
    stopRoll = ((stopDelta[3] - stopDelta[2]) * angularRatio) / 2;
  stopDelta[2] = stopHeave - stopRoll;
  stopDelta[3] = stopHeave + stopRoll;
  for (let i = 0; i < 4; i++) {
    apply(corners[i].hub, scale(up, springForces[i] + p.unsprung * stopDelta[i] - corners[i].axialForce));
  }
  configureWheels(car, p, geometry, state.staticTravel);
}
