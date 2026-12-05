/** Postal numbers follow the exterior stairwell order, then floor order.
 * Apartment and room IDs remain stable when another entrance's capacity changes. */
export interface ApartmentNumbers {
  first: number | null;
  last: number | null;
  groundFloorCount: number;
  upperFloorCount: number;
}

export function sectionNumbers(first: number, floors: number, groundFloorCount: number, upperFloorCount: number): ApartmentNumbers {
  const count = groundFloorCount + (floors - 1) * upperFloorCount;
  return { first: count ? first : null, last: count ? first + count - 1 : null, groundFloorCount, upperFloorCount };
}

export function firstOnFloor(range: ApartmentNumbers, floor: number) {
  if (range.first === null) return null;
  return floor === 1 ? range.first : range.first + range.groundFloorCount + (floor - 2) * range.upperFloorCount;
}

// The final component is the original section-local ordinal used by saved room references.
export function apartmentId(buildingId: string, door: number, section: number, floor: number, ordinal: number) {
  return encodeURIComponent(buildingId) + '/D' + door + '/S' + (section + 1) + '/F' + floor + '/A' + ordinal;
}
