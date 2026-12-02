import { hornPadStamp } from './niva-wheel.ts';
import {
  rimUp,
  rimRight,
  rimNormal,
  nivaEye,
  rimRadius,
  rimTube,
  wheelPoint,
  type CabinCamera,
} from './niva-layout.ts';

// For each cross-section of the torus, find its two tangent rays from
// the eye. The intervening circular arc is the visible rubber surface.
const courses = 18,
  sectors = 80;
const torus = Array.from({ length: courses + 1 }, (_, band) =>
  Array.from({ length: sectors }, (_, i) => {
    const a = (i * 2 * Math.PI) / sectors,
      u = Math.cos(a),
      v = Math.sin(a);
    const p = wheelPoint(rimRadius * u, rimRadius * v);
    const dx = nivaEye.x - p.x,
      dy = nivaEye.y - p.y,
      dz = nivaEye.z - p.z;
    const radial =
      u * (dx * rimRight.x + dy * rimRight.y + dz * rimRight.z) - v * (dx * rimUp.x + dy * rimUp.y + dz * rimUp.z);
    const axial = dx * rimNormal.x + dy * rimNormal.y + dz * rimNormal.z;
    const half = Math.acos(rimTube / Math.hypot(radial, axial));
    const phi = Math.atan2(axial, radial) + half * ((2 * band) / courses - 1);
    const r = rimRadius + rimTube * Math.cos(phi);
    return wheelPoint(r * u, r * v, rimTube * Math.sin(phi));
  }),
);

export class RimImage {
  private readonly stamp = hornPadStamp();
  private readonly rubber = document.createElement('canvas');
  private readonly layer = document.createElement('canvas');
  private lastAngle = NaN;
  private lastLook = NaN;

  draw(ctx: CanvasRenderingContext2D, camera: CabinCamera, w: number, h: number, look: number, angle: number) {
    const scale = ctx.getTransform().a;
    const px = Math.round(w * scale),
      py = Math.round(h * scale);
    const resized = this.layer.width !== px || this.layer.height !== py;
    const changedView = resized || !Number.isFinite(this.lastLook) || Math.abs(this.lastLook - look) > 0.00015;
    if (changedView || !Number.isFinite(this.lastAngle) || Math.abs(this.lastAngle - angle) > 0.0002) {
      if (changedView) {
        this.lastLook = look;
        if (this.rubber.width !== px || this.rubber.height !== py) {
          this.rubber.width = px;
          this.rubber.height = py;
        }
        const rubber = this.rubber.getContext('2d')!;
        rubber.setTransform(scale, 0, 0, scale, 0, 0);
        rubber.clearRect(0, 0, w, h);
        const rings = torus.map((ring) => ring.map(camera.screen));
        for (let j = 0; j < courses; j++) {
          const t = (j + 0.5) / courses;
          const shade = Math.round(25 + 28 * Math.sin(t * Math.PI) + 15 * Math.exp(-65 * (t - 0.66) ** 2));
          rubber.fillStyle = rubber.strokeStyle = `rgb(${shade - 2} ${shade + 2} ${shade + 3})`;
          rubber.lineWidth = 0.65 / scale;
          rubber.beginPath();
          for (const p of rings[j]) rubber.lineTo(p.x, p.y);
          rubber.closePath();
          rubber.moveTo(rings[j + 1][0].x, rings[j + 1][0].y);
          for (let i = sectors - 1; i >= 0; i--) rubber.lineTo(rings[j + 1][i].x, rings[j + 1][i].y);
          rubber.closePath();
          rubber.fill('evenodd');
          rubber.stroke();
        }
      }
      this.lastAngle = angle;
      if (resized) {
        this.layer.width = px;
        this.layer.height = py;
      }
      const c = this.layer.getContext('2d')!;
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, w, h);
      c.drawImage(this.rubber, 0, 0, w, h);
      const edge = 0.215,
        n = 6,
        step = (2 * edge) / n;
      const grid = Array.from({ length: n + 1 }, (_, row) =>
        Array.from({ length: n + 1 }, (_, col) => {
          const u = -edge + col * step,
            v = -edge + row * step;
          return { ...camera.screen(wheelPoint(u, v)), u, v };
        }),
      );
      type Vertex = (typeof grid)[number][number];
      const triangle = (a: Vertex, b: Vertex, d: Vertex) => {
        if (
          Math.max(a.x, b.x, d.x) < 0 ||
          Math.min(a.x, b.x, d.x) > w ||
          Math.max(a.y, b.y, d.y) < 0 ||
          Math.min(a.y, b.y, d.y) > h
        )
          return;
        const xx = (b.x - a.x) / (b.u - a.u),
          yx = (b.y - a.y) / (b.u - a.u);
        const xy = (d.x - a.x) / (d.v - a.v),
          yy = (d.y - a.y) / (d.v - a.v);
        const mx = (a.x + b.x + d.x) / 3,
          my = (a.y + b.y + d.y) / 3;
        c.save();
        c.beginPath();
        for (const point of [a, b, d]) {
          // Half a device pixel of overlap seals antialiased shared edges.
          const expand = 0.8 / (scale * Math.max(1, Math.hypot(point.x - mx, point.y - my)));
          c.lineTo(point.x + (point.x - mx) * expand, point.y + (point.y - my) * expand);
        }
        c.closePath();
        c.clip();
        c.transform(xx, yx, xy, yy, a.x - xx * a.u - xy * a.v, a.y - yx * a.u - yy * a.v);
        c.rotate(angle);
        c.drawImage(this.stamp, -edge, -edge, 2 * edge, 2 * edge);
        c.restore();
      };
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const a = grid[j][i],
            b = grid[j][i + 1],
            d = grid[j + 1][i],
            e = grid[j + 1][i + 1];
          triangle(a, b, d);
          triangle(e, d, b);
        }
    }
    ctx.drawImage(this.layer, 0, 0, w, h);
  }
}
