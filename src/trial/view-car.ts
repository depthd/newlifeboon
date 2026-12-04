import { type Car, type Wheel, type ПозаКузова, углы, точкаКузова, wheelFrame } from '../car/car.ts';
import { type Passport, доНоса } from '../car/passport.ts';

export type Point = { x: number; y: number; z: number };
export type Inspection = 'front' | 'rear';
export type Face = {
  points: Point[];
  color: string;
  anchor?: Point;
  layer?: number;
  part?: 'shell' | 'wheel' | 'suspension';
  wire?: number;
  detail?: boolean;
};

function plus(p: Point, v: Point, scale: number): Point {
  return { x: p.x + v.x * scale, y: p.y + v.y * scale, z: p.z + v.z * scale };
}
function between(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

// A low-poly solid tube between measured or body-mounted endpoints.
function tube(mesh: Face[], a: Point, b: Point, r: number, palette: readonly string[], segments = 6) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-5) return;
  const ax = { x: dx / length, y: dy / length, z: dz / length };
  const radial = Math.hypot(ax.x, ax.z);
  const u = radial > 0.001 ? { x: ax.z / radial, y: 0, z: -ax.x / radial } : { x: 1, y: 0, z: 0 };
  const v = { x: ax.y * u.z - ax.z * u.y, y: ax.z * u.x - ax.x * u.z, z: ax.x * u.y - ax.y * u.x };
  const ring = (center: Point, i: number) => {
    const angle = (i * 2 * Math.PI) / segments;
    return plus(plus(center, u, Math.cos(angle) * r), v, Math.sin(angle) * r);
  };
  for (let i = 0; i < segments; i++) {
    mesh.push({
      points: [ring(a, i), ring(b, i), ring(b, i + 1), ring(a, i + 1)],
      color: palette[i % palette.length],
    });
  }
}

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

export function bodyFaces(p: Passport, wheels: readonly Pick<Wheel, 'ahead' | 'right' | 'radius'>[], pose: ПозаКузова): Face[] {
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
    const onSide = wheels.filter((w) => Math.sign(w.right) === side).sort((a, b) => a.ahead - b.ahead);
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

  for (const face of mesh) face.part = 'shell';
  return mesh;
}

