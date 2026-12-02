import type { Car, ПозаКузова, Sampler, Wheel } from './car.ts';
import { cross, dot, повернуть, type Вектор } from './contact-math.ts';
import type { Spot } from './ground.ts';
import type { Passport, SuspensionGeometry } from './passport.ts';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const vertical = { x: 0, y: 1, z: 0 };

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

function configureWheels(car: Car, p: Passport, geometry: SuspensionGeometry, staticTravel: number) {
  const [fl, fr, rl, rr] = car.wheels;
  for (const w of [fl, fr]) {
    // Equal compression gives inward camber on both sides; positive axle angle means right end up.
    w.axleTilt =
      Math.sign(w.right) * clamp((w.travel - staticTravel) * geometry.frontCamberGain, -0.14, 0.14);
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

/** Lowest point of a rounded tread along a plane normal, relative to its hub. */
function treadOffset(axis: Вектор, normal: Вектор, radius: number, crown: number): Вектор {
  const component = clamp(dot(axis, normal), -1, 1);
  const projected = Math.sqrt(Math.max(0, 1 - component * component));
  const length = projected > 1e-7 ? (radius - crown) / projected : 0;
  return {
    x: -normal.x * crown - (normal.x - component * axis.x) * length,
    y: -normal.y * crown - (normal.y - component * axis.y) * length,
    z: -normal.z * crown - (normal.z - component * axis.z) * length,
  };
}

interface Support {
  readonly spot: Spot;
  readonly offset: Вектор;
  readonly desiredTravel: number;
}

const treadArc = [-0.8, -0.4, 0, 0.4, 0.8].map(angle => [Math.sin(angle), Math.cos(angle)]);

function supportAt(car: Car, w: Wheel, crown: number, sample: Sampler, bodyUp: Вектор): Support {
  const hub = suspensionHub(car, w, w.travel);
  const axle = wheelAxle(car, w);
  const at = (offset: Вектор) => {
    const spot = sample(hub.x + offset.x, hub.z + offset.z);
    const alignment = bodyUp.x * spot.nx + bodyUp.y * spot.ny + bodyUp.z * spot.nz;
    const lift =
      spot.present === false || alignment <= 0.15
        ? -Infinity
        : ((spot.height - hub.y - offset.y) * spot.ny) / alignment;
    return { spot, offset, desiredTravel: w.travel + lift };
  };
  const bottom = at(treadOffset(axle, vertical, w.radius, crown));
  if (bottom.spot.present === false) return bottom;
  let best = bottom;
  if (bottom.spot.soil) {
    // At a lip the plane under the centre can be flat or already below the
    // wheel while the leading/trailing edge is still supported. Probe the
    // rounded underside; every candidate is tested against its actual facet.
    const forward = повернуть(car.q, { x: Math.cos(w.steer), y: 0, z: Math.sin(w.steer) });
    const up = cross(axle, forward);
    for (const [sin, cos] of treadArc) for (const side of [-0.75, 0, 0.75]) {
      const r = w.radius - crown + crown * Math.sqrt(1 - side * side);
      const lateral = crown * side;
      const probe = at({
        x: r * (forward.x * sin - up.x * cos) + axle.x * lateral,
        y: r * (forward.y * sin - up.y * cos) + axle.y * lateral,
        z: r * (forward.z * sin - up.z * cos) + axle.z * lateral,
      });
      if (probe.desiredTravel > best.desiredTravel) best = probe;
    }
  }
  if (Math.abs(best.spot.nx) + Math.abs(best.spot.nz) < 1e-7) return best;
  const n = { x: best.spot.nx, y: best.spot.ny, z: best.spot.nz };
  const tangent = at(treadOffset(axle, n, w.radius, crown));
  return tangent.desiredTravel > best.desiredTravel ? tangent : best;
}

/** Quasi-static road contact; wheel travel, projected track, and tangency are mutually dependent. */
export function solveSuspensionGeometry(
  car: Car,
  p: Passport,
  geometry: SuspensionGeometry,
  sample: Sampler,
  maximum: number,
  staticTravel: number,
): Support[] {
  const up = повернуть(car.q, vertical);
  const contacts: Support[] = [];
  const solve = () => {
    configureWheels(car, p, geometry, staticTravel);
    for (let i = 0; i < 4; i++) {
      contacts[i] = supportAt(
        car,
        car.wheels[i],
        (i < 2 ? p.wheelFront : p.wheelRear).width / 2,
        sample,
        up,
      );
    }
  };
  for (let pass = 0; pass < 5; pass++) {
    solve();
    let change = 0;
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i],
        requested = contacts[i].desiredTravel;
      const travel = up.y > 0.2 && (w.down || requested <= maximum) ? clamp(requested, 0, maximum) : 0;
      change = Math.max(change, Math.abs(travel - w.travel));
      w.travel = travel;
    }
    if (change < 1e-6) break;
  }
  solve();
  return contacts;
}

/**
 * Rear spring seats are inboard on the rigid tube. Interpolate hub displacement
 * and velocity to the seats, then use the transpose of the same mapping to return
 * seat forces to the hubs. This preserves virtual work and total vertical force.
 */
export function liveAxleLoads(
  left: Wheel,
  right: Wheel,
  leftRate: number,
  rightRate: number,
  spring: { k: number; c: number },
  motionRatio: number,
  contactStiffness: number,
): [number, number] {
  const outer = (1 + motionRatio) / 2,
    inner = 1 - outer;
  const l = left.travel * spring.k + leftRate * spring.c;
  const r = right.travel * spring.k + rightRate * spring.c;
  const leftSeat = Math.max(0, l * outer + r * inner);
  const rightSeat = Math.max(0, l * inner + r * outer);
  // At full droop the beam can already carry opposite spring load. Transfer it
  // gradually as the tread rises off the droop stop, avoiding a force discontinuity.
  return [
    left.down ? Math.min(outer * leftSeat + inner * rightSeat, contactStiffness * left.travel) : 0,
    right.down ? Math.min(inner * leftSeat + outer * rightSeat, contactStiffness * right.travel) : 0,
  ];
}
