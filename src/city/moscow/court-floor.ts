import {
  corridor,
  grow,
  inside as within,
  intersect,
  partition,
  polygon,
  subtract,
  union,
  type Region,
} from '../../surface/clip.ts';
import { зерно } from '../plan.ts';
import { courtProfile } from './court-profile.ts';
import type { DistrictLayout } from './district.ts';
import { dist, inset, inside, mix, project, sidewalkWidth, type P } from './geometry.ts';
import type { Link } from './access.ts';
import { joinedStrips } from './residential-court-ground.ts';
import { apronDepth, rampFootprint } from './driveway-aprons.ts';
import { courtDriveWidth } from './street-surface.ts';
import { footWidth } from './sidewalk-joins.ts';
import type { ParcelBoundary } from './parcel-boundaries.ts';
import type { PavedPlot } from './block-paving.ts';
import { conflict, shape } from './courtyard.ts';
import { localSeed } from './land-use.ts';
import { courtCommons } from './court-commons.ts';

export const courtRampRun = 1.75;

/** A short-range index for distances to actual outlines, including holes. */
export function edgeIndex(region: Region, cell = 8) {
  const map = new Map<number, { a: P; b: P }[]>(),
    key = (x: number, z: number) => x * 16384 + z;
  for (const ring of region)
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length],
        edge = { a, b };
      for (let x = Math.floor(Math.min(a.x, b.x) / cell); x <= Math.floor(Math.max(a.x, b.x) / cell); x++)
        for (let z = Math.floor(Math.min(a.z, b.z) / cell); z <= Math.floor(Math.max(a.z, b.z) / cell); z++) {
          const k = key(x, z),
            edges = map.get(k);
          if (edges) edges.push(edge);
          else map.set(k, [edge]);
        }
    }
  return (p: P, limit: number) => {
    let best = limit * limit;
    for (let x = Math.floor((p.x - limit) / cell); x <= Math.floor((p.x + limit) / cell); x++)
      for (let z = Math.floor((p.z - limit) / cell); z <= Math.floor((p.z + limit) / cell); z++) {
        for (const { a, b } of map.get(key(x, z)) ?? []) {
          const dx = b.x - a.x,
            dz = b.z - a.z,
            u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
          const xx = p.x - a.x - u * dx,
            zz = p.z - a.z - u * dz;
          best = Math.min(best, xx * xx + zz * zz);
        }
      }
    return Math.sqrt(best);
  };
}

function plotRegions(plots: PavedPlot[], type: PavedPlot['material']) {
  return plots.filter((p) => p.material === type).flatMap((p) => [p.outline, ...p.holes]);
}
function wornTracks(links: Link[], seed: number) {
  const strips: P[][] = [];
  for (const l of links) {
    const length = dist(l.a, l.b);
    if (length < 0.1) continue;
    const nx = (l.a.z - l.b.z) / length,
      nz = (l.b.x - l.a.x) / length,
      count = Math.ceil(length / 1.26);
    const left: P[] = [],
      right: P[] = [];
    for (let i = 0; i <= count; i++) {
      const t = i / count,
        p = mix(l.a, l.b, t),
        q = p.x * 0.94 + p.z * 0.51 + seed * 0.07;
      const drift = Math.sin(Math.PI * t) * (0.12 * Math.sin(q * 0.44) + 0.055 * Math.cos(q * 1.6));
      const half = (l.widthM ?? 1.02) * 0.5;
      const off = (d: number) => ({ x: p.x + (d + drift) * nx, z: p.z + (d + drift) * nz });
      left.push(off(half + 0.13 + 0.14 * Math.sin(q * 0.72) + 0.055 * Math.sin(p.z * 3.1)));
      right.push(off(-half - 0.14 - 0.13 * Math.cos(q * 0.86) - 0.075 * Math.cos(p.x * 2.7)));
    }
    strips.push([...left, ...right.reverse()]);
    for (const p of [l.a, l.b])
      strips.push(
        Array.from({ length: 10 }, (_, i) => ({
          x: p.x + 0.61 * Math.cos((i * Math.PI) / 5),
          z: p.z + 0.61 * Math.sin((i * Math.PI) / 5),
        })),
      );
  }
  return union([], polygon(strips));
}

