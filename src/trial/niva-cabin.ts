import type { Car } from '../car/car.ts';
import type { Point } from './view-car.ts';

export const nivaEye = { x: 0.042, y: 0.740, z: -0.32928 };
const wheel = { x: 0.902, y: 0.410, z: nivaEye.z };
const radius = 0.193;
const baseGrips = [-2.77, -0.37];
type Projection = (point: Point) => { x: number; y: number; d: number };
type FacePainter = (points: Point[], color: string) => void;

function pointOnWheel(angle: number, r = radius, x = wheel.x): Point {
  return { x, y: wheel.y - r * Math.sin(angle), z: wheel.z + r * Math.cos(angle) };
}

export class NivaCabin {
  private grip: { angle: number; wheelAngle: number } | null = null;
  private hands = [...baseGrips];
  private camera = { co: 1, si: 0, f: 1, cx: 0, cy: 0 };

  reset() {
    this.grip = null;
    this.hands = [...baseGrips];
  }

  hold(angle: number | null, wheelAngle: number) {
    this.grip = angle === null ? null : { angle, wheelAngle };
  }

  pointerAngle(x: number, y: number, holding: boolean) {
    const { co, si, f, cx, cy } = this.camera;
    const screenX = (x - cx) / f;
    const forward = co - si * screenX;
    if (forward <= 0.01) return null;
    const depth = (wheel.x - nivaEye.x) / forward;
    const lateral = (si + co * screenX) * depth;
    const down = (y - cy) * depth / f + wheel.y - nivaEye.y;
    const distance = Math.hypot(lateral, down);
    if (holding ? distance < radius * 0.28 : Math.abs(distance - radius) > 0.046) return null;
    return Math.atan2(down, lateral);
  }

