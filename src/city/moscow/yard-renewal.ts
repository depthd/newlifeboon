import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { dist, project, type P } from './geometry.ts';
import { clipGround } from './terrain.ts';
import type { YardEquipment } from './courtyard.ts';
import type { Instances, MeshBatch, Surfaces } from './scene-geometry.ts';
import type { Spot } from '../../car/ground.ts';

interface Repair {
  outline: P[];
  tone: string;
}
interface IronCover {
  at: P;
  angle: number;
}
export interface GardenRing {
  at: P;
  radius: number;
  color: string;
  flowers: boolean;
}

// Utility work crosses the short distance from a stairwell to the lane edge.
// The other resurfacing follows the turning apron at the courtyard entrance.
export function yardRenewal(
  origin: P,
  lane: number,
  gate: number,
  end: number,
  doors: number[],
  walk: number,
  seed: number,
) {
  const rng = зерно(seed ^ 0x215761);
  const local = (u: number, v: number) => ({ x: origin.x + u, z: origin.z + v });
  const repairs: Repair[] = [],
    covers: IronCover[] = [],
    rings: GardenRing[] = [];
  function patch(cx: number, cz: number, hx: number, hz: number, skew: number, tone: string) {
    const points = [
      [-0.95, -0.89],
      [-0.4, -1],
      [0.93, -0.95],
      [1, 0.15],
      [0.94, 0.91],
      [0.41, 1],
      [-1, 0.92],
      [-0.93, 0.11],
    ];
    repairs.push({ tone, outline: points.map(([u, v]) => local(cx + u * hx + v * skew, cz + v * hz)) });
  }
  for (const [i, x] of doors.entries()) {
    if (i % 2 !== seed % 2 || x < gate + 2.8 || x > end - 2.8) continue;
    const dx = x + (rng() - 0.5) * 1.2;
    patch(dx, lane + 0.19, 0.64 + rng() * 0.46, 1.93 + rng() * 0.22, 0.28 + rng() * 0.35, '#696b69');
    covers.push({ at: local(dx + 0.21, lane + 0.71), angle: rng() * Math.PI });
  }
  patch(gate + 5.6, lane - 0.69, 2.1, 1.08, -0.28, '#74736e');
  // One stretch is maintained by residents of the neighbouring stairwell.
  const i = seed % Math.min(3, doors.length - 1);
  const a = doors[i] + 3.65,
    b = doors[i + 1] - 3.7;
  for (let x = a + 0.44; x < b - 0.35; x += 0.92 + rng() * 0.18) {
    const color = ['#474c48', '#637666', '#908169', '#475c64'][Math.floor(rng() * 4)];
    rings.push({
      at: local(x, walk - 1.42 - 0.16 * rng()),
      radius: 0.325 + 0.034 * rng(),
      color,
      flowers: rng() < 0.41,
    });
  }
  return { repairs, covers, rings };
}

