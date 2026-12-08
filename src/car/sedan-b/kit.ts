import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LOGAN, доНоса } from '../passport.ts';

export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
// Drawing stations run from the nose toward the boot. Game axes are X forward, Y up, Z right.
export const P = (station: number, height: number, lateral = 0) =>
  V(доНоса(LOGAN) - station, height - LOGAN.cgHeight, lateral);
export const lerp = T.MathUtils.lerp;
export const steps = (a: number, b: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
export function section(x: number, pairs: number[][]) {
  for (let i = 1; i < pairs.length; i++) {
    const [a, left] = pairs[i - 1],
      [b, right] = pairs[i];
    if (x <= b) return lerp(left, right, T.MathUtils.clamp((x - a) / (b - a), 0, 1));
  }
  return pairs[pairs.length - 1][1];
}

export function printTexture(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d')!;
  paint(g);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
// A small neutral daylight reflection probe keeps the pressed contours readable
// under both the city sun and overcast lighting. No external texture dependency.
function daylight() {
  const size = 48;
  const faces = Array.from({ length: 6 }, (_, face) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!,
      data = g.createImageData(size, size);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const u = ((i + 0.5) * 2) / size - 1,
          v = ((j + 0.5) * 2) / size - 1;
        const dir = [V(1, -v, -u), V(-1, -v, u), V(u, 1, v), V(u, -1, -v), V(u, -v, 1), V(-u, -v, -1)][
          face
        ].normalize();
        const horizon = 0.025 + 0.045 * Math.cos(8 * Math.atan2(dir.z, dir.x));
        const lum =
          dir.y < horizon ? 49 + 13 * (dir.y + 1) : 173 + 30 * dir.y + 14 * Math.cos(dir.z * 6 + dir.x * 4);
        data.data.set([lum, lum * 1.03, lum * 1.07, 255], 4 * (j * size + i));
      }
    g.putImageData(data, 0, 0);
    return canvas;
  });
  const cube = new T.CubeTexture(faces);
  cube.colorSpace = T.SRGBColorSpace;
  cube.needsUpdate = true;
  return cube;
}
export function materials() {
  const coat = (name: string, color: number, gloss = 22) =>
    new T.MeshPhongMaterial({
      name,
      color,
      shininess: gloss,
      specular: gloss > 50 ? 0x9caab5 : 0x292a2b,
      side: T.DoubleSide,
    });
  const env = daylight();
  const polish = (m: T.MeshPhongMaterial, amount: number) => {
    m.envMap = env;
    m.combine = T.MixOperation;
    m.reflectivity = amount;
    return m;
  };
  const glass = coat('slightly tinted glass', 0x9eb7c0, 90);
  glass.transparent = true;
  polish(glass, 0.63);
  glass.opacity = 0.3;
  glass.depthWrite = false;
  glass.forceSinglePass = true;
  const textile = printTexture(128, 128, (g) => {
    g.fillStyle = '#494647';
    g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 3) {
      g.fillStyle = '#3e3d40';
      g.fillRect(0, y, 128, 1);
    }
    for (const x of [10, 15, 73]) {
      g.fillStyle = x === 15 ? '#6d6c68' : '#968979';
      g.fillRect(x, 0, 2, 128);
      for (let y = 0; y < 128; y += 6) {
        g.fillStyle = '#454449';
        g.fillRect(x, y, 2, 2);
      }
    }
  });
  textile.wrapS = textile.wrapT = T.RepeatWrapping;
  const fabric = coat('pinstripe weave', 0xffffff, 3);
  fabric.map = textile;
  return {
    paint: polish(coat('slate blue enamel', 0x496780, 96), 0.12),
    glass,
    fabric,
    steel: polish(coat('pressed steel wheel', 0xb5b7b6, 62), 0.13),
    silver: coat('reflector', 0xd1d7d6, 88),
    bright: coat('lamp lens', 0xe7eeed, 68),
    red: coat('ruby tail lens', 0xa82e38, 70),
    amber: coat('amber lens', 0xd38935, 57),
    rubber: coat('tyre rubber', 0x252528, 7),
    seal: coat('window seals and recesses', 0x171b20),
    trim: coat('moulded graphite', 0x32353a),
    dash: coat('dashboard grain', 0x45464a, 8),
    cloth: coat('seat bolster', 0x3e3d41, 5),
    liner: coat('warm grey headlining', 0xaaa79c, 4),
    iron: coat('underbody graphite', 0x353a3c),
    mirror: polish(coat('silvered glass', 0xa5bac3, 110), 0.84),
    bezel: coat('console surround', 0x929497, 40),
  };
}
export type Finish = ReturnType<typeof materials>;

