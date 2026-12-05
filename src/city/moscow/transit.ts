import {
  center,
  cross,
  dist,
  inside,
  mix,
  project,
  type Block,
  type P,
  type Random,
  type Street,
} from './geometry.ts';
import type { Link } from './access.ts';
import {
  busBerths, type BusBerth, type BusPlatform, type BusPlatformContext, type BusSidewalk,
} from './bus-platforms.ts';
import { junctionLimits } from './street-surface.ts';
import { isShoreWalkLink, shoreWalkAnchor, type ShoreWalkLink, type ShoreWalkPoint, type WalkPoint } from './shore-routing.ts';

export type TransitMode = 'bus' | 'metro';
export type Direction = 1 | -1;
export interface TransitDemand {
  homes: number;
  jobs: number;
  visits: number;
}
export interface TransitPlace {
  id: string;
  name: string;
  kind: TransitMode;
  at: P;
  lineId: string;
  /** Metres along the line axis and index of its segment. */
  chainageM: number;
  segment: number;
}
export interface TransitLine {
  id: string;
  name: string;
  code: string;
  color: string;
  kind: TransitMode;
  polyline: P[];
  streetIndices: number[];
  placeIds: string[];
  continuesBeyond: [boolean, boolean];
  headwaySeconds: number;
  speedMps: number;
}
export interface TransitBlueprint {
  lines: TransitLine[];
  places: TransitPlace[];
  streets: Street[];
  blockIds: number[];
  transfers: { a: string; b: string; distanceM: number }[];
  /** Pre-development straight-line proximity for land-use feedback. */
  catchments: {
    blockId: number;
    metroId: string | null;
    metroDistanceM: number | null;
    busId: string | null;
    busDistanceM: number | null;
  }[];
}
export interface TransitPortal {
  id: string;
  siteId: string;
  kind: 'bus-stop' | 'metro-entrance';
  name: string;
  at: P;
  heading: P;
  blockIndex: number;
  blockId: number;
  placeId: string;
  lineId: string;
  direction: Direction | 0;
  platform?: BusPlatform;
}
export interface TransitCall {
  placeId: string;
  at: P;
  portalIds: string[];
  chainageM: number;
}
export interface TransitRun {
  id: string;
  lineId: string;
  direction: Direction;
  polyline: P[];
  calls: TransitCall[];
}
export interface TransitTransfer {
  a: string;
  b: string;
  distanceM: number;
  paths: {
    fromPortalId: string;
    toPortalId: string;
    distanceM: number;
    walkSeconds: number;
    polyline: P[];
  }[];
}
export interface ConnectedTransit extends TransitBlueprint {
  /** Short pedestrian interchanges available when attached, with reversible paths between surface portals. */
  transfers: TransitTransfer[];
  transferCandidates: TransitBlueprint['transfers'];
  portals: TransitPortal[];
  runs: TransitRun[];
  issues: {
    placeId: string;
    lineId: string;
    name: string;
    reason: 'no-boarding-area' | 'unpaired-platform' | 'insufficient-service' | 'missing-entrance';
    direction: Direction | 0;
  }[];
}
export interface JourneyLeg {
  kind: 'walk' | 'board' | 'ride' | 'alight';
  from: WalkPoint;
  to: WalkPoint;
  polyline: WalkPoint[];
  seconds: number;
  distanceM: number;
  mode?: TransitMode;
  lineId?: string;
  direction?: Direction;
  fromPlaceId?: string;
  toPlaceId?: string;
  portalId?: string;
  waitSeconds?: number;
  transferSeconds?: number;
}
export interface TransitJourney {
  from: WalkPoint;
  to: WalkPoint;
  seconds: number;
  distanceM: number;
  walkM: number;
  waitSeconds: number;
  transfers: number;
  legs: JourneyLeg[];
}
export const transitSources = {
  spacing: 'https://protect.gost.ru/sp/details/f6917ab4-63d8-4ecb-9794-0b4990ba3b99', // SP 42.13330.2026 §8.85
  bus: 'https://transport.mos.ru/transport/marshruty/magistral/new_route_numbers',
  busPlatforms: 'https://base.garant.ru/72167138/', // SP 396.1325800.2018 §§ 6.9–6.11, 6.22
  // Opposite platforms on Nezhinskaya Street (Hospital No. 1), one-way loops 310 and 551k.
  directionalRoutes: 'https://transport.mos.ru/transport/marshruty/new_route',
  movedBeyondJunction: 'https://transport.mos.ru/mostrans/all_news/115470', // Boris Galushkina Street, routes 33 and n6
  metro: 'https://www.mosmetro.ru/news/details/9841',
} as const;
// Daytime design assumptions. Effective speeds include normal intermediate stops.
// Expected wait = half a regular headway for an unscheduled passenger.
export const journeyAssumptions = {
  walkMps: 1.35,
  transferSeconds: 35,
  metroAccessSeconds: 50,
  busBoardSeconds: 4,
};

const EPS = 1e-5;
const key = (p: P) => Math.round(p.x / EPS) + ',' + Math.round(p.z / EPS);
const heading = (a: P, b: P): P => {
  const d = dist(a, b) || 1;
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d };
};
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const offset = (p: P, u: P, s: number, r = 0): P => ({
  x: p.x + u.x * s - u.z * r,
  z: p.z + u.z * s + u.x * r,
});
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function chainage(shape: P[]) {
  const result = [0];
  for (let i = 1; i < shape.length; i++) result.push(result[i - 1] + dist(shape[i - 1], shape[i]));
  return result;
}
function append(shape: P[], p: P) {
  if (!shape.length || dist(shape[shape.length - 1], p) > EPS) shape.push(p);
}

