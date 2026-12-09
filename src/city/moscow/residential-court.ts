import {
  dist,
  fits,
  inside,
  inset,
  mix,
  project,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Yard,
} from './geometry.ts';
import type { Link } from './access.ts';
import { conflict, shape, type CourtyardDetails, type ParkingCourt } from './courtyard.ts';
import type { residentialLandscape } from './residential-landscape.ts';
import { localSeed } from './land-use.ts';
import { courtDriveWidth } from './street-surface.ts';

type Frontage = ReturnType<typeof residentialLandscape>;
const along = (a: P, u: P, t: number) => ({ x: a.x + u.x * t, z: a.z + u.z * t });
const direction = (a: P, b: P) => ({ x: (b.x - a.x) / dist(a, b), z: (b.z - a.z) / dist(a, b) });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const overlaps = (a: P[], b: P[]) => conflict(shape(a), shape(b));
const sections = (points: P[], kind: Link['kind'], widthM: number): Link[] =>
  points
    .slice(1)
    .flatMap((b, i) =>
      dist(points[i], b) > 0.01
        ? [{ a: points[i], b, kind, widthM, ...(kind === 'foot' ? { finish: 'asphalt' as const } : {}) }]
        : [],
    );

// Round the bend instead of intersecting straight strips at the end of the slab.
function bend(a: P, corner: P, b: P) {
  const before = direction(corner, a),
    after = direction(corner, b);
  const tangent = Math.min(6.7, dist(a, corner) * 0.45, dist(b, corner) * 0.45);
  if (dot(before, after) < -0.985 || tangent < 1) return [corner];
  const start = along(corner, before, tangent),
    end = along(corner, after, tangent);
  return Array.from({ length: 6 }, (_, i) => mix(mix(start, corner, i / 5), mix(corner, end, i / 5), i / 5));
}

/** Fit a service frontage to a real facade of the ordinary district. The other
 * buildings, street axes and parcel outline are inputs and never move. */
