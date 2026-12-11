import {
  area,
  cross,
  dist,
  inside,
  mix,
  project,
  segmentDistance,
  type Block,
  type Building,
  type P,
  type Random,
  type Yard,
} from './geometry.ts';
import type { Link } from './access.ts';
export type { Link } from './access.ts';

type Mode = 'center' | 'micro';
type Era = 'pre1917' | '1917-1955' | '1956-1970' | '1971-1991' | 'post1991';
export interface Entrance {
  doorIndex: number;
  /** The other exterior door of a through lobby uses the original apartment directory. */
  primaryDoorIndex?: number;
  at: P;
  edgeIndex: number;
  outward: P;
  kind: 'stairwell' | 'public' | 'secondary';
  widthM: number;
  linkIndex: number | null;
}
export interface DetailedBuilding extends Building {
  era: Era;
  roof: 'flat' | 'hipped' | 'gabled';
  eavesM: number;
  heightM: number;
  entrances: Entrance[];
}
export interface Fence {
  a: P;
  b: P;
  yardIndex: number;
  kind: 'mesh' | 'picket' | 'railing';
  heightM: number;
}
export interface Gate {
  a: P;
  b: P;
  yardIndex: number;
  kind: 'pedestrian' | 'vehicle' | 'gap';
  open: true;
  widthM: number;
  // Optional new foot spur from an existing link to the opening. Reserve with links for parking.
  approach: Link | null;
}

const end = (poly: P[], i: number) => poly[(i + 1) % poly.length];
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const delta = (a: P, b: P): P => ({ x: a.x - b.x, z: a.z - b.z });
const metres = (n: number) => Math.round(n * 100) / 100;
function winding(poly: P[]) {
  // Subtract a local origin for blocks far from the map origin.
  return Math.sign(poly.reduce((s, p, i) => s + cross(poly[0], p, end(poly, i)), 0)) || 1;
}
function normal(a: P, b: P, sign: number): P {
  const scale = sign / (dist(a, b) || 1);
  return { x: (b.z - a.z) * scale, z: (a.x - b.x) * scale };
}

