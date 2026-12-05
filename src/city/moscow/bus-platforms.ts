import type { Link } from './access.ts';
import { dist, project, sidewalkWidth, type P, type Street } from './geometry.ts';

type Interval = [number, number];
type Direction = 1 | -1;
const EPS = 1e-5;

/** One standard bus at the curb. Endpoints run in the corresponding service direction. */
export interface BusPlatform {
  streetIndex: number;
  a: P;
  b: P;
}

export interface BusSidewalk {
  link: Link;
  members: Link[];
  blockIndex: number;
}

export interface BusPlatformContext {
  limits: readonly Interval[];
  ground?: (p: P) => number;
  joiningRoads?: readonly { at: P; streetIndex: number; mouthWidthM: number }[];
  extraCrossings?: readonly (Link & { width: number })[];
}

type UsedPlatform = { platform?: BusPlatform; at: P; heading: P };

export interface BusBerth {
  sidewalk: BusSidewalk;
  at: P;
  heading: P;
  station: number;
  segment: number;
  fraction: number;
  platform: BusPlatform;
  crosswalkDistance: number;
}

// SP 396.1325800.2018 §§ 6.9–6.11, 6.22: platform plus pedestrian approach,
// 10 m clear of district accesses, extra visibility before a zebra.
// § 6.15 limits longitudinal platform grade to 40‰.
const halfPlatform = 8;
const drivewayGap = 10;
const beforeZebra = 15;
const afterZebra = 5;
const minimumClearCurb = 3;
const searchRadii = [145, 190];
const maxPairSeparation = 150;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function minusIntervals(span: Interval, blocked: Interval[]) {
  const result: Interval[] = [];
  let from = span[0];
  for (const [a, b] of blocked.sort((a, b) => a[0] - b[0])) {
    if (b <= from) continue;
    if (a >= span[1]) break;
    if (a > from) result.push([from, a]);
    from = Math.max(from, b);
  }
  if (from <= span[1]) result.push([from, span[1]]);
  return result;
}