export function fitResidentialCourt(
  block: Block,
  houses: Building[],
  yards: Yard[],
  seed: number,
  gateAllowed: (p: P) => boolean,
) {
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 0.4),
  );
  const sidewalk = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) / 2),
  );
  if (boundary.length < 3) return null;
  const walls = houses.map((h) => h.poly);
  const facades = houses
    .filter((h) => h.kind === 'house')
    .flatMap((h) =>
      h.poly.flatMap((p, i) => {
        const q = h.poly[(i + 1) % h.poly.length],
          length = dist(p, q);
        if (length < 34) return [];
        const doors = h.doors
          .map((at, index) => ({ at, index }))
          .filter((d) => dist(d.at, project(d.at, p, q)) < 0.03);
        if (doors.length < 2) return [];
        const u = direction(p, q),
          n = { x: -u.z, z: u.x };
        const outward = inside(along(mix(p, q, 0.5), n, 0.15), h.poly) ? { x: -n.x, z: -n.z } : n;
        const axis = { x: outward.z, z: -outward.x };
        const origin = dot(axis, u) > 0 ? p : q;
        return [{ h, origin, outward, axis, length, doors, key: localSeed(h.id + '/' + i, seed) }];
      }),
    )
    .sort((a, b) => Math.min(b.length, 84) - Math.min(a.length, 84) || a.key - b.key);
  for (const { h, origin, outward, axis, length, doors, key } of facades) {
    const at = (s: number, v: number) => along(along(origin, axis, s), outward, v);
    const box = (s0: number, v0: number, s1: number, v1: number) => [
      at(s0, v0),
      at(s1, v0),
      at(s1, v1),
      at(s0, v1),
    ];
    const station = (p: P) => dot({ x: p.x - origin.x, z: p.z - origin.z }, axis);
    const sorted = doors.map((d) => ({ ...d, s: station(d.at) })).sort((a, b) => a.s - b.s);
    const low = Math.max(1.7, sorted[0].s - 7),
      high = Math.min(length - 1.7, sorted.at(-1)!.s + 7);
    const walkV = 4.2 + (key % 5) * 0.13,
      driveV = walkV + courtDriveWidth / 2 + 0.9;
    const half = courtDriveWidth / 2,
      blockWalls = houses.filter((other) => other !== h).map((other) => other.poly);
    const grounds = box(low - 0.2, 0.08, high + 0.2, driveV + half + 0.25);
    if (!fits(grounds, boundary, [h.poly], 0.02) || !fits(grounds, boundary, blockWalls, 1.3)) continue;
    const road = (s: number) => at(s, driveV);
    // Select a real street outside either end. Every mouth starts normal to the
    // sidewalk, even when the facade and street axes meet obliquely.
    function mouth(sign: number) {
      const stop = sign < 0 ? low : high,
        end = road(stop),
        into = along(end, axis, -sign * 3);
      const options: { points: P[]; sidewalk: P; cost: number }[] = [];
      for (let i = 0; i < block.poly.length; i++) {
        const a = block.poly[i],
          b = block.poly[(i + 1) % block.poly.length],
          u = direction(a, b),
          n = { x: -u.z, z: u.x };
        for (const extension of [3, 9, 16, 24]) {
          const corner = road(stop + sign * extension),
            gate = project(corner, a, b),
            depth = dist(corner, gate);
          if (depth < block.widths[i] + sidewalkWidth(block.widths[i]) + 3 || depth > 95 || !gateAllowed(gate))
            continue;
          if (Math.min(dist(a, gate), dist(b, gate)) < Math.max(14, block.widths[i] + 7)) continue;
          if (dot(n, axis) * sign > 0.38) continue;
          const sw = along(gate, n, block.widths[i] + sidewalkWidth(block.widths[i]) / 2);
          if (!sidewalk.some((p, j) => dist(sw, project(sw, p, sidewalk[(j + 1) % sidewalk.length])) < 0.0001))
            continue;
          const ray = direction(gate, corner);
          if (dot(ray, n) < 0.999) continue;
          const land = along(gate, n, block.widths[i] + sidewalkWidth(block.widths[i]) + 0.75);
          const points = [gate, sw, land, ...bend(land, corner, into), end].filter(
            (p, i, a) => i === 0 || dist(a[i - 1], p) > 0.03,
          );
          if (
            points.some(
              (p, i) =>
                i > 0 && walls.some((poly) => conflict(shape([points[i - 1], p], half + 0.65), shape(poly))),
            )
          )
            continue;
          if (points.slice(3).some((p) => !inside(p, boundary))) continue;
          if (
            yards.some(
              (y) =>
                y.kind === 'pitch' &&
                points.some((p, i) => i > 0 && conflict(shape([points[i - 1], p], half + 0.4), shape(y.poly))),
            )
          )
            continue;
          options.push({ points, sidewalk: sw, cost: depth + extension + 0.9 * block.widths[i] });
        }
      }
      return options.sort((a, b) => a.cost - b.cost)[0];
    }
    const near = mouth(-1),
      far = mouth(1);
    if (!near && !far) continue;
    const reverse = !!far && (!near || far.cost < near.cost);
    const first = (reverse ? far : near)!,
      other = reverse ? near : far;
    const through = other && key % 3 !== 0 && dist(first.points[0], other.points[0]) > 24 ? other : undefined;
    const end = reverse ? low : high;
    const turn = box(Math.max(low - 3, end - 6), driveV - half - 0.04, Math.min(high + 3, end + 6), driveV + 9.3);
    if (!through && !fits(turn, boundary, walls, 1.2)) continue;
    const mid = (low + high) / 2;
    const lateral = (p: P) => dot({ x: p.x - origin.x, z: p.z - origin.z }, outward);
    // Reuse the play parcel reserved with these buildings. Its boundaries
    // tell us which way the equipment and the shaded seating can expand.
    const existing = yards
      .filter((y) => y.kind === 'play')
      .map((y) => {
        const x = y.poly.map(station),
          v = y.poly.map(lateral);
        return {
          s: (Math.min(...x) + Math.max(...x)) / 2,
          v: Math.min(...v),
          length: Math.max(...x) - Math.min(...x),
          depth: Math.max(...v) - Math.min(...v),
        };
      })
      .filter(
        (y) =>
          y.s > low + 9 &&
          y.s < high - 9 &&
          y.v >= driveV + half + 6.6 &&
          y.v < driveV + 28 &&
          y.length < 35 &&
          y.depth < 25,
      )
      .sort((a, b) => Math.abs(a.s - mid) - Math.abs(b.s - mid));
    const fallbacks = [0, -0.17, 0.17].flatMap((shift) =>
      [8, 12, 16].map((offset) => ({
        s: mid + (high - low) * shift,
        v: driveV + half + offset,
        length: Math.min(25, (high - low) * 0.43),
        depth: 11.5 + (key % 4),
      })),
    );
    const activity = [...existing, ...fallbacks]
      .map(({ s, v, length, depth }) => {
        const left = s - length / 2,
          right = s + length / 2;
        // A set-back corner shelters a quieter play bay. The long edge opposite
        // the house remains clear of seats and cars at the actual gate.
        const poly = [
          at(left, v + 2.6),
          at(left + 2.6, v),
          at(right - 2.1, v),
          at(right, v + 2.1),
          at(right, v + depth - 2),
          at(right - 2, v + depth),
          at(s - 1.6, v + depth),
          at(s - 4, v + depth - 2.3),
          at(left + 2.4, v + depth - 2.3),
          at(left, v + depth - 4.7),
        ];
        return { s, v, length, poly };
      })
      .find(
        (site) =>
          fits(site.poly, boundary, walls, 2.1) &&
          (!through ? !overlaps(site.poly, turn) : true) &&
          !yards.some((y) => y.kind === 'pitch' && overlaps(y.poly, site.poly)),
      );
    if (!activity) continue;
    const playLength = activity.length;
    const blockedPolys: P[][] = [activity.poly, ...(!through ? [turn] : [])];
    const cross = activity.s;
    const walk = sorted.map((d) => at(d.s, walkV));
    const walkKnots = [low, high, cross, ...sorted.map((d) => d.s)].sort((a, b) => a - b);
    const roadKnots = [low, cross, high];
    const links: Link[] = [
      ...sections(first.points, 'drive', courtDriveWidth),
      ...sections(roadKnots.map(road), 'drive', courtDriveWidth),
    ];
    if (through) links.push(...sections(through.points, 'drive', courtDriveWidth));
    links.push(
      ...sections(
        walkKnots.map((s) => at(s, walkV)),
        'foot',
        1.85,
      ),
    );
    for (const [j, d] of sorted.entries()) links.push(...sections([d.at, walk[j]], 'foot', 1.8));
    links.push(...sections([at(cross, walkV), road(cross), at(cross, activity.v + 0.9)], 'foot', 1.75));
    const bays: ParkingCourt[] = [];
    for (const [lo, hi] of [
      [low + 2.6, cross - 3.1],
      [cross + 3.1, high - 2.6],
    ]) {
      const clearance = through ? 2.5 : 7.8;
      const s0 = !through && reverse ? Math.max(lo, low + clearance) : lo,
        s1 = !through && !reverse ? Math.min(hi, high - clearance) : hi;
      const count = Math.min(5 + ((key + bays.length) % 3), Math.floor((s1 - s0) / 2.75));
      if (count < 2) continue;
      const start = (s0 + s1 - count * 2.75) / 2;
      const nearV = driveV + half - 0.05,
        farV = nearV + 5.66;
      const row = box(start, nearV, start + count * 2.75, farV);
      if (!fits(row, boundary, [...walls, ...blockedPolys], 0.5)) continue;
      const centre = road(start + (count * 2.75) / 2);
      bays.push({
        markings: 'none',
        spaces: Array.from({ length: count }, (_, j) => ({
          poly: box(start + j * 2.75, nearV, start + (j + 1) * 2.75, farV),
          at: at(start + (j + 0.5) * 2.75, (nearV + farV) / 2 + 0.17),
          headingRad: Math.atan2(outward.z, outward.x),
        })),
        aisle: box(start, driveV - half, start + count * 2.75, nearV),
        connection: {
          at: centre,
          aisleAt: centre,
          driveIndex: -1,
          poly: box(start, driveV, start + count * 2.75, nearV),
        },
      });
      blockedPolys.push(row);
    }
    if (!bays.length) continue;
    const footprint = [
      grounds,
      ...blockedPolys,
      ...links
        .filter((l) => l.kind === 'drive')
        .map((l) => {
          const u = direction(l.a, l.b),
            n = { x: -u.z, z: u.x };
          return [along(l.a, n, -half), along(l.b, n, -half), along(l.b, n, half), along(l.a, n, half)];
        }),
    ];
    // Preserve all unaffected play, nursery and garden plots. Their ordinary
    // gate planner can reuse the links laid out here.
    const remaining = yards.filter((y) => !footprint.some((poly) => overlaps(poly, y.poly)));
    if (remaining.length < yards.length && yards.some((y) => y.kind === 'pitch' && !remaining.includes(y)))
      continue;
    const entry = sorted.reduce((a, b) => (Math.abs(a.s - cross) < Math.abs(b.s - cross) ? a : b));
    const drivePath = [
      ...first.points,
      road(cross),
      road(end),
      ...(through ? through.points.slice(0, -1).reverse() : []),
    ];
    const walkPath = [at(cross, driveV + half + 0.5), road(cross), at(cross, walkV), at(entry.s, walkV), entry.at];
    const frontage: Frontage = { gardens: [], pavements: [], seats: [] };
    const bearing = Math.atan2(axis.z, axis.x);
    for (const [i, d] of sorted.entries()) {
      const useSeat = (i + key) % 3 !== 1,
        sign = d.s - mid < 0 ? 1 : -1;
      const porch = box(d.s - 1.55, 0.02, d.s + 1.55, walkV - 0.3);
      frontage.pavements.push({ poly: porch, building: h.id, kind: 'landing', bearing });
      if (useSeat) {
        const s = d.s + sign * 3.1,
          v = walkV - 1.72;
        const pad = box(s - 1.71, v - 0.63, s + 1.71, walkV - 0.6);
        const bin = at(s + sign * 1.25, v);
        frontage.pavements.push({ poly: pad, building: h.id, kind: 'landing', bearing });
        frontage.seats.push({
          building: h.id,
          door: d.index,
          at: at(s, v),
          angle: bearing,
          length: 1.55,
          bin,
          footprints: [
            box(s - 0.84, v - 0.32, s + 0.84, v + 0.32),
            box(s + sign * 1.25 - 0.23, v - 0.23, s + sign * 1.25 + 0.23, v + 0.23),
          ],
        });
      }
      for (const side of [-1, 1]) {
        const bound =
          side < 0
            ? i
              ? (sorted[i - 1].s + d.s) / 2 + 0.3
              : low
            : i + 1 < sorted.length
              ? (sorted[i + 1].s + d.s) / 2 - 0.3
              : high;
        const start = d.s + side * (side === sign && useSeat ? 4.95 : 2.71);
        const s0 = Math.min(start, bound),
          s1 = Math.max(start, bound);
        if ((bound - start) * side < 2) continue;
        const depth = walkV - 1.38 - ((key + i * 3) % 4) * 0.18;
        const poly = box(s0, 0.4, s1, depth);
        const length = s1 - s0,
          dense = (key + 2 * i + side) % 4 !== 0;
        const count = dense ? Math.min(7, Math.floor(length / 0.85)) : 1;
        const shrubs = Array.from({ length: count }, (_, j) => {
          const t = count === 1 ? 0.39 : 0.13 + (0.7 * j) / (count - 1);
          return {
            at: at(s0 + length * t, 1.04 + 0.56 * Math.sin(2.4 * j + 0.7 * i)),
            heightM: 0.56 + 0.66 * Math.sin(Math.PI * t) + ((key + i + j) % 3) * 0.15,
            lilac: (key + i + side) % 3 === 1 && j % 3 !== 2,
          };
        });
        frontage.gardens.push({
          poly,
          building: h.id,
          door: d.index,
          fabric: 'micro',
          rail: (i + key + side) % 3 !== 0 ? { a: at(s0, depth), b: at(s1, depth) } : undefined,
          shrubs,
          seed: key + i,
        });
      }
    }
    // A seat in its own widened entrance apron faces the children's area.
    // Leave the actual gate corridor free on both sides of the fence.
    const waiting = at(cross + 3.1, activity.v - 1.6);
    const waitingPad = box(cross - 0.8, activity.v - 2.6, cross + 4.9, activity.v - 0.4);
    if (fits(waitingPad, boundary, [...walls, ...blockedPolys], 0.15)) {
      frontage.pavements.push({ poly: waitingPad, building: h.id, kind: 'landing', bearing });
      frontage.seats.push({
        building: h.id,
        door: entry.index,
        at: waiting,
        angle: bearing,
        length: 1.75,
        bin: at(cross + 4.42, activity.v - 1.5),
        footprints: [
          box(cross + 2.18, activity.v - 1.95, cross + 4.02, activity.v - 1.27),
          box(cross + 4.2, activity.v - 1.72, cross + 4.64, activity.v - 1.28),
        ],
      });
      blockedPolys.push(waitingPad);
    }
    // Trees survived in the apron gaps, at the back of parking pockets, and in
    // several (not all) front gardens. Grow mature crowns away from the wall.
    const specimenSites = bays.flatMap((bay) => {
      const first = station(bay.spaces[0].at),
        last = station(bay.spaces.at(-1)!.at);
      return [
        { s: first - 2.85, v: driveV + half + 1.55 },
        { s: last + 2.9, v: driveV + half + 2.1 },
        { s: (first + last) / 2 + 1.4, v: driveV + half + 7.05 },
      ];
    });
    for (const [j, d] of sorted.entries())
      if (j % 3 !== key % 3) {
        const next = sorted[j + 1];
        if (next)
          specimenSites.push({ s: (d.s + next.s) / 2 + ((key % 4) - 1.5) * 0.45, v: 1.75 + (j % 2) * 0.55 });
      }
    const treeSites = [
      ...specimenSites,
      { s: low + 1, v: driveV + half + 1.9 },
      { s: mid - 5.8, v: driveV + half + 2.8 },
      { s: mid + 4.5, v: driveV + half + 2.1 },
      { s: high - 1, v: driveV + half + 3.3 },
      { s: cross - playLength / 2 - 3.5, v: activity.v + 4.2 },
      { s: cross - playLength / 2 - 6.2, v: activity.v + 8.8 },
      { s: cross + playLength / 2 + 3.5, v: activity.v + 8.0 },
    ]
      .map(({ s, v }, i) => ({
        at: at(s, v),
        size: 8.6 + ((i + key) % 5) * 1.08,
        heading: Math.atan2(outward.z, outward.x) + (v > driveV ? Math.PI : 0),
      }))
      .filter((t) => inside(t.at, boundary));
    const shrubSites = [-1, 1]
      .flatMap((side) =>
        [0, 1.3, 2.7, 5.6, 6.8].map((v, i) => ({
          at: at(cross + side * (playLength / 2 + 1.25 + (i % 2) * 0.4), activity.v + v),
          heightM: 0.6 + ((key + i) % 5) * 0.13,
          lilac: i % 3 === 0,
        })),
      )
      .filter((s) => inside(s.at, boundary));
    return {
      building: h,
      doors: sorted.map((d) => d.at),
      walkEnds: [at(low, walkV), at(high, walkV)],
      links,
      bays,
      remainingYards: [...remaining, { kind: 'play' as const, poly: activity.poly }],
      frontage,
      footprint,
      blockedPolys,
      sidewalks: [first.sidewalk, ...(through ? [through.sidewalk] : [])],
      meta: {
        blockId: block.id,
        buildingId: h.id,
        doorIndex: entry.index,
        door: entry.at,
        gate: first.points[0],
        drivePath,
        walkPath,
        frontage: { a: at(low, 0), b: at(high, 0) },
        outward,
        turningHead: through ? null : turn,
        accessType: through ? ('through' as const) : ('turnaround' as const),
        play: activity.poly,
      },
      treeSites,
      shrubSites,
    };
  }
  return null;
}

