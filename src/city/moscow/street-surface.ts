import { bands } from '../../world/road.ts';
import {
  cross,
  dist,
  inset,
  mix,
  project,
  streetProfile,
  type Block,
  type P,
  type Street,
} from './geometry.ts';
import type { Link } from './access.ts';

export const courtDriveWidth = 4.8;

export interface Passage {
  a: P;
  b: P;
  kind: 'drive' | 'crossing' | 'waterfront-walk' | 'cycle-crossing';
  widthM: number;
}
export interface Curb {
  a: P;
  b: P;
  blockId: number;
  sidewalkWidthM: number;
  startBackHeightM: number;
  endBackHeightM: number;
  transitionM: number;
  startHeightM: number;
  endHeightM: number;
}
export interface Ramp extends Passage {
  blockId: number;
  surveyDriveEnd?: P;
  poly: P[];
  riseM: number;
  runM: number;
  sidewalkWidthM: number;
}
type Interval = [number, number];
const clip = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const key = (p: P) => p.x + ',' + p.z;

/** Enough space on each arm for the angled adjoining carriageways. */
export function junctionLimits(streets: Street[]): Interval[] {
  const arms = new Map<string, Street[]>();
  for (const s of streets)
    for (const p of [s.a, s.b]) {
      const k = key(p);
      if (!arms.has(k)) arms.set(k, []);
      arms.get(k)!.push(s);
    }
  function limit(s: Street, end: P, away: P) {
    const others = arms.get(key(end))!;
    const l = dist(end, away);
    let extent = 0;
    for (const other of others) {
      if (other === s) continue;
      const tip = key(end) === key(other.a) ? other.b : other.a;
      const d = l * dist(end, tip);
      const sin = Math.abs(cross(end, away, tip)) / d;
      if (sin < 0.1) continue;
      const cos = ((away.x - end.x) * (tip.x - end.x) + (away.z - end.z) * (tip.z - end.z)) / d;
      extent = Math.max(extent, (other.width / 2 + (Math.max(0, cos) * s.width) / 2) / sin);
    }
    return extent;
  }
  return streets.map((s) => [limit(s, s.a, s.b), limit(s, s.b, s.a)]);
}

function remaining(length: number, cuts: Interval[]): Interval[] {
  const out: Interval[] = [];
  let at = 0;
  for (const [left, right] of cuts.sort((a, b) => a[0] - b[0])) {
    const lo = clip(left, 0, length);
    if (lo > at + 0.01) out.push([at, lo]);
    at = Math.max(at, clip(right, 0, length));
  }
  if (at < length - 0.01) out.push([at, length]);
  return out;
}

/** Street medians and paint share the traffic engine's cross section, with gaps at crossings. */
export function carriageways(
  streets: Street[],
  crossings: Link[],
  limits: Interval[],
  extra: { streetId: number; stationM: number; halfM: number }[] = [],
) {
  const medians: { a: P; b: P; widthM: number; heightM: number; streetId: number }[] = [];
  const laneLines: { a: P; b: P; code: '1.5'; widthM: number; streetId: number }[] = [];
  streets.forEach((s, streetId) => {
    const len = dist(s.a, s.b);
    const cuts: Interval[] = [
      [0, limits[streetId][0] + 0.6],
      [len - limits[streetId][1] - 0.6, len],
    ];
    for (const l of crossings) {
      const p = mix(l.a, l.b, 0.5),
        q = project(p, s.a, s.b);
      if (dist(p, q) < 0.1) {
        const at = dist(s.a, q);
        cuts.push([at - 2.6, at + 2.6]);
      }
    }
    for (const cut of extra)
      if (cut.streetId === streetId) cuts.push([cut.stationM - cut.halfM, cut.stationM + cut.halfM]);
    const nx = (s.a.z - s.b.z) / len,
      nz = (s.b.x - s.a.x) / len;
    const intervals = remaining(len, cuts);
    for (const band of bands(streetProfile(s.width))) {
      if (band.kind !== 'median' && band.kind !== 'marking') continue;
      const offset = (band.from + band.to) / 2;
      for (const [lo, hi] of intervals) {
        const point = (n: number) => ({ x: s.a.x + n * nz + offset * nx, z: s.a.z - n * nx + offset * nz });
        const data = { a: point(lo), b: point(hi), streetId, widthM: band.to - band.from };
        if (band.kind === 'median') medians.push({ ...data, heightM: band.rise });
        else laneLines.push({ ...data, code: '1.5' });
      }
    }
  });
  return { medians, laneLines };
}

