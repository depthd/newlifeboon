import { type Car, type ПозаКузова, углы, повернуть, точкаКузова, центрКолеса } from '../car/car.ts';
import { type Passport, доНоса } from '../car/passport.ts';

export type Point = { x: number; y: number; z: number };
export type Face = { points: Point[]; color: string; anchor?: Point; layer?: number };

// Decompose against heading around world vertical. Build yaw × pitch × roll so the
// visual forward vector keeps the measured heading while its elevation changes.
export function visualPose(car: Car, scale: number): ПозаКузова {
  if (scale === 1) return car;
  const { yaw, pitch, roll } = углы(car.q);
  // Full gain for everyday lean; fade out as the car approaches a rollover.
  const gain =
    1 +
    (scale - 1) *
      Math.max(0, Math.min(1, (Math.PI / 3 - Math.max(Math.abs(roll), Math.abs(pitch))) / (0.25 * Math.PI)));
  if (gain === 1) return car;
  const cy = Math.cos(yaw / 2),
    sy = Math.sin(-yaw / 2);
  const cp = Math.cos((gain * pitch) / 2),
    sp = Math.sin((gain * pitch) / 2);
  const cr = Math.cos((gain * roll) / 2),
    sr = Math.sin((gain * roll) / 2);
  return {
    x: car.x,
    y: car.y,
    z: car.z,
    q: {
      w: cy * cp * cr - sy * sp * sr,
      x: cy * cp * sr + sy * sp * cr,
      y: sy * cp * cr + cy * sp * sr,
      z: cy * sp * cr - sy * cp * sr,
    },
  };
}