class Queue<T> {
  private heap: { id: T; cost: number }[] = [];
  push(id: T, cost: number) {
    const it = { id, cost };
    let i = this.heap.length;
    this.heap.push(it);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.heap[parent].cost <= cost) break;
      this.heap[i] = this.heap[parent];
      i = parent;
    }
    this.heap[i] = it;
  }
  pop() {
    const first = this.heap[0];
    if (!first) return;
    const tail = this.heap.pop()!;
    if (this.heap.length) {
      let i = 0;
      while (i * 2 + 1 < this.heap.length) {
        let c = i * 2 + 1;
        if (c + 1 < this.heap.length && this.heap[c + 1].cost < this.heap[c].cost) c++;
        if (this.heap[c].cost >= tail.cost) break;
        this.heap[i] = this.heap[c];
        i = c;
      }
      this.heap[i] = tail;
    }
    return first;
  }
}
interface RoadArc {
  to: number;
  street: number;
  length: number;
  interior: boolean;
}
interface Hub {
  at: P;
  arcs: RoadArc[];
  homes: number;
  jobs: number;
  visits: number;
  score: number;
}
function streetGraph(streets: Street[], blocks: Block[]) {
  const nodes: Hub[] = [],
    ids = new Map<string, number>();
  function node(at: P) {
    const k = key(at);
    let id = ids.get(k);
    if (id !== undefined) return id;
    id = nodes.length;
    ids.set(k, id);
    nodes.push({ at, arcs: [], homes: 0, jobs: 0, visits: 0, score: 0 });
    return id;
  }
  // The city supplies at-grade, noded street segments. Also accept unsplit T/X geometries.
  const cuts = streets.map((s) => [s.a, s.b]);
  for (let i = 0; i < streets.length; i++)
    for (let j = 0; j < i; j++) {
      const a = streets[i],
        b = streets[j],
        c = cross(a.a, a.b, b.a),
        d = cross(a.a, a.b, b.b);
      if (Math.abs(c - d) < 1e-8) continue;
      const f = c / (c - d);
      if (f < -1e-9 || f > 1 + 1e-9) continue;
      const p = mix(b.a, b.b, clamp(f, 0, 1));
      if (dist(p, project(p, a.a, a.b)) > EPS) continue;
      cuts[i].push(p);
      cuts[j].push(p);
    }
  streets.forEach((s, i) => {
    const points = cuts[i].sort((a, b) => dist(s.a, a) - dist(s.a, b));
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1],
        b = points[k],
        length = dist(a, b);
      if (length < 0.01) continue;
      const u = heading(a, b),
        mid = mix(a, b, 0.5);
      const interior =
        !blocks.length ||
        [-1, 1].every((side) =>
          blocks.some((bl) => inside(offset(mid, u, 0, side * (s.width / 2 + 1.4)), bl.poly)),
        );
      const from = node(a),
        to = node(b);
      nodes[from].arcs.push({ to, street: i, length, interior });
      nodes[to].arcs.push({ to: from, street: i, length, interior });
    }
  });
  return nodes;
}
interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
function toBound(p: P, u: P, b: Bounds) {
  const tx = u.x > EPS ? (b.right - p.x) / u.x : u.x < -EPS ? (b.left - p.x) / u.x : Infinity;
  const tz = u.z > EPS ? (b.bottom - p.z) / u.z : u.z < -EPS ? (b.top - p.z) / u.z : Infinity;
  return offset(p, u, Math.max(0, Math.min(tx, tz)));
}
const names = [
  'Липовая Слобода',
  'Ткацкая',
  'Ольховый Вал',
  'Книжный Ряд',
  'Старая Застава',
  'Медниковская',
  'Соколиная Роща',
  'Гончарный Двор',
  'Садовая Площадь',
  'Речная Слобода',
];
const busNames = {
  homes: [
    'Липовый сквер',
    'Садовый проезд',
    'Малая аллея',
    'Яблоневый бульвар',
    'Берёзовая улица',
    'Кленовая площадь',
    'Тихий переулок',
    'Старые Сады',
    'Школьный сквер',
    'Вишнёвый переулок',
  ],
  jobs: [
    'Трамвайное депо',
    'Мастерские',
    'Фабричная улица',
    'Печатный двор',
    'Инженерный переулок',
    'Заводская слобода',
    'Деповская улица',
    'Медный двор',
    'Деловой квартал',
    'Чертёжная улица',
  ],
  visits: [
    'Торговые ряды',
    'Городской рынок',
    'Театральная площадь',
    'Книжный пассаж',
    'Выставочный зал',
    'Гостиный двор',
    'Крытый рынок',
    'Музейный переулок',
    'Парк культуры',
    'Галерея',
  ],
};

