import type { P, Random } from './geometry.ts';

export type Landform = 'auto' | 'river-terrace' | 'inland-upland';
export function landform(value: string | null): Landform {
  return value === 'river-terrace' || value === 'inland-upland' ? value : 'auto';
}
export function moscowSite(random: Random, width: number, height: number, preset: Landform = 'auto') {
  const naturalRiver = random() < 0.74;
  const river = preset === 'auto' ? naturalRiver : preset === 'river-terrace';
  return {
    kind: river ? ('river-terrace' as const) : ('inland-upland' as const),
    width,
    height,
    // Geographic bearing of the top of the local plan, clockwise from north.
    compassBearing: random() * 360,
    terraceStart: height * (0.13 + 0.16 * random()),
    riseM: 7 + random() * 15,
    crestM: 3 + random() * 9,
    valleyX: width * (0.32 + 0.34 * random()),
    valleyBend: width * (random() - 0.5) * 0.24,
    wave: random() * Math.PI * 2,
    crossingDemand: random(),
    ageCenterX: width * (0.43 + 0.14 * random()),
    ageCenterZ: height * (river ? 0.35 + 0.14 * random() : 0.43 + 0.14 * random()),
  };
}
export type Site = ReturnType<typeof moscowSite>;
const smooth = (x: number) => {
  x = Math.max(0, Math.min(1, x));
  return x * x * (3 - 2 * x);
};
export const valleyAxis = (s: Site, z: number) =>
  s.valleyX + s.valleyBend * Math.sin((z / s.height) * 4 + s.wave);
function surveyed(s: Site, x: number, z: number) {
  if (z <= 0) return 0;
  const upland = s.kind === 'inland-upland';
  const toe = s.terraceStart + 45 * Math.sin((x / s.width) * 5 + s.wave);
  const inland = smooth((z - toe) / (s.height * 0.45));
  const hollow = Math.exp(-((x - valleyAxis(s, z)) ** 2) / (2 * (s.width * 0.1) ** 2));
  const rise =
    s.riseM * inland +
    s.crestM *
      smooth((z - s.height * 0.57) / (s.height * 0.43)) *
      (0.62 + 0.38 * Math.cos((x / s.width) * 4 + s.wave));
  return (
    rise * (1 - (upland ? 0.58 : 0.34) * hollow) +
    smooth(z / 180) * 1.6 * (1 + Math.sin(x / 210 + z / 300 + s.wave))
  );
}
export const TERRAIN_STEP = 32;
/** Survey a finite, immutable site once. Physics and meshes interpolate the same
 * Float64 samples. Positions outside the surveyed rectangle use the same formula. */
function surveyGrid(s: Site) {
  const k = TERRAIN_STEP;
  const cols = Math.ceil(s.width / k) + 1, rows = Math.ceil(s.height / k) + 1;
  const grid = new Float64Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) grid[j * cols + i] = surveyed(s, i * k, j * k);
  return (x: number, z: number) => {
    const i = Math.floor(x / k), j = Math.floor(z / k);
    const x0 = i * k, z0 = j * k;
    const u = (x - x0) / k, v = (z - z0) / k;
    const at = j * cols + i;
    if (i >= 0 && j >= 0 && i + 1 < cols && j + 1 < rows) {
      return u >= v
        ? grid[at] * (1 - u) + grid[at + 1] * (u - v) + grid[at + cols + 1] * v
        : grid[at] * (1 - v) + grid[at + cols] * (v - u) + grid[at + cols + 1] * u;
    }
    const h0 = surveyed(s, x0, z0), h1 = surveyed(s, x0 + k, z0 + k);
    return u >= v
      ? h0 * (1 - u) + surveyed(s, x0 + k, z0) * (u - v) + h1 * v
      : h0 * (1 - v) + surveyed(s, x0, z0 + k) * (v - u) + h1 * u;
  };
}
const samplers = new WeakMap<Site, ReturnType<typeof surveyGrid>>();
export function terrainSampler(s: Site) {
  let sample = samplers.get(s);
  if (!sample) {
    sample = surveyGrid(s);
    samplers.set(s, sample);
  }
  return sample;
}
export function elevation(s: Site, x: number, z: number) {
  return terrainSampler(s)(x, z);
}
export function localGrade(s: Site, p: P) {
  const x = (elevation(s, p.x + 4, p.z) - elevation(s, p.x - 4, p.z)) / 8;
  const z = (elevation(s, p.x, p.z + 4) - elevation(s, p.x, p.z - 4)) / 8;
  return Math.hypot(x, z);
}

/** Clip convex ground cover to the terrain grid so long faces cannot cut across a hill. */
export function groundFacets(poly: P[]): P[][] {
  const result: P[][] = [];
  if (poly.length < 3) return result;
  const clip = (input: P[], side: (p: P) => number) => {
    const out: P[] = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[i],
        b = input[(i + 1) % input.length],
        u = side(a),
        v = side(b);
      if (u >= 0) out.push(a);
      if (u < 0 !== v < 0)
        out.push({ x: a.x + ((b.x - a.x) * u) / (u - v), z: a.z + ((b.z - a.z) * u) / (u - v) });
    }
    return out;
  };
  const n = TERRAIN_STEP,
    xs = poly.map((p) => p.x),
    zs = poly.map((p) => p.z);
  for (let x = Math.floor(Math.min(...xs) / n) * n; x < Math.max(...xs); x += n) {
    const column = clip(
      clip(poly, (p) => p.x - x),
      (p) => x + n - p.x,
    );
    for (let z = Math.floor(Math.min(...zs) / n) * n; z < Math.max(...zs); z += n) {
      const cell = clip(
        clip(column, (p) => p.z - z),
        (p) => z + n - p.z,
      );
      for (const side of [-1, 1]) {
        const cut = clip(cell, (p) => side * (p.x - x - (p.z - z)));
        if (cut.length >= 3) result.push(cut);
      }
    }
  }
  return result;
}
