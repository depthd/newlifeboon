/** City-side bicycle network, metres in the x,z plane. See PDD §§1.2, 24.2, 24.6, 24.8
 * and GOST R 52289-2019 §5.5. The waterfront module owns the approach up to its city landing. */
import {
  dist,
  mix,
  project,
  segmentDistance,
  sidewalkWidth,
  type Block,
  type P,
  type Random,
  type Street,
} from './geometry.ts';
import type { Link } from './access.ts';
import type { TransitPortal } from './transit.ts';

type RoadLink = Link & { widthM?: number; role?: string; blockId?: number; cycleCrossing?: boolean };
type Park = { blockId: number; entries: P[]; paths: RoadLink[] };
type CityBlock = Block & { use?: string };
type Facility =
  | 'park-avenue'
  | 'park-shared'
  | 'park-walk'
  | 'drive'
  | 'sidewalk'
  | 'foot'
  | 'zebra'
  | 'cycle-crossing'
  | 'landing';
type Mode = 'track' | 'crossing' | 'shared' | 'dismount';
type Basis = { kind: Mode; facility: Facility; widthM: number; blockId: number | null };
export type CyclePath = Basis & { a: P; b: P; lengthM: number };
export type CycleStop = {
  kind: 'waterfront' | 'park-entry' | 'park-alley' | 'frontage' | 'metro-entrance';
  portalId?: string;
  at: P;
  blockId: number | null;
  landUse?: string;
};
export type CycleRoute = {
  from: number;
  to: number;
  lengthM: number;
  walkM: number;
  steps: { pathIndex: number; reverse: boolean }[];
};
export type CycleSign = { code: string; at: P; routeAt: P; travelHeadingRad: number };
export interface CycleNetwork {
  paths: CyclePath[];
  routes: CycleRoute[];
  signs: CycleSign[];
  destinations: CycleStop[];
  waterfront: 'absent' | 'unattached' | 'attached';
  /** Cheapest reachable park gate from the waterfront. Null also covers disconnected components. */
  waterfrontParkId: number | null;
  parksWithoutRoute: number[];
}

const EPS = 0.00005,
  CELL = 32;
const valid = (p: P) => Number.isFinite(p.x) && Number.isFinite(p.z);
const cellKey = (x: number, z: number) => x + ',' + z;
const edgeKey = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a);
type Node = { p: P; edges: number[]; owners: Set<number>; public: boolean; landing: boolean };
type Edge = Basis & {
  a: number;
  b: number;
  metres: number;
  cost: number;
  park: number | null;
  pavement: number;
  role?: string;
};
type Source = Basis & { a: number; b: number; park: number | null; pavement: number; role?: string };
type Step = { edge: number; from: number };
type Walk = { from: number; to: number; steps: Step[] };

class Graph {
  nodes: Node[] = [];
  edges: Edge[] = [];
  private cells = new Map<string, number[]>();
  private pairs = new Map<string, number>();

