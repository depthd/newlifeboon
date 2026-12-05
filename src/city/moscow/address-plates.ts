import * as THREE from 'three';
import type { District } from './district.ts';

export const addressMountHeightM = 2.75;
export const streetPlate = { center: -0.25, width: 1.19, height: 0.25 };
export const housePlate = { center: 0.54, width: 0.32, height: 0.28 };

// The lettering is shared by every address on a street. Only two quads per
// building (street and house number); both use one mipmapped sheet.
export function addressPlates(book: District['addresses'], groundAt: (x: number, z: number) => number) {
  const data = Object.values(book.buildings),
    numbers = [...new Set(data.map((a) => String(a.number)))];
  const labels = [...book.names, ...numbers],
    cols = 4,
    w = 256,
    h = 52;
  const canvas = document.createElement('canvas');
  canvas.width = w * cols;
  canvas.height = Math.ceil(labels.length / cols) * h;
  const ctx = canvas.getContext('2d')!;
  labels.forEach((s, i) => {
    const x = (i % cols) * w,
      y = Math.floor(i / cols) * h;
    ctx.fillStyle = '#213f66';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#c2d5dd';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
    ctx.fillStyle = '#fff9eb';
    ctx.font = i < book.names.length ? '600 27px sans-serif' : 'bold 38px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x + w / 2, y + h / 2 + 1, w - 18);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshLambertMaterial({ map: texture });
  const tiles = new Map<string, { pos: number[]; uv: number[] }>();
  for (const a of data) {
    const { at, normal: n } = a.plaque,
      height = groundAt(at.x, at.z) + addressMountHeightM,
      key = Math.floor(at.x / 140) + ',' + Math.floor(at.z / 140);
    const tile = tiles.get(key) ?? { pos: [], uv: [] };
    tiles.set(key, tile);
    function plate(center: number, size: number, tall: number, index: number) {
      const u = (index % cols) * w,
        v = Math.floor(index / cols) * h;
      const uv = [
        [u + 1, v + h - 1],
        [u + w - 1, v + h - 1],
        [u + w - 1, v + 1],
        [u + 1, v + 1],
      ];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const d = center + ((i === 0 || i === 3 ? -1 : 1) * size) / 2;
        tile.pos.push(at.x + n.z * d, height + ((i > 1 ? 1 : -1) * tall) / 2, at.z - n.x * d);
        tile.uv.push(uv[i][0] / canvas.width, 1 - uv[i][1] / canvas.height);
      }
    }
    plate(streetPlate.center, streetPlate.width, streetPlate.height, a.streetId);
    plate(housePlate.center, housePlate.width, housePlate.height, book.names.length + numbers.indexOf(String(a.number)));
  }
  const group = new THREE.Group();
  for (const g of tiles.values()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData.detailRange = 75;
    group.add(mesh);
  }
  return group;
}
