import { центрКолеса, type Car } from '../../car/car.ts';
import { contactMotion } from '../../car/tread-motion.ts';
import type { Passport } from '../../car/passport.ts';
import type { terrainContact } from '../../trial/mud.ts';
import type { Niva17State } from '../niva17/player.ts';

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
  engine?: Niva17State;
}
// Pass the current wheelTerrain snapshot in wheel order. Plain road has no soil record.
export function vehicleSoundFrame(
  car: Car,
  p: Passport,
  cabin: boolean,
  niva: boolean,
  wheelTerrain?: readonly ReturnType<typeof terrainContact>[],
): VehicleSoundFrame {
  const wheels = car.wheels.map((w, index) => {
    const ground = wheelTerrain?.[index];
    const motion = ground
      ? { along: w.spin * w.radius - ground.treadRelativeMps, across: ground.lateralMps }
      : contactMotion(car, w, центрКолеса(car, w, w.travel));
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
  const fuelCut = car.shiftLeft > 0 || car.rpm >= (car.reverse ? 3500 : p.cutoffRpm - 1);
  return {
    wheels,
    cabin,
    staticLoad: (p.mass * 9.81) / 4,
    engine: niva
      ? {
          rpm: car.rpm,
          throttle: car.engineThrottle,
          load: car.engineLoad,
          gear: car.reverse ? -1 : car.gear + 1,
          running: true,
          fuelCut,
        }
      : undefined,
  };
}
