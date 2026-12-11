import { surveyPavingAt, surveyWorld, sourcePoint as inverse, type SurveyPlacement } from './survey-paving.ts';
import { conflict, shape, trunkDiameter, type CourtyardTree } from './courtyard.ts';
import { surveyedTrees } from './minties-trees.ts';
import photo from './survey/ortho-infill.json' with { type: 'json' };
import { LOGAN } from '../../car/passport.ts';
import { ПЛЕЧИ } from '../../person/person.ts';
import type { SurveyFurniture } from './minties-furniture.ts';
import sourceData from './data/minties-district.json' with { type: 'json' };
import type { Fence } from './buildings-detail.ts';
import { anchorSidewalk, type Link } from './access.ts';
import {
  area,
  center,
  cross,
  dist,
  inside,
  inset,
  mix,
  project,
  rect,
  segmentDistance,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Yard,
} from './geometry.ts';
import { localSeed, type Fabric, type LandUse } from './land-use.ts';
import type { ParkingCourt, ParkingSpace } from './courtyard.ts';

type Tags = Record<string, string>;
type Parcel = Block & { fabric: Fabric; use: LandUse; location: P };
interface SourceArea {
  surveyHeight?: Building['surveyHeight'];
  id: string;
  ring: number[][];
  tags: Tags;
  holes?: number[][][];
}
interface SourceLine {
  id: string;
  path: number[][];
  tags: Tags;
  widthM: number | null;
}
interface SourcePoint {
  id: string;
  x: number;
  z: number;
  tags: Tags;
}
const source = sourceData as unknown as {
  buildings: SourceArea[];
  roads: SourceLine[];
  areas: SourceArea[];
  points: SourcePoint[];
  lines: SourceLine[];
};
export interface SourcePlacement extends SurveyPlacement {
  profile: 'micro' | 'estate';
  drivePath: P[];
  walkPath: P[];
  buildingId: string;
  doorIndex: number;
}
const xy = ([x, z]: number[]): P => ({ x, z });
const node = (p: P) => Math.round(p.x * 1000) + '/' + Math.round(p.z * 1000);
const envelopeOf = (ps: P[]) => ({
  minX: Math.min(...ps.map((p) => p.x)),
  maxX: Math.max(...ps.map((p) => p.x)),
  minZ: Math.min(...ps.map((p) => p.z)),
  maxZ: Math.max(...ps.map((p) => p.z)),
});
const polygons = source.buildings
  .filter((f) => !f.holes?.length && f.tags.building !== 'carport')
  .map((f) => {
    const poly = f.ring.map(xy);
    return { ...f, poly, envelope: envelopeOf(poly), at: center(poly), area: area(poly) };
  });
const grounds = source.areas.map((f) => ({ ...f, poly: f.ring.map(xy) }));
const doors = source.points.filter((p) => p.tags.entrance && p.tags.entrance !== 'no');
const rawRoutes = source.roads
  .filter((f) => f.tags.highway !== 'steps' && f.tags.access !== 'no' && !f.tags.tunnel && !f.tags.indoor)
  .map((f) => {
    const motor = ['service', 'residential', 'living_street', 'secondary'].includes(f.tags.highway);
    return {
      ...f,
      points: f.path.map(xy),
      kind: motor ? ('drive' as const) : ('foot' as const),
      widthM:
        f.widthM ??
        (motor
          ? f.tags.highway === 'secondary'
            ? 7
            : f.tags.service === 'parking_aisle'
              ? 4.7
              : 5.25
          : f.tags.highway === 'path'
            ? 1.35
            : 1.9),
    };
  });
const references = [
  { at: { x: 16, z: 27 }, focus: ['18', '20', '14', '16', '10', '12'] },
  { at: { x: -313, z: 24 }, focus: ['44', '48', '50', '52', '54'] },
  { at: { x: 280, z: 257 }, focus: ['36', '38', '40', '42', '44'] },
  { at: { x: -245, z: 339 }, focus: ['17', '19', '21', '23A', '23B'] },
  { at: { x: -285, z: -240 }, focus: ['20', '32', '14A', '16A'] },
  { at: { x: 265, z: -360 }, focus: ['56A', '35', '33', '39'] },
  { at: { x: -365, z: -420 }, focus: [] },
  { at: { x: 7, z: 435 }, focus: [] },
  { at: { x: -12, z: -434 }, focus: ['1', '2', '3', '4', '21', '23', '25', '27', '32'], estate: true },
  { at: { x: -155, z: -466 }, focus: ['17', '20A', '4', '4A', '3', '95', '95A'], estate: true },
];
const edge = (poly: P[], i: number) => poly[(i + 1) % poly.length];
const distanceToRing = (p: P, poly: P[]) => Math.min(...poly.map((a, i) => dist(p, project(p, a, edge(poly, i)))));
const facing = (a: P, b: P, winding: number) => ({
  x: (winding * (b.z - a.z)) / dist(a, b),
  z: (winding * (a.x - b.x)) / dist(a, b),
});
const beside = (p: P, n: P, m: number) => ({ x: p.x + n.x * m, z: p.z + n.z * m });
const wind = (ps: P[]) => Math.sign(ps.reduce((n, p, i) => n + cross(ps[0], p, edge(ps, i)), 0)) || 1;

