import { primaryPatch, wheelSoundContact } from '../../car/wheel-contact.ts';
import { contactMotion } from '../../car/tread-motion.ts';
import { центрКолеса, type Car } from '../../car/car.ts';
import type { Passport } from '../../car/passport.ts';
import type { terrainContact } from '../../trial/mud.ts';

export interface TyreContact {
  down: boolean;
  load: number;
  spin: number;
  radius: number;
  material: string;
  soilDepth: number;
  waterDepth?: number;
  use: number;
  along: number;
  across: number;
}
export interface VehicleSoundFrame {
  cabin: boolean;
  staticLoad: number;
  wheels: TyreContact[];
  model?: string; // passport.ярлык; older single-engine frames default to Niva
  engine?: {
    rpm: number;
    throttle: number;
    load?: number; // signed net torque relative to available torque
    gear: number; // -1 reverse, 0 neutral, 1..N in gear
    shifting?: boolean;
    fuelCut?: boolean;
    running?: boolean;
  };
}
// Pass the current wheelTerrain snapshot in wheel order. Plain road has no soil record.
export function vehicleSoundFrame(
  car: Car,
  p: Passport,
  cabin: boolean,
  engineEnabled: boolean,
  wheelTerrain?: readonly ReturnType<typeof terrainContact>[],
): VehicleSoundFrame {
  const wheels = car.wheels.map((w, index) => {
    const ground = wheelTerrain?.[index];
    if (w.patches) {
      const observed = wheelSoundContact(w);
      const face = primaryPatch(w.patches);
      if (!observed || !face) {
        return { down: false, load: 0, spin: w.spin, radius: w.radius, material: 'air', soilDepth: 0, use: 0, along: 0, across: 0 };
      }
      if (ground && ground.x === face.point.x && ground.z === face.point.z) {
        return { ...observed, soilDepth: ground.rutM, waterDepth: ground.waterM };
      }
      return observed;
    }
    const motion = contactMotion(car, w, центрКолеса(car, w, w.travel));
    // use is the combined relaxed slip and slip angle divided by their tyre-specific peaks.
    return {
      down: w.down,
      load: ground?.loadN ?? w.load,
      use: w.use,
      spin: w.spin,
      radius: w.radius,
      material: ground?.material ?? w.material,
      soilDepth: ground?.rutM ?? w.soil?.depth ?? 0,
      ...(ground && { waterDepth: ground.waterM }),
      along: motion.along,
      across: motion.across,
    };
  });
  return {
    wheels,
    cabin,
    staticLoad: (p.mass * 9.81) / 4,
    model: p.ярлык,
    engine: engineEnabled
      ? {
          rpm: car.rpm,
          throttle: car.engineThrottle,
          load: car.netEngineLoad,
          gear: car.transmissionNeutral ? 0 : car.reverse ? -1 : car.gear + 1,
          shifting: car.shiftLeft > 0,
          running: true,
          fuelCut: car.limiterActive,
        }
      : undefined,
  };
}
