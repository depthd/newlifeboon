import type { Car, Controls } from './car.ts';
import { engineTorque, type Passport } from './passport.ts';

const radiansPerRpm = Math.PI / 30;
const unit = (value: number) => Math.min(1, Math.max(0, value));

/** A flying start may supply body and wheel speeds but leave the parked
 * defaults on the crank and gear lever. Match an already rolling driveline
 * once at placement; do not touch an explicitly selected gear or free fall. */
export function matchRollingStart(car: Car, p: Passport, input: Controls) {
  if (input.neutral || car.reverse || car.gear !== 0 || car.rpm !== p.idleRpm) return;
  const speed = car.vx * Math.cos(car.yaw) + car.vz * Math.sin(car.yaw);
  const [left, right] = p.привод === 'перед' ? car.wheels.slice(0, 2) : car.wheels.slice(2);
  const carrier = (left.spin + right.spin) / 2;
  if (speed < 3 || Math.abs(speed - carrier * left.radius) > 0.1 * speed) return;
  const rpmPerRatio = carrier * p.finalDrive / radiansPerRpm;
  const shift = p.переключение.вверх * (0.44 + 0.56 * input.throttle);
  while (car.gear + 1 < p.gears.length && rpmPerRatio * p.gears[car.gear] > shift) car.gear++;
  car.rpm = Math.max(p.idleRpm, rpmPerRatio * p.gears[car.gear]);
  car.clutchEngagement = 1;
}

/** Manual gearbox with an automatic driver. The crankshaft has its own
 * angular momentum. Driver clutch pressure and shift timing are estimates. */