export function planCourtFloor(plan: DistrictLayout, blockId: number) {
  const block = plan.blocks[blockId],
    profile = courtProfile(block.fabric, block.use);
  const boundary = polygon([
    inset(
      block.poly,
      block.widths.map((w) => w + sidewalkWidth(w)),
    ),
  ]);
  const houses = plan.buildings.filter((b) => b.blockId === blockId);
  const walls = polygon(
    houses.flatMap((b) => (b.sections?.length ? b.sections.map((s) => s.poly) : [b.poly])),
  );
  const available = subtract(boundary, walls);
  const links = plan.links.filter((l) => l.blockId === blockId),
    front = plan.frontages[blockId];
  const entries = links.filter((l) => l.kind === 'foot'),
    drives = links.filter((l) => l.kind === 'drive');
  const formal = joinedStrips(
    entries.filter((l) => l.walkRole !== 'desire'),
    footWidth,
    0.025, // The ends meet the drive even after the input outlines snap to centimetres.
  );
  const tracks = wornTracks(
    entries.filter((l) => l.walkRole === 'desire'),
    plan.seed,
  );
  const routes = union(formal, tracks);
  const parking = plan.parking.filter((l) => l.blockId === blockId);
  const parkingPolys = parking.flatMap((l) => [l.aisle, l.connection.poly, ...l.spaces.map((s) => s.poly)]);
  const selected = plan.residentialCourts.find((c) => c.blockId === blockId);
  if (selected?.turningHead) parkingPolys.push(selected.turningHead);
  const fixed = union(joinedStrips(drives, courtDriveWidth), polygon(parkingPolys));
  const flags = union(
    polygon(front.pavements.map((p) => p.poly)),
    plotRegions(plan.pavedPlots[blockId], 'sidewalk'),
  );
  const walks = union(routes, flags);
  // The drive and parking manoeuvre are continuous asphalt. A service apron
  // can yield to a pedestrian path, but a carriageway cannot.
  const service = subtract(plotRegions(plan.pavedPlots[blockId], 'asphalt'), walks);
  const road = intersect(union(fixed, service), available);
  const contacts = intersect(road, routes);
  const mouths = grow(contacts, 0.54);
  const walkEnvelope = intersect(union(walks, mouths), available);
  const walk = subtract(walkEnvelope, road);
  const desire = subtract(intersect(walk, tracks), union(formal, flags));
  const stone = profile.kind === 'estate' ? subtract(walk, desire) : intersect(walk, flags);
  const tarmac = subtract(walk, union(stone, desire));
  const sites = plan.yards.filter((s) => s.blockId === blockId && s.kind !== 'garden').map((s) => s.poly);
  const gardens = front.gardens.map((g) => g.poly);
  const extra = plan.restBays.filter((s) => s.blockId === blockId).flatMap((s) => [s.paving, s.bed]);
  const cycles = plan.cycling.paths.filter((c) => c.blockId === blockId && c.kind === 'track');
  const reserves = polygon([
    ...sites,
    ...gardens,
    ...extra,
    ...plan.estateItems.filter((s) => s.blockId === blockId).map((s) => s.poly),
  ]);
  const margins = grow(walls, 0.59);
  const soft = subtract(
    subtract(available, union(road, walk)),
    union(union(reserves, margins), joinedStrips(cycles, 2.5)),
  );
  const scope = selected ? union(grow(polygon([selected.play]), 7.5), corridor(selected.drivePath, 12)) : [];
  const commons = courtCommons(
    plan,
    blockId,
    profile,
    scope.length ? subtract(soft, scope) : soft,
    walk,
    road,
  );
  const commonPaving = (driving: boolean) =>
    polygon(commons.filter((c) => (c.kind === 'bins') === driving).flatMap((c) => [c.poly, c.approach]));
  const serviceBays = commonPaving(true),
    residentBays = commonPaving(false);
  const driveway = union(road, serviceBays),
    [, footway] = partition(union(walkEnvelope, residentBays), driveway);
  const finishes = intersect(footway, union(stone, residentBays));
  const paved = union(driveway, footway);
  // Cropping a drive to a long parcel edge snaps the new endpoints. Keep
  // the original continuous drive footprint out of the soil as well, so
  // the crop cannot leave a millimetre-wide raised sod lip across the entry.
  const [, bareSoil] = partition(subtract(soft, union(serviceBays, residentBays)), fixed);
  // Keep the full landing and treads on level paving. Where a crossing
  // reaches the façade, the doorway takes its sill from the sloping walk.
  const rampLanding = intersect(grow(driveway, courtRampRun), grow(mouths, courtRampRun));
  const streetLandings = plan.ramps.filter(r => r.blockId === blockId)
    .map(r => rampFootprint(r, r.kind === 'drive' ? apronDepth(r, false) : r.sidewalkWidthM));
  const reserved = union(union(driveway, walls), union(rampLanding, polygon(streetLandings)));
  const thresholds = houses.flatMap((h) =>
    h.entrances.flatMap((e) => {
      if (
        e.kind !== 'stairwell' ||
        e.linkIndex === null ||
        plan.residentialCourts.some((c) => c.buildingId === h.id)
      )
        return [];
      const normal = e.outward;
      const at = (u: number, v: number) => ({
        x: e.at.x - normal.z * u + normal.x * v,
        z: e.at.z + normal.x * u + normal.z * v,
      });
      const pad = front.pavements.find(
        (p) => p.kind === 'landing' && p.building === h.id && inside(at(0, 0.6), p.poly),
      );
      if (!pad) return [];
      const key = localSeed(h.id + '/threshold/' + e.doorIndex, plan.seed);
      const modern = h.housingType === 'estate',
        oldPanel = h.era === '1956-1970' || h.era === '1971-1991';
      const kind = modern ? 'level-entry' : oldPanel && key % 3 !== 0 ? 'double-tread' : 'single-tread';
      const nominalDepth = modern ? 1.94 : kind === 'double-tread' ? 1.67 : 1.27;
      const half = Math.min(e.widthM / 2 + 0.24 + (key % 3) * 0.06, 1.34);
      const width = half + (modern ? 0 : 0.024);
      const corners = [at(-width, 0.04), at(width, 0.04), at(width, nominalDepth), at(-width, nominalDepth)];
      if (!corners.every(p => inside(p, pad.poly))) return [];
      // Keep the side faces and the outer tread short of both the yard and
      // the public crossing. Retain the steps if a compact level landing fits.
      const [overlap] = partition([corners], reserved);
      let depth = nominalDepth;
      for (const ring of overlap) for (const p of ring)
        depth = Math.min(depth, (p.x - e.at.x) * normal.x + (p.z - e.at.z) * normal.z);
      const minimum = modern ? nominalDepth : 0.9 + (kind === 'double-tread' ? 0.33 : 0);
      if (depth < minimum) return [];
      return [{ building: h.id, door: e.doorIndex, kind, at: e.at, normal, half, depth } as const];
    }),
  );
  return {
    blockId,
    profile,
    boundary,
    road: driveway,
    walk: footway,
    desire,
    stone: finishes,
    tarmac: subtract(tarmac, union(residentBays, serviceBays)),
    mouths,
    soft: bareSoil,
    detailedSoil: scope.length ? intersect(bareSoil, scope) : [],
    commons,
    thresholds,
    // Footings stay below the door threshold. Soil stops at the wall apron.
    footings: subtract(intersect(margins, available), union(paved, reserves)),
  };
}
export type CourtFloor = ReturnType<typeof planCourtFloor>;