export function renewalDetails(
  detail: ReturnType<typeof yardRenewal>,
  sample: (x: number, z: number) => Spot,
  props: Instances,
  paint: MeshBatch,
) {
  const point = (p: P, offset: number) => ({ ...p, y: sample(p.x, p.z).height + offset });
  for (const patch of detail.repairs) {
    const centre = patch.outline.reduce(
      (a, p) => ({ x: a.x + p.x / patch.outline.length, z: a.z + p.z / patch.outline.length }),
      { x: 0, z: 0 },
    );
    for (const [i, a] of patch.outline.entries()) {
      const b = patch.outline[(i + 1) % patch.outline.length];
      // The pavement tint is a finish below the relief of the iron cover.
      paint.tri(point(centre, 0.009), point(a, 0.009), point(b, 0.009), patch.tone);
    }
  }
  for (const cover of detail.covers) {
    const { at, angle } = cover;
    const polar = (r: number, t: number) => ({
      x: at.x + r * Math.cos(t + angle),
      z: at.z + r * Math.sin(t + angle),
    });
    for (let i = 0; i < 24; i++) {
      const a = (i * Math.PI) / 12,
        b = ((i + 1) * Math.PI) / 12;
      const lo = point(polar(0.319, a), 0.017),
        hi = point(polar(0.319, b), 0.017);
      paint.tri(point(at, 0.02), lo, hi, '#4e504b');
      const oa = point(polar(0.358, a), 0.016),
        ob = point(polar(0.358, b), 0.016);
      paint.tri(oa, ob, lo, '#74736b');
      paint.tri(ob, hi, lo, '#666962');
      if (i % 2) continue;
      paint.tri(
        point(polar(0.13, a), 0.022),
        point(polar(0.28, a), 0.023),
        point(polar(0.27, a + 0.055), 0.023),
        '#797970',
      );
    }
  }
  if (!detail.rings.length) return;
  const key = 'resident-rubber-rings';
  const geometry = new THREE.TorusGeometry(1, 0.234, 8, 24);
  geometry.rotateX(-Math.PI / 2);
  const group = { geo: geometry, matrices: [] as THREE.Matrix4[], colors: [] as THREE.Color[] };
  props.groups.set(key, group);
  for (const [i, ring] of detail.rings.entries()) {
    const ground = sample(ring.at.x, ring.at.z).height;
    const r = ring.radius / 1.234;
    const matrix = new THREE.Matrix4().makeScale(r, 0.32, r).setPosition(ring.at.x, ground + 0.075, ring.at.z);
    group.matrices.push(matrix);
    group.colors.push(new THREE.Color(ring.color));
    props.add('trunk', { ...ring.at, y: ground + 0.062 }, { x: r * 1.83, y: 0.07, z: r * 1.83 }, '#665648');
    if (ring.flowers)
      for (let j = 0; j < 7; j++) {
        const t = j * 2.39 + i,
          dr = 0.15 * Math.sqrt((j + 0.4) / 7);
        const x = ring.at.x + dr * Math.cos(t),
          z = ring.at.z + dr * Math.sin(t);
        props.add('crown', { x, y: ground + 0.135, z }, { x: 0.104, y: 0.092, z: 0.095 }, '#637650');
        if (j % 2)
          props.add(
            'crown',
            { x, y: ground + 0.184, z },
            { x: 0.046, y: 0.04, z: 0.048 },
            i % 3 ? '#ae9a69' : '#b27d80',
          );
      }
  }
}

// Compacted fines are light at the gate and beside well-used apparatus.
// Small undisturbed shoulders keep a dull green-brown tint around the edges.
export function oldPlaySurface(
  poly: P[],
  gate: P | undefined,
  items: YardEquipment[],
  surfaces: Surfaces,
  base: (p: P) => number,
) {
  const size = 1.15;
  function vertex(p: P) {
    const edge = Math.min(...poly.map((a, i) => dist(p, project(p, a, poly[(i + 1) % poly.length]))));
    const wear = Math.min(
      8,
      ...items.map((e) => dist(p, e.at) - e.clearRadiusM * 0.63),
      ...(gate ? items.map((e) => dist(p, project(p, gate, e.at)) + 0.75) : []),
    );
    const grass = Math.max(0, Math.min(1, wear / 3)) * (0.36 + 0.64 * Math.max(0, 1 - edge / 2.5));
    const noise = Math.sin(p.x * 1.12 + Math.sin(p.z * 0.82)) * 3.8 + Math.cos(p.z * 0.94 - p.x * 0.86) * 2.5;
    const rgb = [171 - 49 * grass + noise, 150 - 25 * grass + noise, 120 - 32 * grass + noise];
    return {
      ...p,
      y: base(p) + 0.09,
      tint: '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''),
    };
  }
  const xs = poly.map((p) => p.x),
    zs = poly.map((p) => p.z);
  for (let x = Math.floor(Math.min(...xs) / size) * size; x < Math.max(...xs); x += size) {
    const strip = clipGround(
      clipGround(poly, (p) => p.x - x),
      (p) => x + size - p.x,
    );
    if (strip.length < 3) continue;
    for (let z = Math.floor(Math.min(...zs) / size) * size; z < Math.max(...zs); z += size) {
      const cell = clipGround(
        clipGround(strip, (p) => p.z - z),
        (p) => z + size - p.z,
      ).map(vertex);
      for (let j = 2; j < cell.length; j++) {
        const a = cell[0],
          b = cell[j - 1],
          c = cell[j];
        surfaces.triangle(a, b, c, a.tint, 'sidewalk', 'sidewalk', 0, undefined, [a.tint, b.tint, c.tint]);
      }
    }
  }
}
