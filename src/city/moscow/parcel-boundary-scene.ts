import * as THREE from 'three';
import { dist, mix, type P } from './geometry.ts';
import type { ParcelBoundary } from './parcel-boundaries.ts';
import type { Instances } from './scene-geometry.ts';

/** Thin open metal pales share one repeating cutout. The actual posts, caps and
 * horizontal rails keep their section and silhouette at oblique vehicle views. */
export function parcelBoundaryScene(sites: ParcelBoundary[], props: Instances, ground: (p: P) => number) {
  const tiles = new Map<string, { pos: number[]; uv: number[]; indices: number[] }>();
  const group = new THREE.Group();
  for (const site of sites) {
    const park = site.kind === 'park',
      verge = site.kind === 'verge';
    const height = park ? 1.36 : verge ? 0.57 : 1.16;
    const steel = park ? '#374a43' : verge ? '#505e54' : '#424b48';
    const posts = new Set<string>();
    const gateEnds = new Set(
      site.gates.flatMap((g) => [g.a, g.b]).map((p) => p.x.toFixed(3) + '/' + p.z.toFixed(3)),
    );
    for (const span of site.spans) {
      const length = dist(span.a, span.b),
        bays = Math.ceil(length / (verge ? 2.6 : 2.4));
      const heading = -Math.atan2(span.b.z - span.a.z, span.b.x - span.a.x);
      let a = span.a,
        ya = ground(a);
      function post(p: P, y: number) {
        const key = p.x.toFixed(3) + '/' + p.z.toFixed(3);
        if (posts.has(key)) return;
        posts.add(key);
        const gate = !verge && gateEnds.has(key);
        const h = height + (gate ? 0.21 : 0.02),
          width = gate ? 0.19 : verge ? 0.06 : 0.09;
        props.add('box', { ...p, y: y + h / 2 - 0.02 }, { x: width, y: h + 0.04, z: width }, steel, heading);
        if (!verge)
          props.add(
            'box',
            { ...p, y: y + h + 0.013 },
            { x: width + 0.035, y: 0.034, z: width + 0.035 },
            steel,
            heading,
          );
      }
      post(a, ya);
      for (let i = 1; i <= bays; i++) {
        const b = mix(span.a, span.b, i / bays),
          yb = ground(b),
          mid = mix(a, b, 0.5);
        post(b, yb);
        for (const h of [0.22, height - (verge ? 0.04 : 0.17)]) {
          const rail = props.add(
            'box',
            { ...mid, y: (ya + yb) / 2 + h },
            { x: length / bays, y: verge ? 0.038 : 0.043, z: 0.042 },
            steel,
            heading,
          );
          rail.elements[1] = yb - ya;
        }
        if (!verge) {
          const key = Math.floor(mid.x / 128) + '/' + Math.floor(mid.z / 128);
          let tile = tiles.get(key);
          if (!tile) tiles.set(key, (tile = { pos: [], uv: [], indices: [] }));
          const n = tile.pos.length / 3,
            base = 0.12,
            top = height - 0.035;
          tile.pos.push(a.x, ya + base, a.z, b.x, yb + base, b.z, b.x, yb + top, b.z, a.x, ya + top, a.z);
          const pales = Math.max(1, Math.round(length / bays / (park ? 0.175 : 0.19)));
          tile.uv.push(0, 0, pales, 0, pales, 1, 0, 1);
          tile.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
        }
        a = b;
        ya = yb;
      }
    }
    for (const p of site.bollards) {
      const y = ground(p);
      props.add('trunk', { ...p, y: y + 0.36 }, { x: 0.14, y: 0.74, z: 0.14 }, '#465252');
      props.add('trunk', { ...p, y: y + 0.62 }, { x: 0.145, y: 0.055, z: 0.145 }, '#d4cbb0');
    }
  }
  if (!tiles.size) return group;
  const pixels = new Uint8Array(32 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 32; x++) {
      const i = 4 * (y * 32 + x),
        half = y > 57 ? (64 - y) * 0.46 : 2.25;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = Math.abs(x - 15.5) <= half ? 255 : 0;
    }
  const map = new THREE.DataTexture(pixels, 32, 64);
  map.wrapS = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipMapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const material = new THREE.MeshLambertMaterial({
    color: '#3e4d46',
    map,
    alphaTest: 0.23,
    side: THREE.DoubleSide,
  });
  for (const tile of tiles.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tile.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(tile.uv, 2));
    geo.setIndex(tile.indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData.detailRange = 110;
    group.add(mesh);
  }
  return group;
}
