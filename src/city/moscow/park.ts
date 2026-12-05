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
  type P,
  type Random,
} from './geometry.ts';
import type { Link } from './access.ts';

type ParkType = 'pocket' | 'square' | 'district';
type PathRole = 'entry' | 'avenue' | 'loop' | 'walk' | 'approach';
type ParkPath = Link & { role: PathRole; widthM: number };
type ZoneKind = 'reading' | 'play' | 'court' | 'meadow' | 'fitness' | 'chess';
type Furnishing =
  | 'bench' | 'lamp' | 'chess-table' | 'nest-swing' | 'rope-pyramid'
  | 'shaded-sandbox' | 'spring-rider' | 'workout-bars' | 'hoop';

export interface Park {
  name: string;
  type: ParkType;
  status: 'ready' | 'single-entry' | 'no-sidewalk' | 'too-small';
  boundary: P[];
  paths: ParkPath[];
  zones: { kind: ZoneKind; poly: P[]; entry: P; surface: string }[];
  /** crownM is the full plan diameter, in metres. */
  trees: { at: P; crownM: number; species: 'linden' | 'birch' | 'maple' | 'rowan' }[];
  /** headingRad is measured from +x towards +z. */
  furniture: { kind: Furnishing; at: P; headingRad: number; radiusM: number }[];
  entries: P[];
  /** Index into the original links array and fraction measured from its a endpoint. */
  anchors: { at: P; linkIndex: number; t: number }[];
}

const next = (poly: P[], i: number) => poly[(i + 1) % poly.length];
const pointDist = (p: P, a: P, b: P) => dist(p, project(p, a, b));
const edgeDist = (p: P, poly: P[]) => Math.min(...poly.map((a, i) => pointDist(p, a, next(poly, i))));
const move = (p: P, n: P, m: number): P => ({ x: p.x + n.x * m, z: p.z + n.z * m });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
function direction(a: P, b: P): P {
  const d = dist(a, b) || 1;
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d };
}
function left(a: P, b: P): P {
  const u = direction(a, b);
  return { x: -u.z, z: u.x };
}
function add(park: Park, a: P, b: P, role: PathRole, widthM: number) {
  park.paths.push({ kind: 'foot', a, b, role, widthM });
}

type Gate = { node: P; anchor?: Park['anchors'][number] };

/** Look outwards from a loop edge. Only the sidewalk strip on this side of this block qualifies. */
function gateOnSide(a: P, b: P, root: P, block: Block, curb: P[], links: Link[]): Gate {
  const normal = left(a, b);
  const tangent = direction(a, b);
  let edge = -1;
  let offset = Infinity;
  for (let i = 0; i < block.poly.length; i++) {
    const p = block.poly[i],
      q = next(block.poly, i);
    const depth = cross(p, q, root) / dist(p, q);
    if (dot(tangent, direction(p, q)) > 0.99999 && depth < offset) {
      edge = i;
      offset = depth;
    }
  }
  const gate: Gate = { node: root };
  if (edge < 0 || dist(a, b) < 8) return gate;
  const half = block.widths[edge],
    sw = sidewalkWidth(half);
  let target = move(root, normal, half + sw / 2 - offset);
  // Align a gate with a nearby crossing landing if one falls within the usable frontage.
  let crossing: P | undefined;
  let nearest = Math.min(20, dist(a, b) * 0.14);
  for (const link of links) {
    if (link.kind !== 'crossing') continue;
    for (const end of [link.a, link.b]) {
      const along = project(end, a, b);
      const depth =
        cross(block.poly[edge], next(block.poly, edge), end) / dist(block.poly[edge], next(block.poly, edge));
      const d = dist(target, end);
      if (
        d < nearest &&
        depth >= half &&
        depth <= half + sw &&
        Math.min(dist(a, along), dist(b, along)) >= dist(a, b) * 0.17
      ) {
        nearest = d;
        crossing = end;
      }
    }
  }
  if (crossing) target = crossing;
  const reach = 0.28 * dist(a, b);
  let best = Infinity;
  for (let i = 0; i < links.length; i++) {
    const link = links[i];
    if (link.kind !== 'sidewalk' || Math.abs(dot(tangent, direction(link.a, link.b))) < 0.95) continue;
    const at = project(target, link.a, link.b);
    const depth =
      cross(block.poly[edge], next(block.poly, edge), at) / dist(block.poly[edge], next(block.poly, edge));
    if (depth < half - 1e-6 || depth > half + sw + 1e-6 || !inside(at, curb)) continue;
    const delta = dist(at, target);
    if (delta > reach || delta >= best) continue;
    const node = project(at, a, b);
    if (Math.min(dist(a, node), dist(b, node)) < dist(a, b) * 0.17) continue;
    gate.node = node;
    gate.anchor = { at, linkIndex: i, t: dist(link.a, at) / dist(link.a, link.b) };
    best = delta;
  }
  return gate;
}

