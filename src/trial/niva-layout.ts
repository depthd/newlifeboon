import { NIVA, доНоса, type Passport } from '../car/passport.ts';
import { nivaCabinAnchors, nivaRimHit } from '../car/niva-cabin-anchors.ts';
import { cross, повернуть, type Кватернион } from '../car/contact-math.ts';
import type { Point } from './view-car.ts';

// Metres from the sprung body's centre of mass: forward, up, right.
const nose = доНоса(NIVA);
const cabin = nivaCabinAnchors(NIVA);
export const { eye: nivaEye, hub: wheel, rimRadiusM: rimRadius, rimUp, rimRight } = cabin;
export function driverEye(p: Passport) {
  return p.ярлык === 'niva' ? nivaEye :
    { x: доНоса(p) - p.глаз[0], y: p.глаз[1] - p.cgHeight, z: -0.196 * p.width };
}
export const rimNormal = cross(rimRight, rimUp);
const seam = ([back, height]: readonly number[]) => ({ x: nose - back, y: height - NIVA.cgHeight });
export const windshield = {
  lower: seam(NIVA.силуэт[3]),
  upper: seam(NIVA.силуэт[4]),
  halfWidth: 0.48 * NIVA.width,
};
export const rimTube = 0.0155;
export const apronX = wheel.x + 0.19;
export const columnMountDepth = (apronX - wheel.x) / -rimNormal.x;

// u is right, v is down the face, lift brings the hand towards the driver.
export function wheelPoint(u: number, v: number, lift = 0): Point {
  return {
    x: wheel.x + u * rimRight.x - v * rimUp.x + lift * rimNormal.x,
    y: wheel.y + u * rimRight.y - v * rimUp.y + lift * rimNormal.y,
    z: wheel.z + u * rimRight.z - v * rimUp.z + lift * rimNormal.z,
  };
}
export const mirror = {
  left: { x: 0.373, y: 0.85, z: -0.138 },
  right: { x: 0.401, y: 0.852, z: 0.058 },
  bottomLeft: { x: 0.373, y: 0.801, z: -0.138 },
  mount: { x: 0.394, y: 0.899, z: -0.041 },
};
export const cameraDip = (18 * Math.PI) / 180;
const dipSin = Math.sin(cameraDip),
  dipCos = Math.cos(cameraDip);
export const focalLength = (w: number, h: number) => Math.min(w * 0.78, h * 0.65);
export const principalY = (height: number) => height * 0.495;

export function cabinCamera(w: number, h: number, look: number, seat = cabin) {
  const co = Math.cos(look),
    si = Math.sin(look);
  const f = focalLength(w, h),
    cx = w / 2,
    cy = principalY(h);
  const forward = { x: co * dipCos, y: -dipSin, z: si * dipCos };
  const right = { x: -si, y: 0, z: co };
  const up = { x: co * dipSin, y: dipCos, z: si * dipSin };
  const project = (p: Point) => {
    const dx = p.x - seat.eye.x,
      dy = p.y - seat.eye.y,
      dz = p.z - seat.eye.z;
    const ahead = dx * co + dz * si;
    return { x: dz * co - dx * si, y: -dy * dipCos - ahead * dipSin, d: ahead * dipCos - dy * dipSin };
  };
  const screen = (p: Point) => {
    const v = project(p),
      scale = f / v.d;
    return { x: cx + scale * v.x, y: cy + scale * v.y, d: v.d, scale };
  };
  const pointerAngle = (x: number, y: number, holding: boolean) => {
    const sx = (x - cx) / f,
      sy = (cy - y) / f;
    const dx = forward.x + sx * right.x + sy * up.x;
    const dy = forward.y + sy * up.y;
    const dz = forward.z + sx * right.z + sy * up.z;
    const hit = nivaRimHit(seat, seat.eye, { x: dx, y: dy, z: dz });
    if (!hit || (holding ? hit.radiusM < seat.rimRadiusM * 0.28 : Math.abs(hit.radiusM - seat.rimRadiusM) > 0.034)) return null;
    return hit.angle;
  };
  return { forward, right, up, f, cx, cy, project, screen, pointerAngle };
}
export type CabinCamera = ReturnType<typeof cabinCamera>;