// The OSM way is a topological axis, and sometimes follows the rim of the
// actual surfaced lane. Move the driving line only as far as required to
// clear that rim. Do not shift the underlying survey, buildings or kerbs.
function roadOffset(at: P, normal: P) {
  let left = Infinity,
    best = Infinity,
    shift = 0;
  const step = 0.4;
  for (let i = -16; i <= 17; i++) {
    const station = i * step,
      p = beside(at, normal, station);
    const cover = i <= 16 ? surveyPavingAt(p.x, p.z) : undefined;
    const motor =
      cover && (['park', 'kelias', 'nuovaža', 'aikšt'].includes(cover.use) || (!cover.use && cover.code === 2421));
    if (motor) {
      if (left === Infinity) left = station;
      continue;
    }
    const right = station - step;
    if (right - left >= 2.0) {
      const centre = (left + right) / 2,
        margin = Math.min(1.7, (right - left) / 2);
      const offset = Math.min(right - margin, Math.max(left + margin, 0));
      const cost = Math.abs(offset) + 0.01 * Math.abs(centre);
      if (cost < best && Math.abs(offset) <= 3.25) {
        best = cost;
        shift = offset;
      }
    }
    left = Infinity;
  }
  return beside(at, normal, shift);
}
function reduceLine(points: P[], tolerance: number): P[] {
  if (points.length < 3) return points;
  let far = 0,
    index = 0;
  const end = points.at(-1)!;
  for (let i = 1; i < points.length - 1; i++) {
    const d = dist(points[i], project(points[i], points[0], end));
    if (d > far) {
      far = d;
      index = i;
    }
  }
  if (far <= tolerance) return [points[0], end];
  return [
    ...reduceLine(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...reduceLine(points.slice(index), tolerance),
  ];
}
let fittedRoutes: typeof rawRoutes | undefined;
function alignedRoutes() {
  if (fittedRoutes) return fittedRoutes;
  const nodes = new Map<string, P[]>();
  const spans = rawRoutes.map((r) =>
    r.points.slice(1).map((b, i) => {
      const a = r.points[i],
        length = dist(a, b);
      if (r.kind !== 'drive' || length < 0.03) return [a, b];
      const n = { x: (a.z - b.z) / length, z: (b.x - a.x) / length },
        steps = Math.ceil(length / 5);
      const points = Array.from({ length: steps + 1 }, (_, j) => roadOffset(mix(a, b, j / steps), n));
      for (const [at, to] of [
        [a, points[0]],
        [b, points.at(-1)!],
      ]) {
        const k = node(at),
          list = nodes.get(k) ?? [];
        list.push(to);
        nodes.set(k, list);
      }
      // Suppress oscillations caused by local widening at an individual bay.
      return points.map((p, j) => (j > 0 && j < steps ? mix(p, mix(points[j - 1], points[j + 1], 0.5), 0.38) : p));
    }),
  );
  const common = new Map(
    [...nodes].map(([k, arr]) => [
      k,
      { x: arr.reduce((v, p) => v + p.x, 0) / arr.length, z: arr.reduce((v, p) => v + p.z, 0) / arr.length },
    ]),
  );
  fittedRoutes = rawRoutes.map((r, i) => {
    const points = spans[i].flatMap((span, j) => {
      span[0] = common.get(node(r.points[j])) ?? span[0];
      span[span.length - 1] = common.get(node(r.points[j + 1])) ?? span.at(-1)!;
      const line = reduceLine(span, 0.18);
      return j === 0 ? line : line.slice(1);
    });
    return { ...r, points };
  });
  return fittedRoutes;
}

function placement(block: Block, profile: number, seed: number, used: Set<string>): SourcePlacement | null {
  const clipPolygon = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w)),
  );
  if (clipPolygon.length < 3) return null;
  const mid = center(clipPolygon),
    ref = references[profile];
  let best: SourcePlacement | null = null,
    max = -Infinity;
  // Search rigid, unit-scale placements. Prefer whole homes massed across the lot
  // and count the survey area lost wherever its buildings would cross a new street.
  const relevant = polygons.filter((o) => dist(o.at, ref.at) < 365 && (o.area > 65 || used.has(o.id)));
  const targetArea = area(clipPolygon);
  for (const dx of [-38, -19, 0, 19, 38])
    for (const dz of [-38, -19, 0, 19, 38])
      for (let r = 0; r < 20; r++) {
        const angle = (r * Math.PI) / 10,
          a = Math.cos(angle),
          b = Math.sin(angle),
          x = ref.at.x + dx,
          z = ref.at.z + dz;
        const t = {
          blockId: block.id,
          profile: ref.estate ? ('estate' as const) : ('micro' as const),
          a,
          b,
          tx: mid.x - a * x + b * z,
          tz: mid.z - b * x - a * z,
          clipPolygon,
          drivePath: [],
          walkPath: [],
          buildingId: '',
          doorIndex: 0,
        };
        const clip = clipPolygon.map((p) => inverse(t, p));
        if (clip.some((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) > (profile === 0 ? 297 : 617))) continue;
        let homes = 0,
          focus = 0,
          recent = 0,
          older = 0,
          lost = 0,
          footprint = 0,
          repeated = false;
        const bounds = envelopeOf(clip);
        for (const o of relevant) {
          const box = o.envelope;
          if (box.maxX < bounds.minX || box.minX > bounds.maxX || box.maxZ < bounds.minZ || box.minZ > bounds.maxZ)
            continue;
          const corners = o.poly.reduce((n, p) => n + Number(inside(p, clip)), 0);
          if (!corners) continue;
          if (corners !== o.poly.length) {
            lost += (o.area * corners) / o.poly.length;
            continue;
          }
          if (used.has(o.id)) {
            repeated = true;
            break;
          }
          footprint += o.area;
          if (o.tags.building === 'apartments') {
            homes++;
            const year = o.surveyHeight?.year;
            if (year && year >= 1999) recent++;
            else if (year) older++;
            if (ref.focus.includes(o.tags['addr:housenumber'])) focus++;
          }
        }
        const play = grounds.some((g) => g.tags.leisure === 'playground' && g.poly.every((p) => inside(p, clip)));
        if (repeated || homes < 4 || (profile === 0 && focus < 4)) continue;
        if (ref.estate ? recent < 4 || recent < older * 2 || recent < homes * 0.55 : recent > older) continue;
        const score =
          (ref.estate ? recent * 2.7 : 0) +
          focus * 2.7 +
          homes * 0.25 +
          25 * Math.min(0.24, footprint / targetArea) -
          (12 * lost) / 1000 +
          (play ? 2 : 0) +
          (localSeed(dx + '/' + dz + '/' + r, seed) / 2 ** 32) * 0.45;
        if (score > max) {
          max = score;
          best = t;
        }
      }
  return best;
}

