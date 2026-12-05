/**
 * LifeBoon, Moscow. Procedural single-level sections in world metres.
 * Observations: the MNIITEP P-44 plate shows four flats around stairs and
 * two lifts; the II-49 plate specifies a single passenger lift. ALBES photographs show a glazed entrance, mailboxes and wayfinding
 * at Buninskie Luga, and the lift bank at Yasny. An archival photograph from
 * the Bulgakov Museum shows stairs and an apartment door on Bolshaya Sadovaya.
 * https://mostpr.ru/sites/default/files/inline/file/mniitep_katalog_tipovih_reshenij_a-min.pdf#page=30
 * https://mostpr.ru/sites/default/files/inline/file/mniitep_katalog_tipovih_reshenij_a-min.pdf#page=58
 * https://albes.ru/upload/iblock/4c6/Portfolio-Albes-2022.pdf#page=54
 * https://albes.ru/upload/iblock/4c6/Portfolio-Albes-2022.pdf#page=55
 * https://russiainphoto.ru/photos/333891/
 * https://www.mos.ru/upload/documents/files/6729/MN_4_17_screen.pdf#page=18
 * Assumptions: section ownership by nearest projected entrance; rectangles
 * inscribed in its connected wings. Era and class control
 * finishes, corridor width and target flat area. This is a game layout.
 * Roof voids, duplexes, building services and statutory design checks are
 * outside this model. Non-rectangular clearance appears in areas.coverage.
 */
import { apartmentId, firstOnFloor, type ApartmentNumbers } from './apartment-numbers.ts';
import type { P, Random } from './geometry.ts';
import { interiorProfile, twoStoreyHeights, type InteriorHouse } from './interior-profile.ts';
import { cutShop, partitionShops, shopOutline, type Rect } from './interior-footprint.ts';
import type { HousingClass } from './land-use.ts';

export type { HousingClass } from './land-use.ts';
type Role =
  | 'vestibule'
  | 'lobby'
  | 'landing'
  | 'hall'
  | 'stairs'
  | 'lift'
  | 'service'
  | 'entry'
  | 'bath'
  | 'kitchen'
  | 'living'
  | 'livingKitchen'
  | 'bedroom';
