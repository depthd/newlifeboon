import * as THREE from 'three';
import type { Material } from '../../surface/index.ts';
import type { Spot } from '../../car/ground.ts';
import type { Lamp } from './night-light.ts';
import { streetFinish } from './ground-finish.ts';
import { dist, mix, type P } from './geometry.ts';
export interface Point3 extends P {
  y: number;
}
export type SurfacePaint = (a: Point3, b: Point3, c: Point3, material: Material, bearing?: number) => void;
const colors = new Map<string, THREE.Color>();
function color(s: string) {
  if (!colors.has(s)) colors.set(s, new THREE.Color(s));
  return colors.get(s)!;
}

function grainTexture() {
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
  return map;
}

export class MeshBatch {
  private readonly tiles = new Map<string, { positions: number[]; colors: THREE.Color[]; paving: Map<number, number> }>();
  get hasTriangles() { return this.tiles.size > 0; }
  tri(a: Point3, b: Point3, c: Point3, tint: string, pavingBearing?: number, tints?: string[]) {
    const key = Math.floor((a.x + b.x + c.x) / (3 * 260)) + ',' + Math.floor((a.z + b.z + c.z) / (3 * 260));
    let tile = this.tiles.get(key);
    if (!tile) {
      tile = { positions: [], colors: [], paving: new Map() };
      this.tiles.set(key, tile);
    }
    if (pavingBearing !== undefined) tile.paving.set(tile.positions.length, pavingBearing);
    tile.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (tints) for (const name of tints) tile.colors.push(color(name));
    else {
      const shade = color(tint);
      tile.colors.push(shade, shade, shade);
    }
  }
  quad(a: Point3, b: Point3, c: Point3, d: Point3, tint: string) {
    this.tri(a, b, c, tint);
    this.tri(a, c, d, tint);
  }
  build(map: THREE.Texture = grainTexture()) {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map });
    const flags = [...this.tiles.values()].some(t => t.paving.size) ? streetFinish('sidewalk') : null;
    if (flags) {
      // One shared draw per ground tile. Only stone obtains its UVs from the path direction.
      material.onBeforeCompile = shader => {
        shader.uniforms.parkStoneMap = { value: flags };
        shader.uniforms.parkStoneRepeat = { value: flags.repeat };
        shader.vertexShader = 'attribute float stone; varying float vStone;\n' +
          shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvStone = stone;');
        shader.fragmentShader = 'uniform sampler2D parkStoneMap; uniform vec2 parkStoneRepeat; varying float vStone;\n' +
          shader.fragmentShader.replace('#include <map_fragment>',
            'if (vStone > 0.5) { diffuseColor *= texture2D(parkStoneMap, vMapUv * parkStoneRepeat); } else {\n#include <map_fragment>\n}');
      };
      material.addEventListener('dispose', () => flags.dispose());
    }
    const group = new THREE.Group();
    const ab = new THREE.Vector3(), cb = new THREE.Vector3(), vertexB = new THREE.Vector3();
    // Convert and release one tile at a time during city startup.
    for (const [key, tile] of this.tiles) {
      const pos = tile.positions;
      const positions = Float32Array.from(pos);
      // The ground is flat-shaded per triangle. Pack unit normals and linear
      // colours directly into the normalized GPU attributes.
      const normals = new Int16Array(pos.length), rgb = new Uint16Array(pos.length);
      const uv = new Float32Array(pos.length / 3 * 2);
      const stone = flags ? new Uint8Array(pos.length / 3) : undefined;
      for (let i = 0; i < pos.length; i += 9) {
        vertexB.fromArray(positions, i + 3);
        ab.fromArray(positions, i).sub(vertexB);
        cb.fromArray(positions, i + 6).sub(vertexB).cross(ab).normalize();
        const nx = Math.round(cb.x * 32767), ny = Math.round(cb.y * 32767), nz = Math.round(cb.z * 32767);
        const bearing = tile.paving.get(i);
        const u = bearing === undefined ? 0 : Math.cos(bearing);
        const v = bearing === undefined ? 0 : Math.sin(bearing);
        if (stone && bearing !== undefined) stone.fill(1, i / 3, i / 3 + 3);
        for (let j = i; j < i + 9; j += 3) {
          const shade = tile.colors[j / 3];
          rgb[j] = Math.round(shade.r * 65535);
          rgb[j + 1] = Math.round(shade.g * 65535);
          rgb[j + 2] = Math.round(shade.b * 65535);
          normals[j] = nx;
          normals[j + 1] = ny;
          normals[j + 2] = nz;
          const x = pos[j], z = pos[j + 2], k = j / 3 * 2;
          uv[k] = bearing === undefined ? x * 0.72 : x * u + z * v;
          uv[k + 1] = bearing === undefined ? z * 0.72 : z * u - x * v;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
      geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3, true));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      if (stone) geo.setAttribute('stone', new THREE.BufferAttribute(stone, 1));
      this.tiles.delete(key);
      geo.computeBoundingSphere();
      group.add(new THREE.Mesh(geo, material));
    }
    return group;
  }
}
export class Instances {
  readonly lamps: Lamp[] = [];
  private shapes = new Map<string, THREE.BufferGeometry>();
  groups = new Map<string, { geo: THREE.BufferGeometry; matrices: THREE.Matrix4[]; colors: THREE.Color[] }>();
  add(kind: 'box' | 'trunk' | 'crown' | 'pine' | 'planter', at: Point3, size: Point3, tint: string, yaw = 0) {
    const cell = kind;
    if (!this.shapes.has(kind)) {
      const geo =
        kind === 'box'
          ? new THREE.BoxGeometry(1, 1, 1)
          : kind === 'planter' ? new THREE.CylinderGeometry(.5,.36,1,8)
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
        const e = m.elements;
        const small = Math.max(Math.hypot(e[0], e[2]), Math.abs(e[5]), Math.hypot(e[8], e[10])) < 16;
        const key = (small ? 'detail/' : 'large/') + Math.floor(m.elements[12] / 144) + ',' + Math.floor(m.elements[14] / 144);
        if (!tiles.has(key)) tiles.set(key, []);
        tiles.get(key)!.push(i);
      });
      for (const [key, batch] of tiles) {
        const mesh = new THREE.InstancedMesh(g.geo, material, batch.length);
        batch.forEach((i, j) => {
          mesh.setMatrixAt(j, g.matrices[i]);
          mesh.setColorAt(j, g.colors[i]);
        });
        mesh.computeBoundingSphere();
        if (key.startsWith('detail/')) mesh.userData.detailRange = 260;
        result.add(mesh);
      }
    }
    return result;
  }
}
interface Triangle {
  ax: number;
  ay: number;
  az: number;
  abX: number;
  abZ: number;
  acX: number;
  acZ: number;
  det: number;
  dx: number;
  dz: number;
  norm: number;
  material: Material;
}
export class Surfaces {
  private cells = new Map<number, Triangle[]>();
  readonly paint = new MeshBatch();
  readonly soil = new MeshBatch();
  readonly ground: (x: number, z: number) => number;
  private nativePaint?: SurfacePaint;
  readonly extraCover?: SurfacePaint;
  constructor(ground: (x: number, z: number) => number, nativePaint?: SurfacePaint, extraCover?: SurfacePaint) {
    this.extraCover = extraCover;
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
  earth(a: Point3 & {tint: string}, b: Point3 & {tint: string}, c: Point3 & {tint: string}, support: Material='grass') {
    this.triangle(a, b, c, a.tint, support, 'sidewalk', 0, undefined, [a.tint, b.tint, c.tint]);
  }
  triangle(a: Point3, b: Point3, c: Point3, tint: string, material?: Material, cover = material, bearing = 0, pavingBearing?: number, soilTints?: string[]) {
    const u = b.x - a.x,
      v = b.z - a.z,
      w = c.x - a.x,
      k = c.z - a.z,
      det = u * k - v * w;
    if (Math.abs(det) < 1e-8) return;
    const first = det > 0 ? c : a, last = det > 0 ? a : c;
    if (soilTints) this.soil.tri(first, b, last, tint, undefined, det > 0 ? [soilTints[2],soilTints[1],soilTints[0]] : soilTints);
    else if (this.nativePaint && material) this.nativePaint(first, b, last, material, bearing);
    else this.paint.tri(first, b, last, tint, pavingBearing);
    // Native surfaces already reach the grass field. Also describe painted park
    // paths, playgrounds and other overlays without changing their wheel contact.
    if (cover && (soilTints || !this.nativePaint || !material)) this.extraCover?.(first, b, last, cover);
    if (!material) return;
    const dx = ((b.y - a.y) * k - (c.y - a.y) * v) / det,
      dz = (u * (c.y - a.y) - w * (b.y - a.y)) / det;
    // The wheel index only needs a plane and its horizontal edges. Keeping
    // the render vertices here used to retain every temporary clipping point.
    const t: Triangle = {
      ax: a.x, ay: a.y, az: a.z, abX: u, abZ: v, acX: w, acZ: k,
      det, dx, dz, norm: Math.hypot(dx, 1, dz), material,
    };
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
    return this.pick(x, z, reference, this.cells.get(this.key(Math.floor(x / 12), Math.floor(z / 12))) ?? []);
  }

  /** Compile after the last road, path and bridge is registered. Wheel and body
   * probes revisit metre squares thousands of times. Cache exact candidates,
   * keeping their insertion order and all overlapping deck elevations. */
  compileSampler() {
    // Half-metre cells resolve the narrow triangles either side of road joints.
    // A group of cells can share a proven contact plane across the tyre width.
    const size = 0.5;
    type Patch = { x: number; z: number; candidates: Triangle[]; top?: Triangle };
    const cache: (Patch | undefined)[] = new Array(64 * 64);
    const at = (t: Triangle, x: number, z: number) => t.ay + (x - t.ax) * t.dx + (z - t.az) * t.dz;
    const build = (ix: number, iz: number): Patch => {
      const x = ix * size, z = iz * size;
      const candidates: Triangle[] = [];
      let top: Triangle | undefined, topMin = -Infinity, nextMax = -Infinity;
      for (const t of this.cells.get(this.key(Math.floor(x / 12), Math.floor(z / 12))) ?? []) {
        const px = x - t.ax, pz = z - t.az;
        const ux = t.acZ / t.det, uz = -t.acX / t.det;
        const vx = -t.abZ / t.det, vz = t.abX / t.det;
        const u = px * ux + pz * uz, v = px * vx + pz * vz;
        const wx = ux + vx, wz = uz + vz;
        // Extrema of a linear edge equation on a square are at its corners.
        const margin = 0.00001001;
        if (u + size * (Math.max(0, ux) + Math.max(0, uz)) < -margin ||
            v + size * (Math.max(0, vx) + Math.max(0, vz)) < -margin ||
            u + v + size * (Math.min(0, wx) + Math.min(0, wz)) > 1 + margin) continue;
        candidates.push(t);
        const h = at(t, x, z), high = h + size * (Math.max(0, t.dx) + Math.max(0, t.dz));
        const low = h + size * (Math.min(0, t.dx) + Math.min(0, t.dz));
        const full = u + size * (Math.min(0, ux) + Math.min(0, uz)) >= 0 &&
          v + size * (Math.min(0, vx) + Math.min(0, vz)) >= 0 &&
          u + v + size * (Math.max(0, wx) + Math.max(0, wz)) <= 1;
        if (full && low > topMin) {
          if (top) nextMax = Math.max(nextMax, at(top, x, z) + size * (Math.max(0, top.dx) + Math.max(0, top.dz)));
          top = t;
          topMin = low;
        } else nextMax = Math.max(nextMax, high);
      }
      return { x: ix, z: iz, candidates, top: topMin > nextMax + 1e-10 ? top : undefined };
    };
    const getPatch = (ix: number, iz: number): Patch => {
      const slot = (iz & 63) * 64 + (ix & 63);
      const old = cache[slot];
      if (old && old.x === ix && old.z === iz) return old;
      return cache[slot] = build(ix, iz);
    };
    const sample = (x: number, z: number, reference: number): Spot => {
      const patch = getPatch(Math.floor(x / size), Math.floor(z / size));
      const top = patch.top;
      if (top) {
        const height = at(top, x, z);
        if (height <= reference + 1.6) return {
          height, nx: -top.dx / top.norm, ny: 1 / top.norm, nz: -top.dz / top.norm, material: top.material,
        };
      }
      return this.pick(x, z, reference, patch.candidates);
    };
    // A tyre on one proven plane has one analytic tangency. At seams,
    // curbs, steep slopes and changes of deck use the full shoulder search.
    const singlePlane = (x: number, y: number, z: number, radius: number, reference: number) => {
      const ix0 = Math.floor((x - radius) / size), iz0 = Math.floor((z - radius) / size);
      const top = getPatch(ix0, iz0).top;
      if (!top || Math.abs(top.dx) + Math.abs(top.dz) > 0.25) return false;
      const h = at(top, x, z), margin = radius * (Math.abs(top.dx) + Math.abs(top.dz));
      if (y < h + margin || h + margin > reference + 1.6) return false;
      for (let iz = iz0; iz <= Math.floor((z + radius) / size); iz++)
        for (let ix = ix0; ix <= Math.floor((x + radius) / size); ix++)
          if (getPatch(ix, iz).top !== top) return false;
      return true;
    };
    return Object.assign(sample, { singlePlane });
  }

  private pick(x: number, z: number, reference: number, candidates: readonly Triangle[]): Spot {
    let best = -Infinity,
      hit: Triangle | undefined;
    for (const t of candidates) {
      const px = x - t.ax, pz = z - t.az;
      const u = (px * t.acZ - pz * t.acX) / t.det;
      const v = (t.abX * pz - t.abZ * px) / t.det;
      if (u < -0.00001 || v < -0.00001 || u + v > 1.00001) continue;
      const y = t.ay + px * t.dx + pz * t.dz;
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
  polygon(poly: P[], height: (p: P) => number, color: string, material?: Material, cover = material, bearing = 0) {
    if (poly.length < 3) return;
    const pts = poly.map((p) => ({ ...p, y: height(p) }));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(
      poly.map((p) => new THREE.Vector2(p.x, p.z)),
      [],
    ))
      this.triangle(pts[a], pts[b], pts[c], color, material, cover, bearing);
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
    const bearing = Math.atan2(b.z - a.z, b.x - a.x);
    let l = edge(0, -1),
      r = edge(0, 1);
    for (let j = 1; j <= count; j++) {
      const v = edge(j / count, -1),
        w = edge(j / count, 1);
      this.triangle(l, r, w, tint, material, cover, bearing);
      this.triangle(l, w, v, tint, material, cover, bearing);
      l = v;
      r = w;
    }
  }
}
