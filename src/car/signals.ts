import { углы, type Car } from './car.ts';
import type { Passport } from './passport.ts';

/**
 * Один снимок после шага физики. Положение — центр масс, метры в мире.
 * Локальные оси: нос +X, вверх +Y, вправо +Z; кватернион из кузова в мир.
 * +pitch поднимает нос, +roll опускает правый борт; все углы в радианах.
 */
export function readVehicleSignals(car: Car, passport: Passport) {
  const { yaw, pitch, roll } = углы(car.q);
  return {
    model: passport.ярлык,
    speedKmh: 3.6 * Math.hypot(car.vx, car.vz),
    rpm: car.rpm,
    throttle: car.engineThrottle,
    engineLoad: car.engineLoad,
    netEngineLoad: car.netEngineLoad,
    limiterActive: car.limiterActive,
    engineTorqueNm: car.engineTorqueNm,
    // −1 задняя, 0 нейтраль, положительные передачи с единицы.
    gear: car.transmissionNeutral ? 0 : car.reverse ? -1 : car.gear + 1,
    steeringInput: car.steeringInput,
    // Угол обода под мышью и реальный угол передних колёс могут расходиться.
    handwheelRad: car.steeringInput * passport.steerLock * passport.рулевое,
    roadWheelRad: car.steer,
    positionM: { x: car.x, y: car.y, z: car.z },
    bodyToWorld: { ...car.q },
    yawRad: yaw,
    pitchRad: pitch,
    rollRad: roll,
    wheels: car.wheels.map(w => ({
      supported: w.load > 0,
      loadN: w.load,
      travelM: w.travel,
      spinRadS: w.spin,
      slipRatio: w.slip,
      slipAngleRad: w.angle,
      surface: w.material,
    })),
  };
}
export type VehicleSignals = ReturnType<typeof readVehicleSignals>;
