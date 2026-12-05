import type { CyclePath } from './cycling.ts';
import { dist, fits, inside, project, segmentDistance, type P } from './geometry.ts';
import type { Park } from './park.ts';

type Path = Park['paths'][number];
type Bench = Park['furniture'][number];
type ParkFrontage = Park & { blockId: number };
type Bed = { poly: P[]; trim: boolean; path: Path };
type RestBay = { poly: P[]; bench: Bench; path: Path };
export interface ParkAvenues {
  beds: Bed[];
  restBays: RestBay[];
  shrubs: { at: P; heightM: number; lilac: boolean }[];
}

function frame({ a, b }: Path) {
  const length = dist(a, b), x = (b.x - a.x) / length, z = (b.z - a.z) / length;
  return {
    length,
    at: (m: number, offset: number): P => ({ x: a.x + x * m - z * offset, z: a.z + z * m + x * offset }),
    along: (p: P) => (p.x - a.x) * x + (p.z - a.z) * z,
    side: (p: P) => Math.sign((p.z - a.z) * x - (p.x - a.x) * z) || 1,
  };
}

function cuts(poly: P[], corridor: Pick<Path, 'a' | 'b' | 'widthM'>, setback: number) {
  const { a, b, widthM } = corridor;
  return inside(a, poly) || inside(b, poly) || poly.some((p, i) =>
    segmentDistance(a, b, p, poly[(i + 1) % poly.length]) <= widthM / 2 + setback);
}

