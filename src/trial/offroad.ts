import { createCar, PHYSICS_STEP, step, изУглов, подвесить, точкаКузова, центрКолеса, type Car, type Controls } from '../car/car.ts';
import { scale, type Вектор } from '../car/contact-math.ts';
import { atPoint, applyImpulse, resolveBodyPair } from '../car/two-body.ts';
import type { Spot } from '../car/ground.ts';
import { доНоса, LOGAN, NIVA, type Passport } from '../car/passport.ts';

export const OFFROAD_START = { x: 0, z: 0, yaw: 0 };
/** Передняя ось стоит на глине, задняя на камне, обе на подъёме. */
export const LOCK_START = { x: 78.5, z: 0, yaw: 0 };
export const OFFROAD_OBSTACLES = [
  { id: 'grade', label: 'Каменный подъём', x: 14, z: 0, length: 18, width: 6 },
  { id: 'ruts', label: 'Глубокая колея', x: 33, z: 0, length: 14, width: 6 },
  { id: 'mud', label: 'Мокрая глина', x: 48, z: 0, length: 12, width: 6 },
  { id: 'articulation', label: 'Диагональные гребни', x: 64, z: 0, length: 14, width: 6 },
  { id: 'split', label: 'Подъём с глиной', x: 79, z: 0, length: 12, width: 6 },
] as const;

const smooth = (t: number) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
const hump = (x: number, start: number, end: number) =>
  x <= start || x >= end ? 0 : Math.sin(Math.PI * (x - start) / (end - start)) ** 2;

function terrainHeight(x: number, z: number): number {
  const edge = 1 - smooth((Math.abs(z) - 3) / 3);
  const climb = 1.52 * hump(x, 5, 23); // максимум 26.5 % в середине склона
  const rut = -0.18 * Math.exp(-((Math.abs(z) - 0.76) ** 2) / 0.095) * hump(x, 26, 40);
  const holes = -0.10 * (hump(x + z * 0.23, 44, 47) + hump(x - z * 0.32, 49, 52));
  const ridges = 0.32 * (hump(x, 58, 61) + hump(x, 63, 66)) * smooth((z + 0.45) / 0.9)
    + 0.32 * (hump(x, 60.5, 63.5) + hump(x, 65.5, 68.5)) * smooth((0.45 - z) / 0.9);
  const split = 2.1 * hump(x, 74, 90);
  return edge * (climb + rut + holes + ridges + split);
}

const cell = 0.25, x0 = -24, z0 = -12, nx = 513, nz = 97;
const heights = new Float32Array(nx * nz);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++)
  heights[j * nx + i] = terrainHeight(x0 + cell * i, z0 + cell * j);

function surface(x: number, z: number): Spot['material'] {
  if (Math.abs(z) > 3.5) return 'grass';
  if ((x > 44 && x < 47) || (x > 49 && x < 52) || (x >= 79 && x < 80.5)) return 'mud';
  if ((x > 5 && x < 23) || (x >= 74 && x <= 90)) return 'rock';
  if (x >= 26 && x <= 40) return 'gravel';
  return 'dirt';
}

/** Высота и нормаль одной грани сетки 25 см, отрисовка читает те же высоты. */
export function offroadGround(x: number, z: number): Spot {
  const gx = (x - x0) / cell, gz = (z - z0) / cell;
  const i = Math.floor(gx), j = Math.floor(gz), material = surface(x, z);
  if (i < 0 || j < 0 || i >= nx - 1 || j >= nz - 1) return { height: 0, nx: 0, ny: 1, nz: 0, material };
  const a = j * nx + i, u = gx - i, v = gz - j;
  const h00 = heights[a], h10 = heights[a + 1], h01 = heights[a + nx], h11 = heights[a + nx + 1];
  const dx = u >= v ? h10 - h00 : h11 - h01;
  const dz = u >= v ? h11 - h10 : h01 - h00;
  const len = Math.hypot(dx, cell, dz);
  return { height: h00 + dx * u + dz * v, nx: -dx / len, ny: cell / len, nz: -dz / len, material };
}

const coasting: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, assist: false,
  autoReverse: false, neutral: true };
