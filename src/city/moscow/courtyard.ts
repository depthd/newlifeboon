import {
  area,
  center,
  cross,
  dist,
  inside,
  inset,
  mix,
  project,
  rect,
  segmentDistance,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Random,
  type Yard,
} from './geometry.ts';
import type { Link } from './access.ts';

export type { Link } from './access.ts';

/** Angles are radians from +x towards +z. Polygons are open rings in metres. */
export interface ParkingSpace {
  poly: P[];
  at: P;
  headingRad: number; // From the aisle towards the nose of a parked car.
}
export interface ParkingCourt {
  spaces: ParkingSpace[];
  aisle: P[]; // Manoeuvring pavement; the long edge touches all the stall mouths.
  connection: {
    driveIndex: number; // Index into the original links array.
    at: P; // On that drive centreline.
    aisleAt: P; // On the aisle centreline.
    poly: P[]; // Entry throat from the drive centreline to the aisle edge.
  };
}
export interface CourtyardTree {
  at: P;
  streetRow?: true;
  crownM: number; // Diameter.
  heightM: number;
  species: 'linden' | 'birch' | 'maple' | 'rowan';
}
export interface YardEquipment {
  at: P;
  kind: 'slide' | 'swing' | 'sandbox' | 'shaded-sandbox' | 'climber' | 'goal';
  yardIndex: number;
  headingRad: number; // Local length axis; goals face into the field.
  lengthM: number;
  widthM: number;
  clearRadiusM: number; // Reserved disc including the equipment footprint.
  pitch?: P[]; // Four checked touchline corners, carried by the first of the two goals.
}
export interface CourtyardDetails {
  parking: ParkingCourt[];
  trees: CourtyardTree[];
  equipment: YardEquipment[];
  shrubs: { at: P; heightM: number; lilac: boolean }[];
}

// Link stores centre lines only. These half-widths reserve the rendered path and its edge.
const pathRadius: Record<Link['kind'], number> = { drive: 3, foot: 1.25, sidewalk: 1.8, crossing: 2.25 };
type Shape = { points: P[]; pad: number; x0: number; x1: number; z0: number; z1: number };
function shape(points: P[], pad = 0): Shape {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x);
    z1 = Math.max(z1, p.z);
  }
  return { points, pad, x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad };
}
function nearBoxes(a: Shape, b: Shape) {
  return a.x1 >= b.x0 && a.x0 <= b.x1 && a.z1 >= b.z0 && a.z0 <= b.z1;
}
function edgeDistance(p: P, poly: P[]) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++)
    d = Math.min(d, dist(p, project(p, poly[i], poly[(i + 1) % poly.length])));
  return d;
}
function conflict(a: Shape, b: Shape) {
  if (!nearBoxes(a, b)) return false;
  const p = a.points,
    q = b.points,
    gap = a.pad + b.pad + 1e-6;
  if ((q.length >= 3 && inside(p[0], q)) || (p.length >= 3 && inside(q[0], p))) return true;
  if (p.length === 1) return edgeDistance(p[0], q) <= gap;
  if (q.length === 1) return edgeDistance(q[0], p) <= gap;
  for (let i = 0; i < (p.length === 2 ? 1 : p.length); i++) {
    for (let j = 0; j < (q.length === 2 ? 1 : q.length); j++) {
      if (segmentDistance(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length]) <= gap) return true;
    }
  }
  return false;
}
const offset = (p: P, u: P, x: number, z: number): P => ({
  x: p.x + u.x * x - u.z * z,
  z: p.z + u.z * x + u.x * z,
});
const vector = (a: P, b: P): P => ({ x: b.x - a.x, z: b.z - a.z });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
function unit(a: P, b: P): P {
  const d = dist(a, b);
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d };
}
type Drive = { a: P; b: P; index: number };

// Clip at the kerb (not the inner sidewalk edge) so a single long drive can have
// two street gates even when neither of its original endpoints is in the yard.
function clipDrive(link: Link, index: number, land: P[]): Drive | undefined {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < land.length; i++) {
    const p = land[i],
      q = land[(i + 1) % land.length];
    const a = cross(p, q, link.a),
      b = cross(p, q, link.b);
    if (a < 0 && b < 0) return;
    if (a < 0) lo = Math.max(lo, a / (a - b));
    if (b < 0) hi = Math.min(hi, a / (a - b));
  }
  if ((hi - lo) * dist(link.a, link.b) > 0.08)
    return { a: mix(link.a, link.b, lo), b: mix(link.a, link.b, hi), index };
}

