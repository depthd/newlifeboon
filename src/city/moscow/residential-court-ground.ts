import * as THREE from 'three';
import { area, inside as inRegion, intersect, polygon, union, type Region } from '../../surface/clip.ts';
import { courtTriangles as faces } from './court-triangles.ts';
import type { District } from './district.ts';
import { dist, inside, mix, rect, type P } from './geometry.ts';
import { groundFacets } from './terrain.ts';
import { зерно } from '../plan.ts';
import type { Surfaces } from './scene-geometry.ts';

// Draw the footprint once even where two paths turn, parking opens off an aisle,
// or a pedestrian route uses part of the driveway. All dimensions are metres.
export function joinedStrips(links: { a: P; b: P; widthM?: number }[], width: number, endOverlap = 0, capEnds = false) {
  const shapes: P[][] = [];
  const nodes = new Map<string, { at: P; radius: number; count: number }>();
  for (const { a, b, widthM = width } of links) {
    const length = dist(a, b);
    if (length < 0.015) continue;
    shapes.push(rect(mix(a, b, 0.5), Math.atan2(b.z - a.z, b.x - a.x), length + 2 * endOverlap, widthM));
    for (const at of [a, b]) {
      const key = `${Math.round(at.x * 100)},${Math.round(at.z * 100)}`;
      const found = nodes.get(key);
      if (found) {
        found.count++;
        found.radius = Math.min(found.radius, widthM / 2);
      } else nodes.set(key, { at, radius: widthM / 2, count: 1 });
    }
  }
  for (const { at, radius, count } of nodes.values())
    if (count > 1 || capEnds) {
      shapes.push(
        Array.from({ length: 16 }, (_, i) => {
          const t = (i * Math.PI) / 8;
          return { x: at.x + radius * Math.cos(t), z: at.z + radius * Math.sin(t) };
        }),
      );
    }
  return union(polygon(shapes), []);
}

function edgeDistance(p: P, region: Region) {
  let squared = Infinity;
  for (const ring of region)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length],
        dx = b.x - a.x,
        dz = b.z - a.z;
      const along = Math.min(
        1,
        Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)),
      );
      squared = Math.min(squared, (p.x - a.x - along * dx) ** 2 + (p.z - a.z - along * dz) ** 2);
    }
  return Math.sqrt(squared);
}

function outward(a: P, b: P) {
  const length = dist(a, b);
  return { x: (b.z - a.z) / length, z: (a.x - b.x) / length };
}

// Adjacent stones share their end section, including on the inside of a bend.
export function curbProfile(
  ring: P[],
  cutHeight: (p: P) => number,
  base: (p: P) => number,
  surfaces: Surfaces,
  floor = 0.048,
  width = 0.174,
) {
  const normals = ring.map((a, i) => outward(a, ring[(i + 1) % ring.length]));
  const bevel = normals.map((n, i) => {
    const previous = normals[(i + ring.length - 1) % ring.length];
    const scale = 1 / Math.max(0.5, 1 + n.x * previous.x + n.z * previous.z);
    return { x: (n.x + previous.x) * scale, z: (n.z + previous.z) * scale };
  });
  const point = (p: P, n: P, width: number, y: number) => {
    const at = { x: p.x + n.x * width, z: p.z + n.z * width };
    return { ...at, y: base(at) + y };
  };
  for (const [i, a] of ring.entries()) {
    const j = (i + 1) % ring.length,
      b = ring[j],
      length = dist(a, b);
    const pieces = Math.ceil(length / 0.55),
      bearing = Math.atan2(b.z - a.z, b.x - a.x);
    function section(t: number, rise: number) {
      const p = mix(a, b, t),
        n = mix(bevel[i], bevel[j], t);
      const w = Math.min(1, rise / 0.025);
      return [
        point(p, n, 0, floor),
        point(p, n, 0.022 * w, floor + rise),
        point(p, n, (width - 0.026) * w, floor + rise),
        point(p, n, width * w, floor - 0.026),
      ];
    }
    const heights = Array.from({ length: pieces + 1 }, (_, k) => cutHeight(mix(a, b, k / pieces)));
    let previous = section(0, heights[0]),
      last = 0;
    for (let k = 1; k <= pieces; k++) {
      if (
        k < pieces &&
        heights[k] === heights[k - 1] &&
        heights[k] === heights[k + 1] &&
        ((k - last) * length) / pieces < 5
      )
        continue;
      const next = section(k / pieces, heights[k]);
      for (let s = 0; s < 3 && (heights[k] > 0.001 || heights[last] > 0.001); s++) {
        surfaces.triangle(previous[s], next[s], next[s + 1], '#aaa79d', 'curb', 'curb', bearing);
        surfaces.triangle(previous[s], next[s + 1], previous[s + 1], '#aaa79d', 'curb', 'curb', bearing);
      }
      previous = next;
      last = k;
    }
  }
}

