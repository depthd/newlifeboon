import * as THREE from 'three';
import type { Material } from '../../surface/index.ts';

// One repeating, mipmapped metre-scale sample per finish; the camera never moves its origin.
export function streetFinish(kind: Material) {
  if (kind === 'marking') return null;
  const size = 256, data = new Uint8Array(size * size * 4);
  let seed = 62031;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const stones = Array.from({ length: 64 }, () => noise());
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const grain = noise(), wave = Math.sin(2 * Math.PI * x / size) * Math.cos(4 * Math.PI * z / size);
    let r, g, b;
    if (kind === 'sidewalk') {
      // Sawn granite flags, staggered joints and a small tone change between adjacent stones.
      const row = Math.floor(z / 32), shifted = (x + (row % 2) * 32) % size;
      const stone = stones[row * 4 + Math.floor(shifted / 64)];
      const joint = Math.min(shifted % 64, z % 32);
      const value = (joint === 0 ? 0.62 : joint === 1 ? 0.96 : 0.91) * (212 + 29 * stone + 14 * grain);
      r = value; g = value * (0.984 + stone * 0.012); b = value * (0.965 + stone * 0.027);
    } else if (kind === 'curb') {
      const joint = x % 64 === 0 ? 0.57 : 1;
      r = g = b = (212 + 31 * grain + 10 * stones[Math.floor(x / 64)]) * joint;
    } else if (kind === 'asphalt') {
      const grit = grain > 0.94 ? 32 : grain < 0.12 ? -22 : 0;
      r = g = b = 216 + wave * 6 + 17 * grain + grit;
    } else {
      const dry = (1 + wave) * 0.5;
      r = 220 + grain * 19 + dry * 15; g = 225 + grain * 20 - dry * 7; b = 213 + grain * 20;
    }
    const i = (z * size + x) * 4;
    data[i] = Math.min(255, r); data[i + 1] = Math.min(255, g); data[i + 2] = Math.min(255, b); data[i + 3] = 255;
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipMapLinearFilter;
  map.generateMipmaps = true; map.anisotropy = 4;
  map.repeat.setScalar(kind === 'grass' ? 1 / 8 : 1 / 3.2);
  map.needsUpdate = true;
  return map;
}