function clipLine(a: P, b: P, poly: P[]) {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = edge(poly, i),
      u = cross(p, q, a),
      v = cross(p, q, b);
    if (u < 0 && v < 0) return null;
    if (u < 0) lo = Math.max(lo, u / (u - v));
    if (v < 0) hi = Math.min(hi, u / (u - v));
  }
  return hi - lo > 0.00001 ? [mix(a, b, lo), mix(a, b, hi)] : null;
}
function splitAt(p: P, link: Link, links: Link[]) {
  if (dist(link.a, p) < 0.002 || dist(link.b, p) < 0.002) return;
  links.push({ ...link, a: p });
  link.b = p;
}
function nearestLink(
  p: P, links: Link[], allowed: (l: Link) => boolean, radius = Infinity, reachable?: (q: P) => boolean,
) {
  let nearest: {l: Link; q: P} | undefined, best = radius;
  for (const l of links) {
    if (!allowed(l) ||
      Math.max(l.a.x, l.b.x) < p.x - best || Math.min(l.a.x, l.b.x) > p.x + best ||
      Math.max(l.a.z, l.b.z) < p.z - best || Math.min(l.a.z, l.b.z) > p.z + best) continue;
    const q = project(p, l.a, l.b), d = dist(p, q);
    // Keep source order for equidistant road segments at a junction.
    if (d > best || (nearest && d === best) || (reachable && !reachable(q))) continue;
    nearest = {l, q};
    best = d;
  }
  return nearest;
}
function networkRoute(start: P, ends: P[], links: Link[]) {
  const targets = new Set(ends.map(node)),
    graph = new Map<string, P[]>();
  for (const l of links)
    for (const [a, b] of [
      [l.a, l.b],
      [l.b, l.a],
    ]) {
      const k = node(a),
        others = graph.get(k) ?? [];
      others.push(b);
      graph.set(k, others);
    }
  const scores = new Map([[node(start), 0]]),
    previous = new Map<string, P>(),
    open = [start];
  while (open.length) {
    open.sort((a, b) => scores.get(node(b))! - scores.get(node(a))!);
    const p = open.pop()!,
      k = node(p);
    if (targets.has(k)) {
      const path = [p];
      let at = p;
      while (previous.has(node(at))) {
        at = previous.get(node(at))!;
        path.push(at);
      }
      return path.reverse();
    }
    for (const q of graph.get(k) ?? []) {
      const d = scores.get(k)! + dist(p, q);
      if (d >= (scores.get(node(q)) ?? Infinity) - 1e-6) continue;
      scores.set(node(q), d);
      previous.set(node(q), p);
      open.push(q);
    }
  }
  return [];
}

