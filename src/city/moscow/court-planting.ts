import { openCrownOffset } from '../../растения/дерево.ts';
import { inside as within } from '../../surface/clip.ts';
import { зерно } from '../plan.ts';
import { edgeIndex, type CourtFloor } from './court-floor.ts';
import { dist, inside, mix, project, type P } from './geometry.ts';
import type { CourtyardShrub, PlantSpread } from './courtyard.ts';
import type { DistrictLayout } from './district.ts';
import type { Fabric } from './land-use.ts';

export interface Underplant {
  kind: 'hosta' | 'sedge' | 'spires' | 'roots' | 'mulch';
  at: P;
  radius: number;
  height: number;
  angle: number;
}

// Both front-garden outlines start with the edge along the house. The longer
// outline has clipped outer corners. Keep the whole ellipse inside every edge.
function fitBed(poly: P[], at: P, spread: PlantSpread) {
  const x = Math.cos(spread.heading), z = Math.sin(spread.heading);
  let scale = 1;
  for (const [i, a] of poly.entries()) {
    const b = poly[(i + 1) % poly.length], length = dist(a, b);
    if (!length) continue;
    const nx = (a.z - b.z) / length, nz = (b.x - a.x) / length;
    const room = Math.abs((at.x - a.x) * nx + (at.z - a.z) * nz);
    const reach = Math.hypot((nx * x + nz * z) * spread.along, (nz * x - nx * z) * spread.across);
    scale = Math.min(scale, Math.max(0, room - 0.06) / reach);
  }
  return { heading: spread.heading, along: spread.along * scale, across: spread.across * scale };
}

function bedPoint(poly: P[], u: number, v: number) {
  const [a, b] = poly, c = poly[poly.length === 4 ? 2 : 3], d = poly[poly.length === 4 ? 3 : 4];
  return mix(mix(a, b, u), mix(d, c, u), v);
}

export function frontageShrubs(poly: P[], fabric: Fabric, door: P, seed: number): CourtyardShrub[] {
  const rng = зерно(seed), [a, b] = poly, length = dist(a, b);
  const farEnd = dist(a, door) < dist(b, door) ? 1 : 0;
  const modern = fabric === 'estate', heading = Math.atan2(b.z - a.z, b.x - a.x);
  // One side of a tended bed can be entirely herbaceous. Keep the window
  // frontage and the end nearest the entrance low; put old canes out in the bed.
  if (!modern && rng() < 0.17) return [];
  const count = modern ? Math.max(2, Math.round(length / 1.65))
    : Math.min(7, Math.max(2, Math.round(length * (0.46 + rng() * 0.19))));
  const result: CourtyardShrub[] = [];
  const first = Math.min(0.35, (0.86 + rng() * 0.28) / length);
  const last = 1 - Math.min(0.39, (0.64 + rng() * (modern ? 0.38 : 0.77)) / length);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const station = first + (last - first) * (t + (i && i < count - 1 ? (rng() - 0.5) * 0.42 / count : 0));
    const u = farEnd ? 1 - station : station;
    const tall = !modern && i === 0;
    const at = bedPoint(poly, u, tall ? 0.52 + 0.11 * rng() : 0.31 + 0.21 * rng());
    const heightM = tall ? 1.39 + rng() * 0.58 : modern ? 0.48 + rng() * 0.27 : 0.66 + rng() * 0.35;
    const spread = fitBed(poly, at, {
      heading: heading + (rng() - 0.5) * 0.30,
      along: (modern ? 1.26 : tall ? 1.59 : 1.09) * (0.92 + rng() * 0.19),
      across: modern ? 0.72 : 0.87,
    });
    if (spread.across > 0.23) result.push({ at, heightM, lilac: tall, spread });
  }
  return result;
}

const seedAt = (p: P, seed: number) =>
  (seed ^ Math.imul(Math.round(p.x * 17), 73856093) ^ Math.imul(Math.round(p.z * 17), 19349663)) >>> 0;

type Segment = { a: P; b: P };
function nearest(p: P, segments: Segment[], limit: number) {
  let gap = limit, point: P | undefined, segment: Segment | undefined;
  for (const s of segments) {
    if (p.x < Math.min(s.a.x, s.b.x) - gap || p.x > Math.max(s.a.x, s.b.x) + gap ||
        p.z < Math.min(s.a.z, s.b.z) - gap || p.z > Math.max(s.a.z, s.b.z) + gap) continue;
    const q = project(p, s.a, s.b), d = dist(p, q);
    if (d < gap) { gap = d; point = q; segment = s; }
  }
  return { gap, point, segment };
}

