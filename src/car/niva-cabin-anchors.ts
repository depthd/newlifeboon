import { add, cross, dot, scale, subtract, type Вектор } from './contact-math.ts';
import { доНоса, frontArm, type Passport } from './passport.ts';

/** Body-local metres, +X nose, +Y roof, +Z right. Origin is the model centre of mass.
 * Anchoring to the front axle keeps the cabin fixed in the shell when CG estimates change.
 * The steering location comes from a 21213 projection; eye and seat position are estimates.
 * See docs/niva-contact-engineering.md for the drawing, landmarks and uncertainties. */
export function nivaCabinAnchors(p: Passport) {
  const x = frontArm(p) - 0.9;
  const z = -0.332;
  const rakeRad = Math.PI / 6;
  return {
    eye: { x: доНоса(p) - p.глаз[0], y: p.глаз[1] - p.cgHeight, z },
    hub: { x, y: 1.04 - p.cgHeight, z },
    rimRadiusM: 0.193,
    rimRight: { x: 0, y: 0, z: 1 },
    rimUp: { x: Math.sin(rakeRad), y: Math.cos(rakeRad), z: 0 },
  };
}

type Anchors = ReturnType<typeof nivaCabinAnchors>;

/** Match the cabin's angle convention: zero on the right, positive toward the bottom. */
export function nivaRimPoint(cabin: Anchors, angle: number, radius = cabin.rimRadiusM) {
  return add(
    cabin.hub,
    add(scale(cabin.rimRight, radius * Math.cos(angle)), scale(cabin.rimUp, -radius * Math.sin(angle))),
  );
}

/** Accept a body-local camera ray; the caller sets the allowed grip band around the rim. */
export function nivaRimHit(cabin: Anchors, origin: Вектор, direction: Вектор) {
  const normal = cross(cabin.rimRight, cabin.rimUp);
  const denominator = dot(normal, direction);
  if (Math.abs(denominator) < 1e-8) return null;
  const distance = dot(normal, subtract(cabin.hub, origin)) / denominator;
  if (distance <= 0) return null;
  const offset = subtract(add(origin, scale(direction, distance)), cabin.hub);
  const right = dot(offset, cabin.rimRight),
    down = -dot(offset, cabin.rimUp);
  return { radiusM: Math.hypot(right, down), angle: Math.atan2(down, right) };
}