function surveyBlock(block: Block, t: SourcePlacement, gateAllowed: (p: P) => boolean) {
  const toWorld = (p: P) => surveyWorld(t, p),
    clip = t.clipPolygon,
    sourceClip = clip.map((p) => inverse(t, p));
  const houses: Building[] = [],
    yards: Yard[] = [],
    links: Link[] = [],
    mouths: P[] = [];
  const sw = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) / 2),
  );
  sw.forEach((p, i) => links.push({ a: p, b: edge(sw, i), kind: 'sidewalk' }));
  const wayNodes = new Map<string, P>();
  // OSM junctions share exact vertices. Reuse coordinates after clipping so the
  // street, driveway, door and sidewalk all belong to one walkable graph.
  const stable = (p: P) => {
    const k = node(p),
      q = wayNodes.get(k) ?? p;
    wayNodes.set(k, q);
    return q;
  };
  for (const r of alignedRoutes()) {
    for (let i = 1; i < r.points.length; i++) {
      const span = clipLine(r.points[i - 1], r.points[i], sourceClip);
      if (!span) continue;
      const [a, b] = span.map((p) => stable(toWorld(p)));
      if (dist(a, b) < 0.08) continue;
      links.push({
        a,
        b,
        kind: r.kind,
        widthM: r.widthM,
        surveyRole: 'mapped',
        sourceId: r.id,
        ...(r.kind === 'foot' ? { finish: 'asphalt' as const } : {}),
      });
    }
  }
  const sourceLinks = links.filter((l) => l.kind !== 'sidewalk');
  for (const l of sourceLinks)
    for (const p of [l.a, l.b]) {
      if (distanceToRing(p, clip) > 0.008) continue;
      const near = nearestLink(p, links, (l) => l.kind === 'sidewalk', 10);
      if (!near || dist(near.q, p) > 10) continue;
      const axis = block.poly
        .map((v, i) => project(p, v, edge(block.poly, i)))
        .sort((a, b) => dist(p, a) - dist(p, b))[0];
      const drive = l.kind === 'drive' && gateAllowed(axis) && mouths.every(m => dist(m, axis) > 6);
      // At a corner the closest sidewalk may be on a different street. Anchor
      // the drive where its actual line from the street crosses the sidewalk.
      const join = drive ? clipLine(axis, p, sw)?.[0] ?? near.q : near.q;
      if (links.some(e => node(e.a) === node(join) && node(e.b) === node(p))) continue;
      anchorSidewalk(join, links);
      if (drive) {
        links.push({ a: axis, b: join, kind: 'drive', widthM: l.widthM, surveyRole: 'street-join', surveyDriveEnd: p });
        mouths.push(axis);
        links.push({ a: join, b: p, kind: 'drive', widthM: l.widthM, surveyRole: 'street-join', surveyDriveEnd: p });
      } else
        links.push({ a: join, b: p, kind: 'foot', widthM: 1.9, finish: 'asphalt', surveyRole: 'street-join' });
    }
  for (const g of grounds) {
    const k = g.tags.leisure;
    if ((k === 'playground' || k === 'pitch') && g.poly.every((v) => inside(v, sourceClip)))
      yards.push({ kind: k === 'pitch' ? 'pitch' : 'play', poly: g.poly.map(toWorld) });
  }
  const kept = polygons.filter((h) => h.poly.every((p) => inside(p, sourceClip)) && h.area > 6);
  for (const f of kept) {
    const type = f.tags.building,
      residential = ['apartments', 'residential', 'house', 'detached'].includes(type);
    const kind: Building['kind'] = residential
      ? 'house'
      : type === 'kindergarten'
        ? 'nursery'
        : type === 'school'
          ? 'school'
          : type === 'commercial'
            ? 'shop'
            : 'service';
    // Door vertices on a straight wall are data points, not extra facade sections.
    const corners = f.poly.filter(
      (p, i) => dist(p, project(p, f.poly[(i + f.poly.length - 1) % f.poly.length], edge(f.poly, i))) > 0.12,
    );
    const poly = (corners.length >= 3 ? corners : f.poly).map(toWorld),
      mapped = doors.filter((p) => distanceToRing(p, f.poly) < 0.26);
    const actualDoors = mapped.map((p) => toWorld(p));
    const storeys =
      f.surveyHeight?.floors ||
      Number(f.tags['building:levels']) ||
      Math.round(parseFloat(f.tags.height) / 3) ||
      (type === 'apartments' ? 5 : kind === 'nursery' ? 2 : 1);
    houses.push({
      id: 'minties-' + block.id + '-' + f.id,
      kind,
      poly,
      doors: actualDoors,
      floors: Math.max(1, storeys),
      ...(f.surveyHeight ? { surveyHeight: f.surveyHeight } : {}),
    });
  }
  const walls = houses.map((h) => ({poly: h.poly, ...envelopeOf(h.poly)}));
  const clear = (a: P, b: P, others: typeof walls) => {
    const minX = Math.min(a.x, b.x) - .24, maxX = Math.max(a.x, b.x) + .24;
    const minZ = Math.min(a.z, b.z) - .24, maxZ = Math.max(a.z, b.z) + .24;
    const midpoint = mix(a, b, .5);
    for (const wall of others) {
      if (wall.maxX < minX || wall.minX > maxX || wall.maxZ < minZ || wall.minZ > maxZ) continue;
      if (inside(midpoint, wall.poly)) return false;
      for (let i = 0; i < wall.poly.length; i++) {
        const c = wall.poly[i], d = edge(wall.poly, i);
        if (Math.max(c.x, d.x) < minX || Math.min(c.x, d.x) > maxX ||
          Math.max(c.z, d.z) < minZ || Math.min(c.z, d.z) > maxZ) continue;
        if (segmentDistance(a, b, c, d) < .24) return false;
      }
    }
    return true;
  };
  const incidences = new Map<string, { p: P; n: number }>();
  for (const l of sourceLinks)
    for (const p of [l.a, l.b]) {
      const k = node(p);
      const entry = incidences.get(k) ?? { p, n: 0 };
      entry.n++;
      incidences.set(k, entry);
    }
  const ends = [...incidences.values()].filter((e) => e.n === 1).map((e) => e.p);
  const stems = surveyedTrees(t);
  // Complete only short missing door landings. Surveyed entrances win. If a
  // house has no mapped entrances, first use the ends of its mapped footways,
  // then choose the facade served by the closest access line.
  for (const h of houses) {
    const inferred = h.doors.length === 0;
    const otherWalls = walls.filter((w) => w.poly !== h.poly),
      w = wind(h.poly);
    function wall(p: P) {
      return h.poly
        .map((a, i) => ({ a, b: edge(h.poly, i), q: project(p, a, edge(h.poly, i)) }))
        .sort((a, b) => dist(a.q, p) - dist(b.q, p))[0];
    }
    if (!h.doors.length) {
      for (const p of ends) {
        const { a, b, q } = wall(p);
        const n = facing(a, b, w);
        if (
          dist(p, q) < 1.9 &&
          Math.min(dist(q, a), dist(q, b)) > 2.2 &&
          clear(q, beside(q, n, 1.2), otherWalls) &&
          clear(beside(q, n, 1.2), p, otherWalls) &&
          h.doors.every((v) => dist(v, q) > 5)
        )
          h.doors.push(q);
      }
      if (!h.doors.length) {
        const best = h.poly
          .map((a, i) => {
            const b = edge(h.poly, i),
              at = mix(a, b, 0.5),
              n = facing(a, b, w),
              out = beside(at, n, 1.35);
            const visible = (p: P) => clear(out, p, walls);
            const near = clear(at, out, otherWalls)
              ? nearestLink(out, sourceLinks, () => true, 16, visible) ??
                nearestLink(out, sourceLinks, () => true, Infinity, visible)
              : undefined;
            return { at, a, b, d: (near ? dist(near.q, out) : 1e5) + 24 / Math.max(1, dist(a, b)) };
          })
          .sort((a, b) => a.d - b.d)[0];
        const count = h.kind === 'house' ? Math.max(1, Math.floor(dist(best.a, best.b) / 15)) : 1;
        for (let i = 0; i < count; i++) h.doors.push(mix(best.a, best.b, (i + 0.5) / count));
      }
    }
    for (let i = 0; i < h.doors.length; i++) {
      const e = wall(h.doors[i]);
      const n = facing(e.a, e.b, w);
      let door = e.q;
      if (inferred && h.kind === 'house') {
        // A missing door is an estimate on this wall. Its landing must fit
        // between the measured stems before either end of the path is fixed.
        const length = dist(e.a,e.b), station = dist(e.a,door);
        for (const shift of [0,-0.75,0.75,-1.5,1.5,-2.5,2.5]) {
          if (station+shift < 0.85 || station+shift > length-0.85) continue;
          const at = mix(e.a,e.b,(station+shift)/length), toe = beside(at,n,1.35);
          if (clear(at,toe,otherWalls) && stems.every(tree=>
            dist(tree.at,project(tree.at,at,toe)) >= trunkDiameter(tree)/2 + 0.52)) {
            door = at;
            break;
          }
        }
      }
      h.doors[i] = door;
      const out = beside(door, n, 1.2);
      if (!clear(door, out, otherWalls)) continue;
      const near = nearestLink(out, links, (l) => l.kind === 'foot' || l.kind === 'drive' || l.kind === 'sidewalk',
        48, (q) => clear(out, q, walls));
      if (!near || dist(out, near.q) >= 48) continue;
      splitAt(near.q, near.l, links);
      if (dist(out, near.q) > 0.02)
        links.push({ a: out, b: near.q, kind: 'foot', widthM: 1.6, finish: 'asphalt', surveyRole: 'entrance' });
      links.push({ a: door, b: out, kind: 'foot', widthM: 1.75, finish: 'asphalt', surveyRole: 'entrance' });
    }
  }
  // Both parts of a door trip have to clear the stems. A mapped footway can
  // lead to the same door from another drop-off when a tree occupies its line.
  const clearOfStems = (l: Link, clearance: number, stemFactor: number) =>
    !stems.some((tree) => {
      const margin = clearance + trunkDiameter(tree) * stemFactor;
      if (
        tree.at.x < Math.min(l.a.x, l.b.x) - margin ||
        tree.at.x > Math.max(l.a.x, l.b.x) + margin ||
        tree.at.z < Math.min(l.a.z, l.b.z) - margin ||
        tree.at.z > Math.max(l.a.z, l.b.z) + margin
      )
        return false;
      return dist(tree.at, project(tree.at, l.a, l.b)) < margin;
    });
  const driving = links.filter(l => l.kind === 'drive' && clearOfStems(l, 1.16, 0.72)),
    walking = links.filter(l => l.kind === 'foot' && clearOfStems(l, ПЛЕЧИ, 0.5)),
    doorsByPreference = houses
      .filter((h) => h.kind === 'house')
      .sort(
        (a, b) =>
          Number(b.id.endsWith('w96820258')) - Number(a.id.endsWith('w96820258')) ||
          dist(center(a.poly), center(clip)) - dist(center(b.poly), center(clip)),
      );
  for (const h of doorsByPreference) {
    const ordered = h.doors
      .map((door, index) => ({ door, index }))
      .sort((a, b) => Math.abs(a.index - (h.doors.length - 1) / 2) - Math.abs(b.index - (h.doors.length - 1) / 2));
    for (const { door, index } of ordered) {
      const walk = networkRoute(
        door,
        driving.flatMap((l) => [l.a, l.b]),
        walking,
      );
      if (!walk.length) continue;
      const drive = networkRoute(walk.at(-1)!, mouths, driving).reverse();
      if (drive.length < 2 || drive.reduce((n, p, i) => n + (i ? dist(p, drive[i - 1]) : 0), 0) < 23) continue;
      t.drivePath = drive;
      t.walkPath = walk.reverse();
      t.buildingId = h.id;
      t.doorIndex = index;
      break;
    }
    if (t.buildingId) break;
  }
  return t.buildingId ? { buildings: houses, yards, links, meta: t } : null;
}