export function residentialCourtGround(
  plan: District,
  blockId: number,
  buildingId: string,
  surfaces: Surfaces,
  base: (p: P) => number,
) {
  const floor = plan.courtFloors.find((f) => f.blockId === blockId)!;
  const front = plan.frontages[blockId],
    selected = plan.buildings.find((b) => b.id === buildingId);
  const court = plan.residentialCourts.find((c) => c.blockId === blockId)!;
  const nearbyTrees = plan.trees.filter((t) => t.blockId === blockId && !t.streetRow);
  const playGates = plan.gates
    .filter((g) => g.blockId === blockId && g.kind !== 'vehicle')
    .map((g) => mix(g.a, g.b, 0.5))
    .filter((p) => edgeDistance(p, [court.play]) < 0.05);
  const offset = floor.profile.curb - 0.078;
  courtTurf(
    floor.detailedSoil,
    floor.road,
    floor.walk,
    playGates,
    nearbyTrees,
    plan.seed + blockId,
    (p) => base(p) + offset,
    surfaces,
  );

  // A rectangular stoop and its outside tread follow each existing stairwell axis.
  // Lift the actual supporting surfaces so the façade sill and foot physics agree.
  for (const door of selected?.entrances ?? []) {
    if (door.kind !== 'stairwell') continue;
    const n = door.outward,
      at = (u: number, v: number) => ({ x: door.at.x - n.z * u + n.x * v, z: door.at.z + n.x * u + n.z * v });
    const landing = front.pavements.find(
      (p) => p.kind === 'landing' && p.building === buildingId && inside(at(0, 0.7), p.poly),
    );
    if (!landing) continue;
    for (const [depth, half, y, lower] of [
      [1.63, 1.26, 0.21, 0.126],
      [1.3, 1.19, 0.3, 0.21],
    ]) {
      const outer = [at(-half, -0.06), at(half, -0.06), at(half, depth), at(-half, depth)];
      if (!outer.slice(2).every((p) => inside(p, landing.poly))) continue;
      const inner = [
        at(-half + 0.026, -0.06),
        at(half - 0.026, -0.06),
        at(half - 0.026, depth - 0.026),
        at(-half + 0.026, depth - 0.026),
      ];
      const to3 = (p: P, h: number) => ({ ...p, y: base(p) + h + offset });
      surfaces.coloured(() => {
        for (const cell of groundFacets(inner))
          surfaces.polygon(cell, (p) => base(p) + y + offset, '#a4a295', 'sidewalk');
        for (let i = 1; i <= 3; i++) {
          const j = (i + 1) % 4;
          surfaces.triangle(to3(inner[i], y), to3(outer[i], lower), to3(outer[j], lower), '#777970', 'curb');
          surfaces.triangle(to3(inner[i], y), to3(outer[j], lower), to3(inner[j], y), '#777970', 'curb');
        }
      });
    }
  }
}

/** A maintained palisade rises towards the house. Shaded soil around woody
 * plants grades into mat grass rather than reading as a uniform brown quad. */
