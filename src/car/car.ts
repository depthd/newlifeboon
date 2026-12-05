/**
 * Машина. Про экран не знает: ей дают опору под колёсами и положение органов
 * управления, она возвращает новое состояние. Считается без браузера —
 * значит её можно проверить из терминала и однажды считать на сервере.
 *
 * Ни одного правила про «занос», «снос» или «пробуксовку». Всё это —
 * следствия четырёх честно посчитанных пятен контакта. Устройство и вывод
 * формул: docs/how-cars-work.md.
 */

import { type Passport, bodyInertia, cornerSpring, доНоса, engineTorque, frontArm, rearArm, sprungMass } from './passport.ts';
import { bodyPoint, suspensionHub as центрКолеса, prepareSuspension, finishSuspension } from './suspension-geometry.ts';
export { wheelFrame, suspensionHub as центрКолеса } from './suspension-geometry.ts';
import { engineStep, applyClutch, matchRollingStart } from './manual-powertrain.ts';
import { coupleAwd } from './awd.ts';
import { type Tyre, SURFACE_GRIP, tyreForce, peakForce } from './tyre.ts';
import type { Spot } from './ground.ts';
import { type Вектор, type Кватернион, повернуть, вОсиКузова, cross, dot, add, scale, subtract } from './contact-math.ts';
export { type Вектор, type Кватернион, повернуть } from './contact-math.ts';
import { hullContacts } from './contacts.ts';
import { solveContacts, type RigidContact } from './contact-impulse.ts';
import { patchForces } from './patch-forces.ts';
import type { WheelPatch } from './wheel-contact.ts';
import { brakePressure } from './brakes.ts';

/** Общий шаг приложения и проверок: жёсткие контакты рассчитаны на 600 Гц. */
export const PHYSICS_STEP = 1 / 600;
export const driveFrameTime = (seconds: number) => Math.max(0, Math.min(0.15, seconds));

const G = 9.80665;
const AIR = 1.225;
/** Ниже этой скорости проскальзывание считать нельзя: деление на ноль. */
const CRAWL = 1.4;

export type SlideAssist = 'catch' | 'hold';

export interface Controls {
  /** Положение руля: −1 влево, +1 вправо. */
  readonly steer: number;
  readonly autoReverse?: boolean;
  /** Выбранное направление на внедорожном полигоне. Обе педали сохраняют назначение. */
  readonly direction?: 'forward' | 'reverse';
  /** Блокировка межосевого дифференциала и понижающий ряд раздатки 4×4. */
  readonly diffLock?: boolean;
  readonly lowRange?: boolean;
  /** Нейтраль при буксировке: вал двигателя отсоединён от колёс. */
  readonly neutral?: boolean;
  readonly throttle: number;
  readonly brake: number;
  readonly handbrake: boolean;
  /** Помощь рулю: предел по сцеплению и контрруль. См. `steerHelp`. */
  readonly assist: boolean;
  /** Режим помощи рулём в упражнении на занос. */
  readonly slideAssist?: SlideAssist;
}

export interface Wheel {
  /**
   * Где колесо стоит в машине: вперёд от центра масс и ВПРАВО, м.
   *
   * Право, а не влево: в осях мира право по ходу — это cross(вперёд, вверх)
   * = (−sin ψ, cos ψ). Раньше эта ось называлась «влево», и от одного
   * неверного названия наизнанку оказались руль и сторона движения трафика.
   */
  readonly ahead: number;
  readonly right: number;
  readonly radius: number;
  readonly inertia: number;
  /** Смещение ступицы поперёк относительно статического положения в кузове, м. */
  hubShift: number;
  /** Наклон оси вращения к кузову, рад: правый конец оси вверх положителен. */
  axleTilt: number;
  readonly driven: boolean;
  /** Вращение, рад/с. */
  spin: number;
  /** Фаза обода, рад, в том числе когда буксующее колесо опережает кузов. */
  spinAngle: number;
  /** Давление рабочего тормоза после регулятора ABS, от 0 до 1. */
  brakePressure: number;
  /** Сжатие подвески от свободного положения, м. Ноль — колесо висит. */
  travel: number;
  patches?: WheelPatch[];
  freeRadius?: number;
  verticalMotion?: { rate: number; carrierSpeed: number; tyreCompression: number };
  /** Свободная длина подвески, м. */
  rest: number;
  /** Высота земли под колесом на прошлом шаге — демпферу нужна скорость дороги. */
  groundPrev: number;
  /** Касается ли колесо земли. */
  down: boolean;
  /** Что под ним прямо сейчас. */
  load: number;
  slip: number;
  angle: number;
  /** Насколько выбрано сцепление: 1 — ровно на пределе. */
  use: number;
  steer: number;
  /**
   * Высота крепления подвески над центром масс в осях кузова, м. Место
   * колеса в мире не хранится — его считает `центрКолеса` из позы кузова.
   */
  крепление: number;
  material: string;
  soil?: Spot['soil'];
}

const ВПЕРЁД: Вектор = { x: 1, y: 0, z: 0 };
const ВВЕРХ: Вектор = { x: 0, y: 1, z: 0 };
const ВПРАВО: Вектор = { x: 0, y: 0, z: 1 };

/** Курс, тангаж (нос вверх +) и крен (правый борт вниз +) — из поворота. */
export function углы(q: Кватернион): { yaw: number; pitch: number; roll: number } {
  const f = повернуть(q, ВПЕРЁД), u = повернуть(q, ВВЕРХ), r = повернуть(q, ВПРАВО);
  return {
    yaw: Math.atan2(f.z, f.x),
    pitch: Math.asin(Math.max(-1, Math.min(1, f.y))),
    roll: Math.atan2(-r.y, u.y),
  };
}

