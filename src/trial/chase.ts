const angleDelta = (to: number, from: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export function followRoadHeading(heading: number, car: { yaw: number; vx: number; vz: number }, dt: number): number {
  const speed = Math.hypot(car.vx, car.vz);
  const slip = angleDelta(Math.atan2(car.vz, car.vx), car.yaw);
  const followsCourse = Math.min(0.75, Math.max(0, (speed - 2) / 8)) * Math.max(0, Math.cos(slip));
  const target = car.yaw + slip * followsCourse;
  return heading + angleDelta(target, heading) * (1 - Math.exp(-12 * dt));
}

export const rearView = {
  behind: 7.1,
  side: 2,
  height: 2.35,
  yawOffset: 0.24,
  horizonY: (height: number) => height * 0.36,
  focalLength: (width: number, height: number) => Math.min(width * 0.88, height * 0.95),
};

export function chasePosition(x: number, z: number, heading: number, behind: number, side: number) {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: x - behind * c + side * s, z: z - behind * s - side * c };
}

export function chaseHeight(previous: number | undefined, target: number, dt: number) {
  return previous === undefined ? target : previous + (target - previous) * (1 - Math.exp(-3.5 * dt));
}
