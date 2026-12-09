import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { dist, mix, project, type P } from './geometry.ts';
import type { District } from './district.ts';

// A clump shares one leaf and flower mesh across the district. Heads sit on
// tapered leaf fans. Sloped petal faces remain visible at pedestrian eye level.
function clump(petal: string) {
  const pos: number[] = [],
    colors: number[] = [],
    rng = зерно(2359);
  const palette = [new THREE.Color('#496841'), new THREE.Color('#739059'), new THREE.Color(petal)];
  function tri(a: number[], b: number[], c: number[], color: number) {
    pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) palette[color].toArray(colors, colors.length);
  }
  for (let n = 0; n < 9; n++) {
    const angle = n * 2.4,
      r = 0.33 * Math.sqrt(rng()),
      x = r * Math.cos(angle),
      z = r * Math.sin(angle);
    const h = 0.24 + 0.18 * rng();
    for (let j = 0; j < 4; j++) {
      const t = angle + j * 1.57,
        u = Math.cos(t),
        v = Math.sin(t);
      const base = [x, 0.008, z],
        mid = [x + u * 0.105, h * 0.46, z + v * 0.105];
      const tip = [x + u * (0.16 + rng() * 0.06), h * (0.65 + 0.23 * rng()), z + v * 0.19];
      const a = [mid[0] - v * 0.045, mid[1] - 0.016, mid[2] + u * 0.045],
        b = [mid[0] + v * 0.045, mid[1] - 0.016, mid[2] - u * 0.045];
      tri(base, a, tip, 0);
      tri(base, tip, b, 1);
    }
    tri([x - 0.009, 0.025, z], [x + 0.009, 0.025, z], [x, h, z], 0);
    for (let j = 0; j < 5; j++) {
      const t = (j * Math.PI * 2) / 5 + angle,
        u = Math.cos(t),
        v = Math.sin(t);
      tri(
        [x, h - 0.024, z],
        [x + 0.052 * u - 0.018 * v, h + 0.012, z + 0.052 * v + 0.018 * u],
        [x + 0.052 * u + 0.018 * v, h + 0.006, z + 0.052 * v - 0.018 * u],
        2,
      );
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function perennialBorders(plan: District, ground: (x: number, z: number) => number,
  plantedHeight = ground) {
  const group = new THREE.Group(),
    matrix = new THREE.Matrix4(),
    size = new THREE.Vector3();
  const flowers = ['#b19bc0', '#e0cba1', '#b7808f'].map(clump);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const tiles = new Map<string, { color: number; matrices: THREE.Matrix4[] }>();
  function drift(poly: P[], a: P, b: P, c: P, d: P, seed: number, rise: number, base = ground) {
    const rng = зерно(seed),
      color = seed % flowers.length,
      count = Math.max(4, Math.floor(dist(a, b) / 0.55));
    for (let i = 0; i < count; i++) {
      const u = (i + 0.25 + 0.5 * rng()) / count;
      const at = mix(mix(a, b, u), mix(c, d, u), (i % 2 ? 0.55 : 0.08) + rng() * 0.32);
      const edgeGap = Math.min(...poly.map((p, j) => dist(at, project(at, p, poly[(j + 1) % poly.length]))));
      const scale = Math.min(0.83 + 0.46 * rng(), edgeGap / 0.56);
      matrix.makeRotationY(2 * Math.PI * rng()).scale(size.setScalar(scale));
      matrix.setPosition(at.x, base(at.x, at.z) + rise, at.z);
      const key = [color, Math.floor(at.x / 75), Math.floor(at.z / 75)].join('/');
      let tile = tiles.get(key);
      if (!tile) tiles.set(key, (tile = { color, matrices: [] }));
      tile.matrices.push(matrix.clone());
    }
  }
  const courtHouses = new Set(plan.residentialCourts.map((court) => court.buildingId));
  const managed = new Set(plan.underplants ? plan.courtFloors.map(f => f.blockId) : []);
  for (const [blockId, { gardens }] of plan.frontages.entries()) {
    if (managed.has(blockId)) continue;
    for (const { poly, seed, building } of gardens) {
      if (poly.length === 4) {
        const [a, b, c, d] = poly;
        if (courtHouses.has(building)) {
          // Neighbours tend their own small sections, leaving room for woody plants and soil.
          const random = зерно((seed + Math.round(a.x * 17 + a.z * 41)) >>> 0);
          if (random() < 0.26) continue;
          const lo = 0.05 + random() * 0.19, hi = 0.51 + random() * 0.43;
          const nearA = mix(a, d, 0.49), nearB = mix(b, c, 0.49);
          const farA = mix(a, d, 0.88), farB = mix(b, c, 0.88);
          drift(poly, mix(nearA, nearB, lo), mix(nearA, nearB, hi),
            mix(farA, farB, lo), mix(farA, farB, hi), seed, 0.005, plantedHeight);
        } else {
          drift(poly, mix(a, d, 0.52), mix(b, c, 0.52), mix(a, d, 0.86), mix(b, c, 0.86), seed, -0.023);
        }
        continue;
      }
      const [a, b, , right, left] = poly;
      // The front layer of flowers leaves the inner half for woody plants.
      drift(poly, mix(a, left, 0.43), mix(b, right, 0.43), mix(a, left, 0.83), mix(b, right, 0.83), seed, -0.023);
    }
  }
  for (const [i, bay] of plan.restBays.entries()) {
    const [a,b,c,d] = bay.bed;
    drift(bay.bed,a,b,d,c,(plan.seed+i*251)>>>0,0.07);
  }
  for (const [k, p] of plan.parkAvenues.entries())
    for (const [i, bed] of p.beds.entries()) {
      if (i % 3 !== k % 3) continue;
      const [, a, b, , d, c] = bed.poly;
      drift(
        bed.poly,
        mix(a, c, 0.17),
        mix(b, d, 0.17),
        mix(a, c, 0.44),
        mix(b, d, 0.44),
        (plan.seed + i * 251 + k) >>> 0,
        0.047,
      );
    }
  for (const { color, matrices } of tiles.values()) {
    const mesh = new THREE.InstancedMesh(flowers[color], material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.userData.detailRange = 50;
    group.add(mesh);
  }
  return group;
}
