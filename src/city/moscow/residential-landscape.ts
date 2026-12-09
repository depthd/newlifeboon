import {
  area,
  dist,
  inside,
  inset,
  mix,
  project,
  rect,
  sidewalkWidth,
  type Block,
  type P,
  type Yard,
} from './geometry.ts';
import { courtProfile } from './court-profile.ts';
import { localSeed, type Fabric, type LandUse } from './land-use.ts';
import { conflict, shape, type CourtyardDetails } from './courtyard.ts';
import type { DetailedBuilding, Fence } from './buildings-detail.ts';
import type { CyclePath } from './cycling.ts';
import type { Link } from './access.ts';
import type { TransitPortal } from './transit.ts';

export interface FrontGarden {
  poly: P[];
  building: string;
  door: number;
  fabric: Fabric;
  rail?: { a: P; b: P };
  shrubs: { at: P; heightM: number; lilac: boolean }[];
  seed: number;
}
export interface CourtSeat {
  building: string;
  door: number;
  at: P;
  angle: number;
  length: number;
  bin: P;
  footprints: P[][];
}
type Pavement = {
  poly: P[];
  building: string;
  kind: 'frontage' | 'landing';
  bearing: number;
  joinsSidewalk?: boolean;
};

export function residentialLandscape(
  block: Block & { fabric: Fabric; use?: LandUse },
  details: { buildings: DetailedBuilding[]; fences: Fence[] },
  yards: Yard[],
  links: Link[],
  court: CourtyardDetails,
  cycles: CyclePath[],
  portals: TransitPortal[],
  seed: number,
) {
  const profile = courtProfile(block.fabric, block.use ?? 'residential');
  const gardens: FrontGarden[] = [],
    pavements: Pavement[] = [],
    seats: CourtSeat[] = [];
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w)),
  );
  if (!details.buildings.length || !boundary.length) return { gardens, pavements, seats };
  const walls = details.buildings.map((b) => shape(b.poly, 0.72));
  const roots = [
    ...court.trees.map((t) => shape([t.at], 1.55)),
    ...court.shrubs.map((s) => shape([s.at], 0.9)),
  ];
  const occupied = [
    ...roots,
    ...yards.map((y) => shape(y.poly, 0.45)),
    ...details.fences.map((f) => shape([f.a, f.b], 0.45)),
    ...court.parking.flatMap((p) =>
      [p.aisle, p.connection.poly, ...p.spaces.map((s) => s.poly)].map((poly) => shape(poly, 0.5)),
    ),
    ...cycles.map((p) => shape([p.a, p.b], p.widthM / 2 + 0.55)),
    ...portals.map((p) => (p.platform ? shape([p.platform.a, p.platform.b], 3.2) : shape([p.at], 4.5))),
  ];
  const routes = links.map((l) =>
    shape(
      [l.a, l.b],
      Math.max(
        { foot: 1.32, drive: 3.15, sidewalk: 1.85, crossing: 2.45 }[l.kind],
        (l.widthM ?? 0) / 2 + 0.15,
      ),
    ),
  );
  const doors = details.buildings.flatMap((b) => b.entrances.map((e) => shape([e.at], 2.65)));
  const gardenSpace = [...walls, ...routes, ...doors];
  const clear = (poly: P[], exclusions: ReturnType<typeof shape>[]) => {
    const patch = shape(poly, 0.06);
    return exclusions.every((o) => !conflict(patch, o));
  };

  const driveEdges = links.filter((l) => l.kind === 'drive').map((l) => shape([l.a, l.b], 2.4));
  // Work from an actual street-facing wall to the back of the sidewalk. A long
  // facade can have a paved apron at one end and a retained tree at the other.
  if (block.fabric === 'center')
    for (const [index, house] of details.buildings.entries()) {
      const exclusions = [...occupied, ...driveEdges, ...walls.filter((_, j) => j !== index)];
      house.poly.forEach((a, i) => {
        const b = house.poly[(i + 1) % house.poly.length],
          length = dist(a, b);
        for (let j = 0; j < boundary.length; j++) {
          const c = boundary[j],
            d = boundary[(j + 1) % boundary.length];
          const e = project(a, c, d),
            f = project(b, c, d);
          const depth = Math.max(dist(a, e), dist(b, f));
          if (depth < 0.06 || depth > 10 || dist(e, f) < length * 0.96) continue;
          // A back wall can project onto the same street. Discard its inward-facing apron.
          const m = mix(a, b, 0.5),
            toward = mix(m, mix(e, f, 0.5), 0.05);
          if (inside(toward, house.poly)) continue;
          const bays = Math.max(1, Math.ceil(length / 6));
          let previousReach = 0,
            firstBay = 0;
          function outline(from: number, to: number, reach: number) {
            const u = mix(a, b, from / bays),
              v = mix(a, b, to / bays);
            return [u, v, mix(v, mix(e, f, to / bays), reach), mix(u, mix(e, f, from / bays), reach)];
          }
          // Merge adjacent runs of the same depth so paving and collision data
          // follow changes in use, without a separate polygon for every slab bay.
          for (let k = 0; k <= bays; k++) {
            // A driveway may run parallel to the street, between its sidewalk and
            // the building. End the apron at its usable edge, retaining asphalt.
            let reach = 0;
            if (k < bays) {
              if (clear(outline(k, k + 1, 1), exclusions)) reach = 1;
              else
                for (let metres = Math.floor(depth * 2) / 2; metres >= 1.5; metres -= 0.5) {
                  if (clear(outline(k, k + 1, metres / depth), exclusions)) {
                    reach = metres / depth;
                    break;
                  }
                }
            }
            if (reach === previousReach) continue;
            if (previousReach) {
              const poly = outline(firstBay, k, previousReach);
              if (area(poly) > 0.03) {
                pavements.push({
                  poly,
                  building: house.id,
                  kind: 'frontage',
                  bearing: Math.atan2(b.z - a.z, b.x - a.x),
                  joinsSidewalk: previousReach === 1,
                });
                gardenSpace.push(shape(poly, 0.25));
              }
            }
            firstBay = k;
            previousReach = reach;
          }
          break;
        }
      });
    }

  for (const [index, house] of details.buildings.entries()) {
    if (house.kind !== 'house' && house.kind !== 'shop') continue;
    for (const e of house.entrances) {
      if (e.linkIndex === null) continue;
      const n = e.outward,
        tangent = { x: -n.z, z: n.x };
      const at = (u: number, v: number) => ({
        x: e.at.x + tangent.x * u + n.x * v,
        z: e.at.z + tangent.z * u + n.z * v,
      });
      const bearing = Math.atan2(tangent.z, tangent.x);
      const modern = block.fabric === 'estate';
      const w = modern ? 2.25 : house.kind === 'shop' ? 2.1 : 1.65;
      const depth = modern ? 2.65 : 2.1;
      const landing = [at(-w, 0), at(w, 0), at(w, depth), at(-w, depth)];
      if (
        landing.every((p) => inside(p, block.poly)) &&
        clear(landing, occupied) &&
        clear(
          landing,
          walls.filter((_, j) => j !== index),
        )
      ) {
        pavements.push({ poly: landing, building: house.id, kind: 'landing', bearing });
        gardenSpace.push(shape(landing, 0.4));
      }

      const key = localSeed(house.id + '/garden/' + e.doorIndex, seed);
      if (key % 17 === 0 || e.kind === 'public') continue;
      const wallA = house.poly[e.edgeIndex],
        wallB = house.poly[(e.edgeIndex + 1) % house.poly.length];
      const first = key & 1 ? 1 : -1;
      for (const side of [first, -first]) {
        const extent = Math.max(
          ...[wallA, wallB].map((p) => side * ((p.x - e.at.x) * tangent.x + (p.z - e.at.z) * tangent.z)),
        );
        const start = 2.9 + (key % 7) * 0.19;
        const length = Math.min(extent - start - 0.8, (modern ? 8.7 : 5.2) + (key % 5) * 0.83);
        if (length < 3.4) continue;
        const point = (s: number, v: number) => at(side * (start + s * length), v);
        const rear = modern ? 1.6 : 1.32,
          front = rear + (modern ? 2.25 : 1.8);
        const poly = [
          point(0, rear),
          point(1, rear),
          point(1, front - 0.42),
          point(0.91, front),
          point(0.09, front),
          point(0, front - 0.42),
        ];
        if (!poly.every((p) => inside(p, boundary)) || !clear(poly, occupied) || !clear(poly, gardenSpace))
          continue;
        const rail =
          !modern && key % 10 < (block.fabric === 'center' ? 7 : 8)
            ? { a: point(0.1, front - 0.08), b: point(0.9, front - 0.08) }
            : undefined;
        const positions = modern && length > 6 ? [0.2, 0.46, 0.72] : [0.22, 0.54];
        const shrubs = positions.map((s, j) => ({
          at: point(s, rear + 0.52),
          heightM: modern ? 0.59 + ((key + j) % 4) * 0.06 : 0.8 + ((key + j) % 5) * 0.14,
          lilac: !modern && j === 0 && key % 3 !== 0,
        }));
        gardens.push({
          poly,
          building: house.id,
          door: e.doorIndex,
          fabric: block.fabric,
          rail,
          shrubs,
          seed: key,
        });
        gardenSpace.push(shape(poly, 0.6));
        break;
      }
    }
  }
  // Extend a real rear landing into a sitting bay. First reserve the clear
  // path from the door and every planted bed, parking aisle and garden gate.
  {
    const beds = gardens.map((g) => shape(g.poly, 0.3));
    const reserved = [...occupied, ...routes, ...doors, ...beds];
    for (const [index, house] of details.buildings.entries()) {
      if (house.kind !== 'house') continue;
      for (const e of house.entrances) {
        if (e.kind !== 'stairwell' || e.linkIndex === null) continue;
        const key = localSeed(house.id + '/court-seat/' + e.doorIndex, seed);
        if ((key % 100) / 100 >= profile.bench) continue;
        if (boundary.some((a, i) => dist(e.at, project(e.at, a, boundary[(i + 1) % boundary.length])) < 4))
          continue;
        const t = { x: e.outward.z, z: -e.outward.x };
        const point = (s: number, d: number) => ({
          x: e.at.x + s * t.x + d * e.outward.x,
          z: e.at.z + s * t.z + d * e.outward.z,
        });
        const angle = Math.atan2(t.z, t.x);
        const landing = pavements.find(
          (p) => p.kind === 'landing' && p.building === house.id && inside(point(0, 1), p.poly),
        );
        if (!landing) continue;
        const wall = [house.poly[e.edgeIndex], house.poly[(e.edgeIndex + 1) % house.poly.length]];
        const preferred = key & 1 ? 1 : -1;
        const joinWidth = block.fabric === 'estate' ? 2.25 : 1.65;
        const offsets = [joinWidth + 1.85, joinWidth + 1.2, joinWidth + 2.55];
        placement: for (const side of [preferred, -preferred])
          for (const offset of offsets) {
            const length = 1.65 + (key % 4) * 0.1;
            const end = offset + length / 2 + 0.92;
            if (!wall.some((p) => side * ((p.x - e.at.x) * t.x + (p.z - e.at.z) * t.z) > end)) continue;
            const at = point(side * offset, 0.95),
              bin = point(side * (offset + length / 2 + 0.49), 1.02);
            const footprints = [rect(at, angle, length, 0.64), rect(bin, angle, 0.41, 0.41)];
            if (footprints.some((poly) => !clear(poly, reserved))) continue;
            // Edge-match the standard housing landing (1.65 m on either side).
            const pad = [
              point(side * joinWidth, 0.48),
              point(side * end, 0.48),
              point(side * end, 2.1),
              point(side * joinWidth, 2.1),
            ];
            if (
              !pad.every((p) => inside(p, boundary)) ||
              !clear(pad, occupied) ||
              !clear(
                pad,
                walls.filter((_, j) => j !== index),
              ) ||
              !clear(pad, beds) ||
              !clear(pad, driveEdges) ||
              pavements.some(
                (p) => p.building !== house.id && p.kind === 'landing' && conflict(shape(pad), shape(p.poly)),
              )
            )
              continue;
            pavements.push({ poly: pad, building: house.id, kind: 'landing', bearing: angle });
            seats.push({ building: house.id, door: e.doorIndex, at, angle, length, bin, footprints });
            reserved.push(shape(pad, 1.5));
            break placement;
          }
      }
    }
    // At a play area the natural place to wait is a pocket off the path,
    // facing the children and leaving the gate and the through route clear.
    for (const site of yards.filter((y) => y.kind === 'play' || y.kind === 'pitch')) {
      const centre = site.poly.reduce(
        (p, q) => ({ x: p.x + q.x / site.poly.length, z: p.z + q.z / site.poly.length }),
        { x: 0, z: 0 },
      );
      if (seats.some((s) => dist(s.at, centre) < 15)) continue;
      const walks = links
        .filter((l) => l.kind === 'foot' && l.walkRole !== 'desire' && dist(l.a, l.b) > 3.8)
        .map((l) => ({ l, q: project(centre, l.a, l.b) }))
        .filter(({ q }) => dist(q, centre) < 23)
        .sort((a, b) => dist(a.q, centre) - dist(b.q, centre));
      pocket: for (const { l, q } of walks) {
        const len = dist(l.a, l.b),
          ux = (l.b.x - l.a.x) / len,
          uz = (l.b.z - l.a.z) / len;
        const along = Math.max(2, Math.min(len - 2, dist(q, l.a)));
        const p = mix(l.a, l.b, along / len),
          width = (l.widthM ?? 1.45) / 2;
        const toward = (centre.x - p.x) * -uz + (centre.z - p.z) * ux > 0 ? 1 : -1;
        for (const sign of [-toward, toward]) {
          const point = (s: number, n: number) => ({
            x: p.x + s * ux - sign * n * uz,
            z: p.z + s * uz + sign * n * ux,
          });
          const pad = [
            point(-1.85, width - 0.1),
            point(1.85, width - 0.1),
            point(1.85, width + 1.93),
            point(-1.85, width + 1.93),
          ];
          if (
            !pad.every((v) => inside(v, boundary)) ||
            !clear(pad, [...occupied, ...beds, ...walls, ...driveEdges])
          )
            continue;
          const at = point(-0.32, width + 1.35),
            bin = point(1.32, width + 1.25);
          const facing = (centre.x - at.x) * -uz + (centre.z - at.z) * ux;
          const angle = Math.atan2(uz, ux) + (facing < 0 ? Math.PI : 0);
          const footprints = [rect(at, angle, 1.8, 0.65), rect(bin, angle, 0.44, 0.44)];
          if (footprints.some((poly) => !clear(poly, reserved)) || seats.some((s) => dist(s.at, at) < 10))
            continue;
          const owner = details.buildings
            .filter((b) => b.kind === 'house')
            .flatMap((b) => b.entrances.filter((e) => e.kind === 'stairwell').map((e) => ({ b, e })))
            .sort((a, b) => dist(a.e.at, at) - dist(b.e.at, at))[0];
          if (!owner) break pocket;
          pavements.push({ poly: pad, building: owner.b.id, kind: 'landing', bearing: angle });
          seats.push({
            building: owner.b.id,
            door: owner.e.doorIndex,
            at,
            angle,
            length: 1.8,
            bin,
            footprints,
          });
          reserved.push(shape(pad, 0.55));
          break pocket;
        }
      }
    }
  }
  return { gardens, pavements, seats };
}
