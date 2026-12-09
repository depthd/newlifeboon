import { dist, mix, project, segmentDistance, streetProfile, type P, type Street } from './geometry.ts';
import type { Link as AccessLink } from './access.ts';

/** Width is pedestrian corridor width ALONG the road, in metres. A plain Link requests 4 m. */
export interface Link extends AccessLink {
  width?: number;
  pedestriansPerHour?: number;
}

type Direction = 1 | -1;
type Mount = 'roadside' | 'median' | 'overhead';
type Plate = { code: '8.13'; arms: { streetIndex: number; outward: P; main: boolean }[] };
export interface TrafficSign {
  id: string;
  kind: 'pedestrian-crossing' | 'priority-road' | 'give-way' | 'end-priority' | 'speed-hump' | 'speed-limit';
  code: '5.19.1' | '5.19.2' | '2.1' | '2.4' | '2.2' | '5.20' | '3.24';
  at: P;
  pole: P;
  supportId: string;
  mount: Mount;
  bottomHeight: number;
  travel: P;
  facing: P;
  streetIndex: number;
  direction: Direction;
  groupId: string;
  ownerId: string;
  role: 'primary' | 'back' | 'duplicate' | 'carriageway-left';
  plate?: Plate;
}
export interface TrafficMarking {
  id: string;
  code: '1.14.1' | '1.14.2' | '1.13' | '1.12';
  kind: 'zebra' | 'yield-line' | 'stop-line';
  at: P;
  streetIndex: number;
  groupIds: string[];
  ownerId: string;
  width: number;
  /** Filled, white world-space polygons (including arrows on 1.14.2). */
  polygons: P[][];
}
interface Group {
  id: string;
  streetIndex: number;
  direction: Direction;
  a: P;
  b: P;
  travel: P;
  /** Positive metres to the driver's right of the road axis, innermost lane first. */
  laneOffsets: number[];
  next: string[];
  crossingIds: string[];
}
interface Movement {
  from: string;
  to: string;
  turn: 'left' | 'right' | 'through';
  /** Candidate incoming groups. Apply only to conflicting trajectories. */
  yieldToMain: string[];
  yieldToRight: string[];
  /** On left turns, opposing groups take precedence only when going straight or right. */
  yieldToOpposingThroughOrRight: string[];
}
interface Junction {
  id: string;
  at: P;
  rule: 'equal' | 'priority';
  main: string[];
  approaches: { streetIndex: number; incoming: string; outgoing: string; outward: P; main: boolean }[];
  movements: Movement[];
  turningYieldsToPedestrians: true;
}
interface Crossing {
  id: string;
  linkIndex: number;
  streetIndex: number;
  at: P;
  width: number;
  /** Curb points on the marked centerline, median opening along the road and affected vehicle groups. */
  curbs: [P, P];
  medianOpening: [P, P] | null;
  groupIds: string[];
  rule: 'yield-to-pedestrians';
  sameDirectionSlowdown: true;
}
type Issue = {
  linkIndex?: number;
  junctionId?: string;
  streetIndex?: number;
  reason: string;
  /** A geometrically clear probe on the same road. Snap both ends to real sidewalks before retrying. */
  suggestedAt?: P;
};

export const trafficSources = {
  pdd: 'https://www.consultant.ru/document/cons_doc_LAW_2709/', // §§ 1.4, 13.1, 13.9–13.12, 14.1–14.2
  gost: 'https://protect.gost.ru/gost/details/94160176-3252-4e7d-8534-2d172e6aa0de',
  amendment1: 'https://protect.gost.ru/gost/changesdetails/82f9f97a-f912-4574-af96-3a576399e045',
  amendment2: 'https://protect.gost.ru/gost/changesdetails/d0b7951f-5efb-4912-9026-b71b0011f9cf',
  // GOST R 52289-2019 §§ 5.1.6–5.1.8, 5.3.2–5.3.3, 5.3.6, 5.6.30, 6.2.15–6.2.17.
  paint:
    'https://www.mos.ru/upload/documents/files/1106/GOSTR51256-2018TehnicheskiesredstvaorganizaciidorojnogodvijeniyaR_.pdf#page=26',
} as const;