export function runningGearFaces(car: Car, p: Passport, pose: ПозаКузова, inspection?: Inspection): Face[] {
  const mesh: Face[] = [];
  const add = (color: string, ...points: Point[]) => mesh.push({ color, points });
  const body = (x: number, y: number, z: number) => точкаКузова(pose, x, y - p.cgHeight, z);
  const frames = car.wheels.map((w) => wheelFrame(car, w));
  if (p.suspensionGeometry) {
    const coil = (a: Point, b: Point, forward: Point, axle: Point) => {
      let last = plus(a, forward, 0.06);
      for (let k = 1; k <= 24; k++) {
        const t = k / 24,
          angle = t * 6 * Math.PI;
        const next = plus(
          plus(between(a, b, t), forward, 0.06 * Math.cos(angle)),
          axle,
          0.06 * Math.sin(angle),
        );
        mesh.push({ points: [last, next], color: '#c5aa68', wire: 0.016 });
        last = next;
      }
    };
    if (inspection !== 'front') {
      const l = frames[2].hub,
        r = frames[3].hub;
      const beam = ['#5c635e', '#89948a', '#59625c', '#424a45', '#393e3b', '#69776e'];
      tube(mesh, l, r, 0.052, beam);
      // The central differential housing widens the axle, leaving visible
      // clearance under it. Its dimensions and the arm shapes are illustrative.
      const along = (t: number) => between(l, r, t);
      tube(mesh, along(0.44), along(0.56), 0.116, beam, 8);
      tube(mesh, along(0.38), along(0.44), 0.085, beam);
      tube(mesh, along(0.56), along(0.62), 0.085, beam);
      if (inspection === 'rear')
        for (const side of [-1, 1]) {
          const seat = between(l, r, 0.5 + (side * 0.5 * p.suspensionGeometry.rearSpringTrack) / p.trackRear);
          const top = body(
            car.wheels[2].ahead,
            p.suspension.ride,
            side * p.suspensionGeometry.rearSpringTrack * 0.5,
          );
          coil(seat, top, frames[2].forward, frames[2].axle);
        }
    }
    if (inspection !== 'rear')
      for (let i = 0; i < 2; i++) {
        const frame = frames[i],
          w = car.wheels[i],
          side = Math.sign(w.right);
        const tone = ['#b9ac7c', '#a99868', '#7f7557', '#6d6850'];
        if (inspection === 'front') {
          const seat = plus(plus(frame.hub, frame.up, -0.05), frame.axle, -0.15 * side);
          coil(seat, body(w.ahead, p.suspension.ride, w.right * 0.64), frame.forward, frame.axle);
        }
        // Independent links go to this hub only. The inboard mounts follow the
        // sprung shell; the outboard ends follow the actual upright.
        for (const level of [-1, 1]) {
          const outer = plus(plus(frame.hub, frame.up, 0.11 * level), frame.axle, -0.07 * side);
          for (const dx of [-0.16, 0.16]) {
            const mount = body(w.ahead + dx, 0.42 + 0.115 * level, w.right * 0.46);
            tube(mesh, outer, mount, 0.022, tone, 4);
          }
        }
      }
  }
  for (const face of mesh) face.part = 'suspension';
  for (let wi = 0; wi < car.wheels.length; wi++) {
    if ((inspection === 'front' && wi >= 2) || (inspection === 'rear' && wi < 2)) continue;
    const wheel = car.wheels[wi],
      frame = frames[wi];
    const side = Math.sign(wheel.right);
    const width = wheel.ahead > 0 ? p.wheelFront.width : p.wheelRear.width;
    const wheelStart = mesh.length;
    function vertex(angle: number, rad: number, axial: number) {
      const rubber = wheel.freeRadius !== undefined && rad > wheel.radius * 0.8;
      if (rubber) {
        const crown = width / 2;
        const shoulder = Math.sqrt(Math.max(0, crown*crown - axial*axial));
        rad += wheel.freeRadius! - wheel.radius - crown + shoulder;
      }
      const x = rad * Math.cos(angle), y = rad * Math.sin(angle), z = side * axial;
      const { hub, forward, up, axle } = frame;
      const point = {
        x: hub.x + forward.x * x + up.x * y + axle.x * z,
        y: hub.y + forward.y * x + up.y * y + axle.y * z,
        z: hub.z + forward.z * x + up.z * y + axle.z * z,
      };
      // The rigid rim keeps its radius. Flatten only rubber against the actual loaded faces.
      if (rubber) for (const patch of wheel.patches ?? []) {
        const n = patch.normal, q = patch.point;
        const depth = (q.x-point.x)*n.x + (q.y-point.y)*n.y + (q.z-point.z)*n.z;
        if (depth > 0) { point.x += depth*n.x; point.y += depth*n.y; point.z += depth*n.z; }
      }
      return point;
    }
    const ring: Point[] = [],
      rim: Point[] = [];
    const segments = wheel.freeRadius ? 36 : 16;
    for (let i = 0; i < segments; i++) {
      const a = i * 2 * Math.PI / segments,
        b = (i + 1) * 2 * Math.PI / segments;
      const outside = vertex(a, wheel.radius, width / 2);
      ring.push(outside);
      rim.push(vertex(a, wheel.radius * 0.58, width * 0.51));
      const color = wheel.material === 'mud'
        ? Math.sin(a)*0.4 + Math.sin(4*(a+wheel.spinAngle))*0.4 > 0 ? '#68432b' : '#3e332b'
        : Math.sin(a)>0.25 ? '#424647' : '#252a2a';
      const bands = wheel.freeRadius ? [-0.5,-0.36,0,0.36,0.5] : [-0.5,0.5];
      for (let j=1; j<bands.length; j++) {
        const lo = width*bands[j-1], hi = width*bands[j];
        add(color,vertex(a,wheel.radius,hi),vertex(b,wheel.radius,hi),
          vertex(b,wheel.radius,lo),vertex(a,wheel.radius,lo));
      }
    }
    if (inspection || wheel.material === 'mud') {
      // V-shaped tread blocks rotate about the resolved wheel axis. From
      // behind the car they reveal wheelspin even if its body is stationary.
      const dirty = wheel.material === 'mud',
        radius = wheel.radius * 1.003;
      for (let k = 0; k < 14; k++) {
        const a = (k * 2 * Math.PI) / 14 - wheel.spinAngle;
        for (const sign of [-1, 1]) {
          const outside = width * 0.47 * sign,
            inside = width * 0.03 * sign;
          add(
            dirty ? (k % 3 ? '#95633e' : '#73492d') : '#545a57',
            vertex(a, radius, outside),
            vertex(a + 0.075, radius, outside),
            vertex(a + 0.19, radius, inside),
            vertex(a + 0.105, radius, inside),
          );
        }
      }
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
    const marker = -wheel.spinAngle + 0.2;
    if (inspection)
      add(
        '#e0b469',
        vertex(marker - 0.09, wheel.radius * 0.75, width * 0.525),
        vertex(marker - 0.07, wheel.radius * 0.97, width * 0.525),
        vertex(marker + 0.07, wheel.radius * 0.97, width * 0.525),
        vertex(marker + 0.09, wheel.radius * 0.75, width * 0.525),
      );
    for (let i = wheelStart; i < mesh.length; i++) mesh[i].part = 'wheel';
    const sidewall = vertex(0, 0, width * 0.52);
    for (let i = rimFacesStart; i < mesh.length; i++) {
      mesh[i].anchor = sidewall;
      mesh[i].layer = i - rimFacesStart;
    }
  }
  return mesh;
}

export function carFaces(car: Car, p: Passport, pose: ПозаКузова, inspection?: Inspection): Face[] {
  return [...bodyFaces(p, car.wheels, pose), ...runningGearFaces(car, p, pose, inspection)];
}