export function mintiesBlocks(blocks: Parcel[], seed: number, allowed: (p: P) => boolean) {
  const result = new Map<number, NonNullable<ReturnType<typeof surveyBlock>>>();
  const envelope = blocks.flatMap((b) => b.poly),
    cityCentre = {
      x: (Math.max(...envelope.map((p) => p.x)) + Math.min(...envelope.map((p) => p.x))) / 2,
      z: (Math.max(...envelope.map((p) => p.z)) + Math.min(...envelope.map((p) => p.z))) / 2,
    };
  const quality = (b: Block) => {
    const a = area(b.poly),
      p = b.poly.reduce((n, v, i) => n + dist(v, edge(b.poly, i)), 0);
    return dist(center(b.poly), cityCentre) + ((p * p) / (16 * a)) * 400 + Math.abs(a - 55000) / 180;
  };
  const remaining = blocks
    .filter((b) => b.fabric === 'micro' && b.use === 'residential' && area(b.poly) > 30000)
    .sort((a, b) => quality(a) - quality(b));
  const estates = blocks
    .filter((b) => b.fabric === 'estate' && b.use !== 'park' && b.use !== 'education')
    .sort((a, b) => quality(a) - quality(b));
  const used = new Set<string>(),
    taken = new Set<number>();
  const adjacent = (a: Block, b: Block) =>
    a.poly.some((v, i) =>
      b.poly.some((p, j) => dist(v, edge(b.poly, j)) < 0.01 && dist(edge(a.poly, i), p) < 0.01),
    );
  while (remaining.length || estates.length) {
    const available = remaining.length ? remaining : estates;
    // Grow one contiguous surveyed neighbourhood over adjacent city blocks
    // wherever the corresponding piece of the survey is still within coverage.
    const j = available.findIndex((b) => [...result.keys()].some((i) => adjacent(b, blocks[i])));
    const [block] = available.splice(Math.max(0, j), 1);
    const clipPolygon = inset(
      block.poly,
      block.widths.map((w) => w + sidewalkWidth(w)),
    );
    if (clipPolygon.length < 3) continue;
    const sources: SourcePlacement[] = [];
    for (const [id, mapped] of result) {
      if (!adjacent(block, blocks[id]) || mapped.meta.profile !== block.fabric) continue;
      const t = {
        ...mapped.meta,
        blockId: block.id,
        clipPolygon,
        drivePath: [],
        walkPath: [],
        buildingId: '',
        doorIndex: 0,
      };
      const clip = clipPolygon.map((p) => inverse(t, p));
      if (clip.some((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) > 617)) continue;
      const included = polygons.filter((h) => h.poly.every((p) => inside(p, clip)));
      if (
        included.some((h) => used.has(h.id)) ||
        included.filter((h) => h.tags.building === 'apartments').length < 4
      )
        continue;
      sources.push(t);
    }
    function accept(t: SourcePlacement) {
      const parcel = surveyBlock(block, t, allowed);
      if (!parcel || parcel.buildings.some((h) => used.has(h.id.slice(('minties-' + block.id + '-').length))))
        return false;
      const dated = parcel.buildings.filter((b) => b.kind === 'house' && b.surveyHeight?.year);
      const recent = dated.filter((b) => b.surveyHeight!.year! >= 1999).length;
      if (
        t.profile === 'estate'
          ? recent < 4 || recent < (dated.length - recent) * 2
          : recent > dated.length - recent
      )
        return false;
      result.set(block.id, parcel);
      for (const h of parcel.buildings) used.add(h.id.slice(('minties-' + block.id + '-').length));
      return true;
    }
    if (sources.some(accept)) continue;
    const sequence = references
      .flatMap((r, i) => (Boolean(r.estate) === (block.fabric === 'estate') ? [i] : []))
      .sort((a, b) => localSeed('window' + a, seed) - localSeed('window' + b, seed));
    for (const profile of result.size ? sequence : [0]) {
      if (taken.has(profile)) continue;
      const t = placement(block, profile, seed + block.id, used);
      if (t && accept(t)) {
        taken.add(profile);
        break;
      }
    }
  }
  return result;
}

