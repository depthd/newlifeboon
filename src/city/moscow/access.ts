import type { ResidentialCourt } from './residential-court.ts';
import type { EstatePassage } from './estate.ts';
import { courtDriveWidth, junctionLimits } from './street-surface.ts';
import { crossingSiteCheck } from './ru-traffic.ts';
import {
  cross,
  dist,
  inside,
  inset,
  sidewalkWidth,
  mix,
  project,
  segmentDistance,
  type Block,
  type Building,
  type P,
  type Street,
  type Yard,
} from './geometry.ts';

export class UnreachableDoor extends Error {}

export interface Link {
  a: P;
  b: P;
  kind: 'sidewalk' | 'drive' | 'foot' | 'crossing';
  widthM?: number;
  finish?: 'asphalt';
  walkRole?: 'front-walk' | 'kerb-cut' | 'desire' | 'promenade' | 'arrival';
  surveyRole?: 'mapped' | 'street-join' | 'entrance';
  /** Yard end shared by the two legs of a surveyed driveway entrance. */
  surveyDriveEnd?: P;
  sourceId?: string;
}
interface Barrier {
  poly: P[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function barrier(poly: P[]): Barrier {
  return {
    poly,
    left: Math.min(...poly.map((p) => p.x)),
    right: Math.max(...poly.map((p) => p.x)),
    top: Math.min(...poly.map((p) => p.z)),
    bottom: Math.max(...poly.map((p) => p.z)),
  };
}
export function open(a: P, b: P, walls: Barrier[], clearance: number): boolean {
  const x0 = Math.min(a.x, b.x) - clearance,
    x1 = Math.max(a.x, b.x) + clearance;
  const z0 = Math.min(a.z, b.z) - clearance,
    z1 = Math.max(a.z, b.z) + clearance;
  for (const w of walls) {
    if (x1 < w.left || x0 > w.right || z1 < w.top || z0 > w.bottom) continue;
    if (inside(a, w.poly) || inside(b, w.poly)) return false;
    for (let i = 0; i < w.poly.length; i++)
      if (segmentDistance(a, b, w.poly[i], w.poly[(i + 1) % w.poly.length]) < clearance) return false;
  }
  return true;
}
export function join(p: P, link: Link, links: Link[]) {
  if (dist(link.a, p) < 1e-5 || dist(link.b, p) < 1e-5) return;
  links.push({ ...link, a: p });
  link.b = p;
}
/** A visibility route is a working centreline for a pedestrian. A car also
 * needs room to turn. Remove unnecessary reversals before attaching doors,
 * then give genuine two-arm corners tangents within the available footprint. */
function roundDriveways(links: Link[], walls: Barrier[], interior: P[], keep: ReadonlySet<P> = new Set()) {
  const graph = () => {
    const nodes = new Map<string, { at: P; arms: Link[] }>();
    for (const l of links.filter((l) => l.kind === 'drive'))
      for (const p of [l.a, l.b]) {
        const k = Math.round(p.x * 100) + ',' + Math.round(p.z * 100);
        if (!nodes.has(k)) nodes.set(k, { at: p, arms: [] });
        nodes.get(k)!.arms.push(l);
      }
    return [...nodes.values()].filter((n) => n.arms.length === 2 && !keep.has(n.at) && inside(n.at, interior));
  };
  const close = (a: P, b: P) => dist(a, b) < 0.012;
  const opposite = (l: Link, at: P) => (close(at, l.a) ? l.b : l.a);
  const trim = (l: Link, old: P, p: P) => {
    if (close(l.a, old)) l.a = p;
    else l.b = p;
  };
  const free = (a: P, b: P) =>
    inside(a, interior) && inside(b, interior) && open(a, b, walls, courtDriveWidth / 2 + 0.065);
  for (const simplify of [true, false]) {
    for (const { at, arms } of graph()) {
      if (!arms.every((l) => (close(l.a, at) || close(l.b, at)) && dist(l.a, l.b) > 0.16)) continue;
      arms.sort((a, b) => dist(a.a, a.b) - dist(b.a, b.b));
      const [short, long] = arms,
        a = opposite(short, at),
        b = opposite(long, at);
      const la = dist(a, at),
        lb = dist(b, at);
      const dot = ((a.x - at.x) * (b.x - at.x) + (a.z - at.z) * (b.z - at.z)) / (la * lb);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (simplify) {
        if (angle > 1.4) continue;
        const q = mix(at, a, Math.min(1, 12 / la));
        for (const depth of [Math.min(lb * 0.62, la * 1.12, 14), Math.min(lb * 0.44, la * 0.73, 9)]) {
          const r = mix(at, b, depth / lb);
          if (!free(q, r)) continue;
          trim(short, at, q);
          trim(long, at, r);
          links.push({ a: q, b: r, kind: 'drive' });
          break;
        }
      } else {
        if (angle < 0.5 || angle > 2.73) continue;
        const tangent = Math.min(la * 0.44, lb * 0.44, 5.6 / Math.tan(angle / 2));
        if (tangent < 1.15) continue;
        const q = mix(at, a, tangent / la),
          r = mix(at, b, tangent / lb);
        const arc = Array.from({ length: 6 }, (_, i) => mix(mix(q, at, i / 5), mix(at, r, i / 5), i / 5));
        if (!arc.slice(1).every((p, i) => free(arc[i], p))) continue;
        trim(short, at, q);
        trim(long, at, r);
        for (let i = 1; i < arc.length; i++) links.push({ a: arc[i - 1], b: arc[i], kind: 'drive' });
      }
    }
    for (let i = links.length - 1; i >= 0; i--)
      if (links[i].kind === 'drive' && dist(links[i].a, links[i].b) < 0.03) links.splice(i, 1);
  }
}
export function facadeNormal(door: P, poly: P[]): P {
  let nearest = Infinity,
    normal = { x: 0, z: 0 };
  const winding = Math.sign(
    poly.reduce(
      (s, p, i) => s + p.x * poly[(i + 1) % poly.length].z - p.z * poly[(i + 1) % poly.length].x,
      0,
    ),
  );
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      d = dist(door, project(door, a, b)),
      length = dist(a, b);
    if (d < nearest && length > 0) {
      nearest = d;
      normal = { x: (winding * (b.z - a.z)) / length, z: (winding * (a.x - b.x)) / length };
    }
  }
  return normal;
}
/** Use a visibility graph only for a hidden entrance. Clearance keeps paths off corners. */
export function detour(start: P, end: P, walls: Barrier[], boundary: P[], clearance: number): P[] {
  const nodes = [start, end];
  for (const w of walls) {
    const poly = w.poly;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i],
        a = poly[(i + poly.length - 1) % poly.length],
        b = poly[(i + 1) % poly.length];
      const na = facadeNormal(mix(a, p, 0.5), poly),
        nb = facadeNormal(mix(p, b, 0.5), poly);
      const factor = (clearance + 0.18) / Math.max(0.18, 1 + na.x * nb.x + na.z * nb.z);
      const q = { x: p.x + (na.x + nb.x) * factor, z: p.z + (na.z + nb.z) * factor };
      if (inside(q, boundary) && open(q, q, walls, clearance)) nodes.push(q);
    }
  }
  const scores = nodes.map(() => Infinity),
    parents = nodes.map(() => -1),
    done = new Set<number>();
  scores[0] = 0;
  while (done.size < nodes.length) {
    let at = -1,
      best = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const cost = scores[i] + dist(nodes[i], end);
      if (!done.has(i) && cost < best) {
        best = cost;
        at = i;
      }
    }
    if (at < 0) break;
    if (at === 1) {
      const out: P[] = [];
      for (let i = at; i >= 0; i = parents[i]) out.push(nodes[i]);
      return out.reverse();
    }
    done.add(at);
    for (let i = 1; i < nodes.length; i++) {
      const candidate = scores[at] + dist(nodes[at], nodes[i]);
      if (!done.has(i) && candidate < scores[i] && open(nodes[at], nodes[i], walls, clearance)) {
        parents[i] = at;
        scores[i] = candidate;
      }
    }
  }
  return [];
}
function attach(start: P, kind: 'drive' | 'foot', links: Link[], walls: Barrier[], boundary: P[], sidewalksOnly=false): boolean {
  const clearance = kind === 'drive' ? courtDriveWidth / 2 : 0.63;
  const choices = links
    .filter((l) => sidewalksOnly ? l.kind === 'sidewalk' : kind === 'foot' || l.kind === 'drive')
    .flatMap((l) => {
      const p = project(start, l.a, l.b);
      if (kind === 'foot' || inside(p, boundary)) return [{ l, p, d: dist(start, p) }];
      // An entrance link also crosses the sidewalk. Branch at its inner end.
      return [l.a, l.b].filter(q => inside(q, boundary)).map(q => ({ l, p: q, d: dist(start,q) }));
    })
    .sort((a, b) => a.d - b.d);
  let target = choices.find((c) => open(start, c.p, walls, clearance));
  let path: P[] = [];
  if (target) path = [start, target.p];
  else {
    for (const c of choices.slice(0, 4)) {
      path = detour(start, c.p, walls, boundary, clearance);
      if (path.length) {
        target = c;
        break;
      }
    }
  }
  if (!target) return false;
  join(target.p, target.l, links);
  for (let i = 1; i < path.length; i++)
    if (dist(path[i - 1], path[i]) > 1e-5) links.push({ a: path[i - 1], b: path[i], kind });
  return true;
}

