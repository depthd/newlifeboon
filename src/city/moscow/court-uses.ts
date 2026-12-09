import { area, center, dist, inside, mix, type Building, type P, type Yard } from './geometry.ts';
import type { Link } from './access.ts';
import { localSeed } from './land-use.ts';
import type { CourtProfile } from './court-profile.ts';

type Use = NonNullable<Yard['use']>;
export const courtUseNames: Record<Use, string> = {
  'young-play': 'Площадка для малышей',
  'shared-play': 'Детский городок',
  fitness: 'Площадка для занятий',
  'table-tennis': 'Настольный теннис',
  terrace: 'Площадка отдыха',
  household: 'Хозяйственная площадка',
};
export const customCourtUse = (use: Yard['use']) =>
  use === 'fitness' || use === 'table-tennis' || use === 'terrace' || use === 'household';

/** Split the usable end of a shared garden before roads and walks are routed.
 * The remaining bed keeps its own outline; no duplicate surfaces share land. */
export function sharedGardenEnds(yards: Yard[], houses: Building[]) {
  const doors = houses.filter((h) => h.kind === 'house').flatMap((h) => h.doors);
  if (!doors.length) return;
  const existing = yards.filter((y) => y.kind !== 'garden').map((y) => center(y.poly));
  const candidates = yards
    .filter((y) => y.kind === 'garden' && area(y.poly) >= 145)
    .sort((a, b) => area(b.poly) - area(a.poly));
  for (const garden of candidates) {
    const c = center(garden.poly),
      closest = doors.reduce((a, b) => (dist(c, a) < dist(c, b) ? a : b));
    if (dist(c, closest) > 38 || existing.some((p) => dist(p, c) < 45)) continue;
    const { a, b } = garden.poly
      .map((a, i) => ({ a, b: garden.poly[(i + 1) % garden.poly.length] }))
      .sort((u, v) => dist(v.a, v.b) - dist(u.a, u.b))[0];
    const len = dist(a, b);
    if (len < 10 || area(garden.poly) / len < 6.2) continue;
    const direction = (p: P) => ((p.x - c.x) * (b.x - a.x) + (p.z - c.z) * (b.z - a.z)) / len;
    const sign = direction(closest) >= 0 ? 1 : -1;
    const cuts = garden.poly.map((p) => direction(p) * sign),
      lo = Math.min(...cuts),
      hi = Math.max(...cuts);
    const line = hi - Math.min((hi - lo) * 0.48, 15.2);
    const half = (part: number) => {
      const out: P[] = [];
      for (const [i, p] of garden.poly.entries()) {
        const j = (i + 1) % garden.poly.length,
          d = part * (cuts[i] - line),
          next = part * (cuts[j] - line);
        if (d >= 0) out.push(p);
        if (d < 0 !== next < 0) out.push(mix(p, garden.poly[j], d / (d - next)));
      }
      return out;
    };
    const room = half(1),
      bed = half(-1);
    if (area(room) < 62 || area(bed) < 65) continue;
    garden.poly = bed;
    yards.push({ poly: room, kind: 'play' });
    existing.push(center(room));
  }
}

/** Allocate scarce common space by actual walking distance to groups of
 * stairwells. Opposite sides of an impassable building are different catchments.
 * The protected, surveyed and school-specific courts keep their source uses. */
