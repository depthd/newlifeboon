import type { CyclePath } from './cycling.ts';
import { dist, fits, inside, project, rect, segmentDistance, type P, type Street } from './geometry.ts';
import type { Park } from './park.ts';

type Path = Park['paths'][number];
type Bench = Park['furniture'][number];
type ParkFrontage = Park & { blockId: number };
type Bed = { poly: P[]; trim: boolean; path: Path };
type RestBay = { poly: P[]; bench: Bench; path: Path };
type EntranceKind = 'forecourt' | 'side' | 'promenade' | 'sport';
type EntranceItemKind = 'gate-wing' | 'cycle-stand' | 'seat' | 'directory';
export interface EntranceItem {
  kind: EntranceItemKind;
  at: P;
  angle: number;
  footprint: P[];
}
type EntranceBay = { poly: P[]; items: EntranceItem[] };
type Entrance = { path: Path; kind: EntranceKind; bays: EntranceBay[] };
export interface ParkAvenues {
  entrances: Entrance[];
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

const pointKey = (p: P) => p.x + ',' + p.z;

// Distance to a destination follows the paths and the short approach to its
// actual entrance. A court across a lawn need not be served by this gate.
function nearestZones(park: Park) {
  type Reach = { zone: Park['zones'][number]; distance: number };
  const reached = new Map<string, Reach>(park.zones.map(zone => [pointKey(zone.entry), { zone, distance: 0 }]));
  const edges = park.paths.map(path => ({ a: pointKey(path.a), b: pointKey(path.b), length: dist(path.a, path.b) }));
  function relax(from: string, to: string, length: number) {
    const source = reached.get(from);
    if (!source) return false;
    const distance = source.distance + length;
    if (distance >= (reached.get(to)?.distance ?? Infinity) - 1e-6) return false;
    reached.set(to, { zone: source.zone, distance });
    return true;
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const { a, b, length } of edges) {
      if (relax(a, b, length)) changed = true;
      if (relax(b, a, length)) changed = true;
    }
  }
  return reached;
}

// Follow the existing route into the park. A formal threshold needs both a
// principal street frontage and a continuation along the main park avenue.
function planEntrances(park: Park, streets: readonly Street[], occupied: P[][], clear: (poly: P[], path: Path) => boolean) {
  const destinations = nearestZones(park);
  const entries = park.paths.filter(p => p.role === 'entry').map(path => {
    const frontage = streets.reduce<Street | undefined>((best, s) => {
      return !best || dist(path.a, project(path.a, s.a, s.b)) < dist(path.a, project(path.a, best.a, best.b)) ? s : best;
    }, undefined);
    const axial = park.paths.some(p => p.role === 'avenue' && (dist(p.a, path.b) < 0.01 || dist(p.b, path.b) < 0.01));
    return { path, frontage, axial, destination: destinations.get(pointKey(path.b)) };
  });
  const principal = entries.filter(e => e.axial && e.frontage && e.frontage.kind !== 'lane' && park.type !== 'pocket')
    .sort((a, b) => b.frontage!.width - a.frontage!.width || b.path.widthM - a.path.widthM)[0];
  return entries.map((entry): Entrance => {
    const { path, destination, frontage } = entry;
    const near = destination?.zone;
    const active = destination && destination.distance <= 48 && (near?.kind === 'court' || near?.kind === 'fitness');
    const kind = entry === principal ? 'forecourt' : active ? 'sport' :
      park.type === 'pocket' || frontage?.kind === 'lane' ? 'side' : 'promenade';
    const bays: EntranceBay[] = [];
    if (!frontage || kind === 'side') return { path, kind, bays };
    const axis = frame(path), edge = path.widthM / 2;
    const heading = Math.atan2(path.b.z - path.a.z, path.b.x - path.a.x);
    const side = near ? axis.side(near.entry) : 1;
    // The flared apron starts inside the park and tapers back to its original
    // path. Fit each flank separately; a cycle track may occupy one of them.
    const depth = kind === 'forecourt' ? (park.type === 'district' ? 3.45 : 2.8) : kind === 'sport' ? 3.0 : 2.45;
    for (const sign of [side, -side]) {
      for (const m of [9, 12.5, 6.8, 16]) {
        const half = Math.min(kind === 'forecourt' ? 5.3 : 3.8, axis.length * 0.23);
        if (m - half < 1.8 || m + half >= axis.length - 1.4) continue;
        const at = (u: number, v: number) => axis.at(m + u, sign * (edge + v));
        const poly = [at(-half, -0.035), at(half, -0.035), at(half - 1.15, depth),
          at(-half + 1.15, depth)];
        if (!clear(poly, path)) continue;
        const items: EntranceItem[] = [];
        const item = (kind: EntranceItemKind, u: number, v: number, angle: number, length: number, width: number) => {
          const point = at(u, v);
          items.push({ kind, at: point, angle, footprint: rect(point, angle, length, width) });
        };
        if (kind === 'forecourt' && (park.type === 'square' || (destination?.zone.kind === 'play' && destination.distance < 35))) {
          // A meeting place outside a play area leaves room for pushchairs.
          if (sign === side) item('seat', 0, depth * 0.62, heading + (sign > 0 ? Math.PI : 0), 2.05, 0.62);
          else item('directory', 0, depth * 0.62, heading + Math.PI / 2, 1.1, 0.16);
        } else if (kind === 'forecourt') {
          item('gate-wing', 0, depth / 2 + 0.12, heading + sign * Math.PI / 2, 2.65, 0.68);
        } else if (kind === 'sport') {
          for (const u of [-1.4, 0, 1.4])
            item('cycle-stand', u, depth * 0.58, heading + Math.PI / 2, 1.08, 0.09);
        } else {
          item('seat', 0.95, depth * 0.69, sign > 0 ? heading + Math.PI : heading, 2.05, 0.62);
          item('directory', -1.32, depth * 0.65, heading + Math.PI / 2, 1.1, 0.16);
        }
        // Short connectors may have insufficient room even for a tapered bay.
        if (!items.every(it => it.footprint.every(p => inside(p, poly)))) continue;
        occupied.push(poly);
        bays.push({ poly, items });
        break;
      }
      if (bays.length && kind !== 'forecourt') break;
    }
    return { path, kind, bays };
  });
}