const eps = 1e-6;
const minimumCrossingWidth = 4;
const right = (u: P): P => ({ x: -u.z, z: u.x }); // z grows downwards on the map.
const minus = (a: P, b: P): P => ({ x: a.x - b.x, z: a.z - b.z });
const scale = (u: P, k: number): P => ({ x: u.x * k, z: u.z * k });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const det = (a: P, b: P) => a.x * b.z - a.z * b.x;
const key = (p: P) => Math.round(p.x * 1e5) + ',' + Math.round(p.z * 1e5);
function point(o: P, u: P, along: number, across = 0): P {
  return { x: o.x + u.x * along - u.z * across, z: o.z + u.z * along + u.x * across };
}
const rank = { lane: 0, street: 1, avenue: 2 } as const;

interface Edge {
  a: P;
  b: P;
  u: P;
  len: number;
  half: number;
  median: number;
  streetIndex: number;
  lanes: number[];
  kind: Street['kind'];
  forward: Group;
  reverse: Group;
}
interface Arm {
  e: Edge;
  out: Group;
  into: Group;
}
interface Node {
  id: string;
  at: P;
  arms: Arm[];
  major: Arm[];
}
function graph(streets: Street[]) {
  const edges: Edge[] = [],
    nodes = new Map<string, Node>();
  // Input normally comes noded. Also split un-noded at-grade T and X intersections.
  const cuts = streets.map(() => [0, 1]);
  for (let i = 0; i < streets.length; i++) {
    const s = streets[i],
      v = minus(s.b, s.a);
    for (let j = 0; j < i; j++) {
      const t = streets[j],
        w = minus(t.b, t.a),
        d = minus(t.a, s.a),
        den = det(v, w);
      if (Math.abs(den) < eps) continue;
      const a = det(d, w) / den,
        b = det(d, v) / den;
      if (Math.min(a, b) < -1e-9 || Math.max(a, b) > 1 + 1e-9) continue;
      if (a > 1e-9 && a < 1 - 1e-9) cuts[i].push(a);
      if (b > 1e-9 && b < 1 - 1e-9) cuts[j].push(b);
    }
  }
  function add(at: P, e: Edge, out: Group, into: Group) {
    const id = key(at);
    if (!nodes.has(id)) nodes.set(id, { id, at, arms: [], major: [] });
    nodes.get(id)!.arms.push({ e, out, into });
  }
  streets.forEach((s, streetIndex) => {
    const profile = streetProfile(s.width),
      total = profile.lanes.reduce((v, l) => v + l.width, 0);
    const median = profile.lanes.find((l) => l.kind === 'median')?.width ?? 0;
    let offset = -total / 2;
    const lanes: number[] = [];
    for (const l of profile.lanes) {
      if (l.kind === 'travel' && l.direction === 1) lanes.push(offset + l.width / 2);
      offset += l.width;
    }
    const ts = cuts[streetIndex].sort((a, b) => a - b).filter((t, i, all) => !i || t - all[i - 1] > 1e-9);
    for (let i = 1; i < ts.length; i++) {
      const a = mix(s.a, s.b, ts[i - 1]),
        b = mix(s.a, s.b, ts[i]),
        len = dist(a, b);
      if (!(len > eps)) continue;
      const u = scale(minus(b, a), 1 / len);
      const group = (direction: Direction): Group => ({
        id: 's' + streetIndex + '.' + i + (direction === 1 ? '+' : '-'),
        streetIndex,
        direction,
        a: direction === 1 ? a : b,
        b: direction === 1 ? b : a,
        travel: scale(u, direction),
        laneOffsets: lanes,
        next: [],
        crossingIds: [],
      });
      const e: Edge = {
        a,
        b,
        u,
        len,
        half: total / 2,
        median,
        lanes,
        streetIndex,
        kind: s.kind,
        forward: group(1),
        reverse: group(-1),
      };
      edges.push(e);
      add(a, e, e.forward, e.reverse);
      add(b, e, e.reverse, e.forward);
    }
  });
  for (const n of nodes.values()) {
    for (const a of n.arms) a.into.next = n.arms.filter((b) => b !== a).map((b) => b.out.id);
    // Design choice: only an identifiable pair of higher-class arms forms a main road.
    if (n.arms.length < 3) continue;
    const top = Math.max(...n.arms.map((a) => rank[a.e.kind]));
    const pair = n.arms.filter((a) => rank[a.e.kind] === top);
    if (pair.length === 2) n.major = pair;
  }
  return { edges, nodes };
}

