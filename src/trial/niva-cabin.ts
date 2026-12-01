import type { Car } from '../car/car.ts';
import type { Point } from './view-car.ts';

import { CabinShell, instrumentX } from './niva-dash.ts';
import { CabinMirror } from './niva-mirror.ts';
import { gripStamp, wheelStamp } from './niva-wheel.ts';

export const nivaEye = { x: 0.042, y: 0.74, z: -0.32928 };
const wheel = { x: 0.902, y: 0.41, z: nivaEye.z };
const radius = 0.193;
const baseGrips = [-2.77, -0.37];
type Projection = (point: Point) => { x: number; y: number; d: number };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function pointOnWheel(angle: number, r = radius, x = wheel.x): Point {
  return { x, y: wheel.y - r * Math.sin(angle), z: wheel.z + r * Math.cos(angle) };
}

export class NivaCabin {
  private grip: { angle: number; wheelAngle: number } | null = null;
  private hands = [...baseGrips];
  private readonly shell = new CabinShell();
  private readonly mirror = new CabinMirror();
  private readonly wheelImage = wheelStamp();
  private readonly handImages = [0, 0.5, 1].map(gripStamp);
  private lastAngle = 0;
  private active = -1;
  private camera = { co: 1, si: 0, f: 1, cx: 0, cy: 0 };

  reset() {
    this.grip = null;
    this.active = -1;
    this.hands = [...baseGrips];
  }

  hold(angle: number | null, wheelAngle: number) {
    this.active = angle === null ? -1 : Number(Math.cos(angle) >= 0);
    this.lastAngle = wheelAngle;
    this.grip = angle === null ? null : { angle, wheelAngle };
  }

