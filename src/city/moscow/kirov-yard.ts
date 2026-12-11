import { roadTypeForLanes, roadWidth } from '../../world/road.ts';
import { зерно } from '../plan.ts';
import { area as signedArea, polygon, subtract } from '../../surface/clip.ts';
import {
  inside,
  inset,
  rect,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Street,
  type Yard,
} from './geometry.ts';
import type { Link } from './access.ts';
import type { CourtyardTree, ParkingCourt } from './courtyard.ts';
import type { CourtSeat } from './residential-landscape.ts';
import { yardRenewal } from './yard-renewal.ts';
import type { PlantedBank } from './planted-ground.ts';
import type { PavedPlot } from './block-paving.ts';
import { courtDriveWidth } from './street-surface.ts';

export interface KirovPorch {
  canopy: 'folded' | 'glazed' | 'concrete';
  enamel: string;
}

// The surrounding eight blocks go through the ordinary district generator.
export function kirovLayout() {
  const xs = [0, 150, 324, 490],
    zs = [0, 140, 278, 425];
  const blocks: (Block & { fabric: 'micro' | 'estate' })[] = [],
    streets: Street[] = [];
  const width = (lanes: number) => roadWidth(roadTypeForLanes(lanes));
  for (const [j, z] of zs.entries())
    for (const [i, x] of xs.entries()) {
      const a = { x, z },
        b = { x: xs[i + 1], z },
        c = { x: xs[i + 1], z: zs[j + 1] },
        d = { x, z: zs[j + 1] };
      if (i < 3) streets.push({ a, b, width: width(j === 1 ? 2 : 1), kind: j === 1 ? 'avenue' : 'street' });
      if (j < 3) streets.push({ a, b: d, width: width(1), kind: 'street' });
      if (i < 3 && j < 3)
        blocks.push({
          id: blocks.length,
          fabric: i === 2 ? 'estate' : 'micro',
          poly: [a, b, c, d],
          widths: [width(j === 1 ? 2 : 1), width(1), width(j === 0 ? 2 : 1), width(1)].map(
            (full) => full / 2,
          ),
        });
    }
  return { blocks, streets, width: 490, height: 425 };
}

