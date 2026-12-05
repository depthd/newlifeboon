import type { Link } from './access.ts';
import { dist, project, type P } from './geometry.ts';
import type { Waterfront, WaterfrontPoint } from './waterfront.ts';

export interface WalkPoint extends P {
  y?: number;
  shoreNode?: string;
}
export type ShoreWalkPoint = WalkPoint & WaterfrontPoint;
export interface ShoreWalkLink extends Link {
  a: ShoreWalkPoint;
  b: ShoreWalkPoint;
  shorePathId: string;
  blockId: -1;
}

export function isShoreWalkLink(link: Link): link is ShoreWalkLink {
  return 'shorePathId' in link;
}

export function shoreWalkLinks(shore: Pick<Waterfront, 'paths' | 'crossings'>, cityLinks: Link[]): ShoreWalkLink[] {
  const crossings = new Set(shore.crossings.map(c => c.pathId));
  const links: ShoreWalkLink[] = [];
  for (const path of shore.paths) {
    if (path.kind !== 'walk') continue;
    const points = path.points.map((p, i): ShoreWalkPoint => {
      const node = i === 0 ? path.from : i === path.points.length - 1 ? path.to : path.id + '/' + i;
      // Only a surveyed landing on an actual sidewalk shares the city's planar node.
      if (node === 'city-sidewalk') {
        const onSidewalk = cityLinks.some(l => l.kind === 'sidewalk' && dist(p, project(p, l.a, l.b)) < 0.0001);
        if (onSidewalk) return p;
      }
      return { ...p, shoreNode: node };
    });
    const kind = crossings.has(path.id) ? 'crossing' : 'foot';
    for (let i = 1; i < points.length; i++) {
      links.push({ a: points[i - 1], b: points[i], kind, blockId: -1, shorePathId: path.id });
    }
  }
  return links;
}

/** Resolve a requested position to one walking surface. Intersecting decks can share x,z.
 * A 2D click uses the closest centreline with ties in plan order. A height selects the deck. */
export function shoreWalkAnchor(
  at: WalkPoint, links: ShoreWalkLink[], tolerance = 0.0001,
) {
  let nearest: { link: ShoreWalkLink; point: ShoreWalkPoint } | undefined;
  let least = Infinity;
  for (const link of links) {
    const { a, b } = link;
    const p = project(at, a, b);
    const offset = dist(at, p);
    if (offset > tolerance || offset >= least) continue;
    const length = dist(a, b);
    if (!length) continue;
    const t = dist(p, a) / length;
    const y = a.y + (b.y - a.y) * t;
    if (at.y !== undefined && Math.abs(y - at.y) > 0.001) continue;
    let point: ShoreWalkPoint;
    if (dist(p, a) < 0.00001) point = a;
    else if (dist(p, b) < 0.00001) point = b;
    else point = { ...p, y, shoreNode: link.shorePathId + '@' + Math.round(p.x * 1e5) + ',' + Math.round(p.z * 1e5) };
    if (at.shoreNode !== undefined && at.shoreNode !== point.shoreNode) continue;
    nearest = { link, point };
    least = offset;
  }
  return nearest;
}