// Node actual intersections (including T junctions and collinear overlaps).
// Shortest gate-to-gate paths exclude dead ends and one-entrance loops.
function throughDrives(links: Link[], land: P[]): Drive[] {
  const drives: Drive[] = [];
  links.forEach((s, i) => {
    if (s.kind !== 'drive') return;
    const d = clipDrive(s, i, land);
    if (d && edgeDistance(mix(d.a, d.b, 0.5), land) > 0.08) drives.push(d);
  });
  const cuts = drives.map(() => [0, 1]);
  for (let i = 0; i < drives.length; i++) {
    const p = drives[i],
      u = vector(p.a, p.b);
    for (let j = i + 1; j < drives.length; j++) {
      const q = drives[j],
        v = vector(q.a, q.b),
        w = vector(p.a, q.a);
      const det = u.x * v.z - u.z * v.x;
      if (Math.abs(det) > 1e-8) {
        const t = (w.x * v.z - w.z * v.x) / det,
          s = (w.x * u.z - w.z * u.x) / det;
        if (t >= 0 && t <= 1 && s >= 0 && s <= 1) {
          cuts[i].push(t);
          cuts[j].push(s);
        }
      }
      for (const [d, ends, k] of [
        [p, q, i],
        [q, p, j],
      ] as const) {
        for (const end of [ends.a, ends.b]) {
          const snap = project(end, d.a, d.b);
          if (dist(end, snap) <= 0.08) cuts[k].push(dist(d.a, snap) / dist(d.a, d.b));
        }
      }
    }
  }
  const points: P[] = [],
    edges: { a: number; b: number; drive: Drive; length: number }[] = [];
  function node(p: P) {
    const n = points.findIndex((q) => dist(p, q) <= 0.08);
    if (n >= 0) return n;
    return points.push(p) - 1;
  }
  drives.forEach((d, i) => {
    const ts = cuts[i].sort((a, b) => a - b);
    for (let k = 1; k < ts.length; k++) {
      const a = mix(d.a, d.b, ts[k - 1]),
        b = mix(d.a, d.b, ts[k]),
        length = dist(a, b);
      if (length <= 0.08) continue;
      const m = node(a),
        n = node(b);
      if (m !== n) edges.push({ a: m, b: n, drive: { a, b, index: d.index }, length });
    }
  });
  const adj = points.map((): number[] => []);
  edges.forEach((e, i) => {
    adj[e.a].push(i);
    adj[e.b].push(i);
  });
  const gates = points.map((p, i) => (edgeDistance(p, land) <= 0.12 ? i : -1)).filter((i) => i >= 0);
  const used = new Set<number>();
  for (let g = 0; g + 1 < gates.length; g++) {
    const start = gates[g],
      length = points.map(() => Infinity),
      prev = points.map(() => -1);
    const done = points.map(() => false);
    length[start] = 0;
    for (;;) {
      let u = -1,
        best = Infinity;
      for (let i = 0; i < points.length; i++)
        if (!done[i] && length[i] < best) {
          best = length[i];
          u = i;
        }
      if (u < 0) break;
      done[u] = true;
      for (const id of adj[u]) {
        const e = edges[id],
          v = u === e.a ? e.b : e.a,
          ds = best + e.length;
        if (ds < length[v]) {
          length[v] = ds;
          prev[v] = id;
        }
      }
    }
    for (const goal of gates.slice(g + 1)) {
      if (dist(points[goal], points[start]) < 8) continue;
      for (let k = goal; prev[k] >= 0; ) {
        const id = prev[k],
          e = edges[id];
        used.add(id);
        k = k === e.a ? e.b : e.a;
      }
    }
  }
  return [...used].map((i) => edges[i].drive);
}

/** Input uses geometry.ts's convex, positively wound block and its per-edge street half-widths.
 * The caller supplies a seeded PRNG in [0,1). All returned indices refer to input arrays. */
