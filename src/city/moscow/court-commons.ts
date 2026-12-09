import { area, inside as inRegion, polygon, subtract, type Region } from '../../surface/clip.ts';
import { conflict, shape } from './courtyard.ts';
import type { DistrictLayout } from './district.ts';
import type { CourtProfile } from './court-profile.ts';
import { center, dist, mix, rect, type P } from './geometry.ts';
import { localSeed } from './land-use.ts';
import { courtDriveWidth } from './street-surface.ts';

export interface CourtCommon {
  kind: 'table' | 'bikes' | 'bins';
  at: P;
  angle: number;
  poly: P[];
  approach: P[];
  obstacles: P[][];
  anchor: P;
  lamp?: P;
  seed: number;
}

function centreDistance(p: P, points: P[]) {
  let d = Infinity;
  for (const q of points) d = Math.min(d, dist(p, q));
  return d;
}

/** Fit shared uses to a real circulation edge. A resident approaches a table
 * or rack from a footway, a refuse collector approaches the open side by road. */
export function courtCommons(
  plan: DistrictLayout,
  id: number,
  profile: CourtProfile,
  soft: Region,
  walk: Region,
  road: Region,
) {
  const links = plan.links.filter(
    (l) => l.blockId === id && (l.kind === 'foot' || l.kind === 'drive') && l.walkRole !== 'desire',
  );
  const shrubs = plan.shrubs.filter((s) => s.blockId === id),
    trees = plan.trees.filter((t) => t.blockId === id);
  const homes = plan.buildings.filter((b) => b.blockId === id && b.kind === 'house');
  const doors = homes.flatMap((b) => b.entrances.filter((e) => e.kind === 'stairwell').map((e) => e.at));
  const result: CourtCommon[] = [];
  if (!doors.length || !soft.length) return result;
  const onSoil = inRegion(soft),
    onWalk = inRegion(walk),
    onRoad = inRegion(road);
  const sites = plan.yards.filter((y) => y.blockId === id && y.kind !== 'garden').map((y) => center(y.poly));
  const furniture = plan.estateItems.filter((e) => e.blockId === id);
  const bars = plan.fences.filter((f) => f.blockId === id).map((f) => shape([f.a, f.b], 0.24));
  const seats = plan.frontages[id].seats,
    existing = seats.map((s) => s.at);
  const roots = trees.map((t) => t.at);
  const options: { item: CourtCommon; score: number }[] = [];
  for (const l of links) {
    const length = dist(l.a, l.b);
    if (length < 5) continue;
    const dx = (l.b.x - l.a.x) / length,
      dz = (l.b.z - l.a.z) / length;
    const n = Math.max(1, Math.floor(length / 9));
    for (let i = 0; i < n; i++)
      for (const sign of [-1, 1]) {
        const anchor = mix(l.a, l.b, (i + 0.5) / n),
          t = { x: sign * dx, z: sign * dz };
        const place = (u: number, v: number) => ({
          x: anchor.x + t.x * u - t.z * v,
          z: anchor.z + t.z * u + t.x * v,
        });
        const width = (l.widthM ?? (l.kind === 'drive' ? courtDriveWidth : 1.45)) / 2;
        const key = localSeed(
          Math.round(anchor.x * 5) + ',' + Math.round(anchor.z * 5) + '/' + sign,
          plan.seed,
        );
        const kind =
          l.kind === 'drive' ? 'bins' : profile.kind === 'estate' || key % 5 === 0 ? 'bikes' : 'table';
        const size = kind === 'bins' ? [4.65, 3.55] : kind === 'bikes' ? [4.5, 3.85] : [5.5, 4.85];
        const half = size[0] / 2,
          front = width + 0.9,
          back = front + size[1],
          at = place(0, (front + back) / 2);
        const home = centreDistance(at, doors);
        if (
          kind === 'bins' ? home < 17 || home > 60 || centreDistance(at, sites) < 15 : home < 3.8 || home > 36
        )
          continue;
        if (kind === 'table' && centreDistance(at, existing) < 10) continue;
        if (
          furniture.some((f) => dist(f.at, at) < 10) ||
          trees.some((tr) => dist(tr.at, at) < half + 1.25) ||
          shrubs.some((s) => dist(s.at, at) < half + 0.38)
        )
          continue;
        const poly = [
          place(-half + 0.55, front),
          place(half - 0.55, front),
          place(half, front + 0.55),
          place(half, back - 0.32),
          place(half - 0.32, back),
          place(-half + 0.32, back),
          place(-half, back - 0.32),
          place(-half, front + 0.55),
        ];
        if (
          ![...poly, at, ...poly.map((p, j) => mix(p, poly[(j + 1) % poly.length], 0.5))].every((p) =>
            onSoil(p.x, p.z),
          )
        )
          continue;
        const throat = kind === 'bins' ? 1.68 : 0.93;
        const approach = [
          place(-throat, width - 0.12),
          place(throat, width - 0.12),
          place(throat + 0.2, front + 0.2),
          place(-throat - 0.2, front + 0.2),
        ];
        if (
          (kind === 'bins' && approach.some((p) => onWalk(p.x, p.z))) ||
          (kind !== 'bins' && approach.some((p) => onRoad(p.x, p.z)))
        )
          continue;
        const zone = shape(poly, 0.3);
        if (bars.some((f) => conflict(f, zone)) || bars.some((f) => conflict(f, shape(approach, 0.25))))
          continue;
        const angle = Math.atan2(t.z, t.x),
          local = (u: number, v: number) => place(u, (front + back) / 2 + v);
        const obstacle = (u: number, v: number, w: number, d: number) => rect(local(u, v), angle, w, d);
        const obstacles =
          kind === 'bins'
            ? [
                obstacle(0, 1.35, 4.2, 0.12),
                obstacle(-2, 0, 0.13, 2.7),
                obstacle(2, 0, 0.13, 2.7),
                obstacle(0, 0.35, 3.54, 1.1),
              ]
            : kind === 'bikes'
              ? [obstacle(0, 0.05, 2.75, 1.75)]
              : [obstacle(0, 0, 0.77, 0.77), obstacle(0, -0.73, 0.42, 0.37), obstacle(0, 0.73, 0.42, 0.37)];
        const shade = centreDistance(at, roots);
        const score =
          (kind === 'bins' ? -Math.abs(home - 30) * 0.16 : -Math.abs(home - 15) * 0.15) +
          (kind === 'table' ? Math.max(0, 12 - shade) * 0.35 : 0) +
          ((key % 1000) / 1000) * 3;
        options.push({ item: { kind, at, angle, poly, approach, obstacles, anchor, seed: key }, score });
      }
  }
  options.sort((a, b) => b.score - a.score);
  const counts = { bins: 0, table: 0, bikes: 0 };
  for (const { item } of options) {
    const kind = item.kind;
    const goal =
      kind === 'bins' ? Math.ceil(doors.length / 30) : Math.ceil(doors.length / (kind === 'table' ? 12 : 20));
    if (
      counts[kind] >= goal ||
      result.some((r) => dist(r.at, item.at) < (r.kind === kind ? (kind === 'bins' ? 65 : 32) : 13))
    )
      continue;
    if (area(subtract(polygon([item.poly]), soft)) > 0.035) continue;
    if (
      kind !== 'bins' &&
      !plan.streetLights.some((l) => dist(l, item.at) < 18) &&
      !result.some((r) => r.lamp && dist(r.lamp, item.at) < 20)
    ) {
      const rear = mix(item.poly[4], item.poly[5], 0.15);
      item.lamp = mix(rear, item.at, 0.17);
      item.obstacles.push(rect(item.lamp, item.angle, 0.18, 0.18));
    }
    result.push(item);
    counts[kind]++;
  }
  return result;
}
