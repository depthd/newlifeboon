import {
  cross,
  dist,
  inside,
  inset,
  mix,
  project,
  segmentDistance,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Yard,
} from './geometry.ts';
import type { Link } from './access.ts';
import type { CourtProfile } from './court-profile.ts';
import { courtDriveWidth, driveRuns } from './street-surface.ts';
import { localSeed } from './land-use.ts';
import { shape, conflict } from './courtyard.ts';

type Span = Pick<Link, 'a' | 'b'>;
const key = (p: P) => Math.round(p.x * 100) + ',' + Math.round(p.z * 100);

export function completeCourtWalks(
  block: Block,
  houses: Building[],
  yards: Yard[],
  links: Link[],
  profile: CourtProfile,
  seed: number,
  reservedPlots: P[][] = [],
) {
  const land = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 0.15),
  );
  if (land.length < 3 || !houses.length) return;
  const barriers = [
    ...reservedPlots,
    ...houses.map((b) => b.poly),
    ...yards.filter((y) => y.kind !== 'garden').map((y) => y.poly),
  ].map((p) => shape(p));
  const clear = (a: P, b: P, w: number) => {
    const zone = shape([a, b], w / 2 + 0.1);
    return !barriers.some((x) => conflict(zone, x));
  };
  const reserve = (a: P, b: P) =>
    links.some(
      (l) =>
        l.kind === 'foot' &&
        Math.abs(cross(a, b, l.a)) < 1.6 * dist(a, b) &&
        Math.abs(cross(a, b, l.b)) < 1.6 * dist(a, b) &&
        dist(project(l.a, a, b), project(l.b, a, b)) > Math.min(3, dist(a, b) * 0.5),
    );
  const walks: Link[] = [];
  // Put the sidewalk on the side served by the most entrances, provided the
  // strip fits. A driveway remains continuous through the pedestrian crossing.
  for (const drive of driveRuns(links)) {
    const { a, b } = drive,
      length = dist(a, b);
    if (length < 12) continue;
    const nx = (a.z - b.z) / length,
      nz = (b.x - a.x) / length,
      w = profile.walk;
    const width = links[drive.parts[0]].widthM ?? courtDriveWidth;
    const point = (t: number, s: number) => ({
      x: a.x + (b.x - a.x) * t + nx * s,
      z: a.z + (b.z - a.z) * t + nz * s,
    });
    const sideScore = (sign: number) =>
      houses.reduce(
        (sum, h) =>
          sum +
          h.doors.reduce((v, p) => {
            if (cross(a, b, p) * sign <= 0) return v;
            const d = dist(p, project(p, a, b));
            return v + Math.max(0, 1 - d / 24);
          }, 0),
        0,
      );
    const first = sideScore(1) >= sideScore(-1) ? 1 : -1;
    for (const sign of [first, -first]) {
      const gap = sign * (width / 2 + w / 2 + 0.11),
        count = Math.ceil(length / 4.5);
      let from = -1,
        accepted = false;
      for (let j = 0; j <= count; j++) {
        const p = point(j / count, gap),
          q = point(Math.min(1, (j + 1) / count), gap);
        const free = j < count && [p, q].every((v) => inside(v, land)) && clear(p, q, w) && !reserve(p, q);
        if (free && from < 0) from = j;
        if (!free && from >= 0) {
          const lo = from / count,
            hi = j / count,
            start = point(lo, gap),
            end = point(hi, gap);
          from = -1;
          if (dist(start, end) < 9 || !clear(start, point(lo, 0), w) || !clear(end, point(hi, 0), w))
            continue;
          walks.push(
            { a: start, b: end, kind: 'foot', widthM: w, walkRole: 'front-walk' },
            { a: point(lo, 0), b: start, kind: 'foot', widthM: w, walkRole: 'kerb-cut' },
            { a: end, b: point(hi, 0), kind: 'foot', widthM: w, walkRole: 'kerb-cut' },
          );
          accepted = true;
        }
      }
      if (accepted) break;
    }
  }
  // The graph uses real shared vertices. Split both the new walk and the old
  // door/drive it meets, including when a T meets the middle of a long link.
  const cuts = new Map<Link, P[]>();
  const cut = (l: Link, p: P) => {
    const arr = cuts.get(l);
    if (arr) arr.push(p);
    else cuts.set(l, [p]);
  };
  for (const [j, l] of walks.entries()) {
    const lx = l.b.x - l.a.x,
      lz = l.b.z - l.a.z;
    for (const s of [...links, ...walks.slice(0, j)]) {
      const sx = s.b.x - s.a.x,
        sz = s.b.z - s.a.z,
        det = lx * sz - lz * sx;
      if (Math.abs(det) < 0.00001) continue;
      const dx = s.a.x - l.a.x,
        dz = s.a.z - l.a.z;
      const t = (dx * sz - dz * sx) / det,
        u = (dx * lz - dz * lx) / det;
      if (t < -0.00001 || t > 1.00001 || u < -0.00001 || u > 1.00001) continue;
      const p = mix(l.a, l.b, Math.min(1, Math.max(0, t)));
      cut(l, p);
      cut(s, p);
    }
  }
  links.push(...walks);
  for (const [l, points] of cuts) {
    const start = l.a,
      end = l.b;
    let last = start;
    for (const p of points.sort((a, b) => dist(start, a) - dist(start, b))) {
      if (dist(p, last) < 0.015 || dist(end, p) < 0.015) continue;
      links.push({ ...l, a: last, b: p });
      last = p;
    }
    l.a = last;
  }
  // A desire line must shorten a real walking trip. Compare its straight
  // distance with the shortest existing route between the same two nodes.
  const nodes = new Map<string, P>(),
    adj = new Map<P, { to: P; cost: number }[]>();
  function node(p: P) {
    const k = key(p),
      old = nodes.get(k);
    if (old) return old;
    nodes.set(k, p);
    adj.set(p, []);
    return p;
  }
  function connect(a: P, b: P) {
    a = node(a);
    b = node(b);
    const cost = dist(a, b);
    adj.get(a)!.push({ to: b, cost });
    adj.get(b)!.push({ to: a, cost });
  }
  for (const l of links) connect(l.a, l.b);
  // People also cut from the middle of a long path. Add possible anchors to
  // the distance graph, but split the real path only if a shortcut uses one.
  const carriers = new Map<P, Link>();
  for (const l of links.filter((l) => l.kind === 'foot')) {
    const count = Math.ceil(dist(l.a, l.b) / 14);
    let previous = l.a;
    for (let i = 1; i < count; i++) {
      const at = node(mix(l.a, l.b, i / count));
      carriers.set(at, l);
      connect(previous, at);
      previous = at;
    }
    if (count > 1) connect(previous, l.b);
  }
  const splitAnchors = new Map<Link, P[]>();
  const candidates = [
    ...new Set([
      ...carriers.keys(),
      ...links.filter((l) => l.kind === 'foot').flatMap((l) => [node(l.a), node(l.b)]),
    ]),
  ].filter((p) => inside(p, land) && clear(p, p, 1.9));
  const order = candidates.sort((a, b) => localSeed(key(a), seed) - localSeed(key(b), seed));
  const reserved: Span[] = [];
  const main = links.filter((l) => l.kind === 'drive' || l.kind === 'foot');
  const max = profile.kind === 'estate' ? 18 : profile.kind === 'panel' ? 14 : 8;
  for (const a of order) {
    if (reserved.length >= max) break;
    // Avoid a shortcut parallel to an existing path; those are verges, not routes.
    const options = candidates
      .filter((b) => {
        const d = dist(a, b);
        return d >= 10 && d <= 39;
      })
      .sort((p, q) => dist(a, p) - dist(a, q));
    for (const b of options) {
      const length = dist(a, b),
        mid = mix(a, b, 0.5);
      if (
        reserved.some((l) => segmentDistance(a, b, l.a, l.b) < 4) ||
        main.some((l) => dist(mid, project(mid, l.a, l.b)) < 3.2)
      )
        continue;
      if (!clear(a, b, 1.8)) continue;
      if (
        main.some((l) =>
          l.kind === 'drive'
            ? segmentDistance(a, b, l.a, l.b) < (l.widthM ?? courtDriveWidth) / 2 + 0.26
            : segmentDistance(mix(a, b, 0.12), mix(a, b, 0.88), l.a, l.b) < 0.9,
        )
      )
        continue;
      const best = new Map<P, number>([[a, 0]]),
        queue = [a],
        limit = length * 1.52;
      for (let n = 0; n < queue.length; n++) {
        const q = queue[n],
          d = best.get(q)!;
        for (const e of adj.get(q) ?? []) {
          const total = d + e.cost;
          if (total < limit && total < (best.get(e.to) ?? Infinity)) {
            best.set(e.to, total);
            queue.push(e.to);
          }
        }
      }
      if (best.has(b)) continue;
      const widthM = profile.kind === 'estate' ? 2.05 : profile.kind === 'service' ? 1.5 : 1.02;
      const curve = ((localSeed(key(mid), seed) % 101) / 100 - 0.5) * Math.min(3.1, length * 0.13);
      const bend = { x: mid.x - ((b.z - a.z) * curve) / length, z: mid.z + ((b.x - a.x) * curve) / length };
      const halves = [
        { a, b: bend },
        { a: bend, b },
      ];
      if (
        halves.some(
          (s) =>
            !clear(s.a, s.b, widthM) ||
            main.some(
              (l) =>
                l.kind === 'drive' &&
                segmentDistance(s.a, s.b, l.a, l.b) < (l.widthM ?? courtDriveWidth) / 2 + 0.45,
            ),
        )
      )
        continue;
      for (const s of halves) {
        links.push({
          ...s,
          kind: 'foot',
          widthM,
          walkRole: profile.kind === 'estate' ? 'promenade' : 'desire',
        });
        connect(s.a, s.b);
      }
      reserved.push({ a, b });
      for (const q of [a, b]) {
        const host = carriers.get(q);
        if (!host) continue;
        const list = splitAnchors.get(host);
        if (list) list.push(q);
        else splitAnchors.set(host, [q]);
      }
      break;
    }
  }
  for (const [host, points] of splitAnchors) {
    const start = host.a;
    for (const q of points.sort((a, b) => dist(start, b) - dist(start, a))) {
      if (dist(host.a, q) > 0.015 && dist(host.b, q) > 0.015) {
        links.push({ ...host, a: q });
        host.b = q;
      }
    }
  }
}