export function createCabinLook(active: () => boolean) {
  const keys = new Set<string>();
  let look = 0;
  addEventListener('keydown', (event) => {
    if (!active() || (event.code !== 'KeyJ' && event.code !== 'KeyL') ||
      (event.target as HTMLElement | null)?.closest?.('select, input, textarea, [contenteditable]')) return;
    event.preventDefault();
    keys.add(event.code);
  });
  addEventListener('keyup', (event) => keys.delete(event.code));
  addEventListener('blur', () => keys.clear());
  return {
    reset() { look = 0; keys.clear(); },
    read(dt: number) {
      const target = 0.65 * (Number(keys.has('KeyL')) - Number(keys.has('KeyJ')));
      look += (target - look) * (1 - Math.exp(-12 * dt));
      return look;
    },
  };
}

// The trial paints distant scenery in an unrolled frame, then rolls the
// canvas about its principal point. Terrain and body use the same eye.
export function worldSight(camera: CabinCamera, q: Кватернион) {
  const forward = повернуть(q, camera.forward);
  const yaw = Math.atan2(forward.z, forward.x);
  const pitch = Math.atan2(forward.y, Math.hypot(forward.x, forward.z));
  const roll = Math.atan2(повернуть(q, camera.right).y, повернуть(q, camera.up).y);
  const cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const groundPoint = (side: number, ahead: number, down: number, horizonOffset: number) => {
    const d = ahead * cp - down * sp;
    return { x: side, y: ahead * sp + down * cp + horizonOffset * d, d };
  };
  return { yaw, pitch, roll, groundPoint };
}

// When exchanging the same marker at twelve or six, the palms straddle it.
// Their leading fingers remain over the selected point on the rubber.
export function palmFrame(contact: number, side: number, lift: number) {
  const overlap = Math.max(0, 1 - Math.abs(Math.cos(contact)) / 0.6);
  const a = contact - side * Math.sin(contact) * 0.235 * overlap * overlap * (3 - 2 * overlap);
  const cos = Math.cos(a),
    sin = Math.sin(a),
    r = rimRadius + lift * 0.34;
  return (u: number, v: number) =>
    wheelPoint((r - u) * cos - side * v * sin, (r - u) * sin + side * v * cos, rimTube + 0.0015 + lift);
}

// Elbow on the outward/downward side of the shoulder–wrist line. Solving
// the two links keeps the cuff attached during a transfer or a sideways look.
export function armPose(wrist: Point, side: number) {
  const upper = 0.315,
    fore = 0.28;
  const shoulder = { x: nivaEye.x - 0.054, y: nivaEye.y - 0.225, z: nivaEye.z + side * 0.185 };
  // Allow the seated shoulder to follow a distant grip before the elbow locks.
  const forwardReach = Math.sqrt(
    Math.max(0, (upper + fore - 0.008) ** 2 - (wrist.y - shoulder.y) ** 2 - (wrist.z - shoulder.z) ** 2),
  );
  shoulder.x = Math.max(shoulder.x, wrist.x - forwardReach);
  const dx = wrist.x - shoulder.x,
    dy = wrist.y - shoulder.y,
    dz = wrist.z - shoulder.z;
  const length = Math.hypot(dx, dy, dz);
  const ax = dx / length,
    ay = dy / length,
    az = dz / length;
  const along = Math.min(upper, (upper ** 2 - fore ** 2 + length ** 2) / (2 * length));
  const across = Math.sqrt(Math.max(0, upper ** 2 - along ** 2));
  const dot = -ay + side * 0.48 * az;
  const px = -dot * ax,
    py = -1 - dot * ay,
    pz = side * 0.48 - dot * az;
  const radial = across / Math.hypot(px, py, pz);
  const elbow = {
    x: shoulder.x + ax * along + px * radial,
    y: shoulder.y + ay * along + py * radial,
    z: shoulder.z + az * along + pz * radial,
  };
  const cuff = {
    x: wrist.x + 0.13 * (elbow.x - wrist.x),
    y: wrist.y + 0.13 * (elbow.y - wrist.y),
    z: wrist.z + 0.13 * (elbow.z - wrist.z),
  };
  return { shoulder, elbow, cuff };
}