// Nominal clear half-widths including the setback to a fence post, in metres.
const clearance = { foot: 1.35, sidewalk: 1.85, crossing: 2.1, drive: 3.25 };
function entrances(building: Building, links: Link[]): Entrance[] {
  const sign = winding(building.poly);
  return building.doors.map((at, doorIndex) => {
    let edgeIndex = -1,
      wallDistance = Infinity;
    building.poly.forEach((a, i) => {
      const b = end(building.poly, i);
      if (dist(a, b) < 1e-6) return;
      const d = dist(at, project(at, a, b));
      if (d < wallDistance) {
        wallDistance = d;
        edgeIndex = i;
      }
    });
    const outward =
      edgeIndex < 0 ? { x: 0, z: 0 } : normal(building.poly[edgeIndex], end(building.poly, edgeIndex), sign);
    let linkIndex: number | null = null,
      nearest = Infinity;
    links.forEach((link, i) => {
      const p = project(at, link.a, link.b);
      const d = dist(at, p);
      if (d > clearance[link.kind] || dot(delta(p, at), outward) < -0.05) return;
      // At a path endpoint inspect the incident segment, since p can equal the door.
      if ([link.a, link.b].every((p) => dist(p, at) < 1e-6 || dot(delta(p, at), outward) < -0.05)) return;
      const score = d + (link.kind === 'drive' ? 0.1 : 0);
      if (score < nearest) {
        nearest = score;
        linkIndex = i;
      }
    });
    const service = building.kind === 'service';
    const kind = building.kind === 'house' ? 'stairwell' : service || doorIndex > 0 ? 'secondary' : 'public';
    const widthM = service ? 2.45 : kind === 'public' ? 1.8 : 1.25;
    return { at, doorIndex, edgeIndex, outward, linkIndex, kind, widthM };
  });
}
function epoch(b: Building, mode: Mode, draw: number): Era {
  const year = b.surveyHeight?.year;
  if (year) return year < 1917 ? 'pre1917' : year <= 1955 ? '1917-1955' : year <= 1970 ? '1956-1970' : year <= 1991 ? '1971-1991' : 'post1991';
  if (b.historicPart) return draw < (b.historicPart === 'street-house' ? 0.82 : 0.65) ? 'pre1917' : '1917-1955';
  if (b.kind === 'school' || b.kind === 'nursery') {
    if (mode === 'center' && draw < 0.32) return '1917-1955';
    return draw < 0.5 ? '1956-1970' : draw < 0.82 ? '1971-1991' : 'post1991';
  }
  if (b.floors > 16) return draw < 0.13 && b.floors <= 22 ? '1971-1991' : 'post1991';
  if (b.floors > 8)
    return draw < 0.16 && b.floors <= 12 ? '1956-1970' : draw < 0.76 ? '1971-1991' : 'post1991';
  if (mode === 'center') {
    if (draw < (b.floors <= 6 ? 0.64 : 0.28)) return 'pre1917';
    return draw < 0.81 ? '1917-1955' : draw < 0.88 ? '1956-1970' : 'post1991';
  }
  if (b.kind === 'shop' && draw > 0.56) return 'post1991';
  return draw < 0.11 ? '1917-1955' : draw < 0.72 ? '1956-1970' : draw < 0.89 ? '1971-1991' : 'post1991';
}
function detail(b: Building, mode: Mode, cohort: number, random: Random, links: Link[]): DetailedBuilding {
  const era = b.series ? '1956-1970' : epoch(b, mode, mode === 'micro' && random() < 0.65 ? cohort : random());
  const older = era === 'pre1917' || era === '1917-1955';
  const publicUse = b.kind !== 'house';
  const floorM = older
    ? 3.15 + 0.68 * random()
    : era === 'post1991'
      ? 2.85 + 0.34 * random()
      : 2.72 + 0.23 * random();
  const eavesM = metres(0.35 + 0.55 * random() + Math.max(1, b.floors) * (floorM + (publicUse ? 0.36 : 0)));
  const pitchedChance = older ? 0.86 : era === '1956-1970' && b.floors <= 5 ? 0.34 : 0.12;
  const pitched = b.surveyHeight?.roofType === 'pitched' || (!b.surveyHeight?.flatRoof && b.floors <= 8 && random() < pitchedChance);
  const roof = pitched ? (random() < 0.59 ? 'hipped' : 'gabled') : 'flat';
  const perimeter = b.poly.reduce((s, a, i) => s + dist(a, end(b.poly, i)), 0);
  // 2A/P approximates the depth of a long wing, including on courtyard plans.
  const wingDepth = (2 * area(b.poly)) / (perimeter || 1);
  const rise =
    roof === 'flat'
      ? 0.25 + 0.38 * random()
      : Math.max(1.2, Math.min(5.5, wingDepth * (0.22 + 0.13 * random())));
  const heightM = b.surveyHeight?.heightM ?? metres(eavesM + rise);
  return { ...b, era, roof, eavesM: b.surveyHeight ? metres(Math.max(1, heightM - rise)) : eavesM, heightM, entrances: entrances(b, links) };
}