export function frontGardenGround(
  bed: District['frontages'][number]['gardens'][number],
  base: (p: P) => number,
  surfaces: Surfaces,
) {
  const [a, b, c, d] = bed.poly;
  const columns = Math.max(2, Math.ceil(dist(a, b) / 0.67)),
    rows = Math.max(2, Math.ceil(dist(a, d) / 0.57));
  function vertex(i: number, j: number) {
    const u = i / columns,
      v = j / rows,
      p = mix(mix(a, b, u), mix(d, c, u), v);
    const fade = Math.min(1, 2.4 * Math.min(u, 1 - u) * dist(a, b), 3.7 * v, 4.2 * (1 - v));
    const roots = Math.min(3, ...bed.shrubs.map((s) => dist(s.at, p)));
    const wave = Math.sin(p.x * 1.14 + Math.cos(p.z * 0.88));
    const s = Math.max(0, Math.min(1, 0.15 + 0.46 * v + 0.22 * roots + 0.12 * wave));
    const shade = new THREE.Color('#655744').lerp(new THREE.Color('#8a946d'), s);
    return {
      ...p,
      y: base(p) + 0.016 + fade * (0.095 + 0.052 * (1 - v) + 0.026 * wave),
      tint: '#' + shade.getHexString(),
    };
  }
  let previous = Array.from({ length: rows + 1 }, (_, j) => vertex(0, j));
  for (let i = 1; i <= columns; i++) {
    const next = Array.from({ length: rows + 1 }, (_, j) => vertex(i, j));
    for (let j = 0; j < rows; j++) {
      surfaces.earth(previous[j], next[j], next[j + 1]);
      surfaces.earth(previous[j], next[j + 1], previous[j + 1]);
    }
    previous = next;
  }
}