export function courtyardDetails(
  block: Block,
  buildings: Building[],
  yards: Yard[],
  links: Link[],
  mode: 'center' | 'micro',
  random: Random,
): CourtyardDetails {
  const parking: ParkingCourt[] = [],
    trees: CourtyardTree[] = [],
    equipment: YardEquipment[] = [];
  const shrubs: CourtyardDetails['shrubs'] = [];
  const result = { parking, trees, equipment, shrubs };
  const land = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 1),
  );
  if (land.length < 3 || area(land) < 1) return result;
  const range = (a: number, b: number) => a + (b - a) * random();
  const paths = links.map((s) => shape([s.a, s.b], pathRadius[s.kind]));
  const structures = buildings.filter((b) => b.poly.length >= 3).map((b) => shape(b.poly, 1));
  const doors = buildings.flatMap((b) => b.doors.map((p) => shape([p], 2.2)));
  const plots = yards.map((y) => shape(y.poly));
  const hard: Shape[] = [...structures, ...doors, ...paths];
  const carObstacles = [
    ...buildings
      .filter((b) => b.poly.length >= 3)
      .map((b) => shape(b.poly, b.kind === 'school' || b.kind === 'nursery' ? 10 : 6)),
    ...buildings.flatMap((b) => b.doors.map((p) => shape([p], 7))),
    ...yards.filter((y) => y.poly.length >= 3).map((y) => shape(y.poly, y.kind === 'garden' ? 1.5 : 6)),
  ];
  const pavement: Shape[] = [];
  function acceptsCar(s: Shape) {
    const poly = s.points;
    return (
      poly.every((p) => inside(p, land)) &&
      !carObstacles.some((o) => conflict(s, o)) &&
      !pavement.some((o) => conflict(s, o))
    );
  }
  const stations: { at: P; d: Drive; order: number }[] = [];
  for (const d of throughDrives(links, inset(block.poly, block.widths))) {
    const n = Math.ceil(dist(d.a, d.b) / 12);
    for (let i = 0; i < n; i++)
      stations.push({ at: mix(d.a, d.b, (i + range(0.23, 0.77)) / n), d, order: random() });
  }
  stations.sort((a, b) => a.order - b.order);
  const micro = mode === 'micro',
    maxLots = Math.ceil(area(land) / (micro ? 10500 : 15500));
  for (const { at, d } of stations) {
    if (parking.length >= maxLots) break;
    const forward = unit(d.a, d.b),
      firstSide = random() < 0.5 ? 1 : -1,
      firstEnd = random() < 0.5 ? 1 : -1;
    const maxCount = Math.floor(range(4, micro ? 10 : 7));
    let placed = false;
    for (const side of [firstSide, -firstSide]) {
      for (const end of [firstEnd, -firstEnd]) {
        const point = (s: number, n: number) => offset(at, forward, end * s, side * n);
        const box = (s0: number, s1: number, n0: number, n1: number) => {
          const ring = [point(s0, n0), point(s1, n0), point(s1, n1), point(s0, n1)];
          return end * side > 0 ? ring : ring.reverse();
        };
        const throat = box(-2.75, 2.75, 0, 4);
        const mouth = shape(throat, 0.3);
        if (!acceptsCar(mouth)) continue;
        if (
          paths.some((s, i) => {
            if (i === d.index || !conflict(mouth, s)) return false;
            const l = links[i];
            // Allow a tessellated continuation of exactly the same driveway.
            if (l.kind !== 'drive' || dist(l.a, l.b) < 0.08) return true;
            return (
              Math.abs(cross(d.a, d.b, l.a)) / dist(d.a, d.b) > 0.09 ||
              Math.abs(cross(d.a, d.b, l.b)) / dist(d.a, d.b) > 0.09 ||
              dist(at, project(at, l.a, l.b)) > 5.85
            );
          })
        )
          continue;
        for (let count = maxCount; count >= 3; count--) {
          const width = 2.6,
            last = 3 + width * count;
          // The throat meets the aisle before the first bay; both ends have turning room.
          const aisle = box(-3.2, last + 2, 4, 10),
            row = box(3, last, 10, 15.3);
          if (
            ![shape(aisle, 0.3), shape(row, 0.3)].every(
              (s) => acceptsCar(s) && !paths.some((o) => conflict(s, o)),
            )
          )
            continue;
          const spaces: ParkingSpace[] = [];
          const headingRad = Math.atan2(side * forward.x, -side * forward.z);
          for (let j = 0; j < count; j++) {
            const s = 3 + j * width;
            spaces.push({ poly: box(s, s + width, 10, 15.3), at: point(s + width / 2, 12.65), headingRad });
          }
          parking.push({
            spaces,
            aisle,
            connection: { driveIndex: d.index, at, aisleAt: point(0, 7), poly: throat },
          });
          for (const p of [throat, aisle, row]) pavement.push(shape(p, 0.75));
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
  }
  hard.push(...pavement);
  const reserved: Shape[] = [];
  const inDisc = (at: P, r: number, poly: P[]) => inside(at, poly) && edgeDistance(at, poly) > r;
  function fitsItem(item: YardEquipment) {
    const { at, clearRadiusM: r, yardIndex: i } = item,
      disk = shape([at], r);
    return (
      inDisc(at, r, land) &&
      inDisc(at, r, yards[i].poly) &&
      !hard.some((o) => conflict(disk, o)) &&
      !reserved.some((o) => conflict(disk, o)) &&
      !plots.some((o, j) => i !== j && o.points.length >= 3 && conflict(disk, o))
    );
  }
  function addItem(item: YardEquipment) {
    equipment.push(item);
    reserved.push(shape([item.at], item.clearRadiusM));
  }
  yards.forEach((yard, yardIndex) => {
    const p = yard.poly;
    if (yard.kind === 'garden' || p.length < 3 || area(p) < 8) return;
    let j = 0;
    for (let i = 1; i < p.length; i++)
      if (dist(p[i], p[(i + 1) % p.length]) > dist(p[j], p[(j + 1) % p.length])) j = i;
    const u = unit(p[j], p[(j + 1) % p.length]),
      angle = Math.atan2(u.z, u.x),
      c = center(p);
    if (yard.kind === 'pitch') {
      const along = p.map((v) => dot(vector(c, v), u)),
        lo = Math.min(...along),
        hi = Math.max(...along);
      for (const shift of [0, -1.8, 1.8]) {
        for (const trim of [2.4, 4, 6]) {
          if (hi - lo - 2 * trim < 9) continue;
          const pair = [lo + trim, hi - trim].map(
            (s, k): YardEquipment => ({
              at: offset(c, u, s, shift),
              kind: 'goal',
              yardIndex,
              headingRad: angle + k * Math.PI,
              lengthM: 1.2,
              widthM: 3,
              clearRadiusM: 2,
            }),
          );
          if (!pair.every(fitsItem)) continue;
          const mid = mix(pair[0].at, pair[1].at, 0.5);
          const span = dist(pair[0].at, pair[1].at);
          // Both goal mouths face inwards, 45% of a goal's depth ahead of its centre.
          const length = span - 0.9 * pair[0].lengthM;
          for (const width of [18, 12, 8, 5]) {
            if (width > Math.max(5, length * 0.65)) continue;
            const field = rect(mid, angle, length, width);
            const strip = shape(field, 0.18);
            if (
              !field.every((pt) => inside(pt, land) && inside(pt, p)) ||
              p.some((a, i) => conflict(strip, shape([a, p[(i + 1) % p.length]]))) ||
              hard.some((o) => conflict(strip, o)) ||
              plots.some((o, k) => k !== yardIndex && o.points.length >= 3 && conflict(strip, o))
            ) continue;
            pair[0].pitch = field;
            pair.forEach(addItem);
            reserved.push(strip);
            return;
          }
        }
      }
    } else {
      const { x0, x1, z0, z1 } = plots[yardIndex];
      const types = [
        ['swing', 3.6, 2.4, 3.8],
        ['slide', 3.8, 1.5, 3],
        ['sandbox', 2.4, 2.4, 2.1],
        ['climber', 2.8, 2.6, 2.7],
      ] as const;
      const first = Math.floor(random() * types.length),
        target = Math.min(7, Math.max(1, Math.round(area(p) / 65)));
      let added = 0;
      let needsShade = micro && area(p) >= 150;
      for (let i = 0; i < 80 && added < target; i++) {
        const type = types[(first + i) % types.length];
        const [kind, lengthM, widthM, clearRadiusM] = needsShade && type[0] === 'sandbox'
          ? ['shaded-sandbox', 3.2, 2.45, 2.65] as const : type;
        const at = i === 0 ? c : { x: range(x0, x1), z: range(z0, z1) };
        const item = {
          at,
          kind,
          yardIndex,
          headingRad: angle + ((i % 2) * Math.PI) / 2,
          lengthM,
          widthM,
          clearRadiusM,
        };
        if (fitsItem(item)) {
          addItem(item);
          if (kind === 'shaded-sandbox') needsShade = false;
          added++;
        }
      }
    }
  });

  const unplantable = plots.filter((p, i) => p.points.length >= 3 && yards[i].kind !== 'garden');
  const gardens = plots.filter((p, i) => p.points.length >= 3 && yards[i].kind === 'garden');
  const treeDiscs: Shape[] = [];
  function plant(at: P, avenue = false) {
    const species = avenue ? 'linden' : (['linden', 'birch', 'maple', 'rowan'] as const)[Math.floor(random() * 4)];
    const crownM = species === 'rowan' ? range(3.2, 5.2) : range(4.5, 8.5),
      r = crownM / 2;
    const disk = shape([at], r + 0.35);
    if (
      !inDisc(at, r + 0.35, land) ||
      hard.some((o) => conflict(disk, o)) ||
      reserved.some((o) => conflict(disk, o)) ||
      unplantable.some((o) => conflict(disk, o)) ||
      treeDiscs.some((o) => conflict(disk, o))
    )
      return;
    trees.push({ at, crownM, species, heightM: crownM * range(1.3, 1.9), ...(avenue ? { streetRow: true as const } : {}) });
    treeDiscs.push(shape([at], r));
  }
  // Sample gardens first so they read as groves even when other land is open.
  for (const g of gardens) {
    const n = Math.min(100, Math.ceil(area(g.points) / 32));
    for (let i = 0; i < n; i++) {
      const at = { x: range(g.x0, g.x1), z: range(g.z0, g.z1) };
      if (inside(at, g.points)) plant(at);
    }
  }
  const { x0, x1, z0, z1 } = shape(land),
    step = micro ? 12 : 14;
  for (let x = x0; x < x1; x += step)
    for (let z = z0; z < z1; z += step) {
      if (random() < (micro ? 0.76 : 0.48)) plant({ x: x + step * random(), z: z + step * random() });
    }
  // Street planting follows a setback line. Keep the full walking corridor,
  // entrances, court gates, play areas and parking envelopes open.
  for (let i = 0; i < block.poly.length; i++) {
    const a = block.poly[i], b = block.poly[(i + 1) % block.poly.length];
    const length = dist(a, b), direction = unit(a, b);
    const back = block.widths[i] + sidewalkWidth(block.widths[i]);
    if (length < 35) continue;
    const spacing = micro ? 13 : 11;
    const count = Math.floor((length - 16) / spacing);
    for (let j = 0; j < count; j++) {
      const along = (length - (count - 1) * spacing) / 2 + j * spacing;
      plant(offset(a, direction, along, back + 6.0), true);
      // Short groups of low shrubs, with gaps at driveways and crossings.
      if ((j + i) % 4 !== 1) continue;
      const lilac = (j + i + block.id) % 3 === 0;
      for (const shift of [-1.25, 0, 1.25]) {
        const at = offset(a, direction, along + shift, back + 2.7);
        const disk = shape([at], 0.85);
        if (!inDisc(at, 0.85, land) || hard.some(o => conflict(disk, o)) ||
            unplantable.some(o => conflict(disk, o)) || reserved.some(o => conflict(disk, o)) ||
            trees.some(t => dist(at, t.at) < 1.25)) continue;
        shrubs.push({ at, heightM: range(0.64, lilac ? 1.48 : 0.98), lilac });
      }
    }
  }
  return result;
}
