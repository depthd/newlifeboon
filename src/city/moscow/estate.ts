/** Modern Moscow apartment courts. Coordinates, heights and clear widths are in metres.
 * Call estateFabric before access planning, then estatePlay after placing links and parking.
 * Examples informing the model: https://www.wowhaus.org/project/zilart-moskva
 * https://afa-group.ru/portfolio/plejhab-piramidy-v-buninskih-lugah/
 * Section dimensions and class profiles below are procedural choices for LifeBoon.
 */
import {
  area,
  center,
  cross,
  dist,
  fits,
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

export type HousingClass = 'standard' | 'comfort' | 'business' | 'premium';
type Segment = { a: P; b: P };
type FrontUse = 'residential' | 'shop' | 'service' | 'ancillary';
export interface EstateSection {
  poly: P[];
  floors: number;
  height: number;
  material: string;
  entry: P;
  /** Second residential door to the same stairwell, outside the protected court. */
  streetEntry?: P;
  frontage: Segment & { use: FrontUse; door?: P };
}
export interface EstateBuilding extends Building {
  kind: 'house';
  housingClass: HousingClass;
  height: number;
  groundFloorHeight: number;
  floorHeight: number;
  sections: EstateSection[];
}
export interface EstatePassage extends Segment {
  parcelId: number;
  /** a = outer sidewalk edge or promenade, b = court side. For the access planner. */
  kind: 'foot' | 'service';
  width: number;
  poly: P[];
  streetEdge: number | null;
}
export interface EstateFabric {
  buildings: EstateBuilding[];
  yards: Yard[];
  passages: EstatePassage[];
  /** Open land separating courts in large blocks. */
  promenades: P[][];
  protectedParcels: P[][];
}

const profiles = {
  standard: {
    floors: [10, 17],
    accent: 3,
    bay: 28,
    depth: 15,
    ground: 3.8,
    storey: 2.95,
    finishes: ['render-light', 'render-ochre'],
    seats: 'steel-timber',
    open: 0.35,
  },
  comfort: {
    floors: [9, 18],
    accent: 5,
    bay: 26,
    depth: 16,
    ground: 4.2,
    storey: 3.05,
    finishes: ['brick-red', 'fibre-cement'],
    seats: 'larch',
    open: 0.4,
  },
  business: {
    floors: [8, 16],
    accent: 6,
    bay: 24,
    depth: 17,
    ground: 4.6,
    storey: 3.25,
    finishes: ['clinker', 'architectural-concrete', 'glazed-brick'],
    seats: 'hardwood',
    open: 0.5,
  },
  premium: {
    floors: [6, 12],
    accent: 3,
    bay: 22,
    depth: 17,
    ground: 4.8,
    storey: 3.45,
    finishes: ['limestone', 'relief-clinker', 'bronze-metal'],
    seats: 'oak',
    open: 0.55,
  },
};

function convex(poly: P[]) {
  return (
    poly.length >= 3 &&
    area(poly) > 1e-4 &&
    poly.every((a, i) => {
      const b = poly[(i + 1) % poly.length];
      return (
        Number.isFinite(a.x) &&
        Number.isFinite(a.z) &&
        dist(a, b) > 1e-5 &&
        poly.every((p) => cross(a, b, p) >= -1e-6)
      );
    })
  );
}

function frame(a: P, b: P) {
  const length = dist(a, b);
  const u = (b.x - a.x) / length,
    v = (b.z - a.z) / length;
  return {
    a,
    b,
    u,
    v,
    length,
    angle: Math.atan2(v, u),
    x: (p: P) => (p.x - a.x) * u + (p.z - a.z) * v,
    y: (p: P) => (p.z - a.z) * u - (p.x - a.x) * v,
    at: (x: number, y: number): P => ({ x: a.x + u * x - v * y, z: a.z + v * x + u * y }),
  };
}
type Frame = ReturnType<typeof frame>;
const sides = (poly: P[]) => poly.map((p, i) => frame(p, poly[(i + 1) % poly.length]));
const longest = (poly: P[]) => sides(poly).reduce((a, b) => (a.length >= b.length ? a : b));
const span = (poly: P[], axis: (p: P) => number) => {
  const v = poly.map(axis);
  return [Math.min(...v), Math.max(...v)] as const;
};

/** Clip a convex polygon by a signed half-plane. */
function clip(poly: P[], value: (p: P) => number) {
  const out: P[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length],
      a = value(p),
      b = value(q);
    if (a >= 0) out.push(p);
    if (a < 0 !== b < 0) out.push(mix(p, q, a / (a - b)));
  });
  return out.filter((p, i) => dist(p, out[(i + 1) % out.length]) > 1e-6);
}
function strip(poly: P[], axis: (p: P) => number, lo: number, hi: number) {
  return clip(
    clip(poly, (p) => axis(p) - lo),
    (p) => hi - axis(p),
  );
}

