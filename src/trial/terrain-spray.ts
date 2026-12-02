import type { Car } from '../car/car.ts';

export interface TerrainParticle {
  born: number;
  wheel: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  material: 'water' | 'mud' | 'snow';
}

export const SPRAY_LIFETIME = 0.75;
export const SPRAY_CAPACITY = 192;

/** Both cameras observe the same short-lived drops in world space. */
export function createTerrainSpray() {
  const particles: TerrainParticle[] = [];
  let cursor = 0, nextEmission = 0;
  function emit(car: Car, time: number, looseSnow: boolean, waterAt: (x: number, z: number) => number) {
    if (time < nextEmission) return;
    nextEmission = time + 0.05;
    for (const [index, wheel] of car.wheels.entries()) {
      if (!wheel.down) continue;
      for (const patch of wheel.patches ?? []) {
        if (!patch.soil || patch.loadN <= 0) continue;
        const { x, y, z } = patch.point;
        const depth = waterAt(x, z);
        const material = depth > 0.01 ? 'water' : patch.material;
        if (!(material === 'water' || material === 'mud' || material === 'snow' && looseSnow)) continue;
        const slip = Math.hypot(patch.treadRelativeMps, patch.lateralMps);
        const motion = material === 'water'
          ? (patch.hubSpeedMps + 0.35 * slip) * Math.min(1, depth / 0.08)
          : Math.max(0, slip - 0.45);
        const strength = Math.min(1, motion / 5) * Math.min(1, patch.loadN / 2400);
        if (strength < 0.09) continue;
        const count = Math.ceil(3 * strength);
        for (let i = 0; i < count; i++) {
          const scatter = (cursor * 0.618034 + index * 0.37) % 1;
          const side = Math.sign(wheel.right) * (0.6 + 2.8 * strength * scatter) + 0.25 * patch.lateralMps;
          const rearward = material === 'water' ? -0.20 * patch.alongMps : -0.7 * patch.treadRelativeMps;
          const along = Math.max(-6, Math.min(6, rearward)) * (0.6 + 0.7 * scatter);
          particles[cursor] = { born: time, wheel: index, material, x, y: y + depth + 0.055, z,
            vx: patch.forward.x * along + patch.right.x * side,
            vy: 0.8 + (2.4 + scatter) * strength,
            vz: patch.forward.z * along + patch.right.z * side,
            radius: (material === 'water' ? 0.016 : 0.029) * (0.85 + scatter + 0.6 * strength) };
          cursor = (cursor + 1) % SPRAY_CAPACITY;
        }
      }
    }
  }
  return { particles, emit };
}