/** Individual stalls are fitted, not surveyed: the marked topographic parking
 * footprint, drive axis, unsheltered trees and building entrances are measured. */
export function surveyParking(
  t: SourcePlacement,
  links: Link[],
  houses: Building[],
  trees: CourtyardTree[],
  furniture: SurveyFurniture[] = [],
  fences: { a: P; b: P }[] = [],
) {
  const lots: ParkingCourt[] = [],
    occupied = houses.map((h) => shape(h.poly, 0.5));
  occupied.push(
    ...houses.flatMap((h) => h.doors.map((p) => shape([p], 2.1))),
    ...trees.map((v) => shape([v.at], 0.65)),
    ...links.map((l) => shape([l.a, l.b], l.kind === 'drive' ? 2.55 : 0.95)),
  );
  const measured = photo.features.filter((f) => f.carSlots?.length);
  const props = [
    ...furniture.map((f) => shape(rect(f.at, f.angle, f.length, f.width), 0.15)),
    ...fences.map(f => shape([f.a, f.b], 0.12)),
  ];
  occupied.push(...props);
  const reserved = [
    ...houses.map((h) => shape(h.poly, 0.25)),
    ...trees.map((v) => shape([v.at], (v.survey?.trunkM || 0.28) / 2 + 0.17)),
    ...props,
    ...links.map((l) => shape([l.a, l.b], l.kind === 'drive' ? LOGAN.width / 2 + 0.38 : (l.widthM ?? 2.3) / 2)),
  ];
  for (const bay of measured) {
    const ring = bay.ring.map((v) => surveyWorld(t, xy(v)));
    const spaces: ParkingSpace[] = [];
    for (const slot of bay.carSlots ?? []) {
      const at = surveyWorld(t, xy(slot.at)),
        yaw = slot.yawRad + Math.atan2(t.b, t.a);
      if (!inside(at, t.clipPolygon) || !inside(at, ring)) continue;
      // The centre and longitudinal axis were read from the photograph.
      // Reserve room for a wagon and keep the driving Logan clear beside it.
      const clearance = shape(rect(at, yaw, 4.76, 1.99), 0.06);
      if (reserved.some((o) => conflict(clearance, o))) continue;
      const poly = rect(at, yaw, 5.08, 2.38);
      if (!poly.every((p) => inside(p, t.clipPolygon))) continue;
      spaces.push({ at, poly, headingRad: yaw });
      reserved.push(clearance);
    }
    if (!spaces.length) continue;
    const at = spaces[Math.floor(spaces.length / 2)].at;
    const drive = nearestLink(at, links, (l) => l.kind === 'drive', 16);
    if (!drive || dist(drive.q, at) >= 16) continue;
    const driveIndex = links.indexOf(drive.l),
      heading = Math.atan2(drive.l.b.z - drive.l.a.z, drive.l.b.x - drive.l.a.x);
    lots.push({
      sourceBayId: bay.id,
      markings: 'none',
      spaces,
      aisle: rect(drive.q, heading, 3.8, 2.55),
      connection: { driveIndex, at: drive.q, aisleAt: drive.q, poly: rect(drive.q, heading, 2.4, 2.55) },
    });
    occupied.push(shape(ring, 0.3), ...spaces.map((s) => shape(s.poly, 0.15)));
  }
  const mappedLots = grounds.filter((g) => g.tags.amenity === 'parking').map((g) => g.poly);
  const local = (p: P) => inverse(t, p);
  for (const [driveIndex, l] of links.entries()) {
    if (l.kind !== 'drive' || l.surveyRole !== 'mapped') continue;
    const length = dist(l.a, l.b);
    if (length < 5.4) continue;
    const angle = Math.atan2(l.b.z - l.a.z, l.b.x - l.a.x),
      u = { x: Math.cos(angle), z: Math.sin(angle) };
    const span = shape([l.a, l.b], 18);
    const nearby = occupied.filter((o) => o.x0 < span.x1 && o.x1 > span.x0 && o.z0 < span.z1 && o.z1 > span.z0);
    for (const side of [-1, 1]) {
      const n = { x: -side * u.z, z: side * u.x },
        at = (s: number, v: number) => beside(beside(l.a, u, s), n, v);
      for (const parallel of [false, true]) {
        const station = parallel ? 6.6 : 2.7,
          depth = parallel ? 2.45 : 5.25;
        let row: ParkingSpace[] = [];
        const finish = () => {
          if (!row.length) return;
          if (row.length >= 2 || parallel) {
            const mid = row[Math.floor(row.length / 2)].at,
              axis = project(mid, l.a, l.b),
              heading = Math.atan2(u.z, u.x);
            const first = project(row[0].at, l.a, l.b),
              last = project(row[row.length - 1].at, l.a, l.b);
            lots.push({
              spaces: row,
              markings: 'none',
              ...(parallel ? { layout: 'parallel' as const } : {}),
              aisle: rect(mix(first, last, 0.5), heading, dist(first, last) + station, 4.7),
              connection: { at: axis, aisleAt: axis, driveIndex, poly: rect(axis, heading, 2.2, 4.7) },
            });
          }
          row = [];
        };
        for (let s = station / 2; s < length - station / 2 + 0.01; s += station) {
          let space: ParkingSpace | undefined;
          for (const offset of [2.78, 3.55, 4.35, 5.25, 6.15, 7.05]) {
            const a = at(s, offset + depth / 2);
            const poly = [
              at(s - station / 2, offset),
              at(s + station / 2, offset),
              at(s + station / 2, offset + depth),
              at(s - station / 2, offset + depth),
            ];
            const hull = shape(poly, -0.01);
            if (!poly.every((p) => inside(p, t.clipPolygon)) || nearby.some((o) => conflict(hull, o))) continue;
            const samples = [...poly, a, mix(poly[0], poly[1], 0.5), mix(poly[2], poly[3], 0.5)].map(local);
            const uses = samples.map((p) => surveyPavingAt(p.x, p.z, true));
            const mapped = mappedLots.some((r) => samples.every((p) => inside(p, r)));
            if (
              !uses.every(
                (c) => c && c.code <= 2426 && (c.use === 'park' || (mapped && (!c.use || c.use === 'aikšt'))),
              )
            )
              continue;
            const bridge = mix(at(s, 2.6), at(s, offset), 0.5),
              src = local(bridge),
              cover = surveyPavingAt(src.x, src.z, true);
            if (offset > 3.5 && (!cover || ['pėsč', 'dvir'].includes(cover.use))) continue;
            space = { poly, at: a, headingRad: parallel ? angle : Math.atan2(n.z, n.x) };
            break;
          }
          if (!space) {
            finish();
            continue;
          }
          row.push(space);
          const reservation = shape(space.poly.map((p) => mix(p, space!.at, 0.015)));
          occupied.push(reservation);
          nearby.push(reservation);
        }
        finish();
      }
    }
  }
  return lots;
}