function parcels(lot: P[], promenades: P[][], level = 0): P[][] {
  const f = longest(lot),
    [a, b] = span(lot, f.x);
  if (b - a < 220 || level === 3) return [lot];
  const mid = (a + b) / 2;
  const left = clip(lot, (p) => mid - 5 - f.x(p)),
    right = clip(lot, (p) => f.x(p) - mid - 5);
  if ([left, right].some((p) => area(inset(p, 22)) < 350)) return [lot];
  promenades.push(strip(lot, f.x, mid - 5, mid + 5));
  return [...parcels(left, promenades, level + 1), ...parcels(right, promenades, level + 1)];
}

/** Longitudinal interval where both faces of a full-depth rectangular wing fit. */
function facadeRange(lot: P[], f: Frame, depth: number) {
  let lo = 1,
    hi = f.length - 1;
  for (const edge of sides(lot)) {
    const normalSlope = edge.u * f.v - edge.v * f.u;
    const intercept = Math.min(edge.y(f.at(0, 0.1)), edge.y(f.at(0, depth + 0.1))) - 0.05;
    if (Math.abs(normalSlope) < 1e-8) {
      if (intercept < -1e-6) return [];
    } else if (normalSlope > 0) lo = Math.max(lo, -intercept / normalSlope);
    else hi = Math.min(hi, -intercept / normalSlope);
  }
  return hi > lo ? [[lo, hi]] : [];
}

function freeRanges(lot: P[], f: Frame, depth: number, obstacles: P[][]) {
  let ranges = facadeRange(lot, f, depth);
  for (const poly of obstacles) {
    // Includes corner clearance; projections are taken only where the strips meet.
    const band = strip(poly, f.y, -5.5, depth + 5.6);
    if (!band.length) continue;
    const [lo, hi] = span(band, f.x);
    ranges = ranges.flatMap(([a, b]) =>
      [
        [a, Math.min(b, lo - 5.5)],
        [Math.max(a, hi + 5.5), b],
      ].filter(([l, r]) => r - l >= 18),
    );
  }
  return ranges;
}

function house(
  id: string,
  f: Frame,
  lo: number,
  hi: number,
  depth: number,
  external: boolean,
  main: boolean,
  c: HousingClass,
  rng: Random,
): EstateBuilding {
  const pr = profiles[c];
  const count = Math.max(1, Math.round((hi - lo) / pr.bay));
  const baseline = pr.floors[0] + Math.floor(rng() * (pr.floors[1] - pr.floors[0] + 1));
  const steppedEnd = rng() < 0.5 ? 0 : count - 1;
  const accent = main || rng() < 0.4 ? 1 + Math.floor(rng() * pr.accent) : 0;
  const offset = Math.floor(rng() * pr.finishes.length);
  const body = (a: number, b: number) => [
    f.at(a, 0.1),
    f.at(b, 0.1),
    f.at(b, depth + 0.1),
    f.at(a, depth + 0.1),
  ];
  const sections: EstateSection[] = [],
    doors: P[] = [];
  for (let i = 0; i < count; i++) {
    const a = lo + ((hi - lo) * i) / count,
      b = lo + ((hi - lo) * (i + 1)) / count;
    const entry = f.at((a + b) / 2, depth + 0.1);
    const floors = baseline + (i === steppedEnd ? accent : 0);
    const active = external && ((main && i === 0) || rng() < (main ? 0.85 : 0.28));
    const use: FrontUse = active ? (rng() < 0.6 ? 'shop' : 'service') : 'residential';
    const frontage: EstateSection['frontage'] = { a: f.at(a, 0.1), b: f.at(b, 0.1), use };
    doors.push(entry);
    if (active) {
      frontage.door = mix(frontage.a, frontage.b, 0.35);
      doors.push(frontage.door);
    }
    sections.push({
      poly: body(a, b),
      floors,
      entry,
      frontage,
      height: pr.ground + (floors - 1) * pr.storey,
      material: pr.finishes[(offset + Math.floor(i / 2)) % pr.finishes.length],
    });
  }
  return {
    kind: 'house',
    id,
    poly: body(lo, hi),
    sections,
    doors,
    housingClass: c,
    floors: Math.max(...sections.map((s) => s.floors)),
    height: Math.max(...sections.map((s) => s.height)),
    groundFloorHeight: pr.ground,
    floorHeight: pr.storey,
  };
}

