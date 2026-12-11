import type { District } from './district.ts';
import { dist } from './geometry.ts';
import { localSeed } from './land-use.ts';
import { residentialInterior } from './interiors.ts';
import { apartmentId, firstOnFloor, sectionNumbers } from './apartment-numbers.ts';
import type { CommercialRoom } from './interior-profile.ts';

type House = District['buildings'][number];

type Entrance = House['entrances'][number];
const noShops: readonly CommercialRoom[] = [];

function sectionGeometry(b: House, residential: Entrance[], residentialIndex: number, shops: readonly CommercialRoom[]) {
  const door = residential[residentialIndex];
  const section = b.sections?.find((s) => dist(s.entry, door.at) < 0.02);
  const housingClass = b.housingClass ?? 'standard';
  // Estate sections carry the exterior's full storey stack. With older
  // houses the eaves bound the occupied floors below the roof.
  const firstStoreyM = { standard: 3.8, comfort: 4.2, business: 4.6, premium: 4.8 }[housingClass];
  const building = {
    ...b,
    exteriorDoorIndex: door.doorIndex,
    sectionIndex: section ? b.sections!.indexOf(section) : residentialIndex,
    shops,
    heightM: b.eavesM,
    ...(section ? { poly: section.poly, floors: section.floors, heightM: section.height, firstStoreyM } : {}),
    doors: section ? [section.entry] : residential.map((e) => e.at),
  };
  return {
    building,
    housingClass,
    doorIndex: section ? 0 : residentialIndex,
    entranceNumber: residentialIndex + 1,
  };
}

// Cache only the small directory of the visited house. The geometry planner has
// two floor layouts: street level with shops, and the repeated upper storey.
function houseDirectory(b: House, venues: readonly CommercialRoom[]) {
  const residential = b.entrances.filter(e => e.kind === 'stairwell' && e.primaryDoorIndex === undefined);
  const shops = venues.filter(s => s.buildingId === b.id);
  function resolve(index: number, first: number) {
    const target = sectionGeometry(b, residential, index, shops);
    const count = (floor: number) => residentialInterior(
      target.building, target.housingClass, () => 0.5, target.doorIndex, floor,
    ).apartments.length;
    const floors = target.building.floors;
    const numbers = sectionNumbers(first, floors, count(1), floors > 1 ? count(2) : 0);
    return { ...target, building: { ...target.building, apartmentNumbers: numbers } };
  }
  const targets: ReturnType<typeof resolve>[] = [];
  let next = 1;
  function targetFor(door: Entrance) {
    const index = residential.indexOf(door);
    while (targets.length <= index) {
      const target = resolve(targets.length, next);
      targets.push(target);
      const last = target.building.apartmentNumbers.last;
      if (last !== null) next = last + 1;
    }
    return targets[index];
  }
  return { venues, targetFor };
}

const directories = new WeakMap<House, ReturnType<typeof houseDirectory>>();

export function interiorTarget(b: House, entranceIndex: number, citySeed: number, venues: readonly CommercialRoom[] = noShops) {
  const door = b.entrances[entranceIndex];
  if (b.kind !== 'house' || door?.kind !== 'stairwell') return;
  let directory = directories.get(b);
  if (!directory || directory.venues !== venues) {
    directory = houseDirectory(b, venues);
    directories.set(b, directory);
  }
  const primary = b.entrances[door.primaryDoorIndex ?? entranceIndex];
  return { ...directory.targetFor(primary), seed: localSeed(b.id + '/' + primary.doorIndex, citySeed) };
}

/** Materialize the whole directory only for an explicit JSON download. */
export function exportApartmentNumbers(plan: District) {
  return plan.buildings.flatMap(b => b.entrances.flatMap((door, index) => {
    if (door.primaryDoorIndex !== undefined) return [];
    const target = interiorTarget(b, index, plan.seed, plan.venues);
    if (!target) return [];
    const { apartmentNumbers: range, sectionIndex, floors } = target.building;
    const apartments: { id: string; floor: number; number: number }[] = [];
    for (let floor = 1; floor <= floors; floor++) {
      const first = firstOnFloor(range, floor);
      if (first === null) break;
      const count = floor === 1 ? range.groundFloorCount : range.upperFloorCount;
      for (let i = 0; i < count; i++) {
        const id = apartmentId(b.id, index, sectionIndex, floor, apartments.length + 1);
        apartments.push({ id, floor, number: first + i });
      }
    }
    return [{ buildingId: b.id, doorIndex: index, entranceNumber: target.entranceNumber,
      sectionIndex, floors, ...range, apartments }];
  }));
}