// Geometry stays editable in vehicle coordinates. Bake only within one removable part/material.
export class Skin {
  private bins = new Map<T.Material, T.BufferGeometry[]>();
  readonly node: T.Group;
  readonly origin: T.Vector3;
  constructor(node: T.Group, origin = V()) {
    this.node = node;
    this.origin = origin;
  }
  geo(geometry: T.BufferGeometry, mat: T.Material) {
    geometry.translate(-this.origin.x, -this.origin.y, -this.origin.z);
    const geos = this.bins.get(mat) ?? [];
    geos.push(geometry);
    this.bins.set(mat, geos);
  }
  box(center: T.Vector3, size: T.Vector3, mat: T.Material, bevel = 0.012, roll = 0) {
    const g = new RoundedBoxGeometry(
      size.x,
      size.y,
      size.z,
      1,
      Math.min(bevel, size.x / 2, size.y / 2, size.z / 2),
    );
    g.rotateZ(roll);
    g.translate(center.x, center.y, center.z);
    this.geo(g, mat);
  }
  rod(a: T.Vector3, b: T.Vector3, radius: number, mat: T.Material, sides = 10) {
    const axis = b.clone().sub(a);
    const g = new T.CylinderGeometry(radius, radius, axis.length(), sides);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0, 1), axis.normalize()));
    const c = a.clone().lerp(b, 0.5);
    g.translate(c.x, c.y, c.z);
    this.geo(g, mat);
  }
  grid(xs: number[], ys: number[], point: (x: number, y: number) => T.Vector3, mat: T.Material) {
    const positions: number[] = [],
      uv: number[] = [],
      indices: number[] = [];
    xs.forEach((x, i) =>
      ys.forEach((y, j) => {
        point(x, y).toArray(positions, positions.length);
        uv.push(i / (xs.length - 1), j / (ys.length - 1));
        if (i && j) {
          const d = i * ys.length + j,
            a = d - ys.length - 1;
          indices.push(a, d - 1, d, a, d, a + 1);
        }
      }),
    );
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    this.geo(g, mat);
  }
  finish() {
    for (const [mat, source] of this.bins) {
      const flat = source.map((g) => (g.index ? g.toNonIndexed() : g));
      const geo = mergeGeometries(flat)!;
      new Set([...source, ...flat]).forEach((g) => g.dispose());
      const mesh = new T.Mesh(geo, mat);
      mesh.name = mat.name;
      mesh.castShadow = !mat.transparent;
      mesh.receiveShadow = !mat.transparent;
      this.node.add(mesh);
    }
    this.bins.clear();
  }
}

export interface MountedPart {
  id: string;
  label: string;
  mount: T.Group;
  mesh: T.Group;
}
export class Assembly {
  readonly parts = new Map<string, MountedPart>();
  mount(parent: T.Group, id: string, label: string, pivot: T.Vector3) {
    if (this.parts.has(id)) throw Error('Duplicate sedan part ' + id);
    const mount = new T.Group(),
      mesh = new T.Group();
    mount.name = 'socket.' + id;
    mount.position.copy(pivot);
    parent.add(mount);
    mesh.name = id;
    mesh.userData.partId = id;
    mount.add(mesh);
    this.parts.set(id, { id, label, mount, mesh });
    return mesh;
  }
  panel(parent: T.Group, id: string, label: string, pivot: T.Vector3) {
    return new Skin(this.mount(parent, id, label, pivot), pivot);
  }
  setInstalled(id: string, installed: boolean) {
    const part = this.parts.get(id);
    if (!part) throw Error('Unknown sedan part ' + id);
    if (installed) part.mount.add(part.mesh);
    else part.mesh.removeFromParent();
  }
}
