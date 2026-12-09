import type { Link } from './access.ts';
import type { District } from './district.ts';
import { dist, mix, rect, type P } from './geometry.ts';
import { clipGround } from './terrain.ts';

export const footWidth = 1.45;
type Draw = (poly: P[], rise: (p: P) => number, tint: string, bearing: number) => void;

export function sidewalkJoins(plan: District, draw: Draw) {
  // Continue the built rear edge of each sidewalk only over adjoining paving.
  // Lowered entries have their own rear levels and remain open to vehicles.
  const rearEdges = plan.blocks.map(
    () =>
      [] as {
        a: P;
        ux: number;
        uz: number;
        length: number;
        width: number;
        start: number;
        end: number;
      }[],
  );
  for (const edge of [...plan.curbs, ...plan.ramps]) {
    const length = dist(edge.a, edge.b);
    if (!length) continue;
    const start = 'riseM' in edge ? edge.riseM : edge.startBackHeightM;
    const end = 'riseM' in edge ? edge.riseM : edge.endBackHeightM;
    rearEdges[edge.blockId].push({
      a: edge.a,
      ux: (edge.b.x - edge.a.x) / length,
      uz: (edge.b.z - edge.a.z) / length,
      length,
      width: edge.sidewalkWidthM,
      start,
      end,
    });
  }
  const approachGrade = 1 / 20;
  return (footprint: P[] | Link, blockId: number, floor: number, tint: string, bearing: number) => {
    const poly = Array.isArray(footprint)
      ? footprint
      : rect(mix(footprint.a, footprint.b, 0.5), bearing, dist(footprint.a, footprint.b), footprint.widthM ?? footWidth);
    for (const edge of rearEdges[blockId]) {
      const along = (p: P) => (p.x - edge.a.x) * edge.ux + (p.z - edge.a.z) * edge.uz;
      const back = (p: P) => (p.z - edge.a.z) * edge.ux - (p.x - edge.a.x) * edge.uz - edge.width;
      const rise = (p: P) =>
        0.048 + edge.start + ((edge.end - edge.start) * along(p)) / edge.length - back(p) * approachGrade;
      const reach = (0.048 + Math.max(edge.start, edge.end) - floor) / approachGrade;
      if (
        reach <= 0 ||
        poly.every((p) => back(p) < 0) ||
        poly.every((p) => back(p) > reach) ||
        poly.every((p) => along(p) < 0) ||
        poly.every((p) => along(p) > edge.length)
      )
        continue;
      const strip = clipGround(clipGround(poly, along), (p) => edge.length - along(p));
      const join = clipGround(clipGround(strip, back), (p) => rise(p) - floor);
      if (join.length >= 3) draw(join, rise, tint, bearing);
    }
  };
}
