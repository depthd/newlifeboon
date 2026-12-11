import { barrier, detour, facadeNormal, join, open, UnreachableDoor, type Link } from './access.ts';
import {
  cross,
  dist,
  inside,
  inset,
  mix,
  project,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Yard,
} from './geometry.ts';
import type { EstateBuilding } from './estate.ts';
import { courtDriveWidth } from './street-surface.ts';

const key = (p: P) => Math.round(p.x * 100) + ',' + Math.round(p.z * 100);
const beside = (p: P, n: P, offset: number, along = 0): P => ({
  x: p.x + n.x * offset - n.z * along,
  z: p.z + n.z * offset + n.x * along,
});

/** Split both participants, including the T where the passenger steps out.
 * Keep existing indices stable for lots and mapped doors. */
function insert(a: P, b: P, kind: 'drive' | 'foot', links: Link[], widthM = courtDriveWidth) {
  const length = dist(a, b);
  if (length < 0.015) return;
  const cuts = [a, b];
  const onLine: Link[] = [];
  for (const l of links.slice()) {
    if (
      Math.max(a.x, b.x) + 0.01 < Math.min(l.a.x, l.b.x) ||
      Math.min(a.x, b.x) - 0.01 > Math.max(l.a.x, l.b.x) ||
      Math.max(a.z, b.z) + 0.01 < Math.min(l.a.z, l.b.z) ||
      Math.min(a.z, b.z) - 0.01 > Math.max(l.a.z, l.b.z)
    )
      continue;
    const u = cross(a, b, l.a),
      v = cross(a, b, l.b);
    if (Math.abs(u) < 0.002 * length && Math.abs(v) < 0.002 * length) {
      const start = l.a,
        end = l.b;
      if (dist(start, project(start, a, b)) < 0.002) cuts.push(start);
      if (dist(end, project(end, a, b)) < 0.002) cuts.push(end);
      if (l.kind === kind || (kind === 'foot' && l.kind === 'sidewalk')) onLine.push({ ...l });
      const nodes = [a, b]
        .filter((p) => dist(p, project(p, start, end)) < 0.002)
        .sort((p, q) => dist(q, start) - dist(p, start));
      for (const p of nodes) join(p, l, links);
    } else if (u * v <= 1e-10 && Math.abs(u - v) > 1e-9) {
      const p = mix(l.a, l.b, u / (u - v));
      if (dist(p, project(p, a, b)) < 0.002) {
        cuts.push(p);
        join(p, l, links);
      }
    }
  }
  cuts.sort((p, q) => dist(p, a) - dist(q, a));
  for (let i = 1; i < cuts.length; i++) {
    const from = cuts[i - 1],
      to = cuts[i];
    if (dist(from, to) < 0.012) continue;
    const mid = mix(from, to, 0.5);
    if (!onLine.some((l) => dist(mid, project(mid, l.a, l.b)) < 0.002))
      links.push(
        kind === 'drive'
          ? { a: from, b: to, kind, widthM }
          : { a: from, b: to, kind, walkRole: 'arrival', widthM: 1.75 },
      );
  }
}

