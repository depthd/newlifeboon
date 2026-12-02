import { центрКолеса, type Car } from '../../car/car.ts';
import { contactMotion } from '../../car/tread-motion.ts';
import type { Passport } from '../../car/passport.ts';
import type { Niva17State } from '../niva17/player.ts';

export interface TyreContact {
  down: boolean;
  load: number;
  spin: number;
  radius: number;
  material: string;
  soilDepth: number;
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
export function vehicleSoundFrame(car: Car, p: Passport, cabin: boolean, niva: boolean): VehicleSoundFrame {
  const wheels = car.wheels.map((w) => {
    const motion = contactMotion(car, w, центрКолеса(car, w, w.travel));
    // use is the combined relaxed slip and slip angle divided by their tyre-specific peaks.
    return {
      down: w.down,
      load: w.load,
      use: w.use,
      spin: w.spin,
      radius: w.radius,
      material: w.material,
      soilDepth: w.soil?.depth ?? 0,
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