  nearby(a: P, b: P, margin = EPS) {
    const ids: number[] = [];
    for (
      let x = Math.floor((Math.min(a.x, b.x) - margin) / CELL);
      x <= (Math.max(a.x, b.x) + margin) / CELL;
      x++
    )
      for (
        let z = Math.floor((Math.min(a.z, b.z) - margin) / CELL);
        z <= (Math.max(a.z, b.z) + margin) / CELL;
        z++
      )
        for (const id of this.cells.get(cellKey(x, z)) ?? []) ids.push(id);
    return ids;
  }
  node(p: P) {
    const existing = this.nearby(p, p).find((i) => dist(this.nodes[i].p, p) <= EPS);
    if (existing !== undefined) return existing;
    const id = this.nodes.length;
    this.nodes.push({ p: { ...p }, edges: [], public: false, landing: false, owners: new Set() });
    const k = cellKey(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
    const bucket = this.cells.get(k) ?? [];
    bucket.push(id);
    this.cells.set(k, bucket);
    return id;
  }
  add(a: number, b: number, source: Source) {
    if (a === b) return;
    const key = edgeKey(a, b);
    // Park paths are inserted first, so repeated access links keep their park attributes.
    if (this.pairs.has(key)) return;
    const metres = dist(this.nodes[a].p, this.nodes[b].p);
    const speed = source.kind === 'dismount' ? 1.3 : source.kind === 'shared' ? 2.8 : 4.5;
    const cost = metres / speed + (source.facility === 'zebra' ? 6 : 0);
    const i = this.edges.length;
    this.edges.push({ ...source, a, b, metres, cost });
    this.pairs.set(key, i);
    this.nodes[a].edges.push(i);
    this.nodes[b].edges.push(i);
  }
}

// A binary heap keeps the search proportional to the reachable part of the street network.
function shortest(g: Graph, seeds: number[], onlyPark?: number) {
  const d = new Float64Array(g.nodes.length).fill(Infinity);
  const prev = new Int32Array(g.nodes.length).fill(-1);
  const heap: { n: number; t: number }[] = [];
  function push(n: number, t: number) {
    let i = heap.length;
    heap.push({ n, t });
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].t <= t) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = { n, t };
  }
  for (const n of seeds) {
    d[n] = 0;
    push(n, 0);
  }
  while (heap.length) {
    const { n, t } = heap[0],
      tail = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let j = 2 * i + 1;
        if (j + 1 < heap.length && heap[j + 1].t < heap[j].t) j++;
        if (heap[j].t >= tail.t) break;
        heap[i] = heap[j];
        i = j;
      }
      heap[i] = tail;
    }
    if (t !== d[n]) continue;
    for (const id of g.nodes[n].edges) {
      const e = g.edges[id];
      if (onlyPark !== undefined && e.park !== onlyPark) continue;
      const to = e.a === n ? e.b : e.a,
        nt = t + e.cost;
      if (nt < d[to]) {
        d[to] = nt;
        prev[to] = id;
        push(to, nt);
      }
    }
  }
  function walk(to: number): Walk {
    const steps: Step[] = [];
    let n = to;
    while (prev[n] >= 0) {
      const edge = prev[n],
        e = g.edges[edge];
      n = e.a === n ? e.b : e.a;
      steps.push({ edge, from: n });
    }
    return { from: n, to, steps: steps.reverse() };
  }
  return { d, walk };
}

function parkMode(path: RoadLink): Pick<Basis, 'kind' | 'facility' | 'widthM'> {
  const w = path.widthM ?? 0;
  if (path.role === 'avenue' && w >= 5.8) return { kind: 'track', facility: 'park-avenue', widthM: 2.5 };
  if (['entry', 'avenue', 'loop'].includes(path.role ?? '') && w >= 3.5)
    return { kind: 'shared', facility: 'park-shared', widthM: w };
  return { kind: 'dismount', facility: 'park-walk', widthM: 1 };
}
function streetMode(link: RoadLink): Pick<Basis, 'kind' | 'facility' | 'widthM'> {
  if (link.kind === 'crossing') {
    if (link.cycleCrossing === true && (link.widthM ?? 0) >= 2.5)
      return { kind: 'crossing', facility: 'cycle-crossing', widthM: link.widthM! };
    return { kind: 'dismount', facility: 'zebra', widthM: 1 };
  }
  if (link.kind === 'drive')
    return { kind: 'shared', facility: 'drive', widthM: Math.min(link.widthM ?? 2.5, 2.5) };
  return { kind: 'dismount', facility: link.kind, widthM: 1 };
}

