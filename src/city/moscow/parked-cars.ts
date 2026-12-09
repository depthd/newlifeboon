import { courtProfile } from './court-profile.ts';
import { LOGAN } from '../../car/passport.ts';
import { зерно } from '../plan.ts';
import type { Link } from './access.ts';
import type { DetailedBuilding } from './buildings-detail.ts';
import { conflict, shape, parkingPavementRise, type ParkingCourt } from './courtyard.ts';
import { dist, inside, mix, rect, type P } from './geometry.ts';
import type { Fabric, HousingClass, LandUse } from './land-use.ts';
import { terrainSampler, type Site } from './terrain.ts';

export const parkedModels = {
  sedan: { length: LOGAN.length, width: LOGAN.width, height: LOGAN.height, wheelbase: LOGAN.wheelbase, track: LOGAN.trackFront, tyre: 0.30 },
  hatch: { length: 3.94, width: 1.71, height: 1.48, wheelbase: 2.49, track: 1.45, tyre: 0.29 },
  wagon: { length: 4.65, width: 1.79, height: 1.52, wheelbase: 2.70, track: 1.52, tyre: 0.31 },
  crossover: { length: 4.44, width: 1.84, height: 1.69, wheelbase: 2.66, track: 1.56, tyre: 0.35 },
};
export type ParkedModel = keyof typeof parkedModels;
export interface ParkedCar {
  at: P;
  heading: number;
  model: ParkedModel;
  paint: string;
  lot: number;
  space: number;
  groundY: number;
  forwardGrade: number;
  rightGrade: number;
}
export function carOutline(car: Pick<ParkedCar, 'at' | 'heading' | 'model'>) {
  const m = parkedModels[car.model];
  return rect(car.at, car.heading, m.length, m.width + 0.16); // includes the mirrors
}
type ParkingPlan = {
  seed: number;
  site: Site;
  blocks: { fabric: Fabric; use: LandUse; housingClass: HousingClass }[];
  parking: (ParkingCourt & { blockId: number })[];
  links: Link[];
  gates: { a: P; b: P }[];
  cycling: { paths: { a: P; b: P; widthM: number }[] };
  buildings: (Pick<DetailedBuilding, 'entrances' | 'era'> & { blockId: number })[];
};
// Greys and neutral paint dominate; the smaller group gives occasional colour to a row.
const paints = ['#dcdad4','#b8bdc0','#a2a4a4','#686e70','#454b50','#30343a','#273749','#f1eee3',
  '#8b9094','#d2d3d0','#506678','#404644','#823f3e','#496779','#776753','#42564e'];

