import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { коробка, собратьТвердь, type Форма } from '../твердь.ts';
import { Instances } from './scene-geometry.ts';
import { venuePoint, type Venue } from './commerce.ts';

export function furnishVenue(place: Venue, surfaceHeight: (x: number, z: number) => number) {
  const { left, right, depth, height, inward, origin, kind } = place;
  const point = (x: number, z: number) => venuePoint(origin, inward, x, z);
  const corners = [point(left, 0.18), point(right, 0.18), point(left, depth), point(right, depth)];
  const floor = Math.max(place.base, ...corners.map((p) => surfaceHeight(p.x, p.z))) + 0.095;
  const yaw = Math.atan2(inward.x, inward.z),
    solids: Форма[] = [];
  const room = new THREE.Group(),
    objects = new Instances(),
    r = зерно(place.seed);
  const materials: THREE.Material[] = [],
    textures: THREE.Texture[] = [],
    planes: THREE.BufferGeometry[] = [];
  const width = right - left,
    mid = (left + right) / 2;
  const cafe = kind === 'coffee' || kind === 'cafe',
    market = kind === 'market';
  const accent = cafe
    ? '#885a42'
    : kind === 'pharmacy'
      ? '#417a69'
      : kind === 'boutique'
        ? '#9c7f6d'
        : market
          ? '#4b6568'
          : '#677b72';
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tint: string,
    solid = false,
  ) {
    if (Math.min(w, h, d) <= 0) return;
    const p = point(x, z);
    objects.add('box', { ...p, y: floor + y }, { x: w, y: h, z: d }, tint, yaw);
    if (solid) solids.push(коробка(p.x, p.z, -yaw, w, d));
  }
  function text(
    x: number,
    y: number,
    z: number,
    label: string,
    w: number,
    h: number,
    bg: string,
    out = false,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 96);
    ctx.font = '600 55px sans-serif';
    ctx.fillStyle = '#fffae9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 256, 49, 478);
    const tx = new THREE.CanvasTexture(canvas);
    tx.colorSpace = THREE.SRGBColorSpace;
    textures.push(tx);
    const mat = new THREE.MeshBasicMaterial({ map: tx });
    materials.push(mat);
    const geo = new THREE.PlaneGeometry(w, h);
    planes.push(geo);
    const mesh = new THREE.Mesh(geo, mat),
      p = point(x, z);
    mesh.position.set(p.x, floor + y, p.z);
    mesh.rotation.y = yaw + (out ? 0 : Math.PI);
    room.add(mesh);
  }
  const cap = depth - 0.11,
    front = 0.18;
  box(mid, -0.055, (front + depth) / 2, width, 0.11, depth - front, '#b3a799');
  box(mid, height + 0.035, (front + depth) / 2, width + 0.12, 0.07, depth - front + 0.1, '#e1dfd5');
  for (const x of [left, right]) {
    box(x, height / 2, (depth + front) / 2, 0.095, height, depth - front, '#ddd8c9', true);
    box(x + Math.sign(mid - x) * 0.065, 0.08, (depth + front) / 2, 0.035, 0.16, depth - front, '#655f53');
  }
  box(mid, height / 2, depth, width, height, 0.13, '#ddd6c9', true);
  box(mid, height / 2, front, width, height, 0.09, '#b8c5c2', true);
  // A glazed entrance and separate fixed display lights along the street-facing wall.
  for (let x = left + 0.25; x < right - 0.15; x += 1.35) {
    box(x, 1.3, front + 0.05, 0.045, 2.38, 0.05, '#424e4d');
  }
  for (const y of [0.23, 2.34]) box(mid, y, front + 0.05, width, 0.06, 0.05, '#48534d');
  for (const x of [-0.61, 0.61]) box(x, 1.09, front + 0.105, 0.07, 2.18, 0.06, '#3f504e');
  box(0, 2.17, front + 0.105, 1.28, 0.08, 0.08, '#3f504e');
  box(0.45, 1.03, front + 0.15, 0.04, 0.45, 0.05, '#e4e6df');
  text(0, 2.4, front + 0.1, 'ВЫХОД', 0.7, 0.19, '#387651', true);
  text(mid, height - 0.52, cap, place.name, Math.min(width - 0.36, market ? 5 : 3.2), 0.42, accent);
  for (let z = 1.5; z < depth; z += 2.8) {
    box(mid, height - 0.085, z, Math.min(width * 0.55, 3.8), 0.085, 0.16, '#fff5ce');
    if (z > 2) box(mid, 0.005, z, width - 0.12, 0.009, 0.012, '#8e887e');
  }
  const products = ['#b16242', '#e2c36d', '#54847b', '#7897a4', '#dccdb0', '#ae7d72'];
  function display(x: number, z: number, len: number, category: string) {
    box(x, 0.12, z, 0.7, 0.24, len, accent, true);
    const sign = Math.sign(mid - x);
    if (category === 'одежда') {
      box(x, 1.65, z, 0.045, 0.045, len, '#6a6056');
      for (const end of [-1, 1]) box(x, 0.87, z + end * (len / 2 - 0.06), 0.035, 1.62, 0.035, '#5b5853');
      for (let d = -len / 2 + 0.18; d < len / 2 - 0.08; d += 0.22) {
        const color = products[Math.floor(r() * products.length)];
        box(x, 1.21, z + d, 0.43, 0.65, 0.085, color);
        box(x, 1.53, z + d, 0.08, 0.2, 0.04, '#b6a48a');
      }
    } else {
      box(x - sign * 0.31, 1.08, z, 0.06, 1.95, len, '#a8a095');
      for (const h of [0.3, 0.73, 1.18, 1.62]) {
        box(x, h, z, 0.69, 0.045, len, '#d7d2c4');
        for (let d = -len / 2 + 0.13; d < len / 2 - 0.05; d += 0.22) {
          const tint =
            category === 'аптека' && r() < 0.65 ? '#e7e5d7' : products[Math.floor(r() * products.length)];
          const tall = category === 'книги' ? 0.29 : 0.12 + r() * 0.19;
          box(x + sign * 0.08, h + 0.03 + tall / 2, z + d, 0.24, tall, 0.12 + r() * 0.07, tint);
        }
      }
    }
  }
  function table(x: number, z: number) {
    box(x, 0.78, z, 0.86, 0.075, 0.78, '#b49069', true);
    box(x, 0.39, z, 0.12, 0.76, 0.14, '#52514a');
    for (const dir of [-1, 1]) {
      box(x, 0.43, z + dir * 0.59, 0.44, 0.08, 0.42, '#9b7955', true);
      box(x, 0.66, z + dir * 0.77, 0.44, 0.47, 0.055, '#b8966e');
      for (const dx of [-0.16, 0.16]) box(x + dx, 0.21, z + dir * 0.59, 0.045, 0.42, 0.3, '#635a50');
    }
    box(x, 0.89, z, 0.12, 0.14, 0.12, '#8d9c71');
  }
  function salon(x: number, z: number, sign: number) {
    box(x, 0.88, z, 0.54, 0.12, 1.15, '#97795f', true);
    box(x - sign * 0.19, 1.58, z, 0.06, 1.14, 1.03, '#635649');
    box(x - sign * 0.15, 1.58, z, 0.04, 1.05, 0.94, '#bad0d4');
    const chair = x + sign * 0.82;
    box(chair, 0.38, z, 0.43, 0.72, 0.44, '#646666', true);
    box(chair, 0.66, z, 0.61, 0.14, 0.59, '#725647');
    box(chair + sign * 0.26, 0.91, z, 0.1, 0.53, 0.58, '#725647');
  }
  function parcels(x: number, z: number) {
    box(x, 0.78, z, 0.72, 1.56, 1.9, '#b7a48a', true);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        box(x + Math.sign(mid - x) * 0.37, 0.25 + i * 0.34, z - 0.66 + j * 0.62, 0.045, 0.3, 0.57, '#a2825b');
        box(
          x + Math.sign(mid - x) * 0.4,
          0.26 + i * 0.34,
          z - 0.65 + j * 0.62,
          0.018,
          0.095,
          0.12,
          '#e4d8c6',
        );
      }
  }
  for (const [edge, sign] of [
    [left, 1],
    [right, -1],
  ]) {
    if (Math.abs(edge) < 2.05) continue;
    const px = edge + sign * 0.52;
    for (let z = 2.15; z < depth - 2.0; z += market ? 3.7 : 2.55) {
      if (cafe) table(sign < 0 ? Math.max(1.7, edge - 2.1) : Math.min(-1.7, edge + 2.1), z);
      else if (kind === 'salon') salon(px, z, sign);
      else if (kind === 'pickup') parcels(px, z);
      else {
        const category =
          kind === 'boutique' || kind === 'atelier'
            ? 'одежда'
            : kind === 'books'
              ? 'книги'
              : kind === 'pharmacy'
                ? 'аптека'
                : 'товары';
        display(px, z, market ? 2.7 : 1.75, category);
        if (market) {
          const tenant = ['КНИГИ', 'КОФЕ', 'ПРОДУКТЫ', 'АТЕЛЬЕ'][Math.floor(r() * 4)];
          text(px + sign * 0.45, 2.36, z + 0.9, tenant, 1, 0.23, accent);
          box(px, 2.08, z, 1.55, 0.14, 2.9, '#7f6657');
        }
      }
    }
  }
  if (depth > 3.5 && width > 3.1) {
    const length = Math.min(cafe ? 4.6 : 3.1, width - 0.95),
      z = depth - 1.6;
    box(mid, 0.5, z, length, 0.96, 0.78, accent, true);
    for (let sx = -length / 2 + 0.065; sx < length / 2; sx += 0.14)
      box(mid + sx, 0.49, z - 0.4, 0.025, 0.85, 0.025, cafe ? '#af825c' : '#887d68');
    box(mid, 1.01, z, length + 0.12, 0.075, 0.88, '#d4c6b3');
    box(mid + length * 0.26, 1.12, z, 0.15, 0.19, 0.15, '#555854');
    box(mid + length * 0.26, 1.28, z, 0.39, 0.25, 0.07, '#343c3d');
    box(mid + length * 0.26, 1.28, z - 0.04, 0.32, 0.18, 0.012, '#8aaba4');
    if (cafe) {
      box(mid, 1.23, z, 0.67, 0.4, 0.42, '#626767');
      for (const dx of [-0.18, 0.16]) {
        box(mid + dx, 1.1, z - 0.17, 0.13, 0.11, 0.13, '#fff0d6');
        box(mid + dx, 1.32, z - 0.23, 0.13, 0.045, 0.12, '#343b3c');
      }
      // Glass pastry case with three trays. Thin framing leaves the food visible.
      const displayX = mid - length * 0.27;
      for (const dx of [-0.63, 0.63])
        for (const dz of [-0.28, 0.28]) box(displayX + dx, 1.28, z + dz, 0.032, 0.47, 0.032, '#6c7774');
      box(displayX, 1.51, z, 1.31, 0.04, 0.62, '#afc2bd');
      for (const y of [1.08, 1.29]) {
        box(displayX, y, z, 1.25, 0.025, 0.56, '#b7ad9e');
        for (let j = 0; j < 4; j++) box(displayX - 0.43 + j * 0.28, y + 0.07, z, 0.2, 0.1, 0.26, '#bd8b52');
      }
      box(mid, 0.62, cap - 0.32, length + 0.1, 1.2, 0.46, '#9b795a');
      for (const h of [1.47, 1.88]) {
        box(mid, h, cap - 0.25, length, 0.055, 0.34, '#936d4f');
        for (let j = 0; j < Math.floor(length / 0.3); j++) {
          const px = mid - length / 2 + 0.2 + j * 0.29;
          box(px, h + 0.13, cap - 0.27, 0.13, 0.19, 0.14, j % 4 === 0 ? '#687c70' : '#e0d4bd');
        }
      }
      for (const side of [-1, 1]) {
        const px = mid + side * Math.min(2.5, width * 0.3);
        box(px, height - 0.27, z + 0.08, 0.025, 0.48, 0.025, '#504c43');
        box(px, height - 0.56, z + 0.08, 0.37, 0.16, 0.37, '#a28260');
        box(px, height - 0.65, z + 0.08, 0.29, 0.03, 0.29, '#ffe7b0');
      }
      if (width > 5) {
        text(mid - 2.0, 2.22, cap, 'КОФЕ  ·  ЧАЙ', 1.45, 0.33, '#42504b');
        text(mid + 2.0, 2.22, cap, 'ХЛЕБ  ·  ВЫПЕЧКА', 1.65, 0.33, '#42504b');
      }
    }
  }
  const mesh = objects.build();
  room.add(mesh);
  const light = new THREE.PointLight(
    '#fff0d6',
    Math.min(45, 12 + width * 1.1),
    Math.max(depth, width) * 1.5,
    1.4,
  );
  const p = point(mid, depth * 0.53);
  light.position.set(p.x, floor + height - 0.3, p.z);
  room.add(light);
  return {
    room,
    solid: собратьТвердь(solids),
    floor,
    dispose() {
      room.removeFromParent();
      const geos = new Set<THREE.BufferGeometry>(),
        mats = new Set<THREE.Material>();
      for (const obj of mesh.children)
        if (obj instanceof THREE.InstancedMesh) {
          geos.add(obj.geometry);
          mats.add(obj.material as THREE.Material);
          obj.dispose();
        }
      for (const g of [...geos, ...planes]) g.dispose();
      for (const m of [...mats, ...materials]) m.dispose();
      for (const tx of textures) tx.dispose();
      light.dispose();
      room.clear();
    },
  };
}