/** Reserve playable space for a cluster of homes before trees, parking and
 * furniture are fitted. The gate is on an existing walk, with a clear landing. */
export function addCourtGrounds(
  block: Block,
  houses: Building[],
  yards: Yard[],
  links: Link[],
  profile: CourtProfile,
) {
  if (profile.kind === 'school' || profile.kind === 'service') return;
  const homes = houses.filter((h) => h.kind === 'house');
  if (!homes.length) return;
  const land = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 1.5),
  );
  const obstacles = [
    ...houses.map((b) => shape(b.poly, 2.1)),
    ...yards.map((y) => shape(y.poly, 0.6)),
    ...links.map((l) =>
      shape(
        [l.a, l.b],
        l.kind === 'drive' ? (l.widthM ?? courtDriveWidth) / 2 + 1.6 : (l.widthM ?? 1.5) / 2 + 0.35,
      ),
    ),
  ];
  const destinations = yards
    .filter((y) => y.kind !== 'garden')
    .map((y) =>
      y.poly.reduce((c, p) => ({ x: c.x + p.x / y.poly.length, z: c.z + p.z / y.poly.length }), {
        x: 0,
        z: 0,
      }),
    );
  const sites = links
    .flatMap((l) => {
      const len = dist(l.a, l.b);
      if (l.kind !== 'foot' || len < 4.2 || l.walkRole === 'desire' || l.walkRole === 'kerb-cut') return [];
      const p = mix(l.a, l.b, 0.5),
        nearest = Math.min(...homes.flatMap((h) => h.doors.map((d) => dist(d, p))));
      if (nearest > 41 || nearest < 3) return [];
      return [{ l, p, len, score: Math.min(26, len) - Math.abs(18 - nearest) * 0.5 }];
    })
    .sort((a, b) => b.score - a.score);
  for (const { l, p, len } of sites) {
    if (destinations.some((d) => dist(d, p) < (profile.kind === 'passage' ? 63 : 54))) continue;
    const u = { x: (l.b.x - l.a.x) / len, z: (l.b.z - l.a.z) / len };
    let placed = false;
    for (const sign of [-1, 1]) {
      const at = (s: number, n: number) => ({
        x: p.x + u.x * s - sign * u.z * n,
        z: p.z + u.z * s + sign * u.x * n,
      });
      const front = (l.widthM ?? 1.45) / 2 + 1.05;
      const hash = localSeed(Math.round(p.x) + ',' + Math.round(p.z), block.id);
      const broad = profile.kind === 'estate' ? 17.2 : 14.6;
      for (const [w, d, offset] of [
        [broad + (hash % 7) * 0.55, 9.3 + ((hash >>> 4) % 6) * 0.72, 0],
        [12.4 + (hash % 5) * 0.49, 8.4, 4.2],
        [10.8, 7.8, 0],
        [8.8, 6.6, 1.4],
      ]) {
        const face = front + offset;
        const h = w / 2,
          k = profile.kind === 'estate' ? 1.5 + (hash % 3) * 0.65 : 0.45 + (hash % 4) * 0.26;
        const poly = [
          at(-h + k, face),
          at(h - k, face),
          at(h, face + k),
          at(h, face + d - k),
          at(h - k, face + d),
          at(-h + k, face + d),
          at(-h, face + d - k),
          at(-h, face + k),
        ];
        const zone = shape(poly, 0.36);
        if (!poly.every((q) => inside(q, land)) || obstacles.some((o) => conflict(zone, o))) continue;
        const gate = at(0, face),
          inner = at(0, face + 1.2),
          entry: Link = { a: p, b: gate, kind: 'foot', widthM: 1.75 };
        const approach = shape([p, inner], 0.88);
        if (
          houses.some((h) => conflict(approach, shape(h.poly))) ||
          yards.some((y) => conflict(approach, shape(y.poly))) ||
          links.some(
            (s) =>
              s.kind === 'drive' &&
              conflict(approach, shape([s.a, s.b], (s.widthM ?? courtDriveWidth) / 2 + 0.12)),
          )
        )
          continue;
        // A selected connector can have been split when a previously chosen
        // site joined it. Anchor to the current segment containing this point.
        const carrier = links.find((s) => s.kind === 'foot' && dist(p, project(p, s.a, s.b)) < 0.001);
        if (!carrier) continue;
        if (dist(p, carrier.a) > 0.005 && dist(p, carrier.b) > 0.005) {
          links.push({ ...carrier, a: p });
          carrier.b = p;
        }
        links.push(entry, { ...entry, a: gate, b: inner });
        yards.push({ poly, kind: 'play' });
        obstacles.push(zone, shape([p, inner], 1.2));
        destinations.push(at(0, face + d / 2));
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
}
