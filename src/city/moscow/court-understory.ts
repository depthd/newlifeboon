import * as THREE from 'three';
import { зерно } from '../plan.ts';
import type { Underplant } from './court-planting.ts';
import type { Spot } from '../../car/ground.ts';

type V = [number, number, number];

// Local footprints fit a unit disc. A leaf has a raised midrib and two bent
// halves; opaque, sloping faces stay visible below the pedestrian's horizon.
function specimen(kind: Underplant['kind'], variant: number) {
  const pos: number[] = [], rgb: number[] = [];
  const rng = зерно(0x43ac5 + variant * 373 + kind.charCodeAt(0));
  const palette = (kind === 'hosta' ? ['#395849', '#537749', '#789257', '#97a86e'] :
    kind === 'sedge' ? ['#585e32', '#7d8649', '#aaaa6b', '#c4b789'] :
    kind === 'spires' ? ['#476348', '#63814c', '#839456', variant ? '#ba94a9' : '#c8bd94'] :
    ['#514b3d', '#655944', '#807458', '#958261']).map(c => new THREE.Color(c));
  function face(a: V, b: V, c: V, tone: number) {
    pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) palette[tone].toArray(rgb, rgb.length);
  }
  const station = (x: number, z: number, angle: number, r: number, w: number, y: number): V =>
    [x + Math.cos(angle) * r - Math.sin(angle) * w, y, z + Math.sin(angle) * r + Math.cos(angle) * w];
  if (kind === 'mulch' || kind === 'roots') {
    // At an old bole, a few buttresses disappear into the turf between
    // wedges of exposed soil. The maintained young tree has a wider mulch pan.
    const count = 13, rim: V[] = [];
    for (let i = 0; i < count; i++) {
      const r = kind === 'mulch' ? 0.79 + 0.18 * rng() : 0.33 + 0.42 * rng();
      rim.push(station(0, 0, (i + 0.25 * rng()) * 2 * Math.PI / count, r, 0, 0.008));
    }
    for (let i = 0; i < count; i++) face([0, 0.08, 0], rim[i], rim[(i + 1) % count], i % 7 === 0 ? 2 : 1);
    if (kind === 'roots') {
      for (let i = 0; i < 5; i++) {
        const a = (i + 0.54 * rng()) * 2 * Math.PI / 5;
        const p = (r: number, w: number, y: number) => station(0, 0, a, r, w, y);
        const mid = p(0.44, 0.05, 0.33), left = p(0.21, 0.14, 0.03), right = p(0.19, -0.10, 0.03);
        const ridge = p(0.042, 0, 0.77 + 0.22 * rng()), tip = p(0.67 + 0.30 * rng(), 0.09, 0.018);
        face(left, ridge, mid, 2); face(ridge, right, mid, 0);
        face(left, mid, tip, 2); face(mid, right, tip, 1);
      }
    }
  } else {
    const grass = kind === 'sedge', shoots = grass ? 25 : kind === 'hosta' ? 16 : 12;
    const lean = rng() * 6.283;
    for (let i = 0; i < shoots; i++) {
      const a = i * 2.4 + (rng() - 0.5) * 0.88;
      const x = 0.11 * Math.cos(a) + 0.13 * Math.cos(lean), z = 0.10 * Math.sin(a);
      const h = 0.46 + 0.51 * rng(), reach = 0.40 + 0.31 * rng();
      const p = (r: number, w: number, y: number) => station(x, z, a, r, w, y);
      const width = grass ? 0.016 + rng() * 0.018 : 0.085 + rng() * 0.11;
      // Stem, shoulder and tip are continuous. Adjacent leaf halves meet at
      // the vein; light reveals the cup even when seen sideways under a hedge.
      const bend = 2.04 + rng() * 0.72;
      let left = p(0, 0, 0), rib = left, right = left;
      for (const t of [0.24, 0.51, 0.77, 1]) {
        const w = width * Math.sin(Math.PI * t) * (grass ? 1 - t * 0.6 : Math.min(1, t * 2.5));
        const y = h * Math.sin(bend * t), r = reach * t * (0.53 + 0.47 * t);
        const mid = p(r, 0, y), l = p(r + w * 0.2, w, y - w * 0.58), b = p(r + w * 0.15, -w, y - w * 0.48);
        const lit = i % 4 === 0 ? 2 : 1, dark = i % 3 === 0 ? 0 : 1;
        if (t !== 0.24) { face(left, rib, l, lit); face(rib, right, b, dark); }
        if (t !== 1) { face(rib, mid, l, lit); face(rib, b, mid, dark); }
        left = l; rib = mid; right = b;
      }
    }
    if (kind !== 'hosta') for (let i = 0; i < (grass ? 5 : 8); i++) {
      const a = rng() * 6.283, r = rng() * 0.42, x = r * Math.cos(a), z = r * Math.sin(a);
      const p = (u: number, w: number, y: number) => station(x, z, a, u, w, y);
      const h = 0.57 + 0.42 * rng();
      face(p(0, -0.009, 0), p(0, 0.009, 0), p(0.16, 0, h), 1);
      for (let j = 0; j < 5; j++) {
        const t = 0.72 + j * 0.052, w = (j % 2 ? 1 : -1) * (grass ? 0.11 : 0.049);
        face(p(0.16 * t, 0, h * t), p(0.16 * t + 0.025, w, h * (t + 0.024)), p(0.16 * t, w * 0.61, h * (t + 0.075)), 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  g.computeVertexNormals();
  return g;
}

export function courtUnderstory(plants: Underplant[], sample: (x: number, z: number) => Spot) {
  const group = new THREE.Group(), material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const models = new Map<string, THREE.BufferGeometry>();
  const tiles = new Map<string, { model: THREE.BufferGeometry; matrices: THREE.Matrix4[] }>();
  const scale = new THREE.Vector3();
  for (const { at, kind, height, radius, angle } of plants) {
    const land = sample(at.x, at.z);
    const variant = Math.abs(Math.round(at.x * 17 + at.z * 41)) % 2, key = kind + variant;
    let model = models.get(key);
    if (!model) models.set(key, model = specimen(kind, variant));
    const cell = key + '/' + Math.floor(at.x / 96) + '/' + Math.floor(at.z / 96);
    let tile = tiles.get(cell);
    if (!tile) tiles.set(cell, tile = { model, matrices: [] });
    const m = new THREE.Matrix4().makeRotationY(-angle).scale(scale.set(radius, height, radius));
    // Follow the support plane in both horizontal axes. The stem stays upright.
    const dy = (column: number) => -(land.nx * m.elements[column] + land.nz * m.elements[column + 2]) / land.ny;
    m.elements[1] = dy(0); m.elements[9] = dy(8);
    m.setPosition(at.x, land.height + (kind === 'roots' || kind === 'mulch' ? 0.012 : 0.004), at.z);
    tile.matrices.push(m);
  }
  for (const { model, matrices } of tiles.values()) {
    const mesh = new THREE.InstancedMesh(model, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.userData.detailRange = 62;
    group.add(mesh);
  }
  return group;
}