export type ResidentialCourt = NonNullable<ReturnType<typeof fitResidentialCourt>>;

export function finishResidentialCourt(
  court: ResidentialCourt,
  details: CourtyardDetails,
  links: Link[],
  houses: Building[],
) {
  const reserved = court.footprint.map((poly) => shape(poly, 0.35));
  function clear(points: P[], radius: number) {
    const s = shape(points, radius);
    return !reserved.some((r) => conflict(s, r));
  }
  details.parking = details.parking.filter((lot) =>
    [lot.aisle, lot.connection.poly, ...lot.spaces.map((s) => s.poly)].every((poly) => clear(poly, 0.35)),
  );
  for (const bay of court.bays) {
    const anchor = bay.connection.at;
    bay.connection.driveIndex = links.findIndex(
      (l) => l.kind === 'drive' && dist(anchor, project(anchor, l.a, l.b)) < 0.001,
    );
    if (bay.connection.driveIndex >= 0) details.parking.push(bay);
  }
  details.trees = details.trees.filter((tree) => clear([tree.at], tree.crownM * 0.24));
  details.shrubs = details.shrubs.filter((bush) => clear([bush.at], 0.6));
  function blocked(p: P, r: number) {
    return (
      court.blockedPolys.some((poly) => conflict(shape([p], r), shape(poly))) ||
      links.some((l) => dist(p, project(p, l.a, l.b)) < (l.kind === 'drive' ? courtDriveWidth / 2 : 1.0) + r) ||
      houses.some((h) => conflict(shape([p], r), shape(h.poly)))
    );
  }
  for (const shrub of court.shrubSites)
    if (!blocked(shrub.at, 0.65) && !details.shrubs.some((s) => dist(s.at, shrub.at) < 1))
      details.shrubs.push(shrub);
  for (const [i, site] of court.treeSites.entries()) {
    if (
      blocked(site.at, 0.78) ||
      details.trees.some((t) => dist(t.at, site.at) < 4.1) ||
      court.frontage.seats.some((seat) =>
        seat.footprints.some((poly) => conflict(shape([site.at], 0.8), shape(poly))),
      )
    )
      continue;
    details.trees.push({
      at: site.at,
      heightM: site.size * 1.63,
      crownM: site.size,
      species: (['birch', 'linden', 'linden', 'maple'] as const)[i % 4],
      crownHeading: site.heading,
    });
  }
}

/** Keep older landscaping on the other wings of the same slab. Doors and
 * late access spurs still take precedence over a new planted strip. */
export function mergeCourtFrontage(
  court: ResidentialCourt,
  existing: Frontage,
  links: Link[],
  houses: Building[],
): Frontage {
  const reserved = court.footprint.map((poly) => shape(poly, 0.05));
  const outside = (poly: P[]) => !reserved.some((r) => conflict(shape(poly), r));
  const radius = { foot: 1.32, drive: 3.15, sidewalk: 1.85, crossing: 2.45 };
  const clearance = [
    ...links.map((l) => shape([l.a, l.b], radius[l.kind])),
    ...houses.flatMap((h) => h.doors.map((d) => shape([d], 2.65))),
  ];
  const gardens = court.frontage.gardens.filter((g) => !clearance.some((s) => conflict(shape(g.poly), s)));
  return {
    gardens: [...existing.gardens.filter((g) => outside(g.poly)), ...gardens],
    pavements: [...existing.pavements.filter((p) => outside(p.poly)), ...court.frontage.pavements],
    seats: [...existing.seats.filter((s) => s.footprints.every(outside)), ...court.frontage.seats],
  };
}