/** Sidewalk kerbs follow the inside of a block. The cut is made where a route actually crosses that edge. */
export function blockCurbs(
  block: Block,
  routes: Link[],
  crossings: Link[],
  shoreline: (Link & { source: 'waterfront-walk' | 'cycle-crossing'; width: number })[] = [],
) {
  const curbs: Curb[] = [],
    ramps: Ramp[] = [];
  const poly = inset(block.poly, block.widths);
  const links = [...routes.filter((l) => l.kind === 'drive' || l.walkRole === 'arrival'), ...crossings, ...shoreline];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      len = dist(a, b);
    const ux = (b.x - a.x) / len,
      uz = (b.z - a.z) / len;
    const mid = mix(a, b, 0.5);
    // Find the originating parallel street, even when the inset eliminated a short corner.
    let index = 0,
      best = Infinity;
    block.poly.forEach((p, j) => {
      const q = block.poly[(j + 1) % block.poly.length],
        d = dist(p, q);
      const score =
        Math.abs(cross(p, q, mid) / d - block.widths[j]) +
        100 * Math.abs(((q.x - p.x) * uz) / d - ((q.z - p.z) * ux) / d);
      if (score < best) {
        best = score;
        index = j;
      }
    });
    const { curb: h, sidewalk: sidewalkWidthM } = streetProfile(2 * block.widths[index]);
    const at = (s: number, back = 0): P => ({ x: a.x + ux * s - uz * back, z: a.z + uz * s + ux * back });
    const cuts: Interval[] = [];
    const openings: { lo: number; hi: number; ramp: Ramp }[] = [];
    for (const l of links) {
      const dp = cross(a, b, l.a) / len,
        dq = cross(a, b, l.b) / len;
      if (dp * dq > 0 || Math.abs(dp - dq) < 1e-8) continue;
      const p = mix(l.a, l.b, dp / (dp - dq));
      const d = (p.x - a.x) * ux + (p.z - a.z) * uz;
      if (d < -0.001 || d > len + 0.001) continue;
      const marked = shoreline.find((s) => s === l);
      const kind = marked?.source ?? (l.kind === 'drive' ? 'drive' : 'crossing');
      const half = marked ? marked.width / 2 : kind === 'drive' ? 2.65 : 2;
      const lo = clip(d - half, 0, len),
        hi = clip(d + half, 0, len);
      if (hi - lo < 0.1) continue;
      cuts.push([lo, hi]);
      const lowered = kind === 'drive' && sidewalkWidthM <= 2.5;
      const run = kind === 'drive' ? (lowered ? sidewalkWidthM : 1.55) : 1.9;
      const ramp: Ramp = {
        a: at(lo),
        b: at(hi),
        kind,
        blockId: block.id,
        widthM: hi - lo,
        poly: [at(lo), at(hi), at(hi, run), at(lo, run)],
        riseM: lowered ? 0 : h,
        runM: run, sidewalkWidthM,
        ...(l.surveyDriveEnd && { surveyDriveEnd: l.surveyDriveEnd }),
      };
      ramps.push(ramp);
      openings.push({ lo, hi, ramp });
    }
    // A drive sharing the public crossing has the same grade across the
    // footway. Two independently extruded openings made a step between them.
    for (const entry of openings) {
      if (entry.ramp.kind !== 'drive') continue;
      const crossing = openings.find(o => o.ramp.kind !== 'drive' && o.hi > entry.lo && o.lo < entry.hi);
      if (!crossing) continue;
      const { ramp, lo, hi } = entry;
      ramp.riseM = crossing.ramp.riseM;
      ramp.runM = crossing.ramp.runM;
      ramp.poly = [at(lo), at(hi), at(hi, ramp.runM), at(lo, ramp.runM)];
    }
    function add(lo: number, hi: number, startHeightM: number, endHeightM: number,
      startBackHeightM = h, endBackHeightM = h, transitionM = sidewalkWidthM) {
      if (hi - lo > 1e-5) curbs.push({ a: at(lo), b: at(hi), blockId: block.id,
        startHeightM, endHeightM, startBackHeightM, endBackHeightM, transitionM, sidewalkWidthM });
    }
    for (const [lo, hi] of remaining(len, cuts)) {
      const left = openings.find(o => Math.abs(o.hi - lo) < 1e-6)?.ramp;
      const right = openings.find(o => Math.abs(o.lo - hi) < 1e-6)?.ramp;
      const want = (r?: Ramp) => r ? (r.kind === 'drive' && !r.riseM ? 1.8 : 0.75) : 0;
      const scale = Math.min(1, (hi - lo) / (want(left) + want(right) || 1));
      const l = lo + want(left) * scale, r = hi - want(right) * scale;
      add(lo, l, 0, h, left?.riseM, h, left?.runM);
      add(l, r, h, h);
      add(r, hi, h, 0, h, right?.riseM, right?.runM);
    }
  }
  return { curbs, ramps };
}

/** Butt-ended ribbons leave a triangular hole on the outside of a paved turn.
 * Only fill the uncovered sector. Through junctions already have full support. */
