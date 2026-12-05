import { зерно } from '../plan.ts';
import { area, dist, project, type P, type Street } from './geometry.ts';
import { salesFloor, type Venue } from './commerce.ts';
import { localSeed, type landUse } from './land-use.ts';
import type { DetailedBuilding, Entrance } from './buildings-detail.ts';
import type { EstateSection } from './estate.ts';
import { residentialInterior } from './interiors.ts';
import { walkingCatchment, journeyAssumptions, type TransitPortal } from './transit.ts';

const businesses = {
  grocery: 'Продукты',
  cafe: 'Кафе-пекарня',
  coffee: 'Кофейня',
  salon: 'Парикмахерская',
  atelier: 'Ателье',
  pickup: 'Пункт выдачи',
  pharmacy: 'Аптека',
  books: 'Книжный',
  boutique: 'Одежда',
  market: 'ТЦ «Городской пассаж»',
} as const;
export type ShopKind = keyof typeof businesses;
type Block = ReturnType<typeof landUse>[number];
type Shell = DetailedBuilding & { blockId: number; sections?: EstateSection[]; baseM: number };
type Shop = { name: string; kind: ShopKind; entrance: P; lit: true };
type RetailSite = {
  b: Shell;
  door: Entrance;
  section?: EstateSection;
  floor: NonNullable<ReturnType<typeof salesFloor>>;
  hall?: ReturnType<typeof salesFloor>;
  fabric: Block['fabric'];
  density: number;
  jobs: number;
  draw: number;
  hub: number;
};

const reach = (distance: number, radius: number) => Math.max(0, 1 - distance / radius);
const nearest = (at: P, points: readonly P[]) => points.reduce((m, p) => Math.min(m, dist(p, at)), Infinity);

// A commercial shell on a central street can be built before the stop entrances
// are surveyed. Final tenants below use only the completed surface portals.
export function historicRetailChance(at: P, corners: P[], stops: P[]) {
  return 0.1 + 0.32 * Math.max(reach(nearest(at, corners), 95), reach(nearest(at, stops), 150));
}

// In historic corner wings a street room can fit the facade yet cut the
// courtyard stair off from the apartments. Use the same planner as both doors.
function mixedFloor(b: Shell, door: Entrance, floor: RetailSite['floor']) {
  const doors = b.entrances.filter((e) => e !== door).map((e) => e.at);
  for (const depth of [floor.depth, 5.3, 3.3]) {
    if (depth > floor.depth) continue;
    const footprint = { ...floor, depth };
    const house = {
      ...b,
      doors,
      heightM: b.eavesM,
      shops: [{ ...footprint, buildingId: b.id, doorIndex: door.doorIndex }],
    };
    if (
      doors.every((_, i) => {
        const plan = residentialInterior(house, 'standard', () => 0.5, i, 1);
        return plan.status !== 'unavailable' && plan.apartmentCountInSection > 0;
      })
    )
      return footprint;
  }
}

