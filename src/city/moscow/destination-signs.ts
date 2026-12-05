/** Data for roadside signs on a generated, right-hand-traffic Moscow street plan (x,z metres).
 * GOST R 52289-2019 §§5.1.7–8, 5.2.25, 5.6.29, 5.7.5.
 * https://protect.gost.ru/gost/details/94160176-3252-4e7d-8534-2d172e6aa0de
 */
import {
  area,
  dist,
  inside,
  project,
  segmentDistance,
  sidewalkWidth,
  type Building,
  type P,
  type Street,
} from './geometry.ts';
import type { Link } from './access.ts';

type Lot = {
  blockId: number;
  spaces: { poly: P[] }[];
  aisle?: P[];
  connection: { at: P; aisleAt: P; poly: P[] };
};
type Portal = {
  kind: 'bus-stop' | 'metro-entrance';
  siteId: string;
  at: P;
  heading: P;
  /** Supply the upstream edge if a separate platform has already been laid out. */
  platformStart?: P;
};
type Way = Link & { blockId?: number; widthM?: number };
type Code = '6.4' | '5.16' | '1.23';
type SignBase = { code: Code; targetId: string };
export interface DestinationSign extends SignBase {
  code: '6.4' | '5.16';
  kind: 'parking' | 'bus-stop';
  at: P; // Pole centre at ground level.
  facing: P; // Unit normal of the primary sign face, towards the approaching driver.
  heightM: number; // Ground to bottom edge, not the height of the pole.
  twoSided: boolean;
  /** Passenger-side start station for the stop designer, or driveway centre for a lot. */
  anchor: P;
}
export interface DestinationSignPlan {
  signs: DestinationSign[];
  unapplied: (SignBase & {
    reason:
      | 'missing-hazard-extent'
      | 'invalid-entrance'
      | 'unverified-drive'
      | 'inconsistent-stop'
      | 'unverified-stop-side'
      | 'no-clear-position';
  })[];
}

const finite = (p: P) => Number.isFinite(p.x) && Number.isFinite(p.z);
const ring = (p: P[]) => p.length >= 3 && p.every(finite) && area(p) > 0.001;
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const diff = (p: P, q: P): P => ({ x: p.x - q.x, z: p.z - q.z });
const unit = (p: P): P => {
  const d = Math.hypot(p.x, p.z);
  return { x: p.x / d, z: p.z / d };
};
const right = (u: P): P => ({ x: -u.z, z: u.x });
const move = (p: P, u: P, s: number): P => ({ x: p.x + u.x * s, z: p.z + u.z * s });
const key = (p: P) => p.x.toFixed(3) + ',' + p.z.toFixed(3);
const lineDist = (p: P, a: P, b: P) => dist(p, project(p, a, b));
const defaultRadius = { drive: 3, crossing: 2.25, foot: 1.25, sidewalk: 1.6 };

/** The returned face spans at most 0.70 m horizontally. Widths and clearances in the checks
 * apply to the entire face as well as the pole. Call after connecting the stop portals.
 */