export function driveCorners(links: Link[]) {
  const nodes = new Map<string, { at: P; bearings: number[] }>();
  for (const l of links) {
    if (l.kind !== 'drive' || dist(l.a, l.b) < 0.01) continue;
    for (const [at, next] of [[l.a, l.b], [l.b, l.a]]) {
      const k = key(at);
      if (!nodes.has(k)) nodes.set(k, { at, bearings: [] });
      nodes.get(k)!.bearings.push(Math.atan2(next.z - at.z, next.x - at.x));
    }
  }
  const joins: P[][] = [];
  for (const { at, bearings } of nodes.values()) {
    if (bearings.length < 2) continue;
    bearings.sort((a, b) => a - b);
    for (let i = 0; i < bearings.length; i++) {
      const begin = bearings[i] + Math.PI / 2;
      const end = (bearings[i + 1] ?? bearings[0] + 2 * Math.PI) - Math.PI / 2;
      if (end - begin < 0.001) continue;
      const count = Math.ceil((end - begin) / (Math.PI / 12));
      const arc = Array.from({ length: count + 1 }, (_, j) => {
        const angle = begin + (end - begin) * j / count;
        return { x: at.x + courtDriveWidth / 2 * Math.cos(angle), z: at.z + courtDriveWidth / 2 * Math.sin(angle) };
      });
      joins.push([at, ...arc]);
    }
  }
  return joins;
}

/** Surveyed lamp sites are also the lighting reference for traffic calming. */
export function streetLights(streets: Street[], ramps: Ramp[]) {
  const lamps = [];
  for (const [streetIndex, road] of streets.entries()) {
    const length = dist(road.a, road.b);
    const nx = (road.a.z - road.b.z) / length, nz = (road.b.x - road.a.x) / length;
    for (let station = 24; station < length - 16; station += road.width > 16 ? 35 : 43) {
      const mid = mix(road.a, road.b, station / length);
      for (const side of road.width > 16 ? [-1, 1] : [1]) {
        const offset = (road.width / 2 + 0.92) * side;
        const x = mid.x + nx * offset, z = mid.z + nz * offset;
        if (ramps.some(r => Math.abs(r.a.x - x) < 4 && Math.abs(r.a.z - z) < 4)) continue;
        lamps.push({ x, z, nx, nz, side, height: road.width > 16 ? 9 : 6.4, station, streetIndex });
      }
    }
  }
  return lamps;
}

/** Connect a driveway mouth to the nearest travel lane, keeping it off raised medians. */
export function drivewayEntries(block: Block, links: Link[], streets: Street[]) {
  const entries: {
    blockId: number;
    streetId: number;
    stationM: number;
    at: P;
    direction: 1 | -1;
    divided: boolean;
  }[] = [];
  for (const l of links) {
    if (l.kind !== 'drive') continue;
    const axis = l.a;
    if (
      !block.poly.some(
        (v, i) => dist(axis, project(axis, v, block.poly[(i + 1) % block.poly.length])) < 0.001,
      )
    )
      continue;
    const streetId = streets.findIndex((s) => dist(axis, project(axis, s.a, s.b)) < 0.001);
    if (streetId < 0) continue;
    const s = streets[streetId],
      len = dist(s.a, s.b),
      nx = (s.a.z - s.b.z) / len,
      nz = (s.b.x - s.a.x) / len;
    const side = (l.b.x - axis.x) * nx + (l.b.z - axis.z) * nz > 0 ? 1 : -1;
    const travel = bands(streetProfile(s.width)).filter((b) => b.kind === 'travel');
    const band = side === 1 ? travel[travel.length - 1] : travel[0],
      offset = (band.from + band.to) / 2;
    const at = { x: axis.x + offset * nx, z: axis.z + offset * nz };
    l.a = at;
    entries.push({
      blockId: block.id,
      streetId,
      stationM: dist(s.a, axis),
      at,
      direction: side,
      divided: travel.length > 2,
    });
  }
  return entries;
}

/** A gate or a connection to a landing splits the route graph but does not
 * physically end a kerb, sidewalk or parking row. Recover the straight runs. */
export function driveRuns(links: Link[]) {
  const runs: { a: P; b: P; parts: number[] }[] = [];
  for (const [i, l] of links.entries()) {
    if (l.kind !== 'drive' || dist(l.a, l.b) < 0.08) continue;
    const run = { a: l.a, b: l.b, parts: [i] };
    for (let j = runs.length - 1; j >= 0; j--) {
      const other = runs[j],
        length = dist(run.a, run.b);
      if (
        Math.abs(cross(run.a, run.b, other.a)) > 0.035 * length ||
        Math.abs(cross(run.a, run.b, other.b)) > 0.035 * length
      )
        continue;
      if (dist(run.b, other.a) < 0.06) run.b = other.b;
      else if (dist(run.b, other.b) < 0.06) run.b = other.a;
      else if (dist(run.a, other.b) < 0.06) run.a = other.a;
      else if (dist(run.a, other.a) < 0.06) run.a = other.b;
      else continue;
      run.parts.push(...other.parts);
      runs.splice(j, 1);
    }
    if (dist(run.a, run.b) > 0.08) runs.push(run);
  }
  return runs.sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b));
}
