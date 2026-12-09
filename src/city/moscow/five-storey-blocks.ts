import {
  area,
  center,
  dist,
  fits,
  inset,
  rect,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Random,
  type Yard,
} from './geometry.ts';
import type { Fabric, LandUse } from './land-use.ts';
import { localSeed } from './land-use.ts';

type NeighbourhoodBlock = Block & { fabric: Fabric; use: LandUse; location: P };

/** Continue the district around the mapped slabs. Later panel estates keep their
 * own stock. Number, shape and street edges of the city blocks come from the city seed. */
export function fiveStoreyBlocks(blocks: NeighbourhoodBlock[], mapped: ReadonlySet<number>, seed: number) {
  const eligible = blocks.filter((b) => b.fabric === 'micro' && b.use === 'residential' && !mapped.has(b.id));
  const result = new Set<number>();
  const neighbours = blocks.filter((b) => mapped.has(b.id) && b.fabric === 'micro');
  if (!neighbours.length && eligible.length) {
    const first = eligible
      .slice()
      .sort((a, b) => localSeed('housing-' + a.id, seed) - localSeed('housing-' + b.id, seed))[0];
    neighbours.push(first);
  }
  const count = Math.min(eligible.length, Math.max(2, Math.ceil(eligible.length * 0.53)));
  const sharedEdge = (a: Block, b: Block) =>
    a.poly.some((v, i) =>
      b.poly.some(
        (p, j) =>
          dist(v, b.poly[(j + 1) % b.poly.length]) < 0.02 && dist(a.poly[(i + 1) % a.poly.length], p) < 0.02,
      ),
    );
  while (result.size < count) {
    const cost = (b: NeighbourhoodBlock) =>
      Math.min(
        ...neighbours.map((n) => dist(n.location, b.location) + (sharedEdge(n, b) || n === b ? 0 : 280)),
      );
    const next = eligible
      .filter((b) => !result.has(b.id))
      .sort((a, b) => cost(a) - cost(b) || a.id - b.id)[0];
    result.add(next.id);
    neighbours.push(next);
  }
  return result;
}

// Footprints and entrance stations (metres from a gable) measured in the shared
// OSM extract, EPSG:3346. See docs/moscow-courtyard-system.md for the source IDs.
const sections = [
  { length: 57.3, depth: 11.8, stations: [6.4, 20.6, 35.3, 48.7] },
  { length: 73.9, depth: 11.8, stations: [14.7, 31.7, 47.2, 63.1] },
  { length: 92.3, depth: 12.4, stations: [9.9, 24.9, 38.6, 53.8, 67.2, 81.5] },
  { length: 38.8, depth: 12.4, stations: [12.6, 28.1] },
  { length: 77.4, depth: 13.2, stations: [8.7, 28.4, 48.3, 67.6] },
];

