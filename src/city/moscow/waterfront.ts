// Moscow reference: gradplan.mos.ru, Simonovskaya embankment planning project.
// Cycle signs and markings use GOST R 52289-2019 §§ 5.5.7, 5.5.8, 6.2.18.
// Horizontal layout and grading are procedural design dimensions in metres.
import { dist, mix, project, sidewalkWidth, type P, type Random, type Street } from './geometry.ts';

export interface WaterfrontPoint extends P {
  y: number;
}
export interface WaterfrontStrip {
  id: string;
  from: string;
  to: string;
  points: WaterfrontPoint[]; // Ordered centreline samples, metres, y is the pavement surface.
  widthM: number;
}
export interface WaterfrontRoad extends WaterfrontStrip {
  kind: 'approach' | 'bridge' | 'quay' | 'ramp';
  lanes: number; // Total; on two-way roads, half per direction.
  oneWay: boolean; // For ramps, travel from 'from' towards 'to'.
  centerMark: 'double-solid' | 'broken' | 'none';
  laneMark: 'broken' | 'none';
  deckDepthM: number;
  markingGaps: { fromM: number; toM: number }[]; // Along points, omit lane lines through junctions/crossings.
}
export interface WaterfrontPath extends WaterfrontStrip {
  kind: 'bike' | 'walk';
  twoWay: true;
  deckDepthM?: number; // A separate cycle deck on the western bridge.
  finish?: 'gravel';
}
export interface WaterfrontSurface {
  id: string;
  points: WaterfrontPoint[];
}
export interface WaterfrontBank extends WaterfrontSurface {
  finish: 'grass' | 'granite' | 'revetment' | 'terrace';
  habitat?: 'slope' | 'shelf' | 'ridge' | 'back';
}
export interface WaterfrontCrossing {
  id: string;
  kind: 'bike' | 'walk';
  marking: '1.15' | '1.14.1';
  roadId: string; // city:N refers to streets[N]; path:ID denotes an independent cycle track.
  pathId: string; // ID of the path edge across the carriageway.
  a: WaterfrontPoint; // Kerb to kerb, in path direction.
  b: WaterfrontPoint;
  widthM: number;
  control: 'signals' | 'yield';
  priority?: 'road' | 'path'; // At an unsignalised crossing. Pedestrians have priority on a zebra.
  cutMedian: boolean;
}
export interface WaterfrontSign {
  code: '4.4.1' | '4.4.2';
  at: WaterfrontPoint;
  faceYaw: number; // Sign face normal, from +x towards +z. Approaching rider looks against this.
}
export interface WaterfrontJoin {
  node: string;
  roadId: string;
  streetIndex: number;
  t: number;
  at: WaterfrontPoint;
  mouthWidthM: number;
}
export interface WaterfrontRoute {
  points: { at: WaterfrontPoint; roadId: string }[]; // Repeats start to close the loop.
  lengthM: number;
}
export interface WaterfrontGeography {
  crossingDemand: number; // Macro transport demand, 0..1.
  valleyX: number; // Metres along frontage, or 0..1 as a fraction of map width.
  terraceStart: number; // Distance in metres, or 0..1 as a fraction of map depth.
  wave: number; // Phase of the valley meander, radians.
  jobs?: number;
  homes?: number;
  diagnostics?: boolean;
}
export interface Waterfront {
  variant: 'quay' | 'crossing' | 'interchange';
  roads: WaterfrontRoad[];
  paths: WaterfrontPath[];
  water: WaterfrontSurface;
  banks: WaterfrontBank[]; // Terrain facets and retaining walls.
  quayEdge: WaterfrontPoint[]; // Top of the river wall, including the lower terrace.
  plaza?: WaterfrontSurface;
  crossings: WaterfrontCrossing[];
  signs: WaterfrontSign[];
  cityJoins: WaterfrontJoin[];
  piers: {
    roadId: string;
    kind: 'pier' | 'abutment';
    at: P;
    baseY: number;
    topY: number;
    widthM: number;
    depthM: number;
  }[];
  gradeSeparation?: {
    at: P;
    upperRoadId: string;
    lowerRoadId: string;
    upperY: number;
    lowerY: number;
    clearanceM: number;
  };
  bikeParkAnchor?: WaterfrontPoint;
  bikeParkStreetIndex?: number;
  spawn?: { at: WaterfrontPoint; yaw: number; roadId: string };
  route?: WaterfrontRoute;
  underpassRoute?: WaterfrontRoute;
}

