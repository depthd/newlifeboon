import { dist, mix, project, type P, type Random, type Street } from './geometry.ts';
import type { Point3, Surfaces } from './scene-geometry.ts';
import { groundFacets, terrainSampler, TERRAIN_STEP, type Site } from './terrain.ts';
import type { Waterfront } from './waterfront.ts';

type Surface = Point3[][];
type Plant = {
  at: Point3;
  species: 'липа' | 'клён' | 'берёза' | 'рябина' | 'тополь';
  height: number;
  radius: number;
};
export interface CityFringe {
  surfaces: Surface[];
  eastJoin: Point3[][];
  trees: Plant[];
  trail: Point3[];
  boundary: P[];
}

const PLAY = 192, EXTENT = 288;
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
function stations(a: number, b: number, step: number) {
  return [...Array.from({ length: Math.ceil((b - a) / step) }, (_, i) => a + i * step), b];
}
function interval(xs: number[], value: number) {
  const i = xs.findIndex(p => p > value) - 1;
  return i < 0 ? (value <= xs[0] ? 0 : xs.length - 2) : i;
}

/** Subdivision shared by the rendered slopes and the planting/footway survey. */
export function* fringeFaces(rows: Surface): Iterable<[Point3, Point3, Point3, Point3]> {
  for (let z = 1; z < rows.length; z++)
    for (let x = 1; x < rows[z].length; x++)
      yield [rows[z - 1][x - 1], rows[z - 1][x], rows[z][x], rows[z][x - 1]];
}

function patch(surfaces: Surface[], xs: number[], zs: number[], point: (x: number, z: number) => Point3) {
  const rows = zs.map(z => xs.map(x => point(x, z)));
  surfaces.push(rows);
  return (x: number, z: number): Point3 => {
    const i = interval(xs, x), j = interval(zs, z);
    const u = (x - xs[i]) / (xs[i + 1] - xs[i]), v = (z - zs[j]) / (zs[j + 1] - zs[j]);
    const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i + 1], d = rows[j + 1][i];
    return {
      x,
      z: (a.z * (1 - u) + b.z * u) * (1 - v) + (d.z * (1 - u) + c.z * u) * v,
      y: u >= v ? a.y * (1 - u) + b.y * (u - v) + c.y * v : a.y * (1 - v) + d.y * (v - u) + c.y * u,
    };
  };
}

function rearRim(shore: Waterfront | null) {
  const backs = shore?.banks.filter(b => b.habitat === 'back') ?? [];
  return backs.length ? [...backs.map(b => b.points[0]), backs.at(-1)!.points[1]] : [];
}

/** Leave open turf between stands of taller meadow grass. The older city and
 * bank keep their existing grass density. */
export function fringeGrass(site: Site, shore: Waterfront | null) {
  const rim = rearRim(shore), xs = rim.map(p => p.x);
  const depths = rim.length ? Array.from({ length: Math.ceil(site.width) + 1 }, (_, x) => {
    const i = interval(xs, x), a = rim[i], b = rim[i + 1];
    return mix(a, b, Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)))).z;
  }) : [];
  return (x: number, z: number) => {
    const depth = z < 0 && depths.length
      ? depths[Math.min(depths.length - 1, Math.max(0, Math.round(x)))] - z
      : Math.max(-x, x - site.width, -z, z - site.height);
    if (depth < 7) return true;
    const tuft = Math.sin(x / 17 + Math.cos(z / 29) + site.wave) * Math.sin(z / 19 - site.wave);
    return tuft > -1 + 1.77 * smooth((depth - 7) / 13);
  };
}