function courtTurf(
  region: Region,
  road: Region,
  walked: Region,
  gates: P[],
  trees: District['trees'],
  seed: number,
  base: (p: P) => number,
  surfaces: Surfaces,
) {
  const rng = зерно(seed),
    within = inRegion(region);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const top = (p: P) => {
    let crown = 0,
      root = 0;
    for (const tree of trees) {
      const r = dist(p, tree.at);
      crown = Math.max(crown, 1 - r / Math.max(3, tree.crownM * 0.78));
      root = Math.max(root, 1 - r / 1.65);
    }
    const roadEdge = edgeDistance(p, road),
      walkEdge = edgeDistance(p, walked);
    const gate = clamp(1 - Math.min(...gates.map((g) => dist(g, p))) / 5.2);
    const patch =
      Math.sin(p.x * 0.62 + Math.cos(p.z * 0.5)) * 0.46 +
      Math.cos(p.z * 0.83 + p.x * 0.15) * 0.32 +
      Math.sin(p.z * 0.3 - p.x * 0.81) * 0.22;
    // The worn area widens where parents wait at the gate and narrows again
    // along the path. Soil and weeds gather at the edges of parking bays.
    const footWear = clamp(1 - walkEdge / (0.54 + 1.85 * gate + 0.24 * patch));
    const tyreWear = clamp(1 - roadEdge / (0.96 + 0.38 * patch));
    const wear = Math.max(footWear * (0.55 + 0.45 * gate), tyreWear * 0.76);
    const cover = clamp(0.78 + 0.39 * patch - 0.78 * crown - 0.92 * wear);
    const soil = [142 - 37 * crown, 114 - 26 * crown, 86 - 18 * crown];
    const grass = [113, 141, 81];
    const tint =
      '#' +
      soil
        .map((v, i) =>
          Math.round(v + (grass[i] - v) * cover + patch * 6)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
    const tuft = (1 - wear) * (0.024 + 0.043 * (1 + patch));
    return { ...p, y: base(p) + 0.019 + tuft + 0.15 * root * root, tint, cover, crown, wear, patch, gate };
  };
  // Reuse a corner shared by adjacent triangles. Each ground tint and height
  // is evaluated once at that vertex in the centimetre grid.
  const vertices = new Map<number, ReturnType<typeof top>>();
  function corner(p: P) {
    const key = Math.round(p.x * 100) * 1000000 + Math.round(p.z * 100);
    let v = vertices.get(key);
    if (!v) {
      v = top(p);
      vertices.set(key, v);
    }
    return v;
  }
  // Cut the actual turf mask at the grid before triangulating. A narrow green
  // strip can loop around a drive and meet itself at a single point. Keeping
  // each cell local preserves both sides of that contact, even at a gate.
  const step = 2.2;
  const box = (x0: number, x1: number, z0: number, z1: number): Region => [
    [
      { x: x0, z: z0 },
      { x: x1, z: z0 },
      { x: x1, z: z1 },
      { x: x0, z: z1 },
    ],
  ];
  const corners = region.flat();
  if (!corners.length) return;
  const x0 = Math.floor(Math.min(...corners.map((p) => p.x)) / step),
    x1 = Math.ceil(Math.max(...corners.map((p) => p.x)) / step);
  const z0 = Math.floor(Math.min(...corners.map((p) => p.z)) / step),
    z1 = Math.ceil(Math.max(...corners.map((p) => p.z)) / step);
  for (let z = z0; z < z1; z++) {
    const row = intersect(region, box(x0 * step, x1 * step, z * step, (z + 1) * step));
    const columns = new Set<number>();
    for (const ring of row) {
      const min = Math.floor(Math.min(...ring.map((p) => p.x)) / step);
      const max = Math.ceil(Math.max(...ring.map((p) => p.x)) / step);
      for (let x = min; x < max; x++) columns.add(x);
    }
    for (const x of columns) {
      const cell = intersect(row, box(x * step, (x + 1) * step, z * step, (z + 1) * step));
      faces(cell, ([a, b, c]) => surfaces.earth(corner(a), corner(b), corner(c)));
    }
  }
  for (const outline of region.filter((r) => area([r]) > 0)) {
    const xs = outline.map((p) => p.x),
      zs = outline.map((p) => p.z),
      x1 = Math.max(...xs),
      z1 = Math.max(...zs);
    for (let x = Math.min(...xs); x < x1; x += 1.55)
      for (let z = Math.min(...zs); z < z1; z += 1.55) {
        const p = { x: x + rng() * 1.5, z: z + rng() * 1.5 };
        if (!within(p.x, p.z) || !inside(p, outline)) continue;
        const floor = top(p);
        const leafFall = floor.crown > 0.12 && rng() < floor.crown * 0.83;
        const growth = floor.cover * (0.65 + 0.65 * floor.patch);
        if (!leafFall && rng() > growth) continue;
        const n = leafFall ? 3 + Math.floor(rng() * 5) : 2 + Math.floor(rng() * 4);
        for (let k = 0; k < n; k++) {
          const a = rng() * 2 * Math.PI,
            r = rng() * (leafFall ? 0.5 : 0.38);
          const at = { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
          if (!within(at.x, at.z)) continue;
          const y = surfaces.sample(at.x, at.z, base(at)).height;
          const t = rng() * 2 * Math.PI,
            ux = Math.cos(t),
            uz = Math.sin(t);
          const point = (u: number, v: number, h: number) => ({
            x: at.x + u * ux - v * uz,
            z: at.z + u * uz + v * ux,
            y: y + h,
          });
          if (leafFall) {
            // Low leaf litter and occasional forked twigs lie on the sampled surface.
            if (k === 0 && rng() < 0.29) {
              const len = 0.14 + rng() * 0.16;
              surfaces.paint.quad(
                point(0, 0, 0.008),
                point(len, 0.016, 0.012),
                point(len, 0.024, 0.018),
                point(0, 0.018, 0.024),
                '#71634d',
              );
              surfaces.paint.tri(
                point(len * 0.56, 0.013, 0.016),
                point(len * 0.83, -0.052, 0.026),
                point(len * 0.64, 0.022, 0.02),
                '#766747',
              );
            } else {
              const len = 0.067 + rng() * 0.075;
              const foot = point(0, 0, 0.012),
                tip = point(len, 0, 0.019);
              surfaces.paint.tri(foot, point(len * 0.45, -len * 0.24, 0.012), tip, '#95805b');
              surfaces.paint.tri(foot, tip, point(len * 0.49, len * 0.23, 0.024), '#a08a60');
            }
            continue;
          }
          // Raised blades and broad lower leaves read as a clump at walking height.
          const length = 0.1 + rng() * 0.17,
            height = (0.06 + rng() * 0.15) * (1 - floor.wear * 0.55);
          const tint = ['#657c48', '#81944e', '#788d55', '#829151'][k % 4];
          const foot = point(0, 0, 0.006),
            ridge = point(length * 0.44, 0, height),
            left = point(length * 0.49, -0.036, height * 0.72);
          const tip = point(length, 0.019, height * 0.61);
          surfaces.paint.tri(foot, left, ridge, tint);
          surfaces.paint.tri(left, tip, ridge, tint);
        }
      }
  }
}