/** Поворот из курса, тангажа и крена — тот же порядок, что у кузова на экране. */
export function изУглов(yaw: number, pitch = 0, roll = 0): Кватернион {
  const mul = (a: Кватернион, b: Кватернион): Кватернион => ({
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  });
  // курс — поворот вокруг вертикали на −курс: так нос (1, 0, 0) смотрит в (cos, 0, sin)
  const qy = { w: Math.cos(-yaw / 2), x: 0, y: Math.sin(-yaw / 2), z: 0 };
  const qx = { w: Math.cos(roll / 2), x: Math.sin(roll / 2), y: 0, z: 0 };
  const qz = { w: Math.cos(pitch / 2), x: 0, y: 0, z: Math.sin(pitch / 2) };
  return mul(qy, mul(qx, qz));
}

/**
 * Поза кузова — всё, из чего складывается положение любой его точки:
 * где центр масс и как кузов повёрнут.
 */
export interface ПозаКузова {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly q: Кватернион;
}

/**
 * ТОЧКА КУЗОВА в мире: (вперёд, вверх, вправо) от центра масс в осях
 * кузова, повёрнутая вместе с ним.
 *
 * Колесо — такая точка: крепление подвески плюс её длина вдоль оси кузова
 * «вниз». Поэтому место колеса НЕ ХРАНИТСЯ, а вычисляется отсюда — и
 * физикой, и показом. До 28.09 оно хранилось, ставилось линейно («плечо ×
 * угол») в начале шага, кузов двигался в конце, а показ вертел кузов
 * вокруг низа: в кувырке колесо уходило от кузова на 7.1 м (Алекс: «выпал
 * с карты — колёса отдаляются»). Колесо, отставшее от кузова, теперь
 * записать нечем.
 */
export function точкаКузова(поза: ПозаКузова, вперёд: number, вверх: number, вправо: number): Вектор {
  return bodyPoint(поза, вперёд, вверх, вправо);
}

/**
 * МАШИНА — твёрдое тело в 3D: центр масс, скорость, поворот (кватернион)
 * и угловая скорость в мире. До 28.09 поворот хранился тремя углами на
 * малых наклонах, и в кувырке модель ломалась: при тангаже 90° крен
 * вертит машину вокруг вертикали, и упор в землю раскручивал его до
 * −14705° (снято на живой странице). Курс, тангаж и крен теперь
 * вычисляются из поворота, а «вращение по курсу» — окно в угловую
 * скорость: им пользуются стены и удары о чужие машины.
 */
