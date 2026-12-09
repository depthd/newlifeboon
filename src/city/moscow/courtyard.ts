import {
  area,
  center,
  cross,
  dist,
  inside,
  inset,
  mix,
  project,
  rect,
  segmentDistance,
  sidewalkWidth,
  type Block,
  type Building,
  type P,
  type Random,
  type Yard,
} from './geometry.ts';
import type { CourtProfile } from './court-profile.ts';
import { courtDriveWidth, driveRuns } from './street-surface.ts';
import type { Link } from './access.ts';

export type { Link } from './access.ts';

export const parkingPavementRise = 0.048;

/** Angles are radians from +x towards +z. Polygons are open rings in metres. */
export interface ParkingSpace {
  poly: P[];
  at: P;
  headingRad: number; // Points towards the nose of a parked car.
}
export interface ParkingCourt {
  /** Bay interpreted from the dated Vilnius orthophoto. Occupancy is generated. */
  sourceBayId?: string;
  kerbside?: true;
  visitor?: true;
  markings?: 'none';
  layout?: 'parallel'; // Omitted on the perpendicular courts.
  outerCurb?: { a: P; b: P; widthM: number; riseM: number };
  spaces: ParkingSpace[];
  aisle: P[]; // Parallel pockets share this part of an existing through drive.
  connection: {
    driveIndex: number; // Index into the original links array.
    at: P; // On that drive centreline.
    aisleAt: P; // On the aisle centreline.
    poly: P[]; // Entry throat, or approach on the shared drive for a parallel row.
  };
}
/** Horizontal radii of the foliage envelope in its own axes. */
export interface PlantSpread {
  along: number;
  across: number;
  heading: number;
}
export interface CourtyardShrub {
  at: P;
  heightM: number;
  lilac: boolean;
  spread?: PlantSpread;
}
export interface CourtyardTree {
  spread?: PlantSpread;
  survey?: import('./minties-trees.ts').TreeSurvey;
  at: P;
  streetRow?: true;
  crownHeading?: number; // Mature tree growing towards the open side of a drive, radians from +x.
  crownM: number; // Diameter.
  heightM: number;
  species: 'linden' | 'birch' | 'maple' | 'rowan';
}
export function trunkDiameter(tree: CourtyardTree) {
  return tree.survey?.trunkM || (tree.survey?.trunkOnly ? 0.12 : tree.crownM * 0.06);
}
export interface YardEquipment {
  wornPlay?: boolean;
  at: P;
  kind:
    | 'slide' | 'toddler-house' | 'bridge-tower' | 'swing' | 'nest-swing'
    | 'sandbox' | 'shaded-sandbox' | 'spring-rider' | 'rope-pyramid' | 'hopscotch'
    | 'pull-up-bars' | 'parallel-bars' | 'exercise-bench' | 'goal'
    | 'ping-pong' | 'shade-bench' | 'drying-frame' | 'court-bench';
  yardIndex: number;
  headingRad: number; // Local length axis; goals face into the field.
  lengthM: number;
  widthM: number;
  clearRadiusM: number; // Reserved disc including the equipment footprint.
  pitch?: P[]; // Four checked touchline corners, carried by the first of the two goals.
  finish: 'junior' | 'active' | 'sport';
}
export interface CourtyardDetails {
  parking: ParkingCourt[];
  trees: CourtyardTree[];
  equipment: YardEquipment[];
  shrubs: CourtyardShrub[];
}