export function destinationSigns(
  streets: Street[],
  buildings: (Building & { blockId: number })[],
  parking: Lot[],
  links: Way[],
  portals: Portal[],
): DestinationSignPlan {
  const out: DestinationSignPlan = { signs: [], unapplied: [] };
  const pavement = [
    ...buildings.map((b) => b.poly),
    ...parking.flatMap((lot) => [...lot.spaces.map((s) => s.poly), lot.connection.poly, lot.aisle ?? []]),
  ].filter(ring);
  const roads = streets.filter((s) => finite(s.a) && finite(s.b) && s.width > 0 && dist(s.a, s.b) > 0.01);
  const ways = links.filter((l) => finite(l.a) && finite(l.b) && dist(l.a, l.b) > 0.01);
  const busStops = portals.filter((p) => p.kind === 'bus-stop');
  function nearby<T>(items: T[], extent: (o: T) => P[], padding: (o: T) => number) {
    const cells = new Map<string, T[]>(),
      size = 32;
    for (const o of items) {
      const ps = extent(o),
        d = padding(o),
        xs = ps.map((p) => p.x),
        zs = ps.map((p) => p.z);
      for (
        let x = Math.floor((Math.min(...xs) - d) / size);
        x <= Math.floor((Math.max(...xs) + d) / size);
        x++
      )
        for (
          let z = Math.floor((Math.min(...zs) - d) / size);
          z <= Math.floor((Math.max(...zs) + d) / size);
          z++
        ) {
          const k = x + ',' + z;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k)!.push(o);
        }
    }
    return (at: P) => cells.get(Math.floor(at.x / size) + ',' + Math.floor(at.z / size)) ?? [];
  }
  const footprints = nearby(
      pavement,
      (p) => p,
      () => 1,
    ),
    streetsAt = nearby(
      roads,
      (s) => [s.a, s.b],
      (s) => s.width / 2 + 8,
    );
  const linksAt = nearby(
    ways,
    (l) => [l.a, l.b],
    (l) => (l.widthM ?? 8) / 2 + 4,
  );
  function place(sign: DestinationSign) {
    const { at, facing } = sign,
      axis = right(facing);
    const a = move(at, axis, -0.35),
      b = move(at, axis, 0.35);
    const close = (u: P, v: P, radius: number) => segmentDistance(a, b, u, v) < radius;
    if (out.signs.some((s) => dist(s.at, at) < 1)) return false;
    if (streetsAt(at).some((s) => close(s.a, s.b, s.width / 2 + 0.5))) return false;
    if (
      footprints(at).some(
        (poly) =>
          inside(a, poly) ||
          inside(b, poly) ||
          poly.some((p, i) => close(p, poly[(i + 1) % poly.length], 0.09)),
      )
    )
      return false;
    if (busStops.some((s) => finite(s.at) && dist(s.at, at) < 0.55)) return false;
    if (
      linksAt(at).some((l) => {
        // A bus marker may stand on the edge of a sidewalk. Keep the pole off its walking axis.
        if (l.kind === 'sidewalk' && sign.kind === 'bus-stop') return lineDist(at, l.a, l.b) < 0.58;
        const radius = (l.widthM ?? 0) > 0 ? l.widthM! / 2 : defaultRadius[l.kind];
        return close(l.a, l.b, radius + 0.09);
      })
    )
      return false;
    out.signs.push(sign);
    return true;
  }

  const groups = new Map<string, Portal[]>();
  for (const p of busStops) {
    const group = groups.get(p.siteId) ?? [];
    group.push(p);
    groups.set(p.siteId, group);
  }
  for (const siteId of [...groups.keys()].sort()) {
    const group = groups
      .get(siteId)!
      .sort(
        (a, b) =>
          a.at.x - b.at.x || a.at.z - b.at.z || a.heading.x - b.heading.x || a.heading.z - b.heading.z,
      );
    const ref = group[0];
    const target = { code: '5.16' as const, targetId: siteId };
    const travel = unit(ref.heading);
    const anchors = group
      .flatMap((p) => (p.platformStart ? [p.platformStart] : []))
      .sort((a, b) => a.x - b.x || a.z - b.z);
    // For a new stop the planner defines its start at the longitudinal station of the
    // boarding portal. No inferred length, fictitious bay or wall of a shelter is required.
    const anchor = anchors[0] ?? ref.at;
    if (
      !siteId ||
      !finite(anchor) ||
      group.some(
        (p) =>
          !finite(p.at) ||
          !finite(unit(p.heading)) ||
          dist(ref.at, p.at) > 0.1 ||
          dot(travel, unit(p.heading)) < 0.98,
      ) ||
      anchors.some((p) => !finite(p) || dist(anchor, p) > 0.1)
    ) {
      out.unapplied.push({ ...target, reason: 'inconsistent-stop' });
      continue;
    }
    const walks = ways.filter(
      (l) => l.kind === 'sidewalk' && Math.abs(dot(unit(diff(l.b, l.a)), travel)) > 0.97,
    );
    // Both the boarding point and the start must belong to this side of the same straight street.
    const candidates = roads
      .flatMap((s) => {
        const along = unit(diff(s.b, s.a)),
          alignment = dot(along, travel);
        if (Math.abs(alignment) < 0.98) return [];
        const forward = alignment > 0 ? along : { x: -along.x, z: -along.z };
        const n = right(forward),
          half = s.width / 2,
          sw = sidewalkWidth(half);
        const verified = (p: P) => {
          const station = dot(diff(p, s.a), along),
            offset = dot(diff(p, s.a), n) - half;
          return station >= 0.5 && station <= dist(s.a, s.b) - 0.5 && offset >= 0.05 && offset <= sw + 0.15;
        };
        if (
          !verified(ref.at) ||
          !verified(anchor) ||
          dot(diff(anchor, ref.at), forward) > 0.1 ||
          !walks.some((l) => lineDist(ref.at, l.a, l.b) < 0.05) ||
          !walks.some((l) => lineDist(anchor, l.a, l.b) < (anchors.length ? sw / 2 + 0.05 : 0.05))
        )
          return [];
        const curb = move(project(anchor, s.a, s.b), n, half);
        return [
          { curb, n, sw, forward, score: Math.abs(dist(ref.at, project(ref.at, s.a, s.b)) - half - sw / 2) },
        ];
      })
      .sort((a, b) => a.score - b.score);
    const site = candidates[0];
    if (!site || candidates.some((c) => dist(c.curb, site.curb) > 0.1)) {
      out.unapplied.push({ ...target, reason: 'unverified-stop-side' });
      continue;
    }
    // Prefer the back edge of a narrow sidewalk. On a wide sidewalk use its curbside strip.
    const offsets = [site.sw + 0.14, 0.94].filter((s) => s - 0.35 <= 2.5);
    if (
      !offsets.some((s) =>
        place({
          ...target,
          kind: 'bus-stop',
          at: move(site.curb, site.n, s),
          anchor: { ...anchor },
          facing: { x: -site.forward.x, z: -site.forward.z },
          heightM: 2.4,
          twoSided: true,
        }),
      )
    )
      out.unapplied.push({ ...target, reason: 'no-clear-position' });
  }

  const lots = parking
    .map((lot) => ({
      lot,
      id: 'parking:' + lot.blockId + ':' + key(lot.connection.at) + ':' + key(lot.connection.aisleAt),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const seen = new Set<string>();
  for (const { lot, id } of lots) {
    if (seen.has(id)) continue;
    seen.add(id);
    const target = { code: '6.4' as const, targetId: id };
    const { at, aisleAt, poly } = lot.connection,
      depth = dist(at, aisleAt);
    if (
      !finite(at) ||
      !finite(aisleAt) ||
      depth < 0.1 ||
      !ring(poly) ||
      !inside(at, poly) ||
      !lot.spaces.some((s) => ring(s.poly))
    ) {
      out.unapplied.push({ ...target, reason: 'invalid-entrance' });
      continue;
    }
    if (
      !linksAt(at).some(
        (l) =>
          l.kind === 'drive' &&
          (l.blockId === undefined || l.blockId === lot.blockId) &&
          lineDist(at, l.a, l.b) < 0.05,
      )
    ) {
      out.unapplied.push({ ...target, reason: 'unverified-drive' });
      continue;
    }
    const u = unit(diff(aisleAt, at)),
      n = right(u);
    const run = Math.min(depth, Math.max(...poly.map((p) => dot(diff(p, at), u))));
    const edge = Math.max(...poly.map((p) => dot(diff(p, at), n)));
    const facing = { x: -u.x, z: -u.z };
    const positions = [0.88, 0.82, 0.95].flatMap((t) => {
      const station = move(at, u, run * t);
      if (!inside(station, poly)) return [];
      return [0.95, 1.35, 1.85].map((offset) => move(station, n, edge + offset));
    });
    if (
      !positions.some((p) =>
        place({
          ...target,
          kind: 'parking',
          at: p,
          anchor: { ...at },
          facing,
          heightM: 2.4,
          twoSided: false,
        }),
      )
    )
      out.unapplied.push({ ...target, reason: 'no-clear-position' });
  }
  // 1.23 requires the limits of the roadside institution grounds or a documented child
  // crossing section, for the advance sign, repeat sign and length plate 8.2.1.
  for (const b of buildings
    .filter((b) => b.kind === 'school' || b.kind === 'nursery')
    .sort((a, b) => a.id.localeCompare(b.id)))
    out.unapplied.push({ code: '1.23', targetId: b.id, reason: 'missing-hazard-extent' });
  return out;
}
