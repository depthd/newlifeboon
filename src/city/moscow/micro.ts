import {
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

type Footprint = { poly: P[]; doors: P[] };
type Offset = [number, number];
const quarter = Math.PI / 2;

// A rigid local frame. x follows the main row; z points into its courtyard.
function frame(origin: P, angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return (x: number, z: number): P => ({
    x: origin.x + x * c - z * s,
    z: origin.z + x * s + z * c,
  });
}

// Offset the centre line on both sides. Adjacent walls meet on the angle
// bisector. All templates use turns of at most 90° and long enough end bays.
function slab(spine: P[], depth: number): Footprint {
  const normals = spine.slice(1).map((b, i) => {
    const a = spine[i],
      length = dist(a, b);
    return { x: (a.z - b.z) / length, z: (b.x - a.x) / length };
  });
  const front: P[] = [],
    back: P[] = [],
    doors: P[] = [];
  spine.forEach((p, i) => {
    const a = normals[Math.max(0, i - 1)];
    const b = normals[Math.min(i, normals.length - 1)];
    const scale = depth / (2 * (1 + a.x * b.x + a.z * b.z));
    const dx = (a.x + b.x) * scale,
      dz = (a.z + b.z) * scale;
    front.push({ x: p.x + dx, z: p.z + dz });
    back.push({ x: p.x - dx, z: p.z - dz });
  });
  for (let i = 1; i < front.length; i++) {
    const a = front[i - 1],
      b = front[i];
    const count = Math.max(1, Math.round(dist(a, b) / 22));
    for (let j = 0; j < count; j++) doors.push(mix(a, b, (j + 0.5) / count));
  }
  return { poly: back.concat(front.reverse()), doors };
}

export function microFabric(
  block: Block,
  rnd: Random,
  use?: 'residential' | 'campus' | 'garden' | 'market',
): { buildings: Building[]; yards: Yard[] } {
  const buildings: Building[] = [],
    yards: Yard[] = [];
  const result = { buildings, yards };
  if (block.poly.length < 3) return result;
  const boundary = inset(
    block.poly,
    block.widths.map((w) => w + 6),
  );
  if (boundary.length < 3 || area(boundary) < 800) return result;
  const origin = center(boundary);
  const grossArea = area(block.poly);
  const hectares = grossArea / 10000;
  // One school in each run of four consecutive IDs, including block zero.
  // Rotate the other functions between groups; no neighbour state is needed.
  const slot = ((block.id % 4) + 4) % 4;
  const group = Math.floor(block.id / 4);
  const roles = ['residential', 'garden', 'market'] as const;
  const role = use ?? (slot === 0 ? 'campus' : roles[(((slot - 1 + group) % 3) + 3) % 3]);
  const range = (lo: number, hi: number) => lo + rnd() * (hi - lo);
  const edges = block.poly
    .map((p, i) => {
      const q = block.poly[(i + 1) % block.poly.length];
      return { p, q, width: block.widths[i], length: dist(p, q), angle: Math.atan2(q.z - p.z, q.x - p.x) };
    })
    .sort((a, b) => b.length - a.length);
  const axis = edges[1].length > edges[0].length * 0.88 && rnd() < 0.35 ? edges[1].angle : edges[0].angle;
  const housePlots: P[][] = [],
    civicPlots: P[][] = [],
    openPlots: P[][] = [];
  let builtArea = 0;
  function addBuilding(kind: Building['kind'], plan: Footprint, floors: number) {
    buildings.push({ id: 'm' + block.id + '-' + buildings.length, kind, floors, ...plan });
    const plots = kind === 'house' ? housePlots : civicPlots;
    plots.push(plan.poly);
    builtArea += area(plan.poly);
  }
  function yardFits(poly: P[]) {
    return (
      fits(poly, boundary, openPlots, 4) &&
      fits(poly, boundary, housePlots, 10) &&
      fits(poly, boundary, civicPlots, 7)
    );
  }
  function addYard(kind: Yard['kind'], poly: P[]) {
    yards.push({ kind, poly });
    openPlots.push(poly);
  }
  function houseFits(plan: Footprint) {
    return (
      fits(plan.poly, boundary, housePlots, 19) &&
      fits(plan.poly, boundary, civicPlots, 23) &&
      fits(plan.poly, boundary, openPlots, 10)
    );
  }

  // Area-weighted triangle fan gives uniform sites even in a tapered block.
  const ends = boundary.map((_, i) => area([origin, boundary[i], boundary[(i + 1) % boundary.length]]));
  const total = ends.reduce((a, b) => a + b, 0);
  function site() {
    let pick = rnd() * total,
      i = 0;
    while (i + 1 < ends.length && pick > ends[i]) pick -= ends[i++];
    return mix(origin, mix(boundary[i], boundary[(i + 1) % boundary.length], rnd()), Math.sqrt(rnd()));
  }

  const campusAngle = axis + quarter * Math.floor(rnd() * 4);
  const campus = mix(origin, site(), range(0.35, 0.8));
  function education(kind: 'school' | 'nursery', preferred: P) {
    const school = kind === 'school';
    const half = school ? range(29, 37) : range(23, 30);
    const wing = school ? 16 : 13;
    for (let i = 0; i < 48; i++) {
      const angle = campusAngle + (i % 2) * quarter;
      const at = i < 2 ? preferred : i < 4 ? origin : mix(preferred, site(), Math.min(1, 0.2 + i / 18));
      const local = frame(at, angle);
      // Two projecting end wings face the playing ground.
      const outline: Offset[] = [
        [-half, -wing],
        [half, -wing],
        [half, wing],
        [half - 12, wing],
        [half - 12, 1],
        [12 - half, 1],
        [12 - half, wing],
        [-half, wing],
      ];
      const poly = outline.map(([x, z]) => local(x, z));
      if (!fits(poly, boundary, civicPlots, 18) || !fits(poly, boundary, openPlots, 8)) continue;
      addBuilding(kind, { poly, doors: [local(0, 1), local(-half / 2, -wing)] }, school ? 3 : 2);
      const length = school ? 37 : 22,
        depth = school ? 19 : 14;
      for (const sign of [1, -1]) {
        const play = rect(local(0, sign * (wing + 10 + depth / 2)), angle, length, depth);
        if (yardFits(play)) {
          addYard(school ? 'pitch' : 'play', play);
          break;
        }
      }
      return at;
    }
    if (school) {
      // The school is placed first. An unusually narrow campus can take a
      // smaller footprint of the same aspect as its unoccupied convex site.
      const scale = Math.min(0.6, Math.sqrt(1000 / area(boundary)));
      const poly = boundary.map((p) => mix(origin, p, scale));
      const opposite = Math.floor(poly.length / 2);
      const doors = [mix(poly[0], poly[1], 0.5), mix(poly[opposite], poly[opposite + 1], 0.5)];
      addBuilding(kind, { poly, doors }, 3);
      return origin;
    }
    return preferred;
  }

  // Put the display frontage along the widest suitable street. A separate
  // courtyard-side door allows a service approach without crossing the shop.
  function streetShop(marketHall: boolean) {
    const length = marketHall ? range(34, 49) : range(17, 26);
    const depth = marketHall ? range(17, 23) : range(10, 14);
    const streets = edges.slice().sort((a, b) => b.width - a.width || b.length - a.length);
    for (const edge of streets) {
      if (edge.length < length + 12) continue;
      const margin = (length / 2 + 5) / edge.length;
      // Search the first edge at several locations before trying narrower streets.
      const phase = rnd();
      for (let i = 0; i < 6; i++) {
        const t = margin + (1 - 2 * margin) * ((phase + i / 6) % 1);
        const foot = mix(edge.p, edge.q, t);
        const side = frame(foot, edge.angle);
        const at = side(0, edge.width + 6 + range(2, 8) + depth / 2);
        const poly = rect(at, edge.angle, length, depth);
        if (!fits(poly, boundary, civicPlots, 15) || !fits(poly, boundary, openPlots, 8)) continue;
        const local = frame(at, edge.angle);
        const doors = [local(-length * 0.2, -depth / 2), local(length * 0.28, depth / 2)];
        if (marketHall) doors.push(local(length * 0.2, -depth / 2));
        addBuilding('shop', { poly, doors }, marketHall && rnd() < 0.4 ? 2 : 1);
        return;
      }
    }
  }

  if (role === 'campus') {
    const school = education('school', campus);
    if (rnd() < 0.65) {
      const offset = (rnd() < 0.5 ? -1 : 1) * range(86, 108);
      education('nursery', frame(school, campusAngle)(offset, range(-18, 18)));
    }
  } else {
    if (role === 'market') {
      streetShop(true);
      if (rnd() < 0.55) streetShop(false);
    } else if (role === 'residential') streetShop(false);
    if (role !== 'market' && rnd() < 0.34) education('nursery', campus);
  }

  // Gross footprint coverage. The 11.58 ha Yasenevo reference measures 14.3%.
  // Coverage is a soft target: clearance and public space take precedence.
  const rates = {
    campus: [0.13, 0.157],
    residential: [0.125, 0.161],
    garden: [0.078, 0.111],
    market: [0.145, 0.185],
  };
  const [low, high] = rates[role];
  const target = grossArea * range(low, high);
  // Use the nearest principal axis on an oblique street. The positive
  // quarter-turn from each boundary edge points inside.
  const sides = boundary
    .map((p, i) => {
      const q = boundary[(i + 1) % boundary.length];
      const bearing = Math.atan2(q.z - p.z, q.x - p.x);
      const angle = axis + quarter * Math.round((bearing - axis) / quarter);
      return { p, q, angle, error: Math.abs(bearing - angle), length: dist(p, q) };
    })
    .filter((side) => side.error < 0.24 && side.length > 58);
  const trialsPerHectare = { garden: 18, residential: 32, campus: 42, market: 52 };
  const attempts = Math.ceil(trialsPerHectare[role] * hectares);
  for (let i = 0; i < attempts && builtArea < target; i++) {
    let at = site();
    let angle = axis + (rnd() < 0.32 ? quarter : 0) + (rnd() < 0.5 ? Math.PI : 0);
    const progress = i / attempts;
    const choice = rnd();
    const depth = range(11.9, 12.8);
    const half = (progress < 0.48 ? range(76, 110) : rnd() < 0.6 ? range(41, 47) : range(72, 86)) / 2;
    const arm = range(39, 51);
    const yardDepth = range(12, 19);
    const setBack = depth / 2 + range(12, 21) + yardDepth / 2;
    const tryStreet = role === 'market' ? i % 3 !== 2 : i % 2 === 0;
    if (sides.length && tryStreet) {
      const side = sides[Math.min(sides.length - 1, Math.floor(rnd() * sides.length))];
      const margin = Math.min(0.48, (half + 12) / side.length);
      const foot = mix(side.p, side.q, range(margin, 1 - margin));
      angle = side.angle;
      at = frame(foot, angle)(0, setBack + depth / 2 + range(4, 12));
    }
    const local = frame(at, angle);
    const z = -setBack;
    let path: Offset[] = [
      [-half, z],
      [half, z],
    ];
    let floors = 9,
      thickness = depth;
    if (progress < 0.35 && choice < (role === 'garden' ? 0.6 : 0.43)) {
      // The five-wing P-3 bends twice at each end of its central facade.
      const d = arm / Math.SQRT2;
      path = [
        [-half - d, z + d + arm],
        [-half - d, z + d],
        [-half, z],
        [half, z],
        [half + d, z + d],
        [half + d, z + d + arm],
      ];
      floors = 16;
      thickness = range(14, 15);
    } else if (choice < 0.62 && half > 32) {
      path = [
        [-half, z + arm],
        [-half, z],
        [half, z],
      ];
      if (rnd() < 0.4) path.push([half, z + range(38, 48)]);
    } else if (choice < 0.8 && half > 32) {
      path = [
        [-half, z],
        [0, z],
        [0, z - arm],
        [half, z - arm],
      ];
    }
    const plan = slab(
      path.map(([x, offset]) => local(x, offset)),
      thickness,
    );
    if (!houseFits(plan)) continue;
    const court = rect(at, angle, range(16, 29), yardDepth);
    const hasCourt = yardFits(court) && fits(court, boundary, [plan.poly], 10);
    addBuilding('house', plan, floors);
    if (!hasCourt) continue;
    const playChance = role === 'garden' ? 0.38 : 0.68;
    addYard(rnd() < playChance ? 'play' : 'garden', court);
    // A second independent slab shares the courtyard and faces its entrances.
    if (rnd() < (role === 'market' ? 0.92 : 0.8)) {
      const h = range(22, 42),
        shift = range(-18, 18);
      const row = range(28, 41);
      const opposite = slab([local(shift + h, row), local(shift - h, row)], depth);
      if (houseFits(opposite)) addBuilding('house', opposite, 9);
    }
  }
  // Fill missing court uses beside an existing facade with room for a drive.
  for (const use of ['play', 'garden'] as const) {
    if (yards.some((y) => y.kind === use)) continue;
    for (const b of buildings) {
      let planted = false;
      for (let i = 0; i < b.poly.length && !planted; i++) {
        const a = b.poly[i],
          end = b.poly[(i + 1) % b.poly.length];
        if (dist(a, end) < 20) continue;
        const angle = Math.atan2(end.z - a.z, end.x - a.x);
        const outside = frame(mix(a, end, 0.5), angle)(0, -range(21, 29));
        const plot = rect(outside, angle, range(16, 25), range(11, 16));
        if (yardFits(plot)) {
          addYard(use, plot);
          planted = true;
        }
      }
      if (planted) break;
    }
  }
  return result;
}