function farLoop(shore: Waterfront, edge: (x: number, depth: number) => Point3) {
  const start = shore.paths.find(p => p.id === 'far-walk-link')?.points.at(-1);
  if (!start) return [];
  const west = shore.paths.find(p => p.id === 'far-walk-west');
  const east = shore.paths.find(p => p.id === 'far-walk-east');
  if (!west || !east) return [];
  const direction = start.x - west.points[0].x > east.points.at(-1)!.x - start.x ? -1 : 1;
  const target = start.x + direction * 128;
  const end = (direction < 0 ? west : east).points.reduce((a, b) => Math.abs(a.x - target) < Math.abs(b.x - target) ? a : b);
  if (Math.abs(end.x - start.x) < 70) return [];
  // The promenade is already behind the quay road and the cycle track.
  // Run out to the wooded terrace and return to the same bank.
  const run = end.x - start.x;
  const layout = [[0, 0], [0.02, 25], [0.13, 50], [0.38, 68], [0.62, 62], [0.84, 36], [1, 0]]
    .map(([u, depth]) => ({ x: start.x + u * run, z: depth }));
  const points: Point3[] = [start];
  const append = (length: number, at: (t: number) => P, includeStart = false) => {
    const steps = Math.ceil(length / 3.2);
    for (let j = includeStart ? 0 : 1; j <= steps; j++) {
      const { x, z: depth } = at(j / steps), p = edge(x, depth);
      points.push({ ...p, y: p.y + 0.1 });
    }
  };
  let from = layout[0];
  for (let i = 1; i < layout.length - 1; i++) {
    const corner = layout[i], next = layout[i + 1];
    const enter = mix(layout[i - 1], corner, 0.67), exit = mix(corner, next, 0.33);
    append(dist(from, enter), t => mix(from, enter, t), i === 1);
    append(dist(enter, corner) + dist(corner, exit), t => mix(mix(enter, corner, t), mix(corner, exit, t), t));
    from = exit;
  }
  const last = layout.at(-1)!;
  append(dist(from, last), t => mix(from, last, t));
  points.push(end);
  return points;
}

/** A surveyed belt of meadows and mixed woodland. The two land masses stay
 * separate at the river and share only the existing crossings.
 * https://base.garant.ru/412335712/53f89421bbdaf741eb2d1ecc4ddb4c33/
 * https://kurkino.ru/places-kurkino/park-dolina-reki-shodnya-v-kurkino/
 */
export function cityFringe(site: Site, streets: Street[], shore: Waterfront | null, random: Random): CityFringe {
  const { width, height, wave, riseM, crestM } = site;
  const base = terrainSampler(site), surfaces: Surface[] = [], trees: Plant[] = [];
  const landPoint = (x: number, z: number): Point3 => {
    const d = Math.max(0, -x, x - width, -z, z - height);
    const waveField = 0.5 + 0.27 * Math.sin(x / 113 + z / 144 + wave) + 0.22 * Math.cos(x / 81 - z / 115 + wave * 2);
    const rise = (3 + (riseM + crestM) * 0.37 * waveField) * smooth((d - 14) / 78);
    const y = base(x, z) - 0.05 + rise;
    return { x, z, y: y + (-5.4 - y) * smooth((d - PLAY - 18) / (EXTENT - PLAY - 18)) };
  };
  const pad = Math.max(...streets.map(s => s.width / 2)) + 5;
  // The eastern rim can cut through a survey cell. The short strip up to
  // the next grid line must keep its diagonal breaks at the city seam.
  const east = Math.ceil(width / TERRAIN_STEP) * TERRAIN_STEP;
  const eastXs = stations(east, width + EXTENT, TERRAIN_STEP);
  const eastJoin = east > width ? groundFacets([
    { x: width, z: 0 }, { x: east, z: 0 }, { x: east, z: height }, { x: width, z: height },
  ]).map(poly => poly.map(p => landPoint(p.x, p.z))) : [];
  const landX = [...stations(-EXTENT, 0, TERRAIN_STEP).slice(0, -1), ...stations(0, width, TERRAIN_STEP).slice(0, -1),
    ...(east > width ? [width] : []), ...eastXs];
  const upper = patch(surfaces, landX, stations(height, height + EXTENT, TERRAIN_STEP), landPoint);
  const left = patch(surfaces, stations(-EXTENT, 0, TERRAIN_STEP), stations(0, height, TERRAIN_STEP), landPoint);
  const right = patch(surfaces, eastXs, stations(0, height, TERRAIN_STEP), landPoint);
  let trail: Point3[] = [];
  let rear: ((x: number, depth: number) => Point3) | undefined, minZ = -PLAY;
  const row = rearRim(shore);
  if (shore && row.length) {
    const rims = [{ ...row[0], x: -pad }, ...row, { ...row.at(-1)!, x: width + pad }];
    const xs = rims.map(p => p.x);
    minZ = Math.min(...row.map(p => p.z)) - PLAY;
    rear = patch(surfaces, xs, [0, 16, 36, 60, 88, 123, 164, 216, 256, EXTENT], (x, d) => {
      const p = rims[xs.indexOf(x)];
      const ridge = 0.56 + 0.25 * Math.sin(x / 128 + wave) + 0.18 * Math.sin(x / 74 - wave);
      const y = p.y + (4.4 + (riseM + crestM) * 0.53 * ridge) * smooth(d / 132);
      return { x, z: p.z - d, y: y + (-5.4 - y) * smooth((d - PLAY - 18) / (EXTENT - PLAY - 18)) };
    });
    trail = farLoop(shore, rear);
  }
  const south = shore ? undefined : patch(surfaces, landX, stations(-EXTENT, 0, TERRAIN_STEP), landPoint);
  const z = height + PLAY, lo = -PLAY, hi = width + PLAY;
  const boundary = shore ? [{ x: -pad, z: minZ }, { x: width + pad, z: minZ },
    { x: width + pad, z: 0 }, { x: hi, z: 0 }, { x: hi, z }, { x: lo, z }, { x: lo, z: 0 }, { x: -pad, z: 0 }]
    : [{ x: lo, z: minZ }, { x: hi, z: minZ }, { x: hi, z }, { x: lo, z }];

  const species = ['липа', 'клён', 'берёза', 'берёза', 'липа', 'рябина', 'тополь'] as const;
  const radius = { липа: 0.50, клён: 0.56, берёза: 0.40, рябина: 0.60, тополь: 0.26 };
  function groves(length: number, at: (u: number, d: number) => Point3, clearance = pad) {
    for (let u = 25 + random() * 45; u < length - 23; u += 83 + random() * 70) {
      const depth = clearance + 31 + random() * (random() < 0.7 ? 44 : 99);
      const span = 17 + 14 * random(), limit = 7 + Math.floor(6 * random());
      let n = 0;
      for (let j = 0; j < limit * 4 && n < limit; j++) {
        const x = u + (2 * random() - 1) * span, d = depth + (2 * random() - 1) * 24;
        if (x < 7 || x > length - 7 || d < clearance + 9 || d > PLAY - 9) continue;
        const point = at(x, d), kind = species[Math.floor(random() * species.length)];
        const h = kind === 'рябина' ? 4.8 + random() * 3 : kind === 'тополь' ? 14 + random() * 6 : 8 + random() * 8;
        const r = radius[kind] * h;
        if (trees.some(t => dist(t.at, point) < (r + t.radius) * 0.58 + 0.5) ||
            trail.some((b, i) => i > 0 && dist(point, project(point, trail[i - 1], b)) < r + 2.4)) continue;
        trees.push({ at: point, species: kind, height: h, radius: r });
        n++;
      }
    }
  }
  groves(width, (u, d) => upper(u, height + d));
  groves(height, (u, d) => left(-d, u));
  groves(height, (u, d) => right(width + d, u));
  if (south) groves(width, (u, d) => south(u, -d));
  if (rear) groves(width, rear, 2);
  return { surfaces, eastJoin, trees, trail, boundary };
}

