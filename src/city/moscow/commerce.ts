import { dist, inside, type P } from './geometry.ts';
import { localSeed, type streetBusiness } from './land-use.ts';
import type { Entrance } from './buildings-detail.ts';

type Shop = ReturnType<typeof streetBusiness>;
interface StreetBuilding {
  id: string;
  poly: P[];
  baseM: number;
  heightM: number;
  floors: number;
  storefront?: Shop;
  sections?: { poly: P[]; storefront?: Shop }[];
  entrances: Entrance[];
}

export interface Venue {
  id: string;
  buildingId: string;
  doorIndex: number;
  linkIndex: number;
  name: string;
  kind: Shop['kind'];
  origin: P;
  inward: P;
  left: number;
  right: number;
  depth: number;
  height: number;
  base: number;
  seed: number;
}

export function venuePoint(origin: P, inward: P, x: number, z: number): P {
  return { x: origin.x + inward.z * x + inward.x * z, z: origin.z - inward.x * x + inward.z * z };
}

// Find a sales floor immediately behind its own entrance. Check all polygon edges,
// including re-entrant corners which a test of the four room corners could miss.
function fits(poly: P[], left: number, right: number, depth: number) {
  const front = 0.18;
  if (![left, right].every((x) => [front, depth].every((z) => inside({ x, z }, poly)))) return false;
  return !poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length];
    let begin = 0,
      end = 1;
    for (const [v, delta, lo, hi] of [
      [a.x, b.x - a.x, left, right],
      [a.z, b.z - a.z, front, depth],
    ]) {
      if (Math.abs(delta) < 1e-8) {
        if (v <= lo || v >= hi) return false;
      } else {
        const d = (lo - v) / delta,
          e = (hi - v) / delta;
        begin = Math.max(begin, Math.min(d, e));
        end = Math.min(end, Math.max(d, e));
      }
    }
    return begin + 1e-7 < end;
  });
}

export function commercialVenues(buildings: StreetBuilding[], seed: number) {
  const venues: Venue[] = [];
  for (const b of buildings) {
    const frontages = b.sections ?? [b];
    for (const section of frontages) {
      const shop = section.storefront;
      if (!shop) continue;
      const door = b.entrances.find((e) => e.kind === 'public' && dist(shop.entrance, e.at) < 0.03);
      if (!door || door.linkIndex === null) continue;
      const inward = { x: -door.outward.x, z: -door.outward.z };
      const local = (p: P) => {
        const x = p.x - door.at.x,
          z = p.z - door.at.z;
        return { x: x * inward.z - z * inward.x, z: x * inward.x + z * inward.z };
      };
      const poly = section.poly.map(local);
      const large = shop.kind === 'market';
      let left = -0.85,
        right = 0.85,
        depth = 1.8;
      if (!fits(poly, left, right, depth)) continue;
      // Preserve the bay of the adjacent entrance on a mixed-use frontage.
      let min = large ? -16 : -6.5,
        max = -min;
      for (const e of b.entrances) {
        const p = local(e.at);
        if (e === door || Math.abs(p.z) > 0.3) continue;
        if (p.x < 0) min = Math.max(min, p.x / 2);
        else max = Math.min(max, p.x / 2);
      }
      while (left - 0.45 >= min && fits(poly, left - 0.45, right, depth)) left -= 0.45;
      while (right + 0.45 <= max && fits(poly, left, right + 0.45, depth)) right += 0.45;
      while (depth + 0.5 <= (large ? 22 : 9) && fits(poly, left, right, depth + 0.5)) depth += 0.5;
      const id = b.id + '/shop/' + door.doorIndex;
      venues.push({
        id,
        buildingId: b.id,
        doorIndex: door.doorIndex,
        linkIndex: door.linkIndex,
        name: shop.name,
        kind: shop.kind,
        origin: door.at,
        inward,
        left,
        right,
        depth,
        height: Math.min(4.3, Math.max(2.65, b.heightM / b.floors - 0.18)),
        base: b.baseM,
        seed: localSeed(id, seed),
      });
    }
  }
  return venues;
}
