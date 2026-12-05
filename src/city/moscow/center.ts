import {
  sidewalkWidth,
  area,
  center,
  dist,
  mix,
  inset,
  rect,
  fits,
  type P,
  type Building,
  type Yard,
  type Block,
  type Random,
} from './geometry.ts';

type Side = {
  a: P;
  b: P;
  angle: number;
  length: number;
  road: number;
  gate: number;
  opening: number;
};

function position(side: Side, along: number, inward: number): P {
  const x = Math.cos(side.angle);
  const z = Math.sin(side.angle);
  return { x: side.a.x + x * along - z * inward, z: side.a.z + z * along + x * inward };
}

// Select the actual edge facing the approach, independent of rect's starting vertex.
function doorway(poly: P[], towards: P): P {
  let nearest = mix(poly[0], poly[1], 0.5);
  for (let i = 1; i < poly.length; i++) {
    const mid = mix(poly[i], poly[(i + 1) % poly.length], 0.5);
    if (dist(mid, towards) < dist(nearest, towards)) nearest = mid;
  }
  return nearest;
}

// Measure along both incident streets. The sine converts a wall offset in metres
// into an offset along the other street, keeping wing and gateway widths physical.
function cornerCourt(block: Block, i: number, boundary: P[], passages: P[][], rnd: Random) {
  const corner = block.poly[i];
  const prev = (i + block.poly.length - 1) % block.poly.length;
  const next = (i + 1) % block.poly.length;
  const before = block.poly[prev];
  const after = block.poly[next];
  const lu = dist(corner, after);
  const lv = dist(corner, before);
  if (Math.min(lu, lv) < 38) return;
  const u = { x: (after.x - corner.x) / lu, z: (after.z - corner.z) / lu };
  const v = { x: (before.x - corner.x) / lv, z: (before.z - corner.z) / lv };
  const sine = u.x * v.z - u.z * v.x;
  if (sine < 0.67) return;
  const a = (block.widths[prev] + sidewalkWidth(block.widths[prev]) + 0.15) / sine;
  const b = (block.widths[i] + sidewalkWidth(block.widths[i]) + 0.15) / sine;
  const point = (x: number, y: number): P => ({
    x: corner.x + (a + x) * u.x + (b + y) * v.x,
    z: corner.z + (a + x) * u.z + (b + y) * v.z,
  });
  const width = 48 + 14 * rnd();
  const depth = 37 + 13 * rnd();
  const wing = (10 + 3 * rnd()) / sine;
  const gate = (6 + 2 * rnd()) / sine;
  const pair = rnd() < 0.48;
  for (const scale of [1, 0.86, 0.73]) {
    const w = width * scale;
    const d = depth * scale;
    const paired = pair && (w - 2 * wing - gate) * sine >= 12 && (d - 2 * wing - gate) * sine >= 8;
    const end = w - gate - (paired ? wing : 0);
    if ((end - wing) * sine < 10 || (d - 2 * wing) * sine < 9) continue;
    const parcel = [point(0, 0), point(w, 0), point(w, d), point(0, d)];
    if (!fits(parcel, boundary, passages, 2)) continue;

    // A convex reservation covers the court as well as both wings. Other houses
    // and gardens cannot cut across the entrance even with convex-only collision tests.
    const gateAxis = end + gate / 2;
    const approach = [point(end, -b), point(end + gate, -b), point(end + gate, wing), point(end, wing)];
    const frontDoor = point(end * 0.46, 0);
    const courtDoor = point(gateAxis, d - wing);
    const footprints = paired
      ? [
          {
            poly: [
              point(0, 0),
              point(end, 0),
              point(end, wing),
              point(wing, wing),
              point(wing, d - wing - gate),
              point(0, d - wing - gate),
            ],
            doors: [frontDoor, point(end * 0.5 + wing * 0.5, wing)],
          },
          {
            poly: [
              point(end + gate, 0),
              point(w, 0),
              point(w, d),
              point(0, d),
              point(0, d - wing),
              point(end + gate, d - wing),
            ],
            doors: [point(w - wing / 2, 0), courtDoor],
          },
        ]
      : [
          {
            poly: [
              point(0, 0),
              point(end, 0),
              point(end, wing),
              point(wing, wing),
              point(wing, d - wing),
              point(w, d - wing),
              point(w, d),
              point(0, d),
            ],
            doors: [frontDoor, courtDoor],
          },
        ];
    const x = wing + (end - wing) * 0.24;
    const y = wing + (d - 2 * wing) * 0.25;
    const x2 = end - (end - wing) * 0.24;
    const y2 = d - wing - (d - 2 * wing) * 0.25;
    return { footprints, parcel, approach, garden: [point(x, y), point(x2, y), point(x2, y2), point(x, y2)] };
  }
}