function courtyard(lot: P[], depth: number, passages: EstatePassage[], rng: Random, protectedCourt: boolean): Yard[] {
  let core = inset(lot, depth + 7);
  if (area(core) < 520) {
    // A compact court keeps pedestrian aprons along the façades and clear landings at both gates.
    core = inset(lot, depth + (protectedCourt ? 3.6 : 6.3));
  }
  for (const p of passages) {
    const axis = frame(p.a, p.b);
    core = clip(core, (q) => axis.x(q) - axis.length - 1.4);
  }
  if (area(core) < 65) return [];
  const f = longest(core),
    [lo, hi] = span(core, f.x);
  const playing = Math.min(36, (hi - lo) * 0.49),
    sport = Math.min(24, (hi - lo) * 0.25);
  // Favour the broad end of a tapering court for children's play. Comparable ends can swap.
  const leftRoom = area(inset(strip(core, f.x, lo, lo + playing), 3.8));
  const rightRoom = area(inset(strip(core, f.x, hi - playing, hi), 3.8));
  const fromLeft =
    Math.min(leftRoom, rightRoom) > 0.7 * Math.max(leftRoom, rightRoom) ? rng() < 0.5 : leftRoom >= rightRoom;
  const x = fromLeft ? f.x : (p: P) => lo + hi - f.x(p);
  const hasSport = area(core) > 720 && sport >= 13 && area(inset(strip(core, x, hi - sport, hi), 4.2)) > 20;
  // Two smaller play courts or a play court paired with a sports pad. The
  // broad end is always reserved for play and the quiet space lies between.
  const secondUse = hasSport && rng() < 0.48 ? 'play' : 'pitch';
  const yards: Yard[] = [];
  function pad(kind: Yard['kind'], a: number, b: number) {
    let poly = strip(core, x, a, b);
    if (poly.length < 3) return;
    if (kind !== 'garden') {
      const cy = f.y(center(poly)),
        h = kind === 'play' ? 13 : 9;
      poly = strip(poly, f.y, cy - h, cy + h);
    }
    if (area(poly) > (kind === 'garden' ? 16 : 60)) yards.push({ kind, poly });
  }
  if (hi - lo < 24 || (hi - lo < 48 && area(core) < 540)) {
    pad('play', lo, hi);
  } else {
    pad('play', lo, lo + playing);
    pad('garden', lo + playing + 3, hasSport ? hi - sport - 3 : hi);
    if (hasSport) pad(secondUse, hi - sport, hi);
  }
  return yards;
}

/** block.widths[i] is the half carriageway width on poly[i] -> poly[i+1].
 * Input is a convex, positively wound axis polygon. An unusable parcel yields empty arrays.
 */