export function createOffroadCar(passport: Passport = NIVA, start = OFFROAD_START, ground = offroadGround): Car {
  const car = createCar(passport, start.x, start.z, start.yaw);
  // Ставим все четыре колеса сразу на склон. Иначе на старте горизонтальный
  // передний бампер оказывается в земле, а демпфер видит мгновенную ступень.
  const spot = ground(car.x, car.z);
  const cos = Math.cos(start.yaw), sin = Math.sin(start.yaw);
  const pitch = Math.atan2(-spot.nx * cos - spot.nz * sin, spot.ny);
  const roll = Math.asin(Math.max(-1, Math.min(1, -spot.nx * sin + spot.nz * cos)));
  car.q = изУглов(start.yaw, pitch, roll);
  car.y = spot.height + passport.cgHeight / spot.ny;
  car.placed = true;
  подвесить(car, passport);
  for (const w of car.wheels) {
    const free = центрКолеса(car, w, 0);
    w.groundPrev = ground(free.x, free.z).height;
  }
  const parking = { ...coasting, handbrake: true };
  // Перед отпусканием тормоза колёса стоят на заданной отметке. Кузов успевает
  // осесть и наклониться даже на горке, без накопленного разбега назад.
  for (let n = 0; n < 480; n++) {
    step(car, passport, passport.шина, ground, parking, PHYSICS_STEP);
    car.x = start.x; car.z = start.z; car.vx = 0; car.vz = 0;
  }
  return car;
}

export interface TowRig {
  car: Car;
  trailer: Car;
  passport: Passport;
  towedPassport: Passport;
  ropeLength: number;
  tensionN: number;
}

function hitch(car: Car, p: Passport, rear: boolean): Вектор {
  return точкаКузова(car, доНоса(p) - (rear ? p.length : 0), 0.44 - p.cgHeight, 0);
}
export function towEndpoints(rig: TowRig): { a: Вектор; b: Вектор } {
  return { a: hitch(rig.car, rig.passport, true), b: hitch(rig.trailer, rig.towedPassport, false) };
}

export function createTowRig(passport: Passport = NIVA, towedPassport: Passport = LOGAN): TowRig {
  const ropeLength = 4;
  const car = createOffroadCar(passport);
  const gap = ropeLength - 1; // метр слабины перед первым натяжением
  const trailerX = car.x + доНоса(passport) - passport.length - gap - доНоса(towedPassport);
  const trailer = createOffroadCar(towedPassport, { x: trailerX, z: car.z, yaw: 0 });
  return { car, trailer, passport, towedPassport, ropeLength, tensionN: 0 };
}

/** Упругая буксировочная стропа. Возвращает силу в Н, интегрируя равные
 * и противоположные импульсы в проушинах. Коэффициенты стенда: при
 * медленном растяжении на 10 см сила 4.5 кН; демпфер гасит рывок. */
export function towImpulse(car: Car, p: Passport, trailer: Car, other: Passport, ropeLength: number, dt: number): number {
  const a = hitch(car, p, true), b = hitch(trailer, other, false);
  const delta = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  if (dt <= 0 || distance <= ropeLength || distance === 0) return 0;
  const n = scale(delta, 1 / distance);
  const tractor = atPoint(car, p, a, n), load = atPoint(trailer, other, b, n);
  const stiffness = 45000, damping = 3000, implicitDamping = damping + stiffness * dt;
  const tension = Math.max(0, (stiffness * (distance - ropeLength) + implicitDamping * (load.speed - tractor.speed))
    / (1 + implicitDamping * dt * (tractor.inverseMass + load.inverseMass)));
  applyImpulse(car, p, n, tractor.angular, tension * dt);
  applyImpulse(trailer, other, n, load.angular, -tension * dt);
  return tension;
}

export function stepTowRig(rig: TowRig, controls: Controls, dt: number, towedControls: Controls = coasting): void {
  step(rig.car, rig.passport, rig.passport.шина, offroadGround, controls, dt);
  step(rig.trailer, rig.towedPassport, rig.towedPassport.шина, offroadGround, towedControls, dt);
  resolveBodyPair(rig.car, rig.passport, rig.trailer, rig.towedPassport);
  rig.tensionN = towImpulse(rig.car, rig.passport, rig.trailer, rig.towedPassport, rig.ropeLength, dt);
}