type Span = [number, number];
// Intersect an edge parameter interval (metres) with lo <= offset + t*slope <= hi.
function clip(span: Span, offset: number, slope: number, lo: number, hi: number) {
  if (Math.abs(slope) < 1e-12) return offset >= lo && offset <= hi;
  const a = (lo - offset) / slope,
    b = (hi - offset) / slope;
  span[0] = Math.max(span[0], Math.min(a, b));
  span[1] = Math.min(span[1], Math.max(a, b));
  return span[1] >= span[0];
}
// Exact projection of the swept route onto one fence edge: two round ends and a strip.
function swept(a: P, b: P, link: Link): Span | null {
  const r = Math.max(clearance[link.kind], (link.widthM ?? 0)/2+0.25);
  if (
    Math.min(link.a.x, link.b.x) > Math.max(a.x, b.x) + r ||
    Math.max(link.a.x, link.b.x) < Math.min(a.x, b.x) - r ||
    Math.min(link.a.z, link.b.z) > Math.max(a.z, b.z) + r ||
    Math.max(link.a.z, link.b.z) < Math.min(a.z, b.z) - r
  )
    return null;
  const length = dist(a, b);
  if (length < 1e-6) return null;
  const u = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
  let lo = Infinity,
    hi = -Infinity;
  function include(x: number, y: number) {
    x = Math.max(0, x);
    y = Math.min(length, y);
    if (x <= y) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, y);
    }
  }
  for (const p of [link.a, link.b]) {
    const v = delta(p, a);
    const s = dot(v, u),
      h = u.x * v.z - u.z * v.x;
    if (Math.abs(h) <= r) {
      const reach = Math.sqrt(Math.max(0, r * r - h * h));
      include(s - reach, s + reach);
    }
  }
  const routeLength = dist(link.a, link.b);
  if (routeLength > 1e-7) {
    const along = { x: (link.b.x - link.a.x) / routeLength, z: (link.b.z - link.a.z) / routeLength };
    const across = { x: -along.z, z: along.x },
      v = delta(a, link.a);
    const span: Span = [0, length];
    if (
      clip(span, dot(v, along), dot(u, along), 0, routeLength) &&
      clip(span, dot(v, across), dot(u, across), -r, r)
    )
      include(...span);
  }
  return hi > lo ? [lo, hi] : null;
}

function clearOf(poly: P[], a: P, b: P, radius: number) {
  if (inside(a, poly) || inside(b, poly)) return false;
  return poly.every((p, i) => segmentDistance(a, b, p, end(poly, i)) >= radius);
}
function approachTo(
  yard: Yard,
  block: Block,
  buildings: Building[],
  yards: Yard[],
  links: Link[],
): Link | null {
  const sign = winding(yard.poly),
    candidates: { a: P; b: P; edge: number; score: number }[] = [];
  const radius = clearance.foot;
  yard.poly.forEach((a, edge) => {
    const b = end(yard.poly, edge),
      length = dist(a, b);
    if (length < 2 * radius) return;
    const n = normal(a, b, sign);
    for (const link of links) {
      // Include nearest points for endpoints as well as positions along long, parallel sides.
      for (const t of [
        0.2,
        0.5,
        0.8,
        dist(a, project(link.a, a, b)) / length,
        dist(a, project(link.b, a, b)) / length,
      ]) {
        const target = mix(a, b, Math.max(radius / length, Math.min(1 - radius / length, t)));
        const source = project(target, link.a, link.b),
          lengthM = dist(source, target);
        if (lengthM < 1e-6 || dot(delta(source, target), n) < lengthM * 0.2) continue;
        candidates.push({ a: source, b: target, edge, score: lengthM + (link.kind === 'drive' ? 8 : 0) });
      }
    }
  });
  candidates.sort((a, b) => a.score - b.score);
  for (const c of candidates) {
    if (!inside(c.a, block.poly) || inside(c.a, yard.poly)) continue;
    if (
      yard.poly.some(
        (p, i) => i !== c.edge && segmentDistance(c.a, c.b, p, end(yard.poly, i)) < radius - 1e-6,
      )
    )
      continue;
    if (!buildings.every((b) => clearOf(b.poly, c.a, c.b, radius))) continue;
    if (!yards.every((y) => y === yard || clearOf(y.poly, c.a, c.b, radius))) continue;
    return { a: c.a, b: c.b, kind: 'foot' };
  }
  return null;
}