export function estateFabric(
  block: Block,
  random: Random,
  housingClass: HousingClass,
  reserveArrival = false,
): EstateFabric {
  const out: EstateFabric = { buildings: [], yards: [], passages: [], promenades: [], protectedParcels: [] };
  if (
    !convex(block.poly) ||
    block.widths.length !== block.poly.length ||
    block.widths.some((w) => !Number.isFinite(w) || w < 0)
  )
    return out;
  const pr = profiles[housingClass];
  const street = sides(block.poly);
  const setbacks = block.widths.map(() => 2.4);
  // A protected court needs space to arrive outside the residential wings.
  // Reserve one quiet frontage before placing houses, alongside its pedestrian gate.
  if (reserveArrival) {
    const candidates = street
      .map((edge, i) => ({ i, length: edge.length, width: block.widths[i] }))
      .filter((e) => e.length >= 52)
      .sort((a, b) => a.width - b.width || b.length - a.length);
    if (candidates.length) {
      const first = candidates[0];
      setbacks[first.i] = area(block.poly) > 10500 ? 13.3 : 9.5;
    }
  }
  const offsets = block.widths.map((w, i) => w + sidewalkWidth(w) + setbacks[i]);
  const lot = inset(block.poly, offsets);
  if (lot.length < 3 || area(lot) < 480) return out;
  for (const [parcelId, cell] of parcels(lot, out.promenades).entries()) {
    const depth = pr.depth + random() * 1.8;
    const core = inset(cell, depth + 5);
    if (area(core) < 30) continue;
    const edges = sides(cell).map((f) => {
      const edge = street.findIndex(
        (s, j) => Math.abs(s.y(f.a) - offsets[j]) < 0.001 && Math.abs(s.y(f.b) - offsets[j]) < 0.001,
      );
      return { f, edge };
    });
    const main = edges.reduce((a, b) => {
      const score = (e: typeof a) =>
        (e.edge < 0 ? -1000 : block.widths[e.edge]) + Math.min(e.f.length, 200) / 200;
      return score(a) >= score(b) ? a : b;
    });
    const gateEdges = edges.filter((e) => e.f.length >= 16);
    if (gateEdges.length < 2) continue;
    const outward = gateEdges.filter((e) => e.edge >= 0);
    // In a compact block keep the long wings whole and bring access in from a short side.
    const compact = Math.max(...edges.map((e) => e.f.length)) < 115;
    const service =
      [...outward].sort(
        (a, b) =>
          block.widths[a.edge] - block.widths[b.edge] ||
          (compact ? a.f.length - b.f.length : b.f.length - a.f.length),
      )[0] ?? gateEdges[0];
    const opposite = gateEdges
      .filter((e) => e !== service)
      .sort((a, b) => (a.f.u - b.f.u) * service.f.u + (a.f.v - b.f.v) * service.f.v)[0];
    const passages: EstatePassage[] = [];
    for (const e of [service, opposite]) {
      const { f, edge } = e;
      // Use the court-side projected midpoint, so acute corners cannot hide the gate.
      const [l, r] = span(core, f.x);
      const t = Math.max(6, Math.min(f.length - 6, (l + r) / 2));
      const a = f.at(t, edge >= 0 ? -setbacks[edge] : -5);
      const b = project(a, ...nearestEdge(a, core));
      const width = e === service ? 6.5 : 3.2;
      if (dist(a, b) < 1) continue;
      const axis = frame(a, b);
      passages.push({
        parcelId,
        a,
        b,
        poly: rect(mix(a, b, 0.5), axis.angle, axis.length, width),
        kind: e === service ? 'service' : 'foot',
        width,
        streetEdge: edge < 0 ? null : edge,
      });
    }
    const blocked = passages.map((p) => p.poly);
    const first = out.buildings.length;
    const halfOpen = random() < pr.open;
    for (const e of [main, ...edges.filter((s) => s !== main).sort((a, b) => b.f.length - a.f.length)]) {
      const { f } = e;
      for (let [lo, hi] of freeRanges(cell, f, depth, blocked)) {
        if (halfOpen && e === opposite && hi - lo > 32) hi -= Math.min(22, (hi - lo) * 0.4);
        const wings = Math.max(1, Math.ceil((hi - lo) / 110));
        const length = (hi - lo - 8 * (wings - 1)) / wings;
        if (length < 18) continue;
        for (let j = 0; j < wings; j++) {
          const start = lo + (length + 8) * j;
          const building = house(
            `estate-${block.id}-${parcelId}-${out.buildings.length - first}`,
            f,
            start,
            start + length,
            depth,
            e.edge >= 0,
            e === main,
            housingClass,
            random,
          );
          if (!fits(building.poly, cell, blocked, 1)) continue;
          if (reserveArrival) {
            // Append doors after the original indices used by apartments and leases.
            for (const section of building.sections) {
              const { a, b, door } = section.frontage;
              section.streetEntry = mix(a, b, door ? 0.73 : 0.5);
              building.doors.push(section.streetEntry);
            }
          }
          blocked.push(building.poly);
          out.buildings.push(building);
        }
      }
    }
    if (out.buildings.length > first) {
      if (reserveArrival) out.protectedParcels.push(cell);
      out.passages.push(...passages);
      out.yards.push(...courtyard(cell, depth, passages, random, reserveArrival));
    }
  }
  return out;
}