export function kirovYard(block: Block, seed: number, fiveStorey = false) {
  const rnd = зерно(seed ^ 0x7d150);
  const origin = block.poly[0];
  const at = (u: number, v: number): P => ({ x: origin.x + u, z: origin.z + v });
  const box = (x0: number, z0: number, x1: number, z1: number) => [
    at(x0, z0),
    at(x1, z0),
    at(x1, z1),
    at(x0, z1),
  ];
  const gate = 25 + rnd() * 8,
    farGate = 151 + rnd() * 5;
  const lane = 59 + rnd() * 5,
    front = lane - ((fiveStorey ? 12.35 : 8.2) + rnd() * 0.5),
    walk = front + 4.65;
  const veranda = (gate + farGate) / 2;
  const low = gate + 11,
    high = farGate - 8,
    sectionCount = 5 + Math.floor(rnd() * 2);
  const doorXs = Array.from(
    { length: sectionCount },
    (_, i) => low + ((high - low) * (i + 0.5)) / sectionCount,
  );
  const doors = doorXs.map((x) => at(x, front));
  const houses: Building[] = [
    { id: 'kirov-slab', kind: 'house', floors: fiveStorey ? 5 : 12, poly: box(low, front - 15, high, front), doors },
    {
      id: 'kirov-stores',
      kind: 'shop',
      floors: 1,
      poly: box(low, 14, high - 8, 27),
      doors: [at(veranda, 14)],
    },
    {
      id: 'kirov-wing',
      kind: 'house',
      floors: fiveStorey ? 5 : 9,
      poly: box(15, 107, 115, 123),
      doors: [at(42, 107), at(89, 107)],
    },
    { id: 'kirov-tower', kind: 'house', floors: fiveStorey ? 9 : 16, poly: box(128, 96, 151, 123), doors: [at(140, 96)] },
  ];
  // A second use for the ground across the drive. Its access comes from the
  // same pedestrian crossing as the play court, without a path through parking.
  const layoutRandom = зерно(seed ^ 0x7d483);
  const recreation = layoutRandom() < 0.53 ? 'pitch' : 'garden';
  const accessDraw = layoutRandom();
  const accessType = accessDraw < 1 / 3 ? 'turnaround' : accessDraw < 2 / 3 ? 'corner' : 'loop';
  const loop = accessType === 'loop', corner = accessType === 'corner', terminal = accessType === 'turnaround';
  const crossing = 60, turn = 119, terminus = Math.max(turn + 10, doorXs[doorXs.length-1] + 1.4);
  const westWing = fiveStorey && !corner;
  if (westWing) houses.push({
    id:'kirov-end-wing',kind:'house',floors:5,poly:box(8.7,73.4,19.5,99.8),
    doors:[at(19.5,81.4),at(19.5,93.2)]
  });
  if (fiveStorey) for (const h of houses) if (h.kind === 'house' && h.floors === 5) h.series='five-storey-brick';
  const headZ = Math.min(lane+8,70), headHalf = 6;
  const frontGates = loop ? [gate, farGate] : [gate];
  const restWest = gate + 4.4, restEast = 57.6;
  const westUse = terminal && recreation === 'pitch' ? 'play' : recreation;
  const eastUse = westUse === 'play' ? 'pitch' : 'play';
  const yards: Yard[] = [
    { kind: eastUse, poly: box(65, 79, terminal ? 96 : 91, 97) },
    { kind: westUse, poly: [at(restWest,78), at(restEast-2.7,78), at(restEast,80.7), at(restEast,96), at(restWest,96)] },
  ];
  const ring = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) / 2),
  );
  const links: Link[] = [];
  const path = (points: P[], kind: Link['kind'], widthM?: number, finish?: Link['finish']) => {
    for (let i = 1; i < points.length; i++) links.push({ a: points[i - 1], b: points[i], kind, widthM, finish });
  };
  const streetWalk = block.widths[0] + sidewalkWidth(block.widths[0]) / 2;
  path(
    [
      ring[0],
      at(gate, streetWalk),
      at(veranda, streetWalk),
      at(farGate, streetWalk),
      ring[1],
      ...(corner ? [{x:ring[1].x,z:at(0,lane).z}] : []),
      ...ring.slice(2),
      ring[0],
    ],
    'sidewalk',
  );
  // Bend once behind the street-front building, then serve every front door in sequence.
  const lots: ParkingCourt[] = [];
  for (const x of frontGates) path([at(x, 0), at(x, streetWalk), at(x, walk), at(x, lane)], 'drive');
  if (!loop) path([at(farGate, streetWalk), at(farGate,walk)], 'foot');
  if (corner) {
    const side = block.poly[1].x - origin.x;
    path([at(side,lane), {x:ring[1].x,z:at(0,lane).z}, at(farGate,lane)], 'drive');
    path([at(farGate,walk),at(farGate,lane)], 'foot');
  }
  const stops = [gate, crossing, turn, terminal ? terminus : farGate];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1],
      b = stops[i];
    const driveIndex = links.length;
    path([at(a, lane), at(b, lane)], 'drive');
    const parallel = terminal || i < stops.length - 1;
    const pitch = parallel ? 6.4 : 2.65;
    const start = a + 5,
      count = Math.floor((b - start - 4) / pitch);
    if (count < 1) continue;
    const inner = lane + courtDriveWidth / 2,
      outer = inner + (parallel ? 2.8 : 5.25);
    const spaces = Array.from({ length: count }, (_, j) => {
      const x = start + j * pitch;
      return {
        poly: box(x, inner, x + pitch, outer),
        at: at(x + pitch / 2, (inner + outer) / 2),
        headingRad: parallel ? 0 : Math.PI / 2,
      };
    });
    const mid = (a + b) / 2;
    lots.push({
      markings: 'none',
      layout: parallel ? 'parallel' : undefined,
      spaces,
      aisle: box(start, lane - 2.4, start + count * pitch, inner),
      connection: {
        driveIndex,
        at: at(mid, lane),
        aisleAt: at(mid, lane),
        poly: box(mid - 1, lane - 2.4, mid + 1, inner),
      },
      outerCurb: { a: at(start, outer), b: at(start + count * pitch, outer), widthM: 0.15, riseM: 0.1 },
    });
  }
  if (terminal) {
    // Keep the turning head beyond the last stair, with a footway to the next street.
    path([at(terminus,lane), at(terminus,headZ)], 'drive');
    path([at(terminus-headHalf,headZ),at(terminus,headZ),at(terminus+headHalf,headZ)], 'drive');
    path([at(turn,74),at(terminus+10,74),at(farGate,walk)], 'foot');
  }
  path([at(veranda, 14), at(veranda, streetWalk)], 'foot');
  const walkNodes = [gate, ...doorXs, crossing, turn, farGate].sort((a, b) => a - b);
  path(
    walkNodes.map((x) => at(x, walk)),
    'foot',
  );
  doorXs.forEach((x) => path([at(x, front), at(x, front + 1.2), at(x, walk)], 'foot'));
  for (const x of [crossing, turn]) {
    path([at(x, walk), at(x, lane), at(x, 74)], 'foot');
    path(x===turn ? [at(x,74),at(x,94.15),at(x,101)] : [at(x,74),at(x,101)], 'foot', 2.25, 'asphalt');
  }
  path([at(crossing, 74), at(78, 74), at(turn, 74)], 'foot', 2.1, 'asphalt');
  path([at(78, 74), at(78, 80)], 'foot', fiveStorey ? 1.65 : undefined, fiveStorey ? 'asphalt' : undefined);
  path([at(crossing, 74), at((restWest + restEast) / 2, 74),
    at((restWest + restEast) / 2, 79)], 'foot', 1.85, 'asphalt');
  path(
    [42, crossing, 89, turn].map((x) => at(x, 101)),
    'foot', 2.05, 'asphalt',
  );
  if (westWing) {
    for (const z of [81.4,93.2]) path([at(19.5,z),at(21.75,z)], 'foot',1.72,'asphalt');
    path([at(21.75,81.4),at(21.75,93.2),at(21.75,98.8),at(24.6,101),at(42,101)], 'foot',1.8,'asphalt');
  }
  path([at(42, 107), at(42, 101)], 'foot');
  path([at(89, 107), at(89, 101)], 'foot');
  path([at(turn,94.15),at(140,94.15),at(140,96)], 'foot',1.8,'asphalt');
  // The paths behind the recreation plots also serve the rear stairwells.
  // Feed them from the side streets, keeping traffic out of the play area.
  const east=block.poly[1].x-origin.x;
  path([at(0,102.2),at(23.6,102.2),at(34,101.7),at(42,101.7),at(89,101.7),at(92,101.7)],'drive',3.4);
  if(westWing) path([at(23.6,102.2),at(23.6,93.2),at(23.6,81.4)],'drive',3.4);
  path([at(east,94.05),at(140,94.05),at(137.6,94.05)],'drive',3.2);
  const banks: PlantedBank[] = [];
  const soilMargins: P[][] = [];
  const islands: P[][] = [],
    trees: CourtyardTree[] = [],
    shrubs: { at: P; heightM: number; lilac: boolean }[] = [];
  const rails: { a: P; b: P }[] = [],
    curbEdges: { a: P; b: P; height: number; endHeight?: number }[] = [];
  const plants = зерно(seed ^ 0x7bc46a);
  function garden(x0: number, z0: number, x1: number, z1: number, withRail = false, facingDrive = 0) {
    const bevel = Math.min(1.05, (x1 - x0) / 4, (z1 - z0) / 4);
    const poly = [
      [x0 + bevel, z0],
      [x1 - bevel, z0],
      [x1, z0 + bevel],
      [x1, z1 - bevel],
      [x1 - bevel, z1],
      [x0 + bevel, z1],
      [x0, z1 - bevel],
      [x0, z0 + bevel],
    ].map(([x, z]) => at(x, z));
    if (facingDrive || (z0 > 100 && z1 - z0 < 5)) {
      soilMargins.push(poly);
      registerBank(x0+0.12,z0+0.13,x1-0.12,z1-0.13, facingDrive === 1 ? 0.21 : 0.29);
    }
    islands.push(poly);
    poly.forEach((a, i) => curbEdges.push({ a, b: poly[(i + 1) % poly.length], height: 0.115 }));
    if (withRail) rails.push({ a: at(x0 + 0.9, z0 + 0.35), b: at(x1 - 0.9, z0 + 0.35) });
    const alongX = x1 - x0 >= z1 - z0,
      length = alongX ? x1 - x0 : z1 - z0,
      breadth = alongX ? z1 - z0 : x1 - x0;
    if (breadth < 2.3) return;
    let t = 1.65 + plants() * Math.min(5, length * 0.18);
    let mature = true;
    while (t < length - 1.35) {
      // Roots stay inside the bevel and behind the fence even when a crown spans the lane.
      const across = 0.9 + plants() * (breadth - 1.8);
      const x = alongX ? x0 + t : x0 + across,
        z = alongX ? z0 + across : z0 + t;
      if (breadth > 2.6) {
        const heightM = mature ? 12.5 + plants() * 4.6 : 5.2 + plants() * 3.8;
        const trained = !!facingDrive && mature;
        const pick = plants();
        const species = mature
          ? pick < 0.16
            ? 'birch'
            : pick < 0.59
              ? 'linden'
              : 'maple'
          : pick < 0.38
            ? 'birch'
            : 'rowan';
        trees.push({
          at: at(x, z),
          heightM,
          crownM: heightM * (trained ? 0.79 : 0.6),
          species,
          crownHeading: trained ? (facingDrive * Math.PI) / 2 + (plants() - 0.5) * 0.49 : undefined,
        });
      }
      if (plants() < 0.74)
        shrubs.push({
          at: at(alongX ? x + 0.44 : x, alongX ? z : z + 0.44),
          heightM: 0.69 + plants() * 1.03,
          lilac: plants() < 0.22,
        });
      // Older planting groups have understory between them and an occasional long break.
      const companion: boolean = mature && plants() < 0.4;
      t += companion ? 3.3 + plants() * 2.9 : 6.3 + plants() * 7.8;
      mature = !companion;
    }
  }
  // The concrete shell belongs to one series of flats. Replacements accumulate
  // per stairwell, so the hood, infill and yard furniture use the same local design.
  const joinery = зерно(seed ^ 0x7d00461);
  const canopyTypes = ['folded', 'glazed', 'concrete'] as const;
  const paints = {
    folded: ['#566c61', '#516158'],
    glazed: ['#704e43', '#53666c'],
    concrete: ['#424647', '#464c49'],
  };
  const entrances: Record<string, KirovPorch[]> = {};
  for (const house of houses.filter((h) => h.kind === 'house')) {
    let choice = (seed + Object.keys(entrances).length) % canopyTypes.length;
    const step = joinery() < 0.5 ? 1 : 2;
    entrances[house.id] = house.doors.map((_, i) => {
      if (i) choice = (choice + (i % 3 === 0 ? 1 + Math.floor(joinery() * 2) : step)) % 3;
      const canopy = canopyTypes[choice];
      return { canopy, enamel: paints[canopy][Math.floor(joinery() * 2)] };
    });
  }
  const planters: P[] = [];
  const clearances = entrances['kirov-slab'].map(({ canopy }) => ({
    left: canopy === 'folded' ? 3.4 : canopy === 'concrete' ? 2.4 : 1.55,
    right: canopy === 'glazed' ? 3.2 : canopy === 'concrete' ? 2.45 : 1.5,
  }));
  const seats: CourtSeat[] = [];
  for (let i = 0; i < doorXs.length - 1; i++) {
    const a = doorXs[i] + clearances[i].right,
      b = doorXs[i + 1] - clearances[i + 1].left;
    garden(a, front + 0.4, b, walk - 0.88, false, 1);
    rails.push({ a: at(a + 0.05, walk - 0.93), b: at(b - 0.05, walk - 0.93) });
    rails.push({ a: at(b - 0.05, walk - 0.93), b: at(b - 0.05, front + 1.15) });
  }
  doors.forEach((door, i) => {
    const { canopy } = entrances['kirov-slab'][i];
    const perpendicular = canopy === 'concrete',
      side = canopy === 'folded' ? -1 : 1;
    const angle = perpendicular ? Math.PI / 2 : 0,
      length = perpendicular ? 1.86 : 1.55;
    const seat = {
      x: door.x + side * (perpendicular ? 1.83 : 1.65),
      z: door.z + (perpendicular ? 2.68 : 1.95),
    };
    const bin = {
      x: seat.x + side * (perpendicular ? 0.04 : 1.0),
      z: seat.z + (perpendicular ? 1.21 : 0.04),
    };
    seats.push({
      building: 'kirov-slab',
      door: i,
      at: seat,
      angle,
      length,
      bin,
      footprints: [rect(seat, angle, length, 0.56), rect(bin, 0, 0.37, 0.37)],
    });
    if (canopy === 'concrete') planters.push({ x: door.x - 1.42, z: door.z + 2.85 });
  });
  for (const [a, b] of [
    [low + 0.2, doorXs[0] - clearances[0].left],
    [doorXs[doorXs.length - 1] + clearances[clearances.length - 1].right, high - 0.2],
  ]) {
    garden(a, front + 0.4, b, walk - 0.88, false, 1);
    rails.push({ a: at(a + 0.1, walk - 0.93), b: at(b - 0.1, walk - 0.93) });
  }
  if (fiveStorey) {
    // At the older slabs the service lane and the path at the doors have
    // different edges. Interrupt the planting at stairwells and crossings.
    const end=terminal ? terminus-3.1 : high;
    const gaps=[low-1.6,...[crossing,turn,...doorXs].filter(x=>x>low+2 && x<end-2),end+1.6].sort((a,b)=>a-b);
    for(let i=1;i<gaps.length;i++) {
      const a=gaps[i-1]+1.6,b=gaps[i]-1.6;
      if(b-a<2.8) continue;
      garden(a,walk+1.08,b,lane-2.71,false,1);
      if (b-a>9) rails.push({a:at(a+.50,walk+1.09),b:at(b-.6,walk+1.09)});
    }
  }
  const streetBack = block.widths[0] + sidewalkWidth(block.widths[0]);
  garden(8, streetBack + 1, gate - 4, lane - 3, true);
  garden(farGate + (loop ? 3.35 : 1.65), streetBack + 0.4, 167, lane - 3.1, false);
  if (!loop) garden(farGate-2.95,streetBack+1.1,farGate-1.35,walk-1.5,true);
  if (terminal) {
    const approachX = farGate + (terminus+10-farGate)*(lane+1-walk)/(74-walk);
    garden(terminus+3.1,lane-1.6,approachX-1.55,lane+1.0,true);
    garden(farGate+1.8,lane+2.8,166,72,false);
  }
  garden(farGate - 14.5, streetBack + 0.6, farGate - 3.25, 28.7, false);
  garden(farGate - 7.4, 29.3, farGate - 3.25, walk - 1.5, false);
  garden(gate + 4, lane + 5.4, crossing - 1.8, 73, false, -1);
  garden(crossing + 1.8, lane + 5.4, turn - 1.8, 73, false, -1);
  garden(gate + 4, 30, farGate - 8, front - 16);
  if (westWing) garden(9,lane+3,gate-3,72.7,true);
  else garden(9, lane + 3, gate - 3, 100, true);
  if (recreation === 'garden') {
    // The paved path crosses the quiet court between two planted beds.
    const middle = (restWest + restEast) / 2;
    garden(restWest + 0.4, 79.4, middle - 2.4, 94.6, false);
    garden(middle + 2.4, 79.4, restEast - 0.4, 94.6, false);
    addQuietSeat(middle + 1.65, 86);
    addQuietSeat(middle - 1.65, 91);
    path([at(middle,79), at(middle,86.6), at(middle,91.6), at(middle,101)], 'foot', 1.8, 'asphalt');
    for (const [height,side] of [[86.6,1],[91.6,-1]]) {
      path([at(middle,height), at(middle+side*2.15,height)], 'foot', 3.2, 'asphalt');
    }
    path([at(middle, 101), at(42, 101)], 'foot');
  }

  function addQuietSeat(x: number, z: number, angle = Math.PI / 2) {
    const p = at(x, z), bin = at(x + 1.6*Math.cos(angle), z + 1.6*Math.sin(angle));
    seats.push({building: 'kirov-wing', door: 0, at:p, bin, angle, length: 1.85,
      footprints: [rect(p, angle, 1.85, 0.56), rect(bin, 0, 0.37, 0.37)]});
  }
  garden(terminal ? 98 : 93, 78, turn - 3, 98, true);
  garden(turn + 4, 76, 151, 92, true);
  garden(118, 106, 125, 124);
  garden(63, 76, 76, 77.7,false,fiveStorey ? 1 : 0);
  garden(80, 76, 91, 77.7,false,fiveStorey ? 1 : 0);
  garden(9, 104.1, 37, 105.8);
  garden(45, 103.55, 85, 105.8);
  garden(94.2, 103.55, 115, 105.8);
  // The paths divide the recreation court into banks, a waiting bay and gate
  // throats. Keep roots on the land side of each clear foot route.
  const gateWalk = (restWest+restEast)/2;
  const understory = зерно(seed ^ 0x2210ee);
  function registerBank(x0:number,z0:number,x1:number,z1:number,rise:number) {
    const alongZ = z1-z0 > x1-x0;
    const bank = {corner:at(x0,z0), alongZ, length:Math.max(x1-x0,z1-z0),
      width:Math.min(x1-x0,z1-z0), rise, roots:[] as P[], seed:(seed+Math.round(x0*111+z0*41))>>>0};
    banks.push(bank);
    return bank;
  }
  function plantedStrip(x0:number,z0:number,x1:number,z1:number,rise:number,counts:number[]) {
    const bank = registerBank(x0,z0,x1,z1,rise);
    for (const [j,fraction] of counts.entries()) {
      const along = bank.length*fraction, across=bank.width*(0.39+0.22*understory());
      const x=x0+(bank.alongZ?across:along), z=z0+(bank.alongZ?along:across);
      const heightM= j===1 ? 7.6+understory()*2.2 : 13.5+understory()*3.2;
      trees.push({at:at(x,z), species:j===1?'rowan':understory()<0.45?'linden':'maple',heightM,crownM:heightM*0.68});
    }
    for (let u=0.9+understory(); u<bank.length-0.8; u+=1.3+understory()*2.1) {
      const v=bank.width*(0.45+0.32*understory());
      shrubs.push({at:at(x0+(bank.alongZ?v:u),z0+(bank.alongZ?u:v)),
        heightM:0.68+0.75*understory(),lilac:understory()<0.18});
    }
  }
  const playEntry = westUse === 'play', sideSeat = westUse === 'pitch';
  const gateShoulder = gateWalk - (playEntry ? 5.3 : 1.25);
  plantedStrip(restWest+0.2,75.15,gateShoulder,77.92,0.31, westUse==='garden' ? [] : [0.38]);
  plantedStrip(gateWalk+1.25,75.15,58.74,77.92,0.42, sideSeat ? [0.78] : playEntry ? [] : [0.19]);
  plantedStrip(57.7,sideSeat ? 84.8 : 81.15,58.8,96.9,0.19,[]);
  plantedStrip(restWest+0.3,96.3,58.5,99.9,0.48,[0.18,0.52,0.85]);
  plantedStrip(61.5,79.8,64.78,98.7,0.37,[0.15,0.48,0.89]);
  plantedStrip(65,97.28,terminal?96:91,99.8,0.31,[0.29,0.76]);
  plantedStrip(restWest-6.7,78.1,restWest-0.4,97.4,0.45,[0.17,0.56,0.84]);
  // Earth continues under the canopy up to the stone edge and the fence.
  // Leave the gate throat and the seating pocket clear.
  soilMargins.push(
    [at(restWest-0.18,74.9),at(gateShoulder+0.34,74.9),at(gateShoulder+0.34,78),at(restWest-0.18,78)],
    [at(gateWalk+0.91,74.9),at(58.96,74.9),at(58.96,81.0),at(restEast,81.0),
      at(restEast,80.7),at(restEast-2.7,78),at(gateWalk+0.91,78)],
    box(restEast,sideSeat ? 84.68 : 81.0,58.96,99.95),box(restWest-0.13,96,restEast,99.95),
    box(61.06,78.95,65,99.95),box(65,97,terminal?96:91,99.95));
  function edging(points: P[]) {
    for(let i=1;i<points.length;i++) curbEdges.push({a:points[i-1],b:points[i],height:0.19});
  }
  edging([at(gateWalk+1.08,74.99),at(58.36,74.99),at(58.89,75.52),at(58.89,80.92)]);
  edging([at(58.89,84.75),at(58.89,98.95),at(58.42,99.86),at(restWest+0.5,99.86)]);
  edging([at(gateShoulder+0.17,74.99),at(restWest+0.2,74.99)]);
  edging([at(61.11,79.18),at(61.11,99.43),at(61.68,99.86),at(64.86,99.86)]);
  rails.push({a:at(gateWalk+1.65,75.31),b:at(57.9,75.31)});
  if (sideSeat) addQuietSeat(58.44,82.65);
  else edging([at(58.89,80.92),at(58.89,84.75)]);
  if (playEntry) addQuietSeat(gateWalk-3.70,76.32,0);
  for (const b of banks) {
    const xmax=b.corner.x+(b.alongZ?b.width:b.length), zmax=b.corner.z+(b.alongZ?b.length:b.width);
    b.roots=trees.map(t=>t.at).filter(p=>p.x>=b.corner.x-0.3 && p.x<=xmax+0.3 &&
      p.z>=b.corner.z-0.3 && p.z<=zmax+0.3);
  }
  const pavement: PavedPlot[] = [];
  // Each walk panel is split at both shoulders of its actual dropped kerb.
  const dropCentres = [gate, crossing, turn, farGate,...doorXs];
  const dropHalf = [2.6, 1.05, 1.05, 2.6,...doorXs.map(()=>1.05)];
  const walkRise = (u: number) =>
    0.052 +
    0.132 * Math.min(1, ...dropCentres.map((x, i) => Math.max(0, (Math.abs(x - u) - dropHalf[i]) / 1.4)));

  const addPavement = (poly: P[], material: PavedPlot['material'], grade?: PavedPlot['grade']) => {
    const region = subtract(
      polygon([poly]),
      polygon([...houses.map((h) => h.poly), ...islands, ...yards.map((y) => y.poly)]),
    );
    for (const outline of region.filter((r) => signedArea([r]) > 0)) {
      const holes = region.filter((r) => signedArea([r]) < 0 && inside(r[0], outline));
      pavement.push({ material, outline, holes, bearing: 0, grade });
    }
  };
  addPavement(box(7, streetBack, 166, front - 15), 'sidewalk');
  addPavement(box(7, front - 15, 166, front), 'sidewalk');
  const cuts = [
    7,
    166,
    ...dropCentres.flatMap((x, i) => [
      x - dropHalf[i] - 1.4,
      x - dropHalf[i],
      x + dropHalf[i],
      x + dropHalf[i] + 1.4,
    ]),
  ].sort((a, b) => a - b);
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1],
      b = cuts[i];
    addPavement(box(a, front, b, lane - 2.48), 'asphalt', {
      x0: at(a, 0).x,
      x1: at(b, 0).x,
      y0: walkRise(a),
      y1: walkRise(b),
    });
    if (a >= gate + 2.59 && b <= farGate - 2.59)
      curbEdges.push({
        a: at(a, lane - 2.48),
        b: at(b, lane - 2.48),
        height: walkRise(a),
        endHeight: walkRise(b),
      });
  }
  const roadEnd = terminal ? terminus+courtDriveWidth/2 : 166;
  addPavement(box(7, lane - 2.4, roadEnd, 73), 'asphalt');
  if (terminal) {
    const half = courtDriveWidth/2, armEnd = terminus+headHalf+half;
    addPavement(box(roadEnd,lane-half,166,headZ-half),'sidewalk');
    addPavement(box(roadEnd,headZ-half,armEnd,headZ+half),'asphalt');
    addPavement(box(armEnd,headZ-half,166,headZ+half),'sidewalk');
    addPavement(box(roadEnd,headZ+half,166,73),'sidewalk');
    curbEdges.push({a:at(roadEnd,lane-half),b:at(roadEnd,headZ-half),height:0.115});
    curbEdges.push({a:at(armEnd,headZ-half),b:at(armEnd,headZ+half),height:0.115});
  }
  if (sideSeat) addPavement(box(57.78,81.0,59.7,84.68), 'asphalt');
  if (playEntry) addPavement(box(gateShoulder+0.34,74.87,gateWalk-0.63,78.0), 'asphalt');
  for (const x of [42,89]) addPavement(box(x-2.15,104.1,x+1.75,107), 'asphalt');
  addPavement(box(137.8,93.65,142.05,96), 'asphalt');
  // Quarter-circle kerb returns sweep the turning car from the public roadway
  // into the 4.8 m drive. The cross-block walk remains open behind the return.
  const flares: P[][] = [];
  const mouths = frontGates.map(x => (u:number,v:number) => at(x+u,block.widths[0]+v));
  if (corner) mouths.push((u,v) => at(block.poly[1].x-origin.x-block.widths[1]-v,lane+u));
  for (const mouth of mouths)
    for (const sign of [-1, 1]) {
      const radius = 2.7,
        half = courtDriveWidth / 2;
      const curve = Array.from({ length: 9 }, (_, i) => {
        const t = (i * Math.PI) / 16;
        return mouth(sign*(half+radius-radius*Math.sin(t)),radius-radius*Math.cos(t));
      });
      flares.push([mouth(sign*half,0), ...curve]);
      for (let i = 1; i < curve.length; i++) curbEdges.push({ a: curve[i - 1], b: curve[i], height: 0.108 });
    }
  const walkEntries = doorXs.map((x) => ({ ...at(x - 4.9, walk + 0.5), yaw: -0.21 }));
  const signs = frontGates.map(x => ({...at(x-3.25,streetBack+2.1),facing:{x:0,z:-1}}));
  if (corner) signs.push({...at(ring[1].x-origin.x-2.9,lane-3.25),facing:{x:1,z:0}});
  return {
    fiveStorey,
    renewal:fiveStorey ? yardRenewal(origin,lane,gate,terminal ? terminus : farGate,doorXs,walk,seed) : undefined,
    signs,
    accessType,
    entrances,
    planters,
    buildings: houses,
    yards,
    links,
    lots,
    pavement,
    flares,
    trees,
    shrubs,
    seats,
    curbEdges,
    banks,
    soilMargins,
    rails,
    views: {
      street: { ...at((loop ? farGate : gate) - 23, block.widths[0] - 1.8), yaw: 0.12 },
      gate: { ...at((loop ? farGate : gate) - 0.85, block.widths[0] - 4.3), yaw: 1.48 },
      drive: { ...at(gate + 8, lane), yaw: 0.01 },
      junction: { ...at(turn - 9, lane), yaw: 0.01 },
      walk: walkEntries[0],
      alley: {...at(doorXs[doorXs.length-1]+6.4,walk+0.2),yaw:Math.PI+0.12},
      playGate: {...at(westUse==='play'?gateWalk:78,73.75),yaw:Math.PI/2+0.07},
      walkEntries,
      court: { ...at(crossing + 0.4, 75.4), yaw: 2.45 },
      play: { ...at(crossing + 2, 74), yaw: 0.4 },
    },
  };
}
