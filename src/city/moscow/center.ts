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
  block: Block, rnd: Random, historicCore: P, shopChance: (at: P) => number,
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
  const obstacles: P[][] = [];
  const sides: Side[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const length = dist(a, b);
    if (length < 26) continue;
    const angle = Math.atan2(b.z - a.z, b.x - a.x);
    const gate = length * range(0.31, 0.69);
    const opening = range(5, 8);
    const mouth = mix(a, b, gate / length);
    const bearing = Math.atan2(hub.z - mouth.z, hub.x - mouth.x);
    // Keep the entire walk from the street to the shared court free, including gardens.
    obstacles.push(rect(mix(mouth, hub, 0.5), bearing, dist(mouth, hub) + 1, opening));
    sides.push({ a, b, length, angle, road: widths[i], gate, opening });
  }
  if (!sides.length) return { buildings, yards };

  // Randomise corner priority; all draws come from the caller's seeded generator.
  for (let i = sides.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)));
    const saved = sides[i];
    sides[i] = sides[j];
    sides[j] = saved;
  }
  let occupied = 0;
  const typicalFloors = Math.round(range(2, 4));
  function add(poly: P[], approach: P, shop: boolean, rear: boolean) {
    const floors = Math.max(1, typicalFloors + Math.round(range(-1, 2)) - Number(rear || shop));
    buildings.push({
      id: 'center-' + block.id + '-' + buildings.length,
      kind: shop ? 'shop' : 'house',
      poly,
      floors,
      doors: [doorway(poly, approach)],
    });
    occupied += area(poly);
    obstacles.push(poly);
  }

  // Alternate a compact corner estate with the more open Zamoskvorechye fabric.
  if (Math.abs(block.id % 3) !== 1) {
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
        const doors = dist(left, right) >= 16 && dist(lease, house.doors[0]) >= 4
          ? [...house.doors, lease] : house.doors;
        buildings.push({
          id: 'center-' + block.id + '-' + buildings.length,
          kind: 'house',
          floors,
          ...house,
          doors,
          leaseDoor: doors[2],
        });
        occupied += area(house.poly);
      }
      yards.push({ kind: 'garden', poly: court.garden });
      obstacles.push(court.parcel, court.approach);
      break;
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
    const edge = mix(side.a, side.b, range(0.08, 0.92));
    const c = mix(edge, hub, range(0.19, 0.9));
    const angle = side.angle + (rnd() < 0.4 ? Math.PI / 2 : 0);
    const outline = rect(c, angle, range(13, 36), range(8, 18));
    if (!fits(outline, interior, obstacles, 3)) return false;
    add(outline, hub, false, true);
    return true;
  }
  // Give an inner wing space before deep street buildings can close off a narrow lot.
  for (let i = 0; i < 100; i++) {
    if (tryInterior(i)) break;
  }

  const rearLots: { side: Side; along: number; back: number }[] = [];
  // Enclosed frontage is common along the old trading streets; outlying estates
  // retain recessed houses and gardens. A single side shares a building line.
  const centrality = Math.max(0, 1 - dist(hub, historicCore) / 550);
  const endOnChance = range(0.32, 0.56);
  for (const side of sides) {
    const compact = rnd() < 0.42 + 0.48 * centrality;
    const open = !compact && rnd() < 0.35;
    const pavement = sidewalkWidth(side.road);
    const setback = side.road + pavement + (compact ? range(0.12, 0.65) : range(0.4, open ? 6.5 : 2.8));
    for (const direction of [-1, 1]) {
      const room = direction < 0 ? side.gate : side.length - side.gate;
      let cursor = side.opening / 2 + range(1, open ? 12 : 4);
      if (open && room > 75 && rnd() < 0.6) cursor += room * range(0.2, 0.58);
      while (room - cursor > 10) {
        const long = range(20, 42) + (rnd() < 0.23 ? range(8, 24) : 0);
        const short = Math.min(long - 2, range(12, 24));
        const endOn = rnd() < endOnChance * (compact ? 0.42 : 1);
        let span = Math.min(endOn ? short : long, room - cursor - 1);
        const depth = endOn ? long : short;
        if (span < (endOn ? 9 : depth + 1)) break;
        const front = setback + range(0, compact ? 0.35 : 1.2);
        let placed = false;
        let actualDepth = depth;
        for (let trial = 0; trial < (compact ? 4 : 2); trial++) {
          const along = side.gate + direction * (cursor + span / 2);
          const outline = rect(position(side, along, front + actualDepth / 2), side.angle, span, actualDepth);
          if (fits(outline, boundary, obstacles, 2)) {
            add(outline, position(side, along, 0), rnd() < shopChance(position(side, along, 0)), false);
            rearLots.push({ side, along, back: front + actualDepth });
            cursor += span + range(2.3, compact ? 3.8 : open ? 20 : 8);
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

  // Back houses share the street alignment but face the space behind the front house.
  const targetArea = area(poly) * range(0.29, 0.37);
  for (const { side, along, back } of rearLots) {
    if (occupied >= targetArea || rnd() < 0.14) continue;
    for (let trial = 0; trial < 5; trial++) {
      const span = range(15, 33);
      const depth = range(9, 17);
      const offset = along + range(-10, 10);
      const front = back + range(6, 16);
      const outline = rect(position(side, offset, front + depth / 2), side.angle, span, depth);
      if (!fits(outline, boundary, obstacles, 3)) continue;
      add(outline, position(side, offset, back), false, true);
      break;
    }
  }

  // Large estates can accommodate another wing beyond the second row.
  const attempts = Math.ceil(area(boundary) / 50);
  for (let i = 0; occupied < targetArea && i < attempts; i++) tryInterior(i);
  const wanted = Math.max(1, Math.round(area(boundary) / range(6500, 10500)));
  while (yards.length < wanted) {
    if (!addGarden(48, false)) break;
  }
  return { buildings, yards };
}
