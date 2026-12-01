import { точкаКузова, type Car } from '../car/car.ts';
import { scale, type Вектор } from '../car/contact-math.ts';
import { доНоса, type Passport } from '../car/passport.ts';
import { applyImpulse, atPoint } from '../car/two-body.ts';

// Одна размеченная опора на плотной обочине грязевой ванны.
export const MUD_ANCHOR = { x: 59, z: -9.6 };
const maxLength = 22, minLength = 2.4;
const stiffness = 60000, damping = 2800, pullLimit = 12000, drumSpeed = 0.42;

export function createWinch(groundHeight: number) {
  return { anchor: { ...MUD_ANCHOR, y: groundHeight + 0.6 }, attached: false, tensionN: 0, lengthM: 0 };
}
export type Winch = ReturnType<typeof createWinch>;
export const frontHitch = (car: Car, p: Passport) => точкаКузова(car, доНоса(p), 0.46 - p.cgHeight, 0);

export function detachWinch(winch: Winch) {
  winch.attached = false;
  winch.lengthM = 0;
  winch.tensionN = 0;
}

export function attachWinch(winch: Winch, hitch: Вектор): boolean {
  if (winch.attached) return true;
  const range = Math.hypot(winch.anchor.x - hitch.x, winch.anchor.y - hitch.y, winch.anchor.z - hitch.z);
  if (range < minLength || range + 0.12 > maxLength) return false;
  winch.lengthM = range + 0.12;
  winch.attached = true;
  return true;
}

/** Барабан держит выбранную длину после отпускания. Тяга через проушину
 * меняет линейную и угловую скорости. Столб воспринимает реакцию земли. */
export function stepWinch(winch: Winch, car: Car, p: Passport, reelIn: boolean, dt: number) {
  if (!winch.attached || dt <= 0) return;
  if (reelIn) {
    const speed = drumSpeed * Math.max(0, 1 - winch.tensionN / pullLimit);
    winch.lengthM = Math.max(minLength, winch.lengthM - speed * dt);
  }
  winch.tensionN = 0;
  const hitch = frontHitch(car, p), a = winch.anchor;
  const delta = { x: a.x - hitch.x, y: a.y - hitch.y, z: a.z - hitch.z };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  if (distance <= winch.lengthM) return;
  const axis = scale(delta, 1 / distance);
  const point = atPoint(car, p, hitch, axis);
  const correction = damping + stiffness * dt;
  const force = (stiffness * (distance - winch.lengthM) - correction * point.speed)
    / (1 + correction * dt * point.inverseMass);
  // Если тяга превышена, фрикцион сдаёт трос. За последним витком связь теряется.
  if (force > pullLimit) {
    winch.lengthM = Math.max(winch.lengthM, distance - pullLimit / stiffness);
    if (winch.lengthM > maxLength) { detachWinch(winch); return; }
  }
  winch.tensionN = Math.max(0, Math.min(pullLimit, force));
  applyImpulse(car, p, axis, point.angular, winch.tensionN * dt);
}