  pointerAngle(x: number, y: number, holding: boolean) {
    const { co, si, f, cx, cy } = this.camera;
    const screenX = (x - cx) / f;
    const forward = co - si * screenX;
    if (forward <= 0.01) return null;
    const depth = (wheel.x - nivaEye.x) / forward;
    const lateral = (si + co * screenX) * depth;
    const down = ((y - cy) * depth) / f + wheel.y - nivaEye.y;
    const distance = Math.hypot(lateral, down);
    if (holding ? distance < radius * 0.28 : Math.abs(distance - radius) > 0.046) return null;
    return Math.atan2(down, lateral);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    car: Car,
    angle: number,
    look: number,
    dt: number,
    w: number,
    h: number,
    f: number,
    trees: readonly Point[],
  ) {
    const co = Math.cos(look),
      si = Math.sin(look),
      cx = w / 2,
      cy = h * 0.38;
    this.camera = { co, si, f, cx, cy };
    const project: Projection = ({ x, y, z }) => {
      const dx = x - nivaEye.x,
        dz = z - nivaEye.z;
      return { x: co * dz - si * dx, y: nivaEye.y - y, d: co * dx + si * dz };
    };

    const screen = (point: Point) => {
      const p = project(point);
      return { x: cx + (p.x * f) / p.d, y: cy + (p.y * f) / p.d, scale: f / p.d, d: p.d };
    };
    const stroke = (points: Point[], width: number, color: string) => {
      const positions = points.map(screen);
      if (positions.some((p) => p.d <= 0.06)) return;
      ctx.beginPath();
      for (const [i, p] of positions.entries()) {
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width * positions[0].scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };
    const p = (x: number, y: number, z: number) => ({ x, y, z });
    this.shell.draw(ctx, project, w, h, f, look);
    const speed = 3.6 * Math.hypot(car.vx, car.vz);
    for (const [z, fraction] of [
      [-0.432, car.rpm / 6000],
      [-0.226, speed / 160],
    ]) {
      const a = (0.75 + 1.5 * Math.min(1, fraction)) * Math.PI;
      stroke(
        [p(instrumentX, 0.508, z), p(instrumentX, 0.508 - 0.047 * Math.sin(a), z + 0.047 * Math.cos(a))],
        0.0042,
        '#ee9863',
      );
    }
    const display = screen(p(instrumentX, 0.535, wheel.z));
    if (display.d > 0.1) {
      const size = Math.max(9, Math.min(16, display.scale * 0.025));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#eee8d6';
      ctx.font = `600 ${size}px monospace`;
      ctx.fillText(`${Math.round(speed)} км/ч`, display.x, display.y - size * 0.57);
      ctx.font = `500 ${size * 0.78}px monospace`;
      ctx.fillText(
        `${Math.round(car.rpm)} · ${car.reverse ? 'R' : car.gear + 1}`,
        display.x,
        display.y + size * 0.54,
      );
    }

    // Rear-view mirror housing sits slightly inboard, canted toward the eye.
    const topLeft = screen(p(0.48, 0.908, -0.138)),
      topRight = screen(p(0.535, 0.92, 0.058));
    if (topLeft.d > 0.1 && topRight.d > 0.1) {
      const bottomLeft = screen(p(0.48, 0.855, -0.138));
      stroke([p(0.478, 0.926, -0.048), p(0.478, 0.926, -0.031)], 0.014, '#343a39');
      stroke([p(0.478, 0.927, -0.041), p(0.49, 0.923, -0.041), p(0.5, 0.912, -0.039)], 0.01, '#282e2d');
      ctx.save();
      ctx.transform(
        (topRight.x - topLeft.x) / 176,
        (topRight.y - topLeft.y) / 176,
        (bottomLeft.x - topLeft.x) / 48,
        (bottomLeft.y - topLeft.y) / 48,
        topLeft.x,
        topLeft.y,
      );
      ctx.fillStyle = '#272e2e';
      ctx.beginPath();
      ctx.roundRect(-3, -3, 182, 55, 9);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(0, 0, 176, 48, 7);
      ctx.clip();
      ctx.drawImage(this.mirror.draw(car, trees, dt), 0, 0);
      ctx.restore();
    }

    // Rotate the stamped wheel in its physical plane, then project vertical
    // strips. Looking sideways changes depth across the rim, including its
    // hit area. Keep the unrotated outer radius at the verified 193 mm.
    // Column shroud and indicator stalks fill the recess below the cluster.
    const stalk = (z: number, rise: number) => [
      p(0.76, 0.379, wheel.z),
      p(0.769, 0.378 + rise * 0.62, wheel.z + z * 0.74),
      p(0.76, 0.378 + rise, wheel.z + z),
    ];
    for (const [z, rise] of [
      [-0.152, 0.045],
      [0.145, 0.021],
    ]) {
      const points = stalk(z, rise);
      stroke(points, 0.013, '#1a2021');
      stroke(points.slice(1), 0.02, '#303638');
    }
    const hub = screen(wheel);
    if (hub.d > 0.12) {
      const edge = 0.215;
      const paintWheel = () => {
        ctx.rotate(angle);
        ctx.drawImage(this.wheelImage, -edge, -edge, 2 * edge, 2 * edge);
      };
      if (Math.abs(look) < 0.001) {
        ctx.save();
        ctx.transform(hub.scale, 0, 0, hub.scale, hub.x, hub.y);
        paintWheel();
        ctx.restore();
      } else {
        // Each pair of triangles shares all four projected corners. This
        // keeps the rubber outline continuous when the driver looks sideways.
        const count = 8,
          span = (2 * edge) / count;
        for (let j = 0; j < count; j++) {
          const left = -edge + span * j;
          for (const sign of [-1, 1]) {
            const z = sign === -1 ? left : left + span;
            const y = sign * edge;
            const a = screen(p(wheel.x, wheel.y - y, wheel.z + z));
            const b = screen(p(wheel.x, wheel.y - y, wheel.z + z - sign * span));
            const c = screen(p(wheel.x, wheel.y + y, wheel.z + z));
            const xx = (b.x - a.x) / (-sign * span),
              xy = (b.y - a.y) / (-sign * span);
            const yy = (c.y - a.y) / (-2 * y);
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.lineTo(c.x, c.y);
            ctx.closePath();
            ctx.clip();
            ctx.transform(xx, xy, 0, yy, a.x - xx * z, a.y - xy * z - yy * y);
            paintWheel();
            ctx.restore();
          }
        }
      }
    }

    const contact = this.grip && wrap(this.grip.angle + angle - this.grip.wheelAngle);
    const direction = Math.sign(angle - this.lastAngle);
    this.lastAngle = angle;
    if (contact !== null) {
      // A little overlap prevents the lead hand alternating at twelve or six.
      const lateral = Math.cos(contact);
      const receiving = Number(lateral > 0);
      if (Math.abs(lateral) > 0.12 && Math.abs(wrap(this.hands[receiving] - contact)) < 0.55)
        this.active = receiving;
    }
    // Draw the loaded hand last, over the one reaching for the next grip.
    for (const i of this.active === 0 ? [1, 0] : [0, 1]) {
      const side = i === 0 ? -1 : 1;
      let target = baseGrips[i];
      if (contact !== null && i === this.active) target = contact;
      else if (contact !== null && direction !== 0) {
        const ahead = contact + direction * 0.6;
        if (side * Math.cos(contact) > 0.12) target = contact;
        else if (side * Math.cos(ahead) > 0) target = ahead;
      }
      const delta = wrap(target - this.hands[i]);
      this.hands[i] += i === this.active ? delta : delta * (1 - Math.exp(-16 * dt));
      const hand = this.hands[i];
      const lift = i === this.active ? 0 : Math.min(0.035, Math.abs(delta) * 0.037);
      const touch = pointOnWheel(hand, radius + lift, wheel.x - 0.005 - lift);
      // Hand-local axes: inward across the rim and down the fingers.
      const inwardZ = -Math.cos(hand),
        inwardY = Math.sin(hand);
      const downZ = -side * Math.sin(hand),
        downY = -side * Math.cos(hand);
      const local = (u: number, v: number) =>
        p(touch.x, touch.y + u * inwardY + v * downY, touch.z + u * inwardZ + v * downZ);
      const wrist = local(-0.025, 0.046);
      const sleeve = p(0.52, 0.095, wheel.z + side * 0.192);
      const elbow = p(0.29, -0.026, wheel.z + side * 0.247);
      const cuffPoint = p(wrist.x - 0.045, wrist.y - 0.032, wrist.z + side * 0.015);
      const cuff = screen(cuffPoint),
        bend = screen(sleeve),
        end = screen(elbow);
      stroke([cuffPoint, wrist], 0.044, '#b48465');
      if (Math.min(cuff.d, bend.d, end.d) > 0.06) {
        const dz = cuff.x - bend.x,
          dy = cuff.y - bend.y,
          len = Math.hypot(dz, dy) || 1;
        const nx = -dy / len,
          ny = dz / len;
        const fabric = ctx.createLinearGradient(
          cuff.x - nx * 0.034 * cuff.scale,
          cuff.y - ny * 0.034 * cuff.scale,
          cuff.x + nx * 0.034 * cuff.scale,
          cuff.y + ny * 0.034 * cuff.scale,
        );
        fabric.addColorStop(0, '#1e2b30');
        fabric.addColorStop(0.38, '#4e5e62');
        fabric.addColorStop(0.74, '#3e4c50');
        fabric.addColorStop(1, '#263338');
        const nearCuff = { x: cuff.x - 0.17 * dz, y: cuff.y - 0.17 * dy, scale: cuff.scale * 1.04 };
        const profile = [
          [end, 0.056],
          [bend, 0.051],
          [nearCuff, 0.038],
          [cuff, 0.031],
        ] as const;
        ctx.beginPath();
        for (const [v, r] of profile) ctx.lineTo(v.x + nx * r * v.scale, v.y + ny * r * v.scale);
        for (let j = profile.length - 1; j >= 0; j--) {
          const [v, r] = profile[j];
          ctx.lineTo(v.x - nx * r * v.scale, v.y - ny * r * v.scale);
        }
        ctx.closePath();
        ctx.fillStyle = fabric;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cuff.x + nx * 0.029 * cuff.scale, cuff.y + ny * 0.029 * cuff.scale);
        ctx.lineTo(cuff.x - nx * 0.029 * cuff.scale, cuff.y - ny * 0.029 * cuff.scale);
        ctx.strokeStyle = '#263338';
        ctx.lineWidth = 0.013 * cuff.scale;
        ctx.stroke();
        ctx.strokeStyle = '#66716d';
        ctx.lineWidth = 0.002 * cuff.scale;
        ctx.beginPath();
        ctx.moveTo(nearCuff.x + nx * 0.036 * cuff.scale, nearCuff.y + ny * 0.036 * cuff.scale);
        ctx.quadraticCurveTo(
          nearCuff.x + 0.055 * dz,
          nearCuff.y + 0.055 * dy,
          nearCuff.x - nx * 0.03 * cuff.scale,
          nearCuff.y - ny * 0.03 * cuff.scale,
        );
        ctx.stroke();
      }
      const origin = screen(touch),
        u = screen(local(0.05, 0)),
        v = screen(local(0, 0.05));
      if (origin.d > 0.1) {
        ctx.save();
        ctx.transform(
          (u.x - origin.x) / 0.05,
          (u.y - origin.y) / 0.05,
          (v.x - origin.x) / 0.05,
          (v.y - origin.y) / 0.05,
          origin.x,
          origin.y,
        );
        ctx.drawImage(this.handImages[Math.round(2 * lift / 0.035)], -0.092, -0.092, 0.184, 0.184);
        ctx.restore();
      }
    }
  }
}