/** Round each corner with a quadratic arc and keep a real vertex at every gate. */
function paths(park: Park, ring: P[], gates: Gate[], random: Random, narrow: boolean) {
  const district = park.type === 'district';
  const loopWidth = district ? 3.6 : 2.6;
  const avenueWidth = district ? 6 : 3.8;
  const nodes: P[] = [];
  for (let i = 0; i < ring.length; i++) {
    const b = ring[i],
      a = ring[(i + ring.length - 1) % ring.length],
      c = next(ring, i);
    const trim = Math.min(dist(a, b) * 0.15, dist(b, c) * 0.15, district ? 26 : 15);
    const p = mix(b, a, trim / dist(a, b)),
      q = mix(b, c, trim / dist(b, c));
    for (let j = 0; j <= 4; j++) {
      const t = j / 4;
      nodes.push(mix(mix(p, b, t), mix(b, q, t), t));
    }
    nodes.push(gates[i].node);
  }
  nodes.forEach((p, i) => add(park, p, next(nodes, i), 'loop', loopWidth));

  const open = gates.filter((g) => g.anchor);
  let first = open[0],
    last = open[0],
    longest = -1;
  for (const g of open) {
    for (const h of open.length === 1 ? gates : open) {
      const d = dist(g.node, h.node);
      if (d > longest) {
        first = g;
        last = h;
        longest = d;
      }
    }
  }
  for (const gate of open) {
    const anchor = gate.anchor!;
    park.entries.push(anchor.at);
    park.anchors.push(anchor);
    add(park, anchor.at, gate.node, 'entry', gate === first || gate === last ? avenueWidth : loopWidth);
  }
  if (narrow) {
    // Use one side of the loop as the longitudinal avenue; keep the interior for gardens.
    const start = nodes.indexOf(first.node);
    const ordered = [...nodes.slice(start), ...nodes.slice(0, start)];
    const end = ordered.indexOf(last.node);
    const arcs = [ordered.slice(0, end + 1), [...ordered.slice(end), ordered[0]]];
    const arcLength = (arc: P[]) => arc.slice(1).reduce((s, p, i) => s + dist(arc[i], p), 0);
    arcs.sort((a, b) => arcLength(a) - arcLength(b));
    const avenue = new Set(arcs[0].slice(0, -1));
    for (const p of park.paths) {
      if (p.role === 'loop' && avenue.has(p.a)) {
        p.role = 'avenue';
        p.widthM = avenueWidth;
      }
    }
    const midpoints = arcs.map((arc) => {
      let remaining = arcLength(arc) / 2;
      for (let i = 1; i < arc.length; i++) {
        const a = arc[i - 1],
          b = arc[i],
          length = dist(a, b);
        if (remaining <= length) {
          if (remaining < 0.001) return a;
          if (length - remaining < 0.001) return b;
          const at = mix(a, b, remaining / length);
          const j = park.paths.findIndex((p) => p.a === a && p.b === b);
          const p = park.paths[j];
          park.paths.splice(j, 1, { ...p, b: at }, { ...p, a: at });
          return at;
        }
        remaining -= length;
      }
      return arc[arc.length - 1];
    });
    add(park, midpoints[0], midpoints[1], 'walk', 2.4);
    return;
  }
  const middle = mix(first.node, last.node, 0.4 + random() * 0.2);
  add(park, first.node, middle, 'avenue', avenueWidth);
  add(park, middle, last.node, 'avenue', avenueWidth);
  if (district) {
    for (const sign of [-1, 1]) {
      const side = gates.filter((g) => g !== first && g !== last);
      side.sort(
        (a, b) => sign * (cross(first.node, last.node, b.node) - cross(first.node, last.node, a.node)),
      );
      if (side[0] && (sign * cross(first.node, last.node, side[0].node)) / longest > 15)
        add(park, side[0].node, middle, 'walk', 3.2);
    }
  }
}