export interface Car extends ПозаКузова {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  q: Кватернион;
  /** Угловая скорость в осях мира, рад/с. */
  вращение: Вектор;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  /** Вращение по курсу, рад/с: + — курс растёт. Это вертикальная доля угловой скорости. */
  yawRate: number;
  steer: number;
  /** Запрос водителя до помощи и механического ограничения скорости руля, −1..1. */
  steeringInput: number;
  /** Вход neutral разъединяет привод. Поле neutral ниже относится к рулю. */
  transmissionNeutral: boolean;
  wheels: Wheel[];
  gear: number;
  reverse: boolean;
  rpm: number;
  /** Фактически приложенный положительный момент двигателя до коробки, Н·м. */
  engineTorqueNm: number;
  /** Момент на сцеплении (Н·м, может быть отрицательным), и давление 0..1. */
  clutchTorqueNm: number;
  clutchEngagement: number;
  /** Доля доступного момента (0 при переключении/отсечке), не нагрузка шины. */
  engineLoad: number;
  /** Signed crank torque fraction, including engine braking. */
  netEngineLoad: number;
  limiterActive: boolean;
  /** Эффективный газ, включая задний ход. */
  engineThrottle: number;
  /** Smoothed accelerator request used by the automatic clutch and gear selection. */
  driverPedal: number;
  shiftLeft: number;
  stopHold: number;
  /** Поставлена ли машина на землю. */
  placed: boolean;
  /** Угол колёс, при котором они смотрят туда, куда машина едет на самом деле. */
  neutral: number;
  /** Насколько помощь изменила запрошенный угол, рад. Для приборки. */
  helped: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function createCar(p: Passport, x: number, z: number, yaw: number): Car {
  const a = frontArm(p), b = rearArm(p);
  const wheel = (ahead: number, right: number, front: boolean): Wheel => ({
    ahead, right, axleTilt: 0, hubShift: 0,
    radius: front ? p.wheelFront.radius : p.wheelRear.radius,
    inertia: front ? p.wheelFront.inertia : p.wheelRear.inertia,
    driven: p.привод === 'полный' || (p.привод === 'перед' ? front : !front),
    spin: 0, spinAngle: 0, brakePressure: 0, travel: 0, rest: 0, крепление: 0, groundPrev: 0, down: true,
    load: 0, slip: 0, angle: 0, use: 0, steer: 0,
    material: 'asphalt',
  });
  return {
    x, y: 0, z, vx: 0, vy: 0, vz: 0, q: изУглов(yaw), вращение: { x: 0, y: 0, z: 0 },
    get yaw() { return углы(this.q).yaw; },
    get pitch() { return углы(this.q).pitch; },
    get roll() { return углы(this.q).roll; },
    // курс растёт против вращения вокруг вертикали мира (см. `изУглов`)
    get yawRate() { return -this.вращение.y; },
    set yawRate(v: number) { this.вращение.y = -v; },
    steer: 0, steeringInput: 0, transmissionNeutral: false,
    // порядок: переднее левое, переднее правое, заднее левое, заднее правое
    wheels: [
      wheel(a, -p.trackFront / 2, true),
      wheel(a, p.trackFront / 2, true),
      wheel(-b, -p.trackRear / 2, false),
      wheel(-b, p.trackRear / 2, false),
    ],
    gear: 0, reverse: false, rpm: p.idleRpm, driverPedal: 0, shiftLeft: 0, stopHold: 0,
    placed: false, neutral: 0, helped: 0, engineTorqueNm: 0, engineLoad: 0, netEngineLoad: 0, limiterActive: false, engineThrottle: 0, clutchTorqueNm: 0, clutchEngagement: 0,
  };
}

/**
 * Подвесить колёса: свободная длина и высота крепления — из паспорта и
 * нынешней настройки подвески. Зовётся при постановке машины и при смене
 * настройки.
 */
export function подвесить(car: Car, p: Passport): void {
  car.wheels.forEach((w, i) => {
    w.rest = restLength(p, i < 2);
    w.крепление = p.suspension.ride - p.cgHeight;
  });
}

/** Подкрутить кузов: добавить вращение носом (+ вверх) и боком (+ правым бортом вниз), рад/с. */
export function подкрутить(car: Car, тангаж: number, крен: number): void {
  const r = повернуть(car.q, ВПРАВО), f = повернуть(car.q, ВПЕРЁД);
  car.вращение = {
    x: car.вращение.x + r.x * тангаж + f.x * крен,
    y: car.вращение.y + r.y * тангаж + f.y * крен,
    z: car.вращение.z + r.z * тангаж + f.z * крен,
  };
}

/**
 * УГЛЫ КУЗОВА — коробка, которой кузов касается земли: низ (18 см над
 * землёй) и крыша, по длине и ширине машины; (вперёд, вверх, вправо) от
 * центра масс. До 28.09 земли касались только колёса: перевёрнутая
 * машина проваливалась сквозь землю.
 */
export function углыКузова(p: Passport): [number, number, number][] {
  const нос = доНоса(p), r = p.width / 2 - 0.12;
  const углы: [number, number, number][] = [];
  for (const вверх of [(p.clearance ?? 0.18) - p.cgHeight, p.height - p.cgHeight])
    for (const вперёд of [нос, нос - p.length]) for (const вправо of [r, -r]) углы.push([вперёд, вверх, вправо]);
  return углы;
}

/**
 * Жёсткий упор полностью сжатого колеса в землю:
 * 1.5 МН/м (весь вес машины на одном углу — 1 см) и сильное гашение В ОБЕ
 * СТОРОНЫ: кузов при ударе мнётся, а не отпружинивает (с гашением только
 * на сжатие удар на 28 м/с подбрасывал машину на 30 м). Упор только
 * толкает. Шаг физики 1/600 с держит такую жёсткость с запасом.
 */
const УПОР = 1.5e6;
const УПОР_ГАШЕНИЕ = 60000;
const упор = (глубина: number, вверх: number): number => Math.max(0, УПОР * глубина - УПОР_ГАШЕНИЕ * вверх);
/** Трение кузова о землю: скребёт, а не катится. */
const ТРЕНИЕ_КУЗОВА = 0.5;
/** Отбойник сжимается ещё на столько после конца хода; дальше колесо — часть кузова. */
const ОТБОЙНИК = 0.04;

/**
 * Свободная длина подвески подбирается так, чтобы под своим весом машина
 * села ровно на заданную высоту — и передом, и задом одинаково. Иначе кузов
 * стоял бы наклонённым просто потому, что пружины разные.
 */
export function restLength(p: Passport, front: boolean): number {
  const { k, mass } = cornerSpring(p, front);
  const radius = front ? p.wheelFront.radius : p.wheelRear.radius;
  return p.suspension.ride - radius + (mass * G) / k;
}

/** Скорость машины вдоль её носа, м/с. Отрицательная — едет задом. */
export const forwardSpeed = (car: Car): number => {
  const yaw = car.yaw;
  return car.vx * Math.cos(yaw) + car.vz * Math.sin(yaw);
};

export type Sampler = {
  (x: number, z: number): Spot;
  singlePlane?: (x: number, y: number, z: number, radius: number) => boolean;
};

/** Start a standing road car on loaded suspension, as on the driving course. */
export function settleOnGround(car: Car, p: Passport, sample: Sampler): Car {
  const idle: Controls = { steer: 0, throttle: 0, brake: 0, handbrake: false, assist: false };
  for (let i = 0; i < Math.round(1 / PHYSICS_STEP); i++) {
    step(car, p, p.шина, sample, idle, PHYSICS_STEP);
  }
  return car;
}

/**
 * Помощь рулю — ровно то, что делают BeamNG и Assetto Corsa, и по той же
 * причине: у человека с мышью нет обратной связи, и он не чувствует, что
 * передние колёса уже сорвались или что машину развернуло.
 *
 * 1. **Предел по сцеплению.** Угол ограничен полосой шириной в пик увода
 *    вокруг «нейтрали» — того угла, при котором колёса смотрят туда, куда
 *    машина реально едет. Просить у шины больше её пика бессмысленно: за
 *    пиком она держит хуже. На малой скорости предел выключен, иначе не
 *    припарковаться.
 * 2. **Контрруль (кастор).** Настоящий руль тянет не к нулю, а к направлению
 *    движения. На прямой это возврат в ноль, в заносе — доворот в занос.
 *    Тянет слабо: держать поворот это не мешает, а поймать занос помогает.
 */
function steerHelp(
  car: Car, p: Passport, tyre: Tyre, wanted: number, u: number,
): number {
  const speed = Math.abs(u);

  // 1. предел: полностью с 60 км/ч, выключен ниже 25
  const bite = Math.min(1, Math.max(0, (speed - 7) / 10));
  if (bite > 0) {
    const band = tyre.peakAngle * 1.15;
    const capped = clamp(wanted, car.neutral - band, car.neutral + band);
    wanted = wanted * (1 - bite) + capped * bite;
  }

  // 2. кастор: чем быстрее, тем сильнее тянет к направлению движения
  const caster = Math.min(1, speed / 12) * 0.3;
  wanted += (car.neutral - wanted) * caster;

  return wanted;
}

/**
 * Countersteer at the front axle. This driver can turn the road wheels only.
 * A powered turn can request a controlled body slip angle. Lifting the pedal
 * or unwinding the wheel makes both driving modes ask for a straight recovery.
 */
function slideSteering(
  car: Car, p: Passport, tyre: Tyre, input: Controls, asked: number, forward: number, lateral: number,
): number {
  const speed = Math.hypot(forward, lateral);
  const blend = clamp((forward - 4) / 6, 0, 1);
  const beta = Math.atan2(lateral, Math.max(1, forward));
  const yawLimit = tyre.gripY * G / Math.max(speed, 1);
  const desiredYaw = clamp(forward * Math.tan(asked) / p.wheelbase, -yawLimit, yawLimit);
  const rearSpin = (car.wheels[2].slip + car.wheels[3].slip) / 2;
  // During an upshift the longitudinal wheel slip can disappear while the
  // body is still sliding. Preserve the target on the driver's chosen side.
  const currentSlide = -Math.sign(asked) * beta;
  const slideDemand = clamp(Math.max((rearSpin - 0.04) / 0.18, (currentSlide - 0.06) / 0.16), 0, 1);
  const powered = slideDemand * clamp((input.throttle - 0.20) / 0.5, 0, 1)
    * clamp((currentSlide + 0.10) / 0.08, 0, 1);
  // Leave enough opposite lock to catch a growing slide. A road rack with
  // 26 degrees of travel cannot sustain the same target as a 38 degree rack.
  const slipLimit = clamp(p.steerLock - 16 * Math.PI / 180, 0, 0.38);
  const desiredSlip = input.slideAssist === 'hold' && p.привод === 'зад'
    ? -slipLimit * clamp(asked / 0.08, -1, 1) * powered : 0;
  const peakAngle = tyre.peakAngle;
  const feedback = 1.1 * (beta - desiredSlip) - 0.42 * (car.yawRate - desiredYaw);
  const target = car.neutral + clamp(asked + feedback, -1.25 * peakAngle, 1.25 * peakAngle);
  // Preserve ordinary steering below the onset of rear slip. The steering
  // servo blends in continuously when the tail starts moving out.
  const excessYaw = Math.max(0, Math.abs(car.yawRate) - Math.abs(desiredYaw));
  const intervention = clamp(Math.max((Math.abs(beta) - 0.025) / 0.075, (rearSpin - 0.05) / 0.18,
    (excessYaw - 0.07) / 0.35), 0, 1);
  return clamp(asked + blend * intervention * (target - asked), -p.steerLock, p.steerLock);
}

export function step(
  car: Car,
  p: Passport,
  tyre: Tyre,
  sample: Sampler,
  controls: Controls,
  dt: number,
): void {
  const yaw = car.yaw;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  // оси курса на земле: вперёд и вправо
  const fh: Вектор = { x: cos, y: 0, z: sin };
  const u = car.vx * cos + car.vz * sin;          // вперёд
  const v = -car.vx * sin + car.vz * cos;         // вправо
  const ω = car.вращение;

  // ── руль
  car.steeringInput = clamp(controls.steer, -1, 1);
  car.transmissionNeutral = controls.neutral === true;
  let wanted = car.steeringInput * p.steerLock;
  car.neutral = Math.atan2(v + car.yawRate * frontArm(p), Math.max(Math.abs(u), 1)) * Math.sign(u || 1);
  if (controls.assist) {
    const assisted = controls.slideAssist
      ? slideSteering(car, p, tyre, controls, wanted, u, v)
      : steerHelp(car, p, tyre, wanted, u);
    car.helped = assisted - wanted;
    wanted = assisted;
  } else {
    car.helped = 0;
  }
  // колёса доходят до заданного угла не мгновенно, а со скоростью рук
  const priorSteer = car.steer;
  const swing = p.steerRate * dt;
  car.steer += clamp(wanted - car.steer, -swing, swing);

  /**
   * Задний ход. Подержал тормоз на стоянке — включился, и тогда тормоз стал
   * задней тягой, а газ — тормозом. Выводит из него ГАЗ, а не скорость:
   * раньше выходом была скорость, и назад нельзя было разогнаться быстрее
   * пяти километров в час — реверс мигал туда-сюда.
   */
  if (controls.direction) {
    car.stopHold = 0;
    if (Math.hypot(car.vx, car.vz) < 2 / 3.6) car.reverse = controls.direction === 'reverse';
  } else {
    if (controls.autoReverse !== false && !car.reverse && Math.abs(u) < 0.5 && controls.brake > 0.15) car.stopHold += dt;
    else car.stopHold = 0;
    if (car.stopHold > 0.35) { car.reverse = true; car.stopHold = 0; }
    if (car.reverse && (controls.throttle > 0.1 || u > 0.5)) car.reverse = false;
  }
  const reversePedals = car.reverse && !controls.direction;
  const throttle = reversePedals ? controls.brake : controls.throttle;
  const braking = reversePedals ? controls.throttle : controls.brake;

  // ── прижимная сила: давит на кузов сверху, дальше её разложит подвеска
  const downforce = 0.5 * AIR * p.liftArea * u * u;
  const weight = p.mass * G + downforce;

  // ── ПОДВЕСКА. Нагрузку на колёса больше не считает формула переноса веса:
  // она получается сама, потому что кузов честно качается на четырёх пружинах.
  const springs = [cornerSpring(p, true), cornerSpring(p, true), cornerSpring(p, false), cornerSpring(p, false)];
  const sprung = sprungMass(p);
  if (!car.placed) {
    if (p.roadWheelGeometry && p.clutch) matchRollingStart(car, p, controls);
    подвесить(car, p);
    const initial = sample(car.x, car.z);
    const under = initial.present === false ? car.y - p.cgHeight : initial.height;
    car.y = under + p.cgHeight;
    for (const w of car.wheels) w.groundPrev = under;
    car.placed = true;
  }

  // ── трансмиссия: обороты берутся от ведущих колёс — какая ось, говорит паспорт
  const [левое, правое] = p.привод === 'перед' ? [0, 1] : [2, 3];
  const awd = p.привод === 'полный';
  const transfer = p.transferCase ? (controls.lowRange ? p.transferCase.low : p.transferCase.high) : 1;
  const ratio = controls.neutral ? 0 : (car.reverse ? 2.9 : p.gears[car.gear]) * p.finalDrive * transfer;
  let spinAvg = (car.wheels[левое].spin + car.wheels[правое].spin) / 2;
  if (awd) spinAvg = (spinAvg + (car.wheels[0].spin + car.wheels[1].spin) / 2) / 2;
  let manualRatio = 0, axleTorque = 0;
  if (p.clutch) manualRatio = engineStep(car, p, controls, throttle, transfer, spinAvg, dt);
  else {
    const fromWheels = (Math.abs(spinAvg) * ratio * 60) / (2 * Math.PI);
    // сцепление буксует на старте — иначе мотор глохнет на нулевой скорости
    car.rpm = clamp(Math.max(fromWheels, throttle > 0.05 ? 3400 : p.idleRpm), p.idleRpm, p.cutoffRpm);

    if (car.shiftLeft > 0) car.shiftLeft -= dt;
    else if (!car.reverse) {
      if (fromWheels > p.переключение.вверх && car.gear + 1 < p.gears.length) { car.gear++; car.shiftLeft = 0.25; }
      else if (fromWheels < p.переключение.вниз && car.gear > 0) { car.gear--; car.shiftLeft = 0.2; }
    }

    // на заднем ходу мотор придушен: иначе передача 2.9 разгоняет назад до 80 км/ч
    const ceiling = car.reverse ? 3500 : p.cutoffRpm - 1;
    car.limiterActive = car.rpm >= ceiling;
    const cut = car.shiftLeft > 0 || car.limiterActive;
    const engine = cut ? 0 : engineTorque(p, car.rpm) * throttle;
    car.engineThrottle = throttle;
    car.engineTorqueNm = engine;
    car.engineLoad = cut ? 0 : throttle;
    const push = engine * ratio * p.driveline * (car.reverse ? -1 : 1);
    /**
     * Торможение двигателем ГАСИТ вращение, а не крутит колёса.
     * Раньше оно было просто отрицательным моментом — и на стоянке медленно
     * увозило машину назад само по себе. Теперь оно всегда против вращения
     * и исчезает вместе с ним.
     */
    const rolling = Math.sign(spinAvg) * Math.min(1, Math.abs(spinAvg) / 3);
    const engineBrake = cut || throttle > 0.05
      ? 0 : engineTorque(p, car.rpm) * 0.12 * ratio * p.driveline * rolling;
    car.netEngineLoad = car.engineLoad - (engineBrake === 0 ? 0 : .12 * Math.abs(rolling));
    axleTorque = push - engineBrake;
  }

  // вязкостная блокировка: колёса тянут друг друга, разница скоростей давит
  const lock = clamp((car.wheels[левое].spin - car.wheels[правое].spin) * p.diffLock, -2500, 2500);
  const frontLock = awd ? clamp((car.wheels[0].spin - car.wheels[1].spin) * p.diffLock, -2500, 2500) : lock;
  const coupled = awd || !!p.clutch;
  const changes = coupled ? [0, 0, 0, 0] : null, stops = coupled ? [0, 0, 0, 0] : null;

  // ── ПРОХОД ПЕРВЫЙ: где колёса, что под ними и с какой силой давит подвеска
  const along = [0, 0, 0, 0];       // сила пружины вдоль оси подвески
  const ground = [0, 0, 0, 0];      // земля толкает колесо вверх
  const сквозь = [0, 0, 0, 0], скоростьУпора = [0, 0, 0, 0];
  let nx = 0, ny = 0, nz = 0, опора = 0;
  // насколько ось кузова «вверх» смотрит вверх в мире: 1 — стоит ровно
  const s = повернуть(car.q, ВВЕРХ).y;
  const предел = p.suspension.travel + ОТБОЙНИК;
  const geometry = p.suspensionGeometry ?? p.roadWheelGeometry;
  for (let i = 0; i < 4; i++) car.wheels[i].steer = i < 2 ? car.steer : 0;
  const supports = geometry ? prepareSuspension(car, p, geometry, sample, предел, springs, (car.steer-priorSteer)/dt) : undefined;

  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i];
    // где стояло бы колесо на полностью вытянутой подвеске — туда и смотрим землю
    if (supports) {
      if (w.down) опора += 0.25;
      continue;
    }
    const free = центрКолеса(car, w, 0);
    const spot = sample(free.x, free.z);
    w.material = spot.material;
    w.soil = spot.soil;
    if (spot.present === false) {
      w.travel = 0; w.down = false;
      continue;
    }
    nx += spot.nx / 4; ny += spot.ny / 4; nz += spot.nz / 4;