function streetTree(nodes: Hub[], streets: Street[], root: number, used: Set<number>) {
  const cost = nodes.map(() => Infinity),
    parent = nodes.map(() => -1),
    incoming: (RoadArc | undefined)[] = [],
    branch = nodes.map(() => -1);
  const queue = new Queue<number>();
  queue.push(root, 0);
  cost[root] = 0;
  for (let item = queue.pop(); item; item = queue.pop()) {
    const n = item.id;
    if (item.cost !== cost[n]) continue;
    for (const arc of nodes[n].arcs) {
      const kind = streets[arc.street].kind;
      const next =
        item.cost +
        arc.length *
          (kind === 'avenue' ? 0.85 : kind === 'lane' ? 1.9 : 1) *
          (arc.interior ? 1 : 2.8) *
          (used.has(arc.street) ? 1.65 : 1);
      if (next >= cost[arc.to]) continue;
      cost[arc.to] = next;
      parent[arc.to] = n;
      incoming[arc.to] = arc;
      branch[arc.to] = n === root ? arc.to : branch[n];
      queue.push(arc.to, next);
    }
  }
  function path(n: number) {
    const result = [n];
    while (n !== root) {
      n = parent[n];
      result.push(n);
    }
    return result.reverse();
  }
  return { cost, parent, incoming, branch, path };
}
function busPlaces(
  line: TransitLine,
  interior: boolean[],
  streets: Street[],
  nodes: Hub[],
  interchanges: TransitPlace[],
  serial: number,
) {
  const cum = chainage(line.polyline),
    length = cum[cum.length - 1];
  const picks: { s: number; segment: number; at: P; bonus: number }[] = [];
  for (let i = 0; i < interior.length; i++) {
    if (!interior[i]) continue;
    const len = cum[i + 1] - cum[i],
      margin = Math.max(15, streets[line.streetIndices[i]].width / 2 + 7);
    if (len < 2 * margin) continue;
    const intervals = Math.max(1, Math.ceil((len - 2 * margin) / 24));
    for (let j = 0; j <= intervals; j++) {
      const local = margin + ((len - 2 * margin) * j) / intervals,
        at = mix(line.polyline[i], line.polyline[i + 1], local / len);
      const nearest = Math.min(Infinity, ...interchanges.map((p) => dist(at, p.at)));
      picks.push({ s: cum[i] + local, segment: i, at, bonus: 3.5 * Math.max(0, 1 - nearest / 130) });
    }
  }
  // Dynamic programming chooses a stop sequence on the actual polyline, including transfer opportunities.
  const prev = picks.map(() => -1),
    score = picks.map((p) => (p.s / 115) ** 2 - p.bonus);
  let best = -1,
    least = Infinity;
  for (let i = 0; i < picks.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      const d = picks[i].s - picks[j].s;
      if (d > 600) break;
      if (d < 300) continue;
      const next = score[j] + ((d - 425) / 90) ** 2 + 1 - picks[i].bonus;
      if (next < score[i]) {
        score[i] = next;
        prev[i] = j;
      }
    }
    const finish = score[i] + ((length - picks[i].s) / 115) ** 2;
    if (prev[i] >= 0 && finish < least) {
      least = finish;
      best = i;
    }
  }
  const selected: typeof picks = [];
  while (best >= 0) {
    selected.push(picks[best]);
    best = prev[best];
  }
  return selected.reverse().map((p, j): TransitPlace => {
    const hub = nodes.reduce((a, b) => (dist(p.at, a.at) <= dist(p.at, b.at) ? a : b));
    const role =
      hub.visits > hub.jobs && hub.visits > hub.homes ? 'visits' : hub.jobs > hub.homes ? 'jobs' : 'homes';
    const interchange = interchanges.find((s) => s.kind === 'metro' && dist(s.at, p.at) < 110);
    const nearby = interchanges.find((s) => s.kind === 'bus' && dist(s.at, p.at) < 35);
    return {
      id: line.id + '-' + j,
      kind: 'bus',
      name: interchange
        ? 'Метро «' + interchange.name + '»'
        : (nearby?.name ?? busNames[role][(j + serial) % busNames[role].length]),
      at: p.at,
      chainageM: p.s,
      segment: p.segment,
      lineId: line.id,
    };
  });
}
/** Demand is in block array order. Catchment distances are provisional; final door times come from publicJourney. */
export function planTransit(
  blocks: Block[],
  streets: Street[],
  demand: TransitDemand[],
  random: Random,
): TransitBlueprint {
  const lines: TransitLine[] = [],
    places: TransitPlace[] = [];
  const origins = blocks.map((b) => center(b.poly)),
    nodes = streetGraph(streets, blocks);
  const seed = Math.min(names.length - 1, Math.floor(random() * names.length));
  const result: TransitBlueprint = {
    streets,
    blockIds: blocks.map((b) => b.id),
    places,
    lines,
    transfers: [],
    catchments: [],
  };
  const bounds: Bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const { at } of nodes) {
    bounds.left = Math.min(bounds.left, at.x);
    bounds.right = Math.max(bounds.right, at.x);
    bounds.top = Math.min(bounds.top, at.z);
    bounds.bottom = Math.max(bounds.bottom, at.z);
  }
  const w = bounds.right - bounds.left,
    h = bounds.bottom - bounds.top;
  for (const n of nodes)
    for (const [i, p] of origins.entries()) {
      const weight = 1 / (1 + (dist(p, n.at) / 290) ** 2) ** 1.5;
      for (const role of ['homes', 'jobs', 'visits'] as const)
        n[role] += Math.max(0, demand[i]?.[role] || 0) * weight;
    }
  for (const role of ['homes', 'jobs', 'visits'] as const) {
    const largest = Math.max(1, ...nodes.map((n) => n[role]));
    for (const n of nodes) n[role] /= largest;
  }
  for (const n of nodes) {
    const margin = Math.max(
      0,
      Math.min(n.at.x - bounds.left, bounds.right - n.at.x, n.at.z - bounds.top, bounds.bottom - n.at.z),
    );
    const arterial = n.arcs.filter((a) => streets[a.street].kind === 'avenue').length;
    n.score =
      1.35 * n.jobs +
      1.15 * n.visits +
      0.75 * n.homes +
      0.14 * Math.min(4, n.arcs.length) +
      0.2 * Math.min(3, arterial) +
      0.8 * Math.min(1, margin / 150);
  }
  const important = nodes
    .map((_, i) => i)
    .filter((i) => nodes[i].arcs.length >= 3 && nodes[i].arcs.some((a) => a.interior))
    .sort((a, b) => nodes[b].score - nodes[a].score);
  const metro: number[] = [];
  if (important.length && Math.max(w, h) >= 800) {
    metro.push(important[0]);
    if (w * h >= 1.8e6) {
      let best = -Infinity;
      for (let i = 0; i < important.length; i++)
        for (let j = 0; j < i; j++) {
          const a = important[j],
            b = important[i],
            d = dist(nodes[a].at, nodes[b].at);
          if (d < 1000 || d > 3000) continue;
          const score = nodes[a].score + nodes[b].score - Math.abs(d - 1380) / 850;
          if (score > best) {
            best = score;
            metro.splice(0, metro.length, a, b);
          }
        }
    }
    const a = nodes[metro[0]].at;
    const main = nodes[metro[0]].arcs
      .slice()
      .sort((x, y) => streets[y.street].width - streets[x.street].width)[0];
    const u = heading(a, metro.length === 2 ? nodes[metro[1]].at : nodes[main.to].at);
    const shape: P[] = [];
    append(shape, toBound(a, { x: -u.x, z: -u.z }, bounds));
    const line: TransitLine = {
      id: 'metro-1',
      kind: 'metro',
      code: 'М1',
      name: 'Слободская линия',
      color: '#b74642',
      headwaySeconds: 210,
      speedMps: 11,
      polyline: shape,
      streetIndices: [],
      placeIds: [],
      continuesBeyond: [true, true],
    };
    for (const [j, id] of metro.entries()) {
      append(shape, nodes[id].at);
      const cum = chainage(shape);
      const p: TransitPlace = {
        id: 'metro-' + (j + 1) + '-station',
        name: names[(seed + 3 * j) % names.length],
        kind: 'metro',
        at: nodes[id].at,
        lineId: line.id,
        segment: Math.max(0, shape.length - 2),
        chainageM: cum[cum.length - 1],
      };
      places.push(p);
      line.placeIds.push(p.id);
    }
    append(shape, toBound(nodes[metro[metro.length - 1]].at, u, bounds));
    lines.push(line);
  }
  const used = new Set<number>(),
    count = w * h > 1.8e6 ? 3 : 2;
  const branchNode = nodes.findIndex((n) => n.arcs.length >= 2),
    fallbackRoot = branchNode >= 0 ? branchNode : nodes.length ? 0 : -1;
  for (let route = 0; route < count; route++) {
    const root = metro[route % Math.max(1, metro.length)] ?? important[0] ?? fallbackRoot;
    if (root < 0) break;
    const tree = streetTree(nodes, streets, root, used),
      hub = nodes[root].at;
    const ends = nodes
      .map((n, i) => ({ i, delta: heading(hub, n.at), d: dist(hub, n.at) }))
      .filter((e) => e.d > 125 && Number.isFinite(tree.cost[e.i]));
    let pair: number[] | null = null,
      best = -Infinity;
    for (const a of ends)
      for (const b of ends) {
        if (tree.branch[a.i] === tree.branch[b.i] || dot(a.delta, b.delta) > 0.4) continue;
        const axis = route === 0 ? (w >= h ? 'x' : 'z') : route === 1 ? (w >= h ? 'z' : 'x') : null;
        const direction = axis ? Math.abs(a.delta[axis] - b.delta[axis]) / 2 : 1;
        const span = dist(nodes[a.i].at, nodes[b.i].at),
          demandScore = nodes[a.i].homes + 0.55 * nodes[b.i].jobs + 0.45 * nodes[b.i].visits;
        const score =
          span * (0.58 + 0.3 * direction + 0.17 * demandScore) - 0.29 * (tree.cost[a.i] + tree.cost[b.i]);
        if (score > best) {
          best = score;
          pair = [a.i, b.i];
        }
      }
    if (!pair) {
      const far = ends.slice().sort((a, b) => b.d - a.d)[0];
      if (!far) continue;
      pair = [root, far.i];
    }
    const ids = [...tree.path(pair[0]).reverse(), ...tree.path(pair[1]).slice(1)];
    const arcs = ids
      .slice(1)
      .map((id, i) => (tree.parent[id] === ids[i] ? tree.incoming[id]! : tree.incoming[ids[i]]!));
    const fresh = arcs.reduce((s, a) => s + (used.has(a.street) ? 0 : a.length), 0);
    if (route && fresh < 200) continue;
    const code = ['м24', 'м36', 'м58'][route];
    const line: TransitLine = {
      id: 'bus-' + (route + 1),
      name: 'Автобус ' + code,
      code,
      kind: 'bus',
      color: ['#377aaa', '#327a60', '#825ba8'][route],
      headwaySeconds: [480, 540, 600][route],
      speedMps: 5.6,
      polyline: ids.map((i) => nodes[i].at),
      streetIndices: arcs.map((a) => a.street),
      placeIds: [],
      continuesBeyond: [false, false],
    };
    const beyond = (a: P, b: P) => {
      const probe = offset(a, heading(b, a), 1);
      return (
        probe.x < bounds.left - EPS ||
        probe.x > bounds.right + EPS ||
        probe.z < bounds.top - EPS ||
        probe.z > bounds.bottom + EPS
      );
    };
    const last = line.polyline.length - 1;
    line.continuesBeyond = [
      beyond(line.polyline[0], line.polyline[1]),
      beyond(line.polyline[last], line.polyline[last - 1]),
    ];
    const stops = busPlaces(
      line,
      arcs.map((a) => a.interior),
      streets,
      nodes,
      places,
      seed + route,
    );
    if (stops.length < 2) continue;
    for (const a of arcs) used.add(a.street);
    line.placeIds = stops.map((p) => p.id);
    places.push(...stops);
    lines.push(line);
  }
  for (let i = 0; i < places.length; i++)
    for (let j = 0; j < i; j++) {
      const a = places[i],
        b = places[j],
        distanceM = dist(a.at, b.at);
      if (a.lineId !== b.lineId && distanceM <= 180) result.transfers.push({ a: a.id, b: b.id, distanceM });
    }
  result.catchments = origins.map((o, i) => {
    function nearest(mode: TransitMode) {
      return places.filter((p) => p.kind === mode).sort((a, b) => dist(a.at, o) - dist(b.at, o))[0];
    }
    const m = nearest('metro'),
      b = nearest('bus');
    return {
      blockId: blocks[i].id,
      metroId: m?.id ?? null,
      metroDistanceM: m ? dist(o, m.at) : null,
      busId: b?.id ?? null,
      busDistanceM: b ? dist(o, b.at) : null,
    };
  });
  return result;
}

