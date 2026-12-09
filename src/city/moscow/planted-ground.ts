import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { type P } from './geometry.ts';
import type { Surfaces } from './scene-geometry.ts';

export interface PlantedBank {
  corner: P;
  length: number;
  width: number;
  alongZ: boolean;
  rise: number;
  seed: number;
  roots: P[];
}

// Each bed has a low toe at the walk and a broad higher shoulder inside.
// The same triangles provide the walking surface, colour and exclusion mask.
export function plantedGround(bank: PlantedBank, base: (p: P) => number, surfaces: Surfaces) {
  const phase = bank.seed * 0.00031;
  const count = Math.ceil(bank.length / 0.8),
    rows = Math.max(5, Math.ceil(bank.width / 0.62));
  function vertex(i: number, j: number) {
    const s = i / count,
      t = j / rows;
    const inset = Math.min(1.05, bank.width * 0.26) * (1 - Math.sin(Math.PI * t));
    const u = inset + s * (bank.length - 2 * inset);
    const edge = 0.12 + (0.13 + 0.12 * Math.sin(s * 8 + phase)) * Math.sin(Math.PI * s);
    const v = edge + t * (bank.width - 2 * edge);
    const x = bank.corner.x + (bank.alongZ ? v : u),
      z = bank.corner.z + (bank.alongZ ? u : v);
    const distance = Math.min(u, bank.length - u, v, bank.width - v);
    const shoulder = Math.min(1, Math.max(0, (distance - edge) / Math.min(1.55, bank.width * 0.39)));
    const ridge = shoulder * (2 - shoulder) * Math.min(1, 4 * s, 4 * (1 - s));
    const root = Math.sqrt(Math.min(100, ...bank.roots.map((p) => (p.x - x) ** 2 + (p.z - z) ** 2)));
    const shade = Math.min(1, root / 3.7);
    const patch = Math.sin(x * 1.13 + Math.cos(z * 0.77)) * 0.1 + Math.sin(z * 1.85 - x * 0.82) * 0.065;
    const growth = Math.max(0, Math.min(1, shade * (0.24 + 0.72 * ridge) + patch));
    const earth = [104, 89, 72],
      turf = [99, 114, 75];
    const tint =
      '#' +
      earth
        .map((v, k) =>
          Math.round(v + (turf[k] - v) * growth)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
    const y = base({ x, z }) + 0.032 + ridge * bank.rise * (0.88 + 0.12 * Math.sin(s * 9 + phase));
    return { x, y, z, tint };
  }
  let previous = Array.from({ length: rows + 1 }, (_, j) => vertex(0, j));
  for (let i = 1; i <= count; i++) {
    const next = Array.from({ length: rows + 1 }, (_, j) => vertex(i, j));
    for (let j = 0; j < rows; j++) {
      const a = previous[j],
        b = next[j],
        c = next[j + 1],
        d = previous[j + 1];
      surfaces.earth(a, b, c);
      surfaces.earth(a, c, d);
    }
    previous = next;
  }
}

// A repeating three-metre patch of fine soil, small stones and fallen leaves.
// Green cover varies at metre scale via the vertex colours above.
export function earthTexture() {
  const n = 256,
    pixels = new Uint8Array(n * n * 4),
    rng = зерно(82741);
  function put(x: number, y: number, r: number, g: number, b: number) {
    const k = 4 * (((y + n) % n) * n + ((x + n) % n));
    pixels[k] = r;
    pixels[k + 1] = g;
    pixels[k + 2] = b;
    pixels[k + 3] = 255;
  }
  const cells = 9,
    patches = Array.from({ length: cells * cells }, () => rng());
  const patch = (x: number, y: number) => patches[(x % cells) + (y % cells) * cells];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const xx = (x * cells) / n,
        yy = (y * cells) / n,
        ix = Math.floor(xx),
        iy = Math.floor(yy),
        u = xx - ix,
        v = yy - iy;
      const upper = patch(ix, iy) * (1 - u) + patch(ix + 1, iy) * u,
        lower = patch(ix, iy + 1) * (1 - u) + patch(ix + 1, iy + 1) * u;
      const grain = 186 + rng() * 43 + 24 * (upper * (1 - v) + lower * v);
      put(x, y, grain, grain, grain);
    }
  for (let i = 0; i < 1650; i++) {
    const x = Math.floor(rng() * n),
      y = Math.floor(rng() * n),
      leaf = rng() < 0.27;
    const d = leaf ? 1 : 0,
      v = leaf ? 213 + rng() * 35 : 145 + rng() * 96;
    put(x, y, v, v * (leaf ? 0.88 : 1), v * (leaf ? 0.65 : 0.98));
    put(x + 1, y + d, v, v * (leaf ? 0.86 : 1), v * (leaf ? 0.69 : 0.96));
    if (leaf) put(x + 2, y + d, v * 0.92, v * 0.83, v * 0.68);
  }
  const map = new THREE.DataTexture(pixels, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

// Ground layers follow accumulated shade. Exposed roots and leaf litter occupy
// the trunk collar, with low growth returning in drifts farther from the trunk.
export function bankUnderstory(
  bank: PlantedBank,
  ground: (x: number, z: number) => number,
  paint: Surfaces['paint'],
) {
  const rng = зерно(bank.seed ^ 0x321f0);
  const local = (u: number, v: number) => ({
    x: bank.corner.x + (bank.alongZ ? v : u),
    z: bank.corner.z + (bank.alongZ ? u : v),
  });
  const inBed = (p: P) =>
    p.x > bank.corner.x + 0.22 &&
    p.z > bank.corner.z + 0.22 &&
    p.x < bank.corner.x + (bank.alongZ ? bank.width : bank.length) - 0.22 &&
    p.z < bank.corner.z + (bank.alongZ ? bank.length : bank.width) - 0.22;
  const point = (p: P, y: number) => ({ ...p, y: ground(p.x, p.z) + y });
  const palettes = ['#66714c', '#818653', '#737f51', '#586b47'];
  for (let i = 0; i < bank.length * bank.width * 0.7; i++) {
    const center = local(rng() * bank.length, rng() * bank.width);
    const rootGap = Math.min(8, ...bank.roots.map((p) => Math.hypot(center.x - p.x, center.z - p.z)));
    const leafFall = rootGap < 1.6 || rng() < 0.22;
    for (let n = 0; n < 3 + Math.floor(rng() * 10); n++) {
      const t = rng() * Math.PI * 2,
        r = 0.46 * Math.sqrt(rng());
      const x = center.x + r * Math.cos(t),
        z = center.z + r * Math.sin(t);
      if (!inBed({ x, z })) continue;
      const a = rng() * Math.PI * 2,
        dx = Math.cos(a),
        dz = Math.sin(a);
      if (leafFall) {
        const length = 0.05 + rng() * 0.065,
          w = length * 0.22;
        const tip = point({ x: x + length * dx, z: z + length * dz }, 0.019);
        const foot = point({ x, z }, 0.011);
        const mid = { x: x + length * 0.46 * dx, z: z + length * 0.46 * dz };
        const left = point({ x: mid.x - w * dz, z: mid.z + w * dx }, 0.013);
        const right = point({ x: mid.x + w * dz, z: mid.z - w * dx }, 0.023);
        paint.tri(foot, left, tip, '#95805b');
        paint.tri(foot, tip, right, '#857654');
      } else {
        const base = point({ x, z }, 0.005),
          tint = palettes[Math.floor(rng() * palettes.length)];
        for (let j = 0; j < 4; j++) {
          const b = a + j * 1.63,
            ex = Math.cos(b),
            ez = Math.sin(b);
          const height = 0.06 + rng() * 0.14,
            reach = 0.047 + rng() * 0.15,
            w = 0.015 + rng() * 0.014;
          const ridge = { x: x + ex * reach * 0.52, z: z + ez * reach * 0.52, y: base.y + height };
          const side = { x: ridge.x - ez * w, z: ridge.z + ex * w, y: ridge.y - 0.015 };
          const tip = { x: x + ex * reach, z: z + ez * reach, y: base.y + height * 0.66 };
          paint.tri(base, side, ridge, tint);
          paint.tri(side, tip, ridge, tint);
        }
      }
    }
  }
  for (const root of bank.roots)
    for (let j = 0; j < 5; j++) {
      const angle = ((j + rng() * 0.55) * Math.PI * 2) / 5,
        reach = 0.85 + rng() * 0.68;
      const dx = Math.cos(angle),
        dz = Math.sin(angle);
      const along = (u: number, v: number) => ({ x: root.x + u * dx - v * dz, z: root.z + u * dz + v * dx });
      const end = along(reach, 0.1);
      if (!inBed(end)) continue;
      const tip = point(end, 0.015),
        left = point(along(0.2, 0.18), 0.025),
        right = point(along(0.2, -0.18), 0.025);
      const shoulder = point(along(0.19, 0), 0.32),
        mid = point(along(reach * 0.56, 0.026), 0.1);
      paint.tri(left, shoulder, mid, '#514b3c');
      paint.tri(shoulder, right, mid, '#464335');
      paint.tri(left, mid, tip, '#544e3f');
      paint.tri(mid, right, tip, '#484638');
    }
}
