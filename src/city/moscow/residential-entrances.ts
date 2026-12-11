import type { District } from './district.ts';
import type { FacadeBuilding } from './facades-3d.ts';
import type { KirovPorch } from './kirov-yard.ts';
import { dist, project, segmentDistance, type P } from './geometry.ts';
import { localSeed } from './land-use.ts';

type House = District['buildings'][number];
type Segment = { a: P; b: P };
type Approach = Segment & { radius: number };
export interface EntranceSpace {
  walls: Segment[];
  paths: Approach[];
}
/** Centre line of a full-height return. Use the same footprint for walking and drawing. */
export type PorchWall = Segment & { width: number; level: number };

// Original structure repeats along a house. Individual stairwells accumulate replacement
// doors, hoods and coats of enamel. Preserve any separately surveyed repairs.
function porchSeries(b: House, seed: number): KirovPorch[] | undefined {
  if (b.kind !== 'house' || b.sections?.length || (b.era !== '1956-1970' && b.era !== '1971-1991')) return;
  const house = localSeed(b.id + '/porches', seed);
  const primary = b.floors <= 5 && house % 4 !== 0 ? 'folded' : 'concrete';
  const basePaint = (house >>> 8) % 3;
  const enamel = ['#65776d', '#67747a', '#7b6c61'];
  const repaint = ['#4f625b', '#515e68', '#65594e'];
  return b.doors.map((_, i) => {
    const repair = localSeed('stair/' + i, house);
    const canopy = repair % 7 === 0 ? 'glazed' : primary;
    return { canopy, enamel: (repair % 3 === 0 ? repaint : enamel)[basePaint] };
  });
}

/** Exterior section outlines stay in survey metres. Keep parent entrance indices for retail,
 * stair axes, the number on the jamb, and the walk into the interior. */
export function districtFacades(plan: District, courtHouses: ReadonlySet<string>): (FacadeBuilding & { baseM: number })[] {
  const local = plan.blocks.map((): EntranceSpace => ({ walls: [], paths: [] }));
  for (const b of plan.buildings) {
    const outlines = b.sections?.length ? b.sections.map(section => section.poly) : [b.poly];
    for (const poly of outlines)
      poly.forEach((a, i) => local[b.blockId].walls.push({ a, b: poly[(i + 1) % poly.length] }));
  }
  for (const link of plan.links) {
    const radius = (link.widthM ?? (link.kind === 'drive' ? 5.5 : link.kind === 'sidewalk' ? 2.4 : 1.45)) / 2;
    local[link.blockId]?.paths.push({ a: link.a, b: link.b, radius });
  }
  return plan.buildings.flatMap(b => {
    const yardPorches = plan.kirov?.entrances[b.id] ?? porchSeries(b, plan.seed);
    const panel = b.series === 'five-storey-panel' || b.surveyHeight?.wallMaterial === 'panel' || (!b.surveyHeight && courtHouses.has(b.id));
    const space = local[b.blockId];
    const entranceSpace = b.entrances.map(entry => {
      if (entry.kind !== 'stairwell') return;
      const near = (s: Segment, radius: number) => {
        const { x, z } = entry.at;
        if (x + radius < Math.min(s.a.x, s.b.x) || x - radius > Math.max(s.a.x, s.b.x) ||
          z + radius < Math.min(s.a.z, s.b.z) || z - radius > Math.max(s.a.z, s.b.z)) return false;
        return dist(entry.at, project(entry.at, s.a, s.b)) <= radius;
      };
      return { walls: space.walls.filter(w => near(w, 4)), paths: space.paths.filter(p => near(p, 4 + p.radius)) };
    });
    const base = { ...b, oldBrick: b.series === 'five-storey-brick', yardPorches,
      residentialPanel: !!yardPorches && b.series !== 'five-storey-brick' && panel, entranceSpace,
      streetBlock: plan.blocks[b.blockId], addressPlaque: plan.addresses.buildings[b.id]?.plaque } satisfies FacadeBuilding;
    return b.sections?.length ? b.sections.map((s, i) => ({
      ...base, id: b.id + '-' + i, parentId: b.id, poly: s.poly,
      doors: [s.entry, ...(s.frontage.door ? [s.frontage.door] : []), ...(s.streetEntry ? [s.streetEntry] : [])],
      floors: s.floors, heightM: s.height, eavesM: s.height - 0.55, storefront: s.storefront, finish: s.material,
    })) : [base];
  });
}

/** Clip neighbouring wall segments to the canopy's width. A return across a concave
 * corner can start behind the facade, so checking just the corners misses it. */
export function porchDepth(space: EntranceSpace | undefined, at: P, tangent: P, left: number, right: number, depth: number) {
  for (const w of space?.walls ?? []) {
    const station = (p: P) => (p.x - at.x) * tangent.x + (p.z - at.z) * tangent.z;
    const outward = (p: P) => (p.z - at.z) * tangent.x - (p.x - at.x) * tangent.z;
    const s = station(w.a), ds = station(w.b) - s;
    let lo = 0, hi = 1;
    if (Math.abs(ds) < 1e-8) {
      if (s < left || s > right) continue;
    } else {
      const t0 = (left - s) / ds, t1 = (right - s) / ds;
      lo = Math.max(0, Math.min(t0, t1));
      hi = Math.min(1, Math.max(t0, t1));
      if (lo > hi) continue;
    }
    const d = outward(w.a), delta = outward(w.b) - d;
    const a = d + lo * delta, b = d + hi * delta;
    if (Math.max(a, b) > 0.04) depth = Math.max(0, Math.min(depth, Math.min(a, b) - 0.025));
  }
  return depth;
}

export function clearPorchWall(wall: PorchWall, space?: EntranceSpace) {
  return !space?.paths.some(p => segmentDistance(wall.a, wall.b, p.a, p.b) < p.radius + wall.width / 2 + 0.02);
}