// Link stores centre lines only. These half-widths reserve the rendered path and its edge.
const pathRadius: Record<Link['kind'], number> = { drive: 3, foot: 1.25, sidewalk: 1.8, crossing: 2.25 };
type Shape = { points: P[]; pad: number; x0: number; x1: number; z0: number; z1: number };
export function shape(points: P[], pad = 0): Shape {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x);
    z1 = Math.max(z1, p.z);
  }
  return { points, pad, x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad };
}
export function nearBoxes(a: Shape, b: Shape) {
  return a.x1 >= b.x0 && a.x0 <= b.x1 && a.z1 >= b.z0 && a.z0 <= b.z1;
}
function edgeDistance(p: P, poly: P[]) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++)
    d = Math.min(d, dist(p, project(p, poly[i], poly[(i + 1) % poly.length])));
  return d;
}
export function conflict(a: Shape, b: Shape) {
  if (!nearBoxes(a, b)) return false;
  const p = a.points,
    q = b.points,
    gap = a.pad + b.pad + 1e-6;
  if ((q.length >= 3 && inside(p[0], q)) || (p.length >= 3 && inside(q[0], p))) return true;
  if (p.length === 1) return edgeDistance(p[0], q) <= gap;
  if (q.length === 1) return edgeDistance(q[0], p) <= gap;
  for (let i = 0; i < (p.length === 2 ? 1 : p.length); i++) {
    for (let j = 0; j < (q.length === 2 ? 1 : q.length); j++) {
      if (segmentDistance(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length]) <= gap) return true;
    }
  }
  return false;
}
const offset = (p: P, u: P, x: number, z: number): P => ({
  x: p.x + u.x * x - u.z * z,
  z: p.z + u.z * x + u.x * z,
});
const vector = (a: P, b: P): P => ({ x: b.x - a.x, z: b.z - a.z });
const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
function unit(a: P, b: P): P {
  const d = dist(a, b);
  return { x: (b.x - a.x) / d, z: (b.z - a.z) / d };
}
type Drive = { a: P; b: P; index: number };

// Clip at the kerb (not the inner sidewalk edge) so a single long drive can have
// two street gates even when neither of its original endpoints is in the yard.
function clipDrive(link: Link, index: number, land: P[]): Drive | undefined {
  let lo = 0,
    hi = 1;
  for (let i = 0; i < land.length; i++) {
    const p = land[i],
      q = land[(i + 1) % land.length];
    const a = cross(p, q, link.a),
      b = cross(p, q, link.b);
    if (a < 0 && b < 0) return;
    if (a < 0) lo = Math.max(lo, a / (a - b));
    if (b < 0) hi = Math.min(hi, a / (a - b));
  }
  if ((hi - lo) * dist(link.a, link.b) > 0.08)
    return { a: mix(link.a, link.b, lo), b: mix(link.a, link.b, hi), index };
}

// Node actual intersections (including T junctions and collinear overlaps).
// Shortest gate-to-gate paths exclude dead ends and one-entrance loops.
function throughDrives(links: Link[], land: P[]): Drive[] {
  const drives: Drive[] = [];
  links.forEach((s, i) => {
    if (s.kind !== 'drive') return;
    const d = clipDrive(s, i, land);
    if (d && edgeDistance(mix(d.a, d.b, 0.5), land) > 0.08) drives.push(d);
  });
  const cuts = drives.map(() => [0, 1]);
  for (let i = 0; i < drives.length; i++) {
    const p = drives[i],
      u = vector(p.a, p.b);
    for (let j = i + 1; j < drives.length; j++) {
      const q = drives[j],
        v = vector(q.a, q.b),
        w = vector(p.a, q.a);
      const det = u.x * v.z - u.z * v.x;
      if (Math.abs(det) > 1e-8) {
        const t = (w.x * v.z - w.z * v.x) / det,
          s = (w.x * u.z - w.z * u.x) / det;
        if (t >= 0 && t <= 1 && s >= 0 && s <= 1) {
          cuts[i].push(t);
          cuts[j].push(s);
        }
      }
      for (const [d, ends, k] of [
        [p, q, i],
        [q, p, j],
      ] as const) {
        for (const end of [ends.a, ends.b]) {
          const snap = project(end, d.a, d.b);
          if (dist(end, snap) <= 0.08) cuts[k].push(dist(d.a, snap) / dist(d.a, d.b));
        }
      }
    }
  }
  const points: P[] = [],
    edges: { a: number; b: number; drive: Drive; length: number }[] = [];
  function node(p: P) {
    const n = points.findIndex((q) => dist(p, q) <= 0.08);
    if (n >= 0) return n;
    return points.push(p) - 1;
  }
  drives.forEach((d, i) => {
    const ts = cuts[i].sort((a, b) => a - b);
    for (let k = 1; k < ts.length; k++) {
      const a = mix(d.a, d.b, ts[k - 1]),
        b = mix(d.a, d.b, ts[k]),
        length = dist(a, b);
      if (length <= 0.08) continue;
      const m = node(a),
        n = node(b);
      if (m !== n) edges.push({ a: m, b: n, drive: { a, b, index: d.index }, length });
    }
  });
  const adj = points.map((): number[] => []);
  edges.forEach((e, i) => {
    adj[e.a].push(i);
    adj[e.b].push(i);
  });
  const gates = points.map((p, i) => (edgeDistance(p, land) <= 0.12 ? i : -1)).filter((i) => i >= 0);
  const used = new Set<number>();
  for (let g = 0; g + 1 < gates.length; g++) {
    const start = gates[g],
      length = points.map(() => Infinity),
      prev = points.map(() => -1);
    const done = points.map(() => false);
    length[start] = 0;
    for (;;) {
      let u = -1,
        best = Infinity;
      for (let i = 0; i < points.length; i++)
        if (!done[i] && length[i] < best) {
          best = length[i];
          u = i;
        }
      if (u < 0) break;
      done[u] = true;
      for (const id of adj[u]) {
        const e = edges[id],
          v = u === e.a ? e.b : e.a,
          ds = best + e.length;
        if (ds < length[v]) {
          length[v] = ds;
          prev[v] = id;
        }
      }
    }
    for (const goal of gates.slice(g + 1)) {
      if (dist(points[goal], points[start]) < 8) continue;
      for (let k = goal; prev[k] >= 0; ) {
        const id = prev[k],
          e = edges[id];
        used.add(id);
        k = k === e.a ? e.b : e.a;
      }
    }
  }
  return [...used].map((i) => edges[i].drive);
}

