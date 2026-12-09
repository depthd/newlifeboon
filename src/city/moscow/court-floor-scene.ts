import { courtTriangles as triangles, gradeTriangle } from './court-triangles.ts';
import { grow, inside as within, intersect, partition, polygon, type Region } from '../../surface/clip.ts';
import type { Material } from '../../surface/index.ts';
import { courtRampRun, edgeIndex, type CourtFloor } from './court-floor.ts';
import type { District } from './district.ts';
import { cross, dist, mix, project, type P } from './geometry.ts';
import { groundFacets } from './terrain.ts';
import type { Point3, Surfaces } from './scene-geometry.ts';
import type { sidewalkJoins } from './sidewalk-joins.ts';
import type { DrivewayAprons } from './driveway-aprons.ts';
import { curbProfile } from './residential-court-ground.ts';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const shade = (r: number, g: number, b: number) =>
  '#' + ((1 << 24) + (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b)).toString(16).slice(1);

type Face = (a: Point3, b: Point3, c: Point3) => void;
type FinishOptions = { flags?: boolean; join?: boolean; refine?: number; sides?: Face };

// Close the exposed sides using the final top edges, including any terrain and
// grade subdivisions. A vertical face contributes no area to the support mesh.
function retainingFaces(outline: Region, bottom: (p: P) => number, surfaces: Surfaces, tint: string): Face {
  const edge = edgeIndex(outline, 4);
  // Successive partitions round intersections to a tenth of a millimetre.
  const onEdge = (p: P) => edge(p, 0.0002) < 0.0002;
  const side = (a: Point3, b: Point3) => {
    if (!onEdge(mix(a, b, 0.5))) return;
    const lowA = bottom(a), lowB = bottom(b);
    if (a.y <= lowA && b.y <= lowB) return;
    surfaces.paint.quad(a, b, { ...b, y: Math.min(lowB, b.y) }, { ...a, y: Math.min(lowA, a.y) }, tint);
  };
  return (a, b, c) => {
    if (Math.abs(cross(a, b, c)) < 1e-8) return;
    const atA = onEdge(a), atB = onEdge(b), atC = onEdge(c);
    if (atA && atB) side(a, b);
    if (atB && atC) side(b, c);
    if (atC && atA) side(c, a);
  };
}

