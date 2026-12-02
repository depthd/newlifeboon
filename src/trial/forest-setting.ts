import type { MudField } from './mud.ts';
import { forestRoadAt, forestRoadPoint } from './forest-road.ts';
export function seeded(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

export type Plant = 'birch' | 'rowan' | 'pine' | 'spruce' | 'fern' | 'sedge';
export const plantKinds: Plant[] = ['birch', 'rowan', 'pine', 'spruce', 'fern', 'sedge'];
export const VARIANTS = 3;

// The visual dressing queries the road in metres. Only the road module sets its course.
export const lateralAt = (x: number, z: number) => forestRoadAt(x, z).offsetM;
export const WOODS = { x: -40, z: -98, width: 202, depth: 172 };
export interface Stem {
  x: number;
  z: number;
  y: number;
  height: number;
  width: number;
  kind: Plant;
  variant: number;
  tint: number;
}
export interface RoadsideObject {
  x: number;
  z: number;
  y: number;
  size: number;
  angle: number;
  kind: 'log' | 'stone' | 'stump';
}
export function forestSetting(field: MudField) {
  const rand = seeded(1812025),
    plants: Stem[] = [],
    objects: RoadsideObject[] = [];
  const place = (x: number, z: number, kind: Plant, h: number, w: number) => {
    plants.push({
      x,
      z,
      y: field.sample(x, z).height,
      height: h,
      width: w,
      kind,
      variant: Math.floor(rand() * 3),
      tint: 0.76 + rand() * 0.32,
    });
  };
  // Sparse at the road and layered beyond it. Use a jittered grid to keep
  // individual trunks apart without lining them up in rows.
  for (let ix = 0; ix < 39; ix++)
    for (let iz = 0; iz < 33; iz++) {
      const x = WOODS.x + (ix + 0.12 + 0.75 * rand()) * 5.2,
        z = WOODS.z + (iz + 0.15 + 0.71 * rand()) * 5.2;
      const d = lateralAt(x, z),
        a = Math.abs(d);
      if (a < (d < 0 ? 8.2 : 6.7) || rand() < 0.19 + 0.13 * Math.sin(0.12 * x + 0.09 * z)) continue;
      const species = rand(),
        kind: Plant =
          species < 0.33 ? 'birch' : species < 0.61 ? 'pine' : species < 0.87 ? 'spruce' : 'rowan';
      const h = (kind === 'rowan' ? 4.5 : kind === 'pine' ? 12.4 : 10.8) * (0.65 + 0.83 * rand());
      place(x, z, kind, h, h * (0.65 + 0.22 * rand()));
      if (a < 28 && (kind === 'birch' || kind === 'rowan')) plants[plants.length - 1].variant %= 2;
      if (a < 31 && rand() < 0.43)
        place(x + 2 * rand() - 1, z + 2 * rand() - 1, 'rowan', 2.2 + rand() * 2.2, 2.1 + rand());
    }
  for (let i = 0; i < 8000; i++) {
    const x = 13 + rand() * 85,
      z = -45 + rand() * 55,
      a = Math.abs(lateralAt(x, z));
    const edge = 3.0 + 0.45 * Math.sin(0.52 * x + 0.36 * z) + 0.27 * Math.cos(0.97 * z);
    const patch = 0.5 + 0.22 * Math.sin(x * 0.71 + z * 0.37) + 0.19 * Math.sin(x * 0.24 - z * 0.83);
    if (a < edge || a > 17 || rand() > patch * patch * 1.55) continue;
    const wet = field.waterAt(x, z);
    if (wet > 0.018) continue;
    const kind = rand() < 0.29 ? 'fern' : 'sedge',
      h = (kind === 'fern' ? 0.83 : 0.51) * (0.33 + rand() * 1.08);
    place(x, z, kind, h, h * (kind === 'fern' ? 1.3 : 1.04));
  }
  // Survey viable verge spots from the road itself; the named stations are X coordinates.
  const verge = (x: number, offset: number) => forestRoadPoint(x, offset).z;
  for (const [x, side, kind, size, angle] of [
    [36, 5.4, 'stump', 0.58, 0.5],
    [43, -6.8, 'stone', 0.72, 1.3],
    [53, 5.6, 'log', 3.4, -0.54],
    [54, 6.6, 'stump', 0.55, 0],
    [59, -6.6, 'stone', 1.25, 2.1],
    [70, 5.5, 'stone', 0.69, 1.33],
  ] as const) {
    const z = verge(x, side);
    objects.push({ x, z, y: field.sample(x, z).height, kind, size, angle });
  }
  for (let i = 0; i < 165; i++) {
    const x = 19 + 67 * rand(),
      side = (rand() < 0.53 ? -1 : 1) * (3.1 + 4 * rand()),
      z = verge(x, side);
    objects.push({
      x,
      z,
      y: field.sample(x, z).height,
      kind: 'stone',
      size: 0.04 + rand() ** 3 * 0.25,
      angle: rand() * Math.PI,
    });
  }
  return {
    plants,
    objects,
    trees: plants.filter((p) => p.height > 1.6).map((p) => ({ x: p.x, z: p.z, y: p.height })),
  };
}

export function shadeMap(stems: Stem[]) {
  const canvas = document.createElement('canvas'),
    s = 5;
  canvas.width = WOODS.width * s;
  canvas.height = WOODS.depth * s;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.scale(s, s);
  c.translate(-WOODS.x, -WOODS.z);
  const rand = seeded(869);
  for (const p of stems) {
    if (p.height < 1) continue;
    const sx = p.x + p.height * 0.34,
      sz = p.z + p.height * 0.48,
      r = p.width * 0.5;
    c.lineWidth = 0.16;
    c.strokeStyle = 'rgba(40,52,48,.22)';
    c.beginPath();
    c.moveTo(p.x, p.z);
    c.lineTo(sx, sz);
    c.stroke();
    const g = c.createRadialGradient(sx, sz, r * 0.04, sx, sz, r * 1.4);
    g.addColorStop(0, 'rgba(40,54,49,.55)');
    g.addColorStop(0.64, 'rgba(45,58,51,.42)');
    g.addColorStop(1, 'rgba(49,60,54,0)');
    c.fillStyle = g;
    c.fillRect(sx - r * 1.4, sz - r * 1.4, r * 2.8, r * 2.8);
    for (let k = 0; k < 37; k++) {
      const a = rand() * 6.283,
        t = r * Math.sqrt(rand());
      c.fillStyle = 'rgba(55,61,49,.13)';
      c.beginPath();
      c.ellipse(
        sx + Math.cos(a) * t,
        sz + Math.sin(a) * t,
        r * (0.09 + 0.13 * rand()),
        r * (0.09 + 0.1 * rand()),
        a,
        0,
        6.283,
      );
      c.fill();
    }
  }
  return canvas;
}

/** One local reflection probe in still water. Its angular scale is derived
 * from the same trees and heights as the main scene. The sky fills canopy holes. */
export function canopyReflection(
  plants: Stem[],
  atlas: HTMLCanvasElement,
  center: { x: number; y: number; z: number },
) {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 256;
  const g = c.getContext('2d')!,
    sky = g.createLinearGradient(0, 0, 0, c.height);
  sky.addColorStop(0, '#93aebc');
  sky.addColorStop(0.79, '#c7d0cd');
  sky.addColorStop(1, '#e1ddc6');
  g.fillStyle = sky;
  g.fillRect(0, 0, c.width, c.height);
  const canopy = plants
    .filter((p) => p.height > 1.8)
    .map((p) => ({ p, d: Math.hypot(p.x - center.x, p.z - center.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { p, d } of canopy) {
    const dx = p.x - center.x,
      dz = p.z - center.z;
    const px = (0.5 + Math.atan2(dz, dx) / (2 * Math.PI)) * c.width;
    const top = c.height * (1 - Math.atan2(p.y + p.height - center.y, d) / (Math.PI / 2));
    const base = c.height * (1 - Math.atan2(p.y - center.y, d) / (Math.PI / 2));
    const width = (c.width * Math.atan2(p.width * 0.5, d)) / Math.PI;
    const cell = plantKinds.indexOf(p.kind),
      sw = atlas.width / plantKinds.length,
      sh = atlas.height / VARIANTS;
    for (const offset of [-c.width, 0, c.width]) {
      if (px + offset + width / 2 < 0 || px + offset - width / 2 > c.width) continue;
      g.drawImage(atlas, cell * sw, p.variant * sh, sw, sh, px + offset - width / 2, top, width, base - top);
    }
  }
  return c;
}