export function centerFabric(
  block: Block,
  rnd: Random,
  historicCore: P,
  shopChance: (at: P) => number,
): { buildings: Building[]; yards: Yard[] } {
  const buildings: Building[] = [];
  const yards: Yard[] = [];
  const { poly, widths } = block;
  if (poly.length < 3 || area(poly) < 150) return { buildings, yards };

  const boundary = inset(
    poly,
    widths.map((w) => w + sidewalkWidth(w)),
  );
  if (boundary.length < 3 || area(boundary) < 100) return { buildings, yards };

  const range = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const hub = center(boundary);
  const centrality = Math.max(0, 1 - dist(hub, historicCore) / 550);
  // A quiet courtyard street can survive within the old core, next to a
  // fully developed block. Park and school parcels have their own generators.
  const character = rnd();
  const compactBlock = character < 0.83 + 0.12 * centrality;
  const depthScale = compactBlock ? rnd() : 0;
  const obstacles: P[][] = [];
  const sides: Side[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const length = dist(a, b);
    if (length < 26) continue;
    const angle = Math.atan2(b.z - a.z, b.x - a.x);
    const station = range(0.31, 0.69);
    const gate = length * (compactBlock ? Math.round(station * 8) / 8 : station);
    const opening = range(5, 8);
    sides.push({ a, b, length, angle, road: widths[i], gate, opening });
  }
  if (!sides.length) return { buildings, yards };

  // One route crosses the property from the longest frontage to a facing
  // street. Other entrances lead past the street houses into their own courts.
  const primary = sides.reduce((a, b) => (a.length > b.length ? a : b));
  const facing = sides
    .filter((s) => Math.cos(s.angle - primary.angle) < -0.45)
    .sort((a, b) => b.length - a.length)[0];
  for (const side of sides) {
    const mouth = mix(side.a, side.b, side.gate / side.length);
    if (compactBlock) {
      // A street gate leads straight past the street wings, then turns into the shared court.
      const stop = position(
        side,
        side.gate,
        Math.min(dist(mouth, hub) * 0.65, side.road + sidewalkWidth(side.road) + 32),
      );
      const lane = (p: P, q: P) =>
        rect(mix(p, q, 0.5), Math.atan2(q.z - p.z, q.x - p.x), dist(p, q) + 1, side.opening);
      obstacles.push(lane(mouth, stop));
      if (side === primary || side === facing) obstacles.push(lane(stop, hub));
    } else {
      const bearing = Math.atan2(hub.z - mouth.z, hub.x - mouth.x);
      const depth = dist(mouth, hub);
      const reach =
        side === primary || side === facing
          ? depth
          : Math.min(depth, side.road + sidewalkWidth(side.road) + 21);
      const end = mix(mouth, hub, reach / depth);
      obstacles.push(rect(mix(mouth, end, 0.5), bearing, reach + 1, side.opening));
    }
  }

  const streetOrder = sides.slice();

  // Alternate which street gets first choice of the remaining lots.
  for (let i = sides.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)));
    const saved = sides[i];
    sides[i] = sides[j];
    sides[j] = saved;
  }
  let occupied = 0;
  const typicalFloors = Math.round(range(2, 4));
  function building(
    poly: P[],
    floors: number,
    kind: Building['kind'],
    doors: P[],
    historicPart?: Building['historicPart'],
  ) {
    const body: Building = { id: 'center-' + block.id + '-' + buildings.length, poly, floors, kind, doors };
    if (historicPart) body.historicPart = historicPart;
    buildings.push(body);
    occupied += area(poly);
    return body;
  }
  function add(poly: P[], approach: P, shop: boolean, rear: boolean) {
    const floors = Math.max(1, typicalFloors + Math.round(range(-1, 2)) - Number(rear || shop));
    obstacles.push(poly);
    return building(poly, floors, shop ? 'shop' : 'house', [doorway(poly, approach)]);
  }

  const rearLots: { side: Side; along: number; back: number; span: number; floors: number }[] = [];
  if (compactBlock) {
    // At a bend in the building line the two street wings are one house.
    // Intersect the actual parallel lines, including the courtyard elevations.
    const front = streetOrder.map((s) => s.road + sidewalkWidth(s.road) + range(0.22, 0.85));
    const depth = streetOrder.map(() => range(18, 22) + 12 * depthScale);
    for (let i = 0; i < streetOrder.length; i++) {
      const j = (i + streetOrder.length - 1) % streetOrder.length;
      const a = streetOrder[j],
        b = streetOrder[i];
      if (dist(a.b, b.a) > 0.01) continue;
      const turn = b.angle - a.angle,
        sine = Math.sin(turn),
        cosine = Math.cos(turn);
      if (sine < 0.38) continue;
      const corner = (before: number, after: number) => position(b, (before - after * cosine) / sine, after);
      const fore = corner(front[j], front[i]);
      const along = (side: Side, p: P) =>
        (p.x - side.a.x) * Math.cos(side.angle) + (p.z - side.a.z) * Math.sin(side.angle);
      const from = along(a, fore),
        to = along(b, fore);
      const stopA = Math.max(a.gate + a.opening / 2 + 3, from - range(57, 98));
      const stopB = Math.min(b.gate - b.opening / 2 - 3, to + range(57, 98));
      for (const scale of [1, 0.82, 0.65]) {
        const backA = front[j] + depth[j] * scale,
          backB = front[i] + depth[i] * scale;
        const back = corner(backA, backB);
        const lengthA = along(a, back) - stopA,
          lengthB = stopB - along(b, back);
        if (Math.min(lengthA, lengthB) < 4.5) continue;
        const faceA = position(a, stopA, front[j]),
          faceB = position(b, stopB, front[i]);
        const endA = position(a, stopA, backA),
          endB = position(b, stopB, backB);
        const outline = [fore, faceB, endB, back, endA, faceA];
        if (!fits(outline, boundary, obstacles, 2.2)) continue;
        const levels = Math.max(3, typicalFloors + Math.round(range(0, 3)));
        const doors = [mix(fore, faceB, 0.56), mix(back, endA, 0.54)];
        const h = building(outline, levels, 'house', doors, 'street-house');
        if (dist(fore, faceA) > 24 && rnd() < 2 * shopChance(faceA)) {
          h.leaseDoor = mix(fore, faceA, 0.46);
          h.doors.push(h.leaseDoor);
        }
        rearLots.push(
          { side: a, along: stopA + lengthA / 2, back: backA, span: lengthA, floors: levels },
          { side: b, along: stopB - lengthB / 2, back: backB, span: lengthB, floors: levels },
        );
        obstacles.push(outline);
        break;
      }
    }
  }

  // Alternate a compact corner estate with the more open Zamoskvorechye fabric.
  if (!compactBlock && Math.abs(block.id % 3) !== 1) {
    const first = Math.min(poly.length - 1, Math.floor(rnd() * poly.length));
    // A second pass tries a different wing depth at tight corners.
    for (let n = 0; n < 2 * poly.length; n++) {
      const court = cornerCourt(block, (first + n) % poly.length, boundary, obstacles, rnd);
      if (!court) continue;
      const floors = Math.max(3, typicalFloors + 1);
      for (const house of court.footprints) {
        // Keep both the street stair and the courtyard stair. A wide front
        // can take a separate ground-floor lease with its own addressable door.
        const [left, right] = house.poly;
        const lease = mix(left, right, 0.78);
        const doors =
          dist(left, right) >= 16 && dist(lease, house.doors[0]) >= 4 ? [...house.doors, lease] : house.doors;
        const body = building(house.poly, floors, 'house', doors);
        body.leaseDoor = doors[2];
      }
      yards.push({ kind: 'garden', poly: court.garden });
      obstacles.push(court.parcel, court.approach);
      break;
    }
  }

  // A single property is laid out from street to rear boundary. Keep its entrance
  // lane and court together; the remaining independent houses fill around it.
  function holding(side: Side, start: number, width: number, depth: number) {
    const front = side.road + sidewalkWidth(side.road) + range(0.18, 0.8);
    const point = (x: number, z: number) => position(side, start + x, front + z);
    const box = (x: number, z: number, X: number, Z: number) => [
      point(x, z),
      point(X, z),
      point(X, Z),
      point(x, Z),
    ];
    const parcel = box(0, 0, width, depth);
    if (!fits(parcel, boundary, obstacles, 2.05)) return false;
    const pass = range(4.8, 6.5),
      entranceLeft = rnd() < 0.5;
    const lo = entranceLeft ? pass : 0,
      hi = entranceLeft ? width : width - pass;
    const frontDepth = range(12, 16),
      rearDepth = range(7.5, 10.5);
    const wingWidth = range(9, 12);
    const wingLeft = entranceLeft ? hi - wingWidth : lo;
    const wingRight = wingLeft + wingWidth;
    const yardLeft = entranceLeft ? lo : wingRight,
      yardRight = entranceLeft ? wingLeft : hi;
    const tall = Math.round(range(typicalFloors + 1, typicalFloors + 3));
    const build = (
      x: number,
      z: number,
      X: number,
      Z: number,
      floors: number,
      part: NonNullable<Building['historicPart']>,
      door: P,
    ) => {
      return building(box(x, z, X, Z), floors, part === 'service' ? 'service' : 'house', [door], part);
    };
    const streetHouse = (left: number, right: number, floors: number) => {
      const body = build(
        left,
        0,
        right,
        frontDepth,
        floors,
        'street-house',
        point(left + (right - left) * 0.34, 0),
      );
      if (right - left >= 22 && rnd() < 2 * shopChance(body.doors[0])) {
        body.leaseDoor = point(left + (right - left) * 0.75, 0);
        body.doors.push(body.leaseDoor);
      }
      return body;
    };
    if (hi - lo >= 39 && rnd() < 0.72) {
      const joint = lo + (hi - lo) * range(0.43, 0.57);
      const left = streetHouse(lo, joint, tall);
      const right = streetHouse(joint, hi, Math.max(2, tall - Math.round(range(1, 3))));
      left.partyNeighbour = right.id;
      right.partyNeighbour = left.id;
    } else {
      streetHouse(lo, hi, tall);
    }
    // A long inhabited wing faces the court. On short plots the cross wing alone
    // encloses its far end. Its door always faces the open side of the property.
    const wingStart = frontDepth + 2.8,
      wingEnd = depth - rearDepth - 2.8;
    if (wingEnd - wingStart >= 11) {
      build(
        wingLeft,
        wingStart,
        wingRight,
        wingEnd,
        Math.max(2, tall - 2),
        'court-wing',
        point(entranceLeft ? wingLeft : wingRight, (wingStart + wingEnd) / 2),
      );
    }
    const rearLeft = range(0.7, 3),
      rearRight = width - range(0.7, 3);
    const service = rnd() < 0.55;
    build(
      rearLeft,
      depth - rearDepth,
      rearRight,
      depth,
      service ? (rnd() < 0.75 ? 1 : 2) : Math.max(2, tall - 1),
      service ? 'service' : 'court-wing',
      point((rearLeft + rearRight) / 2, depth - rearDepth),
    );
    const courtDepth = depth - rearDepth - frontDepth;
    if (yardRight - yardLeft >= 15 && courtDepth >= 12) {
      yards.push({
        kind: 'garden',
        poly: box(
          yardLeft + 4,
          frontDepth + courtDepth * 0.29,
          yardRight - 4,
          frontDepth + courtDepth * 0.68,
        ),
      });
    }
    obstacles.push(parcel);
    return true;
  }
  for (const side of sides) {
    // Work outwards from the established public passage. Another holding can
    // occupy the other half of a long street without closing that passage.
    for (const direction of [-1, 1]) {
      const room = direction < 0 ? side.gate : side.length - side.gate;
      const offset = side.opening / 2 + range(1.8, 4);
      const width = Math.min(range(43, 69), room - offset - 4);
      if (width < 32) continue;
      const desiredDepth = range(38, 59);
      for (let shift = 0; shift < room; shift += 6) {
        const span = Math.min(width, room - offset - shift - 3);
        if (span < 32) break;
        const start = side.gate + (direction > 0 ? offset + shift : -offset - shift - span);
        if (holding(side, start, span, desiredDepth) || holding(side, start, span, 34)) break;
      }
    }
  }

  // Reserve one courtyard garden before filling the frontages of a narrow block.
  function addGarden(trials: number, small: boolean) {
    for (let trial = 0; trial < trials; trial++) {
      const side = sides[trial % sides.length];
      const edge = mix(side.a, side.b, range(0.08, 0.92));
      const c = mix(edge, hub, range(0.4, 0.82));
      const outline = rect(c, side.angle, range(9, small ? 16 : 26), range(6, small ? 10 : 16));
      if (fits(outline, boundary, obstacles, 1.5)) {
        yards.push({ kind: 'garden', poly: outline });
        obstacles.push(outline);
        return true;
      }
    }
    return false;
  }
  if (!yards.length) addGarden(48, true);

  const interior = inset(
    poly,
    widths.map((w) => Math.max(15.5, w + 10)),
  );
  function tryInterior(i: number) {
    if (interior.length < 3) return false;
    const side = sides[i % sides.length];
    const along = side.length * range(0.07, 0.93);
    const depth =
      side.road + sidewalkWidth(side.road) + range(18, Math.max(28, dist(hub, mix(side.a, side.b, 0.5))));
    const c = position(side, along, depth);
    const angle = side.angle + (rnd() < 0.35 ? Math.PI / 2 : 0);
    const outline = rect(c, angle, range(14, 32), range(8.5, 14));
    if (!fits(outline, interior, obstacles, 2.4)) return false;
    add(outline, hub, false, true);
    return true;
  }

  // Parcel out the whole buildable interval instead of abandoning the end
  // whenever one deep rectangle fails. Each long run opens to a shared court
  // through a full-width break between successive holdings.
  function streetRow(side: Side) {
    const front = side.road + sidewalkWidth(side.road) + range(0.18, 1.1);
    const rootDepth = range(9, 11.5);
    const strip = (left: number, right: number, depth: number) =>
      rect(position(side, (left + right) / 2, front + depth / 2), side.angle, right - left, depth);
    let start = 0;
    const steps = Math.ceil(side.length);
    for (let i = 0; i <= steps; i++) {
      const along = (side.length * i) / steps;
      if (
        i < steps &&
        fits(strip(along, (side.length * (i + 1)) / steps, rootDepth), boundary, obstacles, 2.1)
      )
        continue;
      let left = start;
      while (along - left >= 12) {
        const available = along - left;
        const span = available < 59 ? available : Math.min(range(31, 56), available - 17);
        const right = left + span;
        for (const depth of [range(18, 24) + 11 * depthScale, range(13, 17) + 7 * depthScale, rootDepth]) {
          const outline = strip(left, right, depth);
          if (!fits(outline, boundary, obstacles, 2.05)) continue;
          const middle = (left + right) / 2,
            door = position(side, middle, front);
          const shop = rnd() < shopChance(door);
          const body = add(outline, door, shop, false);
          if (!shop) {
            body.historicPart = 'street-house';
            body.floors = Math.max(2, typicalFloors + Math.round(range(-1, 3)));
          }
          rearLots.push({ side, along: middle, back: front + depth, span, floors: body.floors });
          break;
        }
        left = right + range(4.5, 6.5);
      }
      start = (side.length * (i + 1)) / steps;
    }
  }
  // Enclosed frontage is common along the old trading streets; outlying estates
  // retain recessed houses and gardens. A single side shares a building line.
  const endOnChance = range(0.32, 0.56);
  for (const side of sides) {
    const compact = compactBlock || rnd() < 0.77 + 0.19 * centrality;
    if (compact) {
      streetRow(side);
      continue;
    }
    const open = rnd() < 0.35;
    const pavement = sidewalkWidth(side.road);
    const setback = side.road + pavement + range(0.4, open ? 6.5 : 2.8);
    for (const direction of [-1, 1]) {
      const room = direction < 0 ? side.gate : side.length - side.gate;
      let cursor = side.opening / 2 + range(1, open ? 12 : 4);
      if (open && room > 75 && rnd() < 0.6) cursor += room * range(0.2, 0.58);
      while (room - cursor > 10) {
        const long = range(20, 42) + (rnd() < 0.23 ? range(8, 24) : 0);
        const short = Math.min(long - 2, range(12, 24));
        const endOn = rnd() < endOnChance;
        let span = Math.min(endOn ? short : long, room - cursor - 1);
        const depth = endOn ? long : short;
        if (span < 10) break;
        const front = setback + range(0, 1.2);
        let placed = false;
        let actualDepth = depth;
        for (let trial = 0; trial < 2; trial++) {
          const along = side.gate + direction * (cursor + span / 2);
          const outline = rect(position(side, along, front + actualDepth / 2), side.angle, span, actualDepth);
          if (fits(outline, boundary, obstacles, 2)) {
            const body = add(
              outline,
              position(side, along, 0),
              rnd() < shopChance(position(side, along, 0)),
              false,
            );
            rearLots.push({ side, along, back: front + actualDepth, span, floors: body.floors });
            cursor += span + range(2.3, open ? 20 : 8);
            placed = true;
            break;
          }
          span = Math.max(9, span * 0.8);
          actualDepth = Math.max(9, actualDepth * 0.85);
        }
        if (!placed) cursor += 2.5;
      }
    }
  }

  // Within the street house's lot a narrow wing runs down one side, with its
  // stair facing the open court. Across the back stands a lower house or shed.
  const targetArea = area(poly) * (compactBlock ? range(0.48, 0.54) : range(0.38, 0.44));
  for (const { side, along, back, span, floors } of rearLots) {
    if (occupied >= targetArea || span < 16) continue;
    const hand = rnd() < 0.5 ? -1 : 1;
    const courtWidth = Math.min(span, 50);
    const head = back + range(4.5, 7);
    function rear(centerX: number, front: number, w: number, d: number, service: boolean, facing: P) {
      const outline = rect(position(side, centerX, front + d / 2), side.angle, w, d);
      if (!fits(outline, boundary, obstacles, 2.3)) return false;
      const levels = service ? (rnd() < 0.8 ? 1 : 2) : Math.max(2, floors - Math.round(range(0, 2)));
      building(
        outline,
        levels,
        service ? 'service' : 'house',
        [doorway(outline, facing)],
        service ? 'service' : 'court-wing',
      );
      obstacles.push(outline);
      return true;
    }
    const width = range(9, 12) + 4 * depthScale;
    const x = along + (hand * (courtWidth - width)) / 2;
    let foot = head;
    if (span >= 26) {
      for (const length of [range(23, 32) + 10 * depthScale, 17, 12]) {
        if (rear(x, head, width, length, false, position(side, along, head + length / 2))) {
          foot += length + range(3.2, 5.2);
          break;
        }
      }
    }
    const service = rnd() < 0.44;
    for (const setback of [0, 5, 11]) {
      const z = foot + setback + (foot === head ? 3 : 0);
      if (
        rear(
          along,
          z,
          courtWidth - 4,
          service ? 9 : 12 + 4 * depthScale,
          service,
          position(side, along, back),
        )
      )
        break;
    }
    if (compactBlock) {
      // Deep holdings can have a second transverse wing. Place it within the
      // street house's frontage, leaving room for the court between the rows.
      const limit =
        (hub.x - side.a.x) * -Math.sin(side.angle) + (hub.z - side.a.z) * Math.cos(side.angle) + 12;
      const module = range(22, 30);
      for (let z = head + module; z < limit; z += module) {
        const d = range(11, 16);
        const w = Math.min(span - 4, range(28, 48));
        for (const shift of [0, (span - w) / 2, -(span - w) / 2]) {
          if (rear(along + shift, z, w, d, false, position(side, along + shift, back))) break;
        }
      }
    }
  }

  // Open estates retain their detached rear houses.
  const attempts = Math.ceil(area(boundary) / 32);
  if (!compactBlock) for (let i = 0; occupied < targetArea && i < attempts; i++) tryInterior(i);
  const wanted = Math.max(1, Math.round(area(boundary) / range(6500, 10500)));
  while (yards.length < wanted) {
    if (!addGarden(48, false)) break;
  }
  return { buildings, yards };
}
