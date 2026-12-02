import { NIVA } from '../car/passport.ts';
import type { Car, Sampler } from '../car/car.ts';
import type { Point } from './view-car.ts';

// Small rear sightline through the hatch. Sample broad soil patches and the
// trial's tree positions at 8 Hz. Cabin trim stays fixed around the reflection.
export class CabinMirror {
  private image = document.createElement('canvas');
  private age = Infinity;
  constructor() {
    this.image.width = 176;
    this.image.height = 48;
  }

  draw(car: Car, trees: readonly Point[], dt: number, ground: Sampler, waterAt?: (x: number, z: number) => number) {
    this.age += dt;
    if (this.age < 0.125) return this.image;
    this.age = 0;
    const c = this.image.getContext('2d')!;
    const w = this.image.width,
      h = this.image.height,
      f = 104;
    const co = Math.cos(car.yaw),
      si = Math.sin(car.yaw);
    const horizon = h * 0.5 - Math.tan(car.pitch) * f;
    const sky = c.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#859ca6');
    sky.addColorStop(0.55, '#c2cac2');
    sky.addColorStop(1, '#737f70');
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    c.save();
    c.translate(w / 2, h / 2);
    c.rotate(-car.roll);
    c.translate(-w / 2, -h / 2);
    c.fillStyle = '#849478';
    c.fillRect(-w, horizon, 3 * w, 4 * h);
    for (let i = 0; i < trees.length; i += 4) {
      const tree = trees[i],
        dx = tree.x - car.x,
        dz = tree.z - car.z;
      const d = -co * dx - si * dz;
      if (d < 9 || d > 220) continue;
      const sx = w / 2 + (f * (-si * dx + co * dz)) / d,
        sy = horizon + (f * NIVA.глаз[1]) / d;
      if (sx < -12 || sx > w + 12) continue;
      const size = Math.min(34, (f * tree.y) / d);
      c.fillStyle = d > 80 ? '#778e84' : '#597368';
      c.beginPath();
      c.moveTo(sx, sy - size);
      c.lineTo(sx + size * 0.26, sy);
      c.lineTo(sx - size * 0.26, sy);
      c.fill();
    }
    const soil: Record<string, string> = { gravel: '#979781', mud: '#846d54', snow: '#d8dfe0', asphalt: '#767879', marking: '#b7b6ac', rock: '#94968b', dirt: '#99896d' };
    for (let y = Math.max(0, Math.floor(horizon) + 2); y < h + 12; y += 3) {
      const d = (f * NIVA.глаз[1]) / (y + 1.5 - horizon);
      for (let x = -12; x < w + 12; x += 5) {
        const lateral = ((x + 2.5 - w / 2) * d) / f;
        const wx = car.x - d * co - lateral * si,
          wz = car.z - d * si + lateral * co;
        const color = waterAt && waterAt(wx, wz) > 0 ? '#758c90' : soil[ground(wx, wz).material];
        if (color) {
          c.fillStyle = color;
          c.fillRect(x, y, 5, 3);
        }
      }
    }
    c.restore();
    // Silhouette of the hatch opening and the top edge of the rear bench.
    c.fillStyle = '#353e3e';
    c.fill(new Path2D('M0 0 H176 V48 H0Z M13 39 L19 7 Q86 3 154 7 L165 37 Q87 33 13 39Z'), 'evenodd');
    c.fillStyle = '#262e2e';
    c.fill(new Path2D('M8 48 Q18 37 36 37 Q96 32 157 39 L172 48Z'));
    return this.image;
  }
}