function makeGraph(
  blocks: CityBlock[],
  streets: Street[],
  parks: Park[],
  links: RoadLink[],
  anchor: P | null,
) {
  const g = new Graph(),
    sources: Source[] = [],
    parkPairs = new Set<string>();
  const sidewalks: Source[] = [],
    landings: number[] = [];
  function source(link: RoadLink, park: number | null) {
    if (!valid(link.a) || !valid(link.b) || dist(link.a, link.b) <= EPS) return;
    if (
      link.kind !== 'crossing' &&
      streets.some((s) => {
        if (
          Math.max(s.a.x, s.b.x) < Math.min(link.a.x, link.b.x) - EPS ||
          Math.max(link.a.x, link.b.x) < Math.min(s.a.x, s.b.x) - EPS ||
          Math.max(s.a.z, s.b.z) < Math.min(link.a.z, link.b.z) - EPS ||
          Math.max(link.a.z, link.b.z) < Math.min(s.a.z, s.b.z) - EPS
        )
          return false;
        return segmentDistance(link.a, link.b, s.a, s.b) <= EPS;
      })
    )
      return;
    const a = g.node(link.a),
      b = g.node(link.b),
      k = edgeKey(a, b);
    if (park === null && parkPairs.has(k)) return;
    if (park !== null) parkPairs.add(k);
    const mode = park === null ? streetMode(link) : parkMode(link);
    const blockId = park ?? (link.blockId !== undefined && link.blockId >= 0 ? link.blockId : null);
    let pavement = link.widthM ?? 0;
    if (link.kind === 'sidewalk' && !pavement) {
      // Only needed for a waterfront point inside the pavement but off its centreline.
      if (anchor && dist(anchor, project(anchor, link.a, link.b)) <= 2) {
        const mid = mix(link.a, link.b, 0.5);
        let best = Infinity;
        for (const s of streets) {
          const w = sidewalkWidth(s.width / 2);
          const mismatch = Math.abs(dist(mid, project(mid, s.a, s.b)) - (s.width + w) / 2);
          if (mismatch < 0.08 && mismatch < best) {
            pavement = w;
            best = mismatch;
          }
        }
      }
    }
    const raw = { ...mode, a, b, park, blockId, pavement, role: link.role };
    sources.push(raw);
    if (link.kind === 'sidewalk') sidewalks.push(raw);
    if (link.kind === 'crossing') {
      landings.push(a, b);
      g.nodes[a].landing = g.nodes[b].landing = true;
    }
  }
  for (const p of parks) for (const l of p.paths) source(l, p.blockId);
  for (const l of links) source(l, null);

  function attach(at: P, allowPavement: boolean, owner: number | null): number | null {
    if (!valid(at)) return null;
    let nearest: Source | null = null,
      nearestPoint = at,
      best = Infinity;
    for (const s of sidewalks) {
      if (owner !== null && s.blockId !== null && owner !== s.blockId) continue;
      const a = g.nodes[s.a].p,
        b = g.nodes[s.b].p;
      const q = project(at, a, b),
        delta = dist(at, q);
      // Off-axis attachments may only move across the width of the same paved rectangle.
      const along = (at.x - a.x) * (b.x - a.x) + (at.z - a.z) * (b.z - a.z);
      const onStrip = along >= 0 && along <= dist(a, b) ** 2 && delta < s.pavement / 2 - 0.05;
      if (delta < best && (delta <= EPS || (allowPavement && onStrip))) {
        nearest = s;
        nearestPoint = q;
        best = delta;
      }
    }
    if (!nearest) return landings.find((n) => dist(g.nodes[n].p, at) <= EPS) ?? null;
    const base = g.node(nearestPoint),
      tip = g.node(at);
    if (base !== tip) g.add(tip, base, { ...nearest, kind: 'dismount', facility: 'landing', widthM: 1 });
    return tip;
  }
  const waterfront = anchor ? attach(anchor, true, null) : null;
  const entries = parks.flatMap((p) =>
    p.entries.flatMap((at) => {
      const n = attach(at, false, p.blockId);
      return n === null ? [] : [{ n, park: p.blockId }];
    }),
  );
  for (const s of sources) {
    const a = g.nodes[s.a].p,
      b = g.nodes[s.b].p;
    const roadCrossing = s.facility === 'zebra' || s.facility === 'cycle-crossing';
    // Split true T junctions, never two crossing lines without a common graph vertex.
    // Zebra interiors have no turning points.
    const ids = roadCrossing
      ? [s.a, s.b]
      : g
          .nearby(a, b)
          .filter((i) => dist(g.nodes[i].p, project(g.nodes[i].p, a, b)) <= EPS)
          .sort((i, j) => dist(a, g.nodes[i].p) - dist(a, g.nodes[j].p));
    for (let i = 1; i < ids.length; i++) g.add(ids[i - 1], ids[i], s);
    if (s.facility === 'sidewalk')
      for (const i of ids) {
        const n = g.nodes[i];
        n.public = true;
        if (s.blockId !== null) n.owners.add(s.blockId);
      }
  }
  // Old links can be untagged. A ring node can still identify its real frontage.
  const ownerless = g.nodes.filter((n) => n.public && !n.owners.size);
  for (const n of ownerless) {
    for (const b of blocks) {
      if (b.poly.length < 3) continue;
      const hit = b.poly.every((p, i) => {
        const q = b.poly[(i + 1) % b.poly.length];
        return (q.x - p.x) * (n.p.z - p.z) - (q.z - p.z) * (n.p.x - p.x) >= -EPS;
      });
      if (hit) {
        n.owners.add(b.id);
        break;
      }
    }
  }
  return { g, waterfront, entries };
}