export function drawCourtFloor(
  plan: District,
  floor: CourtFloor,
  surfaces: Surfaces,
  base: (p: P) => number,
  meetSidewalk: ReturnType<typeof sidewalkJoins>,
  openings: DrivewayAprons,
) {
  const { road, walk, soft, profile, blockId, mouths, footings } = floor;
  const clearAprons = (region: Region) => partition(region, openings.footprint)[1];
  const roadLevel = 0.048,
    walkLevel = roadLevel + profile.curb;
  const groundEdge = edgeIndex(soft),
    edgeRoad = edgeIndex(road),
    edgeMouth = edgeIndex(mouths),
    edgeBlock = edgeIndex(floor.boundary);
  const inMouth = within(mouths),
    inDesire = within(floor.desire),
    desireEdge = edgeIndex(floor.desire);
  const trees = plan.trees.filter((t) => t.blockId === blockId && !t.streetRow);
  const houses = plan.buildings.filter((b) => b.blockId === blockId),
    wallEdge = edgeIndex(houses.map((b) => b.poly));
  const angle = Math.atan2(
    floor.boundary[0][1].z - floor.boundary[0][0].z,
    floor.boundary[0][1].x - floor.boundary[0][0].x,
  );
  const draw = (
    region: Region,
    level: (p: P) => number,
    tone: string,
    material: Material,
    { flags = false, join = false, refine = 0, sides }: FinishOptions = {},
  ) => {
    triangles(region, (tri) => {
      if (join) meetSidewalk(tri, blockId, walkLevel, tone, angle);
      for (const cell of groundFacets(tri)) {
        const lift = (p: P) => ({ ...p, y: base(p) + level(p) });
        const face: Face = (a, b, c) => {
          surfaces.triangle(a, b, c, tone, material, material, angle, flags ? angle : undefined);
          sides?.(a, b, c);
        };
        const v = cell.map(lift);
        for (let i = 2; i < v.length; i++) {
          if (refine) gradeTriangle(v[0], v[i - 1], v[i], lift, face, refine);
          else face(v[0], v[i - 1], v[i]);
        }
      }
    });
  };
  const mouthDistance = (p: P) => (inMouth(p.x, p.z) ? 0 : edgeMouth(p, 2.1));
  // Across a crossing the grade is straight; its side flares ease into the
  // level walk with a horizontal tangent. The paving and stone share this grade.
  const ramp = (p: P) => {
    const side = clamp(mouthDistance(p) / courtRampRun);
    return roadLevel + profile.curb * Math.max(edgeRoad(p, courtRampRun) / courtRampRun, side * (2 - side));
  };
  // The play surface, a wheeled approach and the planted edge share a datum.
  // Leave the actual footway and drive intact, including raised threshold slabs.
  const activityRooms = plan.yards.filter(y => y.blockId === blockId && y.use);
  if (activityRooms.length) {
    const nearWalk = edgeIndex(walk);
    const approachBand = grow(walk, 1.10);
    const routes = [...road, ...walk];
    const finishes = {
      'table-tennis': '#808b86', household: '#a69a86', terrace: '#b7ab98',
      fitness: '#77958b', 'young-play': '#aa9e89', 'shared-play': '#a69985',
    };
    for (const room of activityRooms) {
      const area = polygon([room.poly]);
      const openGround = partition(clearAprons(area), routes)[1];
      const [surface, rim] = partition(openGround, grow(area, -0.145));
      const [cap, face] = partition(rim, grow(area, -0.034));
      const edge = edgeIndex(area);
      const sides = retainingFaces(openGround, base, surfaces, '#948f81');
      const finish = finishes[room.use!];
      const surfaceLevel = 0.115;
      const drawPart = (part: Region, tint: string, stone: boolean, bevel: boolean) => {
        if (!part.length) return;
        const level = (p: P) => bevel
          ? 0.025 + (surfaceLevel - 0.025) * clamp(edge(p, 0.034) / 0.034) : surfaceLevel;
        const [joins, free] = partition(part, approachBand);
        const meet = (p: P) => {
          const weight = clamp(1 - nearWalk(p, 1.10) / 1.10);
          return level(p) * (1 - weight) + ramp(p) * weight;
        };
        const material = stone ? 'curb' : 'sidewalk';
        const flags = !stone && room.use === 'terrace';
        draw(free, level, tint, material, { flags, sides });
        draw(joins, meet, tint, material, { flags, sides, refine: 1 });
      };
      surfaces.coloured(() => {
        drawPart(surface, finish, false, false);
        drawPart(cap, '#bab4a3', true, false);
        drawPart(face, '#948f81', true, true);
      });
    }
  }
  const stoneWidth = 0.174, bevel = 0.022;
  const stoneReach = grow(road, stoneWidth);
  const faceReach = grow(road, bevel);
  {
    // The wearing course runs under the toe of the kerb, and under the full
    // first row at a dropped crossing. The original lane stays continuous.
    const crossingBase = intersect(mouths, stoneReach);
    const [, toe] = partition(faceReach, road);
    const [, remainingLane] = partition([...road, ...toe], crossingBase);
    const asphalt = clearAprons([...remainingLane, ...crossingBase]);
    draw(asphalt, () => roadLevel, '#777774', 'asphalt');
    draw(clearAprons(footings), () => 0.032, '#8e8d82', 'sidewalk');
    const contours = [0.23, 0.57, 0.97, 1.37, courtRampRun].map((reach) =>
      intersect(grow(road, reach), grow(mouths, courtRampRun * (1 - Math.sqrt(1 - reach / courtRampRun)))),
    );
    const graded = (region: Region, level: (p: P) => number, tint: string, material: Material,
      { flags = false, join = false, refine = 1, upperRefine = 0, sides }: FinishOptions & { upperRefine?: number } = {}) => {
      for (let i = contours.length - 1; i >= 0 && region.length; i--) {
        const [inner, band] = partition(region, contours[i]);
        const upper = i === contours.length - 1;
        draw(band, level, tint, material, { flags, join: join && upper, refine: upper ? upperRefine : refine, sides });
        region = inner;
      }
      draw(region, level, tint, material, { flags, refine, sides });
    };
    const outerFace = edgeIndex(faceReach);
    // A quarter ellipse leaves the asphalt vertically and meets the crown flat.
    // Use the two actual edges, including around the tip of a narrow island.
    const faceFraction = (p: P) => {
      const d = edgeRoad(p, stoneWidth);
      const t = d / (d + outerFace(p, stoneWidth) || 1);
      return Math.sqrt(t * (2 - t));
    };
    const pavingWithKerb = clearAprons(walk);
    const [kerb, behindKerb] = partition(pavingWithKerb, stoneReach);
    const onAsphalt = within(asphalt);
    const bed = (p: P) => base(p) + (onAsphalt(p.x, p.z) ? roadLevel : 0);
    const kerbSides = retainingFaces(pavingWithKerb, bed, surfaces, '#99978c');
    const [landing, paving] = partition(behindKerb, intersect(mouths, grow(road, 0.68)));
    const [flags, other] = partition(paving, floor.stone);
    const [desire, tarmac] = partition(other, floor.desire);
    surfaces.coloured(() => {
      graded(flags, ramp, '#b4ad9e', 'sidewalk', { flags: true, join: true });
      graded(tarmac, ramp, '#98968a', 'asphalt', { join: true });
      graded(landing, ramp, '#b1aa9c', 'sidewalk', { flags: true });
      const [face, top] = partition(kerb, faceReach);
      const stoneLevel = (p: P) => roadLevel + (ramp(p) - roadLevel) * faceFraction(p);
      // On a narrow island one crossing can reach the curved foot of the
      // opposite stone. Subdivide that curve more finely inside the ramp.
      graded(face, stoneLevel, '#99978c', 'curb', { refine: 2, upperRefine: 1, sides: kerbSides });
      graded(top, ramp, '#bcb7aa', 'curb', { sides: kerbSides });
    });
    // The unpaved side has its own exposed back bevel. It ends at the
    // building apron or parcel boundary and never runs across a paved ramp.
    const [, outsideLane] = partition(stoneReach, road);
    const [verge] = partition(clearAprons([...soft, ...footings]), outsideLane);
    const vergeSides = retainingFaces(verge, bed, surfaces, '#99978c');
    const [front, back] = partition(verge, faceReach);
    const [crown, heel] = partition(back, grow(road, stoneWidth - 0.026));
    const vergeRise = (p: P) => Math.min(ramp(p) - roadLevel,
        profile.curb * Math.min(edgeBlock(p, 1.1) / 1.1, wallEdge(p, 0.65) / 0.65));
    graded(front, p => roadLevel + vergeRise(p) * faceFraction(p), '#aaa79d', 'curb', { upperRefine: 1, sides: vergeSides });
    const vergeLevel = (p: P) => {
      const rise = vergeRise(p);
      return roadLevel + rise - (rise + 0.026) * clamp((edgeRoad(p, stoneWidth) - stoneWidth + 0.026) / 0.026);
    };
    for (const strip of [crown, heel]) graded(strip, vergeLevel, '#aaa79d', 'curb', { refine: 0, sides: vergeSides });
    const hardEdge = edgeIndex([...floor.tarmac, ...floor.stone]);
    const soilAt = (p: P) => {
      const mottling = (Math.sin(p.x * 2.7 + Math.sin(p.z * 0.85)) + Math.cos(p.z * 2.1 - p.x * 0.27)) * 0.5;
      const trodden = clamp(
        Math.max(desireEdge(p, 0.6) / (0.38 + 0.075 * mottling), 1 - hardEdge(p, 0.4) / 0.4),
      );
      const edge = [116, 137, 88],
        dust = [151, 136, 103];
      const rgb = edge.map((v, i) => v + (dust[i] - v) * trodden + mottling * 6);
      return { ...p, y: base(p) + ramp(p) + 0.014 - 0.024 * trodden, tint: shade(rgb[0], rgb[1], rgb[2]) };
    };
    let remaining = desire;
    for (const depth of [0.15, 0.34, 0.5, Infinity]) {
      const core = Number.isFinite(depth) ? grow(desire, -depth) : [];
      const [inside, border] = partition(remaining, core);
      triangles(border, (tri) => {
        for (const cell of groundFacets(tri)) {
          const vs = cell.map(soilAt);
          for (let i = 2; i < vs.length; i++) surfaces.earth(vs[0], vs[i - 1], vs[i], 'sidewalk');
        }
      });
      remaining = inside;
    }
    // A lower garden edging belongs only to the soft side of the footway.
    // Suppress it at dirt tracks, curb cuts and where the building meets paving.
    for (const ring of walk)
      curbProfile(
        ring,
        (p) => {
          if (
            groundEdge(p, 0.23) > 0.18 ||
            edgeRoad(p, 0.6) < 0.27 ||
            inDesire(p.x, p.z) ||
            desireEdge(p, 0.24) < 0.22
          )
            return 0;
          return profile.lawnLip * clamp(mouthDistance(p) / 1.65);
        },
        (p) => base(p) + ramp(p),
        surfaces,
        0,
        0.115,
      );
  }
  for (const step of floor.thresholds) {
    const { at, normal, half, depth, kind } = step;
    const point = (u: number, v: number, h: number) => {
      const p = { x: at.x - normal.z * u + normal.x * v, z: at.z + normal.x * u + normal.z * v };
      return { ...p, y: base(p) + walkLevel + h };
    };
    const band = (near: number, far: number, top: number, bottom: number, width: number, tint: string) => {
      const a = point(-width, near, top),
        b = point(width, near, top),
        c = point(width, far, bottom),
        d = point(-width, far, bottom);
      surfaces.triangle(a, b, c, tint, 'sidewalk');
      surfaces.triangle(a, c, d, tint, 'sidewalk');
    };
    surfaces.coloured(() => {
      if (kind === 'level-entry') {
        band(-0.02, 0.65, 0.065, 0.065, half, '#aaa79e');
        band(0.65, depth, 0.065, 0.004, half, '#a49e90');
      } else {
        const top = kind === 'double-tread' ? 0.178 : 0.093;
        const nose = kind === 'double-tread' ? depth - 0.33 : depth;
        band(-0.02, nose - 0.025, top, top, half, '#aaa99e');
        band(nose - 0.025, nose, top, kind === 'double-tread' ? 0.089 : 0, half, '#777a71');
        if (kind === 'double-tread') {
          band(nose, depth - 0.025, 0.089, 0.089, half, '#a7a395');
          band(depth - 0.025, depth, 0.089, 0, half, '#72746c');
        }
        for (const sign of [-1, 1]) {
          const face = (start: number, end: number, height: number) => {
            const a = point(sign * half, start, height),
              b = point(sign * half, end, height);
            const c = point(sign * (half + 0.024), end, 0),
              d = point(sign * (half + 0.024), start, 0);
            surfaces.triangle(a, b, c, '#777970', 'curb');
            surfaces.triangle(a, c, d, '#777970', 'curb');
          };
          face(-0.02, nose - 0.025, top);
          if (kind === 'double-tread') face(nose, depth - 0.025, 0.089);
        }
      }
    });
  }
  // Mown sod, thin earth by roots, and wear along the walking edge belong to
  // the same surface the wheels and feet touch. The grass exclusion uses the
  // final triangles, so native tall grass cannot grow through the managed turf.
  const roots = new Map<number, typeof trees>();
  for (const t of trees) {
    const k = Math.floor(t.at.x / 10) * 8192 + Math.floor(t.at.z / 10);
    const items = roots.get(k);
    if (items) items.push(t);
    else roots.set(k, [t]);
  }
  const vertex = (p: P) => {
    const x = Math.floor(p.x / 10),
      z = Math.floor(p.z / 10);
    let canopy = 0,
      root = 0;
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = z - 1; j <= z + 1; j++)
        for (const t of roots.get(i * 8192 + j) ?? []) {
          const d = dist(t.at, p);
          canopy = Math.max(canopy, 1 - d / (t.crownM * 0.66));
          root = Math.max(root, 1 - d / 1.45);
        }
    const margin = groundEdge(p, 2.4),
      phase = plan.seed * 0.002 + blockId;
    const noise =
      Math.sin(p.x * 0.62 + Math.sin(p.z * 0.31 + phase)) * 0.37 +
      Math.cos(p.z * 0.87 - p.x * 0.12) * 0.3 +
      Math.sin(p.x * 0.14 + p.z * 0.22) * 0.33;
    const wear = clamp(1 - desireEdge(p, 1.05) / 1.05);
    const dry = clamp(
      0.16 + 0.27 * noise + 0.45 * canopy + 0.51 * root + 0.39 * wear + 0.19 * (1 - clamp(margin / 1.35)),
    );
    const green = profile.kind === 'estate' ? [109, 141, 86] : [112, 140, 87],
      soil = [147, 126, 91];
    const c = green.map((v, k) => (v + (soil[k] - v) * dry) * (1 - 0.18 * canopy) + noise * 8);
    const kerb = walkLevel + 0.018,
      shoulder = clamp(margin / 1.85);
    const rise =
      kerb +
      shoulder * (0.025 + 0.075 * (0.55 + 0.45 * noise) + 0.11 * root) -
      0.072 * clamp(1 - mouthDistance(p) / 1.3) * (1 - shoulder);
    return { ...p, y: base(p) + rise, tint: shade(c[0], c[1], c[2]) };
  };
  // Cut the turf and its exposed soil edge from the same finished outline.
  const [, soil] = partition(soft, [...stoneReach, ...openings.footprint, ...floor.detailedSoil]);
  const soilSides = retainingFaces(soil, base, surfaces, '#827556');
  // Barycentric subdivision preserves the exact boundary of thin planting strips.
  const triangle = (a: P, b: P, c: P) => {
    const len = Math.max(dist(a, b), dist(b, c), dist(c, a));
    const steps = Math.max(1, Math.ceil(len / 8.5));
    const aa = vertex(a),
      bb = vertex(b),
      cc = vertex(c);
    soilSides(aa, bb, cc);
    const rise = (u: number, v: number, t: number) => u + (v - u) * t;
    const row = (i: number) => {
      const u = mix(a, b, i / steps),
        v = mix(a, c, i / steps);
      return Array.from({ length: i + 1 }, (_, j) => {
        const p = vertex(mix(u, v, i ? j / i : 0));
        // Adjacent original triangles can have different subdivision counts.
        // Both sides of their shared edge must describe the same elevation.
        if (j === 0) p.y = rise(aa.y, bb.y, i / steps);
        else if (j === i) p.y = rise(aa.y, cc.y, i / steps);
        else if (i === steps) p.y = rise(bb.y, cc.y, j / i);
        return p;
      });
    };
    let prev = row(0);
    for (let n = 1; n <= steps; n++) {
      const cur = row(n);
      for (let i = 0; i < n; i++) {
        surfaces.earth(prev[i], cur[i], cur[i + 1]);
        if (i + 1 < n) surfaces.earth(prev[i], cur[i + 1], prev[i + 1]);
      }
      prev = cur;
    }
  };
  triangles(soil, (tri) => {
    for (const cell of groundFacets(tri))
      for (let i = 2; i < cell.length; i++) triangle(cell[0], cell[i - 1], cell[i]);
  });
  for (const bed of plan.frontages[blockId].gardens) {
    if (plan.residentialCourts.some((c) => c.buildingId === bed.building)) continue;
    const centre = bed.poly.reduce(
      (m, p) => ({ x: m.x + p.x / bed.poly.length, z: m.z + p.z / bed.poly.length }),
      { x: 0, z: 0 },
    );
    const top = { ...centre, y: base(centre) + walkLevel + 0.11, tint: '#857656' };
    for (const [i, p] of bed.poly.entries()) {
      const q = bed.poly[(i + 1) % bed.poly.length];
      const edge = (a: P) => ({ ...a, y: base(a) + walkLevel + 0.032, tint: '#918369' });
      surfaces.earth(edge(p), top, edge(q));
    }
    curbProfile(polygon([bed.poly])[0], () => profile.lawnLip, base, surfaces, walkLevel, 0.098);
  }
  // Activity rooms already have an edge clipped to the actual road and walk.
  const entries = plan.links.filter((l) => l.blockId === blockId && l.kind === 'foot');
  for (const yard of plan.yards.filter((y) => y.blockId === blockId && y.kind !== 'garden' && !y.use)) {
    const perimeter = polygon([yard.poly])[0];
    if (!perimeter) continue;
    curbProfile(
      perimeter,
      (p) => {
        const onPath = entries.some(
          (l) => dist(p, project(p, l.a, l.b)) < (l.widthM ?? footWidthFallback) / 2 + 0.35,
        );
        return onPath ? 0 : 0.055;
      },
      base,
      surfaces,
      0.09,
      0.11,
    );
  }
}
const footWidthFallback = 1.45;