// Candidate locations depend on physical curb geometry, not on earlier vertices added for doors or signs.
function sidewalkSpans(links: Link[], blockIndex: number): BusSidewalk[] {
  const groups = new Map<string, { a: P; b: P; link: Link; t: number }[]>();
  for (const l of links) {
    if (l.kind !== 'sidewalk' || dist(l.a, l.b) < EPS) continue;
    const forward = l.a.x < l.b.x - EPS || (Math.abs(l.a.x - l.b.x) <= EPS && l.a.z < l.b.z);
    const a = forward ? l.a : l.b,
      b = forward ? l.b : l.a,
      u = heading(a, b);
    const k = key(u) + ',' + Math.round((u.x * a.z - u.z * a.x) / EPS),
      list = groups.get(k) ?? [];
    list.push({ a, b, link: l, t: dot(a, u) });
    groups.set(k, list);
  }
  const spans: BusSidewalk[] = [];
  for (const group of groups.values()) {
    const sorted = group.sort((a, b) => a.t - b.t);
    let span: BusSidewalk | undefined;
    for (const segment of sorted) {
      if (
        span &&
        dist(span.link.b, segment.a) <= EPS &&
        Math.abs(cross(span.link.a, span.link.b, segment.b)) < EPS * 0.25 * dist(span.link.a, span.link.b)
      ) {
        span.link = { ...span.link, b: segment.b };
        span.members.push(segment.link);
      } else {
        span = {
          blockIndex,
          link: { a: segment.a, b: segment.b, kind: 'sidewalk' },
          members: [segment.link],
        };
        spans.push(span);
      }
    }
  }
  return spans;
}
interface Snap extends BusSidewalk {
  at: P;
  score: number;
}
interface BusSnap {
  portal: TransitPortal;
  segment: number;
  fraction: number;
}

/** Mutates each access[i] in place, before gates and final link indices. Pass separately generated crossings
 * as the optional third input to include their landings and compute ground transfer paths across streets.
 * Render one stop/entrance per portal.siteId. The router always uses its caller's current complete links.
 */