function touchesPath(poly: P[], path: ParkPath, gap: number) {
  return (
    inside(path.a, poly) ||
    inside(path.b, poly) ||
    poly.some((a, i) => segmentDistance(a, next(poly, i), path.a, path.b) <= path.widthM / 2 + gap)
  );
}

interface ZoneSpec {
  kind: ZoneKind;
  length: number;
  depth: number;
  surface: string;
  fixture?: Furnishing;
}
const reading: ZoneSpec = { kind: 'reading', length: 15, depth: 9, surface: 'gravel', fixture: 'bench' };
const play: ZoneSpec = { kind: 'play', length: 19, depth: 14, surface: 'rubber' };
const chess: ZoneSpec = { kind: 'chess', length: 11, depth: 8, surface: 'pavers', fixture: 'chess-table' };
const meadow: ZoneSpec = { kind: 'meadow', length: 36, depth: 22, surface: 'grass' };
const court: ZoneSpec = { kind: 'court', length: 32, depth: 19, surface: 'sport', fixture: 'hoop' };
const fitness: ZoneSpec = {
  kind: 'fitness',
  length: 18,
  depth: 12,
  surface: 'rubber',
  fixture: 'workout-bars',
};
const active = (kind: ZoneKind) => kind === 'play' || kind === 'court' || kind === 'fitness';

/** Reserve the apron from the path to the exact zone entrance before accepting a site. */
function placeZone(park: Park, spec: ZoneSpec, random: Random) {
  type Site = { path: ParkPath; at: P; entry: P; poly: P[]; c: P; angle: number; score: number };
  let best: Site | undefined;
  const obstacles = park.zones.map((z) => z.poly);
  const inner = inset(park.boundary, 2);
  const opposite = park.zones.filter((z) => active(z.kind) !== active(spec.kind));
  for (const path of park.paths) {
    const length = dist(path.a, path.b);
    if (path.role === 'entry' || path.role === 'approach' || length < 10) continue;
    const u = direction(path.a, path.b),
      n = left(path.a, path.b),
      angle = Math.atan2(u.z, u.x);
    for (const t of [0.26, 0.5, 0.74]) {
      const at = mix(path.a, path.b, t);
      for (const sign of [-1, 1]) {
        const approach = path.widthM / 2 + 3.4;
        const entry = move(at, n, sign * approach);
        const c = move(entry, n, (sign * spec.depth) / 2);
        // Keep zone fronts flat so their entry is also an exact polygon vertex.
        const corners = rect(c, angle, spec.length, spec.depth);
        const trim = spec.kind === 'meadow' ? 0.22 : spec.kind === 'play' ? 0.12 : 0;
        const poly: P[] = [];
        corners.forEach((v, i) => {
          const w = next(corners, i);
          poly.push(trim ? mix(v, w, trim) : v);
          if (i === (sign === 1 ? 0 : 2)) poly.push(entry);
          if (trim) poly.push(mix(w, v, trim));
        });
        if (!fits(poly, inner, obstacles, 3) || park.paths.some((p) => touchesPath(poly, p, 0.5))) continue;
        const apron = rect(mix(at, entry, 0.5), angle, 2.2, approach);
        if (
          !fits(apron, inner, obstacles, 0.3) ||
          park.paths.some((p) => p !== path && touchesPath(apron, p, 0.1))
        )
          continue;
        const separation = opposite.length ? Math.min(...opposite.map((z) => dist(c, center(z.poly)))) : 0;
        const street = edgeDist(c, park.boundary);
        const score = Math.min(95, separation) + (active(spec.kind) ? -0.5 : 0.22) * street + random() * 12;
        if (!best || score > best.score) best = { path, at, entry, poly, c, angle, score };
      }
    }
  }
  if (!best) return false;
  const { path, at, entry, c, poly, angle } = best;
  park.paths.splice(park.paths.indexOf(path), 1, { ...path, b: at }, { ...path, a: at });
  add(park, at, entry, 'approach', 2.2);
  park.zones.push({ kind: spec.kind, poly, entry, surface: spec.surface });
  if (spec.kind === 'play') {
    // Keep a straight clear aisle from the apron. The swing travels parallel to it,
    // away from the sand. A compact clearing gets low play on both sides.
    const along = direction(path.a, path.b);
    const inward = direction(entry, c);
    const bay = (side: number, depth: number) => move(move(c, along, side * spec.length / 4), inward, depth);
    const compact = spec.length < 16;
    park.furniture.push({
      kind: compact ? 'spring-rider' : 'nest-swing',
      at: bay(-1, 0),
      headingRad: angle,
      radiusM: compact ? 1.65 : 3.2,
    });
    const climbing = !compact && park.type === 'district';
    park.furniture.push({
      kind: 'shaded-sandbox',
      at: bay(1, climbing ? -2.95 : 0),
      headingRad: angle + Math.PI / 2,
      radiusM: 1.8,
    });
    if (climbing) park.furniture.push({
      kind: 'rope-pyramid', at: bay(1, 2.95), headingRad: angle, radiusM: 2.65,
    });
  } else if (spec.fixture) {
    const item = (at: P, headingRad: number, radiusM: number) =>
      park.furniture.push({ kind: spec.fixture!, at, headingRad, radiusM });
    if (spec.kind === 'court') {
      const u = direction(path.a, path.b);
      item(move(c, u, -spec.length / 2 + 2), angle, 0.8);
      item(move(c, u, spec.length / 2 - 2), angle + Math.PI, 0.8);
    } else {
      item(c, Math.atan2(entry.z - c.z, entry.x - c.x), 1.5);
    }
  }
  return true;
}

