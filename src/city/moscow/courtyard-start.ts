import { dist, mix, type P } from './geometry.ts';
import type { District } from './district.ts';
import type { Link } from './access.ts';

type Route = { blockId: number; drivePath: P[]; walkPath: P[] };
const node = (p: P) => Math.round(p.x * 100) + ',' + Math.round(p.z * 100);

// Use only real network vertices. An ordinary block can have several gates,
// disconnected driveways and pedestrian routes passing over a carriageway.
function pathsFrom(links: Link[], start: P) {
  const neighbours = new Map<string, P[]>();
  const join = (p: P, q: P) => {
    const k = node(p);
    const list = neighbours.get(k);
    if (list) list.push(q);
    else neighbours.set(k, [q]);
  };
  for (const l of links) {
    join(l.a, l.b);
    join(l.b, l.a);
  }
  const distance = new Map([[node(start), 0]]),
    previous = new Map<string, P>(),
    queue = [start];
  while (queue.length) {
    queue.sort((a, b) => distance.get(node(b))! - distance.get(node(a))!);
    const p = queue.pop()!,
      cost = distance.get(node(p))!;
    for (const to of neighbours.get(node(p)) ?? []) {
      const next = cost + dist(p, to),
        id = node(to);
      if (next + 0.001 >= (distance.get(id) ?? Infinity)) continue;
      distance.set(id, next);
      previous.set(id, p);
      queue.push(to);
    }
  }
  const path = (p: P) => {
    if (!distance.has(node(p))) return [];
    const line = [p];
    let prev = previous.get(node(p));
    while (prev) {
      line.push(prev);
      prev = previous.get(node(prev));
    }
    return line.reverse();
  };
  return { distance, path };
}

export function ordinaryCourtRoute(
  plan: Pick<District, 'links' | 'entries' | 'buildings'>,
  blockId: number,
): Route | undefined {
  const links = plan.links.filter((l) => l.blockId === blockId);
  const drives = links.filter((l) => l.kind === 'drive'),
    walks = links.filter((l) => l.kind === 'foot');
  const gates = plan.entries.filter((e) => e.blockId === blockId);
  if (!drives.length || !gates.length) return;
  const walkNodes = new Map(walks.flatMap((l) => [l.a, l.b]).map((p) => [node(p), p]));
  const stops = drives
    .flatMap((l) => [l.a, l.b])
    .filter((p) => walkNodes.has(node(p)) && gates.every((g) => dist(g.at, p) > 9));
  const doors = plan.buildings
    .filter((b) => b.blockId === blockId)
    .flatMap((b) => b.entrances.filter((e) => e.kind === 'stairwell'));
  let best: { score: number; route: Route } | undefined;
  for (const gate of gates) {
    const driving = pathsFrom(drives, gate.at);
    const targets = stops
      .filter((p) => driving.distance.has(node(p)))
      .sort((a, b) => driving.distance.get(node(b))! - driving.distance.get(node(a))!);
    for (const stop of targets) {
      const length = driving.distance.get(node(stop))!;
      if (!length || length < (best?.score ?? 0)) break;
      const walking = pathsFrom(walks, stop);
      const next = doors
        .map((e) => ({ e, d: walking.distance.get(node(e.at)) ?? Infinity }))
        .filter((v) => v.d >= 2 && v.d < 70)
        .sort((a, b) => a.d - b.d)[0];
      if (!next) continue;
      const score = length - Math.max(0, next.d - 16) * 0.2;
      if (!best || score > best.score)
        best = {
          score,
          route: { blockId, drivePath: driving.path(stop), walkPath: walking.path(next.e.at) },
        };
      break;
    }
  }
  // Visitor bays at a pedestrian estate connect only to the street-side walk.
  // The deepest point of the actual driveway is still a valid vehicle bookmark.
  if (!best) {
    const driving = pathsFrom(drives, gates[0].at);
    const end = drives
      .flatMap((l) => [l.a, l.b])
      .filter((p) => gates.every((g) => dist(g.at, p) > 3))
      .sort((a, b) => (driving.distance.get(node(b)) ?? 0) - (driving.distance.get(node(a)) ?? 0))[0];
    if (end && driving.distance.has(node(end))) {
      const walking = pathsFrom(
        links.filter((l) => l.kind !== 'crossing'),
        end,
      );
      const door = doors
        .filter((d) => walking.distance.has(node(d.at)))
        .sort((a, b) => walking.distance.get(node(a.at))! - walking.distance.get(node(b.at))!)[0];
      return { blockId, drivePath: driving.path(end), walkPath: door ? walking.path(door.at) : [] };
    }
  }
  return best?.route;
}

function length(points: P[]) {
  return points.slice(1).reduce((sum, p, i) => sum + dist(points[i], p), 0);
}

function along(points: P[], metres: number): P {
  for (let i = 1; i < points.length; i++) {
    const d = dist(points[i - 1], points[i]);
    if (d > 0 && metres <= d) return mix(points[i - 1], points[i], Math.max(0, metres) / d);
    metres -= d;
  }
  return points[points.length - 1];
}

/** Bookmarks resolve against the same street, driveway and doors used by the game. */
export function courtyardStart(courts: Route[], query: URLSearchParams) {
  const id = query.get('courtyard');
  if (!id || query.has('street') || query.has('building') || query.has('place')) return;
  const court = id === 'first' ? courts[0] : courts.find((c) => String(c.blockId) === id);
  if (!court) return;
  const view = query.get('yardView') ?? 'gate';
  if (!['gate', 'drive', 'walk', 'exit'].includes(view)) return;
  const walking = view === 'walk';
  const path = walking ? court.walkPath : view === 'exit' ? [...court.drivePath].reverse() : court.drivePath;
  if (path.length < 2) return;
  const total = length(path);
  const station = walking ? Math.max(0, total - 9) : view === 'gate' ? 0 : total * 0.55;
  const at = along(path, station);
  const look = along(path, Math.min(total, station + (walking ? 9 : 8)));
  if (dist(at, look) < 0.1) return;
  return { ...at, yaw: Math.atan2(look.z - at.z, look.x - at.x), walking };
}