export function connectTransit(
  blueprint: ReturnType<typeof planTransit>,
  access: Link[][],
  crossings: Link[] = [],
  busContext: BusPlatformContext = { limits: junctionLimits(blueprint.streets) },
): ConnectedTransit {
  const portals: TransitPortal[] = [],
    runs: TransitRun[] = [],
    issues: ConnectedTransit['issues'] = [],
    lines: TransitLine[] = [];
  const servedPlaces = new Set<string>();
  const issue = (p: TransitPlace, direction: Direction | 0, reason: ConnectedTransit['issues'][number]['reason']) =>
    issues.push({ placeId: p.id, lineId: p.lineId, name: p.name, direction, reason });
  const roads = blueprint.streets,
    walks = access.flatMap(sidewalkSpans),
    cuts = new Map<Link, P[]>();
  const drives = access.map((ls) => ls.filter((l) => l.kind === 'drive'));
  const pedestrianLinks = [...access.flat(), ...crossings];
  const { graph } = walkNetwork(roads, pedestrianLinks);
  const component = new Map<string, string>();
  for (const root of graph.keys()) {
    if (component.has(root)) continue;
    const queue = new Set([root]);
    component.set(root, root);
    for (const node of queue)
      for (const edge of graph.get(node)!) {
        if (component.has(edge.id)) continue;
        component.set(edge.id, root);
        queue.add(edge.id);
      }
  }
  const landings = pedestrianLinks
    .filter((l) => l.kind === 'crossing')
    .flatMap((l) => [l.a, l.b]);
  function clearLanding(w: BusSidewalk, at: P) {
    return (
      !landings.some((p) => dist(p, at) < 5) &&
      !drives[w.blockIndex].some((l) => dist(at, project(at, l.a, l.b)) < 3.5)
    );
  }
  function addPortal(
    s: BusSidewalk & { at: P }, p: TransitPlace, direction: Direction | 0, heading: P,
    suffix: string, platform?: BusPlatform,
  ) {
    const l = s.members.reduce((a, b) =>
      dist(s.at, project(s.at, a.a, a.b)) <= dist(s.at, project(s.at, b.a, b.b)) ? a : b,
    );
    const at = dist(s.at, l.a) < EPS ? l.a : dist(s.at, l.b) < EPS ? l.b : project(s.at, l.a, l.b);
    const list = cuts.get(l) ?? [];
    list.push(at);
    cuts.set(l, list);
    const same = portals.find(
      (q) =>
        q.kind === 'bus-stop' && p.kind === 'bus' && dist(q.at, at) < 0.01 && dot(q.heading, heading) > 0.98,
    );
    const portal: TransitPortal = {
      id: p.id + suffix,
      siteId: same?.siteId ?? p.id + suffix,
      kind: p.kind === 'bus' ? 'bus-stop' : 'metro-entrance',
      name: same?.name ?? p.name,
      at,
      heading,
      placeId: p.id,
      lineId: p.lineId,
      direction,
      blockIndex: s.blockIndex,
      blockId: blueprint.blockIds[s.blockIndex] ?? s.blockIndex,
      ...(platform && { platform }),
    };
    portals.push(portal);
    return portal;
  }
  for (const line of blueprint.lines) {
    const places = line.placeIds.map((id) => blueprint.places.find((p) => p.id === id)!);
    const axis = line.polyline,
      cum = chainage(axis),
      end = cum[cum.length - 1];
    if (line.kind === 'metro') {
      lines.push(line);
      for (const p of places) servedPlaces.add(p.id);
      const entrances = new Map<string, TransitPortal[]>();
      for (const p of places) {
        const choices: Snap[] = [];
        for (const w of walks) {
          const l = w.link,
            base = project(p.at, l.a, l.b);
          if (dist(base, p.at) > 85) continue;
          const u = heading(l.a, l.b);
          for (const d of [0, 8, -8, 16, -16]) {
            const at = project(offset(base, u, d), l.a, l.b),
              score = dist(p.at, at);
            if (score >= 2 && score <= 85 && clearLanding(w, at)) choices.push({ ...w, at, score });
          }
        }
        choices.sort((a, b) => a.score - b.score);
        const first = choices[0];
        if (!first) {
          issue(p, 0, 'missing-entrance');
          continue;
        }
        const selected = [first],
          u = heading(p.at, first.at);
        const second = choices
          .filter(
            (s) =>
              s.blockIndex !== first.blockIndex &&
              dist(first.at, s.at) >= 12 &&
              dot(heading(p.at, s.at), u) < 0.15,
          )
          .sort(
            (a, b) =>
              a.score + 12 * dot(heading(p.at, a.at), u) - (b.score + 12 * dot(heading(p.at, b.at), u)),
          )[0];
        if (second) selected.push(second);
        entrances.set(
          p.id,
          selected.map((s, i) => addPortal(s, p, 0, heading(s.at, p.at), '-entrance-' + (i + 1))),
        );
      }
      for (const d of [1, -1] as const) {
        const calls = (d === 1 ? places : places.slice().reverse()).map((p) => ({
          placeId: p.id,
          at: p.at,
          chainageM: d === 1 ? p.chainageM : end - p.chainageM,
          portalIds: (entrances.get(p.id) ?? []).map((x) => x.id),
        }));
        runs.push({
          id: line.id + (d === 1 ? '+' : '-'),
          lineId: line.id,
          direction: d,
          calls,
          polyline: d === 1 ? axis : axis.slice().reverse(),
        });
      }
      continue;
    }
    const berth = busBerths(
      { axis, streetIndices: line.streetIndices, cum },
      {
        roads, sidewalks: walks, drives, crossings, installed: portals,
        walkComponent: (p) => component.get(key(p)),
      },
      busContext,
    );
    const pairs = places.flatMap((place, i): { place: TransitPlace; pair: [BusBerth, BusBerth] }[] => {
      const previous = places[i - 1]?.chainageM ?? -Infinity;
      const next = places[i + 1]?.chainageM ?? Infinity;
      const { pair, missing } = berth(place.chainageM, previous, next);
      if (pair) return [{ place, pair }];
      if (missing[0]) issue(place, 1, 'no-boarding-area');
      if (missing[1]) issue(place, -1, 'no-boarding-area');
      if (!missing[0] && !missing[1]) issue(place, 0, 'unpaired-platform');
      return [];
    });
    // These lines traverse the same road graph in reverse. A genuine one-way
    // loop or a detour would require a separately planned directional route.
    // Publish a place only when both runs can stop, and a line with at least
    // two such places, so boards and the router describe the same service.
    if (pairs.length < 2) {
      for (const { place } of pairs) issue(place, 0, 'insufficient-service');
      continue;
    }
    lines.push({ ...line, placeIds: pairs.map(({ place }) => place.id) });
    for (const { place } of pairs) servedPlaces.add(place.id);
    for (const direction of [1, -1] as const) {
      const snaps: BusSnap[] = pairs.map(({ place, pair }) => {
        const { sidewalk, at, heading, platform, segment, fraction } = pair[direction === 1 ? 0 : 1];
        const suffix = direction === 1 ? '-out' : '-back';
        const portal = addPortal({ ...sidewalk, at }, place, direction, heading, suffix, platform);
        return { portal, segment, fraction };
      });
      const shape: P[] = [],
        calls: TransitCall[] = [];
      let total = 0;
      function add(at: P) {
        if (shape.length) total += dist(shape[shape.length - 1], at);
        append(shape, at);
      }
      for (let j = 0; j < line.streetIndices.length; j++) {
        const i = direction === 1 ? j : line.streetIndices.length - 1 - j,
          road = roads[line.streetIndices[i]];
        const a = axis[i],
          b = axis[i + 1],
          u = heading(a, b),
          lateral = direction * (road.width / 2 - 1.75);
        const from = offset(direction === 1 ? a : b, u, 0, lateral),
          to = offset(direction === 1 ? b : a, u, 0, lateral);
        add(from);
        for (const s of snaps
          .filter((q) => q.segment === i)
          .sort((x, y) => direction * (x.fraction - y.fraction))) {
          const at = offset(mix(a, b, s.fraction), u, 0, lateral);
          add(at);
          calls.push({ placeId: s.portal.placeId, at, chainageM: total, portalIds: [s.portal.id] });
        }
        add(to);
      }
      runs.push({
        id: line.id + (direction === 1 ? '+' : '-'),
        lineId: line.id,
        direction,
        polyline: shape,
        calls,
      });
    }
  }
  // Sorting cuts on the original links keeps doors and prior splits as graph vertices.
  // Preserve custom per-link fields, and keep the original object for links without new interior vertices.
  for (const links of access) {
    const next: Link[] = [];
    for (const l of links) {
      const points = (cuts.get(l) ?? [])
        .filter((p) => dist(p, l.a) > EPS && dist(p, l.b) > EPS)
        .sort((a, b) => dist(l.a, a) - dist(l.a, b));
      if (!points.length) {
        next.push(l);
        continue;
      }
      let a = l.a;
      for (const b of points) {
        if (dist(a, b) > EPS) {
          next.push({ ...l, a, b });
          a = b;
        }
      }
      next.push({ ...l, a, b: l.b });
    }
    links.length = 0;
    for (const l of next) links.push(l);
  }
  const places = blueprint.places.filter((p) => servedPlaces.has(p.id));
  // The initial walking candidates were estimated before the street layouts
  // existed. Recompute proximity from the actual entrances and boarding sites.
  const transferSpans = new Map<string, { a: string; b: string; distanceM: number }>();
  for (const [i, a] of portals.entries()) for (let j = 0; j < i; j++) {
    const b = portals[j];
    if (a.lineId === b.lineId) continue;
    const distanceM = dist(a.at, b.at);
    if (distanceM > 180) continue;
    const k = [a.placeId, b.placeId].sort().join('/');
    const current = transferSpans.get(k);
    if (!current || distanceM < current.distanceM)
      transferSpans.set(k, { a: a.placeId, b: b.placeId, distanceM });
  }
  const transferCandidates = [...transferSpans.values()];
  const catchments = blueprint.catchments.map((c) =>
    c.busId === null || servedPlaces.has(c.busId) ? c : { ...c, busId: null, busDistanceM: null });
  const transfers = walkTransfers({ ...blueprint, transfers: transferCandidates }, portals, [...access.flat(), ...crossings]);
  return { ...blueprint, lines, places, catchments, portals, runs, issues, transfers, transferCandidates };
}