    // сжатие — вдоль оси подвески: насколько колесо надо поднять по ней,
    // чтобы оно встало на землю. Колесо, смотрящее вбок или вверх (машина
    // на боку, на крыше), земли не касается — там упирается кузов
    const поднять = spot.height + w.radius - free.y;
    // Свежий контакт достижим в пределах хода. Поверхность, оказавшаяся
    // сбоку выше полностью сжатого колеса, встречает кузов своей кромкой.
    const reachable = w.down || поднять <= предел * s;
    w.travel = s > 0.2 && reachable ? clamp(поднять / s, 0, предел) : 0;
    w.down = w.travel > 1e-4;

    // скорость крепления вверх: движется центр масс и вращается кузов
    const a = повернуть(car.q, { x: w.ahead, y: w.крепление, z: w.right });
    const attachRate = car.vy + ω.z * a.x - ω.x * a.z;
    const roadRate = clamp((spot.height - w.groundPrev) / dt, -12, 12);
    w.groundPrev = spot.height;
    const squeezeRate = w.down && w.travel < предел ? (roadRate - attachRate) / s : 0;

    const spring = springs[i];
    let force = w.down ? spring.k * w.travel + spring.c * squeezeRate : 0;
    // отбойник: за пределом хода подвеска резко твердеет
    const over = w.travel - p.suspension.travel;
    if (over > 0) force += over * spring.k * 8;
    along[i] = Math.max(0, force);
    // колесо на отбойнике, а земля ещё выше: дальше давит сам кузов через колесо
    сквозь[i] = w.down ? Math.max(0, поднять - предел * s) : 0;
    скоростьУпора[i] = attachRate - roadRate;
  }

  /**
   * Стабилизатор связывает колёса одной оси: он не мешает обоим сжиматься
   * вместе и мешает сжиматься по-разному. Поэтому он влияет ТОЛЬКО на крен —
   * и именно им настраивается характер машины (docs/how-cars-work.md §5.5).
   */
  if (!supports) for (const [a, b, bar] of [[0, 1, p.suspension.barFront], [2, 3, p.suspension.barRear]] as const) {
    const twist = (car.wheels[a].travel - car.wheels[b].travel) / 2;
    if (car.wheels[a].down) along[a] = Math.max(0, along[a] + bar * twist);
    if (car.wheels[b].down) along[b] = Math.max(0, along[b] - bar * twist);
  }

  /**
   * Земля толкает колесо ВВЕРХ: пружина давит вдоль своей оси, а земле
   * достаётся её вертикальная доля (остальное держат рычаги подвески).
   * Пока машина стоит ровно, это вся сила пружины. До 28.09 наверх шла
   * вся сила, и когда сжатие мерили вдоль наклонённой оси, приземлившуюся
   * боком машину выстреливало в небо (снято).
   */
  if (!supports) for (let i = 0; i < 4; i++) {
    const w = car.wheels[i];
    ground[i] = along[i] * s + (сквозь[i] > 0 ? упор(сквозь[i], скоростьУпора[i]) : 0);
    // прижимная сила давит на кузов и через подвеску доходит до колёс
    w.load = ground[i] > 0 ? ground[i] + p.unsprung * G : 0;
    if (ground[i] > 0) опора += 0.25;
  }

  // ── СИЛЫ НА КУЗОВ: сумма и момент около центра масс (плечо × сила)
  const сила: Вектор = { x: 0, y: -sprung * G - downforce, z: 0 };
  const момент: Вектор = { x: 0, y: 0, z: 0 };
  const приложить = (где: Вектор, F: Вектор): void => {
    сила.x += F.x; сила.y += F.y; сила.z += F.z;
    const m = cross({ x: где.x - car.x, y: где.y - car.y, z: где.z - car.z }, F);
    момент.x += m.x; момент.y += m.y; момент.z += m.z;
  };

  const contacts: RigidContact[] = [];
  // ── ПРОХОД ВТОРОЙ: силы в четырёх пятнах
  for (let i = 0; i < 4; i++) {
    const w = car.wheels[i];
    const front = i < 2;
    const axleLock = front ? frontLock : lock;
    const share = w.driven ? axleTorque / (awd ? 4 : 2) + (i % 2 === 0 ? -axleLock : axleLock) : 0;
    const handbrake = !front && controls.handbrake;
    let wheelTorque: number, alongWheel: number, rollingRadius = w.radius;
    let parking: RigidContact | undefined;
    if (supports) {
      const brakeHold = handbrake ? Math.max(0, p.brakeRear * (1.4 + braking) - Math.abs(share)) : 0;
      const patch = patchForces(w,tyre,front ? 0 : 1,supports.up,dt,brakeHold,contacts,приложить);
      supports.corners[i].axialForce = patch.axialForce;
      wheelTorque = share - patch.reactionTorque - patch.churnPerMetre * (front ? p.wheelFront.width : p.wheelRear.width);
      alongWheel = patch.along;
      rollingRadius = patch.radius;
    } else {
      const c = центрКолеса(car,w,w.travel);
      const пятно = { x: c.x, y: c.y - w.radius, z: c.z };
      const normal = ВВЕРХ;
      const cs = Math.cos(w.steer), sn = Math.sin(w.steer);
      const longitudinal = { x: cs*cos - sn*sin, y: 0, z: cs*sin + sn*cos };
      const lateral = { x: -longitudinal.z, y: 0, z: longitudinal.x };
      const rp = cross(ω, subtract(c, car));
      const velocity = { x: car.vx + rp.x, y: car.vy + rp.y, z: car.vz + rp.z };
      alongWheel = dot(velocity,longitudinal);
      const acrossWheel = dot(velocity,lateral);
      const reference = Math.max(Math.abs(alongWheel), CRAWL);

      /**
       * РЕЛАКСАЦИЯ: шина набирает силу не мгновенно, а за `relaxation`
       * метров пути — резина в пятне должна успеть деформироваться. До 28.09
       * длина релаксации была записана в шине, но в счёте не участвовала, и
       * свободное колесо ниже ~10 км/ч колебалось через шаг: шина толкала
       * лёгкое колесо так сильно, что вращение каждый шаг перескакивало
       * через верное (проскальзывание ±30% попеременно), и эта дрожь шла
       * в кузов. Нашлось на Логане: его задние колёса на старте «буксовали».
       */
      const slipNow = (w.spin * rollingRadius - alongWheel) / reference;
      const angleNow = Math.atan2(acrossWheel, reference);
      const догнать = Math.min(1, (reference * dt) / tyre.relaxation);
      w.slip += (slipNow - w.slip) * догнать;
      w.angle += (angleNow - w.angle) * догнать;

      const grip = w.soil?.grip ?? SURFACE_GRIP[w.material] ?? 1;
      const parked = !front && controls.handbrake && w.down && w.spin === 0 && Math.hypot(alongWheel, acrossWheel) < CRAWL;
      const force = parked ? { x: 0, y: 0, use: 0 } : tyreForce(tyre, { slip: w.slip, angle: w.angle, load: w.load, grip }, front ? 0 : 1);
      w.use = force.use;

      // назад в оси курса, потом в мир; вместе с толчком земли вверх
      // Вязкий грунт сминается перед катящимся колесом. Эта внешняя сила
      // против скорости ступицы; вращение при стоящей машине расходуется на копание.
      const soilDrag = w.soil ? w.load * w.soil.resistance / Math.max(0.13, Math.hypot(alongWheel, acrossWheel)) : 0;
      const fx = force.x - soilDrag * alongWheel, fy = force.y - soilDrag * acrossWheel;
      приложить(пятно, {
        x: fx * longitudinal.x + fy * lateral.x + w.load * normal.x,
        y: ground[i] + fx * longitudinal.y + fy * lateral.y,
        z: fx * longitudinal.z + fy * lateral.z + w.load * normal.z,
      });

      // раскрутка колеса
      // Лопасти протектора в погружённой части колеса перемешивают вязкую
      // среду. Динамический напор × погружённая площадь × плечо тормозит вал.
      // ρ·Cd/2 = 900 кг/м³ — оценка для смеси глины и воды на этом полигоне.
      const overrun = w.soil && w.down ? Math.max(0, Math.abs(w.spin * w.radius) - Math.abs(alongWheel)) : 0;
      const churn = overrun && w.soil ? Math.sign(w.spin) * 900 * overrun ** 2 * w.soil.depth
        * (front ? p.wheelFront.width : p.wheelRear.width) * w.radius : 0;
      wheelTorque = share - force.x * rollingRadius - churn;
      if (parked && w.load > 0) {
        const peak = peakForce(tyre, grip, w.load);
        const brakeReserve = Math.max(0, p.brakeRear * (1.4 + braking) - Math.abs(share)) / w.radius;
        const holding = Math.min(peak.x, peak.y * (tyre.lateralGripByAxle?.[1] ?? 1), brakeReserve);
        parking = { point: пятно, normal, depth: 0, friction: 0, parkingGrip: holding * dt };
      }
    }
    const speedOnRoad = Math.abs(alongWheel);
    const absActive = p.abs && w.down && !handbrake && speedOnRoad > 1.5 && braking > 0;
    const slipOnBrake = (speedOnRoad - w.spin * rollingRadius * Math.sign(alongWheel)) / Math.max(speedOnRoad, CRAWL);
    w.brakePressure = absActive
      ? brakePressure(w.brakePressure, braking, slipOnBrake, tyre.peakSlip, dt)
      : braking;
    const brakeMax = (front ? p.brakeFront : p.brakeRear) * w.brakePressure
      + (handbrake ? p.brakeRear * 1.4 : 0);
    const inertia = w.inertia + (w.driven && !coupled ? (p.engineInertia * ratio * ratio) / 2 : 0);
    let spin = w.spin + (wheelTorque / inertia) * dt;
    // тормоз не может раскрутить колесо назад — он только гасит вращение
    const stop = (brakeMax / inertia) * dt;
    spin = Math.abs(spin) <= stop ? 0 : spin - Math.sign(spin) * stop;
    if (changes && stops) {
      changes[i] = (wheelTorque / inertia) * dt;
      stops[i] = stop;
    } else w.spin = spin;
    if (parking && spin === 0) contacts.push(parking);
  }

  if (supports && geometry) finishSuspension(car,p,geometry,предел,supports,dt,приложить);
  if (changes && stops) {
    if (p.clutch) applyClutch(car, p, manualRatio, changes, stops, dt);
    if (awd) coupleAwd(car.wheels, changes, stops, p.clutch ? 0 : p.engineInertia * ratio * ratio, controls.diffLock === true);
    else for (const [i, wheel] of car.wheels.entries()) {
      const spin = wheel.spin + changes[i];
      wheel.spin = Math.sign(spin) * Math.max(0, Math.abs(spin) - stops[i]);
    }
  }
  for (const w of car.wheels) w.spinAngle = (w.spinAngle + w.spin * dt) % (2 * Math.PI);

  /**
   * На ровной земле кузов касается её углами, у обрыва — ещё и рёбрами.
   * После интегрирования сил импульсы разрешают все касания совместно.
   */
  const corners = углыКузова(p).map(([x, y, z]) => точкаКузова(car, x, y, z));
  hullContacts(corners, sample, (point, normal, depth) => {
    contacts.push({ point, normal, depth, friction: ТРЕНИЕ_КУЗОВА });
  }, опора, !!p.roadWheelGeometry);

  // ── сопротивление: воздух — в центре масс, качение — у земли, пока колёса на ней
  const air = 0.5 * AIR * p.dragArea * u * Math.abs(u);
  const roll = p.rollingResistance * weight * опора * Math.sign(u) * Math.min(1, Math.abs(u) / 0.5);
  приложить({ x: car.x, y: car.y, z: car.z }, { x: -air * fh.x, y: 0, z: -air * fh.z });
  приложить({ x: car.x, y: car.y - p.cgHeight, z: car.z }, { x: -roll * fh.x, y: 0, z: -roll * fh.z });

  /**
   * ── ДВИЖЕНИЕ. Вдоль земли толкают шины (масса всей машины), вверх —
   * земля через подвеску (масса кузова: колёса стоят на земле сами).
   * Перенос веса рождается сам: сила шины приложена у земли, масса —
   * в центре масс, между ними плечо, оно кренит кузов, кузов давит на
   * пружины. Никакой формулы переноса веса нет.
   */
  // уклон: сила тяжести вдоль поверхности, из нормали под машиной — пока она на ней стоит
  if (supports) {
    // All masses translate across the guides. Along each guide the body and
    // wheel have separate inertia. Include wheel gravity in the transverse part.
    const up = supports.up;
    const gravity = {x: 0, y: -G, z: 0};
    const wheelGravity = scale(subtract(gravity,scale(up,dot(gravity,up))), p.mass - sprung);
    const total = add(сила,wheelGravity);
    const parallel = scale(up,dot(total,up));
    const a = add(scale(parallel,1/sprung),scale(subtract(total,parallel),1/p.mass));
    car.vx += a.x*dt; car.vy += a.y*dt; car.vz += a.z*dt;
  } else {
    car.vx += (сила.x / p.mass + G * ny * nx * опора) * dt;
    car.vz += (сила.z / p.mass + G * ny * nz * опора) * dt;
    car.vy += (сила.y / sprung) * dt;
  }

  // вращение: в осях кузова момент инерции — три числа по трём осям
  const I = bodyInertia(p);
  const wb = вОсиКузова(car.q, ω);
  const tb = вОсиКузова(car.q, момент);
  const гироскоп = cross(wb, { x: I.x * wb.x, y: I.y * wb.y, z: I.z * wb.z });
  const wbNext: Вектор = {
    x: wb.x + ((tb.x - гироскоп.x) / I.x) * dt,
    y: wb.y + ((tb.y - гироскоп.y) / I.y) * dt,
    z: wb.z + ((tb.z - гироскоп.z) / I.z) * dt,
  };
  car.вращение = повернуть(car.q, wbNext);
  // Помощь гасит рысканье только при опоре колёс; в полёте нет такого момента.
  if (!supports && опора > 0) car.вращение.y -= car.вращение.y * Math.min(1, dt * 0.8);

  const correctiveSpin = contacts.length ? solveContacts(car, contacts, p.mass, sprung, I, dt) : null;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.z += car.vz * dt;
  // поворот: q += ½·(0, ω)·q·dt, и снова единичной длины
  const spin = car.вращение, q = car.q;
  const o = correctiveSpin ? { x: spin.x + correctiveSpin.x, y: spin.y + correctiveSpin.y, z: spin.z + correctiveSpin.z } : spin;
  const nq = {
    w: q.w + 0.5 * dt * (-o.x * q.x - o.y * q.y - o.z * q.z),
    x: q.x + 0.5 * dt * (o.x * q.w + o.y * q.z - o.z * q.y),
    y: q.y + 0.5 * dt * (o.y * q.w + o.z * q.x - o.x * q.z),
    z: q.z + 0.5 * dt * (o.z * q.w + o.x * q.y - o.y * q.x),
  };
  const n = Math.hypot(nq.w, nq.x, nq.y, nq.z);
  car.q = { w: nq.w / n, x: nq.x / n, y: nq.y / n, z: nq.z / n };
}