function landscape(park: Park, random: Random) {
  const clear = (at: P, radius: number, meadow?: Park['zones'][number]) =>
    inside(at, park.boundary) &&
    edgeDist(at, park.boundary) >= radius &&
    park.paths.every((p) => pointDist(at, p.a, p.b) > p.widthM / 2 + radius + 0.2) &&
    (!meadow || inside(at, meadow.poly)) &&
    park.zones.every((z) => (z === meadow || !inside(at, z.poly)) && edgeDist(at, z.poly) > radius + 0.3) &&
    park.furniture.every((f) => dist(at, f.at) > radius + f.radiusM + 0.5);
  for (const path of park.paths) {
    if (path.role === 'approach' || path.role === 'entry') continue;
    const length = dist(path.a, path.b),
      n = left(path.a, path.b);
    for (const kind of ['bench', 'lamp'] as const) {
      const radiusM = kind === 'bench' ? 1.2 : 0.3;
      const count = Math.round(length / (kind === 'bench' ? 32 : 23));
      for (let i = 0; i < count; i++) {
        const p = mix(path.a, path.b, (i + (kind === 'bench' ? 0.35 : 0.65)) / count);
        const side = i % 2 === 0 ? 1 : -1;
        for (const sign of [side, -side]) {
          const at = move(p, n, sign * (path.widthM / 2 + radiusM + 0.55));
          if (!clear(at, radiusM)) continue;
          park.furniture.push({ kind, at, radiusM, headingRad: Math.atan2(p.z - at.z, p.x - at.x) });
          break;
        }
      }
    }
  }
  type Tree = Park['trees'][number];
  const plant = (at: P, crownM: number, species: Tree['species'], meadow?: Park['zones'][number]) => {
    if (clear(at, crownM / 2, meadow) && park.trees.every((t) => dist(t.at, at) > (t.crownM + crownM) / 2 + 0.5))
      park.trees.push({ at, crownM, species });
  };
  // A small group shades the back of the lawn. The entrance half remains open
  // for sitting and play; all crowns still clear the paths and the lawn edge.
  for (const zone of park.zones.filter((z) => z.kind === 'meadow')) {
    const c = center(zone.poly), inward = direction(zone.entry, c), along = left(zone.entry, c);
    const depth = dist(zone.entry, c);
    const back = move(c, inward, depth * 0.55);
    plant(move(back, along, -4.7), 5.0, 'birch', zone);
    plant(move(move(back, along, 1.1), inward, 0.45), 4.6, 'birch', zone);
    plant(move(move(back, along, 6.6), inward, -0.75), 4.2, 'rowan', zone);
  }
  // Matching lindens line the main alley. The remaining park has irregular mixed groves.
  for (const p of park.paths.filter((p) => p.role === 'avenue')) {
    const length = dist(p.a, p.b),
      n = left(p.a, p.b);
    for (let s = 5; s <= length - 3; s += 10) {
      const at = mix(p.a, p.b, s / length);
      for (const side of [-1, 1]) plant(move(at, n, side * (p.widthM / 2 + 5.2)), 5.8, 'linden');
    }
  }
  const species = ['birch', 'maple', 'rowan', 'linden'] as const;
  const middle = center(park.boundary);
  // Sample convex fan triangles by area, including long, rotated parks without rejection bias.
  const triangles = park.boundary.map((a, i) => ({
    a,
    b: next(park.boundary, i),
    size: cross(middle, a, next(park.boundary, i)) / 2,
  }));
  const total = area(park.boundary);
  const desired = Math.min(950, Math.ceil(total / 170));
  for (let i = 0; i < desired * 8 && park.trees.length < desired; i++) {
    let pick = random() * total;
    const tri = triangles.find((t) => (pick -= t.size) <= 0) ?? triangles[triangles.length - 1];
    const p = mix(middle, mix(tri.a, tri.b, random()), Math.sqrt(random()));
    const tree = species[Math.floor(random() * species.length)];
    plant(p, (tree === 'rowan' ? 3.2 : 4.8) + random() * 2.5, tree);
  }
}

