import type { Face, Point } from './view-car.ts';

type Vertex = { x: number; y: number; d: number };
const colorCache = new WeakMap<Face, number>();

function rgba(face: Face): number {
  const cached = colorCache.get(face);
  if (cached !== undefined) return cached;
  const color = face.color;
  const channels = color.startsWith('#')
    ? (color.slice(1).match(/../g) ?? []).map(pair => parseInt(pair, 16))
    : (color.match(/-?\d+/g) ?? []).map(channel => Math.max(0, Math.min(255, Number(channel))));
  const [r, g, b, a = 255] = channels;
  const packed = (r | g << 8 | b << 16 | a << 24) >>> 0;
  colorCache.set(face, packed);
  return packed;
}

/** Batched CPU depth buffer for the editable bed. Both views consume the
 * original contact mesh. Transparent sky pixels leave the course behind it visible. */
export class TerrainRaster {
  private layer = document.createElement('canvas');
  private ctx = this.layer.getContext('2d')!;
  private image = new ImageData(1, 1);
  private pixels = new Uint32Array(this.image.data.buffer);
  private depth = new Float32Array(1);

  draw(ctx: CanvasRenderingContext2D, tiles: Face[][], camera: (p: Point) => Vertex,
    w: number, h: number, f: number, horizon: number, roll: number, pivotY = horizon, water?: Face) {
    if (this.image.width !== w || this.image.height !== h) {
      this.layer.width = w; this.layer.height = h;
      this.image = new ImageData(w, h);
      this.pixels = new Uint32Array(this.image.data.buffer);
      this.depth = new Float32Array(w * h);
    } else {
      this.pixels.fill(0); this.depth.fill(0);
    }
    const cos = Math.cos(roll), sin = Math.sin(roll), near = 0.35;
    const dy = horizon - pivotY;
    const project = (v: Vertex, surfaceBias: number) => {
      const q = 1 / v.d;
      return { x: w / 2 - sin * dy + f * q * (cos * v.x - sin * v.y),
        y: pivotY + cos * dy + f * q * (sin * v.x + cos * v.y), d: q * surfaceBias };
    };
    // Paint the free surface last against the depth of the visible bed and banks.
    // The tiny depth bias keeps a dry, coplanar point out of the water layer.
    if (water) tiles = [...tiles, [water]];
    for (const tile of tiles) for (const face of tile) {
      const points = face.points.map(camera);
      if (points.every(v => v.d < near)) continue;
      let polygon = points;
      if (points.some(v => v.d < near)) {
        polygon = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          if (a.d >= near) polygon.push(a);
          if ((a.d >= near) !== (b.d >= near)) {
            const t = (near - a.d) / (b.d - a.d);
            polygon.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, d: near });
          }
        }
      }
      const bias = face === water ? 1 - 1e-6 : 1;
      const first = project(polygon[0], bias);
      let prev = project(polygon[1], bias);
      const color = rgba(face);
      for (let i = 2; i < polygon.length; i++) {
        const next = project(polygon[i], bias);
        this.triangle(first, prev, next, color, w, h);
        prev = next;
      }
    }
    this.ctx.putImageData(this.image, 0, 0);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.layer, 0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  private triangle(a: Vertex, b: Vertex, c: Vertex, color: number, w: number, h: number) {
    const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-8) return;
    const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - 0.5));
    const right = Math.min(w - 1, Math.floor(Math.max(a.x, b.x, c.x) - 0.5));
    const top = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) - 0.5));
    const bottom = Math.min(h - 1, Math.floor(Math.max(a.y, b.y, c.y) - 0.5));
    const du = cy / det, dv = -by / det, alpha = color >>> 24;
    for (let y = top; y <= bottom; y++) {
      const dx = left + 0.5 - a.x, dy = y + 0.5 - a.y;
      let u = (dx * cy - dy * cx) / det, v = (dy * bx - dx * by) / det;
      for (let x = left; x <= right; x++, u += du, v += dv) {
        if (u < -1e-8 || v < -1e-8 || u + v > 1.00000001) continue;
        const invDepth = a.d + u * (b.d - a.d) + v * (c.d - a.d), k = y * w + x;
        if (invDepth < this.depth[k]) continue;
        if (alpha === 255) {
          this.depth[k] = invDepth; this.pixels[k] = color;
        } else {
          const old = this.pixels[k], t = alpha / 255;
          const blend = (shift: number) => Math.round(((color >>> shift) & 255) * t + ((old >>> shift) & 255) * (1 - t));
          this.pixels[k] = blend(0) | blend(8) << 8 | blend(16) << 16 | 0xff000000;
        }
      }
    }
  }
}