function zebra(e: Edge, at: P, width: number): P[][] {
  const polygons: P[][] = [];
  const shape = (coords: number[][]) => polygons.push(coords.map(([s, r]) => point(at, e.u, s, r)));
  const spans = e.median
    ? [
        [-e.half, -e.median / 2],
        [e.median / 2, e.half],
      ]
    : [[-e.half, e.half]];
  for (const [lo, hi] of spans) {
    const count = Math.floor(hi - lo - 0.4 + eps) + 1;
    const first = (lo + hi - count + 1) / 2;
    const wide = width > 6,
      half = width / 2;
    for (let i = 0; i < count; i++) {
      const r = first + i;
      const stripe = (a: number, b: number) =>
        shape([
          [a, r - 0.2],
          [b, r - 0.2],
          [b, r + 0.2],
          [a, r + 0.2],
        ]);
      if (!wide) {
        stripe(-half, half);
        continue;
      }
      // Fig. B.2: an opening in the second stripe from each entrance holds three arrows.
      if (i !== 1) stripe(-half, -0.1);
      if (i !== count - 2) stripe(0.1, half);
    }
    if (wide)
      for (const sign of [1, -1]) {
        const r = sign === 1 ? first + 1 : first + count - 2;
        for (const t of [-1, 0, 1]) {
          const s = (-sign * (half + 0.1)) / 2 + t * 0.6;
          const tip = r + sign * (t === 0 ? 0.8 : 0.6);
          shape([
            [s, tip],
            [s + 0.3, tip - sign * 0.52],
            [s + 0.1, tip - sign * 0.52],
            [s + 0.1, tip - sign * 1.2],
            [s - 0.1, tip - sign * 1.2],
            [s - 0.1, tip - sign * 0.52],
            [s - 0.3, tip - sign * 0.52],
          ]);
        }
      }
  }
  return polygons;
}

function teeth(at: P, arm: Arm) {
  const lo = arm.e.median / 2,
    hi = arm.e.half,
    count = Math.floor(hi - lo - 0.5 + eps) + 1;
  return Array.from({ length: count }, (_, i) => {
    const r = (lo + hi - count + 1) / 2 + i;
    return [
      point(at, arm.into.travel, 0, r - 0.25),
      point(at, arm.into.travel, 0, r + 0.25),
      point(at, arm.into.travel, -0.6, r),
    ];
  });
}
type Pavement = Pick<Edge, 'a' | 'b' | 'len' | 'u' | 'half'>;

// Separating axes for the two oriented rectangles. A segment ends at its junction,
// so a round cap behind it must not occupy the next section of the same street.
function overlapsPavement(center: P, u: P, lengthHalf: number, widthHalf: number, road: Pavement) {
  const offset = minus(center, mix(road.a, road.b, 0.5));
  const cosine = Math.abs(dot(u, road.u)),
    sine = Math.abs(det(u, road.u));
  const length = road.len / 2,
    width = road.half;
  return (
    Math.abs(dot(offset, u)) <= lengthHalf + length * cosine + width * sine &&
    Math.abs(det(u, offset)) <= widthHalf + length * sine + width * cosine &&
    Math.abs(dot(offset, road.u)) <= length + lengthHalf * cosine + widthHalf * sine &&
    Math.abs(det(road.u, offset)) <= width + lengthHalf * sine + widthHalf * cosine
  );
}
function crossingOverlapsRoad(at: P, road: Pavement, width: number, other: Pavement) {
  // Posts stand 0.75 m beyond the stripes and 1.25 m outside the curb. Allow 5 cm around them.
  return overlapsPavement(at, road.u, width / 2 + 0.75 + 0.05, road.half + 1.3, other);
}

