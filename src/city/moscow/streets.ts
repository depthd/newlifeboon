import type { Site } from './terrain.ts';
import { roadTypeForLanes, roadWidth } from '../../world/road.ts';
import {
  area,
  mix as interpolate,
  dist as distance,
  type Block,
  type P,
  type Random,
  type Street,
} from './geometry.ts';

type Profile = Pick<Street, 'kind' | 'width'>;
type Face = { poly: P[]; sides: Profile[] };
type Pair = [Face, Face];

const lane: Profile = { kind: 'lane', width: roadWidth(roadTypeForLanes(1)) };
const street: Profile = { kind: 'street', width: roadWidth(roadTypeForLanes(1)) };
const avenue: Profile = { kind: 'avenue', width: roadWidth(roadTypeForLanes(2)) };
const boulevard: Profile = { kind: 'avenue', width: roadWidth(roadTypeForLanes(3)) };

function side(a: P, b: P, bow: number, profile: Profile) {
  const cuts = new Map<number, P>([
    [0, a],
    [1, b],
  ]);
  function point(t: number): P {
    if (!cuts.has(t)) cuts.set(t, interpolate(a, b, t + 4 * bow * t * (1 - t)));
    return cuts.get(t)!;
  }
  return { point, profile };
}

// Signed position in metres along a side, or Infinity outside the segment.
function along(a: P, b: P, p: P): number {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const x = p.x - a.x,
    z = p.z - a.z;
  const length = Math.hypot(dx, dz);
  if (Math.abs(dx * z - dz * x) > 1e-7 * length) return Infinity;
  const s = (dx * x + dz * z) / length;
  return s >= -1e-7 && s <= length + 1e-7 ? s : Infinity;
}

function vertices(faces: Face[]): P[] {
  return [...new Set(faces.flatMap((f) => f.poly))];
}

function streetsOf(faces: Face[]): Street[] {
  const nodes = vertices(faces);
  const ids = new Map(nodes.map((p, i) => [p, i]));
  const edges = new Map<number, Street>();
  for (const { poly, sides } of faces) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length];
      const cuts = nodes
        .map((p) => ({ p, s: along(a, b, p) }))
        .filter((c) => Number.isFinite(c.s))
        .sort((u, v) => u.s - v.s);
      for (let j = 1; j < cuts.length; j++) {
        const from = cuts[j - 1].p,
          to = cuts[j].p;
        const u = ids.get(from)!,
          v = ids.get(to)!;
        const key = Math.min(u, v) * nodes.length + Math.max(u, v);
        if (!edges.has(key)) edges.set(key, { a: from, b: to, ...sides[i] });
      }
    }
  }
  return [...edges.values()];
}

// A positive turn at each vertex and at least 32 degrees inside each corner.
function buildable(poly: P[]): boolean {
  return poly.every((b, i) => {
    const a = poly[(i + poly.length - 1) % poly.length],
      c = poly[(i + 1) % poly.length];
    const x = a.x - b.x,
      z = a.z - b.z,
      dx = c.x - b.x,
      dz = c.z - b.z;
    const turn = z * dx - x * dz;
    return turn > 1e-7 && Math.atan2(turn, x * dx + z * dz) >= (32 * Math.PI) / 180;
  });
}

function shuffled<T>(values: T[], rnd: Random): T[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)));
    const old = result[i];
    result[i] = result[j];
    result[j] = old;
  }
  return result;
}

function turnAround({ poly, sides }: Face): Face {
  return { poly: [...poly.slice(2), ...poly.slice(0, 2)], sides: [...sides.slice(2), ...sides.slice(0, 2)] };
}

function terminal(from: P, to: P, fraction: number, points: P[]): P {
  const proposed = interpolate(from, to, fraction);
  let target = proposed,
    best = 30;
  for (const p of points) {
    if (!Number.isFinite(along(from, to, p))) continue;
    const d = distance(p, proposed);
    if (d < best) {
      best = d;
      target = p;
    }
  }
  return target;
}

