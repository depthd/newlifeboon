import type { Вид } from '../../растения/дерево.ts';
import { dist, inside, project, type P, type Random } from './geometry.ts';
import type { Waterfront, WaterfrontBank, WaterfrontPoint, WaterfrontStrip } from './waterfront.ts';

interface ShoreFixture {
  kind: 'linden' | 'willow' | 'bench';
  at: P;
  height: number;
  radius: number;
  heading: number;
}
export interface BankPlanting extends Omit<ShoreFixture, 'kind'> {
  kind: 'native';
  species: Вид;
  groundY: number;
  trunkRadius: number;
}
export type ShorePlanting = ShoreFixture | BankPlanting;

// Account for both native models of each species and their leaf tips.
const crownRadius: Record<Вид, number> = {
  берёза: 0.40, липа: 0.50, клён: 0.56, тополь: 0.26,
  рябина: 0.60, сирень: 0.72, изгородь: 0.79,
};
type Habitat = NonNullable<WaterfrontBank['habitat']>;
const forms: Record<Habitat, readonly [Вид, number, number][]> = {
  slope: [['изгородь', 1.15, 1.5], ['рябина', 4.0, 5.6], ['берёза', 6.4, 9.0]],
  shelf: [['берёза', 8, 12], ['рябина', 4.8, 7.2], ['изгородь', 1.1, 1.55]],
  ridge: [['клён', 12, 16], ['липа', 14, 18], ['берёза', 11, 15], ['липа', 13, 17], ['тополь', 18, 22]],
  back: [['липа', 11, 15], ['клён', 9.5, 13], ['тополь', 14, 18]],
};

function onFacet(s: WaterfrontBank, x: number, across: number): WaterfrontPoint {
  const [a, b, c, d] = s.points;
  const t = (x - a.x) / (b.x - a.x);
  // Match waterfrontScene's a–c diagonal and sample the supporting triangle,
  // including the slope between survey stations.
  const weights = across <= t ? [1 - t, t - across, across, 0] : [1 - across, 0, t, across - t];
  return {
    x,
    y: s.points.reduce((sum, p, i) => sum + p.y * weights[i], 0),
    z: a.z * weights[0] + b.z * weights[1] + c.z * weights[2] + d.z * weights[3],
  };
}

/** Uneven groves across the floor of the valley, with low growth on the bank
 * shoulder and taller trees above it. Keep the landings and meadows open.
 * https://scapeburo.ru/projects/naberezhnaya-filevskoy-poymy.htm
 * https://www.parkfili.ru/park_fili
 */
function farBankPlanting(shore: Waterfront, random: Random): BankPlanting[] {
  const stations = shore.quayEdge;
  if (stations.length < 2) return [];
  const width = stations[stations.length - 1].x - stations[0].x;
  const zones = new Map<number, WaterfrontBank[]>();
  for (const bank of shore.banks) {
    if (!bank.habitat) continue;
    const station = bank.points[0].x;
    const group = zones.get(station) ?? [];
    group.push(bank);
    zones.set(station, group);
  }
  const water = shore.water.points.slice(0, shore.water.points.length / 2);
  const corridors: Pick<WaterfrontStrip, 'points' | 'widthM'>[] = [
    { points: water, widthM: 0 },
    ...shore.roads,
    ...shore.paths,
  ];
  const edges = corridors.flatMap(({ points, widthM }) => points.slice(1).map((b, i) => ({
    a: points[i], b, margin: widthM / 2 + 0.8,
  })));
  const result: BankPlanting[] = [];
  const landing = shore.paths.find(p => p.id === 'walk-bridge')?.points.at(-1);
  const lookout = shore.paths.find(p => p.id === 'walk-far-bank-trail')?.points.at(-1);
  const openings = [...(landing ? [{ at: landing, radius: 12 }] : []),
    ...(lookout ? [{ at: lookout, radius: 7 }] : [])];
  const clear = (at: P, radius: number) =>
    !openings.some(g => dist(at, g.at) <= radius + g.radius) &&
    !edges.some(({ a, b, margin }) => {
      const gap = radius + margin;
      return at.x >= Math.min(a.x, b.x) - gap && at.x <= Math.max(a.x, b.x) + gap &&
        at.z >= Math.min(a.z, b.z) - gap && at.z <= Math.max(a.z, b.z) + gap &&
        dist(at, project(at, a, b)) <= gap;
    }) &&
    !result.some(p => dist(at, p.at) < (radius + p.radius) * 0.58 + 0.55);

  for (let x = stations[0].x + 29 + random() * 32; x < stations.at(-1)!.x - 26;
    x += 97 + random() * 65) {
    const span = 17 + random() * 14;
    const high = 7 + Math.floor(random() * 4), low = 3 + Math.floor(random() * 3);
    let tall = 0, shoulder = 0;
    for (let i = 0; i < (high + low) * 4 && (tall < high || shoulder < low); i++) {
      const upper = tall < high && (shoulder >= low || i % 3 !== 2);
      const u = x + (2 * random() - 1) * span;
      if (u < stations[0].x + 9 || u > stations.at(-1)!.x - 9) continue;
      const station = Math.min(stations.length - 2, Math.floor((u - stations[0].x) / width * (stations.length - 1)));
      const bank = zones.get(stations[station].x)?.filter(({ habitat }) =>
        upper ? habitat === 'ridge' || (!landing && habitat === 'back')
          : habitat === 'slope' || habitat === 'shelf');
      if (!bank?.length) continue;
      const facet = bank[Math.floor(random() * bank.length)];
      const at = onFacet(facet, u, 0.13 + 0.72 * random());
      const choices = forms[facet.habitat!];
      const [species, min, max] = choices[Math.floor(random() * choices.length)];
      const height = min + (max - min) * random(), radius = height * crownRadius[species];
      if (!clear(at, radius)) continue;
      result.push({
        kind: 'native', species, at: { x: at.x, z: at.z }, groundY: at.y,
        trunkRadius: species === 'изгородь' ? radius * 0.35 : Math.max(0.13, height * 0.018),
        height, radius, heading: random() * Math.PI * 2,
      });
      if (upper) tall++;
      else shoulder++;
    }
  }
  return result;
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
  return [...fixtures, ...farBankPlanting(shore, random)];
}