type P3 = WaterfrontPoint;
type Gate = {
  x: number;
  i: number;
  t: number;
  root: number;
  inward: number;
  capacity: number;
  score: number;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: number | undefined, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const pt = (x: number, z: number, y = 0): P3 => ({ x, y, z });
const smooth = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const key = (p: P) => Math.round(p.x * 1000) + ',' + Math.round(p.z * 1000);
const length = (ps: P[]) => ps.slice(1).reduce((sum, p, i) => sum + dist(p, ps[i]), 0);
function samples(m: number, at: (t: number) => P3) {
  const n = Math.max(1, Math.ceil(m / 4));
  return Array.from({ length: n + 1 }, (_, i) => at(i / n));
}
function between(a: P3, b: P3) {
  return samples(dist(a, b), (t) => ({ ...mix(a, b, t), y: a.y + (b.y - a.y) * t }));
}

// Actual inland road arms, orientation and connectivity, independent of edge order.
// A frontage segment without an inland junction can still support a local access.
function frontage(streets: Street[], width: number, height: number, valley: number) {
  const parent: number[] = [],
    nodeIds = new Map<string, number>(),
    arms = new Map<number, { inward: number; capacity: number }>();
  function node(p: P) {
    const k = key(p),
      id = nodeIds.get(k);
    if (id !== undefined) return id;
    const n = parent.length;
    parent.push(n);
    nodeIds.set(k, n);
    return n;
  }
  function root(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  const rim: number[] = [];
  streets.forEach((s, i) => {
    if (
      ![s.a.x, s.a.z, s.b.x, s.b.z, s.width].every(Number.isFinite) ||
      s.width <= 0 ||
      dist(s.a, s.b) < 0.01
    )
      return;
    const a = node(s.a),
      b = node(s.b);
    parent[root(a)] = root(b);
    if (
      Math.max(Math.abs(s.a.z), Math.abs(s.b.z)) < 0.001 &&
      Math.min(s.a.x, s.b.x) >= -0.001 &&
      Math.max(s.a.x, s.b.x) <= width + 0.001
    )
      rim.push(i);
    for (const [p, q, n] of [
      [s.a, s.b, a],
      [s.b, s.a, b],
    ] as const) {
      if (Math.abs(p.z) > 0.001 || q.z <= 1) continue;
      const old = arms.get(n) ?? { inward: 0, capacity: 0 },
        alignment = (q.z - p.z) / dist(p, q);
      old.inward = Math.max(old.inward, alignment);
      old.capacity = Math.max(old.capacity, (alignment * Math.min(s.width, 26)) / 17);
      arms.set(n, old);
    }
  });
  const gates = new Map<string, Gate>();
  for (const i of rim) {
    const s = streets[i],
      d = s.b.x - s.a.x;
    for (const t of [0, 0.5, 1]) {
      const x = s.a.x + t * d;
      if (x < 18 || x > width - 18 || (t === 0.5 && Math.abs(d) < 52)) continue;
      const n = node(t === 1 ? s.b : s.a),
        arm = t === 0.5 ? undefined : arms.get(n);
      const inward = arm?.inward ?? 0,
        capacity = arm?.capacity ?? 0;
      const distancePenalty = Math.abs(x - valley) / Math.max(180, Math.min(width * 0.47, height * 0.68));
      const score = 1.5 * inward + 0.8 * capacity + 0.25 * Math.min(1, s.width / 16) - distancePenalty;
      const g = { x, i, t, root: root(n), inward, capacity, score };
      const k = Math.round(x * 1000) + ':' + g.root;
      if (!gates.has(k) || gates.get(k)!.score < score) gates.set(k, g);
    }
  }
  return { rim, gates: [...gates.values()].sort((a, b) => b.score - a.score || a.x - b.x) };
}

type Arc = { to: string; id: string; ps: P3[]; m: number };
// Diagnostics observe the finished directed graph. Failure to find a circuit is ordinary.
function diagnose(w: Waterfront, streets: Street[]) {
  const graph = new Map<string, Arc[]>(),
    usable = w.roads.filter((r) => r.kind === 'bridge' || r.kind === 'quay');
  function add(from: string, to: string, id: string, ps: P3[], one = false) {
    const m = length(ps);
    if (m < 0.01) return;
    const edge = (a: string, b: string, p: P3[]) => {
      const out = graph.get(a) ?? [];
      out.push({ to: b, id, ps: p, m });
      graph.set(a, out);
    };
    edge(from, to, ps);
    if (!one) edge(to, from, ps.slice().reverse());
  }
  const joins = new Map(w.cityJoins.map((j) => [j.node, 'city@' + key(j.at)]));
  const id = (n: string) => joins.get(n) ?? n;
  for (const r of w.roads) add(id(r.from), id(r.to), r.id, r.points, r.oneWay);
  streets.forEach((s, i) => {
    if (![s.a.x, s.a.z, s.b.x, s.b.z].every(Number.isFinite) || dist(s.a, s.b) < 0.01) return;
    const ts = [0, ...w.cityJoins.filter((j) => j.streetIndex === i).map((j) => j.t), 1].sort(
      (a, b) => a - b,
    );
    for (let j = 1; j < ts.length; j++) {
      const a = { ...mix(s.a, s.b, ts[j - 1]), y: 0 },
        b = { ...mix(s.a, s.b, ts[j]), y: 0 };
      add('city@' + key(a), 'city@' + key(b), 'city:' + i, between(a, b));
    }
  });
  for (const r of usable) {
    if (!w.spawn) {
      const i = Math.floor(r.points.length / 2),
        p = r.points[i],
        next = r.points[Math.min(i + 1, r.points.length - 1)];
      const yaw = Math.atan2(next.z - p.z, next.x - p.x);
      w.spawn = { at: pt(p.x - Math.sin(yaw) * 1.75, p.z + Math.cos(yaw) * 1.75, p.y), yaw, roadId: r.id };
    }
    const start = id(r.to),
      end = id(r.from),
      ds = new Map([[start, 0]]),
      done = new Set<string>(),
      prev = new Map<string, { u: string; a: Arc }>();
    for (;;) {
      let u: string | undefined,
        best = Infinity;
      for (const [k, v] of ds)
        if (!done.has(k) && v < best) {
          best = v;
          u = k;
        }
      if (u === undefined || u === end) break;
      done.add(u);
      for (const a of graph.get(u) ?? []) {
        const m = best + a.m;
        if (a.id !== r.id && m < (ds.get(a.to) ?? Infinity)) {
          ds.set(a.to, m);
          prev.set(a.to, { u, a });
        }
      }
    }
    if (!prev.has(end)) continue;
    const route: Arc[] = [];
    for (let u = end; u !== start; ) {
      const parent = prev.get(u)!;
      route.unshift(parent.a);
      u = parent.u;
    }
    route.unshift({ id: r.id, ps: r.points, to: start, m: length(r.points) });
    const output = {
      points: route.flatMap((a) => a.ps.map((at) => ({ roadId: a.id, at }))),
      lengthM: route.reduce(
        (sum, a) =>
          sum + a.ps.slice(1).reduce((l, p, i) => l + Math.hypot(dist(a.ps[i], p), a.ps[i].y - p.y), 0),
        0,
      ),
    };
    if (!w.route) w.route = output;
    if (
      w.gradeSeparation &&
      [w.gradeSeparation.upperRoadId, w.gradeSeparation.lowerRoadId].every((i) =>
        route.some((a) => a.id === i),
      )
    )
      w.underpassRoute = output;
    if (w.route && (!w.gradeSeparation || w.underpassRoute)) break;
  }
}

/** Absolute pavement elevations in metres; city joins use the datum y=0. No gameplay spawn is selected. */
function build(
  streets: Street[],
  width: number,
  height: number,
  random: Random,
  geo: WaterfrontGeography | undefined,
  cap: number,
): Waterfront {
  if (!(Number.isFinite(width) && Number.isFinite(height) && width >= 60 && height > 0))
    throw new RangeError('Invalid waterfront envelope');
  const axis = finite(geo?.valleyX, width * (0.2 + 0.6 * random())),
    start = Math.abs(finite(geo?.terraceStart, height * (0.2 + 0.28 * random())));
  const valley = clamp(axis >= 0 && axis <= 1 ? axis * width : axis, 0, width);
  const terrace = clamp(start <= 1 ? start * height : start, 0, height * 1.5);
  const phase = finite(geo?.wave, random() * 2 * Math.PI);
  const { rim, gates } = frontage(streets, width, height, valley);
  const primary = gates.find((g) => g.inward > 0.32 && g.x > 38 && g.x < width - 30);
  const group = gates.filter((g) => g.root === (primary ?? gates[0])?.root);
  const inland = group.filter((g) => g.inward > 0.32);
  const population = (v: number | undefined) => {
    const n = Math.max(0, finite(v, 0));
    return n <= 1 ? n : n / (n + 3000);
  };
  const base = clamp(
    finite(geo?.crossingDemand, 0.12 + 0.065 * inland.length + 0.17 * (primary?.capacity ?? 0)),
    0,
    1,
  );
  const demand = clamp(base + 0.09 * population(geo?.jobs) + 0.05 * population(geo?.homes), 0, 1);
  // q is the northward distance in the valley frame. The deformation fades out before the city.
  const quayQ = clamp(125 + 0.3 * terrace + 11 * Math.cos(phase), 112, 260);
  const shoreQ = quayQ + 43,
    farShore = shoreQ + clamp(72 + 0.065 * height + 12 * Math.sin(phase), 70, 150);
  const farQ = farShore + 66,
    farY = 1.4 + Math.min(1.7, terrace / 350);
  const bikeQ = quayQ + 17,
    walkQ = quayQ + 29;
  const bend = (x: number) =>
    17 * Math.sin((x - valley) / Math.max(120, width * 0.17) + phase) +
    10 * Math.cos((x - valley) / 210 - phase);
  const at = (x: number, q: number, y = 0): P3 =>
    pt(x, -q - bend(x) * smooth((q - 20) / Math.max(60, quayQ - 48)), y);
  const crossSpan = (x: number, half: number) => half * Math.hypot(1, bend(x + 0.5) - bend(x - 0.5));
  const along = (x0: number, x1: number, q: number, y = 0) =>
    samples(Math.abs(x1 - x0) * 1.05, (t) => at(x0 + (x1 - x0) * t, q, y));
  const across = (x: number, q0: number, q1: number, h: (q: number) => number = () => 0) =>
    samples(Math.abs(q1 - q0) * 1.5, (t) => {
      const q = q0 + (q1 - q0) * t;
      return at(x, q, h(q));
    });
  const room = (g: Gate) => g.x > 146 && g.x < width - 146 && Math.abs(at(g.x, quayQ).z) > 202;
  const viableHigh = inland.find(
    (g) => room(g) && g.capacity > 0.38 && inland.some((a) => Math.abs(a.x - g.x) > 220),
  );
  const high = cap >= 2 && demand >= 0.73 && viableHigh ? viableHigh : undefined;
  const bridge =
    high ?? (cap >= 1 && demand >= 0.39 && primary && primary.capacity > 0.19 ? primary : undefined);
  const variant = high ? 'interchange' : bridge ? 'crossing' : 'quay';
  const chosen: Gate[] = [];
  if (bridge) chosen.push(bridge);
  const desired = clamp(1 + Math.floor(demand * 2.7) + (width > 1700 && demand > 0.55 ? 1 : 0), 1, 4);
  for (const g of group) {
    if (chosen.length >= desired) break;
    if (chosen.every((c) => Math.abs(c.x - g.x) > (c === high ? 168 : Math.min(245, width * 0.23))))
      chosen.push(g);
  }
  const w: Waterfront = {
    variant,
    roads: [],
    paths: [],
    water: { id: 'river', points: [] },
    banks: [],
    quayEdge: [],
    crossings: [],
    signs: [],
    cityJoins: [],
    piers: [],
  };
  const shoreDepth = (x: number) => 6 * Math.sin(x / 158 + phase);
  const waterY = -3.7;
  const nearLip = (x: number) => shoreQ + shoreDepth(x);
  const farLip = (x: number) => farShore + 0.5 * shoreDepth(x);
  const road = (
    id: string,
    kind: WaterfrontRoad['kind'],
    from: string,
    to: string,
    points: P3[],
    lanes: number,
    depth = 0,
  ) => {
    const r: WaterfrontRoad = {
      id,
      kind,
      from,
      to,
      points,
      lanes,
      oneWay: lanes === 1,
      widthM: lanes === 1 ? 4.6 : lanes * 3.5 + 0.6,
      centerMark: lanes === 1 ? 'none' : lanes >= 4 ? 'double-solid' : 'broken',
      laneMark: lanes >= 4 ? 'broken' : 'none',
      deckDepthM: depth,
      markingGaps: [],
    };
    w.roads.push(r);
    return r;
  };
  type Station = { x: number; node: string };
  const near: Station[] = [],
    nearRoads: WaterfrontRoad[] = [],
    farRoads: WaterfrontRoad[] = [];
  const nearLanes = demand > 0.59 ? 4 : 2,
    bridgeLanes = high || demand > 0.72 ? 4 : 2;
  const markJoin = (g: Gate, r: WaterfrontRoad) =>
    w.cityJoins.push({
      at: r.points[0],
      node: r.from,
      roadId: r.id,
      streetIndex: g.i,
      t: g.t,
      mouthWidthM: r.widthM,
    });
  const elevatedY = 7.6;
  // Keep the walking crossings level at the near landing and lift the central
  // spans above the navigation channel. Ends meet the opposite quay on grade.
  const spanY = (q: number, rise: number) =>
    rise * smooth((q - walkQ - 5) / 58) -
    (rise - farY) * smooth((q - farShore + 3) / (farQ - 17 - farShore + 3));
  const farTop = (q: number) => spanY(q, 3.2);
  const cycleTop = (q: number) => spanY(q, Math.max(farY, 2.85));
  const highY = (q: number) =>
    elevatedY * smooth((q - 10) / (quayQ - 15)) -
    (elevatedY - farY) * smooth((q - shoreQ - 5) / (farQ - shoreQ - 8));
  let main: WaterfrontRoad | undefined;
  for (const [i, g] of chosen.entries()) {
    if (g === high) continue;
    const n = 'quay-j' + i,
      entry = road(
        'access-' + i,
        'approach',
        'city-' + i,
        n,
        across(g.x, 0, quayQ),
        g === bridge ? bridgeLanes : 2,
      );
    near.push({ x: g.x, node: n });
    markJoin(g, entry);
    if (bridge === g)
      main = road(
        'river-bridge',
        'bridge',
        n,
        'far-junction',
        across(g.x, quayQ, farQ, farTop),
        bridgeLanes,
        0.85,
      );
  }
  if (high) {
    const x = high.x,
      merge = quayQ * 0.64;
    const entry = road(
      'high-approach',
      'approach',
      'city-high',
      'ramp-merge',
      across(x, 0, merge, highY),
      4,
      0.72,
    );
    markJoin(high, entry);
    main = road(
      'high-bridge',
      'bridge',
      'ramp-merge',
      'far-junction',
      across(x, merge, farQ, highY),
      4,
      1.15,
    );
    const approachPier = at(x, merge * 0.58);
    w.piers.push({
      at: approachPier,
      roadId: entry.id,
      kind: 'pier',
      baseY: -0.55,
      topY: highY(merge * 0.58) - entry.deckDepthM,
      widthM: 3.1,
      depthM: 1.55,
    });
    const viaductQ = (merge + quayQ) / 2;
    w.piers.push({
      at: at(x, viaductQ), roadId: main.id, kind: 'pier', baseY: -0.6,
      topY: highY(viaductQ) - main.deckDepthM, widthM: 4.8, depthM: 1.85,
    });
    for (const s of [-1, 1]) {
      const clearance = Math.min(
        s < 0 ? x : width - x,
        ...chosen.filter((g) => (g.x - x) * s > 0).map((g) => Math.abs(g.x - x) - 30),
      );
      const reach = clamp(clearance * 0.69 + 7 * Math.sin(phase + s), 91, s < 0 ? 118 : 135);
      const foot = x + s * reach,
        node = s < 0 ? 'off-foot' : 'on-foot';
      near.push({ x: foot, node });
      const start = at(x, merge),
        end = at(foot, quayQ),
        c = at(x, merge - Math.min(104, quayQ * 0.44)),
        d = at(foot, quayQ - Math.min(93, reach * 0.74));
      const curve = samples(3 * Math.max(dist(start, c), dist(c, d), dist(d, end)), (t) => {
        const p = mix(mix(mix(start, c, t), mix(c, d, t), t), mix(mix(c, d, t), mix(d, end, t), t), t);
        // Recover q on the neighbouring mainline so overlapping ribbons share their crown elevation.
        let lo = 0,
          hi = quayQ + 20;
        for (let i = 0; i < 17; i++) {
          const m = (lo + hi) / 2;
          if (at(x, m).z > p.z) lo = m;
          else hi = m;
        }
        return { ...p, y: highY((lo + hi) / 2) * (1 - smooth((t - 0.22) / 0.63)) };
      });
      curve[0] = at(x, merge, highY(merge));
      curve[curve.length - 1] = end;
      road(
        s < 0 ? 'bridge-exit' : 'quay-ramp',
        'ramp',
        s < 0 ? 'ramp-merge' : node,
        s < 0 ? node : 'ramp-merge',
        s < 0 ? curve : curve.reverse(),
        1,
        0.63,
      );
    }
  }
  if (near.length) {
    const min = Math.min(...near.map((n) => n.x)),
      max = Math.max(...near.map((n) => n.x));
    near.push(
      { x: Math.max(6, min - clamp(64 + demand * 120, 60, 160)), node: 'quay-west' },
      { x: Math.min(width - 6, max + clamp(76 + demand * 140, 70, 200)), node: 'quay-east' },
    );
    near.sort((a, b) => a.x - b.x);
    for (let i = 1; i < near.length; i++) {
      const a = near[i - 1],
        b = near[i];
      nearRoads.push(road('near-quay-' + i, 'quay', a.node, b.node, along(a.x, b.x, quayQ), nearLanes));
    }
  }
  const over = (rs: WaterfrontRoad[], x: number) =>
    rs.find((r) => x > r.points[0].x + 0.1 && x < r.points[r.points.length - 1].x - 0.1);
  if (bridge && main) {
    const x = bridge.x;
    if (high) {
      const lower = over(nearRoads, x)!;
      w.gradeSeparation = {
        at: at(x, quayQ),
        upperRoadId: main.id,
        lowerRoadId: lower.id,
        upperY: highY(quayQ),
        lowerY: 0,
        clearanceM: highY(quayQ) - main.deckDepthM,
      };
    }
    for (const [i, a, b, from, to] of [
      [0, 0, x, 'far-west', 'far-junction'],
      [1, x, width, 'far-junction', 'far-east'],
    ] as const) {
      farRoads.push(road('far-quay-' + i, 'quay', from, to, along(a, b, farQ, farY), demand > 0.65 ? 4 : 2));
    }
    const roadY = high ? highY : farTop;
    for (const q of [nearLip(x) + 17, farLip(x) - 16]) {
      const p = at(x, q);
      w.piers.push({
        at: p,
        roadId: main.id,
        kind: 'pier',
        baseY: -6.4,
        topY: roadY(q) - main.deckDepthM,
        widthM: main.widthM * 0.58,
        depthM: 1.65,
      });
    }
    for (const q of [...(high ? [] : [nearLip(x) - 3]), farLip(x) + 14]) {
      w.piers.push({
        at: at(x, q), roadId: main.id, kind: 'abutment', baseY: waterY - 0.4,
        topY: roadY(q) - main.deckDepthM, widthM: main.widthM + 0.45, depthM: 3.2,
      });
    }
  }
  const path = (
    id: string,
    kind: 'bike' | 'walk',
    from: string,
    to: string,
    points: P3[],
    widthM: number,
    deckDepthM?: number,
  ) => {
    const p: WaterfrontPath = {
      id,
      kind,
      from,
      to,
      points,
      widthM,
      twoWay: true,
      ...(deckDepthM ? { deckDepthM } : {}),
    };
    w.paths.push(p);
    return p;
  };
  const cw = 3.5,
    sw = 4.2;
  function sign(code: WaterfrontSign['code'], p: P3, h: number) {
    const v = cw / 2 + 0.6;
    w.signs.push({ code, at: pt(p.x - v * Math.sin(h), p.z + v * Math.cos(h), p.y), faceYaw: h + Math.PI });
  }
  function signedEnd(p: P3, h: number) {
    sign('4.4.1', p, h);
    sign('4.4.2', p, h + Math.PI);
  }
  function crossAt(id: string, kind: 'bike' | 'walk', r: string, a: P3, b: P3, median = false) {
    const size = kind === 'bike' ? cw : sw;
    const p = path(id + '-cross', kind, id + '-a', id + '-b', between(a, b), size);
    const signal = !r.startsWith('path:') && (demand > 0.63 || median || dist(a, b) >= 13);
    w.crossings.push({
      id,
      kind,
      marking: kind === 'bike' ? '1.15' : '1.14.1',
      roadId: r,
      pathId: p.id,
      a,
      b,
      widthM: size,
      control: signal ? 'signals' : 'yield',
      ...(!signal ? { priority: kind === 'walk' ? ('path' as const) : ('road' as const) } : {}),
      cutMedian: median,
    });
    if (kind === 'bike') {
      const h = Math.atan2(b.z - a.z, b.x - a.x);
      if (!r.startsWith('city:')) sign('4.4.1', b, h);
      sign('4.4.1', a, h + Math.PI);
    }
  }
  const excluded = chosen.map((g) => ({ x: g.x, r: g === high ? 143 : 27 }));
  function frontagePath(target: number, reserved: { x: number; r: number }[]) {
    let best: { x: number; i: number } | undefined;
    for (const i of rim) {
      const s = streets[i],
        margin = Math.max(31, 1.5 * s.width);
      const lo = Math.min(s.a.x, s.b.x) + margin,
        hi = Math.max(s.a.x, s.b.x) - margin;
      if (lo > hi) continue;
      for (const x of [
        clamp(target, lo, hi),
        (lo + hi) / 2,
        lo,
        hi,
        ...reserved.flatMap((o) => [o.x - o.r - 1, o.x + o.r + 1]),
      ]) {
        if (x < lo || x > hi || reserved.some((o) => Math.abs(o.x - x) <= o.r) ||
            near.some((n) => Math.abs(x - n.x) < 18)) continue;
        if (!best || Math.abs(target - x) < Math.abs(target - best.x)) best = { x, i };
      }
    }
    return best;
  }
  const park = frontagePath(valley, excluded);
  const walkEntry = frontagePath(park ? park.x + 17 : valley,
    park ? [...excluded, { x: park.x, r: 12 }] : excluded);
  const edgeL = 4,
    edgeR = width - 4,
    deckX = bridge ? bridge.x - 18 : undefined,
    walkDeckX = deckX === undefined ? undefined : deckX - 4.1;

  // Keep the river's original sampling and outline. The lower terrace follows
  // a free reach of the near wall, with level connections at both ends.
  const count = Math.ceil(width / 18);
  const xs = Array.from({ length: count + 1 }, (_, i) => (width * i) / count);
  const terraceHalf = 60;
  const reservedTerrace = [bridge?.x, walkDeckX].filter((x): x is number => x !== undefined);
  const center = xs
    .filter((x) => x > terraceHalf + 18 && x < width - terraceHalf - 18 &&
      reservedTerrace.every((p) => Math.abs(p - x) > terraceHalf + 18) &&
      xs.filter((p) => Math.abs(p - x) < terraceHalf + 16).every((p) => nearLip(p) - walkQ >= 12))
    .sort((a, b) => Math.abs(a - (walkEntry?.x ?? valley)) - Math.abs(b - (walkEntry?.x ?? valley)))[0];
  const terraceHeight = (x: number) => center === undefined ? 0
    : -2.05 * smooth((terraceHalf - Math.abs(x - center)) / 41);
  // A low alluvial ridge rises behind the flat river path. It runs out around
  // the existing landings and stays short of the road, cycle track and promenade.
  const ridgeHeight = (x: number) => {
    const relief = 0.30 + 0.70 * smooth((1 + Math.sin(x / 113 + phase)) / 2);
    const meander = 0.66 + 0.34 * Math.cos((x - valley) / 81 - phase);
    const landing = walkDeckX === undefined ? 1 : smooth((Math.abs(x - (walkDeckX - 11)) - 33) / 31);
    return (0.85 + 3.6 * relief * meander) * landing;
  };
  const rows = xs.map((x) => {
    const lip = nearLip(x), far = farLip(x), low = terraceHeight(x);
    const slope = 12 + 6 * (0.5 + 0.5 * Math.sin(x / 177 + phase));
    return [
      at(x, 0, -0.1),
      at(x, lip - 7.5, -0.1),
      at(x, lip - 4.4, low - 0.1),
      at(x, lip, low - 0.1),
      at(x, lip, waterY),
      at(x, far, waterY),
      at(x, far + 3.8, waterY + 1.05),
      at(x, far + slope * 0.55, -0.45),
      at(x, far + slope, farY - 0.1),
      at(x, farShore + 31, farY - 0.1),
      at(x, farShore + 40 + 1.6 * Math.sin(x / 139 + phase), farY - 0.1 + ridgeHeight(x)),
      at(x, farQ - 13, farY - 0.1),
      at(x, farQ + 36, farY - 0.1),
    ];
  });
  w.quayEdge = rows.map((r) => r[3]);
  w.water.points = [...rows.map((r) => r[5]), ...rows.slice().reverse().map((r) => r[4])];
  const habitats: Partial<Record<number, WaterfrontBank['habitat']>> = {
    7: 'slope', 8: 'shelf', 9: 'ridge', 10: 'ridge', 11: 'back',
  };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const lowered = Math.min(a[3].y, b[3].y) < -0.13;
    const finishes = ['grass', lowered ? 'granite' : 'grass', 'terrace',
      'granite', null, 'revetment', 'revetment', 'grass', 'grass', 'grass', 'grass', 'grass'] as const;
    finishes.forEach((finish, k) => {
      if (finish) w.banks.push({
        id: 'bank-' + k + '-' + i, finish, points: [a[k + 1], b[k + 1], b[k], a[k]], habitat: habitats[k],
      });
    });
  }
  // Interpolate the actual bank facets, including their heights, for the ramp.
  const lower = (x: number) => {
    const i = Math.min(count - 1, Math.floor(x * count / width));
    const a = rows[i][3], b = rows[i + 1][3], t = (x - a.x) / (b.x - a.x);
    const p = mix(a, b, t);
    return { x: p.x, z: p.z + 2.2, y: a.y + (b.y - a.y) * t + 0.10 };
  };
  const terraceEnds = center === undefined ? [] : [center - terraceHalf, center + terraceHalf];
  function promenade(kind: 'bike' | 'walk', q: number) {
    const size = kind === 'bike' ? cw : sw,
      st: Station[] = [
        { x: edgeL, node: kind + '-west' },
        { x: edgeR, node: kind + '-east' },
      ];
    const breaks = new Set<string>();
    function interrupt(x: number, m: number, id: string, ref: string) {
      const a = { x: x - m, node: id + '-a' },
        b = { x: x + m, node: id + '-b' };
      st.push(a, b);
      breaks.add(a.node);
      crossAt(id, kind, ref, at(a.x, q), at(b.x, q));
    }
    if (bridge && main && !high) interrupt(bridge.x, main.widthM / 2, kind + '-bridge', main.id);
    if (deckX !== undefined) {
      if (kind === 'bike') st.push({ x: deckX, node: 'bike-deck-origin' });
      else interrupt(deckX, cw / 2, 'walk-deck', 'path:bike-landing');
    }
    if (park && kind === 'bike') st.push({ x: park.x, node: 'bike-park-turn' });
    if (kind === 'walk') {
      if (walkEntry) st.push({ x: walkEntry.x, node: 'city-walk-turn' });
      if (walkDeckX !== undefined) st.push({ x: walkDeckX, node: 'walk-deck-origin' });
      terraceEnds.forEach((x, i) => st.push({ x, node: 'terrace-turn-' + i }));
    }
    st.sort((a, b) => a.x - b.x);
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1],
        b = st[i];
      if (!breaks.has(a.node)) path(kind + '-bank-' + i, kind, a.node, b.node, along(a.x, b.x, q), size);
    }
    if (kind === 'bike')
      for (const [x, dir] of [
        [edgeL, 1],
        [edgeR, -1],
      ]) {
        const p = at(x, q),
          d = at(x + dir, q);
        signedEnd(p, Math.atan2(d.z - p.z, d.x - p.x));
      }
  }
  promenade('bike', bikeQ);
  promenade('walk', walkQ);
  if (terraceEnds.length) {
    const [a, b] = terraceEnds;
    path('walk-lower-terrace', 'walk', 'terrace-0', 'terrace-1',
      [a, ...xs.filter((x) => x > a && x < b), b].map(lower), 2.5);
    terraceEnds.forEach((x, i) => path('walk-terrace-access-' + i, 'walk',
      'terrace-turn-' + i, 'terrace-' + i, between(at(x, walkQ), lower(x)), 2.5));
  }
  if (park) {
    const { x, i } = park,
      s = streets[i],
      half = s.width / 2;
    const ca = at(x, half),
      cb = at(x, -half),
      anchor = at(x, -half - sidewalkWidth(half) / 2);
    w.bikeParkAnchor = anchor;
    w.bikeParkStreetIndex = i;
    const r = over(nearRoads, x);
    if (r) {
      const delta = crossSpan(x, r.widthM / 2),
        qa = at(x, quayQ + delta),
        qb = at(x, quayQ - delta);
      path('bike-approach', 'bike', 'bike-park-turn', 'cycle-quay-a', between(at(x, bikeQ), qa), cw);
      crossAt('cycle-quay', 'bike', r.id, qa, qb);
      path('bike-to-city', 'bike', 'cycle-quay-b', 'cycle-city-a', between(qb, ca), cw);
    } else path('bike-to-city', 'bike', 'bike-park-turn', 'cycle-city-a', between(at(x, bikeQ), ca), cw);
    crossAt('cycle-city', 'bike', 'city:' + i, ca, cb, s.width >= 14);
    path('bike-park', 'bike', 'cycle-city-b', 'park-anchor', between(cb, anchor), cw);
    signedEnd(anchor, -Math.PI / 2);
  }
  if (walkEntry) {
    const { x, i } = walkEntry, street = streets[i], half = street.width / 2;
    const a = at(x, half), b = at(x, -half);
    crossAt('walk-city', 'walk', 'city:' + i, a, b, street.width >= 14);
    path('walk-city-sidewalk', 'walk', 'walk-city-b', 'city-sidewalk',
      between(b, at(x, -half - sidewalkWidth(half) / 2)), sw);
    const bike = w.paths.find((p) => p.id.startsWith('bike-bank-') &&
      p.points[0].x < x && p.points.at(-1)!.x > x)!;
    const bikeHalf = crossSpan(x, bike.widthM / 2);
    crossAt('walk-cycle-track', 'walk', 'path:' + bike.id,
      at(x, bikeQ - bikeHalf), at(x, bikeQ + bikeHalf));
    const quay = over(nearRoads, x);
    if (quay) {
      const d = crossSpan(x, quay.widthM / 2);
      crossAt('walk-quay', 'walk', quay.id, at(x, quayQ - d), at(x, quayQ + d), quay.lanes > 2);
      path('walk-quay-link', 'walk', 'walk-quay-b', 'walk-cycle-track-a',
        across(x, quayQ + d, bikeQ - bikeHalf), sw);
    }
    path('walk-to-city', 'walk', 'walk-city-a', quay ? 'walk-quay-a' : 'walk-cycle-track-a',
      across(x, half, quay ? quayQ - crossSpan(x, quay.widthM / 2) : bikeQ - bikeHalf), sw);
    path('walk-to-water', 'walk', 'walk-cycle-track-b', 'city-walk-turn',
      across(x, bikeQ + bikeHalf, walkQ), sw);
    const plazaQ = quayQ * 0.58;
    if (demand > 0.4 && park && Math.abs(park.x - x) > 15 &&
        chosen.every((g) => Math.abs(g.x - x) > (g === high ? 151 : 36))) {
      w.plaza = {
        id: 'civic-terrace',
        points: [at(x - 9, plazaQ + 12, 0.014), at(x + 9, plazaQ + 12, 0.014),
          at(x + 9, plazaQ - 11, 0.014), at(x - 9, plazaQ - 11, 0.014)],
      };
    }
  }
  if (main && deckX !== undefined) {
    const x = deckX,
      farRoad = over(farRoads, x)!,
      half = crossSpan(x, farRoad.widthM / 2),
      upperQ = farQ + 15;
    path('bike-landing', 'bike', 'bike-deck-origin', 'bike-deck-south', across(x, bikeQ, walkQ + 5), cw);
    path(
      'cycle-deck',
      'bike',
      'bike-deck-south',
      'far-cycle-a',
      across(x, walkQ + 5, farQ - half, cycleTop),
      cw,
      0.55,
    );
    crossAt('far-cycle', 'bike', farRoad.id, at(x, farQ - half, farY), at(x, farQ + half, farY));
    path(
      'bike-far-landing',
      'bike',
      'far-cycle-b',
      'far-cycle-junction',
      across(x, farQ + half, upperQ, () => farY),
      cw,
    );
    for (const [i, a, b, n, m] of [
      [0, edgeL, x, 'far-cycle-west', 'far-cycle-junction'],
      [1, x, edgeR, 'far-cycle-junction', 'far-cycle-east'],
    ] as const)
      path('far-bike-' + i, 'bike', n, m, along(a, b, upperQ, farY), cw);
    const wx = walkDeckX!;
    const walkHalf = crossSpan(wx, farRoad.widthM / 2),
      trackHalf = crossSpan(wx, cw / 2),
      walkQFar = farQ + 25,
      walkDeckWidth = 3.2;
    path('walk-bridge-landing', 'walk', 'walk-deck-origin', 'walk-deck-south',
      across(wx, walkQ, walkQ + 5), walkDeckWidth);
    path('walk-bridge', 'walk', 'walk-deck-south', 'far-walk-road-a',
      across(wx, walkQ + 5, farQ - walkHalf, cycleTop), walkDeckWidth, 0.55);
    crossAt('far-walk-road', 'walk', farRoad.id, at(wx, farQ - walkHalf, farY), at(wx, farQ + walkHalf, farY));
    if (wx > 56) {
      // Branch off at the water-side landing, on the side away from the cycle
      // deck. The flat trail meanders on the shelf above the strengthened bank.
      const startQ = farQ - walkHalf;
      const trailQ = (v: number) => farShore + 26.2 + 2.55 * Math.sin(v / 49 + phase) +
        0.65 * Math.sin(v / 23 - phase);
      const turnX = wx - 25;
      const approach = samples(58, (t) => {
        const u = wx - (wx - turnX) * t;
        const q = startQ + (trailQ(u) - startQ) * (1 - (1 - t) ** 2);
        return at(u, q, farY);
      });
      const endX = Math.max(12, turnX - (300 + 105 * (1 + Math.sin(phase))));
      path('walk-far-bank-access', 'walk', 'far-walk-road-a', 'far-bank-turn', approach, 3.2).finish = 'gravel';
      path('walk-far-bank-trail', 'walk', 'far-bank-turn', 'far-bank-view',
        samples(turnX - endX, (t) => {
          const x = turnX + (endX - turnX) * t;
          return at(x, trailQ(x), farY);
        }), 2.8).finish = 'gravel';
    }
    path('far-walk-landing', 'walk', 'far-walk-road-b', 'far-walk-bike-a',
      across(wx, farQ + walkHalf, upperQ - trackHalf, () => farY), sw);
    crossAt('far-walk-bike', 'walk', 'path:far-bike-0',
      at(wx, upperQ - trackHalf, farY), at(wx, upperQ + trackHalf, farY));
    path('far-walk-link', 'walk', 'far-walk-bike-b', 'far-walk-junction',
      across(wx, upperQ + trackHalf, walkQFar, () => farY), sw);
    path('far-walk-west', 'walk', 'far-walk-west', 'far-walk-junction',
      along(edgeL, wx, walkQFar, farY), sw);
    path('far-walk-east', 'walk', 'far-walk-junction', 'far-walk-east',
      along(wx, edgeR, walkQFar, farY), sw);
    for (const [x0, dir] of [
      [edgeL, 1],
      [edgeR, -1],
    ]) {
      const p = at(x0, upperQ, farY),
        q = at(x0 + dir, upperQ, farY);
      signedEnd(p, Math.atan2(q.z - p.z, q.x - p.x));
    }
    // Both light decks share crossheads. Their river piers line up with the
    // road crossing, leaving the same uninterrupted navigation opening.
    for (const q of [nearLip(bridge!.x) + 17, farLip(bridge!.x) - 16])
      w.piers.push({
        roadId: 'path:cycle-deck', kind: 'pier', at: at((x + wx) / 2, q),
        baseY: -6.4, topY: cycleTop(q) - 0.55, widthM: 4.65, depthM: 1.35,
      });
    for (const q of [nearLip(x) - 3, farLip(x) + 14])
      w.piers.push({
        roadId: 'path:cycle-deck', kind: 'abutment', at: at((x + wx) / 2, q),
        baseY: waterY - 0.4, topY: cycleTop(q) - 0.55, widthM: 7.7, depthM: 2.45,
      });
  }
  const degrees = new Map<string, number>();
  for (const r of w.roads) for (const n of [r.from, r.to]) degrees.set(n, (degrees.get(n) ?? 0) + 1);
  for (const r of w.roads) {
    const L = length(r.points),
      cuts = w.crossings.filter((c) => c.roadId === r.id);
    const gaps = r.markingGaps;
    if ((degrees.get(r.from) ?? 0) > 2 || w.cityJoins.some((j) => j.node === r.from))
      gaps.push({ fromM: 0, toM: Math.min(8, L) });
    if ((degrees.get(r.to) ?? 0) > 2 || w.cityJoins.some((j) => j.node === r.to))
      gaps.push({ fromM: Math.max(0, L - 8), toM: L });
    for (const c of cuts) {
      let best = Infinity,
        atM = 0,
        s = 0;
      const mid = mix(c.a, c.b, 0.5);
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1],
          b = r.points[i],
          p = project(mid, a, b),
          d = dist(p, mid);
        if (d < best) {
          best = d;
          atM = s + dist(a, p);
        }
        s += dist(a, b);
      }
      gaps.push({ fromM: Math.max(0, atM - c.widthM / 2 - 1), toM: Math.min(L, atM + c.widthM / 2 + 1) });
    }
    gaps.sort((a, b) => a.fromM - b.fromM);
  }
  return w;
}
function valid(w: Waterfront, streets: Street[], width: number): boolean {
  const pos = (p: P3) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
  const near = (a: P3, b: P3) => dist(a, b) < 0.012 && Math.abs(a.y - b.y) < 0.012;
  const refs = new Map<string, WaterfrontStrip>(),
    nodes = new Map<string, P3>();
  for (const s of [...w.roads, ...w.paths]) {
    if (
      refs.has(s.id) ||
      s.points.length < 2 ||
      s.widthM <= 0 ||
      s.points.some((p) => !pos(p) || p.x < -0.01 || p.x > width + 0.01)
    )
      return false;
    refs.set(s.id, s);
    for (let i = 1; i < s.points.length; i++) {
      const a = s.points[i - 1],
        b = s.points[i],
        d = dist(a, b);
      if (d < 1e-6 || Math.abs(a.y - b.y) > 0.085 * d + 0.001) return false;
    }
    for (const [n, p] of [
      [s.from, s.points[0]],
      [s.to, s.points[s.points.length - 1]],
    ] as const) {
      const o = nodes.get(n);
      if (o && !near(o, p)) return false;
      nodes.set(n, p);
    }
  }
  for (const j of w.cityJoins) {
    const r = refs.get(j.roadId),
      s = streets[j.streetIndex],
      p = nodes.get(j.node);
    if (
      !r ||
      !s ||
      !p ||
      j.t < 0 ||
      j.t > 1 ||
      !near(p, j.at) ||
      dist(j.at, mix(s.a, s.b, j.t)) > 0.012 ||
      (r.from !== j.node && r.to !== j.node)
    )
      return false;
  }
  function surface(id: string): P3[] | undefined {
    if (id.startsWith('city:')) {
      const s = streets[Number(id.slice(5))];
      return s
        ? [
            { ...s.a, y: 0 },
            { ...s.b, y: 0 },
          ]
        : undefined;
    }
    const bs = id.startsWith('path:') ? w.paths : w.roads;
    return bs.find((s) => s.id === (id.startsWith('path:') ? id.slice(5) : id))?.points;
  }
  function hits(p: P3, ps: P3[], tolerance: number) {
    return ps.slice(1).some((b, i) => {
      const a = ps[i],
        foot = project(p, a, b),
        d = dist(a, b);
      return (
        d > 0 && dist(p, foot) < tolerance && Math.abs(p.y - a.y - ((b.y - a.y) * dist(a, foot)) / d) < 0.04
      );
    });
  }
  for (const c of w.crossings) {
    const p = w.paths.find((p) => p.id === c.pathId),
      rs = surface(c.roadId);
    if (
      !p ||
      p.kind !== c.kind ||
      !rs ||
      !near(c.a, p.points[0]) ||
      !near(c.b, p.points[p.points.length - 1]) ||
      !hits({ ...mix(c.a, c.b, 0.5), y: (c.a.y + c.b.y) / 2 }, rs, 0.09)
    )
      return false;
  }
  const split = w.gradeSeparation;
  if (split) {
    const u = surface(split.upperRoadId),
      l = surface(split.lowerRoadId);
    if (
      !u ||
      !l ||
      split.clearanceM < 5 ||
      !hits({ ...split.at, y: split.upperY }, u, 0.03) ||
      !hits({ ...split.at, y: split.lowerY }, l, 0.03)
    )
      return false;
  }
  if (
    w.bikeParkAnchor &&
    (!nodes.has('park-anchor') ||
      !near(nodes.get('park-anchor')!, w.bikeParkAnchor) ||
      !streets[w.bikeParkStreetIndex!])
  )
    return false;
  return (
    w.piers.every((p) => surface(p.roadId) && p.topY > p.baseY) &&
    w.signs.every((s) => pos(s.at) && Number.isFinite(s.faceYaw))
  );
}
export function waterfront(
  streets: Street[],
  width: number,
  height: number,
  random: Random,
  geo?: WaterfrontGeography,
): Waterfront {
  // All alternatives use the same valley and demand. A downgrade never moves the river.
  const draws = [random(), random(), random()];
  for (const cap of [2, 1, 0]) {
    let n = 0;
    const w = build(streets, width, height, () => draws[n++], geo, cap);
    if (valid(w, streets, width)) {
      if (geo?.diagnostics) diagnose(w, streets);
      return w;
    }
  }
  // An unusable street network can still front a river and two public paths.
  let n = 0;
  return build([], width, height, () => draws[n++], geo, 0);
}