/** Give the green islands next to walking routes and parking their own
 * canopy, understorey and protection without putting a root or rail in a path. */
export function plantCourtFloor(plan: DistrictLayout, floor: CourtFloor, boundaries: ParcelBoundary[]) {
  const { blockId, profile, soft, road, walk } = floor;
  if (!soft.length) return;
  const random = зерно(Math.imul(blockId + 1, 0x85ebca6b) ^ plan.seed),
    isSoft = within(soft),
    edge = edgeIndex(soft);
  const trees = plan.trees.filter((t) => t.blockId === blockId),
    shrubs = plan.shrubs.filter((t) => t.blockId === blockId);
  const houses = plan.buildings.filter((h) => h.blockId === blockId),
    nearWall = edgeIndex(houses.map((h) => h.poly));
  const routes = plan.links.filter((l) => l.blockId === blockId);
  const fences = [
    ...plan.fences.filter((f) => f.blockId === blockId),
    ...boundaries.filter((b) => b.blockId === blockId).flatMap((b) => b.spans),
  ];
  const forbidden = [
    ...fences.map((l) => shape([l.a, l.b], 0.6)),
    ...plan.estateItems.filter((e) => e.blockId === blockId).map((e) => shape(e.clearance, 0.35)),
    ...plan.transit.portals.filter((e) => e.blockId === blockId).map((e) => shape([e.at], 4)),
    ...plan.frontages[blockId].seats.flatMap((s) => s.footprints.map((f) => shape(f, 0.65))),
  ];
  const clear = (p: P, r: number) =>
    isSoft(p.x, p.z) && edge(p, r + 0.02) >= r && !forbidden.some((s) => conflict(shape([p], r), s));
  const xs = floor.boundary[0].map((p) => p.x),
    zs = floor.boundary[0].map((p) => p.z);
  const shade = (p: P) =>
    trees.reduce((v, t) => Math.min(v, dist(t.at, p) / (t.crownM * 0.52 + 2.6)), Infinity);
  const walkEdge = edgeIndex(walk),
    roadEdge = edgeIndex(road);
  const stride = profile.treeSpacing;
  for (let x = Math.min(...xs); x < Math.max(...xs); x += stride)
    for (let z = Math.min(...zs); z < Math.max(...zs); z += stride) {
      // Try several root sites in a pocket. Branches may overhang the drive;
      // spacing whole crowns away from circulation made narrow plots treeless.
      for (let i = 0; i < 4; i++) {
        const p = { x: x + stride * (0.04 + random() * 0.92), z: z + stride * (0.04 + random() * 0.92) };
        if (!clear(p, 1) || nearWall(p, 3) < 2.6 || shade(p) < 1.02) continue;
        const toRoad = roadEdge(p, 16),
          toWalk = walkEdge(p, 12);
        if (toWalk === 12 && toRoad === 16 && random() < 0.58) continue;
        const mature = profile.kind === 'passage' || profile.kind === 'panel',
          selector = random();
        const species =
          selector < 0.34 ? 'linden' : selector < 0.57 ? 'maple' : selector < 0.8 ? 'birch' : 'rowan';
        const crownM = (mature ? 5.7 : 3.8) + random() * 3.2,
          heightM = crownM * (species === 'birch' ? 1.66 : species === 'rowan' ? 1.18 : 1.41);
        const neighbour = routes
          .filter((l) => l.kind === 'drive' || l.kind === 'foot')
          .reduce<{ p: P; d: number } | undefined>((best, l) => {
            const q = project(p, l.a, l.b),
              d = dist(q, p);
            return !best || d < best.d ? { p: q, d } : best;
          }, undefined);
        const t = {
          at: p,
          species,
          crownM,
          heightM,
          blockId,
          crownHeading:
            species !== 'rowan' && neighbour && neighbour.d < crownM
              ? Math.atan2(neighbour.p.z - p.z, neighbour.p.x - p.x)
              : undefined,
        } as (typeof trees)[number];
        trees.push(t);
        plan.trees.push(t);
        break;
      }
    }
  const rails: { a: P; b: P }[] = [];
  const stems = plan.frontages[blockId].gardens.flatMap((g) => g.shrubs).concat(shrubs);
  function bush(p: P, height: number, lilac: boolean) {
    if (!clear(p, 0.55) || trees.some((t) => dist(t.at, p) < 0.65) || stems.some((t) => dist(t.at, p) < 0.74))
      return;
    const s = { at: p, heightM: height, lilac, blockId };
    stems.push(s);
    plan.shrubs.push(s);
  }
  // Occupied sides get short rail runs protecting the planting. Leave breaks
  // at all crossings, gates and at the ends of the planted strip.
  for (const ring of soft)
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length],
        length = dist(a, b);
      if (length < 5) continue;
      const nx = (a.z - b.z) / length,
        nz = (b.x - a.x) / length;
      const side = (s: number, n: number) => ({
        x: a.x + ((b.x - a.x) * s) / length + nx * n,
        z: a.z + ((b.z - a.z) * s) / length + nz * n,
      });
      for (let k = 0.7; k < length - 3; k += 9.5 + random() * 5) {
        const run = Math.min(length - k - 0.55, 4 + random() * 5.6),
          mid = side(k + run / 2, 0.72);
        if (!isSoft(mid.x, mid.z)) continue;
        const nearRoad = roadEdge(mid, 4) < 2,
          nearWalk = walkEdge(mid, 3) < 2.3;
        if (!nearRoad && !nearWalk) continue;
        if (nearRoad && profile.kind !== 'estate' && random() < profile.hedge + 0.12) {
          const start = side(k, 0.42),
            end = side(k + run, 0.42);
          if (
            clear(start, 0.22) &&
            clear(end, 0.22) &&
            clear(mid, 0.3) &&
            !routes.some((l) => segmentNear(l, start, end)) &&
            !forbidden.some((o) => conflict(shape([start, end], 0.15), o))
          ) {
            rails.push({ a: start, b: end });
            forbidden.push(shape([start, end], 0.15));
          }
        }
        if (random() >= profile.hedge) continue;
        const lilac = profile.kind !== 'estate' && random() < 0.37;
        for (let s = k + 0.65; s < k + run - 0.15; s += 1.15 + random() * 0.38)
          bush(side(s, 1.05 + random() * 0.65), 0.74 + random() * (lilac ? 0.92 : 0.52), lilac);
      }
    }
  for (const t of trees) {
    if (t.streetRow || random() > (profile.kind === 'estate' ? 0.14 : 0.32)) continue;
    const angle = random() * 2 * Math.PI;
    for (let j = 0; j < 3; j++) {
      const a = angle + 0.52 * j,
        r = 1.5 + random() * 2;
      bush({ x: t.at.x + Math.cos(a) * r, z: t.at.z + Math.sin(a) * r }, 0.58 + random() * 0.78, j === 1);
    }
  }
  if (rails.length) boundaries.push({ blockId, kind: 'verge', spans: rails, gates: [], bollards: [] });
}
function segmentNear(l: { a: P; b: P; widthM?: number; kind: string }, a: P, b: P) {
  return conflict(
    shape(
      [l.a, l.b],
      l.kind === 'drive' ? (l.widthM ?? courtDriveWidth) / 2 + 0.15 : (l.widthM ?? 1.45) / 2 + 0.16,
    ),
    shape([a, b]),
  );
}