// Replace the shared cross street of TWO blocks with a three-arm fork.
// Its outer terminals land on the opposite street, on either side of the
// former seam. A neighbouring T can reuse a terminal without a short edge.
function fork(pair: Pair, points: P[], rnd: Random): Face[] | null {
  const [upper, lower] = rnd() < 0.5 ? pair : [turnAround(pair[1]), turnAround(pair[0])];
  const [a, b, mid, start] = upper.poly;
  const [, , f, g] = lower.poly;
  const u = terminal(mid, b, 0.52 + 0.2 * rnd(), points);
  const v = terminal(mid, f, 0.52 + 0.2 * rnd(), points);
  if (u === mid || u === b || v === mid || v === f) return null;
  const hub = interpolate(start, interpolate(u, v, 0.32 + 0.36 * rnd()), 0.48 + 0.16 * rnd());
  const [top, right, , left] = upper.sides;
  const faces = [
    { poly: [a, b, u, hub, start], sides: [top, right, lane, lane, left] },
    { poly: [hub, u, v], sides: [lane, right, lane] },
    { poly: [start, hub, v, f, g], sides: [lane, lane, right, lower.sides[2], left] },
  ];
  return faces.every((k) => buildable(k.poly) && area(k.poly) >= 6700) ? faces : null;
}

// A separate alley splits a different block. At a four-arm junction it
// lands further down the cross street instead of adding a fifth approach.
function cutDiagonal(faces: Face[], rnd: Random) {
  const degree = new Map<P, number>();
  for (const { a, b } of streetsOf(faces)) {
    for (const p of [a, b]) degree.set(p, (degree.get(p) ?? 0) + 1);
  }
  const points = [...degree.keys()];
  for (const face of shuffled(
    faces.filter((f) => f.poly.length === 4),
    rnd,
  )) {
    for (const i of shuffled([0, 1, 2, 3], rnd)) {
      const [a, b, c, d] = [...face.poly.slice(i), ...face.poly.slice(0, i)];
      if (degree.get(a)! >= 4) continue;
      const [ab, bc, cd, da] = [...face.sides.slice(i), ...face.sides.slice(0, i)];
      const end = degree.get(c)! < 4 ? c : terminal(b, c, 0.7, points);
      if (end === b || (degree.get(end) ?? 0) >= 4) continue;
      const rest =
        end === c
          ? { poly: [c, d, a], sides: [cd, da, lane] }
          : { poly: [end, c, d, a], sides: [bc, cd, da, lane] };
      const parts = [{ poly: [a, b, end], sides: [ab, bc, lane] }, rest];
      if (!parts.every((f) => buildable(f.poly) && area(f.poly) >= 10500)) continue;
      faces.splice(faces.indexOf(face), 1, ...parts);
      return;
    }
  }
}

