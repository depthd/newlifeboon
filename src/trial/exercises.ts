import type { Car, Controls } from '../car/car.ts';
import type { Passport } from '../car/passport.ts';
import type { Spot } from '../car/ground.ts';
import { laneOffset, pointAt, practiceLaneCenter, progressAt } from './course.ts';
import { SLIDE_DURATION, slideExerciseInput, slideExercisePhase, type SlideAssist } from './road-feel.ts';
import { MUD_DEMO_SECONDS, MUD_GENTLE_GAS } from './mud.ts';

export type Exercise = 'road' | 'weight' | 'slide' | 'offroad' | 'mud' | 'tow';
export const rough = (exercise: Exercise) => exercise === 'offroad' || exercise === 'mud' || exercise === 'tow';
const asphalt: Spot = { height: 0, nx: 0, ny: 1, nz: 0, material: 'asphalt' };
export const padGround = () => asphalt;
export const degrees = (rad: number) => rad * 180 / Math.PI;
export function sideslip(car: Car) {
  const forward = car.vx * Math.cos(car.yaw) + car.vz * Math.sin(car.yaw);
  const right = -car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw);
  return Math.hypot(forward, right) < 1 ? 0 : degrees(Math.atan2(right, Math.abs(forward)));
}
export const demoTime: Record<Exercise, number> = { road: 100, weight: 9, slide: SLIDE_DURATION, offroad: 28, mud: MUD_DEMO_SECONDS, tow: 16 };
export const guide: Record<Exercise, string> = {
  road: 'Держись в правой полосе. Небольшой поворот обода меняет положение машины относительно разметки.',
  weight: 'Разгонись, переложи руль в обе стороны, затем нажми пробел. Следи за крышей и зазорами над колёсами справа.',
  slide: 'На площадке поверни вправо и добавь газ. Попробуй обе настройки помощи с тем же входом.',
  offroad: 'Езжай прямо малым газом. Следи за ходом каждого колеса и попробуй блокировку на скользком участке.',
  mud: 'Попробуй проехать по своей колее или возьми плотнее к краю. Если колёса роют на месте, удерживай V, чтобы подтянуться к столбу.',
  tow: 'Плавно добавляй газ. Сначала выбери слабину троса, затем потяни вторую машину.',
};
export function demoHint(exercise: Exercise, t: number) {
  if (exercise === 'slide') return slideExercisePhase(t);
  if (exercise === 'weight') {
    if (t < 3.8) return 'Старт с газом · смотри, как поднимается нос';
    if (t < 5.8) return 'Перекладка · наблюдай за движением крыши относительно горизонта';
    if (t < 7.6) return 'Торможение · передняя подвеска сжимается';
    return 'Педаль отпущена · кузов успокаивается';
  }
  if (exercise === 'road') return 'Показ круга · руль и педали ведут машину по правой полосе';
  return guide[exercise];
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export function demoInput(exercise: Exercise, car: Car, p: Passport, t: number, aid: SlideAssist, offroadStart: string, fullMudThrottle: boolean): Controls {
  if (exercise === 'slide') return slideExerciseInput(t, p, aid);
  const input = { steer: 0, throttle: 0, brake: 0, assist: true, autoReverse: false, handbrake: false };
  if (exercise === 'mud') return { ...input, throttle: fullMudThrottle ? 1 : MUD_GENTLE_GAS, assist: false };
  if (exercise === 'offroad' && offroadStart === 'lock') return { ...input, throttle: 0.75, assist: false };
  if (exercise === 'road') {
    const s = progressAt(car.x, car.z);
    const ahead = pointAt(s + 7);
    const dx = ahead.x + Math.sin(ahead.yaw) * practiceLaneCenter - car.x;
    const dz = ahead.z - Math.cos(ahead.yaw) * practiceLaneCenter - car.z;
    const lateral = dz * Math.cos(car.yaw) - dx * Math.sin(car.yaw);
    input.steer = clamp(Math.atan2(2 * p.wheelbase * lateral, dx * dx + dz * dz) / p.steerLock, -1, 1);
    const speedError = 9.5 - Math.hypot(car.vx, car.vz);
    input.throttle = clamp(0.13 + speedError * 0.22, 0, 0.75);
    input.brake = clamp(-speedError * 0.18, 0, 0.45);
  } else if (exercise === 'weight') {
    input.throttle = t < 3.8 ? 0.83 : 0;
    if (t >= 3.8 && t < 5.8) input.steer = 0.26 * Math.sin(Math.PI * (t - 3.8));
    input.brake = t >= 5.8 && t < 7.6 ? 0.95 : 0;
  } else {
    const target = exercise === 'tow' ? 2.25 : 1.7;
    const error = target - Math.hypot(car.vx, car.vz);
    input.throttle = clamp(0.16 + 0.4 * error, 0, 0.63);
    input.brake = clamp(-error * 0.26, 0, 0.65);
  }
  return input;
}
export function laneDeviation(car: Car) { return practiceLaneCenter - laneOffset(car.x, car.z); }
