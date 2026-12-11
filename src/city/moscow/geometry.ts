import { roadWidth, roadTypeForLanes, type Point2 } from '../../world/road.ts';

export type P = Point2;
const roadTypes = [1, 2, 3].map(roadTypeForLanes);
export function streetProfile(fullWidth: number) {
  return roadTypes.reduce((a, b) =>
    Math.abs(roadWidth(a) - fullWidth) < Math.abs(roadWidth(b) - fullWidth) ? a : b,
  );
}
export const sidewalkWidth = (roadHalfWidth: number) => streetProfile(2 * roadHalfWidth).sidewalk;
export type Random = () => number;
export interface Block {
  id: number;
  poly: P[];
  widths: number[];
}
export interface Street {
  a: P;
  b: P;
  kind: 'avenue' | 'street' | 'lane';
  width: number;
}
export interface Building {
  series?: 'five-storey-brick' | 'five-storey-panel';
  surveyHeight?: {
    objectId: number; heightM: number; flatRoof: boolean; floors?: number; year?: number;
    wallMaterial?: 'panel' | 'brick' | 'block' | 'timber' | 'steel' | 'concrete';
    roofType?: 'flat' | 'pitched';
  };
  id: string;
  kind: 'house' | 'shop' | 'school' | 'nursery' | 'service';
  poly: P[];
  floors: number;
  doors: P[];
  /** From a reachable vehicle stop to a residential door, in walking order. */
  arrivals?: { doorIndex: number; stop: P; street: boolean; walk: P[] }[];
  historicPart?: 'street-house' | 'court-wing' | 'service';
  partyNeighbour?: string;
  /** Optional independent street lease in a historic courtyard house. */
  leaseDoor?: P;
}
export interface Yard {
  kind: 'garden' | 'play' | 'pitch';
  poly: P[];
  /** Houses whose entrances share the space between their facades. */
  servedHouses?: string[];
  use?: 'young-play' | 'shared-play' | 'fitness' | 'table-tennis' | 'terrace' | 'household';
}
export const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.z - b.z);
export const mix = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
export const cross = (a: P, b: P, p: P) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
const det = (a: P, b: P) => a.x * b.z - b.x * a.z;
function signedDoubleArea(poly: P[]) {
  return poly.reduce((sum, p, i) => sum + det(p, poly[(i + 1) % poly.length]), 0);
}
export const area = (poly: P[]) => Math.abs(signedDoubleArea(poly)) / 2;
/** Split a convex polygon by a positively wound convex cutter. Outside pieces are disjoint. */
export function cutConvex(poly: P[], cutter: P[]) {
  let inside = poly;
  const outside: P[][] = [];
  for (let i = 0; i < cutter.length && inside.length; i++) {
    const a = cutter[i], b = cutter[(i + 1) % cutter.length];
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
    if (area(off) > 1e-7) outside.push(off);
    inside = keep;
  }
  return area(inside) > 1e-7 ? { inside, outside } : { inside: [], outside: [poly] };
}

export function center(poly: P[]): P {
  let x = 0,
    z = 0;
  const scale = 3 * signedDoubleArea(poly);
  if (!scale) throw new Error('Вырожденный контур');
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      w = det(a, b);
    x += (a.x + b.x) * w;
    z += (a.z + b.z) * w;
  }
  return { x: x / scale, z: z / scale };
}
export function project(p: P, a: P, b: P): P {
  const x = b.x - a.x,
    z = b.z - a.z;
  return mix(a, b, Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z || 1))));
}
export function inside(p: P, poly: P[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j],
      b = poly[i];
    if (Math.abs(cross(a, b, p)) < 1e-7 && (p.x - a.x) * (p.x - b.x) + (p.z - a.z) * (p.z - b.z) <= 1e-7)
      return true;
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
}
/** Intersect the inward half-planes of a convex, positively wound block. */
export function inset(poly: P[], distances: number | number[]): P[] {
  let cut = poly.slice();
  for (let i = 0; i < poly.length && cut.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const limit = (typeof distances === 'number' ? distances : distances[i]) * dist(a, b);
    const keep: P[] = [];
    for (let j = 0; j < cut.length; j++) {
      const p = cut[j],
        q = cut[(j + 1) % cut.length],
        dp = cross(a, b, p) - limit,
        dq = cross(a, b, q) - limit;
      if (dp >= 0) keep.push(p);
      if (dp < 0 !== dq < 0) keep.push(mix(p, q, dp / (dp - dq)));
    }
    cut = keep.filter((p, j) => dist(p, keep[(j + 1) % keep.length]) > 1e-6);
  }
  return cut.length >= 3 ? cut : [];
}
export function rect(c: P, angle: number, length: number, depth: number): P[] {
  const u = Math.cos(angle),
    v = Math.sin(angle);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => ({
    x: c.x + (i * u * length) / 2 - (j * v * depth) / 2,
    z: c.z + (i * v * length) / 2 + (j * u * depth) / 2,
  }));
}
export function segmentDistance(a: P, b: P, c: P, d: P): number {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(
    dist(a, project(a, c, d)),
    dist(b, project(b, c, d)),
    dist(c, project(c, a, b)),
    dist(d, project(d, a, b)),
  );
}
export function fits(poly: P[], boundary: P[], obstacles: P[][], gap: number): boolean {
  if (poly.length < 3 || !poly.every((p) => inside(p, boundary))) return false;
  const left = Math.min(...poly.map((p) => p.x)) - gap,
    right = Math.max(...poly.map((p) => p.x)) + gap;
  const top = Math.min(...poly.map((p) => p.z)) - gap,
    bottom = Math.max(...poly.map((p) => p.z)) + gap;
  return obstacles.every((other) => {
    if (
      other.every((p) => p.x < left) ||
      other.every((p) => p.x > right) ||
      other.every((p) => p.z < top) ||
      other.every((p) => p.z > bottom)
    )
      return true;
    if (inside(poly[0], other) || inside(other[0], poly)) return false;
    return poly.every((a, i) =>
      other.every(
        (c, j) =>
          segmentDistance(a, poly[(i + 1) % poly.length], c, other[(j + 1) % other.length]) >
          Math.max(1e-7, gap),
      ),
    );
  });
}
