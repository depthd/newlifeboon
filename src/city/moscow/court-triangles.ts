import { ShapeUtils, Vector2 } from 'three';
import type { Region } from '../../surface/clip.ts';
import type { Point3 } from './scene-geometry.ts';
import { cross, inside, mix, type P } from './geometry.ts';

function signedArea(ring: P[]) {
  return ring.reduce((sum, p, i) => sum + cross(ring[0], p, ring[(i + 1) % ring.length]), 0) / 2;
}

// A block can contain several disconnected islands and nested cutouts. Give
// each outline its own holes and verify the triangulated area at pinched gates.
export function courtTriangles(region: Region, emit: (tri: P[]) => void) {
  const rings = region.map(ring => ({ ring, size: signedArea(ring) }));
  const islands = rings
    .filter((r) => r.size > 0.00002)
    .sort((a, b) => a.size - b.size)
    .map((p) => ({ ...p, holes: [] as P[][] }));
  for (const h of rings)
    if (h.size < -0.00002)
      islands.find((v) => v.size >= -h.size - 0.005 && inside(h.ring[0], v.ring))?.holes.push(h.ring);
  for (const { ring, holes, size } of islands) {
    const vs = [ring, ...holes].flat(),
      to2 = (r: P[]) => r.map((p) => new Vector2(p.x, p.z));
    const faces = ShapeUtils.triangulateShape(to2(ring), holes.map(to2));
    const expected = size + holes.reduce((sum, h) => sum + signedArea(h), 0);
    let actual = 0;
    for (const [a, b, c] of faces) actual += Math.abs(cross(vs[a], vs[b], vs[c])) / 2;
    if (Math.abs(actual - expected) > Math.max(0.018, expected * 0.000015)) {
      // Clipped contours may touch themselves or a hole at a single point.
      // Between two consecutive vertex X coordinates every edge is linear
      // and the sorted intervals alternate inside/outside, including holes.
      const edges = [ring, ...holes]
        .flatMap((r) => r.map((a, i) => ({ a, b: r[(i + 1) % r.length] })))
        .filter((e) => e.a.x !== e.b.x);
      const xs = [...new Set(vs.map((p) => p.x))].sort((a, b) => a - b);
      const at = (e: (typeof edges)[number], x: number) => ({
        x,
        z: e.a.z + ((e.b.z - e.a.z) * (x - e.a.x)) / (e.b.x - e.a.x),
      });
      for (let i = 1; i < xs.length; i++) {
        const x0 = xs[i - 1],
          x1 = xs[i],
          m = (x0 + x1) / 2;
        const crossing = edges
          .filter((e) => Math.min(e.a.x, e.b.x) < m && m < Math.max(e.a.x, e.b.x))
          .sort((a, b) => at(a, m).z - at(b, m).z);
        for (let j = 1; j < crossing.length; j += 2) {
          const a = at(crossing[j - 1], x0),
            b = at(crossing[j - 1], x1),
            c = at(crossing[j], x1),
            d = at(crossing[j], x0);
          if (Math.abs(cross(a, b, c)) > 1e-8) emit([a, b, c]);
          if (Math.abs(cross(a, c, d)) > 1e-8) emit([a, c, d]);
        }
      }
    } else for (const [a, b, c] of faces) emit([vs[a], vs[b], vs[c]]);
  }
}

// A triangle across a narrow landing can bridge a crest even within a single
// contour band. Sample its centre and curved edges. Adjacent faces split a
// shared edge at the same place, including at a change of finish.
export function gradeTriangle(
  a: Point3, b: Point3, c: Point3, lift: (p: P) => Point3, emit: (a: Point3, b: Point3, c: Point3) => void,
  passes = 1,
) {
  const ring: Point3[] = [];
  for (const [from, to] of [[a, b], [b, c], [c, a]]) {
    ring.push(from);
    const mid = lift(mix(from, to, 0.5));
    if (Math.abs(mid.y - (from.y + to.y) / 2) > 0.0025) ring.push(mid);
  }
  const center = lift({ x: (a.x + b.x + c.x) / 3, z: (a.z + b.z + c.z) / 3 });
  if (ring.length === 3 && Math.abs(center.y - (a.y + b.y + c.y) / 3) <= 0.0025) emit(a, b, c);
  else for (const [i, p] of ring.entries()) {
    const next = ring[(i + 1) % ring.length];
    if (passes > 1) gradeTriangle(center, p, next, lift, emit, passes - 1);
    else emit(center, p, next);
  }
}
