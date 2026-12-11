import * as THREE from 'three';
import { dist, mix, type P } from './geometry.ts';
import type { Fence } from './buildings-detail.ts';

/** Panels share their end posts. At a raised pavement edge insert a shorter
 * panel so that a straight lower rail cannot disappear into the kerb. */
export function fencePanels(f: Pick<Fence, 'a' | 'b'>, support: (p: P) => number) {
  const count = Math.ceil(dist(f.a,f.b)/2.5);
  const panels:{a:P;b:P;ay:number;by:number;postA:boolean;postB:boolean}[] = [];
  for(let i=0;i<count;i++) {
    // Sample more finely than a kerbstone. Reuse these levels for the frame
    // and mesh, and retain the original post spacing on each side of a step.
    const steps=Math.max(1,Math.ceil(dist(f.a,f.b)/count/0.04));
    const points=Array.from({length:steps+1},(_,j)=>mix(f.a,f.b,(i+j/steps)/count));
    const levels=points.map(support);
    function panel(first:number,last:number) {
      let aY=levels[first], bY=levels[last], split=-1, error=0.024;
      for(let j=first+1;j<last;j++) {
        const delta=Math.abs(levels[j]-(aY+(bY-aY)*(j-first)/(last-first)));
        if(delta>error){error=delta;split=j;}
      }
      if(split>=0){panel(first,split);panel(split,last);return;}
      if(last===first+1 && Math.abs(aY-bY)>0.055) aY=bY=Math.max(aY,bY);
      panels.push({a:points[first],b:points[last],ay:aY,by:bY,postA:first===0,postB:last===steps});
    }
    panel(0,steps);
  }
  return panels;
}

/** Welded panels have a fine open grid. The existing posts and gates also
 * carry the boundary at distances where individual wires disappear. */
export function sportsFenceMesh(fences: Fence[], ground:(p:P)=>number, prepared?:Map<Fence,ReturnType<typeof fencePanels>>) {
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
    const panels=prepared?.get(f) ?? fencePanels(f,ground);
    for (const {a,b,ay,by} of panels) {
      const key = Math.floor(a.x / 128) + ',' + Math.floor(a.z / 128);
      let tile = tiles.get(key);
      if (!tile) tiles.set(key, (tile = { pos: [], uv: [], indices: [] }));
      const index = tile.pos.length / 3,
        base = 0.075,
        top = f.heightM - 0.09;
      tile.pos.push(a.x, ay + base, a.z, b.x, by + base, b.z, b.x, by + top, b.z, a.x, ay + top, a.z);
      const u = dist(f.a,a) / 0.55,
        v = dist(f.a,b) / 0.55;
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