type WalkingLink = Link | ShoreWalkLink;
const walkKey = (p: WalkPoint) => p.shoreNode === undefined ? key(p) : 'shore:' + p.shoreNode;

// A driveway may be shared on foot up to its gate. Check the real road rectangle;
// two stubs ending on the centerline must never create a pedestrian crossing.
function walkingLinks(streets: Street[], links: WalkingLink[]) {
  const roads = streets.map((s) => ({
    a: s.a,
    u: heading(s.a, s.b),
    len: dist(s.a, s.b),
    half: s.width / 2 - 0.05,
  }));
  return links.filter((l) => {
    if (dist(l.a, l.b) < EPS) return false;
    if (l.kind !== 'drive') return true;
    return !roads.some((road) => {
      const local = (p: P) => {
        const x = p.x - road.a.x,
          z = p.z - road.a.z;
        return [x * road.u.x + z * road.u.z, z * road.u.x - x * road.u.z];
      };
      const a = local(l.a),
        b = local(l.b);
      let begin = 0,
        end = 1;
      for (const [axis, lo, hi] of [
        [0, 0, road.len],
        [1, -road.half, road.half],
      ]) {
        const d = b[axis] - a[axis];
        if (Math.abs(d) < EPS) {
          if (a[axis] < lo || a[axis] > hi) return false;
          continue;
        }
        const t = (lo - a[axis]) / d,
          v = (hi - a[axis]) / d;
        begin = Math.max(begin, Math.min(t, v));
        end = Math.min(end, Math.max(t, v));
        if (begin > end) return false;
      }
      return true;
    });
  });
}
// Join endpoints on a link (e.g. a gate or crossing recorded after the sidewalk was built).
// Interior/interior geometric intersections do not manufacture graph junctions.
function walkNetwork(streets: Street[], links: WalkingLink[], anchors: WalkPoint[] = []) {
  const valid = walkingLinks(streets, links);
  const known = new Map<string, P>(),
    bins = new Map<string, P[]>(),
    size = 40,
    tolerance = 0.0001;
  function index(p: P) {
    const k = key(p);
    if (known.has(k)) return;
    known.set(k, p);
    const cell = Math.floor(p.x / size) + ',' + Math.floor(p.z / size),
      bin = bins.get(cell) ?? [];
    bin.push(p);
    bins.set(cell, bin);
  }
  const city = valid.filter(l => !('shorePathId' in l));
  const shore = valid.filter(isShoreWalkLink);
  for (const l of city) {
    index(l.a);
    index(l.b);
  }
  for (const l of shore) {
    if (l.a.shoreNode === undefined) index(l.a);
    if (l.b.shoreNode === undefined) index(l.b);
  }
  for (const p of anchors) index({ x: p.x, z: p.z });
  const graph = new Map<string, { id: string; length: number }[]>(),
    points = new Map<string, P>(),
    sidewalkVertices = new Set<string>();
  function add(p: WalkPoint, q: WalkPoint) {
    const k = walkKey(p),
      list = graph.get(k) ?? [];
    const run = dist(p, q);
    const length = p.y === undefined || q.y === undefined ? run : Math.hypot(run, q.y - p.y);
    list.push({ id: walkKey(q), length });
    points.set(k, p);
    graph.set(k, list);
  }
  for (const l of city) {
    const cuts: { p: P; t: number }[] = [],
      dx = l.b.x - l.a.x,
      dz = l.b.z - l.a.z,
      len = Math.hypot(dx, dz);
    const x0 = Math.floor((Math.min(l.a.x, l.b.x) - tolerance) / size),
      x1 = Math.floor((Math.max(l.a.x, l.b.x) + tolerance) / size);
    const z0 = Math.floor((Math.min(l.a.z, l.b.z) - tolerance) / size),
      z1 = Math.floor((Math.max(l.a.z, l.b.z) + tolerance) / size);
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++)
        for (const p of bins.get(x + ',' + z) ?? []) {
          const ox = p.x - l.a.x,
            oz = p.z - l.a.z,
            t = (ox * dx + oz * dz) / len;
          if (t < -EPS || t > len + EPS || Math.abs(dx * oz - dz * ox) > tolerance * len) continue;
          cuts.push({ p, t });
          if (l.kind === 'sidewalk') sidewalkVertices.add(key(p));
        }
    cuts.sort((a, b) => a.t - b.t);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1].p,
        b = cuts[i].p;
      add(a, b);
      add(b, a);
    }
  }
  // Waterfront geometry already has named junctions, including its ramps and landings.
  // Never infer an interchange from an intermediate sample under a different deck.
  const resolved = new Map<P, ShoreWalkPoint>();
  const extra = new Map<ShoreWalkLink, ShoreWalkPoint[]>();
  for (const at of anchors) {
    if (at.y === undefined && points.has(key(at))) continue;
    const hit = shoreWalkAnchor(at, shore);
    if (!hit) continue;
    resolved.set(at, hit.point);
    if (hit.point === hit.link.a || hit.point === hit.link.b) continue;
    const cuts = extra.get(hit.link) ?? [];
    cuts.push(hit.point);
    extra.set(hit.link, cuts);
  }
  for (const l of shore) {
    const cuts = extra.get(l);
    const line = cuts ? [l.a, ...cuts.sort((p, q) => dist(l.a, p) - dist(l.a, q)), l.b] : [l.a, l.b];
    for (let i = 1; i < line.length; i++) {
      add(line[i - 1], line[i]);
      add(line[i], line[i - 1]);
    }
  }
  const nodeOf = (p: P) => {
    const at = resolved.get(p);
    return at ? walkKey(at) : key(p);
  };
  return { graph, points, sidewalkVertices, nodeOf };
}
// Update shortest distances from an additional origin; a previous origin's
// shorter distance bounds the search. Streets, crossings and overpasses use
// exactly the same pedestrian graph as an in-game journey.
function extendWalkDistances(graph: ReturnType<typeof walkNetwork>['graph'], start: string,
  distance: Map<string, number>, radius: number, previous?: Map<string, string>) {
  if (!graph.has(start) || distance.get(start) === 0) return;
  const queue = new Queue<string>();
  distance.set(start, 0);
  queue.push(start, 0);
  for (let n = queue.pop(); n; n = queue.pop()) {
    if (n.cost !== distance.get(n.id)) continue;
    for (const e of graph.get(n.id) ?? []) {
      const d = n.cost + e.length;
      if (d > radius || d >= (distance.get(e.id) ?? Infinity)) continue;
      queue.push(e.id, d);
      distance.set(e.id, d);
      previous?.set(e.id, n.id);
    }
  }
}

