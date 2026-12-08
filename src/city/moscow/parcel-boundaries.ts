import type { DistrictLayout } from './district.ts';
import { area, cross, dist, inset, mix, project, sidewalkWidth, type P } from './geometry.ts';
import { localSeed } from './land-use.ts';
import { conflict, shape } from './courtyard.ts';
import { clipGround } from './terrain.ts';

type Span = { a: P; b: P };
type Site = 'park' | 'court' | 'verge';
type Gate = Span & { at: P; source: Span; kind: 'drive' | 'walk' };
export interface ParcelBoundary {
  blockId: number;
  kind: Site;
  spans: Span[];
  gates: Gate[];
  bollards: P[];
}

type Reservation = { poly: P[]; gap: number };
const reserve = (poly: P[], gap: number): Reservation => ({ poly, gap });
const corridor = (s: Span, gap: number) => reserve([s.a, s.b], gap);

/** Intersect the actual street-side boundary with the reserved swept areas.
 * Endpoints outside a block are allowed: an entrance starts in a travel lane. */
export function parcelBoundaries(plan: DistrictLayout): ParcelBoundary[] {
  const result: ParcelBoundary[] = [];
  const parks = plan.parks
    .filter((p) => p.status === 'ready' && p.entries.length > 1 && p.type !== 'pocket')
    .sort((a, b) => area(b.boundary) - area(a.boundary));
  const enclosedPark = parks[0];
  const blocks = plan.blocks.map((b) => {
    const houses = plan.buildings.filter((h) => h.blockId === b.id);
    const size = area(b.poly);
    const density = houses.reduce((n, h) => n + area(h.poly), 0) / size;
    return { b, houses, size, density };
  });
  const courts = blocks
    .filter(
      ({ b, houses, size, density }) =>
        b.fabric === 'estate' &&
        houses.some((h) => h.kind === 'house') &&
        density >= 0.18 &&
        size < 145000 &&
        plan.entries.some((e) => e.blockId === b.id),
    )
    .sort(
      (a, b) =>
        Number(Math.max(...b.b.widths) >= 11) - Number(Math.max(...a.b.widths) >= 11) ||
        localSeed('court/' + a.b.id, plan.seed) - localSeed('court/' + b.b.id, plan.seed),
    )
    .slice(0, Math.ceil(blocks.length / 14));
  for (const { b, houses, density } of blocks) {
    const park = plan.parks.find((p) => p.blockId === b.id);
    let kind: Site;
    if (park === enclosedPark && park) kind = 'park';
    else if (park) continue;
    else if (courts.some((c) => c.b === b)) kind = 'court';
    else if (
      b.fabric === 'micro' &&
      density > 0.05 &&
      density < 0.22 &&
      b.widths.some((w) => w >= 11) &&
      localSeed('verge/' + b.id, plan.seed) % 3 !== 0
    )
      kind = 'verge';
    else continue;
    const ring = inset(
      b.poly,
      b.widths.map((w) => w + sidewalkWidth(w) + (kind === 'park' ? 0.8 : 1)),
    );
    const links = plan.links.filter((l) => l.blockId === b.id);
    const drives = links.filter((l) => l.kind === 'drive');
    const paths = park
      ? park.paths.filter((l) => l.role === 'entry')
      : links.filter((l) => l.kind === 'foot');
    const cycles = plan.cycling.paths.filter((c) => c.blockId === b.id || c.blockId === null);
    const front = plan.frontages[b.id];
    const fixed = [
      ...houses.map((h) => reserve(h.poly, 1.1)),
      ...houses.flatMap((h) =>
        h.entrances.map((e) =>
          corridor({ a: e.at, b: { x: e.at.x + e.outward.x * 2, z: e.at.z + e.outward.z * 2 } }, 1.25),
        ),
      ),
      ...plan.yards.filter((y) => y.blockId === b.id).map((y) => reserve(y.poly, 0.65)),
      ...plan.parking
        .filter((l) => l.blockId === b.id)
        .flatMap((l) =>
          [l.aisle, l.connection.poly, ...l.spaces.map((s) => s.poly)].map((p) => reserve(p, 0.8)),
        ),
      ...front.seats.flatMap(seat => seat.footprints.map(poly => reserve(poly, 0.6))),
      ...front.gardens.map((g) => reserve(g.poly, 0.4)),
      ...plan.fences.filter((f) => f.blockId === b.id).map((f) => corridor(f, 0.6)),
      ...plan.trees.filter((t) => t.blockId === b.id).map((t) => reserve([t.at], 0.65)),
      ...plan.streetLights.map((l) => reserve([l], 0.65)),
      ...plan.signs.map((s) => reserve([s.pole], 0.65)),
      ...plan.transit.portals
        .filter((p) => p.blockId === b.id)
        .map((p) => (p.platform ? corridor(p.platform, 3.8) : reserve([p.at], 4.5))),
      ...(park?.trees ?? []).map((t) => reserve([t.at], 0.65)),
      ...(park?.furniture ?? []).map((f) => reserve([f.at], f.radiusM + 0.35)),
    ];
    const avenues = park && plan.parkAvenues[plan.parks.indexOf(park)];
    if (avenues)
      fixed.push(
        ...[...avenues.beds, ...avenues.restBays, ...avenues.entrances.flatMap((e) => e.bays)].map((v) =>
          reserve(v.poly, 0.3),
        ),
      );
    const protectedRoutes = [
      ...front.pavements.map((p) => reserve(p.poly, 0.22)),
      ...drives.map((l) => corridor(l, 3.6)),
      ...links.filter((l) => l.kind === 'foot').map((l) => corridor(l, Math.max(1.1,(l.widthM ?? 0)/2+0.12))),
      ...links.filter((l) => l.kind === 'sidewalk').map((l) => corridor(l, 0.95)),
      ...(park?.paths ?? []).map((l) => corridor(l, l.widthM / 2 + 0.25)),
      ...cycles.map((c) => corridor(c, c.widthM / 2 + 0.2)),
    ];
    const site: ParcelBoundary = { blockId: b.id, kind, spans: [], gates: [], bollards: [] };
    for (const [i, a] of ring.entries()) {
      const end = ring[(i + 1) % ring.length],
        length = dist(a, end);
      if (length < 6) continue;
      const ux = (end.x - a.x) / length,
        uz = (end.z - a.z) / length;
      const along = (p: P) => (p.x - a.x) * ux + (p.z - a.z) * uz,
        side = (p: P) => cross(a, end, p) / length;
      const at = (s: number) => ({ x: a.x + ux * s, z: a.z + uz * s });
      if (
        kind === 'verge' &&
        !b.poly.some((v, j) => {
          const to = b.poly[(j + 1) % b.poly.length];
          return (
            b.widths[j] >= 11 &&
            Math.abs(side(v) + b.widths[j] + sidewalkWidth(b.widths[j]) + 1) < 0.02 &&
            Math.abs(side(v) - side(to)) < 0.02
          );
        })
      )
        continue;
      const cuts: [number, number][] = [];
      for (const { poly, gap } of [...fixed, ...protectedRoutes]) {
        if (poly.every((p) => side(p) > gap) || poly.every((p) => side(p) < -gap)) continue;
        const band = clipGround(
          clipGround(poly, (p) => side(p) + gap),
          (p) => gap - side(p),
        );
        if (!band.length) continue;
        const stations = band.map(along);
        cuts.push([Math.min(...stations) - gap, Math.max(...stations) + gap]);
      }
      const pieces: [number, number][] = [];
      let start = 0;
      for (const [lo, hi] of cuts.sort((p, q) => p[0] - q[0])) {
        if (hi <= start || lo >= length) continue;
        if (lo > start) pieces.push([start, lo]);
        start = Math.max(start, hi);
      }
      if (start < length) pieces.push([start, length]);
      const spans = pieces.filter(([lo, hi]) => hi - lo >= 2.2);
      site.spans.push(...spans.map(([lo, hi]) => ({ a: at(lo), b: at(hi) })));
      const infillPosts: P[] = [];
      for (const route of [...drives, ...paths]) {
        const d0 = side(route.a),
          d1 = side(route.b);
        if (d0 * d1 >= 0 || Math.abs(d1 - d0) < 0.65 * dist(route.a, route.b)) continue;
        const centre = mix(route.a, route.b, d0 / (d0 - d1)),
          station = along(centre);
        const left = spans.filter((s) => s[1] < station).at(-1),
          right = spans.find((s) => s[0] > station);
        if (!left || !right || right[0] - left[1] > 18 || site.gates.some((g) => dist(g.at, centre) < 0.5))
          continue;
        const gate: Gate = {
          a: at(left[1]),
          b: at(right[0]),
          at: centre,
          source: { a: route.a, b: route.b },
          kind: route.kind === 'drive' ? 'drive' : 'walk',
        };
        site.gates.push(gate);
        // A pair either side of the walking line leaves a 1.56 m clear middle
        // passage. Keep the two-way cycle track and every service drive intact.
        if (
          gate.kind !== 'walk' ||
          cycles.some(
            (c) => c.kind === 'track' && dist(centre, project(centre, c.a, c.b)) < c.widthM / 2 + 1.6,
          )
        )
          continue;
        const sine = Math.abs(d1 - d0) / dist(route.a, route.b);
        const inner = 0.85 / sine;
        for (const sign of [-1, 1]) {
          const room = sign < 0 ? station - left[1] : right[0] - station;
          for (let d = inner; d < room - 0.18; d += 1.69) {
            const post = at(station + sign * d);
            if (
              !fixed.some((o) => conflict(shape([post], 0.1), shape(o.poly, o.gap))) &&
              drives.every((l) => dist(post, project(post, l.a, l.b)) > 3.65) &&
              paths.every((l) => dist(post, project(post, l.a, l.b)) > 0.71) &&
              cycles.every(
                (l) => dist(post, project(post, l.a, l.b)) > (l.kind === 'track' ? l.widthM / 2 + 0.2 : 0.71),
              )
            ) {
              // Two paths can fan out from one sidewalk landing. Keep each path's
              // inner posts before filling the wider gap between the fence ends.
              if (d !== inner) infillPosts.push(post);
              else if (site.bollards.every((p) => dist(p, post) > 0.18)) site.bollards.push(post);
            }
          }
        }
      }
      for (const post of infillPosts)
        if (site.bollards.every((p) => dist(p, post) > 0.62)) site.bollards.push(post);
    }
    if (site.spans.length) result.push(site);
  }
  return result;
}