export function fiveStoreyFabric(block: Block, rnd: Random, seed: number) {
  const buildings: Building[] = [],
    yards: Yard[] = [];
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 3.2),
  );
  if (boundary.length < 3) return { buildings, yards };
  const origin = center(boundary);
  const main = boundary
    .map((p, i) => ({ p, q: boundary[(i + 1) % boundary.length] }))
    .sort((a, b) => dist(b.p, b.q) - dist(a.p, a.q))[0];
  const angle = Math.atan2(main.q.z - main.p.z, main.q.x - main.p.x),
    c = Math.cos(angle),
    s = Math.sin(angle);
  const local = (u: number, v: number): P => ({ x: origin.x + u * c - v * s, z: origin.z + u * s + v * c });
  const ux = boundary.map((p) => (p.x - origin.x) * c + (p.z - origin.z) * s),
    vz = boundary.map((p) => (p.z - origin.z) * c - (p.x - origin.x) * s);
  const u0 = Math.min(...ux),
    u1 = Math.max(...ux),
    v0 = Math.min(...vz),
    v1 = Math.max(...vz);
  const walls: P[][] = [],
    openSpace: P[][] = [];
  const commonSeries: Building['series'] =
    localSeed('material-' + block.id, seed) % 4 === 0 ? 'five-storey-brick' : 'five-storey-panel';
  const target = area(boundary) * (0.145 + rnd() * 0.03);
  let built = 0;
  function bar(u: number, v: number, direction: number, section: number, faces: number) {
    const at = local(u, v),
      a = angle + direction,
      co = Math.cos(a),
      si = Math.sin(a);
    const { length, depth, stations } = sections[section],
      poly = rect(at, a, length, depth);
    const doors = stations.map((t) => ({
      x: at.x + co * (t - length / 2) - (si * faces * depth) / 2,
      z: at.z + si * (t - length / 2) + (co * faces * depth) / 2,
    }));
    return { poly, doors };
  }
  function place(h: ReturnType<typeof bar>) {
    const id = 'k' + block.id + '-' + buildings.length;
    buildings.push({ ...h, id, kind: 'house', series: commonSeries, floors: 5 });
    walls.push(h.poly);
    built += area(h.poly);
    return id;
  }
  const room = (poly: P[]) => fits(poly, boundary, walls, 12) && fits(poly, boundary, openSpace, 5.5);
  // The documented pairs at Minties 14–20 are staggered. At 44–50 a gable
  // closes the ends of two parallel slabs. A group shares its own open space.
  const sites = Math.max(50, Math.round(area(boundary) / 115));
  for (let n = 0; n < sites && built < target; n++) {
    const u = u0 + rnd() * (u1 - u0),
      v = v0 + rnd() * (v1 - v0);
    const orientation = rnd() < 0.76 ? 0 : Math.PI / 2,
      co = Math.cos(orientation),
      si = Math.sin(orientation);
    const pair = (x: number, z: number) => [u + co * x - si * z, v + si * x + co * z] as const;
    const axisAt = (x: number, z: number, a: number, k: number, side: number) =>
      bar(...pair(x, z), orientation + a, k, side);
    const shift = (rnd() - 0.5) * 27,
      step = 42 + rnd() * 14,
      form = Math.floor(rnd() * 3);
    const first = axisAt(-shift / 2, -step / 2, 0, rnd() < 0.7 ? 0 : 1, 1);
    const second =
      form === 2
        ? axisAt(32 + rnd() * 4, 7, Math.PI / 2, rnd() < 0.55 ? 3 : 0, 1)
        : axisAt(shift / 2, step / 2, 0, rnd() < 0.52 ? 0 : rnd() < 0.65 ? 2 : 4, form === 0 ? 1 : -1);
    if (!room(first.poly) || !room(second.poly) || !fits(first.poly, boundary, [second.poly], 14)) continue;
    const plot = rect(
      local(...pair(form === 2 ? -2 : 0, 0)),
      angle + orientation,
      16 + rnd() * 8,
      9 + rnd() * 5,
    );
    if (
      !fits(plot, boundary, [...walls, first.poly, second.poly], 6.8) ||
      !fits(plot, boundary, openSpace, 5)
    )
      continue;
    const owners = [place(first), place(second)];
    yards.push({ poly: plot, kind: 'play', servedHouses: owners });
    openSpace.push(plot);
  }
  // Tapered block edges and spaces beside an existing group accept individual
  // sections. Their doors face the nearest common space wherever one exists.
  for (let n = 0; n < sites * 2 && built < target; n++) {
    const u = u0 + rnd() * (u1 - u0),
      v = v0 + rnd() * (v1 - v0),
      at = local(u, v);
    const dir = rnd() < 0.76 ? 0 : Math.PI / 2,
      a = angle + dir,
      k = rnd() < 0.55 ? 0 : rnd() < 0.7 ? 3 : 1;
    const closest = yards.slice().sort((a, b) => dist(at, center(a.poly)) - dist(at, center(b.poly)))[0];
    const towards = closest ? center(closest.poly) : origin;
    const side = (towards.x - at.x) * -Math.sin(a) + (towards.z - at.z) * Math.cos(a) >= 0 ? 1 : -1;
    const h = bar(u, v, dir, k, side);
    if (!room(h.poly)) continue;
    const owner = place(h);
    if (closest && dist(at, towards) < 55) {
      closest.servedHouses?.push(owner);
      continue;
    }
    const p = { x: at.x - side * Math.sin(a) * 23, z: at.z + side * Math.cos(a) * 23 };
    const plot = rect(p, a, 13 + rnd() * 5, 9 + rnd() * 3);
    if (fits(plot, boundary, walls, 6.6) && fits(plot, boundary, openSpace, 6)) {
      yards.push({ poly: plot, kind: 'play', servedHouses: [owner] });
      openSpace.push(plot);
    }
  }
  return { buildings, yards };
}
