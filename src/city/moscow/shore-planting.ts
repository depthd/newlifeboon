import { dist, inside, project, type P, type Random } from './geometry.ts';
import type { Waterfront, WaterfrontStrip } from './waterfront.ts';

export interface ShorePlanting {
  kind: 'linden' | 'willow' | 'bench';
  at: P;
  height: number;
  radius: number;
  heading: number;
}
export function shorePlanting(shore: Waterfront, random: Random): ShorePlanting[] {
  const fixtures: ShorePlanting[] = [],
    corridors = [...shore.roads, ...shore.paths];
  const verges = shore.banks.filter((b) => b.id.startsWith('bank-0-'));
  function clear(p: P, r: number, owner: WaterfrontStrip) {
    if (
      !verges.some((b) => inside(p, b.points)) ||
      inside(p, shore.water.points) ||
      (shore.plaza && inside(p, shore.plaza.points))
    )
      return false;
    return (
      !corridors.some(
        (s) =>
          s !== owner &&
          s.points.some((b, i) => i > 0 && dist(p, project(p, s.points[i - 1], b)) < s.widthM / 2 + r + 0.35),
      ) && !shore.crossings.some((c) => dist(p, project(p, c.a, c.b)) < r + 5)
    );
  }
  for (const path of shore.paths.filter((p) => p.id.startsWith('walk-bank-'))) {
    let next = 9 + random() * 5,
      along = 0,
      ordinal = 0;
    for (let i = 1; i < path.points.length; i++) {
      const a = path.points[i - 1],
        b = path.points[i],
        d = dist(a, b);
      if (d < 0.01) continue;
      while (next < along + d) {
        const t = (next - along) / d,
          ux = (b.x - a.x) / d,
          uz = (b.z - a.z) / d;
        const nx = -uz * Math.sign(ux),
          nz = Math.abs(ux);
        const mid = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        const spot = (offset: number) => ({ x: mid.x + nx * offset, z: mid.z + nz * offset });
        const radius = 2.3 + random() * 0.85;
        for (const offset of [
          path.widthM / 2 + radius + 1.6,
          path.widthM / 2 + radius + 8.5,
          path.widthM / 2 + radius + 17,
        ]) {
          const at = spot(offset);
          if (!clear(at, radius, path)) continue;
          fixtures.push({
            kind: ordinal % 7 === 0 ? 'willow' : 'linden',
            height: 6.5 + random() * 3,
            radius,
            at,
            heading: Math.atan2(uz, ux),
          });
          break;
        }
        if (ordinal % 3 === 1) {
          const at = spot(path.widthM / 2 + 0.63);
          if (clear(at, 1.05, path))
            fixtures.push({ kind: 'bench', at, height: 0.84, radius: 0.4, heading: Math.atan2(uz, ux) });
        }
        ordinal++;
        next += 10 + random() * 4;
      }
      along += d;
    }
  }
  return fixtures;
}