export function courtPlanting(plan: DistrictLayout, floors: CourtFloor[]) {
  const underplants: Underplant[] = [];
  const rejectedTrees = new Set<typeof plan.trees[number]>(), rejectedShrubs = new Set<typeof plan.shrubs[number]>();
  for (const f of floors) {
    const id = f.blockId, fabric = plan.blocks[id].fabric, modern = fabric === 'estate';
    const hard = [...f.road, ...f.walk];
    const onRoad = within(f.road), onWalk = within(f.walk), onSoil = within(f.soft);
    const hardEdge = edgeIndex(hard), soilEdge = edgeIndex(f.soft);
    const houses = plan.buildings.filter(b => b.blockId === id);
    const walls = houses.flatMap(h => h.sections?.length ? h.sections.map(s => s.poly) : [h.poly]);
    const wallEdge = edgeIndex(walls), inBuilding = within(walls);
    const drives = plan.links.filter(l => l.blockId === id && l.kind === 'drive');
    const fronts = plan.frontages[id].gardens;
    const seed = plan.seed ^ Math.imul(id + 1, 0x45d9f3b);
    const paved = (p: P) => onRoad(p.x, p.z) || onWalk(p.x, p.z);
    const groundPlant = (kind: Underplant['kind'], at: P, radius: number, height: number, angle: number) => {
      if (!onSoil(at.x, at.z)) return;
      const r = Math.min(radius, soilEdge(at, radius + 0.1) - 0.09);
      if (r >= 0.21) underplants.push({ kind, at, radius: r, height: height * r / radius, angle });
    };
    for (const bed of fronts) {
      // Paths inserted after the frontage was planned can take the tip of a
      // bed. Protect the whole woody crown wherever that happens.
      bed.shrubs = bed.shrubs.filter(bush => {
        if (paved(bush.at)) return false;
        const spread = bush.spread;
        if (!spread) return true;
        const factor = Math.min(1, (hardEdge(bush.at, spread.along + 0.1) - 0.08) / spread.along);
        spread.along *= factor; spread.across *= factor;
        if (wallEdge(bush.at, 3) - spread.across < 0.50) bush.heightM = Math.min(bush.heightM, modern ? 0.65 : 0.86);
        return spread.across > 0.20;
      });
      const rng = зерно(seedAt(bed.poly[0], bed.seed));
      const length = dist(bed.poly[0], bed.poly[1]);
      // A repeated ribbon of grasses in new housing, distinct pockets of shade
      // leaves, perennials and exposed earth in neighbours' front gardens.
      const runs = modern ? 2 : 2 + Math.floor(rng() * 2);
      for (let run = 0; run < runs; run++) {
        const kind = modern ? (run ? 'sedge' : 'spires') : rng() < 0.68 ? 'hosta' : 'spires';
        const start = (run + rng() * 0.18) / runs, span = (0.61 + rng() * 0.22) / runs;
        const count = Math.max(2, Math.ceil(length * span / 0.42));
        for (let i = 0; i < count; i++) {
          const u = start + span * (i + rng() * 0.55) / count;
          const at = bedPoint(bed.poly, u, 0.44 + rng() * 0.37);
          const radius = 0.45 + rng() * (modern ? 0.24 : 0.34);
          const r = Math.min(fitBed(bed.poly, at, { along: radius, across: radius, heading: 0 }).along,
            hardEdge(at, radius + 0.08) - 0.07);
          if (r < 0.19 || paved(at)) continue;
          underplants.push({ at, kind, radius: r,
            height: Math.min(radius * 1.2, r * (kind === 'hosta' ? 1.14 : 1.70)), angle: rng() * Math.PI * 2 });
        }
      }
    }

    const trees = plan.trees.filter(t => t.blockId === id && !t.survey);
    for (const tree of trees) {
      const p = tree.at, rng = зерно(seedAt(p, seed)), gap = hardEdge(p, 14), wall = wallEdge(p, 15);
      // Earlier layout stages predate final parking aprons and footways.
      // Test a rooted footprint, including the square trunk collision corners.
      const root = Math.max(0.35, tree.crownM * 0.055);
      if (paved(p) || inBuilding(p.x, p.z) || gap < root || wall < root) { rejectedTrees.add(tree); continue; }
      const cohort = Math.sin(p.x * 0.069 + 1.75 * Math.cos(p.z * 0.071) + (seed % 29));
      const young = modern ? cohort < 0.78 : cohort < -0.78 && tree.heightM < 10;
      const age = young ? 0.72 + rng() * 0.17 : 1.03 + rng() * (modern ? 0.12 : 0.26);
      tree.heightM *= age;
      let radius = tree.crownM * age * (young ? 0.48 : 0.57);
      const drive = nearest(p, drives, radius * 1.7 + 6);
      const lifted = tree.species !== 'rowan' && !young && tree.heightM >= 11.6 &&
        !!drive.point && gap < radius * 1.64 && drive.gap < radius * 1.64 + 3;
      if (lifted) {
        tree.heightM = 14.0 + (tree.heightM - 11.6) * 0.65;
        radius *= 1.28;
      }
      const heading = lifted ? Math.atan2(drive.point!.z - p.z, drive.point!.x - p.x) : rng() * Math.PI * 2;
      if (!lifted) radius = Math.min(radius, gap - 0.15);
      // The directional template fits a disc offset towards the drive. Use the
      // wall next to that actual disc, including return walls and estate wings.
      if (lifted && wall < radius * (1 + openCrownOffset) + 0.3) {
        while (radius > 0.30) {
          const centre = { x: p.x + openCrownOffset * radius * Math.cos(heading), z: p.z + openCrownOffset * radius * Math.sin(heading) };
          if (wallEdge(centre, radius + 0.28) >= radius + 0.22) break;
          radius *= 0.82;
        }
      } else radius = Math.min(radius, wall - 0.22);
      // The collision trunk is a square with side 6% of the final diameter.
      // Even a wide, raised crown must leave all four corners off the paving.
      radius = Math.min(radius, Math.min(gap, wall) / (Math.SQRT2 * 0.06));
      if (radius < 0.35) { rejectedTrees.add(tree); continue; }
      tree.crownHeading = lifted ? heading : undefined;
      tree.crownM = radius * 2;
      tree.spread = { heading, along: radius, across: radius * (0.80 + 0.18 * rng()) };
      if (!lifted) tree.heightM = Math.min(tree.heightM, 3.2 + 3.6 * radius);
      if (!onSoil(p.x, p.z)) continue;
      if (young || (tree.heightM >= 8 && rng() < 0.72)) {
        const collar = young ? 0.54 + 0.25 * rng() : Math.min(1.46, 0.34 + 0.065 * tree.heightM);
        groundPlant(young ? 'mulch' : 'roots', p, collar, young ? 0.024 : 0.12 + radius * 0.019, rng() * 6.283);
      }
      if (tree.streetRow || young || rng() > (modern ? 0.14 : 0.35)) continue;
      // The best-lit sector at the dripline carries a loose crescent. Leave
      // the dark root collar and the open middle of the lawn visible.
      const angle = rng() * 6.283, kind = modern ? 'sedge' : 'hosta';
      const count = 3 + Math.floor(rng() * 5);
      for (let i = 0; i < count; i++) {
        const a = angle + (i / count - 0.5) * 1.55, r = radius * (0.62 + rng() * 0.31);
        groundPlant(kind, { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r },
          0.34 + rng() * 0.36, 0.24 + rng() * 0.26, a + rng());
      }
    }

    const wallSegments = walls.flatMap(ring => ring.map((a, i) => ({ a, b: ring[(i + 1) % ring.length] })));
    const shrubs = plan.shrubs.filter(s => s.blockId === id);
    // A blank, short return on an old slab can shelter taller lilac canes.
    // On glazed estate returns only the herb layer turns the corner. Use
    // real walls and door positions, and keep each group on the same soil island.
    for (const house of houses) {
      if (house.kind !== 'house' || house.poly.length !== 4) continue;
      const rng = зерно(seedAt(house.poly[0], seed));
      if (rng() > (modern ? 0.28 : 0.46)) continue;
      const sides = house.poly.map((a, i) => ({ a, b: house.poly[(i + 1) % house.poly.length], i }));
      const longest = Math.max(...sides.map(s => dist(s.a, s.b)));
      const returns = sides.filter(s => dist(s.a, s.b) < 0.54 * longest && !house.entrances.some(e => e.edgeIndex === s.i));
      if (!returns.length) continue;
      const { a, b } = returns[Math.floor(rng() * returns.length)], length = dist(a, b);
      const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length, yaw = Math.atan2(uz, ux);
      const c = mix(a, b, rng() < 0.5 ? 0.23 : 0.77);
      const side = inside({ x: c.x - uz * 0.1, z: c.z + ux * 0.1 }, house.poly) ? -1 : 1;
      const point = (u: number, v: number) => ({ x: c.x + ux*u - side*uz*v, z: c.z + uz*u + side*ux*v });
      const p = point(0, 1.85);
      if (!onSoil(p.x, p.z) || soilEdge(p, 1.55) < 1.3 || house.entrances.some(e => dist(e.at, p) < 3.6)
          || trees.some(t => dist(t.at, p) < 1.9) || shrubs.some(s => dist(s.at, p) < 1.55)) continue;
      const blind = !modern && house.floors >= 5 && (house.era === '1956-1970' || house.era === '1971-1991');
      if (blind) plan.shrubs.push({ at:p, blockId:id, heightM:1.55 + rng() * 0.48, lilac:true,
        spread:{ heading:yaw, along:1.19, across:0.87 } });
      for (let k = 0; k < 6; k++) groundPlant(modern ? 'sedge' : 'hosta',
        point((k - 2.7 + rng() * 0.55) * 0.56, 1.43 + rng() * 1.27),
        0.48 + 0.21 * rng(), 0.39 + 0.25 * rng(), yaw + rng() * 2);
    }
    for (const shrub of shrubs) {
      const p = shrub.at, gap = hardEdge(p, 2.8), rng = зерно(seedAt(p, seed));
      if (paved(p) || inBuilding(p.x, p.z) || gap < 0.25) { rejectedShrubs.add(shrub); continue; }
      const wall = nearest(p, wallSegments, 5);
      const corner = wall.segment && wall.point && Math.min(dist(wall.point, wall.segment.a), dist(wall.point, wall.segment.b)) < 1.9;
      const group = 0.5 + 0.5 * Math.sin(p.x * 0.43 + 2.2 * Math.sin(p.z * 0.26) + seed % 19);
      shrub.heightM *= modern ? 0.58 + 0.26 * group : 0.72 + group * 0.56;
      if (corner && !modern) shrub.heightM = Math.min(2.2, shrub.heightM + 0.5);
      if (wall.gap < 2.35 && !corner) shrub.heightM = Math.min(shrub.heightM, modern ? 0.68 : 0.87);
      const edge = wall.segment ?? nearest(p, drives, 10).segment;
      const heading = edge ? Math.atan2(edge.b.z - edge.a.z, edge.b.x - edge.a.x) : rng() * 6.283;
      const radius = Math.min(gap - 0.12, wall.gap - 0.16, 0.72 + group * (modern ? 0.70 : 0.86));
      if (radius < 0.20) { rejectedShrubs.add(shrub); continue; }
      shrub.spread = { along: radius, across: radius * (0.60 + 0.24 * rng()), heading: heading + (rng() - 0.5) * 0.43 };
      // Extend the toe of a shrub group on the planted side of a walk.
      // Keep gaps between these runs and leave the open lawn short.
      if (rng() < (modern ? 0.15 : 0.21) && soilEdge(p, 4) < 3.8) {
        const axis = shrub.spread.heading, cos = Math.cos(axis), sin = Math.sin(axis);
        const side = rng() < 0.5 ? 1 : -1;
        for (let k = 0; k < 4; k++) {
          const u = (k - 1.6 + rng() * 0.5) * 0.52, v = side * (0.40 + 0.36 * rng());
          groundPlant(modern ? 'sedge' : 'hosta', { x:p.x + cos*u - sin*v, z:p.z + sin*u + cos*v },
            0.41 + 0.25 * rng(), 0.32 + 0.19 * rng(), axis + rng());
        }
      }
    }
  }
  plan.trees = plan.trees.filter(t => !rejectedTrees.has(t));
  plan.shrubs = plan.shrubs.filter(s => !rejectedShrubs.has(s));
  return underplants;
}
