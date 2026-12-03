import type { Car, Sampler } from '../car/car.ts';
import type { Point } from './view-car.ts';

import { CabinShell, instrumentX, dialY, displayY, dialAngle, gauges } from './niva-dash.ts';
import { CabinMirror } from './niva-mirror.ts';
import { gripStamp, WheelGripPose } from './niva-wheel.ts';
import { armPose, columnMountDepth, mirror, wheel, wheelPoint, palmFrame, type CabinCamera } from './niva-layout.ts';
import { RimImage } from './niva-rim-image.ts';

export class NivaCabin {
  readonly grips = new WheelGripPose();
  private readonly shell = new CabinShell();
  private readonly mirror = new CabinMirror();
  private readonly rim = new RimImage();
  private readonly handImages = [0, 0.5, 1].map(gripStamp);
  private camera?: CabinCamera;

  reset() {
    this.grips.reset();
  }

  pointerAngle(x: number, y: number, holding: boolean) {
    return this.camera?.pointerAngle(x, y, holding) ?? null;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    car: Car,
    eyeHeight: number,
    angle: number,
    look: number,
    dt: number,
    w: number,
    h: number,
    camera: CabinCamera,
    trees: readonly Point[],
    ground: Sampler,
    waterAt?: (x: number, z: number) => number,
  ) {
    this.camera = camera;
    const { screen } = camera;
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
    this.shell.draw(ctx, camera, w, h, look);
    const speed = 3.6 * Math.hypot(car.vx, car.vz);
    for (const [z, value, max] of [
      [gauges.rpm.z, car.rpm / 1000, gauges.rpm.max],
      [gauges.speed.z, speed, gauges.speed.max],
    ]) {
      const a = dialAngle(value, max);
      stroke(
        [p(instrumentX, dialY, z), p(instrumentX, dialY - 0.047 * Math.sin(a), z + 0.047 * Math.cos(a))],
        0.0042,
        '#f4ebdf',
      );
    }
    const display = screen(p(instrumentX, displayY, wheel.z));
    if (display.d > 0.1 && w >= 285) {
      const size = Math.max(9, Math.min(16, display.scale * 0.025));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#eee8d6';
      ctx.font = `600 ${size}px monospace`;
      ctx.fillText(`${Math.round(speed)} км/ч`, display.x, display.y - size * 0.57);
      ctx.font = `500 ${size * 0.78}px monospace`;
      ctx.fillText(`${Math.round(car.rpm)} rpm`, display.x, display.y + size * 0.48);
      ctx.fillText(`Пер. ${car.reverse ? 'R' : car.gear + 1}`, display.x, display.y + size * 1.38);
    }

    // Rear-view mirror housing sits slightly inboard, canted toward the eye.
    const topLeft = screen(mirror.left),
      topRight = screen(mirror.right);
    if (topLeft.d > 0.1 && topRight.d > 0.1) {
      const bottomLeft = screen(mirror.bottomLeft);
      stroke([p(0.394, 0.899, -0.048), p(0.394, 0.899, -0.031)], 0.014, '#343a39');
      stroke([mirror.mount, p(0.37, 0.878, -0.041), p(0.382, 0.845, -0.039)], 0.01, '#282e2d');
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
      ctx.drawImage(this.mirror.draw(car, eyeHeight, trees, dt, ground, waterAt), 0, 0);
      ctx.restore();
    }

    // Shroud exits the vertical apron along the steering column.
    const column = wheelPoint(0, 0, -0.103);
    stroke([wheelPoint(0, 0, -0.025), wheelPoint(0, 0, -columnMountDepth)], 0.066, '#2b3234');
    for (const [z, rise] of [
      [-0.155, 0.041],
      [0.151, 0.019],
    ]) {
      const points = [
        column,
        p(column.x, column.y + rise * 0.65, column.z + z * 0.72),
        p(column.x - 0.012, column.y + rise, column.z + z),
      ];
      stroke(points, 0.012, '#202628');
      stroke(points.slice(1), 0.017, '#414748');
    }
    this.rim.draw(ctx, camera, w, h, look, angle);

    this.grips.step(angle, dt);
    // Draw the loaded hand last, over the one reaching for the next grip.
    for (const i of this.grips.active === 0 ? [1, 0] : [0, 1]) {
      const side = i === 0 ? -1 : 1;
      const hand = this.grips.angles[i];
      const lift = this.grips.lift[i];
      const local = palmFrame(hand, side, lift);
      const touch = local(0, 0);
      const wrist = local(-0.025, 0.046);
      const { shoulder, elbow, cuff } = armPose(wrist, side);
      stroke([cuff, wrist], 0.043, '#bd9072');
      this.sleeve(ctx, camera, shoulder, elbow, cuff);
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
        ctx.drawImage(this.handImages[Math.round((2 * lift) / 0.035)], -0.092, -0.092, 0.184, 0.184);
        ctx.restore();
      }
    }
    // A compact split pane cannot resolve the lettering on a physical dial.
    // Repeat the live values just above the existing pedal/position readout.
    if (w < 285) {
      const reading =
        Math.round(speed) + ' км/ч   ' + Math.round(car.rpm) + ' об/м   ' + (car.reverse ? 'R' : car.gear + 1);
      ctx.font = '600 11px monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const y = h - 51;
      ctx.fillStyle = '#202729';
      ctx.fillRect(5, y - 10, ctx.measureText(reading).width + 12, 20);
      ctx.fillStyle = '#efeada';
      ctx.fillText(reading, 11, y);
    }
  }

  private sleeve(ctx: CanvasRenderingContext2D, camera: CabinCamera, shoulder: Point, elbow: Point, cuff: Point) {
    const mix = (a: Point, b: Point, t: number) => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    });
    const section = (p: Point, radius: number) => ({ ...camera.project(p), radius });
    const sections = [
      section(shoulder, 0.055),
      section(mix(shoulder, elbow, 0.78), 0.05),
      section(elbow, 0.048),
      section(mix(elbow, cuff, 0.22), 0.046),
      section(mix(elbow, cuff, 0.57), 0.039),
      section(mix(elbow, cuff, 0.86), 0.034),
      section(cuff, 0.028),
    ];
    const near = 0.055;
    const visible = [];
    for (let i = 0; i < sections.length; i++) {
      const a = sections[i],
        b = sections[i + 1];
      if (a.d >= near) visible.push(a);
      if (b && a.d >= near !== b.d >= near) {
        const t = (near - a.d) / (b.d - a.d);
        visible.push({
          x: a.x + t * (b.x - a.x),
          y: a.y + t * (b.y - a.y),
          d: near,
          radius: a.radius + t * (b.radius - a.radius),
        });
      }
    }
    if (visible.length < 2) return;
    const centers = visible.map((p) => ({
      x: camera.cx + (camera.f * p.x) / p.d,
      y: camera.cy + (camera.f * p.y) / p.d,
      r: (camera.f * p.radius) / p.d,
    }));
    const profile = centers.map((p, i) => {
      const a = centers[Math.max(0, i - 1)],
        b = centers[Math.min(centers.length - 1, i + 1)];
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (b.y - a.y) / length,
        ny = (a.x - b.x) / length;
      return {
        x: p.x,
        y: p.y,
        r: p.r,
        left: { x: p.x - p.r * nx, y: p.y - p.r * ny },
        right: { x: p.x + p.r * nx, y: p.y + p.r * ny },
      };
    });
    const q = profile[profile.length - 1];
    const cloth = ctx.createLinearGradient(q.left.x, q.left.y, q.right.x, q.right.y);
    cloth.addColorStop(0, '#29363a');
    cloth.addColorStop(0.42, '#505f63');
    cloth.addColorStop(1, '#2f3c41');
    ctx.fillStyle = cloth;
    const left = profile.map((p) => p.left),
      right = profile.map((p) => p.right).reverse();
    const edge = (points: { x: number; y: number }[]) => {
      for (let i = 1; i < points.length - 1; i++) {
        const p = points[i],
          next = points[i + 1];
        ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x, last.y);
    };
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    edge(left);
    ctx.lineTo(right[0].x, right[0].y);
    edge(right);
    ctx.closePath();
    ctx.fill();
    if (sections[sections.length - 1].d < near || profile.length < 3) return;
    const seam = profile[profile.length - 2];
    ctx.fillStyle = '#37464a';
    ctx.beginPath();
    ctx.moveTo(seam.left.x, seam.left.y);
    ctx.quadraticCurveTo(q.x, q.y, seam.right.x, seam.right.y);
    ctx.lineTo(q.right.x, q.right.y);
    ctx.lineTo(q.left.x, q.left.y);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(seam.left.x, seam.left.y);
    ctx.quadraticCurveTo(q.x, q.y, seam.right.x, seam.right.y);
    ctx.strokeStyle = '#70807e';
    ctx.lineWidth = Math.max(0.6, q.r * 0.064);
    ctx.stroke();
  }
}