export function busBerths(
  { axis, streetIndices, cum }: { axis: P[]; streetIndices: number[]; cum: number[] },
  {
    roads, sidewalks, drives, crossings, installed, walkComponent,
  }: {
    roads: Street[];
    sidewalks: BusSidewalk[];
    drives: Link[][];
    crossings: Link[];
    installed: UsedPlatform[];
    walkComponent: (p: P) => string | undefined;
  },
  context: BusPlatformContext,
) {
  const zebraLinks = [...crossings, ...(context.extraCrossings ?? [])];
  function segmentWindows(i: number, direction: Direction) {
    const streetIndex = streetIndices[i], street = roads[streetIndex];
    const a = axis[i], b = axis[i + 1], length = cum[i + 1] - cum[i], half = street.width / 2;
    const u = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    const travel = { x: direction * u.x, z: direction * u.z };
    const along = (p: P) => (p.x - a.x) * u.x + (p.z - a.z) * u.z;
    const lateral = (p: P) => ((p.z - a.z) * u.x - (p.x - a.x) * u.z) * direction;
    const point = (s: number, right: number) => ({
      x: a.x + u.x * s - u.z * right * direction,
      z: a.z + u.z * s + u.x * right * direction,
    });
    const [start, finish] = context.limits[streetIndex];
    const sameDirection = (street.b.x - street.a.x) * u.x + (street.b.z - street.a.z) * u.z > 0;
    const left = (sameDirection ? start : finish) + minimumClearCurb,
      right = length - (sameDirection ? finish : start) - minimumClearCurb;
    const centerOfSidewalk = half + sidewalkWidth(half) / 2;
    const zebraStations: number[] = [];
    const obstructions: Interval[] = [];
    for (const crossing of zebraLinks) {
      const ra = lateral(crossing.a), rb = lateral(crossing.b);
      if (ra * rb >= 0 || Math.min(Math.abs(ra), Math.abs(rb)) < half - 0.1) continue;
      const station = along(crossing.a) + (along(crossing.b) - along(crossing.a)) * ra / (ra - rb);
      if (station < -EPS || station > length + EPS) continue;
      zebraStations.push(station);
      const width = Math.max(4, (crossing as Link & { width?: number }).width ?? 4);
      const lo = width / 2 + halfPlatform + (direction === 1 ? beforeZebra : afterZebra);
      const hi = width / 2 + halfPlatform + (direction === 1 ? afterZebra : beforeZebra);
      obstructions.push([station - lo, station + hi]);
    }
    for (const join of context.joiningRoads ?? []) {
      if (join.streetIndex !== streetIndex) continue;
      const s = along(join.at), gap = join.mouthWidthM / 2 + minimumClearCurb + halfPlatform;
      obstructions.push([s - gap, s + gap]);
    }
    const windows = sidewalks.flatMap((sidewalk) => {
      const { a, b } = sidewalk.link;
      if (Math.abs(lateral(a) - centerOfSidewalk) > 0.08 || Math.abs(lateral(b) - centerOfSidewalk) > 0.08)
        return [];
      const start = Math.max(left, Math.min(along(a), along(b))) + halfPlatform;
      const end = Math.min(right, Math.max(along(a), along(b))) - halfPlatform;
      if (start > end) return [];
      const occupied = obstructions.slice();
      for (const drive of drives[sidewalk.blockIndex]) {
        // Include oblique mouths and a driveway running for a while beside
        // the sidewalk. Clip its centerline to the band at the stop edge.
        const sideA = lateral(drive.a), sideB = lateral(drive.b), delta = sideB - sideA;
        const bandLo = half - 2.4, bandHi = centerOfSidewalk + 3.5;
        if (Math.max(sideA, sideB) < bandLo || Math.min(sideA, sideB) > bandHi) continue;
        const t = delta === 0 ? [0, 1] : [(bandLo - sideA) / delta, (bandHi - sideA) / delta];
        const from = clamp(Math.min(...t), 0, 1), to = clamp(Math.max(...t), 0, 1);
        const x = along(drive.a), d = along(drive.b) - x;
        const s0 = x + d * from, s1 = x + d * to;
        occupied.push([Math.min(s0, s1) - halfPlatform - drivewayGap, Math.max(s0, s1) + halfPlatform + drivewayGap]);
      }
      return minusIntervals([start, end], occupied).map(([lo, hi]) => ({ lo, hi, sidewalk }));
    });
    return { windows, point, along, half, travel, length, streetIndex, zebraStations };
  }

  const forward = streetIndices.map((_, i) => segmentWindows(i, 1));
  const reverse = streetIndices.map((_, i) => segmentWindows(i, -1));
  function options(desired: number, lo: number, hi: number, direction: Direction) {
    const result: BusBerth[] = [];
    for (const [segment, f] of (direction === 1 ? forward : reverse).entries()) {
      if (cum[segment + 1] < lo || cum[segment] > hi) continue;
      const neighbors = installed.filter((p) => p.platform?.streetIndex === f.streetIndex &&
        p.heading.x * f.travel.x + p.heading.z * f.travel.z > 0.98);
      for (const w of f.windows) {
        const from = Math.max(w.lo, lo - cum[segment]), to = Math.min(w.hi, hi - cum[segment]);
        if (to < from) continue;
        // Exact optimum for this uninterrupted stretch. Ends and a coarse
        // scan also allow pairs to straddle a crossing or avoid a steep patch.
        const preferred = clamp(desired - cum[segment] + direction * 3, from, to);
        const stations = new Set([preferred, from, to]);
        for (let s = from + 8; s < to; s += 8) stations.add(s);
        for (const other of neighbors) {
          const s = f.along(other.at);
          if (s >= from && s <= to) stations.add(s);
        }
        for (const s of stations) {
          const at = project(f.point(s, f.half), w.sidewalk.link.a, w.sidewalk.link.b);
          if (neighbors.some((p) => dist(p.at, at) < 20 && dist(p.at, at) > 0.001)) continue;
          const a = f.point(s - direction * halfPlatform, f.half);
          const b = f.point(s + direction * halfPlatform, f.half);
          const ground = context.ground;
          if (ground) {
            let last = ground(f.point(s - halfPlatform, f.half)), steep = false;
            for (let shift = 4 - halfPlatform; shift <= halfPlatform; shift += 4) {
              const next = ground(f.point(s + shift, f.half));
              if (Math.abs(next - last) > 0.04 * 4) { steep = true; break; }
              last = next;
            }
            if (steep) continue;
          }
          result.push({
            sidewalk: w.sidewalk, at,
            station: cum[segment] + s, heading: f.travel, segment, fraction: s / f.length,
            platform: { streetIndex: f.streetIndex, a, b },
            crosswalkDistance: Math.min(140, ...f.zebraStations.map((q) => Math.abs(q - s))),
          });
        }
      }
    }
    return result;
  }

  return (desired: number, previous: number, next: number) => {
    let missing: readonly [boolean, boolean] = [true, true];
    const left = (previous + desired) / 2 + 12, right = (next + desired) / 2 - 12;
    // A steep or obstructed whole block can send both platforms past the
    // corner. A wider second pass still stays inside the neighbouring stops.
    for (const radius of searchRadii) {
      const lo = Math.max(desired - radius, left), hi = Math.min(desired + radius, right);
      const out = options(desired, lo, hi, 1), back = options(desired, lo, hi, -1);
      let pair: [BusBerth, BusBerth] | undefined;
      let best = Infinity;
      for (const a of out) {
        const component = walkComponent(a.sidewalk.link.a);
        if (!component) continue;
        for (const b of back) {
          const apart = Math.abs(a.station - b.station);
          if (apart > maxPairSeparation || walkComponent(b.sidewalk.link.a) !== component) continue;
          const cost = Math.abs(a.station - desired) + Math.abs(b.station - desired) + apart * 0.45 +
            0.24 * (a.crosswalkDistance + b.crosswalkDistance);
          if (cost < best) {
            pair = [a, b];
            best = cost;
          }
        }
      }
      missing = [!out.length, !back.length];
      if (pair) return { pair, missing };
    }
    return { pair: undefined, missing };
  };
}