type Trip = { from: number; to: number; walk: Walk };
/** Destinations and steps are indices into this result. A reverse step traverses b -> a.
 * widthM is the routed strip (1 m for walking a bike). Use facility to paint dedicated strips
 * only. Drive and sidewalk segments already have a surface in the city plan.
 */
export function cycleNetwork(
  blocks: CityBlock[],
  streets: Street[],
  parks: Park[],
  links: RoadLink[],
  waterfrontAnchor: P | null,
  random: Random,
  portals: readonly TransitPortal[] = [],
): CycleNetwork {
  const { g, waterfront, entries } = makeGraph(blocks, streets, parks, links, waterfrontAnchor);
  const out: CycleNetwork = {
    paths: [],
    routes: [],
    signs: [],
    destinations: [],
    waterfront: !waterfrontAnchor ? 'absent' : waterfront === null ? 'unattached' : 'attached',
    waterfrontParkId: null,
    parksWithoutRoute: [],
  };
  const uses = new Map(blocks.map((b) => [b.id, b.use]));
  const parksById = new Set(parks.map((p) => p.blockId));
  const pending = new Set(entries.map((e) => e.park)),
    served = new Set<number>();
  const trips: Trip[] = [],
    stopNodes: number[] = [];
  const stopIds = new Map<string, number>();
  const jitter = g.nodes.map(() => random());
  function stop(n: number, kind: CycleStop['kind'], blockId: number | null) {
    const key = [n, kind, blockId].join(':'),
      found = stopIds.get(key);
    if (found !== undefined) return found;
    const id = out.destinations.length;
    out.destinations.push({
      kind,
      at: g.nodes[n].p,
      blockId,
      landUse: blockId === null ? undefined : uses.get(blockId),
    });
    stopIds.set(key, id);
    stopNodes.push(n);
    return id;
  }
  function ownerOf(n: Node) {
    const ids = [...n.owners];
    return ids.find((id) => !parksById.has(id)) ?? ids[0] ?? null;
  }
  function attraction(n: Node) {
    const id = ownerOf(n),
      use = id === null ? undefined : uses.get(id);
    return (
      (use === 'education' || use === 'employment' ? 8 : use === 'historic' ? 3 : 0) +
      (n.landing ? 2 : 0) -
      (id !== null && parksById.has(id) ? 12 : 0)
    );
  }
  function frontage(from: number) {
    const n = stopNodes[from],
      search = shortest(g, [n]);
    let at = -1,
      score = -Infinity;
    for (let i = 0; i < g.nodes.length; i++) {
      const t = search.d[i],
        node = g.nodes[i];
      if (!node.public || !Number.isFinite(t) || t < 5) continue;
      const s = attraction(node) - Math.abs(Math.log(t / 170)) + jitter[i] * 0.02;
      if (s > score) {
        at = i;
        score = s;
      }
    }
    if (at < 0) return false;
    const to = stop(at, 'frontage', ownerOf(g.nodes[at]));
    trips.push({ from, to, walk: search.walk(at) });
    return true;
  }
  function insidePark(gate: number, id: number) {
    const search = shortest(g, [stopNodes[gate]], id);
    let score = -Infinity,
      best: Step | null = null;
    for (const [i, e] of g.edges.entries()) {
      if (e.park !== id || e.role !== 'avenue') continue;
      const from = search.d[e.a] < search.d[e.b] ? e.a : e.b;
      if (!Number.isFinite(search.d[from])) continue;
      const s = (e.kind === 'track' ? 100000 : 0) + search.d[from] + e.metres / 4.5;
      if (s > score) {
        score = s;
        best = { edge: i, from };
      }
    }
    if (!best) return;
    const e = g.edges[best.edge],
      walk = search.walk(best.from);
    walk.to = best.from === e.a ? e.b : e.a;
    walk.steps.push(best);
    const to = stop(walk.to, 'park-alley', id);
    trips.push({ from: gate, to, walk });
    served.add(id);
  }

  // Grow one component at a time. Every park becomes a root only at a gate reached physically.
  // Distinct gates of a park are never connected by a free jump.
  function connect(root: number) {
    let roots = [root],
      attached = 0;
    while (pending.size) {
      const search = shortest(
        g,
        roots.map((id) => stopNodes[id]),
      );
      let best: (typeof entries)[number] | undefined,
        cost = Infinity;
      for (const e of entries)
        if (pending.has(e.park) && search.d[e.n] < cost) {
          best = e;
          cost = search.d[e.n];
        }
      if (!best) break;
      pending.delete(best.park);
      const walk = search.walk(best.n),
        to = stop(best.n, 'park-entry', best.park);
      const from = roots.find((id) => stopNodes[id] === walk.from)!;
      trips.push({ from, to, walk });
      served.add(best.park);
      const src = out.destinations[from];
      if (src.kind === 'waterfront') out.waterfrontParkId = best.park;
      if (src.kind === 'park-entry' && src.blockId !== null) served.add(src.blockId);
      insidePark(to, best.park);
      roots = out.destinations[root].kind === 'waterfront' && !attached ? [to] : [...roots, to];
      attached++;
    }
    return attached;
  }
  if (waterfront !== null) {
    const root = stop(waterfront, 'waterfront', null);
    if (!connect(root)) frontage(root);
  }
  while (pending.size) {
    const id = pending.values().next().value!;
    pending.delete(id);
    // Prefer a gate whose component reaches another park; gates can be isolated in a partial map.
    const options = entries.filter((e) => e.park === id);
    let gate = options[0].n,
      best = -Infinity;
    for (const e of options) {
      const search = shortest(g, [e.n]);
      const others = entries.filter((o) => pending.has(o.park) && Number.isFinite(search.d[o.n])).length;
      const publicCount = g.nodes.reduce(
        (m, n, i) => m + (n.public && Number.isFinite(search.d[i]) ? 1 : 0),
        0,
      );
      const score = others * (g.nodes.length + 1) + publicCount + jitter[e.n] * 0.1;
      if (score > best) {
        best = score;
        gate = e.n;
      }
    }
    const root = stop(gate, 'park-entry', id);
    if (frontage(root)) served.add(id);
    insidePark(root, id);
    connect(root);
  }
  if (waterfront === null && !entries.length) {
    let root = -1,
      best = -Infinity;
    g.nodes.forEach((n, i) => {
      if (!n.public || !n.edges.length) return;
      const score = attraction(n) + jitter[i];
      if (score > best) {
        root = i;
        best = score;
      }
    });
    if (root >= 0) frontage(stop(root, 'frontage', ownerOf(g.nodes[root])));
  }
  // connectTransit already split the sidewalk at each entrance. Only route to that
  // exact graph vertex. A station across the road still needs a legal crossing.
  const hubs = [...new Set(stopNodes)];
  if (hubs.length && portals.length) {
    const reach = shortest(g, hubs);
    for (const p of portals) {
      if (p.kind !== 'metro-entrance') continue;
      const n = g.nearby(p.at, p.at).find(i => g.nodes[i].public && dist(p.at, g.nodes[i].p) <= EPS);
      if (n === undefined || !Number.isFinite(reach.d[n])) continue;
      const walk = reach.walk(n);
      const from = stopNodes.indexOf(walk.from);
      const to = stop(n, 'metro-entrance', p.blockId);
      out.destinations[to].portalId = p.id;
      trips.push({ from, to, walk });
    }
  }
  out.parksWithoutRoute = [...parksById].filter((id) => !served.has(id));
  renderNetwork(g, trips, stopNodes, out);
  return out;
}

