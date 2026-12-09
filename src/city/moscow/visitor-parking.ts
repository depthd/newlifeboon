import { anchorSidewalk, type Link } from './access.ts';
import { shape, conflict, type ParkingCourt } from './courtyard.ts';
import {
  area,
  dist,
  inside,
  inset,
  project,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Yard,
} from './geometry.ts';

// A car-free estate still has an arrival side. Fit small, street-connected
// visitor courts in the outer setback. A car can enter, manoeuvre and leave
// without sharing the protected path from the pavilion to the play court.
export function visitorParking(
  block: Block,
  houses: Building[],
  yards: Yard[],
  links: Link[],
  allowed: (q: P) => boolean,
  stops: P[],
) {
  const lots: ParkingCourt[] = [];
  if (links.some((l) => l.kind === 'drive') || !houses.length) return lots;
  const land = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w)),
  );
  const obstacles = [
    ...houses.map((b) => shape(b.poly, 1.1)),
    ...yards.map((y) => shape(y.poly, 0.7)),
    ...houses.flatMap((b) => b.doors.map((p) => shape([p], 3))),
    ...stops.map((p) => shape([p], 8)),
    ...links.filter((l) => l.kind === 'foot').map((l) => shape([l.a, l.b], (l.widthM ?? 1.45) / 2 + 0.32)),
  ];
  const goal = Math.min(56, Math.max(8, Math.round(area(land) * 0.0004)));
  let spaces = 0;
  const edges = block.poly
    .map((p, i) => ({ i, p, width: block.widths[i] }))
    .sort((a, b) => a.width - b.width);
  for (const { i, p, width } of edges) {
    const q = block.poly[(i + 1) % block.poly.length],
      len = dist(p, q),
      ux = (q.x - p.x) / len,
      uz = (q.z - p.z) / len;
    const at = (s: number, n: number) => ({ x: p.x + ux * s - uz * n, z: p.z + uz * s + ux * n });
    const walk = sidewalkWidth(width),
      inner = width + walk,
      spine = inner + 3.45;
    for (let start = 17; start < len - 20 && spaces < goal; start += 5.4) {
      for (const count of [8, 6, 4, 3]) {
        const end = start + 7.6 + count * 2.7;
        if (end > len - 13) continue;
        const outline = [
          at(start - 2.45, inner + 0.18),
          at(end + 2.45, inner + 0.18),
          at(end + 2.45, spine + 2.6),
          at(end - 3.5, spine + 2.6),
          at(end - 3.5, spine + 8.45),
          at(start + 3.5, spine + 8.45),
          at(start + 3.5, spine + 2.6),
          at(start - 2.45, spine + 2.6),
        ];
        if (
          !outline.every((p) => inside(p, land)) ||
          obstacles.some((o) => conflict(shape(outline, 0.05), o))
        )
          continue;
        const stations = [start, end],
          gates = stations.map((s) => at(s, 0)),
          walks = stations.map((s) => at(s, width + walk / 2));
        if (
          !gates.every(allowed) ||
          walks.some(
            (p) => !links.some((l) => l.kind === 'sidewalk' && dist(p, project(p, l.a, l.b)) < 0.001),
          )
        )
          continue;
        const parts = (a: P, b: P) => {
          const index = links.length;
          links.push({ a, b, kind: 'drive', widthM: 4.8 });
          return index;
        };
        for (const [j, s] of stations.entries()) {
          anchorSidewalk(walks[j], links);
          parts(gates[j], walks[j]);
          parts(walks[j], at(s, spine - 1.6));
          parts(at(s, spine - 1.6), at(s + (j ? -1.6 : 1.6), spine));
        }
        const driveIndex = parts(at(start + 1.6, spine), at(end - 1.6, spine));
        const box = (lo: number, hi: number, v: number, w: number) => [
          at(lo, v),
          at(hi, v),
          at(hi, w),
          at(lo, w),
        ];
        const first = start + 3.8,
          last = first + count * 2.7,
          nose = spine + 8.04,
          back = spine + 2.72;
        const row = Array.from({ length: count }, (_, n) => ({
          poly: box(first + n * 2.7, first + (n + 1) * 2.7, back, nose),
          at: at(first + (n + 0.5) * 2.7, (back + nose) / 2),
          headingRad: Math.atan2(ux, -uz),
        }));
        const anchor = at((first + last) / 2, spine),
          apron = box(first, last, spine - 2.4, back);
        lots.push({
          kerbside: true,
          spaces: row,
          aisle: apron,
          connection: { driveIndex, at: anchor, aisleAt: anchor, poly: apron },
        });
        spaces += count;
        obstacles.push(shape(outline, 1));
        start = end + 3;
        break;
      }
    }
  }
  return lots;
}