function crossingPost(at: P, travel: P, width: number, halfRoad: number) {
  return point(at, travel, -width / 2 - 0.75, halfRoad + 1.25);
}

export function crossingSiteCheck(streets: Street[]) {
  const roads = streets.map(({ a, b, width }) => {
    const len = dist(a, b);
    return { a, b, len, u: scale(minus(b, a), 1 / (len || 1)), half: width / 2 };
  });
  return (streetIndex: number, at: P, approaches: AccessLink[] = []) => {
    const road = roads[streetIndex];
    if (roads.some(other =>
      other !== road && other.len > eps && crossingOverlapsRoad(at, road, minimumCrossingWidth, other),
    )) return false;
    // Keep the 0.63 m walking clearance beside the 9.5 cm square post on either sidewalk.
    const posts = [road.u, scale(road.u, -1)].map(u => crossingPost(at, u, minimumCrossingWidth, road.half));
    return posts.every(p => !approaches.some(l => l.kind === 'foot' && dist(p, project(p, l.a, l.b)) < 0.70));
  };
}

function isSeam(n: Node, e: Edge) {
  return (
    n.arms.length === 2 &&
    n.arms.every((a) => Math.abs(det(a.e.u, e.u)) < 1e-5 && Math.abs(a.e.half - e.half) < eps)
  );
}

/**
 * Unsignalized, at-grade urban roads, right-hand traffic. Coordinates and heights in metres.
 * A section is a straight, non-overlapping centerline with the standard two-way LifeBoon profile.
 * No vehicle demand, visibility, longitudinal gradient or school frontage is inferred.
 * Crossing links are never moved. Use issues[].suggestedAt as a new sidewalk query if supplied.
 * IDs and streetIndex/linkIndex refer to this call's input order. Render poles once per supportId.
 */
