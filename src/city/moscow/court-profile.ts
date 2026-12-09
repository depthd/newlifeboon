import type { Fabric, LandUse } from './land-use.ts';

// Design dimensions in metres. Photos distinguish the types of space; these
// numbers are game construction dimensions, not measurements of the photos.
const profiles = {
  passage: {
    walk: 1.65,
    curb: 0.12,
    lawnLip: 0.06,
    parkingPerHa: 17,
    occupied: 0.86,
    treeSpacing: 8.5,
    hedge: 0.4,
    bench: 0.68,
  },
  panel: {
    walk: 1.85,
    curb: 0.14,
    lawnLip: 0.065,
    parkingPerHa: 20,
    occupied: 0.9,
    treeSpacing: 9,
    hedge: 0.58,
    bench: 0.8,
  },
  estate: {
    walk: 2.4,
    curb: 0.12,
    lawnLip: 0.08,
    parkingPerHa: 14,
    occupied: 0.83,
    treeSpacing: 9.5,
    hedge: 0.75,
    bench: 0.88,
  },
  school: {
    walk: 2.1,
    curb: 0.12,
    lawnLip: 0.075,
    parkingPerHa: 5,
    occupied: 0.66,
    treeSpacing: 10,
    hedge: 0.68,
    bench: 0.6,
  },
  service: {
    walk: 1.7,
    curb: 0.12,
    lawnLip: 0.055,
    parkingPerHa: 15,
    occupied: 0.82,
    treeSpacing: 10.5,
    hedge: 0.35,
    bench: 0.48,
  },
};
export function courtProfile(fabric: Fabric, use: LandUse) {
  const kind =
    use === 'education'
      ? 'school'
      : use === 'employment'
        ? 'service'
        : fabric === 'center'
          ? 'passage'
          : fabric === 'estate'
            ? 'estate'
            : 'panel';
  return { kind, ...profiles[kind] } as const;
}
export type CourtProfile = ReturnType<typeof courtProfile>;