export function placeParkedCars(plan: ParkingPlan, fixedOutlines: readonly P[][] = []): ParkedCar[] {
  const cars: ParkedCar[] = [], ground = terrainSampler(plan.site);
  const parkedBounds: ReturnType<typeof shape>[] = [];
  const doors = plan.blocks.map(() => [] as { at: P; era: DetailedBuilding['era'] }[]);
  for (const building of plan.buildings) {
    for (const door of building.entrances) doors[building.blockId].push({at:door.at, era:building.era});
  }
  const eraBias = { pre1917:-0.07, '1917-1955':-0.03, '1956-1970':0.06, '1971-1991':0.04, post1991:-0.04 };
  const pad = { drive: 2.65, foot: 1.05, sidewalk: 1.6, crossing: 2.4 };
  const reserved = [
    ...fixedOutlines.map(poly => shape(poly, 0.06)),
    ...plan.cycling.paths.map(p => shape([p.a,p.b], p.widthM / 2 + 0.25)),
    ...plan.gates.map(g => shape([g.a,g.b], 1.4)),
    ...plan.buildings.flatMap(b => b.entrances.map(e => shape([e.at], 4))),
  ];
  const standard=reserved.concat(plan.links.map(l=>shape([l.a,l.b],
    l.kind === 'drive' && l.widthM !== undefined ? l.widthM / 2 + 0.20 : pad[l.kind])));
  const surveyed=reserved.concat(plan.links.map(l=>shape([l.a,l.b],
    l.kind==='drive' ? LOGAN.width/2+.38 : pad[l.kind])));
  for (const [lotIndex, lot] of plan.parking.entries()) {
    const block = plan.blocks[lot.blockId], n = lot.spaces.length;
    if (!n || (!lot.kerbside && n === 1 && lot.layout !== 'parallel' && !lot.sourceBayId)) continue;
    const anchor = lot.spaces[0].at;
    let nearest = Infinity, eraAdjustment = 0;
    for (const door of doors[lot.blockId]) {
      const distance = (door.at.x-anchor.x)**2 + (door.at.z-anchor.z)**2;
      if (distance < nearest) {
        nearest = distance;
        eraAdjustment = eraBias[door.era];
      }
    }
    const random = зерно(plan.seed ^ Math.imul(Math.round(anchor.x * 10), 73856093) ^ Math.imul(Math.round(anchor.z * 10), 19349663));
    const rate = { center: 0.62, micro: 0.76, estate: 0.52 }[block.fabric]
      + (block.use === 'employment' ? 0.12 : block.use === 'education' ? -0.18 : 0)
      + eraAdjustment + (random() - 0.5) * 0.40;
    // A one-car parallel bay serves the neighbouring drive. It may be occupied
    // even though a conventional parking row always keeps a vacant stall.
    const kerbRate = courtProfile(block.fabric,block.use).occupied;
    const count = lot.kerbside && !lot.visitor ? Math.min(n,Math.max(1,Math.round(n*(kerbRate+(random()-.5)*.16)))) : n === 1 ? Number(random() < rate) : Math.min(n - 1, Math.max(0, Math.round(n * rate)));
    const order = lot.spaces.map((_, i) => ({ i, key: random() })).sort((a,b) => a.key - b.key);
    const bounds = shape(lot.spaces.flatMap(s => s.poly), 1);
    const nearLot = (b: ReturnType<typeof shape>) =>
      b.x0 <= bounds.x1 && b.x1 >= bounds.x0 && b.z0 <= bounds.z1 && b.z1 >= bounds.z0;
    const nearby = (lot.sourceBayId ? surveyed : standard).filter(nearLot).concat(parkedBounds.filter(nearLot));
    let filled = 0;
    for (const { i } of (lot.kerbside ? order : order.slice(0, count))) {
      if (filled >= count) break;
      const space = lot.spaces[i];
      const pick = random();
      const model: ParkedModel = pick < (block.fabric === 'micro' ? 0.43 : 0.33) ? 'sedan'
        : pick > (block.housingClass === 'premium' || block.housingClass === 'business' ? 0.65 : 0.81) ? 'crossover'
        : pick < 0.60 ? 'hatch' : 'wagon';
      const m = parkedModels[model];
      const parallel = lot.layout === 'parallel';
      const heading = space.headingRad + (!parallel && random() < 0.43 ? Math.PI : 0) + (random() - 0.5) * (parallel ? 0.018 : 0.046);
      const ux = Math.cos(heading), uz = Math.sin(heading);
      const along = (random() - 0.5) * 0.30, across = (random() - 0.5) * 0.16;
      const at = { x:space.at.x + ux * along - uz * across, z:space.at.z + uz * along + ux * across };
      if (parallel) {
        const curb = mix(space.poly[2], space.poly[3], 0.5);
        const halfBay = dist(curb, space.at);
        const yaw = heading - space.headingRad;
        const halfCar = 0.5 * ((m.width + 0.16) * Math.abs(Math.cos(yaw)) + m.length * Math.abs(Math.sin(yaw)));
        const fromCurb = halfCar + 0.09 + random() * 0.07;
        const centre = mix(curb, space.at, fromCurb / halfBay);
        at.x = centre.x + Math.cos(space.headingRad) * along;
        at.z = centre.z + Math.sin(space.headingRad) * along;
      }
      const outline = carOutline({ at, heading, model });
      const hull = shape(outline, 0.12);
      if (!outline.every(p => inside(p, space.poly)) || nearby.some(b => conflict(hull, b))) continue;
      function support(axle: number, side: number) {
        const f = axle * m.wheelbase / 2, r = side * m.track / 2;
        return ground(at.x + ux*f - uz*r, at.z + uz*f + ux*r) + parkingPavementRise;
      }
      const fl = support(1,-1), fr = support(1,1), rl = support(-1,-1), rr = support(-1,1);
      const forwardGrade = (fl+fr-rl-rr) / (2*m.wheelbase), rightGrade = (fr+rr-fl-rl) / (2*m.track);
      if (Math.hypot(forwardGrade,rightGrade) > 0.13 || Math.abs(fl+rr-fr-rl)/4 > 0.025) continue;
      filled++;
      parkedBounds.push(hull);
      nearby.push(hull);
      cars.push({ at, heading, model, lot:lotIndex, space:i, groundY:(fl+fr+rl+rr)/4,
        forwardGrade, rightGrade, paint:paints[Math.floor(random()*paints.length)] });
    }
  }
  return cars;
}
