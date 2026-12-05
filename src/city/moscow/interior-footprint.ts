import type { P } from './geometry.ts';
import type { CommercialRoom } from './interior-profile.ts';

export type Rect = { x: number; z: number; X: number; Z: number };
const eps = 1e-7;

export function shopOutline(s: CommercialRoom, local: (p: P) => P) {
  const corner = (x: number, z: number) => local({
    x: s.origin.x + s.inward.z * x + s.inward.x * z,
    z: s.origin.z - s.inward.x * x + s.inward.z * z,
  });
  const poly = [corner(s.left, 0.18), corner(s.right, 0.18), corner(s.right, s.depth), corner(s.left, s.depth)];
  const [a, b, c] = poly;
  if ((b.x - a.x) * (c.z - a.z) < (b.z - a.z) * (c.x - a.x)) poly.reverse();
  return poly;
}

function area(poly: P[]) {
  return Math.abs(poly.reduce((sum, a, i) => {
    const b = poly[(i + 1) % poly.length];
    return sum + a.x * b.z - a.z * b.x;
  }, 0)) / 2;
}

// Split a convex floor piece at the four real shop walls. Outside pieces are
// disjoint, including when a second shop overlaps a previously reserved one.
export function cutShop(poly: P[], shop: P[]) {
  let inside = poly;
  const outside: P[][] = [];
  for (let i = 0; i < shop.length && inside.length; i++) {
    const a = shop[i], b = shop[(i + 1) % shop.length];
    const side = (p: P) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
    const keep: P[] = [], off: P[] = [];
    for (let j = 0; j < inside.length; j++) {
      const p = inside[j], q = inside[(j + 1) % inside.length];
      const u = side(p), v = side(q);
      (u >= 0 ? keep : off).push(p);
      if ((u < 0) !== (v < 0)) {
        const t = u / (u - v);
        const point = { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t };
        keep.push(point);
        off.push(point);
      }
    }
    if (area(off) > eps) outside.push(off);
    inside = keep;
  }
  return area(inside) > eps ? { inside, outside } : { inside: [], outside: [poly] };
}

function corners(r: Rect) {
  return [{ x: r.x, z: r.z }, { x: r.X, z: r.z }, { x: r.X, z: r.Z }, { x: r.x, z: r.Z }];
}

// Keep inscribed rooms rectangular. For a diagonal shop wall only its overlap
// with this particular cell is reserved. The ground-floor section itself keeps
// the exact polygon cut. Upper floors can use the entire reserved rectangle.
export function partitionShops(boxes: Rect[], shops: P[][], refine: boolean) {
  let free = boxes;
  const above: Rect[] = [];
  function carve(b: Rect, shop: P[], slice: boolean): Rect[] {
    const overlap = cutShop(corners(b), shop).inside;
    if (!overlap.length) return [b];
    const xs = overlap.map(p => p.x), zs = overlap.map(p => p.z);
    const hole = { x: Math.min(...xs), X: Math.max(...xs), z: Math.min(...zs), Z: Math.max(...zs) };
    // Tighter slices recover circulation beside an oblique storefront on a narrow floor.
    if (slice && hole.X - hole.x > 5 && (hole.X - hole.x) * (hole.Z - hole.z) - area(overlap) > 0.5) {
      const mid = (hole.x + hole.X) / 2;
      return [...carve({ ...b, X: mid }, shop, true), ...carve({ ...b, x: mid }, shop, true)];
    }
    above.push(hole);
    const left = { ...b, X: hole.x }, right = { ...b, x: hole.X };
    const front = { ...b, Z: hole.z }, back = { ...b, z: hole.Z };
    // Preserve the longest usable entrance-facing strip; the alternate split
    // matters especially for a narrow shop along a side wall.
    const vertical = [left, right, { ...front, x: hole.x, X: hole.X }, { ...back, x: hole.x, X: hole.X }];
    const horizontal = [front, back, { ...left, z: hole.z, Z: hole.Z }, { ...right, z: hole.z, Z: hole.Z }];
    const score = (pieces: Rect[]) => Math.max(...pieces.map(r => {
      const width = r.X - r.x, depth = r.Z - r.z;
      if (Math.min(width, depth) < 1.25) return 0;
      const atDoor = r.x <= eps && r.X >= -eps && Math.abs(r.z) <= eps;
      return (atDoor ? 2 : 1) * width * depth;
    }));
    return (score(vertical) >= score(horizontal) ? vertical : horizontal)
      .filter(r => r.X - r.x > eps && r.Z - r.z > eps);
  }
  for (const shop of shops) free = free.flatMap(b => carve(b, shop, refine));
  return { free, above };
}
