import type { District } from './district.ts';
import { dist } from './geometry.ts';
import { localSeed } from './land-use.ts';

type House = District['buildings'][number];

export function interiorTarget(b: House, entranceIndex: number, citySeed: number) {
  const door = b.entrances[entranceIndex];
  if (b.kind !== 'house' || door?.kind !== 'stairwell') return;
  const section = b.sections?.find((s) => dist(s.entry, door.at) < 0.02);
  const residential = b.entrances.filter((e) => e.kind === 'stairwell');
  const building = {
    ...b,
    era:
      b.era === 'post1991' ? 'modern' : b.era === '1956-1970' || b.era === '1971-1991' ? 'panel' : 'historic',
    ...(section ? { poly: section.poly, floors: section.floors, heightM: section.height } : {}),
    doors: section ? [section.entry] : residential.map((e) => e.at),
  };
  return {
    building,
    housingClass: b.housingClass ?? ('standard' as const),
    doorIndex: section ? 0 : residential.indexOf(door),
    entranceNumber: residential.indexOf(door) + 1,
    seed: localSeed(b.id + '/' + entranceIndex, citySeed),
  };
}
