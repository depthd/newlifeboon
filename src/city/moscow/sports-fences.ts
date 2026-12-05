import * as THREE from 'three';
import { dist, mix, type P } from './geometry.ts';
import type { Fence } from './buildings-detail.ts';

/** Welded panels have a fine open grid. The existing posts and gates also
 * carry the boundary at distances where individual wires disappear. */
export function sportsFenceMesh(fences: Fence[], ground: (p: P) => number) {
  const size = 64,
    pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = x % 16 < 1 || y % 32 < 1 ? 255 : 0;
    }
  const map = new THREE.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const material = new THREE.MeshLambertMaterial({
    color: '#536258',
    map,
    alphaTest: 0.23,
    side: THREE.DoubleSide,
  });
  const tiles = new Map<string, { pos: number[]; uv: number[]; indices: number[] }>();
  for (const f of fences) {
    if (f.kind !== 'mesh') continue;
    const length = dist(f.a, f.b),
      panels = Math.ceil(length / 2.5);
    for (let i = 0; i < panels; i++) {
      const a = mix(f.a, f.b, i / panels),
        b = mix(f.a, f.b, (i + 1) / panels);
      const key = Math.floor(a.x / 128) + ',' + Math.floor(a.z / 128);
      let tile = tiles.get(key);
      if (!tile) tiles.set(key, (tile = { pos: [], uv: [], indices: [] }));
      const index = tile.pos.length / 3,
        base = 0.075,
        top = f.heightM - 0.09;
      const ay = ground(a),
        by = ground(b);
      tile.pos.push(a.x, ay + base, a.z, b.x, by + base, b.z, b.x, by + top, b.z, a.x, ay + top, a.z);
      const u = (i * length) / panels / 0.55,
        v = ((i + 1) * length) / panels / 0.55;
      tile.uv.push(u, 0, v, 0, v, (top - base) / 0.55, u, (top - base) / 0.55);
      tile.indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
    }
  }
  const group = new THREE.Group();
  for (const tile of tiles.values()) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(tile.pos, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(tile.uv, 2));
    geometry.setIndex(tile.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.detailRange = 65;
    group.add(mesh);
  }
  return group;
}