export function assignCourtUses(
  yards: Yard[],
  houses: Building[],
  links: Link[],
  profile: CourtProfile,
  seed: number,
  protectedPlay?: P[],
) {
  const key = (p: P) => Math.round(p.x * 100) + ',' + Math.round(p.z * 100);
  const nodes = new Map<string, number>(),
    points: P[] = [],
    adj: { to: number; cost: number }[][] = [];
  const index = (p: P) => {
    const k = key(p),
      found = nodes.get(k);
    if (found !== undefined) return found;
    const i = points.length;
    nodes.set(k, i);
    points.push(p);
    adj.push([]);
    return i;
  };
  const feet = new Set<number>();
  for (const l of links) {
    const a = index(l.a),
      b = index(l.b),
      cost = dist(l.a, l.b) * (l.kind === 'drive' ? 1.32 : 1);
    adj[a].push({ to: b, cost });
    adj[b].push({ to: a, cost });
    if (l.kind === 'foot') {
      feet.add(a);
      feet.add(b);
    }
  }
  const doors = houses
    .filter((h) => h.kind === 'house')
    .flatMap((h) => h.doors.map((d) => ({ house: h.id, node: nodes.get(key(d)), at: d })));
  if (!doors.length || !feet.size) return;
  const schools = houses
    .filter((h) => h.kind === 'school' || h.kind === 'nursery')
    .map((h) => center(h.poly));
  const walkFrom = (gate: number) => {
    const costs = new Map([[gate, 0]]);
    const queue = [gate];
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i],
        from = costs.get(u)!;
      for (const edge of adj[u]) {
        const c = from + edge.cost;
        if (c >= 120 || c + 0.01 >= (costs.get(edge.to) ?? Infinity)) continue;
        costs.set(edge.to, c);
        queue.push(edge.to);
      }
    }
    return costs;
  };
  const sites = yards.flatMap((yard, i) => {
    if (yard.kind !== 'play') return [];
    const at = center(yard.poly),
      candidates = [...feet].filter((i) => inside(points[i], yard.poly));
    if (!candidates.length || (schools.some((s) => dist(s, at) < 27) && !yard.servedHouses)) return [];
    const gate = candidates.sort((a, b) => dist(points[a], at) - dist(points[b], at))[0];
    const costs = walkFrom(gate);
    const homes = doors
      .flatMap((d) => {
        const cost = d.node === undefined ? undefined : costs.get(d.node);
        return cost === undefined ? [] : [{ ...d, cost }];
      })
      .sort((a, b) => a.cost - b.cost);
    if (!homes.length) return [];
    const neighbours = homes.filter(d => d.cost < 90);
    yard.servedHouses = [...new Set((neighbours.length ? neighbours : homes.slice(0, 1)).map(d => d.house))];
    return [
      {
        yard,
        i,
        at,
        gate,
        costs,
        homes,
        size: area(yard.poly),
        seed: localSeed('shared-grounds-' + i, seed),
      },
    ];
  });
  if (!sites.length) return;
  const demand = new Set(doors.map((d) => d.node));
  const playing: typeof sites = [];
  function serve(site: (typeof sites)[number]) {
    site.yard.use =
      site.size > 160 && site.homes.filter((h) => h.cost < 80).length >= 4 ? 'shared-play' : 'young-play';
    for (const d of site.homes) if (d.cost < 88) demand.delete(d.node);
    playing.push(site);
  }
  for (const site of sites) if (site.yard.poly === protectedPlay) serve(site);
  const playGoal = Math.max(
    1,
    Math.min(Math.ceil(doors.length / (profile.kind === 'estate' ? 18 : 13)), Math.ceil(sites.length * 0.55)),
  );
  while (playing.length < playGoal) {
    let best: (typeof sites)[number] | undefined,
      high = 0;
    for (const site of sites) {
      if (site.yard.use || playing.some((p) => (site.costs.get(p.gate) ?? Infinity) < 50)) continue;
      const gain = site.homes.reduce(
        (sum, h) => sum + (demand.has(h.node) && h.cost < 88 ? 1 - h.cost / 120 : 0),
        0,
      );
      const score = gain * (1 + Math.min(site.size, 300) / 1300);
      if (score > high) {
        high = score;
        best = site;
      }
    }
    if (!best) break;
    serve(best);
  }
  for (const site of sites.sort((a, b) => b.size - a.size || a.i - b.i)) {
    if (site.yard.use) continue;
    const weighted: Use[] =
      profile.kind === 'estate'
        ? ['terrace', 'fitness', 'terrace', 'table-tennis']
        : ['terrace', 'fitness', 'household', 'table-tennis'];
    const options = weighted
      .map((_, j) => weighted[(j + (site.seed % weighted.length)) % weighted.length])
      .filter(
        (use) =>
          (use !== 'household' || (profile.kind === 'panel' && site.homes[0].cost < 58 && site.size < 350)) &&
          (use !== 'table-tennis' || site.size >= 74) &&
          (use !== 'fitness' || site.size >= 65),
      );
    const value = (use: Use) =>
      Math.min(145, ...sites.filter((q) => q.yard.use === use).map((q) => site.costs.get(q.gate) ?? 145));
    site.yard.use = options.sort((a, b) => value(b) - value(a))[0] ?? 'terrace';
  }
}