export function districtStreets(
  mode: 'center' | 'micro',
  rnd: Random,
): { blocks: Block[]; streets: Street[] } {
  const faces: Face[] = [],
    pairs: Pair[] = [];
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const dense = mode === 'center';
  const northbound = dense && rnd() < 0.5;
  const length = northbound ? 900 : 1200,
    depth = northbound ? 1200 : 900;
  // A true quarter turn in local metres preserves orientation and the map envelope.
  const world = (u: number, v: number): P => (northbound ? { x: 1200 - v, z: u } : { x: u, z: v });
  const columns = (dense ? (northbound ? 4 : 5) : 3) + Number(rnd() < 0.5);
  const step = length / columns;
  const bend = Math.min(columns - 1, 1 + Math.floor(rnd() * (columns - 1)));
  const sign = rnd() < 0.5 ? 1 : -1;
  const mid = depth / 2;
  const apex = mid + sign * between(82, 124);
  const west = mid - sign * between(30, 78),
    east = mid - sign * between(28, 84);
  const spine = boulevard,
    rim = dense ? street : avenue;
  const minArea = dense ? 19000 : 70000,
    maxArea = dense ? 49000 : 180000;
  const sweep = dense && rnd() < 0.5;
  const fan = dense ? between(-0.57, 0.57) : 0.57;
  const ribs = Array.from({ length: columns + 1 }, (_, i) => {
    const outer = i === 0 || i === columns;
    const base = i * step;
    const x = outer || i === bend ? base : base + between(-0.15, 0.15) * step;
    const z = sweep
      ? mid + sign * (70 * ((2 * x) / length - 1) + 65 * Math.sin((2 * Math.PI * x) / length))
      : x <= bend * step
        ? west + ((apex - west) * x) / (bend * step)
        : apex + ((east - apex) * (x - bend * step)) / (length - bend * step);
    const spread = (i / columns - 0.5) * fan * step;
    const edgeX = (offset: number) => (outer ? base : base + offset + between(-0.16, 0.16) * step);
    const top = world(edgeX(spread), 0),
      cross = world(x, z),
      bottom = world(edgeX(-spread), depth);
    const profile = outer ? rim : i === bend ? avenue : street;
    return [
      side(top, cross, between(-0.04, 0.04), profile),
      side(cross, bottom, between(-0.04, 0.04), profile),
    ];
  });

  for (let i = 0; i < columns; i++) {
    for (let half = 0; half < 2; half++) {
      const left = ribs[i][half],
        right = ribs[i + 1][half];
      const target = dense ? between(26500, 41700) : between(87000, 153000);
      const candidates = dense ? (northbound ? [2, 3, 4, 5] : [2, 3, 4]) : [1, 2, 3];
      let count = candidates[0],
        leastMiss = Infinity,
        bestFit = Infinity;
      for (const n of candidates) {
        let miss = 0,
          total = 0;
        for (let j = 0; j < n; j++) {
          const t = j / n,
            u = (j + 1) / n;
          const size = area([left.point(t), right.point(t), right.point(u), left.point(u)]);
          miss = Math.max(miss, minArea - size, size - maxArea);
          total += size;
        }
        const fit = Math.abs(total / n - target);
        if (miss < leastMiss || (miss === leastMiss && fit < bestFit)) {
          count = n;
          leastMiss = miss;
          bestFit = fit;
        }
      }
      let upper = half === 0 ? rim : spine;
      let previous: Face | undefined;
      for (let j = 1; j <= count; j++) {
        const lower = j === count ? (half === 0 ? spine : rim) : dense && rnd() < 0.45 ? lane : street;
        const t = (j - 1) / count,
          u = j / count;
        const face = {
          poly: [left.point(t), right.point(t), right.point(u), left.point(u)],
          sides: [upper, right.profile, lower, left.profile],
        };
        faces.push(face);
        if (previous) pairs.push([previous, face]);
        previous = face;
        upper = lower;
      }
    }
  }

  if (dense) {
    let remaining = 1 + Number(rnd() < 0.45);
    for (const pair of shuffled(pairs, rnd)) {
      if (!pair.every((f) => faces.includes(f))) continue;
      const parts = fork(pair, vertices(faces), rnd);
      if (!parts) continue;
      faces.splice(faces.indexOf(pair[0]), 2, ...parts);
      if (--remaining === 0) break;
    }
    cutDiagonal(faces, rnd);
  }
  const blocks = faces.map(({ poly, sides }, id) => ({ id, poly, widths: sides.map((s) => s.width / 2) }));
  return { blocks, streets: streetsOf(faces) };
}