/**
 * Moscow references: Goncharovsky Park's diagonal walks and small recreation clearings,
 * Khodynka Field's district-scale sports courts and open lawns. Geometry is procedural.
 * https://www.mos.ru/upload/documents/files/8051/2024-09-12%2810%29.pdf#page=2
 * https://www.playworld.ru/portfolio/ulichnye_ploshhadki/1511/
 * https://yandex.com/maps/org/goncharovskiy_park/42822609607/panorama/
 * https://www.mos.ru/upload/documents/files/4973/Prikaz195_ODot21aprelya2026.pdf#page=2
 * https://parkhodynka.ru/objects.php
 * https://yandex.com/maps/org/khodynka_field_park/102713415826/panorama/
 *
 * Positive convex block, widths are road half-widths per edge, random() in [0,1).
 * All paths share exact graph nodes. Split the supplied sidewalks at anchors before routing.
 * Only entry connectors extend across the park boundary, to the actual adjoining sidewalk.
 */
export function generatePark(block: Block, links: Link[], random: Random): Park {
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w)),
  );
  const sqm = area(boundary);
  const type: ParkType = sqm < 8000 ? 'pocket' : sqm < 44000 ? 'square' : 'district';
  const park: Park = {
    name: { pocket: 'Малый сквер', square: 'Липовый сквер', district: 'Районный парк' }[type],
    type,
    status: 'too-small',
    boundary,
    entries: [],
    anchors: [],
    paths: [],
    zones: [],
    trees: [],
    furniture: [],
  };
  if (sqm < 650 || boundary.length < 3) return park;
  const clearance = edgeDist(center(boundary), boundary);
  if (clearance < 8) return park;
  const setback = Math.max(3, Math.min(24, clearance * (0.25 + 0.11 * random())));
  const rawRing = inset(boundary, setback);
  // The street graph may split a straight frontage into several collinear edges.
  const ring = rawRing.filter(
    (p, i) => pointDist(p, rawRing[(i + rawRing.length - 1) % rawRing.length], next(rawRing, i)) > 1e-5,
  );
  if (ring.length < 3 || area(ring) < 150) return park;
  const curb = inset(block.poly, block.widths);
  const gates = ring.map((a, i) => {
    const b = next(ring, i);
    return gateOnSide(a, b, mix(a, b, 0.34 + 0.32 * random()), block, curb, links);
  });
  const count = gates.filter((g) => g.anchor).length;
  if (!count) {
    park.status = 'no-sidewalk';
    return park;
  }
  park.status = count === 1 ? 'single-entry' : 'ready';
  const narrow = clearance < 24 && sqm > clearance * clearance * 11;
  paths(park, ring, gates, random, narrow);
  const program =
    type === 'district'
      ? [court, reading, play, meadow, fitness, chess]
      : type === 'square'
        ? [reading, play, chess, { ...meadow, length: 24, depth: 14 }]
        : [reading, chess];
  for (const spec of program) {
    if (!placeZone(park, spec, random) && (spec.kind === 'reading' || spec.kind === 'play'))
      placeZone(park, { ...spec, length: spec.length * 0.7, depth: spec.depth * 0.67 }, random);
  }
  landscape(park, random);
  return park;
}