type StreetGate = { a: P; b: P; axis: P; side: number; cost: number };

/** A long slab can have six stairwells. A single stop outside its middle door
 * leaves the other entrances across a field. Fit a shared service run, attached
 * to an existing driveway or a clear street mouth, for each unserved frontage. */
function serveHousingRows(
  buildings: Building[],
  links: Link[],
  walls: Barrier[],
  interior: P[],
  street: Block,
  streetGates: StreetGate[],
  openGate: (gate: StreetGate) => void,
  fixedHouse?: Building,
) {
  const clear = (a: P, b: P) =>
    inside(a, interior) && inside(b, interior) && open(a, b, walls, courtDriveWidth / 2 + 0.12);
  const distances = (p: P) => {
    let best = Infinity;
    for (const l of links) if (l.kind === 'drive') best = Math.min(best, dist(p, project(p, l.a, l.b)));
    for (const [j, a] of street.poly.entries())
      best = Math.min(best, dist(p, project(p, a, street.poly[(j + 1) % street.poly.length])));
    return best;
  };
  const runs = buildings
    .filter((h) => h.kind === 'house' && h !== fixedHouse && !('sections' in h))
    .flatMap((h) =>
      h.poly.flatMap((a, i) => {
        const b = h.poly[(i + 1) % h.poly.length],
          length = dist(a, b);
        if (length < 22) return [];
        const doors = h.doors
          .filter((d) => dist(d, project(d, a, b)) < 0.08)
          .sort((p, q) => dist(p, a) - dist(q, a));
        return doors.length > 1
          ? [
              {
                a,
                b,
                doors,
                normal: facadeNormal(doors[0], h.poly),
                score: Math.max(...doors.map(distances)),
              },
            ]
          : [];
      }),
    )
    .sort((a, b) => b.score - a.score);
  for (const row of runs) {
    if (row.doors.every((d) => distances(d) < 25)) continue;
    const tangent = {
      x: (row.b.x - row.a.x) / dist(row.a, row.b),
      z: (row.b.z - row.a.z) / dist(row.a, row.b),
    };
    const at = (d: P, v: number, t = 0) => ({
      x: d.x + row.normal.x * v + tangent.x * t,
      z: d.z + row.normal.z * v + tangent.z * t,
    });
    for (const offset of [6.5, 8.4, 10.6, 13]) {
      const strips: P[][] = [];
      let span: P[] = [];
      for (const d of row.doors) {
        const q = at(d, offset);
        if (!clear(q, q)) {
          if (span.length > 1) strips.push(span);
          span = [];
          continue;
        }
        if (span.length && !clear(span[span.length - 1], q)) {
          if (span.length > 1) strips.push(span);
          span = [];
        }
        span.push(q);
      }
      if (span.length > 1) strips.push(span);
      let installed = false;
      for (const strip of strips) {
        const ends = [strip[0], strip[strip.length - 1]];
        if (strip.every((p) => distances(p) < 16)) continue;
        const hosts = links.filter((l) => l.kind === 'drive');
        const gates = streetGates.filter((g) =>
          hosts.every((l) => dist(g.axis, project(g.axis, l.a, l.b)) > 39),
        );
        const choices = ends
          .flatMap((from, i) => {
            const current = hosts
              .map((l) => ({ l, p: project(from, l.a, l.b) }))
              .filter((c) => clear(from, c.p))
              .map((c) => ({
                i,
                p: c.p,
                l: c.l,
                gate: undefined as StreetGate | undefined,
                cost: dist(from, c.p),
              }));
            const outside = gates
              .filter((g) => clear(from, g.b))
              .map((g) => ({
                i,
                p: g.b,
                l: undefined as Link | undefined,
                gate: g,
                cost: dist(from, g.b) + 23,
              }));
            return [...current, ...outside];
          })
          .sort((a, b) => a.cost - b.cost);
        const best = choices[0];
        if (!best || best.cost > 115) continue;
        if (best.gate) openGate(best.gate);
        if (best.l) join(best.p, best.l, links);
        const fresh: Link[] = [];
        const segment = (a: P, b: P) => {
          if (dist(a, b) > 0.03) fresh.push({ a, b, kind: 'drive' });
        };
        const from = ends[best.i],
          end = ends[1 - best.i];
        segment(best.p, from);
        segment(from, end);
        const exit = hosts
          .map((l) => ({ l, p: project(end, l.a, l.b) }))
          .filter((v) => dist(v.p, best.p) > 16 && dist(v.p, end) < 27 && clear(end, v.p))
          .sort((a, b) => dist(end, a.p) - dist(end, b.p))[0];
        if (exit) {
          join(exit.p, exit.l, links);
          segment(end, exit.p);
        } else {
          // A blind lane ends with a hammerhead where a car can reverse off
          // the running lane. It must fit outside the clear pedestrian space.
          const turn = at(end, 6.6);
          if (clear(end, turn)) segment(end, turn);
        }
        for (const piece of fresh) {
          const cuts: P[] = [];
          const vx = piece.b.x - piece.a.x,
            vz = piece.b.z - piece.a.z;
          for (const host of links.filter((l) => l.kind === 'drive')) {
            const dx = host.b.x - host.a.x,
              dz = host.b.z - host.a.z,
              det = vx * dz - vz * dx;
            if (Math.abs(det) < 0.0001) continue;
            const x = host.a.x - piece.a.x,
              z = host.a.z - piece.a.z;
            const t = (x * dz - z * dx) / det,
              u = (x * vz - z * vx) / det;
            if (t <= 0.0001 || t >= 0.9999 || u < 0 || u > 1) continue;
            const p = mix(piece.a, piece.b, t);
            join(p, host, links);
            cuts.push(p);
          }
          const nodes = [piece.a, ...cuts.sort((a, b) => dist(a, piece.a) - dist(b, piece.a)), piece.b];
          for (let j = 1; j < nodes.length; j++)
            if (dist(nodes[j - 1], nodes[j]) > 0.025)
              links.push({ a: nodes[j - 1], b: nodes[j], kind: 'drive' });
        }
        installed = true;
      }
      if (installed) break;
    }
  }
}
export function blockAccess(
  block: Block,
  buildings: Building[],
  yards: Yard[],
  micro: boolean,
  gateAllowed: (p: P) => boolean = () => true,
  pedestrianCourt?: readonly EstatePassage[],
  residentialCourt?: ResidentialCourt | null,
) {
  const links: Link[] = [];
  const ring = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) / 2),
  );
  for (let i = 0; i < ring.length; i++)
    links.push({ a: ring[i], b: ring[(i + 1) % ring.length], kind: 'sidewalk' });
  const walls = [
    ...buildings.map((b) => barrier(b.poly)),
    ...yards.filter((y) => y.kind !== 'garden').map((y) => barrier(y.poly)),
  ];
  if (residentialCourt) {
    for (const p of residentialCourt.sidewalks) anchorSidewalk(p, links);
    links.push(...residentialCourt.links);
    // Parking pockets are off limits to paths serving the other buildings.
    for (const bay of residentialCourt.bays) {
      const first = bay.spaces[0].poly, last = bay.spaces.at(-1)!.poly;
      walls.push(barrier([first[0], last[1], last[2], first[3]]));
    }
    // Pedestrians have a route from the door to the public sidewalk outside
    // the car aisle, including when the carriageway terminates in a head.
    for (const p of residentialCourt.walkEnds) attach(p, 'foot', links, walls, block.poly, true);
  }
  const driveBarriers = residentialCourt ? [
    ...walls, barrier(residentialCourt.footprint[0]),
    ...(residentialCourt.meta.turningHead ? [barrier(residentialCourt.meta.turningHead)] : []),
  ] : walls;
  const driveInterior = inset(block.poly, block.widths.map(w => w + sidewalkWidth(w) + courtDriveWidth / 2 + 0.05));
  const gates: StreetGate[] = [];
  for (let i = 0; !pedestrianCourt && i < block.poly.length; i++) {
    const a = block.poly[i],
      b = block.poly[(i + 1) % block.poly.length],
      length = dist(a, b);
    if (length < 20) continue;
    const n = { x: (a.z - b.z) / length, z: (b.x - a.x) / length };
    for (let k = 1; k <= 7; k++) {
      const axis = mix(a, b, k / 8),
        offset = block.widths[i] + sidewalkWidth(block.widths[i]) / 2;
      const curb = { x: axis.x + n.x * offset, z: axis.z + n.z * offset };
      const landing = { x: curb.x + n.x * 5, z: curb.z + n.z * 5 };
      // Include the whole mouth at skew intersections. An adjacent street's
      // raised sidewalk or planted strip must never cover the driveway.
      const lip = { x: axis.x + n.x * block.widths[i], z: axis.z + n.z * block.widths[i] };
      const clearMouth = block.poly.every((p,j) => i === j ||
        segmentDistance(lip,landing,p,block.poly[(j+1)%block.poly.length]) >= block.widths[j] + sidewalkWidth(block.widths[j]) + 2.65);
      if (clearMouth && inside(landing,driveInterior) && gateAllowed(axis) && open(curb, landing, walls, courtDriveWidth / 2))
        gates.push({ a: curb, b: landing, axis, side: i, cost: block.widths[i] * 4 + Math.abs(k - 4) });
    }
  }
  gates.sort((a, b) => a.cost - b.cost);
  if (pedestrianCourt) {
    for (const passage of pedestrianCourt) {
      // External openings meet the sidewalk on their designed axis. Where a
      // large block is split, its inner passages connect through the promenade.
      if (passage.streetEdge !== null) {
        const i = passage.streetEdge, outer = project(passage.a, ring[i], ring[(i + 1) % ring.length]);
        anchorSidewalk(outer, links);
        links.push({ a: outer, b: passage.a, kind: 'foot', widthM: passage.width });
      } else if (!attach(passage.a, 'foot', links, walls, block.poly)) continue;
      links.push({ a: passage.a, b: passage.b, kind: 'foot', widthM: passage.width });
    }
    // The main walk connects them before individual entrances branch off it.
    for (const service of pedestrianCourt.filter(p => p.kind === 'service')) {
      const other = pedestrianCourt.find(p => p.parcelId === service.parcelId && p.kind === 'foot');
      if (!other) continue;
      const start = service.b, end = other.b;
      const path = open(start, end, walls, 1.65) ? [start, end] : detour(start, end, walls, block.poly, 1.65);
      for (let j = 1; j < path.length; j++)
        links.push({ a: path[j - 1], b: path[j], kind: 'foot', widthM: 3.2 });
    }
  } else if (gates.length) {
    const gate = gates[0];
    function openGate(g: typeof gate) {
      const nearest = links
        .filter((l) => l.kind === 'sidewalk')
        .map((l) => ({ l, p: project(g.a, l.a, l.b) }))
        .sort((a, b) => dist(a.p, g.a) - dist(b.p, g.a))[0];
      join(nearest.p, nearest.l, links);
      links.push({ a: g.axis, b: nearest.p, kind: 'drive' }, { a: nearest.p, b: g.b, kind: 'drive' });
    }
    if (!residentialCourt) openGate(gate);
    // Form short service branches along building fronts before connecting individual doors.
    const stops: P[] = [];
    for (const building of buildings) {
      if (building === residentialCourt?.building) continue;
      const door = building.doors[Math.floor(building.doors.length / 2)];
      if (!door) continue;
      const n = facadeNormal(door, building.poly),
        offset = micro ? 11 : 6;
      const p = { x: door.x + n.x * offset, z: door.z + n.z * offset };
      if (
        !inside(p, driveInterior) ||
        !open(p, p, driveBarriers, courtDriveWidth / 2) ||
        stops.some((s) => dist(s, p) < (micro ? 34 : 48))
      )
        continue;
      stops.push(p);
    }
    stops.sort((a, b) => dist(a, gate.b) - dist(b, gate.b));
    for (const stop of stops.slice(0, micro ? 20 : 5))
      attach(stop, 'drive', links, driveBarriers, driveInterior);
    // Through access on blocks with clear space. When both mouths are close together
    // they behave like one entrance, so prefer a different street and a separated exit.
    const exits = gates.filter((g) => g.side !== gate.side && dist(g.b, gate.b) > (micro ? 75 : 45));
    for (const exit of residentialCourt ? [] : exits.slice(0, 8)) {
      if (attach(exit.b, 'drive', links, walls, driveInterior)) {
        openGate(exit);
        break;
      }
    }
    // In a narrow historic block the cheapest street opening can face a wall.
    // Try the actual clear depth of the other gates before leaving a car-length stub.
    const builtDrive = links.filter((l) => l.kind === 'drive');
    if (!residentialCourt && builtDrive.reduce((s, l) => s + dist(l.a, l.b), 0) < 17) {
      let choice: { gate: typeof gate; path: P[]; length: number } | undefined;
      const clearance = courtDriveWidth / 2 + 0.1;
      for (const entrance of gates) {
        const depth = dist(entrance.a, entrance.b),
          ux = (entrance.b.x - entrance.a.x) / depth,
          uz = (entrance.b.z - entrance.a.z) / depth;
        const ray = (p: P, dx: number, dz: number, limit: number) => {
          let q = p;
          for (let d = 2; d <= limit; d += 2) {
            const next = { x: p.x + d * dx, z: p.z + d * dz };
            if (!inside(next, driveInterior) || !open(q, next, driveBarriers, clearance)) break;
            q = next;
          }
          return q;
        };
        const end = ray(entrance.b, ux, uz, 48),
          straight = dist(entrance.b, end);
        for (const depth of [straight, Math.min(straight, 10), Math.min(straight, 4)]) {
          const turn = { x: entrance.b.x + ux * depth, z: entrance.b.z + uz * depth };
          for (const side of [-1, 1]) {
            const tip = ray(turn, -uz * side, ux * side, 44),
              length = depth + dist(turn, tip);
            if (length < 16 || (choice && length <= choice.length)) continue;
            choice = { gate: entrance, path: [entrance.b, turn, tip], length };
          }
        }
      }
      if (choice) {
        for (const old of builtDrive) links.splice(links.indexOf(old), 1);
        openGate(choice.gate);
        for (let i = 1; i < choice.path.length; i++)
          if (dist(choice.path[i - 1], choice.path[i]) > 0.1)
            links.push({ a: choice.path[i - 1], b: choice.path[i], kind: 'drive' });
      }
    }
    if(micro)serveHousingRows(buildings,links,driveBarriers,driveInterior,block,gates,openGate,residentialCourt?.building);
  }
  if(!pedestrianCourt)roundDriveways(links,driveBarriers,driveInterior,
    new Set(residentialCourt?.links.filter(l=>l.kind==='drive').flatMap(l=>[l.a,l.b])));
  for (const building of buildings)
    for (const door of building.doors) {
      if (residentialCourt?.doors.includes(door)) continue;
      const n = facadeNormal(door, building.poly),
        offset = 1.2;
      const out = { x: door.x + n.x * offset, z: door.z + n.z * offset };
      if (!attach(out, 'foot', links, walls, block.poly))
        throw new UnreachableDoor('Нет подхода к подъезду ' + building.id);
      links.push({ a: door, b: out, kind: 'foot' });
    }
  for (const yard of yards) {
    if (yard.kind === 'garden') continue;
    // The protected area was an obstacle during routing. Give it a real approach,
    // crossing its boundary just once, before the fence and its gate are placed.
    const options = yard.poly
      .map((v, i) => {
        const edge = mix(v, yard.poly[(i + 1) % yard.poly.length], 0.5);
        const n = facadeNormal(edge, yard.poly);
        const out = { x: edge.x + n.x * 1.35, z: edge.z + n.z * 1.35 };
        const landing = { x: edge.x - n.x * 1.1, z: edge.z - n.z * 1.1 };
        const nearby = Math.min(...links.map((l) => dist(out, project(out, l.a, l.b))));
        return { out, landing, nearby };
      })
      .sort((a, b) => a.nearby - b.nearby);
    for (const { out, landing } of options) {
      if (!inside(out, ring) || !open(out, out, walls, 0.66)) continue;
      if (attach(out, 'foot', links, walls, ring)) {
        links.push({ a: out, b: landing, kind: 'foot' });
        break;
      }
    }
  }
  return links;
}
/** Both ends of every zebra are vertices on real sidewalks on opposite sides of its street. */
export function addCrossings(
  blocks: Block[],
  streets: Street[],
  perBlock: Link[][],
  limits = junctionLimits(streets),
): Link[] {
  const result: Link[] = [];
  const fitsCrossing = crossingSiteCheck(streets);
  streets.forEach((street, streetId) => {
    const { a, b } = street,
      length = dist(a, b);
    const [start, end] = limits[streetId];
    // Keep the crossing, landings and posts outside the neighbouring carriageway.
    const lo = start + 5.2,
      hi = length - end - 5.2;
    if (lo > hi) return;
    const stops = length > 185 ? [lo, hi] : [lo];
    for (const [index, desired] of stops.entries()) {
      // A driveway needs its own lowered kerb. Try the next clear position on this approach.
      for (const offset of [0, 4, 8, 12, 16, 24, 32]) {
        const station = desired + (index === 0 ? offset : -offset);
        if (station < lo || station > hi) continue;
        const probe = mix(a, b, station / length);
        const sides: { l: Link; p: P; links: Link[] }[] = [];
        for (let i = 0; i < blocks.length; i++) {
          const poly = blocks[i].poly;
          if (!poly.some((edge, j) => dist(probe, project(probe, edge, poly[(j + 1) % poly.length])) < 0.01))
            continue;
          const links = perBlock[i];
          const target = links
            .filter((l) => l.kind === 'sidewalk')
            .map((l) => ({ l, p: project(probe, l.a, l.b), links }))
            .sort((u, v) => dist(probe, u.p) - dist(probe, v.p))[0];
          if (!target) continue;
          const dx = target.p.x - probe.x,
            dz = target.p.z - probe.z;
          if (
            Math.abs(dx * (b.x - a.x) + dz * (b.z - a.z)) / length > 0.02 ||
            Math.abs(Math.hypot(dx, dz) - street.width / 2 - sidewalkWidth(street.width / 2) / 2) > 0.02
          )
            continue;
          if (links.some((l) => l.kind === 'drive' && dist(target.p, project(target.p, l.a, l.b)) < 5.4))
            continue;
          sides.push(target);
        }
        if (sides.length !== 2) continue;
        const from = cross(a, b, sides[0].p), to = cross(a, b, sides[1].p);
        if (from * to >= 0) continue;
        const at = mix(sides[0].p, sides[1].p, from / (from - to));
        if (!fitsCrossing(streetId, at, sides.flatMap(s => s.links))) continue;
        for (const s of sides) join(s.p, s.l, s.links);
        result.push({ a: sides[0].p, b: sides[1].p, kind: 'crossing' });
        break;
      }
    }
  });
  return result;
}

export function connectApproach(spur: Link, links: Link[]) {
  const target = links.find((l) => dist(spur.a, project(spur.a, l.a, l.b)) < 0.0001);
  if (!target) throw Error('Калитка без подхода');
  join(spur.a, target, links);
  links.push(spur);
}

export function anchorSidewalk(at: P, links: Link[]) {
  const sidewalk = links.find((l) => l.kind === 'sidewalk' && dist(at, project(at, l.a, l.b)) < 0.001);
  if (!sidewalk) throw Error('Вход за пределами тротуара');
  join(at, sidewalk, links);
}