export function russianTraffic(streets: Street[], crossings: Link[], access: AccessLink[] = []) {
  const { edges, nodes } = graph(streets);
  const groups = edges.flatMap((e) => [e.forward, e.reverse]);
  const signs: TrafficSign[] = [],
    markings: TrafficMarking[] = [],
    junctions: Junction[] = [];
  const walks: Crossing[] = [],
    issues: Issue[] = [];
  const neighbours = new Map(
    edges.map((e) => [
      e,
      edges.filter((b) => b !== e && segmentDistance(e.a, e.b, b.a, b.b) <= e.half + b.half + 2),
    ]),
  );
  // Same open ends as the district's physical median: intersecting pavement plus 0.6 m.
  const islandLimits = new Map<Group, [number, number]>();
  function cutoff(end: P, e: Edge, outward: P) {
    let length = 0;
    for (const other of nodes.get(key(end))!.arms) {
      if (other.e === e) continue;
      const sine = Math.abs(det(outward, other.out.travel));
      if (sine < 0.1) continue;
      const cosine = Math.max(0, dot(outward, other.out.travel));
      length = Math.max(length, (other.e.half + cosine * e.half) / sine);
    }
    return length + 0.65;
  }
  for (const e of edges)
    if (e.median) {
      const start = cutoff(e.a, e, e.u),
        end = cutoff(e.b, e, e.reverse.travel);
      islandLimits.set(e.forward, [start, e.len - end]);
      islandLimits.set(e.reverse, [end, e.len - start]);
    }
  function onIsland(group: Group, at: P) {
    const span = islandLimits.get(group),
      s = dot(minus(at, group.a), group.travel);
    return span && s >= span[0] && s <= span[1];
  }
  function panel(
    code: TrafficSign['code'],
    at: P,
    pole: P,
    mount: Mount,
    supportId: string,
    group: Group,
    ownerId: string,
    role: TrafficSign['role'],
    plate?: Plate,
  ) {
    const kind =
      code === '2.1'
        ? 'priority-road'
        : code === '2.2'
          ? 'end-priority'
          : code === '2.4'
            ? 'give-way'
            : 'pedestrian-crossing';
    signs.push({
      id: 'panel' + signs.length,
      code,
      kind,
      at,
      pole,
      supportId,
      mount,
      bottomHeight: mount === 'overhead' ? 5.5 : mount === 'median' ? 3.4 : 2.5,
      travel: group.travel,
      facing: scale(group.travel, -1),
      groupId: group.id,
      streetIndex: group.streetIndex,
      direction: group.direction,
      ownerId,
      role,
      ...(plate && { plate }),
    });
  }
  crossings.forEach((l, linkIndex) => {
    if (l.kind !== 'crossing') return;
    const fail = (reason: string) => {
      issues.push({ linkIndex, reason });
    };
    const width = Math.max(minimumCrossingWidth, l.width ?? minimumCrossingWidth, (l.pedestriansPerHour ?? 0) / 500);
    if (!Number.isFinite(width)) return fail('invalid-width');
    const ray = minus(l.b, l.a),
      len = dist(l.b, l.a);
    const hits: { e: Edge; at: P; s: number }[] = [];
    for (const e of edges) {
      const x = minus(l.a, e.a),
        y = minus(l.b, e.a),
        a = det(e.u, x),
        b = det(e.u, y);
      if (Math.min(a, b) > -e.half + 0.05 || Math.max(a, b) < e.half - 0.05) continue;
      if (Math.abs(dot(ray, e.u)) > len * Math.sin((5 * Math.PI) / 180) + eps) continue;
      const at = mix(l.a, l.b, a / (a - b)),
        s = dot(minus(at, e.a), e.u);
      if (s >= -eps && s <= e.len + eps) hits.push({ e, at, s });
    }
    if (!hits.length) return fail('missing-perpendicular-curb-to-curb-span');
    const { e, at, s } = hits[0];
    if (hits.some((h) => dist(h.at, at) > eps || Math.abs(det(h.e.u, e.u)) > 1e-5))
      return fail('ambiguous-road');
    const affected = new Set([e]);
    const margin = width / 2 + 0.75;
    function obstructed(probe: P, occupied: Set<Edge>) {
      for (const section of occupied) {
        for (const other of neighbours.get(section)!) {
          if (!occupied.has(other) && crossingOverlapsRoad(probe, e, width, other))
            return true;
        }
      }
      return false;
    }
    function alternative(reason: string) {
      const current = new Set([e]);
      for (let d = 1; d <= e.len; d++)
        for (const station of [s + d, s - d]) {
          if (station < margin || station > e.len - margin) continue;
          const probe = point(e.a, e.u, station);
          if (
            !obstructed(probe, current) &&
            !walks.some((w) => dist(w.at, probe) < (w.width + width) / 2 + 1.5)
          ) {
            issues.push({ linkIndex, streetIndex: e.streetIndex, reason, suggestedAt: probe });
            return;
          }
        }
      issues.push({ linkIndex, streetIndex: e.streetIndex, reason });
    }
    for (const [end, available] of [
      [e.a, s],
      [e.b, e.len - s],
    ] as const) {
      if (available >= margin) continue;
      const n = nodes.get(key(end))!;
      if (!isSeam(n, e)) return alternative('crossing-reaches-road-end-or-junction');
      const next = n.arms.find((a) => a.e !== e)!.e;
      if (available + next.len < margin) return alternative('crossing-spans-multiple-short-sections');
      affected.add(next);
    }
    if (obstructed(at, affected)) return alternative('crossing-inside-junction');
    const ids = [...affected].flatMap((h) => [h.forward, h.reverse]);
    const previous = walks.find((w) => dist(w.at, at) < 0.02 && ids.some((g) => w.groupIds.includes(g.id)));
    if (previous) return fail('duplicate-crossing');
    if (
      walks.some(
        (w) => ids.some((g) => w.groupIds.includes(g.id)) && dist(w.at, at) < (w.width + width) / 2 + 1.5,
      )
    )
      return fail('overlapping-crossings');
    const id = 'x' + linkIndex,
      groupIds = ids.map((g) => g.id);
    for (const g of ids) g.crossingIds.push(id);
    walks.push({
      id,
      linkIndex,
      streetIndex: e.streetIndex,
      at,
      width,
      groupIds,
      rule: 'yield-to-pedestrians',
      sameDirectionSlowdown: true,
      curbs: [point(at, e.u, 0, -e.half), point(at, e.u, 0, e.half)],
      medianOpening: e.median ? [point(at, e.u, -width / 2 - 0.6), point(at, e.u, width / 2 + 0.6)] : null,
    });
    markings.push({
      id: id + '.paint',
      code: width > 6 ? '1.14.2' : '1.14.1',
      kind: 'zebra',
      at,
      streetIndex: e.streetIndex,
      groupIds,
      ownerId: id,
      width,
      polygons: zebra(e, at, width),
    });
    for (const g of [e.forward, e.reverse]) {
      const opp = g === e.forward ? e.reverse : e.forward;
      const near = -width / 2 - 0.75,
        far = -near,
        u = g.travel;
      // A sign can stand on the next source segment when the zebra straddles a straight seam.
      const ownerAt = (station: number, travel: Group) => {
        const anchor = point(at, u, station);
        const section =
          [...affected].find((h) => {
            const s = dot(minus(anchor, h.a), h.u);
            return s >= -eps && s <= h.len + eps;
          }) ?? e;
        return dot(section.u, travel.travel) > 0 ? section.forward : section.reverse;
      };
      const nearGroup = ownerAt(near, g);
      const pole = crossingPost(at, u, width, e.half),
        support = id + '.side' + g.direction;
      panel('5.19.1', pole, pole, 'roadside', support, nearGroup, id, 'primary');
      panel('5.19.2', pole, pole, 'roadside', support, ownerAt(near, opp), id, 'back');
      const farGroup = ownerAt(far, g);
      if (onIsland(farGroup, point(at, u, far))) {
        // A 0.70 m panel fits the 2 m median with >=0.5 m clearance, outside the opening.
        const m = point(at, u, far, -0.1);
        panel('5.19.2', m, m, 'median', id + '.island' + g.direction, farGroup, id, 'carriageway-left');
      }
      if (e.lanes.length >= 2) {
        const over = point(at, u, near, e.lanes[e.lanes.length - 1]);
        panel('5.19.1', over, pole, 'overhead', support, nearGroup, id, 'duplicate');
      }
    }
  });

  function arrivalWasMain(a: Arm) {
    const seen = new Set<string>();
    let group = a.into;
    while (!seen.has(group.id)) {
      seen.add(group.id);
      const n = nodes.get(key(group.a))!,
        here = n.arms.find((v) => v.out === group)!;
      if (n.arms.length !== 2) return n.major.includes(here);
      group = n.arms.find((v) => v !== here)!.into;
    }
    return false;
  }
  const reserved: P[] = signs.map((sign) => sign.pole);
  type Placement = { center: P; pole: P; duplicate?: { at: P; pole: P; mount: Mount } };
  function positions(n: Node, a: Arm): Placement | null {
    const e = a.e,
      u = a.into.travel,
      at = n.at;
    const nearby = neighbours.get(e)!;
    const localWalks = walks.filter((w) => w.groupIds.includes(a.into.id));
    const needsDuplicate = n.major.length > 0 && !n.major.includes(a) && e.lanes.length >= 2;
    let fallback: Placement | null = null;
    const max = e.len - 1;
    for (let s = 0.75; s < max; s += 0.25) {
      const center = point(at, u, -s);
      const outer = e.half + 1.25,
        inner = -0.05;
      const middle = point(center, u, 0, (outer + inner) / 2);
      if (nearby.some((b) => overlapsPavement(middle, u, 0.4, (outer - inner) / 2 + 0.05, b))) continue;
      if (localWalks.some((w) => Math.abs(dot(minus(w.at, center), u)) <= w.width / 2 + 1.7)) continue;
      const pole = point(center, u, 0, e.half + 1.25);
      if (reserved.some((p) => dist(p, pole) < 0.9)) continue;
      if (!needsDuplicate) return { center, pole };
      if (onIsland(a.into, center)) {
        const at = point(center, u, 0, -0.05);
        if (!reserved.some((r) => dist(r, at) < 0.9))
          return { center, pole, duplicate: { at, pole: at, mount: 'median' } };
      }
      // §5.1.6: a missing/narrow median admits a left-side duplicate (1–2 opposing lanes)
      // or an overhead panel (3+ opposing lanes). Prefer a nearby usable median.
      if (fallback) {
        if (dist(fallback.center, center) > 5) break;
        continue;
      }
      if (e.lanes.length > 2) {
        const at = point(center, u, 0, e.lanes[e.lanes.length - 1]);
        fallback = { center, pole, duplicate: { at, pole, mount: 'overhead' } };
      } else {
        const at = point(center, u, 0, -e.half - 1.25);
        if (
          !nearby.some((b) => overlapsPavement(at, u, 0.4, 0.4, b)) &&
          !reserved.some((r) => dist(r, at) < 0.9)
        )
          fallback = { center, pole, duplicate: { at, pole: at, mount: 'roadside' } };
      }
    }
    return fallback;
  }
  // Install a priority scheme atomically. An unsigned approach must not be required to yield to a signed pair.
  const places = new Map<Arm, Placement>();
  for (const n of nodes.values()) {
    if (!n.major.length) continue;
    const checkpoint = reserved.length;
    for (const a of n.arms) {
      const p = positions(n, a);
      if (!p) {
        issues.push({
          junctionId: n.id,
          streetIndex: a.e.streetIndex,
          reason: 'insufficient-approach-space',
        });
        reserved.length = checkpoint;
        for (const arm of n.arms) places.delete(arm);
        n.major = [];
        break;
      }
      places.set(a, p);
      reserved.push(p.pole);
      if (p.duplicate) reserved.push(p.duplicate.pole);
    }
  }
  for (const n of nodes.values()) {
    if (n.arms.length < 3) continue;
    const main = n.major.map((a) => a.into.id);
    const approaches = n.arms.map((a) => ({
      streetIndex: a.e.streetIndex,
      incoming: a.into.id,
      outgoing: a.out.id,
      outward: a.out.travel,
      main: n.major.includes(a),
    }));
    const movements: Movement[] = [];
    const complex =
      n.major.length === 2 &&
      (dot(n.major[0].out.travel, n.major[1].out.travel) > -0.9998 ||
        n.arms.length > 4 ||
        n.arms.some(
          (a) => !n.major.includes(a) && Math.abs(dot(a.out.travel, n.major[0].out.travel)) > 0.26,
        ));
    const plate: Plate | undefined = complex
      ? {
          code: '8.13',
          arms: approaches.map((a) => ({
            streetIndex: a.streetIndex,
            outward: a.outward,
            main: a.main,
          })),
        }
      : undefined;
    for (const a of n.arms) {
      const major = n.major.includes(a),
        u = a.into.travel;
      const peers = n.arms.filter((b) => b !== a && major === n.major.includes(b));
      for (const b of n.arms) {
        if (a === b) continue;
        const angle = Math.atan2(det(u, b.out.travel), dot(u, b.out.travel));
        const turn = Math.abs(angle) < Math.PI / 8 ? 'through' : angle > 0 ? 'right' : 'left';
        const opposite = peers.filter((h) => dot(u, h.out.travel) > 0.924);
        movements.push({
          from: a.into.id,
          to: b.out.id,
          turn,
          yieldToMain: major ? [] : main,
          yieldToRight: peers
            .filter((h) => !opposite.includes(h) && dot(right(u), h.out.travel) > eps)
            .map((h) => h.into.id),
          yieldToOpposingThroughOrRight: turn === 'left' ? opposite.map((h) => h.into.id) : [],
        });
      }
      const code = major ? '2.1' : main.length ? '2.4' : arrivalWasMain(a) ? '2.2' : null;
      if (!code) continue;
      const p = places.get(a) ?? positions(n, a);
      if (!p) {
        issues.push({ junctionId: n.id, streetIndex: a.e.streetIndex, reason: 'missing-end-priority-space' });
        continue;
      }
      if (!places.has(a)) reserved.push(p.pole);
      const support = 'j' + n.id + '.' + a.into.id,
        { center, pole } = p;
      panel(code, pole, pole, 'roadside', support, a.into, n.id, 'primary', plate);
      if (code !== '2.4') continue;
      if (p.duplicate) {
        const { at, pole, mount } = p.duplicate;
        panel(
          code,
          at,
          pole,
          mount,
          mount === 'overhead' ? support : support + '.duplicate',
          a.into,
          n.id,
          'duplicate',
          plate,
        );
      }
      markings.push({
        id: support + '.line',
        code: '1.13',
        kind: 'yield-line',
        at: center,
        streetIndex: a.e.streetIndex,
        groupIds: [a.into.id],
        ownerId: n.id,
        width: a.e.half - a.e.median / 2,
        polygons: teeth(center, a),
      });
    }
    junctions.push({
      id: n.id,
      at: n.at,
      rule: main.length ? 'priority' : 'equal',
      main,
      approaches,
      movements,
      turningYieldsToPedestrians: true,
    });
  }
  if (access.length) clearPedestrianPassage(signs, streets, access);
  return { signs, markings, junctions, groups, crossings: walks, issues };
}

