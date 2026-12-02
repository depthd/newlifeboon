import type { Car, Wheel } from './car.ts';

export function mudSliding(spin: number, radius: number, along: number, across: number): number {
  return Math.max(0, Math.hypot(spin * radius - along, across) - 0.15 * Math.abs(along) - 0.14);
}

/** Road-relative contact velocity including yaw, roll, pitch and wheel steering. */
export function contactMotion(car: Car, w: Wheel, center: { x: number; y: number; z: number }) {
  const x = w.soil?.x ?? center.x,
    z = w.soil?.z ?? center.z;
  const heading = car.yaw + w.steer,
    f = Math.cos(heading),
    h = Math.sin(heading);
  const ry = center.y - w.radius - car.y,
    rx = x - car.x,
    rz = z - car.z;
  const vx = car.vx + car.вращение.y * rz - car.вращение.z * ry;
  const vz = car.vz + car.вращение.x * ry - car.вращение.y * rx;
  return { along: vx * f + vz * h, across: -vx * h + vz * f, f, h };
}
