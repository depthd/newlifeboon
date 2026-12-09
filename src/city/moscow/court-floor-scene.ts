import { courtTriangles as triangles } from './court-triangles.ts';
import { grow, inside as within, intersect, polygon, subtract, type Region } from '../../surface/clip.ts';
import type { Material } from '../../surface/index.ts';
import { edgeIndex, type CourtFloor } from './court-floor.ts';
import type { District } from './district.ts';
import { dist, mix, project, type P } from './geometry.ts';
import { groundFacets } from './terrain.ts';
import type { Surfaces } from './scene-geometry.ts';
import type { sidewalkJoins } from './sidewalk-joins.ts';
import { curbProfile } from './residential-court-ground.ts';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const shade = (r: number, g: number, b: number) =>
  '#' + ((1 << 24) + (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b)).toString(16).slice(1);

export function drawCourtFloor(
  plan: District,
  floor: CourtFloor,
  surfaces: Surfaces,
  base: (p: P) => number,
  meetSidewalk: ReturnType<typeof sidewalkJoins>,
) {
  const { road, walk, soft, profile, blockId, mouths, footings } = floor;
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
    flags = false,
    join = false,
  ) => {
    triangles(region, (tri) => {
      if (join) meetSidewalk(tri, blockId, walkLevel, tone, angle);
      for (const cell of groundFacets(tri)) {
        const v = cell.map((p) => ({ ...p, y: base(p) + level(p) }));
        for (let i = 2; i < v.length; i++)
          surfaces.triangle(v[0], v[i - 1], v[i], tone, material, material, angle, flags ? angle : undefined);
      }
    });
  };
  const mouthDistance = (p: P) => (inMouth(p.x, p.z) ? 0 : edgeMouth(p, 2.1));
  const ramp = (p: P) =>
    roadLevel + profile.curb * clamp(Math.max(edgeRoad(p, 1.8), mouthDistance(p)) / 1.75);
  {
    const ramps = plan.ramps.filter((r) => r.blockId === blockId && r.kind === 'drive' && r.riseM > 0);
    const backs = ramps.map((r) => {
      const len = dist(r.a, r.b),
        nx = (r.a.z - r.b.z) / len,
        nz = (r.b.x - r.a.x) / len;
      const at = (p: P, v: number) => ({ x: p.x + nx * v, z: p.z + nz * v });
      return [
        at(r.a, r.sidewalkWidthM),
        at(r.b, r.sidewalkWidthM),
        at(r.b, r.sidewalkWidthM + 1.79),
        at(r.a, r.sidewalkWidthM + 1.79),
      ];
    });
    draw(subtract(road, polygon(backs)), () => roadLevel, '#777774', 'asphalt');
    draw(footings, () => 0.032, '#8e8d82', 'sidewalk');
    // The full width of the pedestrian landing eases into a dropped stone.
    // Split at each grade change to avoid interpolating a ramp across a lawn.
    // Both distance fields set the grade. Where two dropped openings meet,
    // the crest lies between them; a single triangle spanning both lips
    // would otherwise flatten it. Cut the mesh at the same grade contours.
    const contours = [0.23, 0.57, 0.97, 1.37, 1.75].map((reach) =>
      intersect(grow(road, reach), grow(mouths, reach)),
    );
    surfaces.coloured(() => {
      for (const [surface, tint, material, flags] of [
        [floor.stone, '#b4ad9e', 'sidewalk', true],
        [floor.tarmac, '#98968a', 'asphalt', false],
      ] as const) {
        const upper = subtract(surface, contours[contours.length - 1]);
        draw(upper, () => walkLevel, tint, material, flags, true);
        let previous: Region = [];
        for (const contour of contours) {
          const lower = intersect(surface, contour);
          draw(subtract(lower, previous), ramp, tint, material, flags);
          previous = lower;
        }
      }
      // Cast-concrete ramp foot and dropped edging occupy the last 68 cm
      // of the walk. Its joints end at the carriageway on both sides.
      const throats = intersect(intersect(walk, mouths), grow(road, 0.68));
      draw(throats, (p) => ramp(p) + 0.004, '#b1aa9c', 'sidewalk', true);
      const stoneBand = intersect(throats, grow(road, 0.19));
      draw(stoneBand, (p) => ramp(p) + 0.009, '#bcb7aa', 'curb');
    });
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
    let remaining = floor.desire;
    for (const depth of [0.15, 0.34, 0.5, Infinity]) {
      const core = Number.isFinite(depth) ? grow(floor.desire, -depth) : [];
      triangles(subtract(remaining, core), (tri) => {
        for (const cell of groundFacets(tri)) {
          const vs = cell.map(soilAt);
          for (let i = 2; i < vs.length; i++) surfaces.earth(vs[0], vs[i - 1], vs[i], 'sidewalk');
        }
      });
      remaining = core;
    }
    for (const ring of road)
      curbProfile(
        ring,
        (p) =>
          profile.curb *
          Math.min(
            1,
            edgeBlock(p, 1.1) / 1.1,
            wallEdge(p, 0.65) / 0.65,
            clamp((mouthDistance(p) - 0.08) / 0.63),
          ),
        base,
        surfaces,
      );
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
        base,
        surfaces,
        walkLevel,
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
  // Subdivide inside terrain facets. Barycentric subdivision keeps the original
  // boundary and costs proportionally to area, including thin planted strips.
  const triangle = (a: P, b: P, c: P) => {
    const len = Math.max(dist(a, b), dist(b, c), dist(c, a));
    const steps = Math.max(1, Math.ceil(len / 8.5));
    const aa = vertex(a),
      bb = vertex(b),
      cc = vertex(c);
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
  triangles(floor.detailedSoil.length ? subtract(soft, floor.detailedSoil) : soft, (tri) => {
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
  // Physical edging on equipped islands also has a gap at the installed gate.
  const entries = plan.links.filter((l) => l.blockId === blockId && l.kind === 'foot');
  for (const yard of plan.yards.filter((y) => y.blockId === blockId && y.kind !== 'garden')) {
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