type Line = { a: P; b: P };
type Space = { id: string; role: Role; poly: P[]; center: P; apartment?: string };
type Portal = Line & {
  from: string;
  to: string;
  kind: 'entrance' | 'passage' | 'apartment' | 'door' | 'lift';
};
type Segment = { x: number; z: number; X: number; Z: number };
type LocalSpace = Segment & { id: string; role: Role; apartment?: string };
type LocalPortal = Segment & Pick<Portal, 'from' | 'to' | 'kind'>;
type HallSide = 'balanced' | 'near' | 'far';
type BayGrid = { hallAcrossBands: boolean; width: number; phase: number; across: boolean; hallSide: HallSide };
type Cell = { hallSide?: HallSide; box: Rect; swap: boolean; ports: { x: number; z: number; entry?: boolean }[] };
type Bay = { cell: Cell; u: number; U: number; v: number; V: number; side: number };
const eps = 1e-6;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const size = (r: Rect) => (r.X - r.x) * (r.Z - r.z);
const mid = (r: Rect): P => ({ x: (r.x + r.X) / 2, z: (r.z + r.Z) / 2 });
const distance = (a: P, b: P) => Math.hypot(a.x - b.x, a.z - b.z);
const transpose = (r: Rect): Rect => ({ x: r.z, z: r.x, X: r.Z, Z: r.X });
const boxOf = (b: Bay): Rect => oriented(b.cell, b.u, b.v, b.U, b.V);
function asCells(boxes: Rect[]): Cell[] {
  return boxes.filter(r => Math.min(r.X - r.x, r.Z - r.z) >= 1.25 - eps)
    .map(box => ({ box, swap: box.Z - box.z > box.X - box.x + eps, ports: [] }));
}
function oriented(c: Cell, x: number, z: number, X: number, Z: number): Rect {
  return c.swap ? transpose({ x, z, X, Z }) : { x, z, X, Z };
}
function signedArea(p: P[]) {
  // Subtract the origin before summing for translated city coordinates.
  if (!p.length) return 0;
  return (
    p.reduce((sum, a, i) => {
      const b = p[(i + 1) % p.length];
      return sum + (a.x - p[0].x) * (b.z - p[0].z) - (a.z - p[0].z) * (b.x - p[0].x);
    }, 0) / 2
  );
}
function snapDoor(p: P, poly: P[]) {
  let best = Infinity,
    at = p,
    dir = { x: 1, z: 0 };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const len = distance(a, b);
    if (len < eps) continue;
    const dx = (b.x - a.x) / len,
      dz = (b.z - a.z) / len;
    const t = clamp((p.x - a.x) * dx + (p.z - a.z) * dz, 0, len);
    const q = { x: a.x + t * dx, z: a.z + t * dz },
      d = distance(p, q);
    if (d < best - eps) {
      best = d;
      at = q;
      dir = { x: dx, z: dz };
    }
  }
  return { at, dir, offset: best };
}
// The clipped trace of a concave outline may retrace the clip line between
// disconnected pieces. Even/odd vertical slicing below resolves those pieces.
function nearestSection(poly: P[], others: P[]): P[] {
  for (const q of others) {
    const half = (q.x * q.x + q.z * q.z) / 2;
    const result: P[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i],
        b = poly[(i + 1) % poly.length];
      const da = half - a.x * q.x - a.z * q.z,
        db = half - b.x * q.x - b.z * q.z;
      if (da >= 0) result.push(a);
      if (da < 0 !== db < 0) {
        const t = da / (da - db);
        result.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
    }
    poly = result;
  }
  return poly;
}
// Exact trapezoids supply the denominator. Only inscribed rectangles become
// habitable. This keeps even the middle of every wall out of courtyard voids.
function cellsOf(poly: P[], refine: boolean, band?: BayGrid): { cells: Cell[]; section: P[][] } {
  const edges = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  const xs = poly.map((p) => p.x);
  // A diagonal facade or section seam can leave the coarse rectangle
  // short of the street door. Keep a slice centered on the opening.
  if (refine && Math.min(...xs) < -1.25 && Math.max(...xs) > 1.25) xs.push(-1.25, 1.25);
  const cutsX = xs.sort((a, b) => a - b)
    .filter((n, i, arr) => !i || n - arr[i - 1] > eps);
  const boxes: Rect[] = [],
    section: P[][] = [];
  const ordinate = ([a, b]: P[], x: number) => a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x);
  for (let i = 1; i < cutsX.length; i++) {
    const left = cutsX[i - 1],
      right = cutsX[i],
      xMid = (left + right) / 2;
    const cuts = edges
      .filter(([a, b]) => a.x < xMid !== b.x < xMid)
      .sort((a, b) => ordinate(a, xMid) - ordinate(b, xMid));
    for (let j = 0; j + 1 < cuts.length; j += 2) {
      const low = cuts[j],
        high = cuts[j + 1];
      if (ordinate(high, xMid) - ordinate(low, xMid) < eps) continue;
      const sectionPiece = [
        { x: left, z: ordinate(low, left) },
        { x: right, z: ordinate(low, right) },
        { x: right, z: ordinate(high, right) },
        { x: left, z: ordinate(high, left) },
      ];
      section.push(sectionPiece);
      if (band) continue;
      const drift = Math.max(
        Math.abs(sectionPiece[0].z - sectionPiece[1].z),
        Math.abs(sectionPiece[2].z - sectionPiece[3].z),
      );
      const n = Math.max(1, Math.min(Math.ceil(drift / 2.5), Math.floor((right - left) / (refine ? 3.2 : 7))));
      for (let k = 0; k < n; k++) {
        const x = left + ((right - left) * k) / n,
          X = left + ((right - left) * (k + 1)) / n;
        const z = Math.max(ordinate(low, x), ordinate(low, X));
        const Z = Math.min(ordinate(high, x), ordinate(high, X));
        if (Z - z < 1.25) continue;
        const prev = boxes.find(
          (r) => Math.abs(r.X - x) < eps && Math.abs(r.z - z) < eps && Math.abs(r.Z - Z) < eps,
        );
        if (prev) {
          prev.X = X;
          prev.z = Math.max(prev.z, z);
          prev.Z = Math.min(prev.Z, Z);
        } else boxes.push({ x, z, X, Z });
      }
    }
  }
  return {
    cells: asCells(band ? bandBoxes(section, band.width, band.phase) : boxes),
    section,
  };
}
// Intersect the clear depth across a whole band. Each trapezoid has straight
// walls, so the two ends of each interval give its exact limiting depths.
function bandBoxes(section: P[][], width: number, phase: number): Rect[] {
  const edges = [...new Set(section.flatMap(([a, b]) => [a.x, b.x]))].sort((a, b) => a - b);
  const boxes: Rect[] = [];
  const offset = -phase * width;
  const max = edges.at(-1)!;
  let left = edges[0];
  const height = (a: P, b: P, x: number) => a.z + (b.z - a.z) * (x - a.x) / (b.x - a.x);
  for (let k = Math.floor((left - offset) / width) + 1; left < max - eps; k++) {
    const right = Math.min(max, offset + k * width);
    const cuts = [left, ...edges.filter(x => x > left + eps && x < right - eps), right];
    let clear = [[-Infinity, Infinity]];
    for (let i = 1; i < cuts.length && clear.length; i++) {
      const l = cuts[i - 1], r = cuts[i], mid = (l + r) / 2;
      const spans = section.filter(([a, b]) => a.x < mid && mid < b.x).map(([a, b, c, d]) => [
        Math.max(height(a, b, l), height(a, b, r)),
        Math.min(height(d, c, l), height(d, c, r)),
      ]);
      clear = clear.flatMap(([low, high]) => spans
        .map(([z, Z]) => [Math.max(low, z), Math.min(high, Z)])
        .filter(([z, Z]) => Z - z >= 1.25 - eps));
    }
    for (const [z, Z] of clear) boxes.push({ x: left, X: right, z, Z });
    left = right;
  }
  return boxes;
}
function common(a: Rect, b: Rect): Segment | undefined {
  const z = Math.max(a.z, b.z),
    Z = Math.min(a.Z, b.Z);
  if (Z - z > eps && (Math.abs(a.X - b.x) < eps || Math.abs(b.X - a.x) < eps)) {
    const x = Math.abs(a.X - b.x) < eps ? a.X : b.X;
    return { x, X: x, z, Z };
  }
  const x = Math.max(a.x, b.x),
    X = Math.min(a.X, b.X);
  if (X - x > eps && (Math.abs(a.Z - b.z) < eps || Math.abs(b.Z - a.z) < eps)) {
    const y = Math.abs(a.Z - b.z) < eps ? a.Z : b.Z;
    return { x, X, z: y, Z: y };
  }
}
function hallOf(cell: Cell, hallWidth: number) {
  const b = cell.swap ? transpose(cell.box) : cell.box;
  const depth = b.Z - b.z, span = b.X - b.x;
  const width = Math.min(depth, span, hallWidth);
  const free = depth - width;
  // Leave one habitable bank in a shallow wing. A narrow, skewed section
  // can instead run its hall against a wall to keep a full stair or flat.
  let margin = free < 8.4 && free >= 4.2 ? Math.min(free - 4.2, free * 0.2) : free / 2;
  if (cell.hallSide === 'near') margin = 0;
  if (cell.hallSide === 'far') margin = free;
  const v0 = b.z + margin;
  return { b, span, width, v0, v1: v0 + width };
}
function corridor(cell: Cell, width: number) {
  const { b, v0, v1 } = hallOf(cell, width);
  return oriented(cell, b.x, v0, b.X, v1);
}
function connectCells(cells: Cell[], roots: Cell[], hallWidth?: number) {
  const reached = [...roots];
  for (let i = 0; i < reached.length; i++) {
    for (const cell of cells) {
      if (reached.includes(cell)) continue;
      const parent = reached[i];
      const edge = common(parent.box, cell.box);
      if (!edge || Math.max(edge.X - edge.x, edge.Z - edge.z) < 1.25) continue;
      // Prefer the existing halls on a shared edge. A new passage across
      // the middle of a narrow bay can consume the only feasible apartment.
      let opening = edge;
      if (hallWidth) {
        const a = corridor(parent, hallWidth), b = corridor(cell, hallWidth);
        opening = [common(a, b), common(a, cell.box), common(parent.box, b)]
          .find(s => s && Math.max(s.X - s.x, s.Z - s.z) >= 1.25) ?? edge;
      }
      const p = mid(opening);
      cell.ports.push(p);
      reached[i].ports.push(p);
      reached.push(cell);
    }
  }
  return reached;
}
const publicArea = (s: LocalSpace) => ['vestibule', 'lobby', 'landing', 'hall'].includes(s.role);
const labels: Record<Role, string> = {
  vestibule: 'Тамбур',
  lobby: 'Вестибюль',
  landing: 'Этажный холл',
  hall: 'Коридор',
  stairs: 'Лестничная клетка',
  lift: 'Лифт',
  service: 'Хозяйственное помещение',
  entry: 'Прихожая',
  bath: 'Санузел',
  kitchen: 'Кухня',
  living: 'Жилая комната',
  livingKitchen: 'Кухня-гостиная',
  bedroom: 'Спальня',
};
export interface InteriorPlan {
  status: 'ok' | 'partial' | 'unavailable';
  notes: string[];
  buildingId: string;
  /** Exterior door in the city plan. localDoorIndex selects the door in this section's footprint. */
  doorIndex: number;
  localDoorIndex: number;
  sectionIndex: number;
  apartmentCountInSection: number;
  apartmentNumbers?: ApartmentNumbers;
  floorNumber: number;
  floors: number;
  floorElevationM: number;
  storeyHeightM: number;
  entrance: P;
  inward: P;
  section: P[][];
  spaces: (Space & { label: string })[];
  apartments: { id: string; number: number; poly: P[]; areaM2: number; rooms: string[] }[];
  walls: Line[];
  portals: Portal[];
  windows: (Line & { spaceId: string })[];
  vertical: {
    spaceId: string;
    kind: 'stairs' | 'lift';
    car?: 'passenger' | 'service';
    first: number;
    last: number;
    pathUp: (P & { yM: number })[];
  }[];
  marks: (Line & { kind: 'step' | 'handrail' | 'cabin' | 'doormat' })[];
  finish: ReturnType<typeof interiorProfile>['finish'];
  profile: ReturnType<typeof interiorProfile>;
  areas: { footprintM2: number; sectionM2: number; plannedM2: number; apartmentM2: number; coverage: number };
}
// Subdivide a convex cell along its long axis. The through hall and its branches
// run to the actual edge openings. The strips left beside it become apartments.
function layCell(
  cell: Cell, profile: ReturnType<typeof interiorProfile>, floor: number, add: (r: Rect, role: Role) => void,
): Bay[] {
  const { b, span, width, v0, v1 } = hallOf(cell, profile.hall);
  add(oriented(cell, b.x, v0, b.X, v1), floor === 1 && cell.ports.some((p) => p.entry) ? 'lobby' : 'landing');
  const bays: Bay[] = [];
  for (const side of [-1, 1]) {
    const v = side < 0 ? b.z : v1,
      V = side < 0 ? v0 : b.Z;
    if (V - v < eps) continue;
    const bands: { u: number; U: number; entry: boolean }[] = [];
    for (const p of cell.ports) {
      const u = cell.swap ? p.z : p.x,
        y = cell.swap ? p.x : p.z;
      // A boundary point facing the spine needs its own approach even when it
      // lands exactly at a corner of the passage.
      const margin = 0.55;
      if ((side < 0 && y >= v0 + margin) || (side > 0 && y <= v1 - margin)) continue;
      const w = Math.min(span, p.entry ? width + (profile.glazedEntry ? 0.75 : 0.5) : width);
      const left = clamp(u - w / 2, b.x, b.X - w);
      bands.push({ u: left, U: left + w, entry: !!p.entry });
    }
    bands.sort((a, b) => a.u - b.u);
    const merged: typeof bands = [];
    for (const band of bands) {
      const prev = merged.at(-1);
      if (prev && band.u <= prev.U + eps) {
        prev.U = Math.max(prev.U, band.U);
        prev.entry ||= band.entry;
      } else merged.push(band);
    }
    let next = b.x;
    for (const band of merged) {
      if (band.u - next > eps) bays.push({ cell, u: next, U: band.u, v, V, side });
      // Split only an approach entering through its short end, never across
      // a side portal. Geometry of this branch stays reserved on upper floors.
      const exteriorAtEnd = cell.ports.some(
        (p) => p.entry && Math.abs((cell.swap ? p.x : p.z) - (side < 0 ? v : V)) < eps,
      );
      if (band.entry && exteriorAtEnd && V - v > profile.vestibule + 1.15) {
        const cut = side < 0 ? v + profile.vestibule : V - profile.vestibule;
        const near: Role = floor === 1 ? 'vestibule' : 'hall';
        const far: Role = floor === 1 ? 'lobby' : 'hall';
        add(oriented(cell, band.u, v, band.U, cut), side < 0 ? near : far);
        add(oriented(cell, band.u, cut, band.U, V), side < 0 ? far : near);
      } else add(oriented(cell, band.u, v, band.U, V), band.entry && floor === 1 ? 'lobby' : 'hall');
      next = band.U;
    }
    if (b.X - next > eps) bays.push({ cell, u: next, U: b.X, v, V, side });
  }
  return bays;
}
function reserve(bays: Bay[], along: number, across: number, target: P, rotate = true) {
  let best: { i: number; rect: Rect; start: boolean; n: number; score: number } | undefined;
  for (let i = 0; i < bays.length; i++) {
    const b = bays[i];
    for (const [n, d] of rotate ? [[along, across], [across, along]] : [[along, across]]) {
      if (b.U - b.u + eps < n || b.V - b.v + eps < d) continue;
      for (const start of [true, false]) {
        const u = start ? b.u : b.U - n,
          v = b.side < 0 ? b.V - d : b.v;
        const rect = oriented(b.cell, u, v, u + n, v + d);
        const score = distance(mid(rect), target) + 0.25 * n * (b.V - b.v - d);
        if (!best || score < best.score - eps) best = { i, rect, start, n, score };
      }
    }
  }
  if (!best) return undefined;
  const b = bays[best.i];
  if (best.start) b.u += best.n;
  else b.U -= best.n;
  return { rect: best.rect, cell: b.cell };
}
// Rectangular clear floor areas. A private entry reaches the bathroom and each
// habitable room directly. The wider flats get a separate kitchen or bedroom.
function furnish(
  b: Bay,
  id: string,
  family: string,
  mirror: boolean,
  add: (r: Rect, role: Role, id: string) => void,
) {
  const w = b.U - b.u,
    d = b.V - b.v;
  const inner = b.side < 0 ? b.V : b.v;
  const wet = Math.min(2.6, Math.max(1.7, d * 0.31));
  const emit = (x: number, y: number, X: number, Y: number, role: Role) => {
    const a = inner + b.side * y,
      c = inner + b.side * Y;
    const lo = mirror ? b.U - X : b.u + x,
      hi = mirror ? b.U - x : b.u + X;
    add(oriented(b.cell, lo, Math.min(a, c), hi, Math.max(a, c)), role, id);
  };
  const rooms = Math.min(5, Math.max(1, Math.floor(w / 2.95)));
  const bath = Math.min(2.25, Math.max(1.45, w * 0.22), w / rooms - 0.95);
  emit(0, 0, bath, wet, 'bath');
  emit(bath, 0, w, wet, 'entry');
  const traditional = family === 'panel' || family === 'historic';
  // With three or more windowside bays, allow both a kitchen and a bedroom.
  for (let k = 0; k < rooms; k++) {
    const role =
      k === 0
        ? rooms > 1 && traditional
          ? 'kitchen'
          : 'livingKitchen'
        : k === 1 && traditional
          ? 'living'
          : 'bedroom';
    emit((w * k) / rooms, wet, (w * (k + 1)) / rooms, d, role);
  }
}
function opening(edge: Segment, width: number, at?: number): Segment {
  const horizontal = edge.X - edge.x > eps;
  const lo = horizontal ? edge.x : edge.z,
    hi = horizontal ? edge.X : edge.Z;
  const half = Math.min(width, hi - lo) / 2;
  const c = clamp(at ?? (lo + hi) / 2, lo + half, hi - half);
  return horizontal ? { ...edge, x: c - half, X: c + half } : { ...edge, z: c - half, Z: c + half };
}
function doorsFor(spaces: LocalSpace[], coreHalls: Set<string>) {
  const doors: LocalPortal[] = [];
  const join = (a: LocalSpace, b: LocalSpace, edge: Segment, kind: Portal['kind'], w: number) =>
    doors.push({ ...opening(edge, w), from: a.id, to: b.id, kind });
  for (let i = 0; i < spaces.length; i++) {
    const a = spaces[i];
    if (!publicArea(a)) continue;
    for (const b of spaces.slice(i + 1)) {
      if (!publicArea(b)) continue;
      const edge = common(a, b);
      const glass = a.role === 'vestibule' || b.role === 'vestibule';
      // A clear passage between convex pieces may be split by a T-junction.
      // Keep both halves of a 1.25 m through opening in the navigation mesh.
      if (!edge || Math.max(edge.X - edge.x, edge.Z - edge.z) < (glass ? 0.75 : 0.54) - eps) continue;
      join(a, b, edge, glass ? 'door' : 'passage', glass ? 1.2 : Infinity);
    }
  }
  for (const a of spaces) {
    if (publicArea(a)) continue;
    const internal = !!a.apartment && a.role !== 'entry';
    let best: { b: LocalSpace; edge: Segment; length: number } | undefined;
    for (const b of spaces) {
      if (internal ? b.apartment !== a.apartment || b.role !== 'entry' : !publicArea(b)) continue;
      if ((a.role === 'stairs' || a.role === 'lift') && !coreHalls.has(b.id)) continue;
      const edge = common(a, b);
      if (!edge) continue;
      const length = Math.max(edge.X - edge.x, edge.Z - edge.z);
      if (length >= 0.72 - eps && (!best || length > best.length + eps)) best = { b, edge, length };
    }
    if (best) {
      const alongX = a.X - a.x > a.Z - a.z;
      const sideDoor = alongX ? best.edge.X - best.edge.x > eps : best.edge.Z - best.edge.z > eps;
      const end = alongX ? a.x : a.z;
      const clear = a.role === 'stairs' && sideDoor ? opening(best.edge, 1.05, end + 0.58) : best.edge;
      join(
        best.b,
        a,
        clear,
        a.role === 'entry' ? 'apartment' : a.role === 'lift' ? 'lift' : 'door',
        a.role === 'bath' ? 0.75 : a.role === 'stairs' ? 1.05 : a.role === 'lift' ? 1.0 : 0.9,
      );
    }
  }
  // The full 1.2 m opening must straddle the actual exterior door anchor.
  const candidates = spaces.filter(s =>
    coreHalls.has(s.id) && Math.abs(s.z) < eps && s.x <= -0.6 + eps && s.X >= 0.6 - eps);
  const a = candidates.sort((a, b) => b.X - b.x - (a.X - a.x))[0];
  if (a)
    doors.push({
      ...opening({ x: a.x, X: a.X, z: 0, Z: 0 }, 1.2, 0),
      from: 'outside',
      to: a.id,
      kind: 'entrance',
    });
  return doors;
}
function wallLines(rooms: LocalSpace[], doors: LocalPortal[]): Segment[] {
  type Run = { constCoord: number; flat: boolean; solids: number[][]; holes: number[][] };
  const runs = new Map<string, Run>();
  function insert(s: Segment, hole: boolean) {
    const flat = Math.abs(s.z - s.Z) < eps,
      c = flat ? s.z : s.x;
    const key = (flat ? 'h' : 'v') + Math.round(c / eps);
    let r = runs.get(key);
    if (!r) {
      r = { constCoord: c, flat, solids: [], holes: [] };
      runs.set(key, r);
    }
    (hole ? r.holes : r.solids).push(flat ? [s.x, s.X] : [s.z, s.Z]);
  }
  for (const r of rooms) {
    insert({ ...r, Z: r.z }, false);
    insert({ ...r, z: r.Z }, false);
    insert({ ...r, X: r.x }, false);
    insert({ ...r, x: r.X }, false);
  }
  for (const d of doors) insert(d, true);
  const out: Segment[] = [];
  for (const { constCoord: c, flat, solids, holes } of runs.values()) {
    // Sweep endpoints, emitting each shared wall once and cutting real openings.
    const events = [
      ...solids.flatMap(([l, r]) => [
        [l, 1, 0],
        [r, -1, 0],
      ]),
      ...holes.flatMap(([l, r]) => [
        [l, 0, 1],
        [r, 0, -1],
      ]),
    ].sort((a, b) => a[0] - b[0]);
    let solid = 0,
      hole = 0,
      last = events[0][0];
    for (const [p, s, h] of events) {
      if (p - last > eps && solid > 0 && !hole)
        out.push(flat ? { x: last, X: p, z: c, Z: c } : { x: c, X: c, z: last, Z: p });
      solid += s;
      hole += h;
      last = p;
    }
  }
  return out;
}
/** Build one floor of one entrance on demand. doorIndex is zero-based;
 * floorNumber starts at 1 (street). Spaces and portals share world coordinates.
 * To walk a portal use center -> midpoint(a,b) -> center (both directions).
 * Across floors keep localDoorIndex and vertical.spaceId, change floorNumber.
 * 'outside' is the street node on level 1. The supplied PRNG varies only a doormat.
 * Input: finite simple single-ring metre footprint, facade door anchors, no holes. */