/** Keep a clear walking line through the corner and preserve the zebra's sign stations. */
function clearPedestrianPassage(signs: TrafficSign[], streets: Street[], access: AccessLink[]) {
  const walks = access.filter(l => l.kind === 'sidewalk' || l.kind === 'foot');
  const poles = new Map(signs.map(s => [s.supportId, s.pole]));
  const available = 0.70;
  for (const sign of signs) {
    if (sign.mount !== 'roadside' || sign.role === 'back') continue;
    const original = sign.pole;
    const nearby = walks.filter(({a, b}) =>
      original.x >= Math.min(a.x, b.x) - 3 && original.x <= Math.max(a.x, b.x) + 3 &&
      original.z >= Math.min(a.z, b.z) - 3 && original.z <= Math.max(a.z, b.z) + 3);
    const clear = (p: P) => nearby.every(l => dist(p, project(p, l.a, l.b)) >= available);
    if (clear(original)) continue;
    const road = streets[sign.streetIndex], u = sign.travel;
    const side = Math.sign(dot(minus(original, road.a), right(u)));
    const neighbours = [...poles.entries()].filter(([id, p]) => id !== sign.supportId && dist(p, original) < 3);
    const offsets = [-0.38, 0.45, 0.85, 1.15];
    const stations = sign.kind === 'pedestrian-crossing' ? [0] : [0, -0.65];
    const candidates = stations.flatMap(along => offsets.map(offset => point(original, u, along, side * offset)));
    for (const p of candidates) {
      if (!clear(p) || neighbours.some(([, q]) => dist(p, q) < 0.9)) continue;
      if (streets.some(s => dist(p, project(p, s.a, s.b)) < s.width / 2 + 0.85)) continue;
      if (access.some(l => l.kind === 'drive' && dist(p, project(p, l.a, l.b)) < (l.widthM ?? 4.5) / 2 + 0.25)) continue;
      poles.set(sign.supportId, p);
      break;
    }
  }
  for (const sign of signs) {
    const pole = poles.get(sign.supportId)!;
    if (sign.mount === 'roadside') sign.at = pole;
    sign.pole = pole;
  }
}