export function fringeScene(fringe: CityFringe, surfaces: Surfaces) {
  for (const poly of fringe.eastJoin) for (let i = 1; i + 1 < poly.length; i++)
    surfaces.triangle(poly[0], poly[i], poly[i + 1], '#879176', 'grass');
  for (const sheet of fringe.surfaces)
    for (const [a, b, c, d] of fringeFaces(sheet)) {
      surfaces.triangle(a, b, c, '#879176', 'grass');
      surfaces.triangle(a, c, d, '#879176', 'grass');
    }

  // Sample both sides before registering the new ribbon. Its shoulders
  // follow the ground on the slope, even where the centreline is level.
  const points = [...fringe.trail];
  if (!points.length) return;
  // Tie in at the edge of the 4.2 m promenade instead of paving over it.
  for (const [end, inwards] of [[0, 1], [points.length - 1, points.length - 2]]) {
    const a = points[end], b = points[inwards], t = 1.95 / dist(a, b);
    points[end] = { ...mix(a, b, t), y: a.y + (b.y - a.y) * t };
  }
  const edges = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(i + 1, points.length - 1)];
    const len = dist(a, b);
    return [-1.35, 1.35].map(side => {
      const x = p.x + (a.z - b.z) * side / len, z = p.z + (b.x - a.x) * side / len;
      const ground = surfaces.sample(x, z, p.y);
      return { x, z, y: ground.height + (ground.material === 'sidewalk' ? -0.008 : 0.063) };
    });
  });
  surfaces.coloured(() => {
    for (let i = 1; i < edges.length; i++) {
      const [a, d] = edges[i - 1], [b, c] = edges[i];
      surfaces.triangle(a, b, c, '#b7a688', 'sidewalk');
      surfaces.triangle(a, c, d, '#b7a688', 'sidewalk');
    }
  });
}
