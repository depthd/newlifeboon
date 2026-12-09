import * as THREE from 'three';
import type { District } from './district.ts';
import { dist, mix } from './geometry.ts';
import { localSeed } from './land-use.ts';
import { facadeThreshold, type FacadeGround } from './facades-3d.ts';

/** Short strips below cornices and lights at public and secondary entrances. */
export function facadeLights(plan: District, groundAt?: FacadeGround) {
  const pos: number[] = [],
    colors: number[] = [];
  const point = (x: number, y: number, z: number, c: THREE.Color) => {
    pos.push(x, y, z);
    colors.push(c.r, c.g, c.b);
  };
  const gold = new THREE.Color('#ffe0a6'),
    pearl = new THREE.Color('#dce9ed');
  for (const b of plan.buildings) {
    for (const entry of b.entrances) {
      // The residential fixture already has a luminous lens in the facade batch,
      // fixed to its actual jamb or soffit on the graded landing.
      if (b.kind === 'house' && entry.kind === 'stairwell') continue;
      const threshold = groundAt ? facadeThreshold(groundAt, entry.at, entry.outward, entry.widthM / 2).top : b.baseM;
      const x = entry.at.x + entry.outward.x * 0.28,
        z = entry.at.z + entry.outward.z * 0.28,
        y = threshold + 2.42;
      const half = entry.kind === 'public' ? 0.43 : 0.23;
      point(x - entry.outward.z * half, y, z + entry.outward.x * half, gold);
      point(x + entry.outward.z * half, y, z - entry.outward.x * half, gold);
    }
    const selected =
      b.housingClass === 'business' ||
      b.housingClass === 'premium' ||
      (b.housingType === 'historic' && b.storefront && localSeed(b.id, plan.seed) % 3 === 0);
    if (!selected) continue;
    const sections = b.sections ?? [{ poly: b.poly, height: b.eavesM }];
    for (const s of sections) {
      const ring = s.poly,
        sign = Math.sign(
          ring.reduce((sum, a, i) => {
            const u = ring[(i + 1) % ring.length];
            return sum + a.x * u.z - u.x * a.z;
          }, 0),
        );
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          c = ring[(i + 1) % ring.length],
          d = dist(a, c);
        if (d < 10) continue;
        const nx = (sign * (c.z - a.z)) / d,
          nz = (-sign * (c.x - a.x)) / d;
        for (const t of [0.06, 0.94]) {
          const p = mix(a, c, t);
          point(p.x + nx * 0.22, b.baseM + s.height - 0.62, p.z + nz * 0.22, b.sections ? pearl : gold);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 }),
  );
}