/** One shared street graph from the old radial core to larger outer estates. */
export function cityStreets(rnd: Random, site?: Site) {
  const width = 2100,
    height = 1600,
    c = site
      ? { x: site.ageCenterX, z: site.ageCenterZ }
      : { x: width * (0.43 + 0.12 * rnd()), z: height * (0.43 + 0.12 * rnd()) };
  const outline: P[] = [
    { x: 0, z: 0 },
    { x: site ? site.valleyX : width * (0.4 + 0.16 * rnd()), z: 0 },
    { x: width, z: 0 },
    { x: width, z: height * (0.44 + 0.16 * rnd()) },
    { x: width, z: height },
    { x: width * (0.42 + 0.16 * rnd()), z: height },
    { x: 0, z: height },
    { x: 0, z: height * (0.42 + 0.16 * rnd()) },
  ];
  const ring = (radius: number) =>
    outline.map((p) => {
      const d = distance(c, p),
        shrink = (radius / d) * (0.87 + 0.22 * rnd()),
        turn = (rnd() - 0.5) * 0.11;
      return {
        x: c.x + shrink * (p.x - c.x - (p.z - c.z) * turn),
        z: c.z + shrink * (p.z - c.z + (p.x - c.x) * turn),
      };
    });
  const loops = [
    ring(175),
    ring(Math.min(385, c.z * 0.6)),
    ring(Math.min(640, c.z * 0.82, (height - c.z) * 0.82)),
    outline,
  ];
  const faces: Face[] = [],
    types: ('center' | 'micro')[] = [];
  const existing = [c, ...loops.flat()];
  function append(face: Face, mode: 'center' | 'micro') {
    faces.push(face);
    types.push(mode);
  }
  // Alternate streets enter the innermost square, avoiding a single eight-arm hub.
  for (let i = 0; i < 8; i += 2) {
    append(
      { poly: [c, loops[0][i], loops[0][i + 1], loops[0][(i + 2) % 8]], sides: [street, lane, lane, street] },
      'center',
    );
  }
  const major = [avenue, street, boulevard, street, avenue, lane, boulevard, street];
  for (let row = 0; row < 3; row++)
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const mode = row === 0 || (row === 1 && rnd() < 0.3) ? 'center' : 'micro';
      const target = mode === 'center' ? 34000 : 102000;
      const first: Face = {
        poly: [loops[row][i], loops[row + 1][i], loops[row + 1][j], loops[row][j]],
        sides: [
          major[i],
          row === 0 ? avenue : row === 1 ? boulevard : street,
          major[j],
          row === 0 ? lane : row === 1 ? avenue : boulevard,
        ],
      };
      function subdivide(f: Face, depth: number) {
        // Split between the longer pair of opposing edges; the facing quarter can share the new junction.
        if (depth < 4 && area(f.poly) > target * (1.4 + 0.22 * rnd())) {
          const [a, b, c, d] = f.poly;
          const rotated = distance(a, b) + distance(d, c) < distance(b, c) + distance(a, d);
          const poly = rotated ? [b, c, d, a] : f.poly;
          const s = rotated ? [...f.sides.slice(1), f.sides[0]] : f.sides;
          const frac = 0.41 + 0.18 * rnd();
          const p = terminal(poly[0], poly[1], frac, existing),
            q = terminal(poly[3], poly[2], frac + 0.1 * (rnd() - 0.5), existing);
          const road: Profile = rnd() < 0.42 ? lane : street;
          const left = { poly: [poly[0], p, q, poly[3]], sides: [s[0], road, s[2], s[3]] };
          const right = { poly: [p, poly[1], poly[2], q], sides: [s[0], s[1], s[2], road] };
          if ([left, right].every((k) => buildable(k.poly) && area(k.poly) > 9000)) {
            existing.push(p, q);
            subdivide(left, depth + 1);
            subdivide(right, depth + 1);
            return;
          }
        }
        append(f, mode);
      }
      subdivide(first, 0);
    }
  const blocks = faces.map(({ poly, sides }, id) => ({
    poly,
    id,
    widths: sides.map((s) => s.width / 2),
    fabric: types[id],
  }));
  return { width, height, blocks, streets: streetsOf(faces) };
}