export function walkingCatchment(streets: Street[], links: WalkingLink[], radius = Infinity) {
  const { graph, nodeOf } = walkNetwork(streets, links);
  const distance = new Map<string, number>();
  return {
    add(at: P) { extendWalkDistances(graph, nodeOf(at), distance, radius); },
    metres(at: P) { return distance.get(nodeOf(at)) ?? Infinity; },
  };
}

function walkTransfers(blueprint: TransitBlueprint, portals: TransitPortal[], links: Link[]) {
  const { graph, points } = walkNetwork(blueprint.streets, links);
  const walks = new Map<string, { distance: Map<string, number>; previous: Map<string, string> }>();
  function tree(start: string) {
    const existing = walks.get(start);
    if (existing) return existing;
    const distance = new Map<string, number>(), previous = new Map<string, string>();
    extendWalkDistances(graph, start, distance, 300 * journeyAssumptions.walkMps, previous);
    const result = { distance, previous };
    walks.set(start, result);
    return result;
  }
  const transfers: TransitTransfer[] = [];
  for (const candidate of blueprint.transfers) {
    const paths: TransitTransfer['paths'] = [];
    for (const a of portals.filter((p) => p.placeId === candidate.a)) {
      const start = key(a.at),
        search = tree(start);
      for (const b of portals.filter((p) => p.placeId === candidate.b)) {
        let at = key(b.at);
        const distanceM = search.distance.get(at);
        if (distanceM === undefined) continue;
        const polyline = [b.at];
        while (at !== start) {
          at = search.previous.get(at)!;
          append(polyline, points.get(at)!);
        }
        paths.push({
          fromPortalId: a.id,
          toPortalId: b.id,
          distanceM,
          walkSeconds: distanceM / journeyAssumptions.walkMps,
          polyline: polyline.reverse(),
        });
      }
    }
    if (paths.length)
      transfers.push({ ...candidate, distanceM: Math.min(...paths.map((p) => p.distanceM)), paths });
  }
  return transfers;
}

function sliceShape(shape: P[], cum: number[], a: TransitCall, b: TransitCall) {
  const result = [a.at];
  for (let i = 1; i < shape.length - 1; i++)
    if (cum[i] > a.chainageM + EPS && cum[i] < b.chainageM - EPS) append(result, shape[i]);
  append(result, b.at);
  return result;
}
interface Step {
  to: string;
  leg: JourneyLeg;
}
function leg(
  kind: JourneyLeg['kind'],
  shape: P[],
  seconds: number,
  extra: Partial<JourneyLeg> = {},
): JourneyLeg {
  const cum = chainage(shape);
  return {
    kind,
    from: shape[0],
    to: shape[shape.length - 1],
    polyline: shape,
    seconds,
    distanceM: cum[cum.length - 1],
    ...extra,
  };
}