export function residentialInterior(
  building: InteriorHouse,
  housingClass: HousingClass,
  random: Random,
  doorIndex: number,
  floorNumber: number,
): InteriorPlan {
  const plan = sectionInterior(building, housingClass, random, doorIndex, floorNumber);
  const numbers = building.apartmentNumbers;
  if (numbers) {
    plan.apartmentNumbers = numbers;
    plan.apartmentCountInSection = numbers.first === null ? 0 : numbers.last! - numbers.first + 1;
    const first = firstOnFloor(numbers, floorNumber);
    if (first !== null) plan.apartments.forEach((flat, i) => { flat.number = first + i; });
  }
  return plan;
}

function sectionInterior(
  building: InteriorHouse, housingClass: HousingClass, random: Random, doorIndex: number, floorNumber: number,
): InteriorPlan {
  // Keep the familiar room grid in ordinary sections. For acute sections,
  // use a finer inscribed grid if the first pass cannot reach or fit the core.
  const attempt = (level: number, draw: Random, refine: boolean, band?: BayGrid) =>
    buildInteriorFloor(building, housingClass, draw, doorIndex, level, refine, false, band) ??
    buildInteriorFloor(building, housingClass, draw, doorIndex, level, refine, true, band)!;
  function stack(refine: boolean, band?: BayGrid) {
    const plan = attempt(floorNumber, random, refine, band);
    if (plan.status === 'unavailable' || building.floors === 1 || !building.shops?.some(s => s.buildingId === building.id))
      return plan;
    // Both floor types must accept the same refinement. A disconnected upper
    // floor must not leave the street pointing at a different stair or lift.
    const other = attempt(floorNumber === 1 ? 2 : 1, () => 0.5, refine, band);
    const sameCore = plan.vertical.length === other.vertical.length && plan.vertical.every(v => {
      const a = plan.spaces.find(s => s.id === v.spaceId)!;
      const b = other.spaces.find(s => s.id === v.spaceId);
      return b && distance(a.center, b.center) < eps && a.poly.every((p, i) => distance(p, b.poly[i]) < eps);
    });
    if (other.status !== 'unavailable' && sameCore && plan.apartmentCountInSection === other.apartmentCountInSection)
      return plan;
    return {
      ...plan, status: 'unavailable' as const, apartmentCountInSection: 0,
      notes: [...plan.notes, 'Нет общей доступной лестничной группы на первом и верхних этажах.'],
      spaces: [], apartments: [], walls: [], portals: [], windows: [], vertical: [], marks: [],
      areas: { ...plan.areas, plannedM2: 0, apartmentM2: 0, coverage: 0 },
    };
  }
  const first = stack(false);
  if (!first.section.length) return first;
  const requiredShafts = Number(first.floors > 1) + Number(first.floors >= first.profile.passengerAt) +
    Number(first.floors >= first.profile.sharedAt);
  const complete = (p: InteriorPlan) => p.status !== 'unavailable' &&
    p.apartmentCountInSection > 0 && p.vertical.length === requiredShafts;
  if (complete(first)) return first;

  let best = first;
  // Rank whole sections using counts common to every storey. A floor with a
  // different number of ground-floor flats must still select the same grid.
  function consider(p: InteriorPlan) {
    if (p.status === 'unavailable') return;
    const hasHome = p.apartmentCountInSection > 0, hadHome = best.apartmentCountInSection > 0;
    if ((hadHome && !hasHome) || p.vertical.length < best.vertical.length) return;
    if (best.status === 'unavailable' || hasHome !== hadHome || p.vertical.length > best.vertical.length) best = p;
  }
  consider(stack(true));
  if (complete(best)) return best;
  // A corridor following each cell's longest side can consume the whole
  // habitable depth of a shallow wing. Try a corridor across successive
  // bands once the usual layouts have failed to fit the core and a home.
  for (const hallAcrossBands of [false, true]) {
    for (const band of entranceGrids(hallAcrossBands)) {
      const plan = stack(true, band);
      if (complete(plan)) return plan;
      consider(plan);
    }
  }
  return best;
}
// Fit bands on either axis of the doorway, first with a central hall, then
// a single bank along either wall. Half-metre spans and quarter-bay offsets
// allow the stair to clear a section seam or an oblique shop wall.
function* entranceGrids(hallAcrossBands: boolean): Generator<BayGrid> {
  for (const hallSide of ['balanced', 'near', 'far'] as const) {
    for (const across of [true, false]) {
      for (const phase of [0, 0.5, 0.25, 0.75]) {
        for (let width = 5; width <= 13; width += 0.5) yield { width, phase, across, hallSide, hallAcrossBands };
      }
    }
  }
}