function nearestEdge(p: P, poly: P[]): [P, P] {
  let best = Infinity,
    at = 0;
  poly.forEach((a, i) => {
    const d = dist(p, project(p, a, poly[(i + 1) % poly.length]));
    if (d < best) {
      best = d;
      at = i;
    }
  });
  return [poly[at], poly[(at + 1) % poly.length]];
}

type Zone = 'toddler' | 'junior' | 'workout' | 'rest';
export interface EstateItem {
  kind: string;
  at: P;
  poly: P[];
  /** Simulation clearance envelope around the footprint, including swing travel. */
  clearance: P[];
  zone: Zone;
  angle: number;
  height: number;
  material: string;
  surface: string;
}
export interface EstatePlay {
  items: EstateItem[];
  surface: string;
  /** Continuous strip left clear of equipment; connects to the peripheral walk. */
  aisle: P[];
}

const linkRadius: Record<Link['kind'], number> = { drive: 3.5, sidewalk: 2, crossing: 2.2, foot: 1.5 };
function nearSegment(poly: P[], link: Link) {
  return (
    inside(link.a, poly) ||
    inside(link.b, poly) ||
    poly.some(
      (a, i) => segmentDistance(a, poly[(i + 1) % poly.length], link.a, link.b) <= Math.max(linkRadius[link.kind], (link.widthM ?? 0) / 2 + 0.2),
    )
  );
}

type Kit = {
  kind: string;
  zone: Zone;
  length: number;
  depth: number;
  height: number;
  padX: number;
  padY: number;
  x: number;
  y: number;
};

const sand: Kit = {
  kind: 'sand-table',
  zone: 'toddler',
  length: 2.5,
  depth: 2,
  height: 0.6,
  padX: 1.2,
  padY: 1.2,
  x: 0.23,
  y: 0.27,
};
const slide: Kit = {
  kind: 'slide-tower',
  zone: 'junior',
  length: 4.5,
  depth: 2.8,
  height: 3.2,
  padX: 2,
  padY: 1.5,
  x: 0.76,
  y: 0.27,
};
const net: Kit = { ...slide, kind: 'rope-pyramid', length: 4, depth: 4, height: 3.7 };
const spring: Kit = {
  kind: 'spring-rider',
  zone: 'toddler',
  length: 1.2,
  depth: 0.65,
  height: 0.85,
  padX: 1.4,
  padY: 1.3,
  x: 0.24,
  y: 0.7,
};
const swing: Kit = {
  kind: 'nest-swing',
  zone: 'junior',
  length: 3.3,
  depth: 1.8,
  height: 2.4,
  padX: 1.5,
  padY: 3.5,
  x: 0.74,
  y: 0.74,
};
const bars: Kit = {
  kind: 'pull-up-bars',
  zone: 'workout',
  length: 3.5,
  depth: 0.35,
  height: 2.35,
  padX: 1.5,
  padY: 1.8,
  x: 0.26,
  y: 0.32,
};
const parallel: Kit = {
  kind: 'parallel-bars',
  zone: 'workout',
  length: 2.35,
  depth: 0.72,
  height: 1.3,
  padX: 1.5,
  padY: 1.5,
  x: 0.74,
  y: 0.32,
};
const bench: Kit = {
  kind: 'bench',
  zone: 'rest',
  length: 2,
  depth: 0.68,
  height: 0.85,
  padX: 0.45,
  padY: 0.75,
  x: 0.32,
  y: 0.75,
};
const canopy: Kit = { ...bench, kind: 'pergola-seat', length: 3.6, depth: 2.4, height: 2.7 };

/** Call once per yard AFTER access planning. Pass parking footprints, gate swings and other
 * solid keep-outs via occupied. Links are centrelines with modelled protective half-widths.
 * A pitch in an estate is a workout pad. Other sports pitches need their own furnishing.
 */