export function assignRetail<B extends Shell>(
  buildings: B[],
  blocks: Block[],
  streets: Street[],
  links: Parameters<typeof walkingCatchment>[1],
  portals: TransitPortal[],
  junctions: { at: P; approaches: { streetIndex: number }[] }[],
  seed: number,
) {
  const hubs = junctions
    .filter(
      (j) => j.approaches.length >= 3 && j.approaches.some((a) => streets[a.streetIndex].kind === 'avenue'),
    )
    .map((j) => j.at);
  const metro = portals.filter((p) => p.kind === 'metro-entrance').map((p) => p.at);
  const buses = portals.filter((p) => p.kind === 'bus-stop').map((p) => p.at);
  const residential = blocks.map(() => 0);
  for (const b of buildings)
    if (b.kind === 'house') {
      residential[b.blockId] += (b.sections ?? [b]).reduce((sum, s) => sum + area(s.poly) * s.floors, 0);
    }
  const sites: RetailSite[] = [];
  for (const b of buildings) {
    if (b.kind !== 'house' && b.kind !== 'shop') continue;
    const block = blocks[b.blockId];
    const density = Math.min(1, residential[b.blockId] / (3 * area(block.poly)));
    const jobs = Math.min(1, (block.demand.jobs + 0.4 * block.demand.visits) / (area(block.poly) * 0.022));
    function consider(door: Entrance, section?: EstateSection) {
      if (door.linkIndex === null) return;
      const at = door.at,
        m = nearest(at, metro),
        j = nearest(at, hubs),
        bus = nearest(at, buses);
      const hub = Math.max(reach(m, 255), reach(j, 135) * 0.86, reach(bus, 115) * 0.74);
      const draw = зерно(localSeed(b.id + '/lease/' + door.doorIndex, seed))();
      if (b.kind !== 'shop') {
        const chance =
          (section ? 0.36 : block.fabric === 'center' ? 0.26 : 0.04) +
          0.62 * hub +
          0.22 * density +
          0.08 * jobs;
        if (draw >= chance) return;
      }
      const poly = section?.poly ?? b.poly;
      let floor = salesFloor(poly, door, b.entrances, false);
      if (floor && b.leaseDoor) floor = mixedFloor(b, door, floor);
      if (!floor || floor.depth < 3.3 || floor.right - floor.left < 3) return;
      const mallNode = m <= 220 || j <= 100 || bus <= 90;
      const hall =
        b.kind === 'shop' && mallNode && area(poly) >= 500
          ? salesFloor(poly, door, b.entrances, true)
          : undefined;
      sites.push({ b, door, section, floor, hall, fabric: block.fabric, density, jobs, hub, draw });
    }
    if (b.sections) {
      for (const s of b.sections)
        if (s.frontage.door) {
          const door = b.entrances.find((e) => dist(e.at, s.frontage.door!) < 0.02);
          if (door) consider(door, s);
        }
    } else if (b.kind === 'shop') {
      consider(b.entrances[0]);
    } else if (block.fabric === 'center') {
      const lease = b.leaseDoor;
      const door = lease && b.entrances.find((e) => dist(lease, e.at) < 0.02);
      if (door) consider(door);
    } else if (b.entrances.length >= 2) {
      // A street customer should not have to cross a residents' courtyard.
      // Compare only street walls whose doorway actually faces the road.
      const fronts = b.entrances
        .filter((e) => e.doorIndex > 0 && e.linkIndex !== null)
        .map((e) => {
          let setback = Infinity;
          for (const [i, a] of block.poly.entries()) {
            const foot = project(e.at, a, block.poly[(i + 1) % block.poly.length]);
            const distance = dist(foot, e.at);
            if ((foot.x - e.at.x) * e.outward.x + (foot.z - e.at.z) * e.outward.z >= distance * 0.65)
              setback = Math.min(setback, distance - block.widths[i]);
          }
          return { e, setback };
        })
        .sort((a, b) => a.setback - b.setback);
      if (fronts.length && fronts[0].setback <= 24) consider(fronts[0].e);
    }
  }

  // Large halls compete for a catchment. Smaller shops in the same row stay eligible.
  const programs = new Map<RetailSite, ShopKind>();
  const mallDemand = (s: RetailSite) => s.hub + 0.22 * s.jobs + 0.14 * s.density + 0.05 * s.draw;
  const halls = sites
    .filter((s) => s.hall && s.hall.right - s.hall.left >= 13 && s.hall.depth >= 11)
    .sort((a, b) => mallDemand(b) - mallDemand(a));
  const mallDoors: P[] = [];
  for (const s of halls)
    if (nearest(s.door.at, mallDoors) >= 570) {
      programs.set(s, 'market');
      mallDoors.push(s.door.at);
    }
  // Reserve a food shop for underserved housing, then let other retailers
  // compete for remaining leases. Ordering is stable across sections and blocks.
  const fiveMinuteWalk = 300 * journeyAssumptions.walkMps;
  const groceries = walkingCatchment(streets, links, fiveMinuteWalk);
  const dailyDemand = (s: RetailSite) => 0.58 * s.density + 0.26 * s.hub + 0.16 * s.draw;
  for (const s of sites.slice().sort((a, b) => dailyDemand(b) - dailyDemand(a))) {
    if (programs.has(s) || s.floor.depth < 4.6 || s.floor.right - s.floor.left < 4.8) continue;
    if (groceries.metres(s.door.at) > fiveMinuteWalk) {
      programs.set(s, 'grocery');
      groceries.add(s.door.at);
    }
  }
  const shops = new Map<Entrance, Shop>();
  const sectionShops = new Map<EstateSection, Shop>();
  const venues: Venue[] = [];
  for (const s of sites) {
    const { b, section, door, fabric, hub, density, jobs } = s;
    const id = b.id + '/shop/' + door.doorIndex;
    const random = зерно(localSeed(id + '/tenant', seed));
    const weights = {
      grocery: fabric === 'micro' ? 5 : 1 + density,
      pharmacy: 1.2 + density,
      pickup: fabric === 'estate' ? 3.8 : 0.7 + density,
      atelier: 0.65 + density,
      salon: 0.75 + density,
      cafe: 0.5 + 2.4 * jobs + 1.8 * hub,
      coffee: 0.4 + 2.5 * hub + (fabric === 'center' ? 1.9 : 0),
      boutique: (fabric === 'center' ? 2 : 0.35) + hub,
      books: 0.4 + 0.8 * jobs,
    };
    if (s.floor.depth < 4.6 || s.floor.right - s.floor.left < 4.8) {
      // Counter service, shelves and workshop benches fit a narrow lease.
      // Cafe seating and apparel fitting rooms need the full-size layout.
      weights.cafe = weights.coffee = weights.boutique = 0;
    }
    let kind = programs.get(s);
    if (!kind) {
      let ticket = random() * Object.values(weights).reduce((a, b) => a + b, 0);
      for (const [k, w] of Object.entries(weights)) {
        ticket -= w;
        if (ticket < 0) {
          kind = k as keyof typeof weights;
          break;
        }
      }
    }
    const program = kind ?? 'books';
    const name = businesses[program];
    const shop: Shop = { name, kind: program, entrance: door.at, lit: true };
    shops.set(door, shop);
    if (section) sectionShops.set(section, shop);
    venues.push({
      ...((program === 'market' && s.hall) || s.floor),
      id,
      name,
      kind: program,
      buildingId: b.id,
      doorIndex: door.doorIndex,
      linkIndex: door.linkIndex!,
      base: b.baseM,
      height: Math.min(
        4.3,
        Math.max(2.65, (section?.height ?? b.heightM) / (section?.floors ?? b.floors) - 0.18),
      ),
      seed: localSeed(id, seed),
    });
  }
  return {
    venues,
    buildings: buildings.map(({ sections: plans, entrances: doors, ...building }) => {
      const sections = plans?.map((s) => {
        const storefront = sectionShops.get(s);
        const use = storefront
          ? ['pickup', 'atelier', 'salon'].includes(storefront.kind)
            ? ('service' as const)
            : ('shop' as const)
          : s.frontage.door
            ? ('ancillary' as const)
            : ('residential' as const);
        return { ...s, frontage: { ...s.frontage, use }, storefront };
      });
      const entrances = doors.map((e) => {
        if (shops.has(e)) return { ...e, kind: 'public' as const, widthM: 1.8 };
        const vacantFront =
          (building.leaseDoor && dist(building.leaseDoor, e.at) < 0.02) ||
          (building.kind === 'shop' && e.kind === 'public');
        if (vacantFront || plans?.some((s) => s.frontage.door && dist(e.at, s.frontage.door) < 0.02))
          return { ...e, kind: 'secondary' as const };
        return e;
      });
      return { ...building, sections, entrances, storefront: doors.map((e) => shops.get(e)).find(Boolean) };
    }),
  };
}