function renderNetwork(g: Graph, trips: Trip[], stopNodes: number[], out: CycleNetwork) {
  const chosen = new Set(trips.flatMap((t) => t.walk.steps.map((s) => s.edge)));
  const selectedAt = new Map<number, number[]>();
  for (const i of chosen)
    for (const n of [g.edges[i].a, g.edges[i].b]) {
      const list = selectedAt.get(n) ?? [];
      list.push(i);
      selectedAt.set(n, list);
    }
  const transfer = new Set(stopNodes);
  const shift = (p: P, dx: number, dz: number): P => ({ x: p.x + dx, z: p.z + dz });
  const ends = new Map<number, number[]>();
  const sides: number[] = [],
    sources: number[] = [];
  function piece(id: number, a: P, b: P, kind: Mode, bikeSide = 0) {
    const e = g.edges[id],
      lengthM = dist(a, b);
    if (lengthM <= EPS) return;
    ends.get(id)!.push(out.paths.length);
    out.paths.push({ a, b, kind, widthM: e.widthM, blockId: e.blockId, facility: e.facility, lengthM });
    sides.push(bikeSide);
    sources.push(id);
  }
  function continuation(id: number, n: number): number | undefined {
    const adj = selectedAt.get(n)!,
      e = g.edges[id];
    if (adj.length !== 2 || transfer.has(n)) return;
    const j = adj[0] === id ? adj[1] : adj[0],
      other = g.edges[j];
    if (other.kind !== 'track' || other.park !== e.park) return;
    const a = g.nodes[e.a === n ? e.b : e.a].p,
      b = g.nodes[other.a === n ? other.b : other.a].p,
      p = g.nodes[n].p;
    const ux = (p.x - a.x) / e.metres,
      uz = (p.z - a.z) / e.metres;
    const vx = (b.x - p.x) / other.metres,
      vz = (b.z - p.z) / other.metres;
    if (Math.abs(ux * vz - uz * vx) < 1e-8 && ux * vx + uz * vz > 0) return j;
  }
  function appendChain(id: number) {
    let edge = id,
      start = g.edges[id].a;
    for (let k = continuation(edge, start); k !== undefined; k = continuation(edge, start)) {
      edge = k;
      start = g.edges[k].a === start ? g.edges[k].b : g.edges[k].a;
    }
    const chain: Step[] = [];
    let n = start,
      length = 0;
    for (;;) {
      chain.push({ edge, from: n });
      const e = g.edges[edge];
      n = e.a === n ? e.b : e.a;
      length += e.metres;
      const next = continuation(edge, n);
      if (next === undefined) break;
      edge = next;
    }
    const a = g.nodes[start].p,
      b = g.nodes[n].p,
      span = dist(a, b);
    const ux = (b.x - a.x) / span,
      uz = (b.z - a.z) / span;
    const sign = (Math.abs(ux) >= Math.abs(uz) ? ux : uz) >= 0 ? 1 : -1;
    const taper = Math.min(7, length / 4);
    // Offset within the surveyed avenue footprint. Interpolating across source splits keeps
    // both the bicycle lane and its remaining pedestrian side continuous at collinear joins.
    let station = 0;
    for (const link of chain) {
      const e = g.edges[link.edge],
        forward = link.from === e.a,
        end = station + e.metres;
      const startP = g.nodes[link.from].p,
        endP = g.nodes[forward ? e.b : e.a].p;
      ends.set(link.edge, []);
      const cuts = [
        station,
        ...[taper, length - taper].filter((m) => length >= 12 && m > station + EPS && m < end - EPS),
        end,
      ];
      function point(m: number) {
        const base = mix(startP, endP, (m - station) / e.metres);
        const offset = length >= 12 ? 1.35 * Math.max(0, Math.min(1, m / taper, (length - m) / taper)) : 0;
        return shift(base, -uz * sign * offset, ux * sign * offset);
      }
      if (!forward) cuts.reverse();
      for (let i = 1; i < cuts.length; i++) {
        const s = cuts[i - 1],
          t = cuts[i],
          mid = (s + t) / 2;
        const mode = length >= 12 && mid >= taper && mid <= length - taper ? 'track' : 'shared';
        piece(link.edge, point(s), point(t), mode, forward ? sign : -sign);
      }
      station = end;
    }
  }
  for (const i of chosen) {
    if (ends.has(i)) continue;
    const e = g.edges[i];
    if (e.kind === 'track') appendChain(i);
    else {
      ends.set(i, []);
      piece(i, g.nodes[e.a].p, g.nodes[e.b].p, e.kind);
    }
  }
  for (const t of trips) {
    const steps = t.walk.steps.flatMap((s) => {
      const reverse = s.from !== g.edges[s.edge].a,
        ids = ends.get(s.edge)!;
      return (reverse ? [...ids].reverse() : ids).map((pathIndex) => ({ pathIndex, reverse }));
    });
    let lengthM = 0,
      walkM = 0;
    for (const { pathIndex } of steps) {
      const p = out.paths[pathIndex];
      lengthM += p.lengthM;
      if (p.kind === 'dismount') walkM += p.lengthM;
    }
    out.routes.push({ from: t.from, to: t.to, steps, lengthM, walkM });
  }

  // Sign boundaries in both travel directions. Ordinary zebra instructions live on the route.
  const key = (p: P) => p.x.toFixed(5) + ',' + p.z.toFixed(5);
  const adjacency = new Map<string, number[]>();
  out.paths.forEach((p, i) => {
    for (const at of [p.a, p.b]) {
      const k = key(at),
        list = adjacency.get(k) ?? [];
      list.push(i);
      adjacency.set(k, list);
    }
  });
  const type = (p: CyclePath) => (p.kind === 'track' ? 2 : p.facility === 'park-shared' ? 1 : 0);
  out.paths.forEach((p, i) => {
    const regime = type(p);
    if (!regime) return;
    for (const forward of [true, false]) {
      const n = forward ? p.a : p.b,
        q = forward ? p.b : p.a;
      if (adjacency.get(key(n))!.some((j) => j !== i && type(out.paths[j]) === regime)) continue;
      const ux = (q.x - n.x) / p.lengthM,
        uz = (q.z - n.z) / p.lengthM;
      const right = sides[i] * (forward ? 1 : -1) > 0;
      const codes = regime === 1 ? ['4.5.2', '4.5.3'] : right ? ['4.5.5', '4.5.6'] : ['4.5.4', '4.5.7'];
      for (let k = 0; k < 2; k++) {
        const src = g.edges[sources[i]],
          spine = project(n, g.nodes[src.a].p, g.nodes[src.b].p);
        const dir = k === 0 ? 1 : -1,
          shoulder = src.pavement / 2 + 0.35;
        out.signs.push({
          code: codes[k],
          routeAt: n,
          at: shift(spine, -uz * dir * shoulder, ux * dir * shoulder),
          travelHeadingRad: Math.atan2(uz * dir, ux * dir),
        });
      }
    }
  });
}
