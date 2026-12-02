import { add, dot, scale, type Вектор } from './contact-math.ts';
import { type Tyre, tyreForce, peakForce, SURFACE_GRIP } from './tyre.ts';
import { primaryPatch } from './wheel-contact.ts';
import type { Wheel } from './car.ts';
import type { RigidContact } from './contact-impulse.ts';

/** Use the same instantaneous contact motion for friction, shaft torque and terrain. */
export function patchForces(
  w: Wheel,
  tyre: Tyre,
  axle: 0 | 1,
  up: Вектор,
  dt: number,
  brakeHold: number,
  contacts: RigidContact[],
  apply: (point: Вектор, force: Вектор) => void,
) {
  let axialForce = 0,
    reactionTorque = 0,
    churnPerMetre = 0;
  let slip = 0,
    angle = 0,
    use = 0;
  const patches = w.patches!;
  const main = primaryPatch(patches);
  w.material = main?.material ?? 'air';
  w.soil = main?.soil;
  for (const patch of patches) {
    const share = patch.loadN / w.load;
    const creepMps = 1.4;
    const ref = Math.max(creepMps, Math.abs(patch.alongMps));
    const treadSpeed = patch.treadRelativeMps + patch.alongMps;
    const transport = Math.max(ref, Math.abs(treadSpeed));
    const slipTarget = patch.treadRelativeMps / ref;
    const response = -Math.expm1((-ref * dt) / tyre.relaxation);
    // Once the tread slides, excess motion is dissipated at the ground. Only
    // the adhesion range can remain as a recoverable difference in slip.
    const lag = Math.max(-tyre.peakSlip, Math.min(tyre.peakSlip, patch.slip - slipTarget));
    patch.slip = slipTarget + Math.exp(-transport * dt / tyre.relaxation) * lag;
    patch.angle += response * (Math.atan2(patch.lateralMps, ref) - patch.angle);
    const grip = patch.soil?.grip ?? SURFACE_GRIP[patch.material] ?? 1;
    const parked = brakeHold > 0 && w.spin === 0 && Math.hypot(patch.alongMps, patch.lateralMps) < 1.4;
    // Damping the rate of tread deformation lets a coasting wheel settle at
    // rolling speed. This term vanishes in steady slip. Its influence fades
    // as the contact traverses the relaxation length in less than 20 ms.
    const dampingTime = 0.020;
    const damping = dampingTime * creepMps / (tyre.relaxation + dampingTime * transport);
    const effectiveSlip = patch.slip + damping * (slipTarget - patch.slip);
    const friction = parked
      ? { x: 0, y: 0, use: 0 }
      : tyreForce(tyre, { load: w.load, slip: effectiveSlip, angle: patch.angle, grip }, axle);
    const traction = friction.x * share,
      lateral = friction.y * share;
    const resistance =
      ((patch.soil?.resistance ?? 0) * patch.loadN * patch.alongMps) / Math.max(0.13, Math.abs(patch.alongMps));
    patch.use = friction.use;
    patch.longitudinalForceN = traction - resistance;
    patch.lateralForceN = lateral;
    const force = add(
      scale(patch.normal, patch.loadN),
      add(scale(patch.forward, patch.longitudinalForceN), scale(patch.right, patch.lateralForceN)),
    );
    apply(patch.point, force);
    axialForce += dot(force, up);
    reactionTorque += traction * patch.rollingRadiusM;
    const overrun = Math.max(0, Math.abs(treadSpeed) - Math.abs(patch.alongMps));
    churnPerMetre +=
      share * Math.sign(w.spin) * 900 * overrun ** 2 * (patch.soil?.depth ?? 0) * patch.rollingRadiusM;
    if (parked) {
      const peak = peakForce(tyre, grip, w.load);
      const reserve = Math.min(
        peak.x,
        peak.y * (tyre.lateralGripByAxle?.[axle] ?? 1),
        brakeHold / Math.max(0.02, Math.abs(patch.rollingRadiusM)),
      );
      contacts.push({
        point: patch.point,
        normal: patch.normal,
        depth: 0,
        friction: 0,
        parkingGrip: reserve * share * dt,
      });
    }
    slip += share * patch.slip;
    angle += share * patch.angle;
    use += share * friction.use;
  }
  w.slip = slip;
  w.angle = angle;
  w.use = use;
  return {
    axialForce,
    reactionTorque,
    churnPerMetre,
    along: main?.alongMps ?? 0,
    radius: main?.rollingRadiusM ?? w.radius,
  };
}