/** Input uses geometry.ts's convex, positively wound block and its per-edge street half-widths.
 * The caller supplies a seeded PRNG in [0,1). All returned indices refer to input arrays. */
export function courtyardDetails(
  block: Block,
  buildings: Building[],
  yards: Yard[],
  links: Link[],
  mode: 'center' | 'micro' | 'estate',
  random: Random,
  barriers: readonly { a: P; b: P }[] = [],
  profile?: CourtProfile,
  visitorLots:ParkingCourt[] = [],
): CourtyardDetails {
  const parking: ParkingCourt[] = [...visitorLots],
    trees: CourtyardTree[] = [],
    equipment: YardEquipment[] = [];
  const shrubs: CourtyardDetails['shrubs'] = [];
  const result = { parking, trees, equipment, shrubs };
  const land = inset(
    block.poly,
    block.widths.map((w) => w + sidewalkWidth(w) + 1),
  );
  if (land.length < 3 || area(land) < 1) return result;
  const range = (a: number, b: number) => a + (b - a) * random();
  const paths = links.map((s) => shape([s.a, s.b], Math.max(pathRadius[s.kind], (s.widthM ?? 0) / 2 + 0.3)));
  const structures = buildings.filter((b) => b.poly.length >= 3).map((b) => shape(b.poly, 1));
  const doors = buildings.flatMap((b) => b.doors.map((p) => shape([p], 2.2)));
  const plots = yards.map((y) => shape(y.poly));
  const hard: Shape[] = [...structures, ...doors, ...paths];
  const carObstacles = [
    ...buildings
      .filter((b) => b.poly.length >= 3)
      .map((b) => shape(b.poly, b.kind === 'school' || b.kind === 'nursery' ? 10 : 6)),
    ...buildings.flatMap((b) => b.doors.map((p) => shape([p], 7))),
    ...yards.filter((y) => y.poly.length >= 3).map((y) => shape(y.poly, y.kind === 'garden' ? 1.5 : 6)),
  ];
  const pavement: Shape[] = visitorLots.flatMap(l=>[l.aisle,...l.spaces.map(s=>s.poly)].map(s=>shape(s,.35)));
  function acceptsCar(s: Shape) {
    const poly = s.points;
    return (
      poly.every((p) => inside(p, land)) &&
      !carObstacles.some((o) => conflict(s, o)) &&
      !pavement.some((o) => conflict(s, o))
    );
  }
  const stations: { at: P; d: Drive; order: number }[] = [];
  const through = throughDrives(links, inset(block.poly, block.widths));
  for (const d of through) {
    const n = Math.ceil(dist(d.a, d.b) / 12);
    for (let i = 0; i < n; i++)
      stations.push({ at: mix(d.a, d.b, (i + range(0.23, 0.77)) / n), d, order: random() });
  }
  stations.sort((a, b) => a.order - b.order);
  const micro = mode !== 'center',
    maxLots = Math.ceil(area(land) / (micro ? 10500 : 15500));
  for (const { at, d } of stations) {
    if (parking.length >= maxLots) break;
    const forward = unit(d.a, d.b),
      firstSide = random() < 0.5 ? 1 : -1,
      firstEnd = random() < 0.5 ? 1 : -1;
    const maxCount = Math.floor(range(4, micro ? 10 : 7));
    let placed = false;
    for (const side of [firstSide, -firstSide]) {
      for (const end of [firstEnd, -firstEnd]) {
        const point = (s: number, n: number) => offset(at, forward, end * s, side * n);
        const box = (s0: number, s1: number, n0: number, n1: number) => {
          const ring = [point(s0, n0), point(s1, n0), point(s1, n1), point(s0, n1)];
          return end * side > 0 ? ring : ring.reverse();
        };
        const throat = box(-2.75, 2.75, 0, 4);
        const mouth = shape(throat, 0.3);
        if (!acceptsCar(mouth)) continue;
        if (
          paths.some((s, i) => {
            if (i === d.index || !conflict(mouth, s)) return false;
            const l = links[i];
            // Allow a tessellated continuation of exactly the same driveway.
            if (l.kind !== 'drive' || dist(l.a, l.b) < 0.08) return true;
            return (
              Math.abs(cross(d.a, d.b, l.a)) / dist(d.a, d.b) > 0.09 ||
              Math.abs(cross(d.a, d.b, l.b)) / dist(d.a, d.b) > 0.09 ||
              dist(at, project(at, l.a, l.b)) > 5.85
            );
          })
        )
          continue;
        for (let count = maxCount; count >= 3; count--) {
          const width = 2.6,
            last = 3 + width * count;
          // The throat meets the aisle before the first bay; both ends have turning room.
          const aisle = box(-3.2, last + 2, 4, 10),
            row = box(3, last, 10, 15.3);
          if (
            ![shape(aisle, 0.3), shape(row, 0.3)].every(
              (s) => acceptsCar(s) && !paths.some((o) => conflict(s, o)),
            )
          )
            continue;
          const spaces: ParkingSpace[] = [];
          const headingRad = Math.atan2(side * forward.x, -side * forward.z);
          for (let j = 0; j < count; j++) {
            const s = 3 + j * width;
            spaces.push({ poly: box(s, s + width, 10, 15.3), at: point(s + width / 2, 12.65), headingRad });
          }
          parking.push({
            spaces,
            aisle,
            connection: { driveIndex: d.index, at, aisleAt: point(0, 7), poly: throat },
          });
          for (const p of [throat, aisle, row]) pavement.push(shape(p, 0.75));
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
  }
  if (mode === 'center') {
    const fixed = [...structures, ...doors, ...plots, ...barriers.map(({ a, b }) => shape([a, b], 0.8))];
    const halfDrive = courtDriveWidth / 2, bayLength = 7.4, bayWidth = 2.5;
    function parallelPocket(d: Drive): ParkingCourt | undefined {
      const length = dist(d.a, d.b);
      const protectedSpace = [...fixed, ...paths.filter((_, i) => {
        const l = links[i];
        return l.kind !== 'drive' || Math.abs(cross(d.a, d.b, l.a)) / length > 0.05 ||
          Math.abs(cross(d.a, d.b, l.b)) / length > 0.05;
      })];
      // The driver reverses from ahead of the stall. Six extra metres on the existing
      // carriageway hold the approach. The entire carriageway stays clear after parking.
      for (const [a, b] of [[d.a, d.b], [d.b, d.a]]) {
        const u = unit(a, b), headingRad = Math.atan2(u.z, u.x);
        const at = (s: number, n: number) => offset(a, u, s, n);
        const box = (s0: number, s1: number, n0: number, n1: number) =>
          [at(s0, n0), at(s1, n0), at(s1, n1), at(s0, n1)];
        for (let count = 3; count >= 1; count--) {
          for (let start = 1; start + count * bayLength + 7 <= length; start += 2) {
            const end = start + count * bayLength;
            const row = box(start, end, halfDrive, halfDrive + bayWidth);
            const aisle = box(start - 0.5, end + 6, -halfDrive, halfDrive);
            const stall = shape(row, 0.15), clearance = shape(aisle, 0.15);
            if (!acceptsCar(stall) || !aisle.every(p => inside(p, land)) ||
                pavement.some(p => conflict(clearance, p)) ||
                protectedSpace.some(p => conflict(clearance, p) || conflict(stall, p))) continue;
            const spaces = Array.from({ length: count }, (_, j) => {
              const s = start + j * bayLength;
              return { poly: box(s, s + bayLength, halfDrive, halfDrive + bayWidth),
                at: at(s + bayLength / 2, halfDrive + bayWidth / 2), headingRad };
            });
            pavement.push(shape(row, 0.75), shape(aisle, 0.75));
            const curbWidth = 0.14, outer = halfDrive + bayWidth - curbWidth / 2;
            return {
              layout: 'parallel', spaces, aisle,
              outerCurb: { a: at(start, outer), b: at(end, outer), widthM: curbWidth, riseM: 0.075 },
              connection: { driveIndex: d.index, at: at(end + 1.5, 0), aisleAt: at(end + 4.5, 0),
                poly: box(end + 0.5, end + 5.5, -halfDrive, halfDrive) },
            };
          }
        }
      }
    }
    let remaining = Math.ceil(area(land) / 14000);
    for (const d of through.slice().sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b))) {
      if (!remaining || dist(d.a, d.b) < 15) break;
      const pocket = parallelPocket(d);
      if (pocket) {
        parking.push(pocket);
        remaining--;
      }
    }
  }
  if (profile) {
    // Use real access branches as well as through streets. Preserve the central
    // carriageway, turning noses, entries, playgrounds and the continuous walk.
    const goal = Math.ceil(area(land) / 10000 * profile.parkingPerHa);
    let capacity = parking.reduce((n,lot)=>n+lot.spaces.length,0);
    const fixed = [...structures,...doors,...plots.filter((_,i)=>yards[i].kind!=='garden'),
      ...barriers.map(f=>shape([f.a,f.b],.5)),...paths];
    const rows = driveRuns(links);
    for (const run of rows) {
      if (capacity >= goal) break;
      const length = dist(run.a,run.b);
      if(length<11)break;
      const u=unit(run.a,run.b),bearing=Math.atan2(u.z,u.x),half=courtDriveWidth/2;
      // A protected pedestrian estate has no drive lines inside its courtyard.
      // Parked cars can therefore occupy only a genuine vehicle approach.
      const obstructions=fixed.filter(o=>nearBoxes(shape([run.a,run.b],11),o));
      for(const side of [1,-1]) {
        let station=3.0;
        while(station<length-4 && capacity<goal){
          const at=(s:number,n:number)=>offset(run.a,u,s,n*side);
          const make=(from:number,to:number,lo:number,hi:number)=>[at(from,lo),at(to,lo),at(to,hi),at(from,hi)];
          let added=0;
          // Nose-in stalls need a deeper pocket and a manoeuvring apron. The
          // slimmer parallel alternative works by a lane in a historic yard.
          const parallelOnly=profile.kind==='passage' && (block.id+Math.floor(station/16))%3!==0;
          for(const parallel of parallelOnly?[true]:[false,true]) {
            const pitch=parallel?6.45:2.7,depth=parallel?2.54:5.35;
            const lip=parallel?half+.32:half+1.05;
            const slots:ParkingSpace[]=[];
            const maxSpaces=Math.min(parallel?5:10,goal-capacity);
            for(let k=0;k<maxSpaces;k++){
              const lo=station+k*pitch,hi=lo+pitch;
              if(hi>length-2.8)break;
              const poly=make(lo,hi,lip,lip+depth),hull=shape(poly,.07);
              const clearance=shape(make(lo,hi,half+.15,lip+depth),.08);
              if(!poly.every(p=>inside(p,land)) || obstructions.some(o=>{
                // The carrier itself is reserved down the centre; omit its own
                // centreline clearance here. Side paths and branches stay clear.
                if(o.points.length===2 && run.parts.some(i=>links[i].a===o.points[0]&&links[i].b===o.points[1]))return false;
                return conflict(clearance,o);
              }) || pavement.some(p=>conflict(hull,p)) || yards.some(y=>y.kind==='garden'&&conflict(hull,shape(y.poly))))break;
              slots.push({poly,at:at((lo+hi)/2,lip+depth/2),headingRad:parallel?bearing:bearing+side*Math.PI/2});
            }
            if(slots.length<(parallel?1:2))continue;
            const end=station+pitch*slots.length,anchor=at((station+end)/2,0);
            const driveIndex=run.parts.reduce((best,i)=>dist(anchor,project(anchor,links[i].a,links[i].b))<dist(anchor,project(anchor,links[best].a,links[best].b))?i:best);
            const aisle=make(station,end,-half,lip),back=lip+depth;
            const lot:ParkingCourt={kerbside:true,layout:parallel?'parallel':undefined,markings:profile.kind==='estate'?undefined:'none',spaces:slots,aisle,
              connection:{at:anchor,driveIndex,aisleAt:at((station+end)/2,half+.1),poly:make(station,end,half-.1,lip)},
              outerCurb:{a:at(station,back),b:at(end,back),widthM:.14,riseM:.10}};
            parking.push(lot);pavement.push(shape(make(station,end,half+.16,back),.22));
            capacity+=slots.length;added=pitch*slots.length;break;
          }
          station+=added?added+2.6:1.75;
        }
      }
    }
  }
  hard.push(...pavement);
  const reserved: Shape[] = [];
  const inDisc = (at: P, r: number, poly: P[]) => inside(at, poly) && edgeDistance(at, poly) > r;
  function fitsItem(item: YardEquipment) {
    const { at, clearRadiusM: r, yardIndex: i } = item,
      disk = shape([at], r);
    return (
      inDisc(at, r, land) &&
      inDisc(at, r, yards[i].poly) &&
      !hard.some((o) => conflict(disk, o)) &&
      !reserved.some((o) => conflict(disk, o)) &&
      !plots.some((o, j) => i !== j && o.points.length >= 3 && conflict(disk, o))
    );
  }
  function addItem(item: YardEquipment) {
    equipment.push(item);
    reserved.push(shape([item.at], item.clearRadiusM));
  }
  // Ordinary yards use a small vocabulary of recognizable activities. The
  // tall bridge and climbing face are for the active zone, while the little
  // house, sand and spring rocker stay at a child's scale near the approach.
  type Kit = readonly [YardEquipment['kind'], number, number, number];
  const bridge: Kit = ['bridge-tower', 6.65, 2.85, 3.96];
  const house: Kit = ['toddler-house', 4.65, 2.72, 3.13];
  const slide: Kit = ['slide', 3.8, 1.5, 2.75];
  const swing: Kit = ['swing', 3.6, 2.4, 3.55];
  const nest: Kit = ['nest-swing', 3.04, 2.36, 3.17];
  const sand: Kit = ['sandbox', 2.3, 2.3, 2.02];
  const shade: Kit = ['shaded-sandbox', 3.04, 2.36, 2.51];
  const spring: Kit = ['spring-rider', 1.05, 0.62, 1.34];
  const net: Kit = ['rope-pyramid', 3.28, 3.28, 2.76];
  const hops: Kit = ['hopscotch', 3.25, 1.58, 1.91];
  const footLinks = links.filter((l) => l.kind === 'foot');

  yards.forEach((yard, yardIndex) => {
    const p = yard.poly, size = area(p);
    if (yard.kind === 'garden' || p.length < 3 || size < 8) return;
    let j = 0;
    for (let i = 1; i < p.length; i++)
      if (dist(p[i], p[(i + 1) % p.length]) > dist(p[j], p[(j + 1) % p.length])) j = i;
    const u = unit(p[j], p[(j + 1) % p.length]),
      v = { x: -u.z, z: u.x },
      angle = Math.atan2(u.z, u.x),
      c = center(p);
    const along = p.map((q) => dot(vector(c, q), u));
    const across = p.map((q) => dot(vector(c, q), v));
    const lo = Math.min(...along), hi = Math.max(...along), near = Math.min(...across), far = Math.max(...across);
    const length = hi - lo, width = far - near;
    const swingSide = block.id % 2 ? 1 : -1;
    let nearestFoot: P | undefined, footGap = Infinity;
    for (const { a, b } of footLinks) {
      const at = project(c, a, b), gap = dist(c, at);
      if (gap < footGap) {
        nearestFoot = at;
        footGap = gap;
      }
    }
    const front = !nearestFoot || dot(vector(c, nearestFoot), v) >= 0 ? 1 : -1;
    // Keep an open approach between the yard entrance and the equipment.
    // The existing links and their full widths are already in hard.
    const arrival = nearestFoot && footGap > 2
      ? shape([nearestFoot, mix(nearestFoot, c, 0.67)], 0.9)
      : undefined;
    const points = [c];
    const nx = Math.min(17, Math.max(2, Math.ceil(length / 1.18)));
    const nz = Math.min(15, Math.max(2, Math.ceil(width / 1.18)));
    for (let x = 0; x < nx; x++)
      for (let z = 0; z < nz; z++) {
        const at = offset(c, u, lo + (x + 0.5) * length / nx, near + (z + 0.5) * width / nz);
        if (inside(at, p)) points.push(at);
      }
    const activities = new Set<YardEquipment['kind']>();
    function place(choices: readonly Kit[], aside: number, toward: number, finish: YardEquipment['finish'], turn = 0, repeat = false) {
      const preferred = offset(c, u, aside * length / 2 * swingSide, toward * width / 2 * front);
      const positions = points.slice().sort((a, b) => dist(a, preferred) - dist(b, preferred));
      for (const [kind, lengthM, widthM, clearRadiusM] of choices) {
        const activity = kind === 'shaded-sandbox' ? 'sandbox' : kind;
        if (activities.has(activity) && !repeat) continue;
        for (const at of positions) {
          if (arrival && conflict(shape([at], clearRadiusM), arrival)) continue;
          const item = { at, kind, yardIndex, headingRad: angle + turn, lengthM, widthM, clearRadiusM, finish };
          if (!fitsItem(item)) continue;
          addItem(item);
          activities.add(activity);
          return;
        }
      }
    }

    if (yard.use==='table-tennis') {
      const table: Kit = ['ping-pong', 2.74, 1.525, 2.85];
      const pair = length >= 14 && width >= 7 && (yard.servedHouses?.length ?? 0) >= 2;
      place([table], pair ? -0.5 : 0, -0.16, 'sport');
      if (pair) place([table], 0.48, -0.16, 'sport', 0, true);
      place([['court-bench',1.8,0.64,1.15]],0.55,0.6,'sport',Math.PI);
      return;
    }
    if (yard.use==='terrace') {
      place([['shade-bench',3.65,2.55,2.43],['court-bench',1.85,0.64,1.18]],-0.31,-0.36,'junior');
      place([['court-bench',1.85,0.64,1.18]],0.48,0.34,'junior',Math.PI);
      return;
    }
    if (yard.use==='household') {
      const frame: Kit = ['drying-frame', 3.45, 1.24, 2.2];
      const shared = size >= 145 && (yard.servedHouses?.length ?? 0) >= 2;
      place([frame], shared ? -0.38 : 0.12, -0.2, 'junior');
      if (shared) place([frame], 0.46, 0.23, 'junior', 0, true);
      place([['court-bench',1.8,0.64,1.15]],-0.6,0.42,'junior');
      return;
    }
    if (yard.kind === 'pitch'||yard.use==='fitness') {
      // Preserve the center of the marked pitch for ball games. If a checked
      // rectangle cannot fit, use the same site for a compact workout area.
      let fieldInstalled = false;
      field: for (const shift of yard.kind==='pitch'?[0, -1.8, 1.8]:[]) {
        for (const trim of [2.4, 4, 6]) {
          if (length - 2 * trim < 9) continue;
          const pair = [lo + trim, hi - trim].map(
            (s, k): YardEquipment => ({
              at: offset(c, u, s, shift),
              kind: 'goal',
              yardIndex,
              headingRad: angle + k * Math.PI,
              lengthM: 1.2,
              widthM: 3,
              clearRadiusM: 2,
              finish: 'sport',
            }),
          );
          if (!pair.every(fitsItem)) continue;
          const mid = mix(pair[0].at, pair[1].at, 0.5);
          const span = dist(pair[0].at, pair[1].at);
          const run = span - 0.9 * pair[0].lengthM;
          for (const fieldWidth of [18, 12, 8, 5]) {
            if (fieldWidth > Math.max(5, run * 0.65)) continue;
            const field = rect(mid, angle, run, fieldWidth);
            const strip = shape(field, 0.18);
            if (
              !field.every((pt) => inside(pt, land) && inside(pt, p)) ||
              p.some((a, i) => conflict(strip, shape([a, p[(i + 1) % p.length]]))) ||
              hard.some((o) => conflict(strip, o)) ||
              plots.some((o, k) => k !== yardIndex && o.points.length >= 3 && conflict(strip, o))
            ) continue;
            pair[0].pitch = field;
            pair.forEach(addItem);
            reserved.push(strip);
            fieldInstalled = true;
            break field;
          }
        }
      }
      place([['pull-up-bars', 3.65, 1.35, 2.8]], -0.24, fieldInstalled ? 0.64 : -0.25, 'sport');
      place([['parallel-bars', 2.45, 1.08, 2.18]], 0.55, fieldInstalled ? 0.73 : 0.22, 'sport');
      if (size >= 110) place([['exercise-bench', 2.05, 0.75, 1.69]], -0.64, -0.57, 'sport');
      return;
    }

    const active = yard.use==='shared-play' || (yard.use!=='young-play' && size >= 145 && (length / width > 1.35 || size > 365));
    if (active) {
      place([bridge, slide, house], -0.12, -0.21, 'active');
      place([nest, swing, net], 0.58, -0.2, 'active');
      place([shade, sand], -0.68, 0.6, 'junior');
      place([hops], 0.32, 0.64, 'active');
      place([spring], 0.53, 0.59, 'junior');
    } else {
      place(size >= 88 ? [house, slide, sand, spring] : [slide, sand, spring],
        -0.35, -0.24, 'junior');
      if (size >= 50) place(size >= 145 ? [shade, sand] : [sand], 0.58, 0.34, 'junior');
      if (size >= 115) place([nest, swing, net], 0.48, -0.55, 'active');
      if (size >= 135) place([hops], -0.42, 0.56, 'junior');
      place([spring], -0.67, 0.64, 'junior', Math.PI / 2);
    }
  });

  const unplantable = plots.filter((p, i) => p.points.length >= 3 && yards[i].kind !== 'garden');
  const gardens = plots.filter((p, i) => p.points.length >= 3 && yards[i].kind === 'garden');
  const treeDiscs: Shape[] = [];
  function plant(at: P, avenue = false) {
    const species = avenue ? 'linden' : (['linden', 'birch', 'maple', 'rowan'] as const)[Math.floor(random() * 4)];
    const adult = species === 'rowan' ? range(3.2, 5.2) : range(4.5, 8.5);
    const crownM = adult * (mode === 'estate' ? 0.72 : mode === 'micro' && !avenue ? 1.24 : 1),
      r = crownM / 2;
    const disk = shape([at], r + 0.35);
    if (
      !inDisc(at, r + 0.35, land) ||
      hard.some((o) => conflict(disk, o)) ||
      reserved.some((o) => conflict(disk, o)) ||
      unplantable.some((o) => conflict(disk, o)) ||
      treeDiscs.some((o) => conflict(disk, o))
    )
      return;
    trees.push({ at, crownM, species, heightM: crownM * range(1.3, 1.9), ...(avenue ? { streetRow: true as const } : {}) });
    treeDiscs.push(shape([at], r));
  }
  // Sample gardens first so they read as groves even when other land is open.
  for (const g of gardens) {
    const n = Math.min(100, Math.ceil(area(g.points) / 32));
    for (let i = 0; i < n; i++) {
      const at = { x: range(g.x0, g.x1), z: range(g.z0, g.z1) };
      if (inside(at, g.points)) plant(at);
    }
  }
  const { x0, x1, z0, z1 } = shape(land),
    step = mode === 'micro' ? 12 : 14;
  for (let x = x0; x < x1; x += step)
    for (let z = z0; z < z1; z += step) {
      if (random() < (micro ? 0.76 : 0.48)) plant({ x: x + step * random(), z: z + step * random() });
    }
  // Street planting follows a setback line. Keep the full walking corridor,
  // entrances, court gates, play areas and parking envelopes open.
  for (let i = 0; i < block.poly.length; i++) {
    const a = block.poly[i], b = block.poly[(i + 1) % block.poly.length];
    const length = dist(a, b), direction = unit(a, b);
    const back = block.widths[i] + sidewalkWidth(block.widths[i]);
    if (length < 35) continue;
    const spacing = mode === 'micro' ? 15 : 11;
    const count = Math.floor((length - 16) / spacing);
    for (let j = 0; j < count; j++) {
      const along = (length - (count - 1) * spacing) / 2 + j * spacing;
      plant(offset(a, direction, along, back + 6.0), true);
      // Short groups of low shrubs, with gaps at driveways and crossings.
      if ((j + i) % 4 !== 1) continue;
      const lilac = (j + i + block.id) % 3 === 0;
      for (const shift of [-1.25, 0, 1.25]) {
        const at = offset(a, direction, along + shift, back + 2.7);
        const disk = shape([at], 0.85);
        if (!inDisc(at, 0.85, land) || hard.some(o => conflict(disk, o)) ||
            unplantable.some(o => conflict(disk, o)) || reserved.some(o => conflict(disk, o)) ||
            trees.some(t => dist(at, t.at) < 1.25)) continue;
        shrubs.push({ at, heightM: range(0.64, lilac ? 1.48 : 0.98), lilac });
      }
    }
  }
  return result;
}
