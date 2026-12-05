import type { District } from './district.ts';
import { dist } from './geometry.ts';
import { localSeed } from './land-use.ts';

type House = District['buildings'][number];

export function interiorTarget(b: House, entranceIndex: number, citySeed: number) {
  const door = b.entrances[entranceIndex];
  if (b.kind !== 'house' || door?.kind !== 'stairwell') return;
  const section = b.sections?.find((s) => dist(s.entry, door.at) < 0.02);
  const residential = b.entrances.filter((e) => e.kind === 'stairwell');
  const housingClass = b.housingClass ?? 'standard';
  // Estate sections carry the exterior's full storey stack. With older
  // houses the eaves bound the occupied floors below the roof.
  const firstStoreyM = { standard: 3.8, comfort: 4.2, business: 4.6, premium: 4.8 }[housingClass];
  const building = {
    ...b,
    heightM: b.eavesM,
    ...(section ? { poly: section.poly, floors: section.floors, heightM: section.height, firstStoreyM } : {}),
    doors: section ? [section.entry] : residential.map((e) => e.at),
  };
  return {
    building,
    housingClass,
    doorIndex: section ? 0 : residential.indexOf(door),
    entranceNumber: residential.indexOf(door) + 1,
    seed: localSeed(b.id + '/' + entranceIndex, citySeed),
  };
}