function streetConnected(block: Block, links: Link[], clear: (l: Link) => boolean) {
  const drives = links.filter((l) => l.kind === 'drive' && clear(l));
  const adjacent = new Map<string, string[]>(),
    queue: string[] = [];
  for (const l of drives) {
    const a = key(l.a),
      b = key(l.b);
    if (!adjacent.has(a)) adjacent.set(a, []);
    if (!adjacent.has(b)) adjacent.set(b, []);
    adjacent.get(a)!.push(b);
    adjacent.get(b)!.push(a);
    if (
      block.poly.some((v, i) => dist(l.a, project(l.a, v, block.poly[(i + 1) % block.poly.length])) < 0.015)
    )
      queue.push(a);
  }
  const seen = new Set(queue);
  for (let i = 0; i < queue.length; i++)
    for (const next of adjacent.get(queue[i]) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  return drives.filter((l) => seen.has(key(l.a))).map((l) => ({ ...l }));
}

/** Resolve the last vehicle and pedestrian legs before planting and furnishing.
 * Protected parcels are solid obstacles to vehicles, including every courtyard
 * inside a large block. The space between their outer façades is still usable. */
export function planDoorArrivals(
  block: Block,
  houses: Building[],
  yards: Yard[],
  links: Link[],
  allowed: (axis: P) => boolean,
  protectedParcels: P[][],
  fixed: P[][] = [],
  stems: P[][] = [],
  driveways: { axis: P; landing: P }[] = [],
) {
  if (!houses.some((h) => h.kind === 'house')) return;
  const fabric = [
    ...houses.map((h) => h.poly),
    ...yards.filter((y) => y.kind !== 'garden').map((y) => y.poly),
    ...fixed,
  ].map(barrier);
  const walking = [...fabric, ...stems.map(barrier)];
  const walls = [...walking, ...protectedParcels.map(barrier)];
  const interior = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + courtDriveWidth / 2 + 0.07),
  );
  const sides = block.poly.map((a, i) => {
    const b = block.poly[(i + 1) % block.poly.length],
      length = dist(a, b),
      w = block.widths[i];
    return { a, b, length, w, n: { x: (a.z - b.z) / length, z: (b.x - a.x) / length } };
  });
  for (const { axis, landing } of driveways) {
    if (allowed(axis) && open(axis, landing, walls, courtDriveWidth / 2 + 0.05))
      insert(axis, landing, 'drive', links);
  }
  let roads = streetConnected(block, links, (l) => open(l.a, l.b, walls, 1.12));
  type Destination = { p: P; axis?: P; cost: number };
  const gateCache = new Map<number, { p: P; axis: P }[]>();
  function blockGates(half: number) {
    const saved = gateCache.get(half);
    if (saved) return saved;
    const gates: { p: P; axis: P }[] = [];
    for (const s of sides) {
      const count = Math.ceil(s.length / 1.5);
      let first = -1;
      const site = (station: number) => {
        const axis = mix(s.a, s.b, station / count);
        return { axis, p: beside(axis, s.n, s.w + sidewalkWidth(s.w) + half + 0.6) };
      };
      for (let j = 0; j <= count; j++) {
        const { axis, p } = site(j);
        const usable = j < count && allowed(axis) && inside(p, interior) && open(axis, p, walls, half);
        if (usable && first < 0) first = j;
        if (!usable && first >= 0) {
          const parts = Math.ceil((j - first) / 9);
          for (let k = 0; k < parts; k++) gates.push(site(first + ((j - first - 1) * (k + 0.5)) / parts));
          first = -1;
        }
      }
    }
    gateCache.set(half, gates);
    return gates;
  }
  function addDrive(stop: P, width: number) {
    const half = width / 2 + 0.05;
    const choices: Destination[] = roads
      .map((l) => project(stop, l.a, l.b))
      .filter((p) => inside(p, interior))
      .map((p) => ({ p, cost: dist(stop, p) }));
    for (const side of sides) {
      const projected = project(stop, side.a, side.b),
        station = dist(side.a, projected);
      for (const shift of [0, -5, 5, -12, 12, -24, 24]) {
        const along = station + shift;
        if (along < 5 || along > side.length - 5) continue;
        const axis = mix(side.a, side.b, along / side.length);
        const p = beside(axis, side.n, side.w + sidewalkWidth(side.w) + half + 0.6);
        if (inside(p, interior) && allowed(axis) && open(axis, p, walls, half))
          choices.push({ p, axis, cost: dist(stop, p) + dist(p, axis) + 12 });
      }
    }
    choices.sort((a, b) => a.cost - b.cost);
    let dest = choices.find((c) => open(stop, c.p, walls, half));
    let path = dest ? [stop, dest.p] : [];
    if (!dest) {
      // A street house can hide the entrance to a rear property several
      // facades away. Locate the real gaps along the whole frontage.
      choices.push(
        ...blockGates(half).map((g) => ({ ...g, cost: dist(stop, g.p) + dist(g.p, g.axis) + 12 })),
      );
      choices.sort((a, b) => a.cost - b.cost);
      dest = choices.find((c) => open(stop, c.p, walls, half));
      if (dest) path = [stop, dest.p];
    }
    if (!dest) {
      // Include only nearby obstacles in the visibility search, then check
      // the result against the complete scene before installing any segment.
      const tried: P[] = [];
      for (const candidate of choices) {
        if (tried.some((p) => dist(p, candidate.p) < 5)) continue;
        tried.push(candidate.p);
        const q = candidate.p,
          pad = 45;
        const near = walls.filter(
          (w) =>
            w.right >= Math.min(stop.x, q.x) - pad &&
            w.left <= Math.max(stop.x, q.x) + pad &&
            w.bottom >= Math.min(stop.z, q.z) - pad &&
            w.top <= Math.max(stop.z, q.z) + pad,
        );
        path = detour(stop, q, near, interior, half);
        if (path.length && path.slice(1).every((p, i) => open(path[i], p, walls, half))) {
          dest = candidate;
          break;
        }
        if (tried.length >= 14) break;
      }
    }
    if (!dest) return false;
    if (dest.axis) insert(dest.axis, dest.p, 'drive', links, width);
    for (let i = path.length - 1; i > 0; i--) insert(path[i], path[i - 1], 'drive', links, width);
    roads = streetConnected(block, links, (l) => open(l.a, l.b, walls, 1.12));
    return roads.some((l) => dist(stop, project(stop, l.a, l.b)) < 0.03);
  }
  function resolveDoor(house: Building, door: P) {
    const normal = facadeNormal(door, house.poly);
    const neighbours = walking.filter((w) => w.poly !== house.poly);
    const porch =
      [1.2, 0.83, 0.66]
        .flatMap((d) => [0, -0.6, 0.6, -1.15, 1.15].map((t) => beside(door, normal, d, t)))
        .find((p) => open(door, p, neighbours, 0.33) && open(p, p, walking, 0.38)) ??
      beside(door, normal, 1.2);
    const faces = (p: P) => (p.x - door.x) * normal.x + (p.z - door.z) * normal.z >= 1.15;
    const limit = protectedParcels.length ? 19 : house.series ? 13.5 : 12;
    const stops: { p: P; street: boolean }[] = [];
    for (const l of roads) {
      const p = project(porch, l.a, l.b);
      if (dist(p, door) <= limit && faces(p)) stops.push({ p, street: false });
    }
    for (const { a, b, w, n } of sides) {
      const axis = project(porch, a, b),
        p = beside(axis, n, w - 1.6);
      if (dist(p, door) <= limit && faces(p)) stops.push({ p, street: true });
    }
    stops.sort((a, b) => dist(porch, a.p) - dist(porch, b.p));
    let chosen = stops.find((s) => open(porch, s.p, walking, 0.38));
    let walkingBend: P | undefined;
    if (!chosen) {
      for (const s of stops) {
        for (const along of [-1.4, 1.4, -3.1, 3.1, -5.5, 5.5, -8, 8]) {
          const bend = beside(door, normal, 1.35, along);
          if (
            dist(porch, bend) + dist(bend, s.p) <= limit + 2 &&
            open(porch, bend, walking, 0.38) &&
            open(bend, s.p, walking, 0.38)
          ) {
            chosen = s;
            walkingBend = bend;
            break;
          }
        }
        if (chosen) break;
      }
    }
    if (!chosen) {
      for (const width of [courtDriveWidth, 3.2]) {
        for (const shift of [0, -3, 3, -6, 6, -8.5, 8.5]) {
          for (const offset of [6.5, 5, 8.4, 4, 10.6, 3, 2.05]) {
            const p = beside(door, normal, offset, shift);
            if (
              inside(p, interior) &&
              open(p, p, walls, width / 2 + 0.05) &&
              open(porch, p, walking, 0.38) &&
              addDrive(p, width)
            ) {
              chosen = { p, street: false };
              break;
            }
          }
          if (chosen) break;
        }
        if (chosen) break;
      }
    }
    if (!chosen) return;
    const walk = walkingBend ? [chosen.p, walkingBend, porch, door] : [chosen.p, porch, door];
    return { stop: chosen.p, street: chosen.street, walk };
  }
  function removeUnusedPorch(old: P) {
    let node = old;
    for (;;) {
      const neighbours = links.filter((l) => dist(l.a, node) < 0.008 || dist(l.b, node) < 0.008);
      if (neighbours.length !== 1 || neighbours[0].kind !== 'foot') return;
      const edge = neighbours[0];
      node = dist(edge.a, node) < 0.008 ? edge.b : edge.a;
      links.splice(links.indexOf(edge), 1);
      if (houses.some((h) => h.doors.some((d) => dist(d, node) < 0.008))) return;
    }
  }
  for (const house of houses.filter((h) => h.kind === 'house')) {
    const modern = (house as Partial<EstateBuilding>).sections;
    const doors = modern
      ? modern.map((s) => s.streetEntry ?? s.entry)
      : house.doors.filter((d) => d !== house.leaseDoor);
    house.arrivals = [];
    for (const original of doors) {
      const doorIndex = house.doors.indexOf(original);
      let route = resolveDoor(house, original);
      if (!route && house.id.startsWith('center-') && doors.length === 1 && !house.partyNeighbour) {
        // A synthetic rear wing can be enclosed on its initially preferred
        // side. Locate its stair on the accessible face of the same building.
        // Measured doors and shared party walls retain their assigned positions.
        const candidates = house.poly.flatMap((a, i) =>
          [0.5, 0.27, 0.73].map((t) => mix(a, house.poly[(i + 1) % house.poly.length], t)),
        );
        const distance = (p: P) =>
          Math.min(
            ...roads.map((l) => dist(p, project(p, l.a, l.b))),
            ...sides.map((s) => dist(p, project(p, s.a, s.b)) - s.w),
          );
        candidates.sort((a, b) => distance(a) - distance(b));
        for (const candidate of candidates) {
          if (dist(original, candidate) < 0.1) continue;
          route = resolveDoor(house, candidate);
          if (!route) continue;
          removeUnusedPorch(original);
          house.doors[doorIndex] = candidate;
          break;
        }
      }
      if (!route)
        throw new UnreachableDoor('Нет проезда к жилой секции ' + house.id + ' / ' + (doorIndex + 1));
      const { walk } = route;
      for (let i = walk.length - 1; i > 0; i--) insert(walk[i], walk[i - 1], 'foot', links);
      house.arrivals.push({ doorIndex, ...route });
    }
  }
}
