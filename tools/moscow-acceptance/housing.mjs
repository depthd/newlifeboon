import { createHash } from 'node:crypto';
import { exportApartmentNumbers, interiorTarget } from '../../src/city/moscow/interior-target.ts';
import { residentialInterior } from '../../src/city/moscow/interiors.ts';
import { dist, inside, project } from '../../src/city/moscow/geometry.ts';
import { venuePoint } from '../../src/city/moscow/commerce.ts';
const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
function overlaps(a, b) {
  for (const poly of [a, b])
    for (const [i, p] of poly.entries()) {
      const q = poly[(i + 1) % poly.length],
        len = dist(p, q);
      if (len < 1e-8) continue;
      const ordinate = (v) => ((v.x - p.x) * (p.z - q.z) + (v.z - p.z) * (q.x - p.x)) / len;
      const x = a.map(ordinate),
        y = b.map(ordinate);
      if (Math.min(Math.max(...x), Math.max(...y)) - Math.max(Math.min(...x), Math.min(...y)) <= 1e-5)
        return false;
    }
  return true;
}
export function housing(p, r) {
  const seed = p.seed,
    check = r.check;
  const book = p.addresses,
    usedAddresses = new Set(),
    usedIds = new Set(),
    tuples = new Set(),
    venueIds = new Set();
  const doorsWithClashingNumbers = new Set(),
    buildingsWithClashingNumbers = new Set();
  const directory = new Map(
    exportApartmentNumbers(p).map((entry) => [entry.buildingId + '/' + entry.doorIndex, entry]),
  );
  const houses = p.buildings.filter((b) => b.kind === 'house');
  const occupiedFloors = new Map();
  check('cityHousing', houses.length > 0, seed);
  r.metrics.houses = houses.length;
  const streetNames = new Set();
  for (const n of book.names) {
    check('streetName', !!n && !streetNames.has(n), n);
    streetNames.add(n);
  }
  for (const b of p.buildings) {
    const row = book.buildings[b.id];
    const addr = row && book.names[row.streetId] + ', ' + row.number;
    check('buildingAddress', row?.buildingId === b.id && row.number > 0 && !usedAddresses.has(addr), {
      b: b.id,
      addr,
    });
    usedAddresses.add(addr);
    const local = p.venues.filter((v) => v.buildingId === b.id);
    occupiedFloors.clear();
    const occupied = new Map(),
      firstNumber = new Map();
    for (const s of b.sections ?? [b])
      if (s.storefront) {
        const matches = local.filter((v) => dist(s.storefront.entrance, v.origin) < 0.03);
        check('advertisedShop', matches.length === 1, {
          b: b.id,
          at: s.storefront.entrance,
          count: matches.length,
        });
      }
    for (const v of local) {
      const e = b.entrances[v.doorIndex],
        l = p.links[v.linkIndex],
        unit = Math.hypot(v.inward.x, v.inward.z);
      const detail = { id: v.id, at: v.origin };
      check(
        'venueDoor',
        !venueIds.has(v.id) &&
          v.id === b.id + '/shop/' + v.doorIndex &&
          e?.kind === 'public' &&
          e?.linkIndex === v.linkIndex &&
          dist(e.at, v.origin) < 0.001 &&
          l &&
          dist(v.origin, project(v.origin, l.a, l.b)) < 0.05,
        detail,
      );
      venueIds.add(v.id);
      const floor = [
        [v.left, 0.18],
        [v.right, 0.18],
        [v.right, v.depth],
        [v.left, v.depth],
      ].map(([x, z]) => venuePoint(v.origin, v.inward, x, z));
      const section =
        b.sections?.find((s) => s.storefront && dist(s.storefront.entrance, v.origin) < 0.03) ?? b;
      check(
        'venueFloor',
        Math.abs(unit - 1) < 1e-5 &&
          v.left < 0 &&
          v.right > 0 &&
          v.depth > 1 &&
          floor.every((c) => inside(c, section.poly)) &&
          inside(venuePoint(v.origin, v.inward, 0, 1), section.poly),
        detail,
      );
      check(
        'storesDisjoint',
        [...occupied.values()].every((s) => !overlaps(s, floor)),
        detail,
      );
      occupied.set(v.id, floor);
    }
    let nextNumber = 1;
    for (const [i, d] of b.entrances.entries()) {
      const detail = { b: b.id, door: i, at: d.at };
      const l = p.links[d.linkIndex];
      check('exteriorLink', l && dist(d.at, project(d.at, l.a, l.b)) < 0.05, detail);
      if (b.kind !== 'house' || d.kind !== 'stairwell') continue;
      const t = interiorTarget(b, i, seed, p.venues);
      const withinEntrance = new Set();
      const entry = directory.get(b.id + '/' + i);
      const start = nextNumber;
      const exported = new Map(entry?.apartments.map(flat => [flat.id, flat]));
      const floorsByNumber = new Map();
      // Count the actual units in order, independently of the production directory.
      // Keep only this entrance long enough to reuse the fixed sample below.
      const hash = createHash('sha256').update([seed, b.id, i].join('/')).digest().readUInt32LE();
      const floors = [1];
      if (t.building.floors > 1) floors.push(2 + (hash % (t.building.floors - 1)));
      for (let floor = 1; floor <= t.building.floors; floor++) {
        const model = residentialInterior(t.building, t.housingClass, rng(t.seed), t.doorIndex, floor);
        if (floors.includes(floor)) floorsByNumber.set(floor, model);
        for (const flat of model.apartments) {
          check('consecutiveHouseNumber', flat.number === nextNumber, {
            ...detail,
            floor,
            id: flat.id,
            expected: nextNumber,
            got: flat.number,
          });
          const saved = exported.get(flat.id);
          check('exportApartmentNumber', saved?.floor === floor && saved.number === flat.number,
            { ...detail, id: flat.id, floor, number: flat.number, saved });
          nextNumber++;
        }
        const advertisedCount = floor === 1 ? entry?.groundFloorCount : entry?.upperFloorCount;
        check('exportFloorCount', advertisedCount === model.apartments.length, {
          ...detail,
          floor,
          advertisedCount,
          actual: model.apartments.length,
        });
      }
      const empty = nextNumber === start;
      check(
        'exportUnitRange',
        entry?.first === (empty ? null : start) && entry?.last === (empty ? null : nextNumber - 1) &&
          entry.apartments.length === nextNumber - start,
        { ...detail, start, nextNumber, first: entry?.first, last: entry?.last },
      );
      for (const floor of floors) {
        const f = floorsByNumber.get(floor);
        const info = { ...detail, floor, status: f.status, notes: f.notes };
        check('floorAvailable', f.status !== 'unavailable', info);
        if (floor === 1) {
          check('entranceInterior', f.status !== 'unavailable', info);
          if (f.status !== 'unavailable') check('openEntranceHasFlats', !empty, info);
        }
        if (!f.apartments.length && f.status === 'unavailable') continue;
        const reachable = new Set(floor === 1 ? ['outside'] : f.vertical.map((v) => v.spaceId));
        for (const id of reachable)
          for (const edge of f.portals) {
            if (edge.from === id) reachable.add(edge.to);
            if (edge.to === id) reachable.add(edge.from);
          }
        for (const a of f.apartments) {
          const key = [addr, t.entranceNumber, floor, a.number].join('/'),
            previous = firstNumber.get(a.number);
          const here = { id: a.id, at: d.at, entrance: t.entranceNumber };
          check('flatNumberWithinEntrance', !withinEntrance.has(a.number), here);
          withinEntrance.add(a.number);
          const levelFlats = occupiedFloors.get(floor) ?? [];
          const conflict = levelFlats.find((v) => overlaps(a.poly, v.poly));
          check('flatFootprintOverlap', !conflict, { here, other: conflict?.id, floor });
          levelFlats.push(a);
          occupiedFloors.set(floor, levelFlats);
          check('flatId', !usedIds.has(a.id), here);
          usedIds.add(a.id);
          check('flatDetailedAddress', !tuples.has(key), { key, ...here });
          tuples.add(key);
          check('flatPostalNumber', !previous, { addr, number: a.number, previous, here });
          if (previous) {
            doorsWithClashingNumbers.add(previous.id.split('/S')[0]);
            doorsWithClashingNumbers.add(here.id.split('/S')[0]);
            buildingsWithClashingNumbers.add(b.id);
          } else firstNumber.set(a.number, here);
          check('flatInternalAccess', a.rooms.length > 0 && a.rooms.every((id) => reachable.has(id)), here);
        }
        if (floor === 1)
          for (const [id, shop] of occupied) {
            const intrusion = [...f.apartments, ...f.spaces].find((s) => overlaps(s.poly, shop));
            check('commercialResidentialOverlap', !intrusion, { ...detail, venue: id, space: intrusion?.id });
          }
      }
    }
    if (b.kind === 'house') {
      check('houseHasFlats', nextNumber > 1, { b: b.id, at: b.entrances[0]?.at });
    }
  }
  r.metrics.buildingsWithClashingNumbers = buildingsWithClashingNumbers.size;
  r.metrics.doorsWithClashingNumbers = doorsWithClashingNumbers.size;
}
