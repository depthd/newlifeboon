import { dist, fits, project, rect, type P } from './geometry.ts';
import { conflict, shape } from './courtyard.ts';
import type { Link } from './access.ts';
import type { EstateItem } from './estate.ts';

interface RestBay {
  paving: P[];
  bed: P[];
  item: EstateItem;
}

/** Lay out paved seating bays directly off the main walk through the quiet garden.
 * A bay, its planted back and its furniture occupy one reservation. */
export function estateRestBays(
  garden: P[],
  axis: Link,
  routes: Link[],
  occupied: P[][],
  roots: P[],
  seed: number,
) {
  const bays: RestBay[] = [];
  const length = dist(axis.a, axis.b);
  if (length < 8) return bays;
  const dx = (axis.b.x - axis.a.x) / length,
    dz = (axis.b.z - axis.a.z) / length;
  const bearing = Math.atan2(dz, dx),
    edge = (axis.widthM ?? 3.2) / 2;
  const at = (u: number, v: number) => ({ x: axis.a.x + dx * u - dz * v, z: axis.a.z + dz * u + dx * v });
  for (const fraction of [0.15, 0.5, 0.85]) {
    search: for (const shift of [0, 2, -2, 4, -4, 6, -6]) {
      const u = length * fraction + shift;
      if (u < 4 || u > length - 4) continue;
      for (const side of [1, -1]) {
        const covered = (seed + bays.length) % 3 === 0;
        const run = covered ? 6.4 : 4.9,
          depth = covered ? 3.8 : 2.8;
        const whole = rect(at(u, side * (edge + (depth + 1.6) / 2)), bearing, run, depth + 1.6);
        if (!fits(whole, garden, occupied, 0.18)) continue;
        const patch = shape(whole, 0.12);
        if (roots.some((p) => conflict(patch, shape([p], 0.7)))) continue;
        // The frontage touches the host walk. Its split subsegments may share this axis.
        if (
          routes.some(
            (l) =>
              !(
                dist(l.a, project(l.a, axis.a, axis.b)) < 0.02 &&
                dist(l.b, project(l.b, axis.a, axis.b)) < 0.02
              ) && conflict(patch, shape([l.a, l.b], (l.widthM ?? 1.45) / 2 + 0.12)),
          )
        )
          continue;
        const bench = at(u, side * (edge + depth * 0.6)),
          angle = side > 0 ? bearing : bearing + Math.PI;
        const poly = rect(bench, angle, covered ? 4.3 : 2.25, covered ? 2.45 : 0.62);
        bays.push({
          paving: rect(at(u, side * (edge + depth / 2)), bearing, run, depth),
          bed: rect(at(u, side * (edge + depth + 0.8)), bearing, run, 1.6),
          item: {
            at: bench,
            poly,
            angle,
            kind: covered ? 'pergola-seat' : 'bench',
            zone: 'rest',
            height: covered ? 2.65 : 0.85,
            material: 'larch',
            surface: 'paving',
            clearance: poly,
          },
        });
        occupied.push(whole);
        break search;
      }
    }
  }
  return bays;
}
