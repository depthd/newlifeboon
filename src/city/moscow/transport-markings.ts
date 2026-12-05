import * as THREE from 'three';
import { dist, mix, project, type P } from './geometry.ts';
import type { District } from './district.ts';
import type { Point3, Surfaces } from './scene-geometry.ts';

// One shared alpha stencil for both travel directions and every deck elevation.
function bicycleStencil() {
  const size = 128, data = new Uint8Array(size * size * 4);
  const frame = [
    [-0.29, -0.24, -0.12, 0.18], [-0.12, 0.18, 0.03, -0.21], [0.03, -0.21, -0.29, -0.24],
    [0.03, -0.21, 0.19, 0.22], [0.19, 0.22, -0.12, 0.18], [-0.12, 0.18, -0.15, 0.31],
    [-0.23, 0.31, -0.07, 0.31], [0.29, -0.24, 0.17, 0.33], [0.17, 0.33, 0.27, 0.38],
  ].map(([x, z, xx, zz]) => [{ x, z }, { x: xx, z: zz }]);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const p = { x: (i + 0.5) / size - 0.5, z: ((j + 0.5) / size - 0.5) * 1.18 };
    let gap = Infinity;
    for (const [a, b] of frame) gap = Math.min(gap, dist(p, project(p, a, b)));
    for (const axle of [-0.29, 0.29]) {
      const radius = Math.hypot((p.x - axle) / 0.16, (p.z + 0.24) / 0.26);
      gap = Math.min(gap, Math.abs(radius - 1) * 0.19);
    }
    const k = (j * size + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = 255;
    data[k + 3] = 255 * Math.max(0, Math.min(1, (0.034 - gap) * size));
  }
  const map = new THREE.DataTexture(data, size, size);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Draw ink into the existing paint batch. Reference elevations select the correct
 * carriageway when a bridge and a path overlap in plan. No paint enters wheel contact. */
export function transportMarkings(plan: District, surfaces: Surfaces) {
  type Stroke = [P, P];
  function paint(strokes: Stroke[], width: number, colour: string, reference: (p: P) => number) {
    const quads: Point3[][] = [];
    for (const [a, b] of strokes) {
      const length = dist(a, b);
      const dx = (a.z - b.z) * width / (2 * length), dz = (b.x - a.x) * width / (2 * length);
      const corners = [
        { x: a.x + dx, z: a.z + dz }, { x: b.x + dx, z: b.z + dz },
        { x: b.x - dx, z: b.z - dz }, { x: a.x - dx, z: a.z - dz },
      ];
      const points: Point3[] = [];
      for (const p of corners) {
        const y = reference(p), hit = surfaces.sample(p.x, p.z, y);
        if (hit.material !== 'asphalt' || Math.abs(hit.height - y) > 0.3) return;
        points.push({ ...p, y: hit.height + 0.012 });
      }
      quads.push(points);
    }
    for (const [a, b, c, d] of quads) surfaces.paint.quad(a, b, c, d, colour);
  }

  const level = (p: P) => surfaces.ground(p.x, p.z);
  const sites = new Set<string>();
  for (const stop of plan.transit.portals) {
    if (!stop.platform || sites.has(stop.siteId)) continue;
    sites.add(stop.siteId);
    const { a, b } = stop.platform;
    const run = stop.heading, length = dist(a, b);
    const at = (m: number, fromCurb: number): P => ({
      x: a.x + run.x * m + run.z * fromCurb,
      z: a.z + run.z * m - run.x * fromCurb,
    });
    // GOST R 51256-2018, Fig. B.4, marking 1.17.1. Use the same
    // approved platform as the calls and stop pole, whether staggered or paired.
    const corners = [at(0, 0.25), at(0, 2.25)];
    const count = Math.round(length / 2);
    for (let i = 1; i <= count; i++) corners.push(at(length * i / count, i % 2 === 0 ? 2.25 : 0.25));
    corners.push(at(length, 0.25));
    paint(corners.slice(1).map((p, i) => [corners[i], p]), 0.1, '#e9b837', level);
  }

  // A bike stencil on each side of a bidirectional track faces its own
  // approach. A zebra, a shared footpath or a ramp receives no bicycle symbol.
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  function bicycle(at: P, dx: number, dz: number, reference: (p: P) => number) {
    const index = positions.length / 3;
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
      const side = u - 0.5, forward = (v - 0.5) * 1.18;
      const p = { x: at.x + dx * forward - dz * side, z: at.z + dz * forward + dx * side };
      const ref = reference(p), hit = surfaces.sample(p.x, p.z, ref);
      return { p, u, v, hit, ref };
    });
    if (corners.some(({ hit, ref }) => hit.material !== 'asphalt' || Math.abs(hit.height - ref) > 0.3)) return;
    for (const { p, u, v, hit } of corners) {
      positions.push(p.x, hit.height + 0.012, p.z);
      normals.push(hit.nx, hit.ny, hit.nz);
      uvs.push(u, v);
    }
    indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
  }
  function markTrack(points: (P & { y?: number })[], width: number) {
    if (width < 2.2 || points.length < 2) return;
    const lengths = points.slice(1).map((p, i) => dist(points[i], p));
    const total = lengths.reduce((n, d) => n + d, 0);
    if (total < 8) return;
    const count = Math.ceil(total / 52), spacing = total / count;
    let start = 0, index = 0;
    for (let i = 0; i < count; i++) {
      const m = (i + 0.5) * spacing;
      while (index < lengths.length - 1 && start + lengths[index] < m) start += lengths[index++];
      const a = points[index], b = points[index + 1], len = lengths[index];
      if (len <= 0.001) continue;
      const at = mix(a, b, (m - start) / len), dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
      const ay = a.y, by = b.y;
      const reference = ay === undefined || by === undefined ? (p: P) => level(p) + 0.18 :
        (p: P) => ay + ((p.x - a.x) * dx + (p.z - a.z) * dz) / len * (by - ay);
      for (const d of [-1, 1]) bicycle({ x: at.x - dz * d * width / 4, z: at.z + dx * d * width / 4 }, dx * d, dz * d, reference);
    }
  }
  for (const p of plan.cycling.paths) if (p.kind === 'track') markTrack([p.a, p.b], p.widthM);
  const crossings = new Set(plan.shore?.crossings.map(c => c.pathId));
  for (const p of plan.shore?.paths ?? []) if (p.kind === 'bike' && !crossings.has(p.id)) markTrack(p.points, p.widthM);
  const group = new THREE.Group();
  group.name = 'Cycle markings';
  if (indices.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
      map: bicycleStencil(), color: 0xf2eee0, alphaTest: 0.32,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
