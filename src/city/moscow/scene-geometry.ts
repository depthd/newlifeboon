import * as THREE from 'three';
import type { Material } from '../../surface/index.ts';
import type { Spot } from '../../car/ground.ts';
import { dist, mix, type P } from './geometry.ts';
export interface Point3 extends P {
  y: number;
}
export type SurfacePaint = (a: Point3, b: Point3, c: Point3, material: Material) => void;
const colors = new Map<string, THREE.Color>();
function color(s: string) {
  if (!colors.has(s)) colors.set(s, new THREE.Color(s));
  return colors.get(s)!;
}

export class MeshBatch {
  positions: number[] = [];
  colors: number[] = [];
  tri(a: Point3, b: Point3, c: Point3, tint: string) {
    const t = color(tint);
    this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.colors.push(t.r, t.g, t.b, t.r, t.g, t.b, t.r, t.g, t.b);
  }
  quad(a: Point3, b: Point3, c: Point3, d: Point3, tint: string) {
    this.tri(a, b, c, tint);
    this.tri(a, c, d, tint);
  }
  build() {
    const grain = new Uint8Array(128 * 128 * 4);
    let state = 709;
    for (let i = 0; i < grain.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const v = 224 + (state >>> 27);
      grain[i] = grain[i + 1] = grain[i + 2] = v;
      grain[i + 3] = 255;
    }
    const map = new THREE.DataTexture(grain, 128, 128);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipMapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map });
    const tiles = new Map<string, { pos: number[]; rgb: number[]; uv: number[] }>();
    for (let i = 0; i < this.positions.length; i += 9) {
      const ps = this.positions,
        key =
          Math.floor((ps[i] + ps[i + 3] + ps[i + 6]) / 576) +
          ',' +
          Math.floor((ps[i + 2] + ps[i + 5] + ps[i + 8]) / 576);
      if (!tiles.has(key)) tiles.set(key, { pos: [], rgb: [], uv: [] });
      const cell = tiles.get(key)!;
      for (let j = i; j < i + 9; j += 3) {
        cell.pos.push(ps[j], ps[j + 1], ps[j + 2]);
        cell.rgb.push(this.colors[j], this.colors[j + 1], this.colors[j + 2]);
        cell.uv.push(ps[j] * 0.72, ps[j + 2] * 0.72);
      }
    }
    const group = new THREE.Group();
    for (const cell of tiles.values()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(cell.pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cell.rgb, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(cell.uv, 2));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      group.add(new THREE.Mesh(geo, material));
    }
    this.positions = [];
    this.colors = [];
    return group;
  }
}
export class Instances {
  private shapes = new Map<string, THREE.BufferGeometry>();
  groups = new Map<string, { geo: THREE.BufferGeometry; matrices: THREE.Matrix4[]; colors: THREE.Color[] }>();
  add(kind: 'box' | 'trunk' | 'crown' | 'pine', at: Point3, size: Point3, tint: string, yaw = 0) {
    const cell = kind;
    if (!this.shapes.has(kind)) {
      const geo =
        kind === 'box'
          ? new THREE.BoxGeometry(1, 1, 1)
          : kind === 'trunk'
            ? new THREE.CylinderGeometry(0.4, 0.5, 1, 7)
            : kind === 'pine'
              ? new THREE.ConeGeometry(0.52, 1, 8)
              : new THREE.IcosahedronGeometry(0.52, 1);
      this.shapes.set(kind, geo);
    }
    if (!this.groups.has(cell))
      this.groups.set(cell, { geo: this.shapes.get(kind)!, matrices: [], colors: [] });
    const group = this.groups.get(cell)!;
    const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(size.x, size.y, size.z));
    m.setPosition(at.x, at.y, at.z);
    group.matrices.push(m);
    group.colors.push(color(tint));
    return m;
  }
  build() {
    const result = new THREE.Group(),
      material = new THREE.MeshLambertMaterial();
    for (const g of this.groups.values()) {
      const tiles = new Map<string, number[]>();
      g.matrices.forEach((m, i) => {
        const key = Math.floor(m.elements[12] / 144) + ',' + Math.floor(m.elements[14] / 144);
        if (!tiles.has(key)) tiles.set(key, []);
        tiles.get(key)!.push(i);
      });
      for (const batch of tiles.values()) {
        const mesh = new THREE.InstancedMesh(g.geo, material, batch.length);
        batch.forEach((i, j) => {
          mesh.setMatrixAt(j, g.matrices[i]);
          mesh.setColorAt(j, g.colors[i]);
        });
        mesh.computeBoundingSphere();
        result.add(mesh);
      }
    }
    return result;
  }
}
interface Triangle {
  a: Point3;
  b: Point3;
  c: Point3;
  det: number;
  dx: number;
  dz: number;
  norm: number;
  material: Material;
}
export class Surfaces {
  private cells = new Map<number, Triangle[]>();
  readonly paint = new MeshBatch();
  readonly ground: (x: number, z: number) => number;
  private nativePaint?: SurfacePaint;
  constructor(ground: (x: number, z: number) => number, nativePaint?: SurfacePaint, readonly extraCover?: SurfacePaint) {
    this.ground = ground;
    this.nativePaint = nativePaint;
  }
  /** Painted cycle tracks and play surfacing retain their own visible finish and physical support. */
  coloured(draw: () => void) {
    const native = this.nativePaint;
    this.nativePaint = undefined;
    try {
      draw();
    } finally {
      this.nativePaint = native;
    }
  }
  private key(x: number, z: number) {
    return (x + 4096) * 8192 + z + 4096;
  }
  triangle(a: Point3, b: Point3, c: Point3, tint: string, material?: Material, cover = material) {
    const u = b.x - a.x,
      v = b.z - a.z,
      w = c.x - a.x,
      k = c.z - a.z,
      det = u * k - v * w;
    if (Math.abs(det) < 1e-8) return;
    const first = det > 0 ? c : a, last = det > 0 ? a : c;
    if (this.nativePaint && material) this.nativePaint(first, b, last, material);
    else this.paint.tri(first, b, last, tint);
    // Native surfaces already reach the grass field. Also describe painted park
    // paths, playgrounds and other overlays without changing their wheel contact.
    if (cover && (!this.nativePaint || !material)) this.extraCover?.(first, b, last, cover);
    if (!material) return;
    const dx = ((b.y - a.y) * k - (c.y - a.y) * v) / det,
      dz = (u * (c.y - a.y) - w * (b.y - a.y)) / det;
    const t = { a, b, c, det, dx, dz, norm: Math.hypot(dx, 1, dz), material };
    for (let i = Math.floor(Math.min(a.x, b.x, c.x) / 12); i <= Math.floor(Math.max(a.x, b.x, c.x) / 12); i++)
      for (
        let j = Math.floor(Math.min(a.z, b.z, c.z) / 12);
        j <= Math.floor(Math.max(a.z, b.z, c.z) / 12);
        j++
      ) {
        const key = this.key(i, j);
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key)!.push(t);
      }
  }
  sample(x: number, z: number, reference: number): Spot {
    let best = -Infinity,
      hit: Triangle | undefined;
    for (const t of this.cells.get(this.key(Math.floor(x / 12), Math.floor(z / 12))) ?? []) {
      const px = x - t.a.x,
        pz = z - t.a.z;
      const u = (px * (t.c.z - t.a.z) - pz * (t.c.x - t.a.x)) / t.det;
      const v = ((t.b.x - t.a.x) * pz - (t.b.z - t.a.z) * px) / t.det;
      if (u < -0.00001 || v < -0.00001 || u + v > 1.00001) continue;
      const y = t.a.y + px * t.dx + pz * t.dz;
      if (y <= reference + 1.6 && y > best) {
        best = y;
        hit = t;
      }
    }
    if (hit)
      return {
        height: best,
        nx: -hit.dx / hit.norm,
        ny: 1 / hit.norm,
        nz: -hit.dz / hit.norm,
        material: hit.material,
      };
    const h = this.ground(x, z),
      dx = this.ground(x + 0.5, z) - this.ground(x - 0.5, z),
      dz = this.ground(x, z + 0.5) - this.ground(x, z - 0.5),
      n = Math.hypot(dx, 1, dz);
    return { height: h, nx: -dx / n, ny: 1 / n, nz: -dz / n, material: 'grass' };
  }
  polygon(poly: P[], height: (p: P) => number, color: string, material?: Material, cover = material) {
    if (poly.length < 3) return;
    const pts = poly.map((p) => ({ ...p, y: height(p) }));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(
      poly.map((p) => new THREE.Vector2(p.x, p.z)),
      [],
    ))
      this.triangle(pts[a], pts[b], pts[c], color, material, cover);
  }
  ribbon(
    a: P,
    b: P,
    width: number,
    y: (p: P, t: number) => number,
    tint: string,
    material?: Material,
    step = 12,
    cover = material,
  ) {
    const d = dist(a, b);
    if (d < 0.001) return;
    const nx = (((a.z - b.z) / d) * width) / 2,
      nz = (((b.x - a.x) / d) * width) / 2;
    const count = Math.ceil(d / step);
    const edge = (t: number, k: number) => {
      const at = mix(a, b, t),
        p = { x: at.x + k * nx, z: at.z + k * nz };
      return { ...p, y: y(p, t) };
    };
    let l = edge(0, -1),
      r = edge(0, 1);
    for (let j = 1; j <= count; j++) {
      const v = edge(j / count, -1),
        w = edge(j / count, 1);
      this.triangle(l, r, w, tint, material, cover);
      this.triangle(l, w, v, tint, material, cover);
      l = v;
      r = w;
    }
  }
}