function buildInteriorFloor(
  building: InteriorHouse, housingClass: HousingClass, random: Random,
  doorIndex: number, floorNumber: number, refine: boolean, replanCore: boolean, band?: BayGrid,
): InteriorPlan | undefined {
  const { poly, doors, floors } = building;
  if (!Number.isInteger(doorIndex) || doorIndex < 0 || doorIndex >= doors.length)
    throw new RangeError('doorIndex');
  if (!Number.isInteger(floors) || !Number.isInteger(floorNumber) || floorNumber < 1 || floorNumber > floors)
    throw new RangeError('floorNumber');
  const finite = (p: P) => Number.isFinite(p.x) && Number.isFinite(p.z);
  if (
    !poly.every(finite) ||
    !doors.every(finite) ||
    !Number.isFinite(building.heightM) ||
    building.heightM <= 0
  )
    throw new RangeError('Некорректные координаты или высота корпуса');
  const profile = interiorProfile(building.era, housingClass);
  const { family, finish } = profile;
  const rich = housingClass === 'business' || housingClass === 'premium';
  const { first, upper } = twoStoreyHeights(building);
  if (!Number.isFinite(first) || first <= 0 || !Number.isFinite(upper) || upper <= 0)
    throw new RangeError('Некорректная высота этажа');
  const footprintM2 = Math.abs(signedArea(poly));
  const plan: InteriorPlan = {
    status: 'unavailable',
    notes: [],
    buildingId: building.id,
    doorIndex: building.exteriorDoorIndex ?? doorIndex,
    localDoorIndex: doorIndex,
    sectionIndex: building.sectionIndex ?? doorIndex,
    apartmentCountInSection: 0,
    floorNumber,
    floors,
    floorElevationM: floorNumber === 1 ? 0 : first + (floorNumber - 2) * upper,
    storeyHeightM: floorNumber === 1 ? first : upper,
    entrance: doors[doorIndex],
    inward: { x: 0, z: 0 },
    section: [],
    spaces: [],
    apartments: [],
    walls: [],
    portals: [],
    windows: [],
    vertical: [],
    marks: [],
    finish,
    profile,
    areas: { footprintM2, sectionM2: 0, plannedM2: 0, apartmentM2: 0, coverage: 0 },
  };
  const unavailable = (why: string) => {
    plan.apartmentCountInSection = 0;
    plan.notes.push(why);
    return plan;
  };
  if (building.kind !== 'house' || footprintM2 < 1) return unavailable('Требуется контур жилого дома.');
  const projected = doors.map((d) => snapDoor(d, poly));
  const { at, dir, offset } = projected[doorIndex];
  if (offset > 0.75) return unavailable('Вход удалён от фасада более чем на 0,75 м.');
  if (projected.some((q, i) => i !== doorIndex && distance(q.at, at) < eps))
    return unavailable('Совпадающие входы.');
  plan.entrance = at;
  const sign = Math.sign(signedArea(poly));
  const normal = { x: -dir.z * sign, z: dir.x * sign };
  plan.inward = normal;
  const local = (p: P) => ({
    x: (p.x - at.x) * dir.x + (p.z - at.z) * dir.z,
    z: (p.x - at.x) * normal.x + (p.z - at.z) * normal.z,
  });
  const world = (x: number, z: number): P => ({
    x: at.x + x * dir.x + z * normal.x,
    z: at.z + x * dir.z + z * normal.z,
  });
  const corners = (r: Rect) => [world(r.x, r.z), world(r.X, r.z), world(r.X, r.Z), world(r.x, r.Z)];
  const line = (r: Segment): Line => ({ a: world(r.x, r.z), b: world(r.X, r.Z) });
  const outline = nearestSection(
    poly.map(local),
    projected.filter((_, i) => i !== doorIndex).map((q) => local(q.at)),
  );
  const turn = (p: P): P => ({ x: p.z, z: p.x });
  const grid = cellsOf(band?.across ? outline.map(turn) : outline, refine, band);
  const boxes = grid.cells.map(c => band?.across ? transpose(c.box) : c.box);
  let section = band?.across ? grid.section.map(piece => piece.map(turn).reverse()) : grid.section;
  const shops = (building.shops ?? []).filter(s => s.buildingId === building.id).map(s => shopOutline(s, local));
  const partition = partitionShops(boxes, replanCore ? shops : [], refine);
  const cells = asCells(partition.free);
  if (floorNumber === 1) {
    for (const shop of shops) section = section.flatMap(piece => cutShop(piece, shop).outside);
  }
  plan.section = section.map((p) => p.map((q) => world(q.x, q.z)));
  plan.areas.sectionM2 = section.reduce((n, p) => n + Math.abs(signedArea(p)), 0);
  const entry = cells
    .filter((c) => c.box.x <= eps && c.box.X >= -eps && Math.abs(c.box.z) < eps)
    .sort((a, b) => size(b.box) - size(a.box))[0];
  if (!entry) return unavailable('У входа отсутствует вписанная площадка.');
  const spaces: LocalSpace[] = [];
  const add = (r: Rect, role: Role, apartment?: string, id?: string) => {
    const s = { ...r, role, apartment, id: id ?? role + '-' + (spaces.length + 1) };
    spaces.push(s);
    return s;
  };
  entry.ports.push({ x: 0, z: 0, entry: true });
  if (band) for (const cell of cells) {
    cell.hallSide = band.hallSide;
    if (band.hallAcrossBands) cell.swap = band.across;
  }
  const connected = connectCells(cells, [entry], band && profile.hall);
  // Extra rooms above the shops attach to the same core. Reserve their future
  // access points on both floors before fixing any stair or lift footprint.
  const upperCells = partition.above.length
    ? connectCells([...cells, ...asCells(partition.above)], connected).slice(connected.length)
    : [];
  const bays = connected.flatMap((c) => layCell(c, profile, floorNumber, add));
  const coreHalls = new Set(spaces.map(s => s.id));
  const core = (r: Rect, role: 'stairs' | 'lift', id: string, car?: 'passenger' | 'service') => {
    add(r, role, undefined, id);
    plan.vertical.push({ spaceId: id, kind: role, car, first: 1, last: floors, pathUp: [] });
  };
  const maxRise = Math.max(first, upper);
  const stairLength = maxRise > 4.35 ? 5.3 : maxRise > 3.5 ? 4.95 : 4.8;
  const origin = { x: 0, z: 0 };
  const stair = floors > 1
    ? reserve(bays, stairLength, 2.65, origin) ?? reserve(bays, Math.max(4.25, stairLength - 0.45), 2.35, origin)
    : undefined;
  if (floors > 1 && !stair) return unavailable('Доступной площади для лестничной клетки недостаточно.');
  if (stair) core(stair.rect, 'stairs', 'stairs');
  const liftCount = floors >= profile.sharedAt ? 2 : floors >= profile.passengerAt ? 1 : 0;
  const shaftNear = stair ? mid(stair.rect) : origin;
  // A pair shares a landing when the bank fits along the corridor. A
  // narrow legacy section can place its two shafts on separate walls.
  const bank = liftCount === 2 ? reserve(bays, 4.8, 2.35, shaftNear, false) : undefined;
  if (bank) {
    const rect = bank.cell.swap ? transpose(bank.rect) : bank.rect;
    const split = rect.x + 2.15;
    core(oriented(bank.cell, rect.x, rect.z, split, rect.Z), 'lift', 'lift-1', 'passenger');
    core(oriented(bank.cell, split, rect.z, rect.X, rect.Z), 'lift', 'lift-2', 'service');
  } else {
    for (let i = 0; i < liftCount; i++) {
      const shaft = reserve(bays, i === 0 ? 2.15 : 2.55, i === 0 ? 2 : 2.3, shaftNear);
      if (shaft) core(shaft.rect, 'lift', 'lift-' + (i + 1), i === 0 ? 'passenger' : 'service');
      else {
        plan.notes.push('Для предусмотренного типологией лифта недостаточно места.');
        break;
      }
    }
  }
  const target = profile.flats;
  let groundBays = bays;
  if (!replanCore && shops.length) {
    // Keep an existing viable stair, lobby and shaft stack in its original
    // position. Only replan the core if a shop physically occupies that space.
    const publicBoxes = spaces.map(s => ({ x: s.x, z: s.z, X: s.X, Z: s.Z }));
    if (partitionShops(publicBoxes, shops, false).above.length) return undefined;
    groundBays = bays.flatMap(b => {
      const { free } = partitionShops([boxOf(b)], shops, refine);
      return free.flatMap(piece => {
        const r = b.cell.swap ? transpose(piece) : piece;
        // A surviving private bay needs a door on its original corridor.
        if (b.side < 0 ? Math.abs(r.Z - b.V) > eps : Math.abs(r.z - b.v) > eps) return [];
        return [{ ...b, u: r.x, U: r.X, v: r.z, V: r.Z }];
      });
    });
  }
  const flatCount = (b: Bay) => {
    const w = b.U - b.u, d = b.V - b.v;
    if (d < 4.2 || w < 4.4 || d * w < 22) return 0;
    return Math.max(1, Math.min(Math.floor(w / 4.4), Math.floor(d * w / 22), Math.round(d * w / target)));
  };
  const groundCount = groundBays.reduce((n, b) => n + flatCount(b), 0);
  const extra = upperCells.flatMap(c => layCell(c, profile, 2, floorNumber === 1 ? () => {} : add));
  const upperBays = [...bays, ...extra];
  const upperCount = upperBays.reduce((n, b) => n + flatCount(b), 0);
  plan.apartmentCountInSection = groundCount + (floors - 1) * upperCount;
  const preceding = floorNumber === 1 ? 0 : groundCount + (floorNumber - 2) * upperCount;
  let pattern = doorIndex + 1;
  for (const ch of building.id) pattern = (Math.imul(pattern, 31) + ch.charCodeAt(0)) | 0;
  for (const b of floorNumber === 1 ? groundBays : upperBays) {
    const d = b.V - b.v,
      w = b.U - b.u;
    if (w < eps || d < eps) continue;
    const count = flatCount(b);
    if (!count) {
      if (w >= 1.1 && d >= 1.1) add(boxOf(b), 'service');
      continue;
    }
    for (let j = 0; j < count; j++) {
      const part = { ...b, u: b.u + (w * j) / count, U: b.u + (w * (j + 1)) / count };
      const r = boxOf(part), number = preceding + plan.apartments.length + 1;
      const id = apartmentId(plan.buildingId, plan.doorIndex, plan.sectionIndex, floorNumber, number);
      const n = spaces.length;
      pattern = (Math.imul(pattern, 1664525) + 1013904223) | 0;
      furnish(part, id, family, pattern < 0, add);
      plan.apartments.push({
        id,
        number,
        poly: corners(r),
        areaM2: size(r),
        rooms: spaces.slice(n).map((s) => s.id),
      });
    }
  }
  const allDoors = doorsFor(spaces, coreHalls);
  // A candidate can be geometrically feasible while its branch opens onto
  // a clipped sliver. Only deliver floors with a continuous route from entry.
  const neighbors = new Map<string, string[]>([
    ['outside', []],
    ...spaces.map((s) => [s.id, []] as [string, string[]]),
  ]);
  for (const d of allDoors) {
    neighbors.get(d.from)!.push(d.to);
    neighbors.get(d.to)!.push(d.from);
  }
  const reached = new Set(['outside']);
  for (const id of reached) for (const next of neighbors.get(id)!) reached.add(next);
  if (reached.size !== neighbors.size) {
    plan.apartments = [];
    plan.vertical = [];
    return unavailable('Ширины проходов недостаточно для связного плана.');
  }
  const portals = allDoors.filter((d) => floorNumber === 1 || d.kind !== 'entrance');
  const facade = poly.map(local);
  const rise = plan.storeyHeightM;
  for (const s of spaces) {
    plan.spaces.push({
      id: s.id,
      role: s.role,
      label: labels[s.role],
      apartment: s.apartment,
      poly: corners(s),
      center: world(mid(s).x, mid(s).z),
    });
    if (s.role === 'stairs') {
      const swap = s.Z - s.z > s.X - s.x,
        r = swap ? transpose(s) : s,
        y = (r.Z + r.z) / 2;
      const draw = (kind: 'step' | 'handrail', x: number, z: number, X: number, Z: number) =>
        plan.marks.push({ ...line(swap ? transpose({ x, z, X, Z }) : { x, z, X, Z }), kind });
      const arrival = mid(portals.find((d) => d.to === s.id)!);
      const nearLow = (swap ? arrival.z : arrival.x) < (r.x + r.X) / 2;
      const u = nearLow ? r.x + 0.56 : r.X - 0.56,
        opposite = nearLow ? r.X - 0.56 : r.x + 0.56;
      const v1 = (r.z + y) / 2,
        v2 = (y + r.Z) / 2;
      const xyz = (a: number, b: number, h: number) => ({
        ...world(swap ? b : a, swap ? a : b),
        yM: plan.floorElevationM + h,
      });
      plan.spaces[plan.spaces.length - 1].center = world(swap ? y : u, swap ? u : y);
      const travel = plan.vertical.find((c) => c.spaceId === s.id)!;
      if (floorNumber < floors)
        travel.pathUp = [
          xyz(u, y, 0),
          xyz(u, v1, 0),
          xyz(opposite, v1, rise / 2),
          xyz(opposite, v2, rise / 2),
          xyz(u, v2, rise),
          xyz(u, y, rise),
        ];
      const run = r.X - r.x - 1.6;
      const treads = Math.max(6, Math.ceil(rise / 0.34));
      for (let t = 0; t <= Math.min(treads, 24); t++) {
        const x = r.x + 0.8 + (run * t) / Math.min(treads, 24);
        draw('step', x, r.z + 0.1, x, y - 0.07);
        draw('step', x, y + 0.07, x, r.Z - 0.1);
      }
      draw('handrail', r.x + 0.8, y, r.X - 0.8, y);
    } else if (s.role === 'lift') {
      const center = world(mid(s).x, mid(s).z);
      if (floorNumber < floors)
        plan.vertical.find((v) => v.spaceId === s.id)!.pathUp = [
          { ...center, yM: plan.floorElevationM },
          { ...center, yM: plan.floorElevationM + rise },
        ];
      const c = { x: s.x + 0.13, z: s.z + 0.13, X: s.X - 0.13, Z: s.Z - 0.13 };
      for (const edge of [
        { ...c, X: c.x },
        { ...c, x: c.X },
        { ...c, Z: c.z },
        { ...c, z: c.Z },
      ]) {
        // Leave the cabin doorway open on the shaft portal side.
        const d = portals.find((p) => p.to === s.id);
        if (
          d &&
          ((d.X === d.x && edge.X === edge.x && Math.abs(edge.x - d.x) < 0.15) ||
            (d.Z === d.z && edge.Z === edge.z && Math.abs(edge.z - d.z) < 0.15))
        )
          continue;
        plan.marks.push({ ...line(edge), kind: 'cabin' });
      }
    }
    if (['bedroom', 'livingKitchen', 'kitchen', 'living'].includes(s.role)) {
      // Only a wall collinear with the actual shell can carry a window.
      // Clip away narrow piers. An artificial section seam never gets glazing.
      for (let i = 0; i < facade.length; i++) {
        const a = facade[i],
          b = facade[(i + 1) % facade.length];
        const horizontal = Math.abs(a.z - b.z) < eps;
        if (!horizontal && Math.abs(a.x - b.x) >= eps) continue;
        const axis = horizontal ? a.z : a.x,
          lo = horizontal ? s.z : s.x,
          hi = horizontal ? s.Z : s.X;
        if (Math.min(Math.abs(axis - lo), Math.abs(axis - hi)) > eps) continue;
        const left =
          Math.max(horizontal ? s.x : s.z, Math.min(horizontal ? a.x : a.z, horizontal ? b.x : b.z)) + 0.22;
        const right =
          Math.min(horizontal ? s.X : s.Z, Math.max(horizontal ? a.x : a.z, horizontal ? b.x : b.z)) - 0.22;
        if (right - left < 0.85) continue;
        const edge = horizontal
          ? { x: left, X: right, z: axis, Z: axis }
          : { x: axis, X: axis, z: left, Z: right };
        plan.windows.push({ ...line(opening(edge, rich ? 1.8 : 1.45)), spaceId: s.id });
      }
    }
  }
  const e = portals.find((p) => p.kind === 'entrance');
  if (e) {
    const p = mid(e);
    const width = (e.X - e.x) * (0.32 + 0.1 * clamp(random(), 0, 1));
    plan.marks.push({ ...line({ x: p.x - width, X: p.x + width, z: 0.39, Z: 0.39 }), kind: 'doormat' });
  }
  plan.portals = portals.map((p) => ({ ...line(p), from: p.from, to: p.to, kind: p.kind }));
  plan.walls = wallLines(spaces, portals).map(line);
  plan.areas.plannedM2 = spaces.reduce((n, s) => n + size(s), 0);
  plan.areas.apartmentM2 = plan.apartments.reduce((n, a) => n + a.areaM2, 0);
  plan.areas.coverage = plan.areas.plannedM2 / plan.areas.sectionM2;
  if (connected.length < cells.length) plan.notes.push('Часть секции отделена выемкой или узкой перемычкой.');
  if (!plan.apartments.length) plan.notes.push('Целая квартира в доступных пролётах не помещается.');
  if (plan.areas.coverage < 0.98)
    plan.notes.push('Косые остатки и свободная площадь за ядром включены в площадь секции.');
  plan.status = plan.notes.length ? 'partial' : 'ok';
  return plan;
}