type Cut = { span: Span; vehicle: boolean; spur: boolean };
function boundary(
  yard: Yard,
  yardIndex: number,
  style: Pick<Fence, 'kind' | 'heightM'>,
  links: Link[],
  spur: Link | null,
  fences: Fence[],
  gates: Gate[],
) {
  const routes = spur ? [...links, spur] : links;
  yard.poly.forEach((a, i) => {
    const b = end(yard.poly, i),
      length = dist(a, b);
    if (length < 1e-6) return;
    const cuts: Cut[] = [];
    for (const link of routes) {
      const span = swept(a, b, link);
      if (!span) continue;
      // Slight extra room beyond the clear envelope includes oblique and grazing paths.
      span[0] = Math.max(0, span[0] - 0.08);
      span[1] = Math.min(length, span[1] + 0.08);
      cuts.push({
        span,
        vehicle: link.kind === 'drive',
        spur: link === spur && dist(spur.b, project(spur.b, a, b)) < 1e-6,
      });
    }
    cuts.sort((p, q) => p.span[0] - q.span[0]);
    const merged: Cut[] = [];
    for (const cut of cuts) {
      const prev = merged[merged.length - 1];
      if (prev && cut.span[0] <= prev.span[1] + 0.45) {
        prev.span[1] = Math.max(prev.span[1], cut.span[1]);
        prev.vehicle ||= cut.vehicle;
        prev.spur ||= cut.spur;
      } else merged.push(cut);
    }
    function point(s: number) {
      return mix(a, b, s / length);
    }
    function rail(from: number, to: number) {
      if (to > from + 1e-6) fences.push({ a: point(from), b: point(to), yardIndex, ...style });
    }
    let from = 0;
    for (const cut of merged) {
      const lo = cut.span[0] < 0.45 ? 0 : cut.span[0];
      const hi = cut.span[1] > length - 0.45 ? length : cut.span[1];
      rail(from, lo);
      const widthM = hi - lo;
      const kind =
        widthM > (cut.vehicle ? 8 : 3.8) || widthM < 1.1 ? 'gap' : cut.vehicle ? 'vehicle' : 'pedestrian';
      gates.push({
        a: point(lo),
        b: point(hi),
        yardIndex,
        kind,
        open: true,
        widthM,
        approach: cut.spur ? spur : null,
      });
      from = hi;
    }
    rail(from, length);
  });
}

export function buildingDetails(
  block: Block,
  buildings: Building[],
  yards: Yard[],
  links: Link[],
  mode: Mode,
  random: Random,
): { buildings: DetailedBuilding[]; fences: Fence[]; gates: Gate[] } {
  const cohort = random();
  const detailed = buildings.map((b) => detail(b, mode, cohort, random, links));
  const fences: Fence[] = [],
    gates: Gate[] = [];
  yards.forEach((yard, index) => {
    const footprint = area(yard.poly);
    if (footprint < 1 || !yard.poly.every((p) => inside(p, block.poly))) return;
    if(yard.use==='terrace'||yard.use==='table-tennis'||yard.use==='fitness')return;
    if (yard.kind === 'garden') {
      if (mode !== 'center' || footprint > 420 || random() > 0.56) return;
      const nearHouse = buildings.some(
        (b) =>
          b.kind === 'house' &&
          b.poly.some((p, i) =>
            yard.poly.some((q, j) => segmentDistance(p, end(b.poly, i), q, end(yard.poly, j)) <= 14),
          ),
      );
      if (!nearHouse) return;
    }
    const arriving = links.filter(
      (link) =>
        !(inside(link.a, yard.poly) && inside(link.b, yard.poly)) &&
        yard.poly.some((a, i) => segmentDistance(a, end(yard.poly, i), link.a, link.b) < 1e-6),
    );
    const possibleSources = arriving.length ? links.filter((l) => l.kind !== 'drive') : links;
    const spur = arriving.some((l) => l.kind !== 'drive')
      ? null
      : approachTo(yard, block, buildings, yards, possibleSources);
    // Keep an unserved site open if no unobstructed connection to the supplied routes exists.
    if (!arriving.length && !spur) return;
    const style: Pick<Fence, 'kind' | 'heightM'> =
      yard.use==='household' ? {kind:'railing',heightM:0.66} : yard.kind === 'pitch'
        ? { kind: 'mesh', heightM: metres(2.8 + 0.7 * random()) }
        : yard.kind === 'play'
          ? { kind: 'picket', heightM: metres(0.9 + 0.25 * random()) }
          : { kind: 'railing', heightM: metres(0.8 + 0.3 * random()) };
    boundary(yard, index, style, links, spur, fences, gates);
  });
  return { buildings: detailed, fences, gates };
}