/** Clip real fences at mapped gates and through routes. A fence enclosing
 * several parcels has no single public-playground index. */
export function surveyFences(t: SourcePlacement, links: Link[], yards: Yard[]) {
  const segments: Fence[] = [],
    boundary = t.clipPolygon.map((p) => inverse(t, p));
  const openings = source.points
    .filter((p) => ['gate', 'lift_gate', 'entrance'].includes(p.tags.barrier))
    .map((p) => surveyWorld(t, p));
  for (const fence of source.lines) {
    if (fence.tags.barrier !== 'fence') continue;
    for (let i = 1; i < fence.path.length; i++) {
      const segment = clipLine(xy(fence.path[i - 1]), xy(fence.path[i]), boundary);
      if (!segment) continue;
      const [a, b] = segment.map((p) => surveyWorld(t, p)),
        length = dist(a, b);
      const near = links.filter((l) => segmentDistance(l.a, l.b, a, b) < 4.5);
      const gaps = openings.filter((p) => dist(p, project(p, a, b)) < 2.1);
      const yardIndex = yards.findIndex((y) => distanceToRing(mix(a, b, 0.5), y.poly) < 2);
      const n = Math.max(1, Math.ceil(length / 0.8));
      let start: P | null = null;
      for (let j = 0; j <= n; j++) {
        const p = mix(a, b, j / n),
          mid = mix(a, b, (j + 0.5) / n);
        const open =
          j === n ||
          gaps.some((q) => dist(q, mid) < 1.2) ||
          near.some((l) => dist(mid, project(mid, l.a, l.b)) < (l.widthM ?? 3.2) / 2 + 0.38);
        if (!open && !start) start = p;
        if (open && start) {
          if (dist(start, p) > 0.8)
            segments.push({
              a: start,
              b: p,
              yardIndex,
              kind: 'mesh',
              heightM: Math.min(3, Number(fence.tags.height) || 1.3),
            });
          start = null;
        }
      }
    }
  }
  return segments;
}