  draw(ctx: CanvasRenderingContext2D, car: Car, angle: number, look: number, dt: number,
       w: number, h: number, f: number, paint: (points: ReturnType<Projection>[], color: string) => void) {
    const co = Math.cos(look), si = Math.sin(look), cx = w / 2, cy = h * 0.38;
    this.camera = { co, si, f, cx, cy };
    const project: Projection = ({ x, y, z }) => {
      const dx = x - nivaEye.x, dz = z - nivaEye.z;
      return { x: co * dz - si * dx, y: nivaEye.y - y, d: co * dx + si * dz };
    };
    const face: FacePainter = (points, color) => paint(points.map(project), color);
    const screen = (point: Point) => {
      const p = project(point);
      return { x: cx + p.x * f / p.d, y: cy + p.y * f / p.d, scale: f / p.d, d: p.d };
    };
    const stroke = (points: Point[], width: number, color: string) => {
      const positions = points.map(screen);
      if (positions.some(p => p.d <= 0.06)) return;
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
    const across = (x: number, y: number, width: number) => [p(x, y, -width), p(x, y, width)];
    const panel = (a: Point[], b: Point[], color: string) => face([...a, ...b.slice().reverse()], color);
    panel(across(0.382, 0.93, 0.8064), across(-1.35, 0.92, 0.79), '#6a6860');
    for (const side of [-1, 1]) {
      const s = (x: number, y: number, z: number) => p(x, y, side * z);
      face([s(0.802, 0.33, 0.8064), s(-1.25, 0.31, 0.81), s(-1.25, -0.65, 0.76), s(0.81, -0.64, 0.76)], '#303431');
      face([s(0.79, 0.32, 0.79), s(-1.25, 0.31, 0.79), s(-1.25, 0.23, 0.75), s(0.77, 0.23, 0.75)], '#494c46');
      face([s(0.802, 0.33, 0.8064), s(0.382, 0.930, 0.8064), s(0.32, 0.918, 0.74), s(0.707, 0.33, 0.74)], '#4b4c46');
      face([s(-0.02, 0.19, 0.747), s(-0.47, 0.19, 0.747), s(-0.45, 0.14, 0.73), s(0.01, 0.14, 0.73)], '#777b72');
    }
    face([p(0.802, 0.330, -0.8064), p(1.632, 0.24, -0.8064),
      p(1.632, 0.24, 0.8064), p(0.802, 0.330, 0.8064)], '#777b59');
    panel(across(0.802, 0.330, 0.8064), across(0.755, 0.306, 0.75), '#1e2423');
    panel(across(0.755, 0.306, 0.75), across(0.62, 0.243, 0.745), '#454945');
    panel(across(0.62, 0.243, 0.745), across(0.62, -0.22, 0.745), '#292d2a');
    const quad = (x: number, top: number, bottom: number, left: number, right: number, color: string) =>
      face([p(x, top, left), p(x, top, right), p(x, bottom, right), p(x, bottom, left)], color);
    const speed = 3.6 * Math.hypot(car.vx, car.vz);
    const instrumentX = 0.79;
    face([p(0.82, 0.425, -0.54), p(0.82, 0.425, -0.12),
      p(instrumentX, 0.599, -0.135), p(instrumentX, 0.599, -0.525)], '#292f30');
    quad(instrumentX, 0.599, 0.29, -0.525, -0.135, '#151b1c');
    const dial = (z: number, fraction: number) => {
      const center = p(instrumentX - 0.002, 0.474, z);
      const ring = Array.from({ length: 37 }, (_, i) => {
        const a = i / 36 * Math.PI * 2;
        return p(center.x, center.y + 0.059 * Math.sin(a), z + 0.059 * Math.cos(a));
      });
      face(ring, '#262d2f');
      for (let i = 0; i <= 8; i++) {
        const a = (0.75 + 1.5 * i / 8) * Math.PI;
        const at = (r: number) => p(center.x, center.y - r * Math.sin(a), z + r * Math.cos(a));
        stroke([at(0.044), at(0.053)], 0.0035, i === 8 ? '#d88140' : '#cdd5c9');
      }
      const a = (0.75 + 1.5 * Math.min(1, fraction)) * Math.PI;
      stroke([center, p(center.x, center.y - 0.043 * Math.sin(a), z + 0.043 * Math.cos(a))], 0.0045, '#eb8d55');
    };
    dial(-0.433, car.rpm / 6000);
    dial(-0.225, speed / 160);
    const cluster = screen(p(instrumentX - 0.004, 0.552, -0.32928));
    if (cluster.d > 0.12) {
      const size = Math.max(10, Math.min(16, cluster.scale * 0.026));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${size}px monospace`;
      ctx.fillStyle = '#e2e8cc';
      ctx.fillText(`${Math.round(speed)} км/ч`, cluster.x, cluster.y - size * 0.53);
      ctx.font = `500 ${size * 0.75}px monospace`;
      ctx.fillText(`${Math.round(car.rpm)} · ${car.reverse ? 'R' : car.gear + 1}`, cluster.x, cluster.y + size * 0.61);
    }
    const fascia = 0.685;
    quad(fascia, 0.407, 0.075, -0.133, 0.205, '#222829');
    for (const [left, right] of [[-0.108, 0.024], [0.045, 0.176]]) {
      quad(fascia, 0.391, 0.311, left, right, '#111615');
      for (let i = 0; i < 4; i++) {
        const y = 0.379 - i * 0.018;
        quad(fascia, y, y - 0.005, left + 0.008, right - 0.008, '#737d76');
      }
    }
    for (const z of [-0.071, 0.036, 0.143]) {
      const knob = screen(p(fascia, 0.231, z));
      if (knob.d <= 0.06) continue;
      ctx.fillStyle = '#626d68';
      ctx.beginPath();
      ctx.ellipse(knob.x, knob.y, knob.scale * 0.026 * co, knob.scale * 0.026, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    quad(0.619, 0.175, 0.114, 0.365, 0.527, '#151b1a');
    // Mirror housing and glass mounted at the top centre of the windshield.
    face([p(0.50, 0.925, -0.020), p(0.50, 0.925, 0.020),
      p(0.50, 0.829, 0.020), p(0.50, 0.829, -0.020)], '#252b29');
    face([p(0.47, 0.853, -0.135), p(0.47, 0.853, 0.135), p(0.47, 0.789, 0.135),
      p(0.47, 0.789, -0.135)], '#272d2a');
    face([p(0.465, 0.845, -0.122), p(0.465, 0.845, 0.122), p(0.465, 0.799, 0.122),
      p(0.465, 0.799, -0.122)], '#718684');
    const rim = Array.from({ length: 65 }, (_, i) => pointOnWheel(i * Math.PI / 32));
    stroke(rim, 0.033, '#141817');
    stroke(rim, 0.020, '#3c413d');
    for (const spoke of [0.02, Math.PI - 0.02, Math.PI / 2])
      stroke([pointOnWheel(angle + spoke, 0.035), pointOnWheel(angle + spoke, radius - 0.013)], 0.047, '#292d2a');
    const hub = screen(wheel);
    if (hub.d > 0.06) {
      ctx.fillStyle = '#373d38';
      ctx.beginPath();
      ctx.ellipse(hub.x, hub.y, hub.scale * 0.079 * co, hub.scale * 0.056, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const gripAngle = this.grip && wrap(this.grip.angle + angle - this.grip.wheelAngle);
    const active = gripAngle === null ? -1 : Math.cos(gripAngle) < 0 ? 0 : 1;
    for (const [i, rest] of baseGrips.entries()) {
      // The opposite hand takes over across the centreline. The released wrist
      // unwinds toward its neutral grip instead of following multiple revolutions.
      const target = active === i && gripAngle !== null ? gripAngle : rest;
      this.hands[i] = active === i ? target : this.hands[i] + wrap(target - this.hands[i]) * (1 - Math.exp(-13 * dt));
      const hand = this.hands[i];
      const palm = pointOnWheel(hand, radius, 0.876);
      const side = i === 0 ? -1 : 1;
      const elbow = p(0.34, 0.02, wheel.z + side * 0.235);
      const wrist = p(0.82, palm.y - 0.048, palm.z + side * 0.022);
      const sleeve = p(0.64, wrist.y - 0.118, wrist.z + side * 0.061);
      stroke([sleeve, elbow], 0.074, '#252d30');
      stroke([wrist, sleeve], 0.082, '#303b3f');
      stroke([wrist, p(0.68, wrist.y - 0.073, wrist.z + side * 0.05)], 0.049, '#48565a');
      stroke([wrist, palm], 0.056, '#a66f53');
      stroke([palm, pointOnWheel(hand, radius - 0.025, 0.893)], 0.052, '#c18b68');
      for (const finger of [-0.12, 0, 0.12]) {
        stroke([pointOnWheel(hand + finger, radius + 0.012, 0.88),
          pointOnWheel(hand + finger, radius + 0.006, 0.908)], 0.014, '#ca9573');
      }
    }
  }
}
