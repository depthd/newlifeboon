import type { District } from './district.ts';
import { dist } from './geometry.ts';
import { localSeed } from './land-use.ts';
import type { CommercialRoom } from './interior-profile.ts';

type House = District['buildings'][number];

export function interiorTarget(b: House, entranceIndex: number, citySeed: number, shops: readonly CommercialRoom[] = []) {
  const door = b.entrances[entranceIndex];
  if (b.kind !== 'house' || door?.kind !== 'stairwell') return;
  const section = b.sections?.find((s) => dist(s.entry, door.at) < 0.02);
  const residential = b.entrances.filter((e) => e.kind === 'stairwell');
  const residentialIndex = residential.indexOf(door);
  const housingClass = b.housingClass ?? 'standard';
  // Estate sections carry the exterior's full storey stack. With older
  // houses the eaves bound the occupied floors below the roof.
  const firstStoreyM = { standard: 3.8, comfort: 4.2, business: 4.6, premium: 4.8 }[housingClass];
  const building = {
    ...b,
    exteriorDoorIndex: door.doorIndex,
    sectionIndex: section ? b.sections!.indexOf(section) : residentialIndex,
    shops: shops.filter((s) => s.buildingId === b.id),
    heightM: b.eavesM,
    ...(section ? { poly: section.poly, floors: section.floors, heightM: section.height, firstStoreyM } : {}),
    doors: section ? [section.entry] : residential.map((e) => e.at),
  };
  return {
    building,
    housingClass,
    doorIndex: section ? 0 : residentialIndex,
    entranceNumber: residentialIndex + 1,
    seed: localSeed(b.id + '/' + entranceIndex, citySeed),
  };
}