export function estatePlay(
  yard: Yard,
  links: Link[],
  housingClass: HousingClass,
  random: Random,
  occupied: P[][] = [],
): EstatePlay {
  const quiet = yard.kind === 'garden',
    sport = yard.kind === 'pitch';
  const surface = quiet ? 'lawn' : 'rubber';
  const result: EstatePlay = { items: [], surface, aisle: [] };
  const poly = convex(yard.poly) ? yard.poly : [...yard.poly].reverse();
  if (!convex(poly)) return result;
  const usable = inset(poly, 1.55);
  if (area(usable) < 6) return result;
  const f = longest(poly);
  const [left, right] = span(usable, f.x),
    [top, bottom] = span(usable, f.y);
  const split = (left + right) / 2;
  const cy = (bottom + top) / 2;
  const middleWalk = bottom - top >= (sport ? 14 : 18);
  if (middleWalk) result.aisle = strip(poly, f.y, cy - 1.1, cy + 1.1);
  const obstructions = occupied.filter((p) => p.length >= 3).slice();
  if (result.aisle.length >= 3) obstructions.push(result.aisle);
  const [xmin, xmax] = span(poly, (p) => p.x),
    [zmin, zmax] = span(poly, (p) => p.z);
  const localLinks = links.filter(({ a, b, kind, widthM }) => {
    const r = Math.max(linkRadius[kind], (widthM ?? 0) / 2 + 0.2);
    return (
      Math.max(a.x, b.x) >= xmin - r &&
      Math.min(a.x, b.x) <= xmax + r &&
      Math.max(a.z, b.z) >= zmin - r &&
      Math.min(a.z, b.z) <= zmax + r
    );
  });

  // One fixed grid bounds the cost even on a park-sized input. Search in order of distance
  // to the intended location so a path or a parking bay can displace an individual item.
  const places: { x: number; y: number }[] = [];
  for (let j = 0; j <= 10; j++)
    for (let i = 0; i <= 16; i++)
      places.push({
        x: left + ((right - left) * i) / 16,
        y: top + ((bottom - top) * j) / 10,
      });
  const pr = profiles[housingClass];
  const natural = housingClass === 'business' || housingClass === 'premium';
  const seating = housingClass === 'premium' ? canopy : bench;
  const climbing = natural && random() < 0.7 ? net : slide;
  const kits = quiet
    ? [seating, { ...bench, x: 0.72, y: 0.25 }]
    : sport
      ? [bars, parallel, bench]
      : [sand, climbing, bench, spring, swing];
  for (const kit of kits) {
    const tx = left + (right - left) * (kit.x + (random() - 0.5) * 0.09);
    const ty = top + (bottom - top) * (kit.y + (random() - 0.5) * 0.09);
    const ordered = places
      .map((p) => ({ p, d: (p.x - tx) ** 2 + (p.y - ty) ** 2 }))
      .sort((a, b) => a.d - b.d);
    const w = kit.length + 2 * kit.padX,
      h = kit.depth + 2 * kit.padY;
    for (const { p } of ordered) {
      // The two child age groups occupy different ends of a pad.
      if (
        (kit.zone === 'toddler' && p.x + w / 2 > split - 0.5) ||
        (kit.zone === 'junior' && p.x - w / 2 < split + 0.5)
      )
        continue;
      const at = f.at(p.x, p.y),
        clearance = rect(at, f.angle, w, h);
      if (!fits(clearance, usable, obstructions, 0.2) || localLinks.some((l) => nearSegment(clearance, l)))
        continue;
      const material =
        kit.zone === 'rest'
          ? pr.seats
          : kit.zone === 'workout'
            ? 'powder-coated-steel'
            : natural
              ? 'timber-and-rope'
              : 'timber-and-steel';
      result.items.push({
        kind: kit.kind,
        zone: kit.zone,
        at,
        clearance,
        material,
        angle: f.angle,
        poly: rect(at, f.angle, kit.length, kit.depth),
        height: kit.height,
        surface: kit.zone === 'rest' ? 'paving' : kit.kind === 'sand-table' ? 'sand' : 'rubber',
      });
      obstructions.push(clearance);
      break;
    }
  }
  return result;
}