/** Shortest expected seconds on the supplied foot graph and the connected service pattern.
 * Origin/destination must lie on a walkable link (metric tolerance 0.1 mm). An unreachable pair returns null.
 * A transfer is possible wherever the real walking graph permits it, including between unlisted stop pairs.
 * Passing requireTransit requires at least one ride between distinct calls. No journey uses an off-map stop.
 */
export function publicJourney(
  transit: ReturnType<typeof connectTransit>,
  links: WalkingLink[],
  from: WalkPoint,
  to: WalkPoint,
  options: { requireTransit?: boolean; walkOnly?: boolean } = {},
): TransitJourney | null {
  const graph = new Map<string, Step[]>();
  function edge(a: string, b: string, l: JourneyLeg) {
    const list = graph.get(a);
    if (list) list.push({ to: b, leg: l });
    else graph.set(a, [{ to: b, leg: l }]);
  }
  const anchors = options.walkOnly ? [from, to] : [from, to, ...transit.portals.map((p) => p.at)];
  const walking = walkNetwork(transit.streets, links, anchors);
  const { points, sidewalkVertices, nodeOf } = walking;
  const pedestrian = (p: P) => 'w' + nodeOf(p);
  if (!points.has(nodeOf(from)) || !points.has(nodeOf(to))) return null;
  if (!options.requireTransit && nodeOf(from) === nodeOf(to))
    return { from, to, legs: [], seconds: 0, walkM: 0, distanceM: 0, waitSeconds: 0, transfers: 0 };
  const portals = new Map(transit.portals.map((p) => [p.id, p]));
  if (!options.walkOnly)
    for (const run of transit.runs) {
      const line = transit.lines.find((l) => l.id === run.lineId)!,
        cum = chainage(run.polyline);
      const props = { mode: line.kind, direction: run.direction, lineId: line.id };
      // Ready and arrived are distinct. Boarding cannot be used to exit at another lobby without riding.
      for (let i = 0; i < run.calls.length; i++) {
        const c = run.calls[i],
          ready = run.id + '@' + i,
          arrived = run.id + '#' + i;
        for (const id of c.portalIds) {
          const p = portals.get(id);
          if (!p || !sidewalkVertices.has(key(p.at))) continue;
          const access = dist(p.at, c.at) / journeyAssumptions.walkMps;
          const enter =
            access +
            (line.kind === 'metro'
              ? journeyAssumptions.metroAccessSeconds
              : journeyAssumptions.busBoardSeconds);
          const leave = access + (line.kind === 'metro' ? journeyAssumptions.metroAccessSeconds : 0);
          if (i + 1 < run.calls.length)
            edge(
              pedestrian(p.at),
              ready,
              leg('board', [p.at, c.at], enter + line.headwaySeconds / 2, {
                ...props,
                portalId: id,
                toPlaceId: c.placeId,
                waitSeconds: line.headwaySeconds / 2,
                transferSeconds: 0,
              }),
            );
          if (i > 0)
            edge(
              arrived,
              pedestrian(p.at),
              leg('alight', [c.at, p.at], leave, { ...props, portalId: id, fromPlaceId: c.placeId }),
            );
        }
        if (i + 1 >= run.calls.length) continue;
        const next = run.calls[i + 1],
          ride = leg(
            'ride',
            sliceShape(run.polyline, cum, c, next),
            (next.chainageM - c.chainageM) / line.speedMps,
            { ...props, fromPlaceId: c.placeId, toPlaceId: next.placeId },
          );
        edge(ready, run.id + '#' + (i + 1), ride);
        edge(arrived, run.id + '#' + (i + 1), ride);
      }
    }
  const id = (node: string, ridden: boolean) => (ridden ? '1' : '0') + node;
  const start = id(pedestrian(from), false),
    target = pedestrian(to);
  const queue = new Queue<string>(),
    cost = new Map<string, number>([[start, 0]]),
    prev = new Map<string, { key: string; leg: JourneyLeg }>();
  queue.push(start, 0);
  let finish: string | undefined;
  for (let item = queue.pop(); item; item = queue.pop()) {
    if (item.cost !== cost.get(item.id)) continue;
    const ridden = item.id[0] === '1',
      node = item.id.slice(1);
    if (node === target && (ridden || !options.requireTransit)) {
      finish = item.id;
      break;
    }
    const steps = graph.get(node)?.slice() ?? [];
    if (node[0] === 'w') {
      const at = node.slice(1),
        p = points.get(at)!;
      for (const e of walking.graph.get(at) ?? []) {
        const q = points.get(e.id)!;
        const walk = leg('walk', [p, q], e.length / journeyAssumptions.walkMps, { distanceM: e.length });
        steps.push({ to: 'w' + e.id, leg: walk });
      }
    }
    for (const s of steps) {
      const add = ridden && s.leg.kind === 'board' ? journeyAssumptions.transferSeconds : 0,
        v = id(s.to, ridden || s.leg.kind === 'ride'),
        next = item.cost + s.leg.seconds + add;
      if (next >= (cost.get(v) ?? Infinity)) continue;
      cost.set(v, next);
      queue.push(v, next);
      prev.set(v, {
        key: item.id,
        leg: add ? { ...s.leg, seconds: s.leg.seconds + add, transferSeconds: add } : s.leg,
      });
    }
  }
  if (finish === undefined) return null;
  const path: JourneyLeg[] = [];
  let cursor = finish;
  while (cursor !== start) {
    const p = prev.get(cursor)!;
    path.push(p.leg);
    cursor = p.key;
  }
  const legs: JourneyLeg[] = [];
  for (const l of path.reverse()) {
    const last = legs[legs.length - 1];
    if (
      last &&
      last.kind === l.kind &&
      (l.kind === 'walk' || (l.kind === 'ride' && last.lineId === l.lineId && last.direction === l.direction))
    ) {
      last.seconds += l.seconds;
      last.distanceM += l.distanceM;
      last.to = l.to;
      if (l.toPlaceId) last.toPlaceId = l.toPlaceId;
      for (const p of l.polyline.slice(1)) append(last.polyline, p);
    } else legs.push({ ...l, polyline: l.polyline.slice() });
  }
  return {
    from,
    to,
    legs,
    seconds: cost.get(finish)!,
    distanceM: legs.reduce((s, l) => s + l.distanceM, 0),
    walkM: legs.reduce((s, l) => s + (l.kind === 'ride' ? 0 : l.distanceM), 0),
    waitSeconds: legs.reduce((s, l) => s + (l.waitSeconds ?? 0), 0),
    transfers: Math.max(0, legs.filter((l) => l.kind === 'board').length - 1),
  };
}