export function carFaces(car: Car, p: Passport, pose: ПозаКузова): Face[] {
  const mesh: Face[] = [];
  const add = (color: string, ...points: Point[]) => mesh.push({ color, points });
  const body = (x: number, y: number, z: number) => точкаКузова(pose, x, y - p.cgHeight, z);
  const nose = доНоса(p),
    half = p.width / 2;
  const pigment = [(p.цвет >> 16) & 255, (p.цвет >> 8) & 255, p.цвет & 255];
  const lit = (light: number, tint: number) =>
    'rgb(' + pigment.map((c) => Math.round(c * light + tint)).join(',') + ')';
  const paint = [lit(0.85, 12), lit(0.8, 49), lit(0.72, 18)];
  const glass = p.стёкла;
  const sections = p.силуэт.map(([back, y]) => {
    const window = y > glass.низ && back >= glass.от - 0.08 && back <= glass.до + 0.08;
    const width = half * (window ? 0.82 : 0.96);
    return { back, y, window, l: body(nose - back, y, -width), r: body(nose - back, y, width) };
  });
  for (let i = 0; i < sections.length; i++) {
    const a = sections[i],
      b = sections[(i + 1) % sections.length];
    const pane = (a.window || b.window) && Math.abs(a.y - b.y) > 0.18;
    const horizontal = Math.abs(b.back - a.back) > 1.2 * Math.abs(b.y - a.y);
    add(pane ? '#3c525b' : horizontal ? paint[1] : paint[2], a.l, a.r, b.r, b.l);
  }
  for (const side of [-1, 1]) {
    const z = side * half * 0.96;
    const onSide = car.wheels.filter((w) => Math.sign(w.right) === side).sort((a, b) => a.ahead - b.ahead);
    const rearArchBack = nose - onSide[0].ahead + onSide[0].radius + 0.075;
    // Some passports explicitly close the floor at the front. Include the top and
    // bumpers, then replace that straight lower edge with both wheel openings.
    let rearEnd = sections.length - 1;
    while (rearEnd > 0 && sections[rearEnd].back < rearArchBack) rearEnd--;
    const lateral = sections.slice(0, rearEnd + 1).map((s) => (side < 0 ? s.l : s.r));
    // Wheel arches are part of the sprung shell. Hubs below are positioned
    // independently by the computed suspension travel, including at full droop.
    const first = sections[0],
      last = sections[rearEnd],
      sill = Math.min(first.y, last.y) + 0.02;
    for (const w of onSide) {
      const arch = w.radius + 0.075;
      for (let i = 10; i >= 0; i--) {
        const a = (i * Math.PI) / 10,
          x = w.ahead + arch * Math.cos(a);
        const y = w.radius + arch * Math.sin(a);
        if (i === 10) lateral.push(body(x, sill, z));
        lateral.push(body(x, y, z));
        if (i === 0) lateral.push(body(x, sill, z));
      }
    }
    add(side < 0 ? paint[0] : paint[2], ...lateral);
    const front = nose - glass.от,
      rear = nose - glass.до,
      pillar = (front + rear) / 2;
    const pane = (x: number, y: number) => body(x, y, side * half * 0.97);
    add(
      '#48616b',
      pane(front, glass.низ),
      pane(front - 0.26, glass.верх),
      pane(pillar + 0.035, glass.верх),
      pane(pillar + 0.035, glass.низ),
    );
    add(
      '#354b55',
      pane(pillar - 0.035, glass.низ),
      pane(pillar - 0.035, glass.верх),
      pane(rear + 0.22, glass.верх),
      pane(rear, glass.низ),
    );
    // Window sill is a body-fixed horizontal reference in the outside camera.
    add(
      '#b5c4c6',
      pane(rear, glass.низ - 0.018),
      pane(rear, glass.низ),
      pane(front, glass.низ),
      pane(front, glass.низ - 0.018),
    );
  }
  const rearFacesStart = mesh.length;
  const rear = nose - p.length - 0.038,
    lampY = p.height * 0.415;
  for (const side of [-1, 1]) {
    const z = half * 0.75 * side;
    add(
      '#ee624d',
      body(rear, lampY - 0.04, z - 0.135),
      body(rear, lampY + 0.048, z - 0.135),
      body(rear, lampY + 0.048, z + 0.135),
      body(rear, lampY - 0.04, z + 0.135),
    );
  }
  const fascia = (low: number, high: number, width: number, color: string) => {
    add(
      color,
      body(rear, low, -width),
      body(rear, high, -width),
      body(rear, high, width),
      body(rear, low, width),
    );
  };
  fascia(0.3, 0.35, half * 0.87, '#384346');
  fascia(0.36, 0.45, 0.2, '#edeacb');

  // Decals on one rear panel share its sorting plane. Otherwise, an oblique
  // camera can incorrectly paint the middle of the panel over the far lamp.
  const anchor = body(rear - 0.1, lampY, 0);
  for (let i = rearFacesStart; i < mesh.length; i++) mesh[i].anchor = anchor;

  for (const wheel of car.wheels) {
    const hub = центрКолеса(car, wheel, wheel.travel),
      side = Math.sign(wheel.right);
    const width = wheel.ahead > 0 ? p.wheelFront.width : p.wheelRear.width;
    const cs = Math.cos(wheel.steer),
      sn = Math.sin(wheel.steer);
    function vertex(angle: number, rad: number, axial: number) {
      const x = rad * Math.cos(angle),
        y = rad * Math.sin(angle),
        z = side * axial;
      const v = повернуть(car.q, { x: x * cs - z * sn, y, z: x * sn + z * cs });
      return { x: hub.x + v.x, y: hub.y + v.y, z: hub.z + v.z };
    }
    const ring: Point[] = [],
      rim: Point[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8,
        b = ((i + 1) * Math.PI) / 8;
      const outside = vertex(a, wheel.radius, width / 2);
      ring.push(outside);
      rim.push(vertex(a, wheel.radius * 0.58, width * 0.51));
      add(
        Math.sin(a) > 0.25 ? '#424647' : '#252a2a',
        outside,
        vertex(b, wheel.radius, width / 2),
        vertex(b, wheel.radius, -width / 2),
        vertex(a, wheel.radius, -width / 2),
      );
    }
    const rimFacesStart = mesh.length;
    add('#252b2d', ...ring);
    add('#526064', ...rim);
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5 - wheel.spinAngle,
        axial = width * 0.52;
      add(
        '#a8b0af',
        vertex(a - 0.25, wheel.radius * 0.13, axial),
        vertex(a - 0.11, wheel.radius * 0.55, axial),
        vertex(a + 0.11, wheel.radius * 0.55, axial),
        vertex(a + 0.25, wheel.radius * 0.13, axial),
      );
    }
    const sidewall = vertex(0, 0, width * 0.52);
    for (let i = rimFacesStart; i < mesh.length; i++) {
      mesh[i].anchor = sidewall;
      mesh[i].layer = i - rimFacesStart;
    }
  }
  return mesh;
}
