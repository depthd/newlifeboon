import { area as signedArea, intersect, polygon, subtract, union, type Region } from '../../surface/clip.ts';
import {
  center,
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
import { localSeed, type Fabric, type LandUse } from './land-use.ts';
import type { DetailedBuilding } from './buildings-detail.ts';
import type { CourtyardDetails } from './courtyard.ts';
import type { Link } from './access.ts';
import type { residentialLandscape } from './residential-landscape.ts';

export interface PavedPlot {
  outline: P[];
  holes: P[][];
  bearing: number;
  material: 'asphalt' | 'sidewalk';
  grade?: {x0:number;x1:number;y0:number;y1:number};
}

/** Classify the usable land between street walls, service drives and planted plots. */
export function blockPaving(
  block: Block & { fabric: Fabric; use: LandUse },
  houses: DetailedBuilding[],
  yards: Yard[],
  links: Link[],
  court: CourtyardDetails,
  frontage: ReturnType<typeof residentialLandscape>,
  seed: number,
): PavedPlot[] {
  if (block.use === 'park' || !houses.length) return [];
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w)),
  );
  if (!boundary.length) return [];
  const historic = block.fabric === 'center';
  const working = block.use === 'employment';
  const walk: P[][] = [],
    service: P[][] = [],
    planted: P[][] = [];
  const strip = (a: P, b: P, half: number, extension = 0) =>
    rect(mix(a, b, 0.5), Math.atan2(b.z - a.z, b.x - a.x), dist(a, b) + 2 * extension, 2 * half);
  for (const house of houses) {
    for (let i = 0; i < house.poly.length; i++) {
      const a = house.poly[i],
        b = house.poly[(i + 1) % house.poly.length],
        length = dist(a, b);
      const retail = house.entrances.some((e) => e.edgeIndex === i && e.kind === 'public');
      if (length < 1) continue;
      const alongDrive = links.some(
        (l) => l.kind === 'drive' && dist(mix(a, b, 0.5), project(mix(a, b, 0.5), l.a, l.b)) < 14,
      );
      // The service apron follows the wall. Its inner half is cut by the footprint below.
      if ((historic || working) && alongDrive && (retail || house.kind === 'service' || house.kind === 'shop')) {
        service.push(strip(a, b, 4.0, 1.3));
        for (const drive of links) {
          if (drive.kind !== 'drive') continue;
          const e = project(a, drive.a, drive.b),
            f = project(b, drive.a, drive.b);
          if (
            dist(e, f) < length * 0.66 ||
            Math.max(dist(a, e), dist(b, f)) > 19 ||
            inside(mix(mix(a, b, 0.5), mix(e, f, 0.5), 0.15), house.poly)
          )
            continue;
          service.push([a, b, f, e]);
          break;
        }
      }
      for (let j = 0; j < boundary.length; j++) {
        const c = boundary[j],
          d = boundary[(j + 1) % boundary.length];
        const e = project(a, c, d),
          f = project(b, c, d),
          mid = mix(a, b, 0.5);
        const limit = historic ? 18 : retail ? 16 : working ? 9 : 5;
        if (
          dist(e, f) < length * 0.85 ||
          Math.max(dist(a, e), dist(b, f)) > limit ||
          inside(mix(mid, mix(e, f, 0.5), 0.15), house.poly)
        )
          continue;
        // Project the whole street wall, including the space between neighbouring doors.
        // Narrow gaps between buildings share its footway; a driveway still owns its throat.
        const endPad = historic || retail ? Math.min(3.5, length * 0.18) : 0.5;
        const k = endPad / length;
        walk.push([mix(a, b, -k), mix(a, b, 1 + k), mix(e, f, 1 + k), mix(e, f, -k)]);
        break;
      }
    }
  }
  // A working courtyard spans the gap between facing rear wings. Its survey
  // needs both real enclosing walls and an access drive entering the gap.
  if (historic || working) {
    const drives = links.filter((l) => l.kind === 'drive');
    for (const [k, h] of houses.entries())
      for (const other of houses.slice(k + 1)) {
        for (const [i, a] of h.poly.entries()) {
          const b = h.poly[(i + 1) % h.poly.length],
            length = dist(a, b);
          if (![h,other].some(b=>b.kind === 'service' || b.kind === 'shop')) continue;
          for (const [j, c] of other.poly.entries()) {
            const d = other.poly[(j + 1) % other.poly.length],
              span = dist(c, d);
            if (
              length < 7 ||
              span < 7 ||
              Math.abs((b.x - a.x) * (d.x - c.x) + (b.z - a.z) * (d.z - c.z)) < 0.94 * length * span
            )
              continue;
            const u = project(project(a, c, d), a, b),
              v = project(project(b, c, d), a, b);
            const e = project(u, c, d),
              f = project(v, c, d);
            if (
              dist(u, v) < 6 ||
              dist(e, f) < 6 ||
              Math.min(dist(u, e), dist(v, f)) < 3 ||
              Math.max(dist(u, e), dist(v, f)) > 28
            )
              continue;
            const outer = mix(u, v, 0.5),
              inner = mix(e, f, 0.5);
            if (inside(mix(outer, inner, 0.05), h.poly) || inside(mix(inner, outer, 0.05), other.poly))
              continue;
            const ring = [u, v, f, e],
              mid = mix(outer, inner, 0.5);
            if (drives.some((l) => inside(project(mid, l.a, l.b), ring))) service.push(ring);
          }
        }
      }
  }
  for (const drive of links.filter((l) => l.kind === 'drive')) {
    if (!historic && !working) continue;
    // Keep an open service court compact around the access that serves it.
    const half = (drive.widthM ?? 4.8) / 2 + (working ? 0.48 : 0.15) + (localSeed('court/' + drive.a.x + '/' + drive.a.z, seed) % 4) / 10;
    service.push(strip(drive.a, drive.b, half, 2));
  }
  for (const lot of court.parking) {
    for (const space of lot.spaces) service.push(space.poly);
    // A parallel bay uses the existing drive as its manoeuvring aisle.
    if (lot.layout === 'parallel') continue;
    service.push(lot.aisle, lot.connection.poly);
    for (let k = 0; k < lot.aisle.length; k++)
      service.push(
        strip(lot.aisle[k], lot.aisle[(k + 1) % lot.aisle.length], historic || working ? 2.3 : 1.15, 0.35),
      );
  }
  if (!service.length && !walk.length) return [];
  // A tree or a retained bed makes a local opening rather than cancelling an entire facade bay.
  for (const tree of court.trees) {
    const radius = tree.streetRow ? 1.1 : historic ? 1.45 : 2.05;
    planted.push(rect(tree.at, tree.streetRow ? 0 : 0.2, radius * 2, radius * 2));
  }
  for (const shrub of court.shrubs) planted.push(rect(shrub.at, 0, 2.1, 2.1));
  planted.push(...frontage.gardens.map((g) => g.poly), ...yards.map((y) => y.poly));
  const finished = [
    ...frontage.pavements.map((p) => p.poly),
    ...court.parking.flatMap((p) => [p.aisle, p.connection.poly, ...p.spaces.map((s) => s.poly)]),
    ...links
      .filter((l) => l.kind === 'foot' || l.kind === 'drive')
      .map((l) => strip(l.a, l.b, l.kind === 'foot' ? (l.widthM ?? 1.45)/2 : 2.4)),
  ];
  const mask = subtract(
    polygon([boundary]),
    polygon([...planted, ...finished, ...houses.map((h) => h.poly)]),
  );
  const sealed = intersect(polygon(service), mask);
  // The vehicle crossing and its immediate shoulder stay at road grade.
  const drives = polygon(links.filter((l) => l.kind === 'drive').map((l) => strip(l.a, l.b, 2.66, 0.15)));
  const foot = subtract(intersect(polygon(walk), mask), drives);
  function plots(region: Region, material: PavedPlot['material']): PavedPlot[] {
    const footprints = region
      .filter((r) => signedArea([r]) > 0)
      .map((outline) => {
        const at = center(outline);
        let nearest = Infinity,
          bearing = 0;
        for (const [k, a] of boundary.entries()) {
          const b = boundary[(k + 1) % boundary.length],
            d = dist(at, project(at, a, b));
          if (d < nearest) {
            nearest = d;
            bearing = Math.atan2(b.z - a.z, b.x - a.x);
          }
        }
        return { outline, holes: [] as P[][], bearing, material };
      });
    footprints.sort((a, b) => signedArea([a.outline]) - signedArea([b.outline]));
    for (const hole of region.filter((r) => signedArea([r]) < 0)) {
      const owner = footprints.find((p) => inside(hole[0], p.outline));
      if (owner) owner.holes.push(hole);
    }
    return footprints;
  }
  return [...plots(subtract(sealed, foot), 'asphalt'), ...plots(union(foot, []), 'sidewalk')];
}
