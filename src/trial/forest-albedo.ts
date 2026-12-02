import clayUrl from './assets/forest-clay.webp?inline';
import humusUrl from './assets/forest-humus.webp?inline';
import litterUrl from './assets/forest-litter.webp?inline';
import type { MudField } from './mud.ts';
import { forestRoadAt } from './forest-road.ts';
import { WOODS } from './forest-setting.ts';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
function ramp(x: number) {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}
async function scan(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, 256, 256);
  const bytes = g.getImageData(0, 0, 256, 256).data;
  return new Uint32Array(bytes.buffer);
}
let scans: Promise<Uint32Array[]> | undefined;
const texel = (x: number, z: number, scale: number) =>
  ((Math.floor(z * scale) & 255) << 8) | (Math.floor(x * scale) & 255);
const channel = (color: number, n: number) => (color >> n) & 255;

// Concentrate texels on the driven 85 x 45 m. The outer forest still receives
// the same canopy illumination on all four sides. The vertex shader is the inverse.
function world(u: number, low: number, high: number, min: number, max: number) {
  if (u < 0.08) return min + ((low - min) * u) / 0.08;
  if (u > 0.92) return high + ((max - high) * (u - 0.92)) / 0.08;
  return low + ((high - low) * (u - 0.08)) / 0.84;
}
export async function forestAlbedo(field: MudField, shadows: HTMLCanvasElement) {
  const [mineral, loam, fallen] = await (scans ??= Promise.all([
    scan(clayUrl),
    scan(humusUrl),
    scan(litterUrl),
  ]));
  const map = document.createElement('canvas');
  map.width = 2560;
  map.height = 1408;
  const g = map.getContext('2d')!,
    out = g.createImageData(map.width, map.height);
  const pixels = new Uint32Array(out.data.buffer);
  const shadow = shadows.getContext('2d')!.getImageData(0, 0, shadows.width, shadows.height).data;
  const grid = field.forestGrid!;
  const zs = Float64Array.from({ length: map.height }, (_, j) =>
    world((j + 0.5) / map.height, -38, 7, -115, 100),
  );
  const wet = grid.wetness,
    dx = 10;
  for (let i = 0; i < map.width; i++) {
    const x = world((i + 0.5) / map.width, 10, 95, -65, 180),
      road = forestRoadAt(x, 0);
    const scale = Math.cos(road.headingRad),
      gx = (x - grid.x) * dx,
      ix = Math.floor(gx);
    const sx = Math.max(0, Math.min(shadows.width - 1, Math.floor((x - WOODS.x) * 5)));
    for (let j = 0; j < zs.length; j++) {
      const z = zs[j],
        off = (z - road.centerZ) * scale,
        gz = (z - grid.z) * dx,
        iz = Math.floor(gz);
      let sw = 0;
      if (ix >= 0 && ix < grid.columns - 1 && iz >= 0 && iz < grid.rows - 1) {
        const k = iz * grid.columns + ix,
          u = gx - ix,
          v = gz - iz;
        sw =
          (1 - v) * (wet[k] + u * (wet[k + 1] - wet[k])) +
          v * (wet[k + grid.columns] + u * (wet[k + grid.columns + 1] - wet[k + grid.columns]));
      }
      const grain = mineral[texel(0.79 * x + 0.613 * z, 0.79 * z - 0.613 * x, 256 / 1.3)];
      const bed = loam[texel(x, z, 256 / 2.35)],
        leaves = fallen[texel(0.79 * x + 0.613 * z, 0.79 * z - 0.613 * x, 256 / 2.14)];
      const mottled = (channel(mineral[texel(x, z, 28)], 8) - 48) / 75;
      const border = ramp(
        (Math.abs(off) - road.halfWidthM + 0.3 * mottled + 0.21 * Math.sin(x * 1.17 + z * 0.46)) / 0.95,
      );
      const sy = Math.max(0, Math.min(shadows.height - 1, Math.floor((z - WOODS.z) * 5)));
      const illumination = 0.52 + (0.5 * shadow[(sy * shadows.width + sx) * 4]) / 255;
      const patch = 0.17 + 0.54 * ramp((mottled - 0.1) * 1.4);
      let rgb = 0;
      for (let k = 0; k < 3; k++) {
        const shift = k * 8;
        const earth = [81, 64, 48][k] - [35, 27, 19][k] * sw + channel(grain, shift) * (0.74 - 0.19 * sw);
        const litter =
          ([16, 21, 10][k] + channel(bed, shift) * 0.94) * (1 - patch) +
          ([10, 14, 7][k] + channel(leaves, shift) * 0.73) * patch;
        rgb |= Math.min(255, Math.round((earth + (litter - earth) * border) * illumination)) << shift;
      }
      pixels[j * map.width + i] = rgb | 0xff000000;
    }
  }
  g.putImageData(out, 0, 0);
  return map;
}