export function engineStep(car: Car, p: Passport, input: Controls, pedal: number, transfer: number,
  carrier: number, dt: number): number {
  const box = p.clutch!;
  // The driver cannot cycle a clutch or change gear at the frequency of a traction regulator.
  if (box.driver) {
    const response = pedal > car.driverPedal ? box.driver.demandRiseS : box.driver.demandFallS;
    car.driverPedal = pedal + (car.driverPedal - pedal) * Math.exp(-dt / response);
  } else car.driverPedal = pedal;
  const demand = car.driverPedal;
  const ratioForGear = () => (car.reverse ? -box.reverseRatio : p.gears[car.gear]) * p.finalDrive * transfer;
  let ratio = ratioForGear();
  const shaftRpm = carrier * ratio / radiansPerRpm;
  const forwardSpeed = car.vx * Math.cos(car.yaw) + car.vz * Math.sin(car.yaw);
  const meanRadius = p.привод === 'полный' ? (p.wheelFront.radius + p.wheelRear.radius) / 2
    : p.привод === 'перед' ? p.wheelFront.radius : p.wheelRear.radius;
  const roadWheelRpm = forwardSpeed / meanRadius / radiansPerRpm;
  car.shiftLeft = Math.max(0, car.shiftLeft - dt);
  if (!input.neutral && !car.reverse && !car.shiftLeft) {
    // At small pedal openings a driver shifts earlier. Fixed-gear benches can
    // disable this driver by setting the upper/lower shift thresholds to ∞/0.
    const up = p.переключение.вверх * (0.44 + 0.56 * demand);
    const down = p.переключение.вниз * (0.63 + 0.37 * demand);
    // A spinning wheel can reach shift rpm while the chassis is stationary.
    // The automatic driver accepts the next ratio only if ground speed would
    // keep that gear above its downshift threshold once the tyres catch.
    const nextGear = p.gears[car.gear + 1];
    const shiftRpm = box.driver ? Math.min(shaftRpm, roadWheelRpm * ratio) : shaftRpm;
    if (shiftRpm > up && nextGear && roadWheelRpm * nextGear * p.finalDrive * transfer > down) {
      car.gear++;
      car.shiftLeft = .25;
    } else if (shaftRpm < down && car.gear > 0) {
      car.gear--;
      car.shiftLeft = .20;
    }
    ratio = ratioForGear();
  }
  const ceiling = car.reverse ? 3500 : p.cutoffRpm;
  car.limiterActive = car.rpm >= ceiling;
  const fueling = car.shiftLeft > 0 || car.limiterActive ? 0 : pedal;
  // A butterfly's flow area is nonlinear in pedal angle. Approximate the
  // net full-load data with an estimated part-load pumping loss.
  const air = fueling * (1 + .45 * (1 - fueling));
  const wide = engineTorque(p, car.rpm);
  const dragScale = box.dragScale ?? 1;
  const loss = (6 + .0034 * car.rpm) * dragScale;
  const idle = Math.max(0, Math.min(32 * dragScale, loss + (p.idleRpm - car.rpm) * .17));
  const combustion = Math.max(air * (wide + loss), idle);
  const net = combustion - loss;
  car.engineThrottle = pedal;
  car.engineTorqueNm = Math.max(0, net);
  car.engineLoad = unit(car.engineTorqueNm / wide);
  car.netEngineLoad = Math.max(-1, Math.min(1, net / wide));
  car.clutchTorqueNm = 0;
  car.rpm = Math.max(0, car.rpm + net * dt / (p.engineInertia * radiansPerRpm));

  // The driver meters the axial clamping force on takeoff, then fully releases
  // the pedal as the gearbox input catches the crankshaft. Closing at a finite
  // rate avoids an instantaneous rpm jump when the next ratio is selected.
  const launch = p.idleRpm + box.launchRiseRpm * demand;
  // With the pedal released the driver declutches near a stop, even if a
  // wheel is spinning in a hole. Otherwise the idle governor keeps digging.
  const rollingRpm = Math.min(shaftRpm, roadWheelRpm * ratio);
  const takeoff = unit(demand / .08);
  const rolling = unit((rollingRpm - launch + 180 * takeoff) / 400);
  const slipping = unit((car.rpm - launch + 320) / 600) * takeoff;
  const target = Math.max(rolling,slipping);
  car.clutchEngagement = input.neutral || car.shiftLeft > 0 ? 0
    : Math.max(car.clutchEngagement - (box.driver?.releasePerSecond ?? Infinity) * dt,
      Math.min(target, car.clutchEngagement + dt * 5));
  return input.neutral || car.shiftLeft > 0 ? 0 : ratio;
}

/** One bounded dry-friction impulse. Slip couples the crankshaft to the mean
 * of the driven wheel speeds. Do not reflect the inertia onto the wheels
 * again: the equal/opposite crank impulse already accounts for it. */
export function applyClutch(car: Car, p: Passport, ratio: number, delta: number[], brakes: number[], dt: number) {
  if (!ratio || !car.clutchEngagement) return;
  const count = p.привод === 'полный' ? 4 : 2;
  let carrier = 0, inverse = 0;
  for (let i=0; i<4; i++) {
    const wheel = car.wheels[i];
    if (!wheel.driven) continue;
    const free = wheel.spin + delta[i];
    carrier += Math.sign(free) * Math.max(0, Math.abs(free) - brakes[i]) / count;
    inverse += 1 / (count * count * wheel.inertia);
  }
  const slip = car.rpm * radiansPerRpm - carrier * ratio;
  const efficiency = slip >= 0 ? p.driveline : 1 / p.driveline;
  const impulse = slip / (1 / p.engineInertia + ratio * ratio * inverse * efficiency);
  const limit = p.clutch!.capacityNm * car.clutchEngagement * dt;
  const applied = Math.max(-limit, Math.min(limit, impulse));
  car.rpm = Math.max(0, car.rpm - applied / (p.engineInertia * radiansPerRpm));
  car.clutchTorqueNm = applied / dt;
  for (const [i, wheel] of car.wheels.entries()) {
    if (wheel.driven) delta[i] += applied * ratio * efficiency / (count * wheel.inertia);
  }
}