// Paths with distinct roles, small places to stop and planted edges next to
// open lawns. Geometry follows the existing network and the ground elevation.
// https://maglyproekt.com/projects/khodynskoe
// https://maglyproekt.com/projects/parkkuskovo
// https://www.mos.ru/upload/documents/files/788/f2170122GIKEGoncharovskiipryd%281%29.pdf#page=12
export function parkAvenues(park: ParkFrontage, cyclePaths: readonly CyclePath[], streets: readonly Street[] = []): ParkAvenues {
  const result: ParkAvenues = { entrances: [], beds: [], restBays: [], shrubs: [] };
  const paths = park.paths.filter((p) => p.role !== 'approach' && dist(p.a, p.b) > (p.role === 'entry' ? 12 : 5));
  if (!park.paths.length) return result;

  const minX = Math.min(...park.boundary.map(p => p.x)), maxX = Math.max(...park.boundary.map(p => p.x));
  const minZ = Math.min(...park.boundary.map(p => p.z)), maxZ = Math.max(...park.boundary.map(p => p.z));
  const localRoutes = cyclePaths.filter((p) =>
    Math.min(p.a.x, p.b.x) < maxX + 4 && Math.max(p.a.x, p.b.x) > minX - 4 &&
    Math.min(p.a.z, p.b.z) < maxZ + 4 && Math.max(p.a.z, p.b.z) > minZ - 4);
  const cycleTracks = localRoutes.filter(p => p.kind === 'track' || p.kind === 'crossing');
  const sharedRoutes = localRoutes.filter(p => p.kind === 'shared' || p.kind === 'dismount');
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

  if (streets.length) {
    result.entrances = planEntrances(park, streets, occupied, (poly, path) => {
      if (!clear(poly, path)) return false;
      // Shared and dismount routes can extend past the edge of a walking path.
      return !sharedRoutes.some(c =>
        !(dist(c.a, project(c.a, path.a, path.b)) < 0.02 &&
          dist(c.b, project(c.b, path.a, path.b)) < 0.02 && c.widthM <= path.widthM + 0.02) && cuts(poly, c, 0.1));
    });
  }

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