// Paths with distinct roles, small places to stop and planted edges next to
// open lawns. Geometry follows the existing network and the ground elevation.
// https://maglyproekt.com/projects/khodynskoe
// https://maglyproekt.com/projects/parkkuskovo
// https://www.mos.ru/upload/documents/files/788/f2170122GIKEGoncharovskiipryd%281%29.pdf#page=12
export function parkAvenues(park: ParkFrontage, cyclePaths: readonly CyclePath[]): ParkAvenues {
  const result: ParkAvenues = { beds: [], restBays: [], shrubs: [] };
  const paths = park.paths.filter((p) => p.role !== 'approach' && dist(p.a, p.b) > (p.role === 'entry' ? 12 : 5));
  if (!paths.length) return result;

  const minX = Math.min(...park.boundary.map(p => p.x)), maxX = Math.max(...park.boundary.map(p => p.x));
  const minZ = Math.min(...park.boundary.map(p => p.z)), maxZ = Math.max(...park.boundary.map(p => p.z));
  const cycleTracks = cyclePaths.filter((p) => (p.kind === 'track' || p.kind === 'crossing') &&
    (p.blockId === park.blockId || p.blockId === null) &&
    Math.min(p.a.x, p.b.x) < maxX + 4 && Math.max(p.a.x, p.b.x) > minX - 4 &&
    Math.min(p.a.z, p.b.z) < maxZ + 4 && Math.max(p.a.z, p.b.z) > minZ - 4);
  const occupied = park.zones.map(z => z.poly);
  const formal = park.type === 'square';
  const profile = {
    district: { bay: 5.2, bed: 6.7, depth: 1.65, interval: 20, limit: 66 },
    square: { bay: 4.6, bed: 5.2, depth: 1.4, interval: 15, limit: 38 },
    pocket: { bay: 4.25, bed: 3.6, depth: 1.15, interval: 12, limit: 18 },
  }[park.type];
  const clear = (poly: P[], own: Path, bench?: Bench) =>
    fits(poly, park.boundary, occupied, 0.18) &&
    !park.paths.some((p) => p !== own && cuts(poly, p, p.role === 'entry' || p.role === 'approach' ? 1.15 : 0.38)) &&
    !cycleTracks.some(c => cuts(poly, c, bench ? 0.6 : 0.9)) &&
    !park.furniture.some(f => f !== bench && cuts(poly, { a: f.at, b: f.at, widthM: f.radiusM * 2 }, 0.18)) &&
    !park.trees.some(t => cuts(poly, { a: t.at, b: t.at, widthM: Math.max(0.7, t.crownM * 0.16) }, 0.22));

  for (const bench of park.furniture) {
    if (bench.kind !== 'bench' || occupied.some(poly => inside(bench.at, poly))) continue;
    let path: Path | undefined, nearest = Infinity;
    for (const p of paths) {
      const gap = dist(bench.at, project(bench.at, p.a, p.b)) - p.widthM / 2;
      if (gap > 0.4 && gap < nearest) {
        nearest = gap;
        path = p;
      }
    }
    if (!path || nearest > 2.75) continue;
    const axis = frame(path), m = axis.along(bench.at), side = axis.side(bench.at);
    const half = profile.bay / 2;
    if (m < half + 0.7 || m > axis.length - half - 0.7) continue;
    const edge = path.widthM / 2, back = edge + nearest + 0.85;
    const point = (s: number, offset: number) => axis.at(m + s, side * offset);
    const poly = [
      point(-half, edge - 0.08), point(half, edge - 0.08), point(half, back - 0.68),
      point(half - 0.68, back), point(-half + 0.68, back), point(-half, back - 0.68),
    ];
    if (!clear(poly, path, bench)) continue;
    result.restBays.push({ poly, bench, path });
    occupied.push(poly);
  }

  function plant(path: Path, m: number, side: number, offset: number, length: number, ordinal: number) {
    if (result.beds.length >= profile.limit) return false;
    const axis = frame(path), half = length / 2;
    const depth = profile.depth * (path.role === 'avenue' ? 1.13 : 1);
    const taper = formal ? 0.32 : Math.min(1.35, length * 0.3);
    if (m < half + 1 || m > axis.length - half - 1) return false;
    const at = (u: number, v: number) => axis.at(m + u, side * (offset + v * depth));
    const poly = [
      at(-half, 0.52), at(-half + taper, 0), at(half - taper, 0), at(half, 0.38),
      at(half - taper * 0.7, 0.94), at(-half + taper * 0.7, 1),
    ];
    if (!clear(poly, path)) return false;
    occupied.push(poly);
    result.beds.push({ poly, trim: formal || path.role === 'avenue', path });
    const count = formal ? 3 : length > 4.8 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const along = (i / (count - 1) - 0.5) * length * (formal ? 0.64 : 0.55);
      const lilac = !formal && (ordinal + i) % 4 === 1;
      result.shrubs.push({
        at: at(along, formal ? 0.52 : i % 2 ? 0.54 : 0.45), lilac,
        heightM: lilac ? 1.55 : formal ? 0.83 : 1.02 + 0.16 * ((ordinal + i) % 3),
      });
    }
    return true;
  }

  // Give some benches a planted back and leave others open to the lawn.
  for (const [i, { path, bench }] of result.restBays.entries()) {
    if (i % 3 === 2) continue;
    const axis = frame(path), p = project(bench.at, path.a, path.b);
    plant(path, axis.along(p), axis.side(bench.at), dist(p, bench.at) + 1.12, profile.bay + 0.65, i);
  }

  const role = { avenue: 0, loop: 1, walk: 2, entry: 3, approach: 3 };
  paths.sort((a, b) => role[a.role] - role[b.role]);
  for (const [j, path] of paths.entries()) {
    const { length } = frame(path);
    const pitch = profile.interval + (path.role === 'avenue' ? 0 : 7);
    const count = Math.floor((length - 4) / pitch);
    for (let i = 0; i < count; i++) {
      const ordinal = i + j, side = ordinal % 2 ? -1 : 1;
      const m = (i + 0.55 + 0.13 * Math.sin(ordinal * 3.51)) * length / count;
      const width = profile.bed * (0.78 + (ordinal % 5) * 0.09);
      const offset = path.widthM / 2 + 0.58;
      plant(path, m, side, offset, width, ordinal) || plant(path, m, -side, offset, width, ordinal);
    }
  }
  return result;
}
