import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// LOGAN, depthd/newlifeboon src/car/passport.ts. t is distance back from the nose,
// h is height above the static road. Every returned node is in centre-of-mass axes.
const length = 4.346,
  width = 1.733,
  cg = 0.56,
  wheelbase = 2.634,
  share = 0.61;
const nose = wheelbase * (1 - share) + 0.85,
  radius = 0.97 * (0.185 * 0.65 + (15 * 0.0254) / 2);
const axles = [0.85, 0.85 + wheelbase],
  track = [1.497, 1.486];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const P = (t: number, h: number, z: number) => V(nose - t, h - cg, z);
const up = V(0, 1, 0),
  right = V(0, 0, 1);
const steeringRake = 0.33;
export const sedanSeat = {
  eye: P(2.2, 1.27, -0.196 * width),
  hub: P(1.646, 0.967, -0.196 * width),
  rimRadiusM: 0.164,
  rimRight: right,
  rimUp: V(Math.sin(steeringRake), Math.cos(steeringRake), 0),
};
type Mat = THREE.Material;
type V3 = THREE.Vector3;
type Curve = [number, number][];
const sorted = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1e7) / 1e7))].sort((a, b) => a - b);
const sat = (n: number) => Math.max(0, Math.min(1, n));
function profile(t: number, k: Curve) {
  for (let i = 1; i < k.length; i++)
    if (t <= k[i][0]) {
      const [x, a] = k[i - 1],
        [y, b] = k[i];
      return a + (b - a) * sat((t - x) / (y - x));
    }
  return k[k.length - 1][1];
}
function ctx(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) throw new Error('Sedan instruments require Canvas 2D');
  return g;
}
function map(g: CanvasRenderingContext2D) {
  const t = new THREE.CanvasTexture(g.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// Fixed, local overcast panorama for paint, mirrors and the outer faces of the glass.
export function carReflectionSky() {
  const faces: HTMLCanvasElement[] = [];
  const directions: ((u: number, v: number) => V3)[] = [
    (u, v) => V(1, -v, -u),
    (u, v) => V(-1, -v, u),
    (u, v) => V(u, 1, v),
    (u, v) => V(u, -1, -v),
    (u, v) => V(u, -v, 1),
    (u, v) => V(-u, -v, -1),
  ];
  for (let f = 0; f < 6; f++) {
    const g = ctx(64, 64),
      im = g.createImageData(64, 64);
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        const u = (x + 0.5) / 32 - 1,
          v = (y + 0.5) / 32 - 1;
        const d = directions[f](u, v).normalize();
        const a = Math.atan2(d.z, d.x),
          h = d.y,
          cloud = Math.sin(a * 4 + h * 8) + 0.5 * Math.cos(a * 7 - h * 10);
        const ridge = -0.035 + 0.035 * Math.sin(a * 7) + 0.017 * Math.cos(a * 19);
        const i = 4 * (64 * y + x);
        const street = Math.floor((a + Math.PI) * 15);
        const roofline = 0.016 + 0.058 * (0.5 + 0.5 * Math.sin(street * 7.51));
        const rgb =
          h < ridge
            ? [48 + 15 * (h + 1), 56 + 15 * (h + 1), 61 + 16 * (h + 1)]
            : h < roofline
              ? [94 + 8 * Math.sin(street), 104 + 7 * Math.sin(street), 106 + 8 * Math.sin(street)]
              : [162 + 52 * h + 13 * cloud, 177 + 41 * h + 10 * cloud, 186 + 39 * h + 8 * cloud];
        im.data.set([...rgb.map(Math.round), 255], i);
      }
    g.putImageData(im, 0, 0);
    faces.push(g.canvas);
  }
  const t = new THREE.CubeTexture(faces);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

class Batch {
  private bins = new Map<Mat, THREE.BufferGeometry[]>();
  add(g: THREE.BufferGeometry, m: Mat) {
    if (g.index) {
      const flat = g.toNonIndexed();
      g.dispose();
      g = flat;
    }
    for (const k of Object.keys(g.attributes))
      if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv'))
      g.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2),
      );
    let list = this.bins.get(m);
    if (!list) {
      list = [];
      this.bins.set(m, list);
    }
    list.push(g);
  }
  box(c: V3, s: V3, r: number, m: Mat, roll = 0) {
    const g =
      r > 0
        ? new RoundedBoxGeometry(s.x, s.y, s.z, 1, Math.min(r, s.x / 2, s.y / 2, s.z / 2))
        : new THREE.BoxGeometry(s.x, s.y, s.z);
    g.rotateZ(roll);
    g.translate(c.x, c.y, c.z);
    this.add(g, m);
  }
  egg(c: V3, s: V3, m: Mat) {
    const g = new THREE.SphereGeometry(1, 16, 10);
    g.scale(s.x, s.y, s.z);
    g.translate(c.x, c.y, c.z);
    this.add(g, m);
  }
  bar(a: V3, b: V3, r: number, m: Mat, n = 8) {
    const d = b.clone().sub(a),
      c = a.clone().lerp(b, 0.5);
    const g = new THREE.CylinderGeometry(r, r, d.length(), n);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize()));
    g.translate(c.x, c.y, c.z);
    this.add(g, m);
  }
  line(points: V3[], r: number, m: Mat) {
    if (points.length === 2) {
      this.bar(points[0], points[1], r, m);
      return;
    }
    const path = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    this.add(new THREE.TubeGeometry(path, Math.max(8, points.length * 3), r, 5, false), m);
  }
  // Sample a parametric panel. Adjacent material regions retain the same surface normals.
  panel(
    rows: number[],
    cols: number[],
    point: (a: number, b: number) => V3,
    material: Mat | ((a: number, b: number) => Mat),
    out: V3,
  ) {
    const pts = rows.map((a) => cols.map((b) => point(a, b)));
    const normals = pts.map((row, i) =>
      row.map((_, j) => {
        const du = pts[Math.min(rows.length - 1, i + 1)][j].clone().sub(pts[Math.max(0, i - 1)][j]);
        const dv = row[Math.min(cols.length - 1, j + 1)].clone().sub(row[Math.max(0, j - 1)]);
        const n = du.cross(dv).normalize();
        return n.dot(out) < 0 ? n.negate() : n;
      }),
    );
    const batches = new Map<Mat, { p: number[]; n: number[] }>();
    for (let i = 1; i < rows.length; i++)
      for (let j = 1; j < cols.length; j++) {
        const m =
          typeof material === 'function'
            ? material((rows[i - 1] + rows[i]) / 2, (cols[j - 1] + cols[j]) / 2)
            : material;
        let buf = batches.get(m);
        if (!buf) {
          buf = { p: [], n: [] };
          batches.set(m, buf);
        }
        const corners = [
          [i - 1, j - 1],
          [i, j - 1],
          [i, j],
          [i - 1, j],
        ];
        const face = pts[i][j - 1]
          .clone()
          .sub(pts[i - 1][j - 1])
          .cross(pts[i][j].clone().sub(pts[i - 1][j - 1]));
        for (const k of face.dot(out) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
          const [u, v] = corners[k];
          pts[u][v].toArray(buf.p, buf.p.length);
          normals[u][v].toArray(buf.n, buf.n.length);
        }
      }
    for (const [m, b] of batches) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
      this.add(g, m);
    }
  }
  // A convex trim or lamp surface; contour winding is corrected in car coordinates.
  patch(p: V3[], m: Mat, n: V3, uv = false) {
    const pos: number[] = [],
      tex: number[] = [],
      coords = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
    for (let i = 1; i < p.length - 1; i++) {
      const d = p[i]
        .clone()
        .sub(p[0])
        .cross(p[i + 1].clone().sub(p[0]));
      for (const k of d.dot(n) >= 0 ? [0, i, i + 1] : [0, i + 1, i]) {
        p[k].toArray(pos, pos.length);
        if (uv) tex.push(...coords[k]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
    this.add(g, m);
  }
  finish(group: THREE.Object3D) {
    for (const [m, gs] of this.bins) {
      const geo = mergeGeometries(gs, false)!;
      gs.forEach((g) => g.dispose());
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, m);
      mesh.name = m.name;
      mesh.castShadow = m.userData.castsShadow === true;
      mesh.receiveShadow = !m.transparent;
      group.add(mesh);
    }
    this.bins.clear();
  }
}

const widths: Curve = [
  [0, 0.723],
  [0.09, 0.77],
  [0.29, 0.825],
  [0.57, 0.855],
  [0.85, width / 2],
  [1.24, 0.858],
  [2.21, 0.849],
  [2.93, 0.859],
  [3.48, width / 2],
  [3.93, 0.843],
  [4.2, 0.807],
  [length, 0.748],
];
const belts: Curve = [
  [0, 0.688],
  [0.13, 0.746],
  [0.55, 0.818],
  [1.13, 0.896],
  [1.53, 0.909],
  [2.25, 0.931],
  [2.94, 0.968],
  [3.58, 0.991],
  [4.1, 0.959],
  [length, 0.864],
];
const roofH: Curve = [
  [1.13, 0.94],
  [1.19, 0.982],
  [1.48, 1.213],
  [1.79, 1.439],
  [1.88, 1.476],
  [2.03, 1.499],
  [2.32, 1.517],
  [2.64, 1.511],
  [2.87, 1.486],
  [2.99, 1.449],
  [3.27, 1.232],
  [3.51, 1.069],
  [3.58, 1.035],
];
const topW: Curve = [
  [1.13, 0.812],
  [1.48, 0.748],
  [1.79, 0.673],
  [2.03, 0.651],
  [2.63, 0.65],
  [2.88, 0.672],
  [3.06, 0.699],
  [3.34, 0.759],
  [3.58, 0.811],
];
const shoulder = (t: number) => profile(t, widths) - 0.047;
function sweep(t: number, u: number) {
  return (
    t +
    u *
      u *
      profile(t, [
        [0, 0.175],
        [0.38, 0.012],
        [0.85, 0],
        [1.13, 0.022],
        [1.84, 0.045],
        [2.72, 0],
        [3.58, 0],
        [3.85, -0.012],
        [length, -0.17],
      ])
  );
}
function bodyT(t: number, v: number, u: number) {
  const front = profile(v, [
    [0, 0.127],
    [0.18, 0.062],
    [0.34, 0.028],
    [0.46, 0],
    [0.57, 0.026],
    [0.72, 0.068],
    [1, 0.104],
  ]);
  const rear = profile(v, [
    [0, 0.118],
    [0.18, 0.054],
    [0.33, 0.012],
    [0.43, 0],
    [0.55, 0.026],
    [0.74, 0.043],
    [1, 0.052],
  ]);
  return sweep(t, u) + front * (1 - sat(t / 0.42)) - rear * (1 - sat((length - t) / 0.44));
}
const sillH = (t: number) =>
  profile(t, [
    [0, 0.249],
    [0.45, 0.205],
    [1.3, 0.192],
    [2.86, 0.192],
    [3.81, 0.207],
    [length, 0.258],
  ]);
function arch(t: number) {
  const d = Math.min(...axles.map((a) => Math.abs(t - a))),
    ra = 0.358;
  return d < ra - 1e-8
    ? Math.max(sillH(t), radius + Math.sqrt(ra * ra - d * d))
    : d <= ra + 1e-6
      ? radius
      : sillH(t);
}
const lateral: Curve = [
  [0, -0.05],
  [0.075, -0.019],
  [0.17, -0.017],
  [0.28, -0.03],
  [0.5, -0.024],
  [0.71, -0.009],
  [0.81, 0],
  [0.848, -0.005],
  [0.94, -0.023],
  [1, -0.047],
];
function flank(t: number, v: number, sg: number) {
  const low = arch(t),
    w = profile(t, widths);
  return P(bodyT(t, v, 1), low + (profile(t, belts) - low) * v, sg * (w + profile(v, lateral)));
}
function doorPoint(t: number, h: number, sg: number, offset = 0.003) {
  const low = arch(t),
    v = sat((h - low) / (profile(t, belts) - low));
  const p = flank(t, v, sg);
  p.z += offset * sg;
  return p;
}
function deck(t: number, u: number) {
  const relief = 0.009 * Math.exp(-80 * (Math.abs(u) - 0.65) ** 2) * Math.sin(Math.PI * sat(t / 1.13));
  return P(bodyT(t, 1, u), profile(t, belts) + 0.044 * (1 - u * u) + relief, shoulder(t) * u);
}
function canopy(t: number, u: number) {
  const w = t === 1.13 || t === 3.58 ? shoulder(t) : profile(t, topW);
  return P(sweep(t, u), profile(t, roofH) - 0.044 * u * u, w * u);
}
function sideGlass(t: number, v: number, sg: number) {
  const q = deck(t, sg).lerp(canopy(t, sg), v);
  q.z += sg * 0.006 * Math.sin(Math.PI * v);
  return q;
}
const topFractions = [
  -1, -0.97, -0.94, -0.9, -0.83, -0.79, -0.73, -0.6, -0.34, 0, 0.34, 0.6, 0.73, 0.79, 0.83, 0.9, 0.94, 0.97,
  1,
];
function endPoint(front: boolean, v: number, u: number, lift = 0) {
  const t = front ? 0 : length;
  const brim = flank(t, v, 1),
    z = brim.z * u;
  return P(bodyT(t, v, u) - (front ? 1 : -1) * lift, brim.y + cg + 0.044 * v * (1 - u * u), z);
}

function palette(env: THREE.CubeTexture) {
  function mat(name: string, color: number, shine: number, reflect = 0, emit = 0) {
    const m = new THREE.MeshPhongMaterial({
      name,
      color,
      shininess: shine,
      specular: shine > 35 ? 0x9ca7ab : 0x282b2d,
      emissive: emit,
      envMap: reflect ? env : null,
      combine: THREE.MixOperation,
      reflectivity: reflect,
    });
    return m;
  }
  const glass = mat('outer glazing', 0x354c56, 95, 0.5);
  glass.transparent = true;
  glass.opacity = 0.57;
  glass.depthWrite = false;
  const lens = mat('fluted clear lens', 0xa8bec4, 100, 0.37);
  lens.transparent = true;
  lens.opacity = 0.32;
  lens.depthWrite = false;
  return {
    lens,
    paint: mat('pewter blue metallic', 0x526d7c, 88, 0.23),
    glass,
    rubber: mat('rubber', 0x202327, 9),
    trim: mat('satin charcoal', 0x252b30, 26, 0.035),
    gap: mat('recess', 0x101419, 13),
    alloy: mat('machined alloy', 0xb7bdbe, 70, 0.3),
    bezel: mat('graphite brightwork', 0x666d70, 42, 0.14),
    silver: mat('lamp reflector', 0xd1dad9, 85, 0.48),
    lamp: mat('running light', 0xf3f4da, 72, 0.19, 0x8c946e),
    amber: mat('amber lens', 0xdc8f45, 75, 0.22),
    red: mat('garnet lens', 0x842333, 70, 0.16),
    redLit: mat('tail light guide', 0xeb4650, 72, 0.11, 0x7d1620),
    cabin: mat('dashboard graphite', 0x383c40, 12),
    cloth: mat('woven charcoal', 0x353b3d, 6),
    insert: mat('warm grey insert', 0x525754, 11),
    headliner: mat('roof lining', 0xa6a7a1, 8),
    mirror: mat('mirror sky', 0xa8bec5, 105, 0.88),
    dial: mat('instrument face', 0x181e24, 24),
  };
}
type Palette = ReturnType<typeof palette>;
function shell(g: Batch, m: Palette) {
  const times = sorted([
    0,
    0.08,
    0.16,
    0.29,
    0.45,
    0.57,
    1.13,
    1.32,
    1.6,
    1.88,
    2.25,
    2.64,
    2.91,
    3.1,
    3.58,
    3.85,
    4.1,
    4.23,
    length,
    ...widths.map((p) => p[0]),
    ...belts.map((p) => p[0]),
    ...axles.flatMap((a) => [
      a - 0.373,
      a + 0.373,
      ...Array.from({ length: 25 }, (_, j) => a + 0.358 * Math.cos((j * Math.PI) / 24)),
    ]),
  ]);
  const skinLevels = sorted([
    ...lateral.map((p) => p[0]),
    0.09,
    0.14,
    0.18,
    0.27,
    0.33,
    0.34,
    0.39,
    0.43,
    0.46,
    0.5,
    0.55,
    0.56,
    0.57,
    0.67,
    0.72,
    0.74,
    0.78,
    0.9,
  ]);
  for (const s of [-1, 1]) {
    const flankPoint = (t: number, v: number) => flank(t, v, s);
    g.panel(
      times.filter((t) => t <= 0.45),
      skinLevels,
      flankPoint,
      m.paint,
      V(0, 0, s),
    );
    g.panel(
      times.filter((t) => t >= 0.45 && t <= 3.85),
      lateral.map((p) => p[0]),
      flankPoint,
      m.paint,
      V(0, 0, s),
    );
    g.panel(
      times.filter((t) => t >= 3.85),
      skinLevels,
      flankPoint,
      m.paint,
      V(0, 0, s),
    );
    for (const ax of axles) {
      const sector = Array.from({ length: 27 }, (_, j) => (Math.PI * j) / 26);
      const lip = sector.map((a) =>
        P(
          sweep(ax + 0.358 * Math.cos(a), 1),
          radius + 0.358 * Math.sin(a),
          s * (profile(ax + 0.358 * Math.cos(a), widths) - 0.043),
        ),
      );
      g.line(lip, 0.007, m.paint);
    }
    // Close the floor around both tyres; the return turns upwards behind each wheel.
    g.panel(
      times,
      [0, 0.45, 0.65, 0.7, 0.86, 1],
      (t, u) => {
        const h = sillH(t) + (arch(t) - sillH(t)) * sat((u - 0.65) / 0.05);
        return P(
          bodyT(t, 0, u),
          h - 0.015 * Math.sin(Math.PI * u) * sat(t / 0.4) * sat((length - t) / 0.4),
          flank(t, 0, s).z * u,
        );
      },
      m.trim,
      V(0, -1, 0),
    );
    g.line(
      [1.25, 1.46, 2.08, 2.68, 3.04].map((t) => doorPoint(t, 0.235, s)),
      0.009,
      m.bezel,
    );
    for (const [ts, hs] of [
      [
        [1.38, 1.34, 1.31, 1.34, 1.54, 1.95, 2.18, 2.23, 2.28],
        [0.906, 0.77, 0.5, 0.31, 0.277, 0.279, 0.298, 0.54, 0.93],
      ],
      [
        [2.18, 2.35, 2.61, 2.88, 3.01, 3.09, 3.14, 3.19],
        [0.298, 0.28, 0.283, 0.293, 0.35, 0.49, 0.7, 0.978],
      ],
    ]) {
      // Project the whole reveal onto the stamped skin, including its shoulder crease.
      const contour = new THREE.CatmullRomCurve3(ts.map((t, i) => V(t, hs[i], 0)));
      const points = contour.getPoints(ts.length * 5).map((q) => doorPoint(q.x, q.y, s, 0.005));
      g.add(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), points.length * 2, 0.0038, 4, false),
        m.gap,
      );
    }
    for (const t of [2.105, 3.08]) {
      const q = doorPoint(t, profile(t, belts) - 0.087, s, 0.002);
      g.egg(q, V(0.088, 0.031, 0.011), m.gap);
      q.y += 0.008;
      q.z += s * 0.014;
      g.egg(q, V(0.087, 0.014, 0.019), m.paint);
    }
  }
  g.panel(
    times.filter((t) => t <= 1.13),
    topFractions,
    deck,
    m.paint,
    up,
  );
  g.panel(
    times.filter((t) => t >= 3.58),
    topFractions,
    deck,
    m.paint,
    up,
  );
  for (const s of [-1, 1]) {
    g.line(
      [0.09, 0.23, 0.49, 0.76, 1.04, 1.115].map((t) =>
        deck(t, s * (0.63 + 0.14 * t)).addScaledVector(up, 0.002),
      ),
      0.005,
      m.gap,
    );
    g.line(
      [3.62, 3.8, 4.02, 4.2, 4.29].map((t) => deck(t, s * 0.78).addScaledVector(up, 0.002)),
      0.005,
      m.gap,
    );
  }
  const rows = sorted([...roofH.map((q) => q[0]), 1.155, 1.19, 1.79, 1.82, 2.94, 2.973, 3.472, 3.51]);
  g.panel(
    rows,
    topFractions,
    canopy,
    (t, u) => {
      if (t < 1.155 || t > 3.51 || (t > 1.82 && t < 2.94)) return m.paint;
      const front = t < 1.82,
        au = Math.abs(u);
      if (au > (front ? 0.97 : 0.83)) return m.paint;
      return au > (front ? 0.94 : 0.79) ||
        t < 1.19 ||
        (t > 1.79 && t < 1.82) ||
        (t > 2.94 && t < 2.973) ||
        t > 3.472
        ? m.gap
        : m.glass;
    },
    up,
  );
  for (const sg of [-1, 1]) {
    const ts = sorted([...rows, 1.24, 1.32, 1.705, 2.22, 2.25, 2.32, 2.35, 2.88, 3.08, 3.145, 3.26, 3.335]);
    const vs = [0, 0.035, 0.075, 0.42, 0.85, 0.91, 0.957, 1];
    g.panel(
      ts,
      vs,
      (t, v) => sideGlass(t, v, sg),
      (t, v) => {
        if (t < 1.24 || t > 3.145 || v < 0.035 || v > 0.957) return m.paint;
        if (t < 1.32 || t > 3.08 || v < 0.075 || v > 0.91 || (t > 2.22 && t < 2.35)) return m.gap;
        return m.glass;
      },
      V(0, 0, sg),
    );
    g.line(
      [1.31, 1.52, 1.89, 2.24, 2.66, 3.02, 3.26].map((t) => sideGlass(t, 0.045, sg)),
      0.008,
      m.bezel,
    );
  }
  for (const front of [true, false]) {
    g.panel(skinLevels, topFractions, (v, u) => endPoint(front, v, u), m.paint, V(front ? 1 : -1, 0, 0));
  }
}

function numberPlate() {
  const g = ctx(512, 112);
  g.fillStyle = '#deded2';
  g.fillRect(0, 0, 512, 112);
  g.strokeStyle = '#373c3c';
  g.lineWidth = 4;
  g.strokeRect(4, 4, 504, 104);
  g.fillStyle = '#303638';
  g.fillRect(397, 5, 3, 102);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 76px Arial, sans-serif';
  g.fillText('Л 042 БН', 200, 59, 366);
  g.font = 'bold 49px Arial, sans-serif';
  g.fillText('77', 453, 40);
  g.font = '17px Arial, sans-serif';
  g.fillText('ГОРОД', 453, 82);
  return new THREE.MeshLambertMaterial({ name: 'fictional registration', map: map(g) });
}
function fascia(g: Batch, m: Palette) {
  const plate = numberPlate();
  for (const front of [true, false]) {
    const f = front ? 1 : -1,
      n = V(f, 0, 0);
    const point = (u: number, v: number, d = 0.012) => endPoint(front, v, u, d);
    function band(
      half: number,
      bottom: (u: number) => number,
      top: (u: number) => number,
      mat: Mat,
      d: number,
    ) {
      const us = Array.from({ length: 25 }, (_, i) => (i / 12 - 1) * half);
      g.panel(us, [0, 0.5, 1], (u, v) => point(u, THREE.MathUtils.lerp(bottom(u), top(u), v), d), mat, n);
    }
    band(
      0.87,
      (u) => 0.045 + 0.038 * Math.abs(u),
      (u) => 0.101 + 0.06 * Math.abs(u),
      m.trim,
      0.011,
    );
    if (front) {
      band(
        0.73,
        (u) => 0.15 + 0.04 * (u * u),
        (u) => 0.39 - 0.16 * u * u,
        m.gap,
        0.012,
      );
      for (const v of [0.205, 0.256, 0.306])
        band(
          0.64,
          (u) => v + 0.032 * u * u,
          (u) => v + 0.011 + 0.032 * u * u,
          m.bezel,
          0.019,
        );
      band(
        0.55,
        (u) => 0.58 + 0.2 * u * u,
        (u) => 0.82 + 0.13 * u * u,
        m.gap,
        0.013,
      );
      band(
        0.545,
        (u) => 0.595 + 0.2 * u * u,
        (u) => 0.619 + 0.2 * u * u,
        m.alloy,
        0.019,
      );
      for (const v of [0.682, 0.744])
        band(
          0.5,
          (u) => v + 0.15 * u * u,
          (u) => v + 0.009 + 0.15 * u * u,
          m.bezel,
          0.018,
        );
    } else {
      band(
        0.8,
        (u) => 0.1 + 0.038 * u * u,
        (u) => 0.25 + 0.011 * u * u,
        m.trim,
        0.012,
      );
      g.line(
        [-0.77, -0.59, -0.34, 0, 0.34, 0.59, 0.77].map((u) => point(u, 0.81 + 0.05 * u * u, 0.009)),
        0.006,
        m.gap,
      );
      band(
        0.35,
        (u) => 0.525 + 0.032 * u * u,
        (u) => 0.737 + 0.025 * u * u,
        m.bezel,
        0.012,
      );
      g.line(
        [
          [-0.72, 0.82],
          [-0.65, 0.78],
          [-0.55, 0.61],
          [-0.46, 0.514],
          [-0.34, 0.507],
          [0, 0.503],
          [0.34, 0.507],
          [0.46, 0.514],
          [0.55, 0.61],
          [0.65, 0.78],
          [0.72, 0.82],
        ].map(([u, v]) => point(u, v, 0.007)),
        0.005,
        m.gap,
      );
    }
    for (const s of [-1, 1]) {
      const cell = (us: number[], vs: number[], d: number) => us.map((u, i) => point(s * u, vs[i], d));
      if (front) {
        const us = [0.38, 0.47, 0.77, 0.94, 0.985, 0.9, 0.63, 0.47];
        const vs = [0.773, 0.878, 0.955, 0.933, 0.837, 0.694, 0.675, 0.706];
        g.patch(cell(us, vs, 0.021), m.gap, n);
        g.patch(
          cell(
            [0.415, 0.52, 0.78, 0.915, 0.941, 0.865, 0.66, 0.49],
            [0.77, 0.86, 0.923, 0.906, 0.831, 0.729, 0.705, 0.724],
            0.029,
          ),
          m.bezel,
          n,
        );
        for (const [u, v] of [
          [0.62, 0.793],
          [0.796, 0.825],
        ]) {
          const q = point(u * s, v, 0.034);
          g.egg(q, V(0.022, 0.038, 0.057), m.silver);
          q.x += f * 0.013;
          g.egg(q, V(0.018, 0.026, 0.032), m.mirror);
        }
        const perimeter = cell(us, vs, 0.03),
          noseLens = point(s * 0.714, 0.807, 0.068);
        for (let i = 0; i < perimeter.length; i++)
          g.patch([noseLens, perimeter[i], perimeter[(i + 1) % perimeter.length]], m.lens, n);
        g.line(
          cell([0.43, 0.56, 0.77, 0.905, 0.95], [0.81, 0.85, 0.904, 0.891, 0.827], 0.045),
          0.009,
          m.lamp,
        );
        g.line(cell([0.935, 0.917, 0.88], [0.804, 0.767, 0.745], 0.039), 0.009, m.amber);
        g.patch(cell([0.74, 0.94, 0.925, 0.8], [0.354, 0.4, 0.225, 0.178], 0.016), m.trim, n);
        g.line(cell([0.8, 0.84, 0.9], [0.263, 0.283, 0.298], 0.022), 0.009, m.silver);
        // The lens returns onto the fender above the bumper joint.
        g.panel(
          [0, 0.06, 0.15, 0.23],
          [0, 0.35, 1],
          (t, v) =>
            doorPoint(
              t,
              profile(t, [
                [0, 0.603],
                [0.23, 0.705],
              ]) +
                v * (0.063 - (0.057 * t) / 0.23),
              s,
              0.005,
            ),
          m.silver,
          V(0, 0, s),
        );
      } else {
        const us = [0.42, 0.59, 0.89, 0.98, 0.955, 0.83, 0.57, 0.45];
        const vs = [0.718, 0.843, 0.885, 0.858, 0.665, 0.61, 0.618, 0.655];
        g.patch(cell(us, vs, 0.018), m.gap, n);
        g.patch(
          cell(
            [0.44, 0.6, 0.884, 0.957, 0.932, 0.82, 0.59, 0.468],
            [0.724, 0.828, 0.862, 0.842, 0.676, 0.631, 0.638, 0.666],
            0.027,
          ),
          m.red,
          n,
        );
        g.line(
          cell([0.49, 0.62, 0.8, 0.918, 0.934], [0.75, 0.789, 0.812, 0.811, 0.752], 0.039),
          0.013,
          m.redLit,
        );
        g.line(cell([0.55, 0.65, 0.79], [0.676, 0.682, 0.693], 0.034), 0.008, m.silver);
        g.panel(
          [3.97, 4.04, 4.17, 4.26, length],
          [0, 0.7, 1],
          (t, v) => {
            const a = sat((t - 3.97) / 0.376);
            return doorPoint(t, 0.834 - a * 0.194 + v * (0.007 + 0.12 * a), s, 0.005);
          },
          (t, v) => (v > 0.7 && t > 4.04 ? m.redLit : m.red),
          V(0, 0, s),
        );
        g.line(cell([0.7, 0.81, 0.875], [0.282, 0.29, 0.302], 0.021), 0.012, m.redLit);
      }
    }
    // A flat plate sits on a proud plinth ahead of the curved bumper skin.
    const h = front ? 0.466 : 0.641,
      atEnd = point(
        0,
        (h - sillH(front ? 0 : length)) /
          (profile(front ? 0 : length, belts) - sillH(front ? 0 : length) + 0.044),
        0.015,
      );
    const faceX = front
      ? Math.min(nose - 0.001, atEnd.x + 0.008)
      : Math.max(nose - length + 0.001, atEnd.x - 0.008);
    const c = V(faceX - f * 0.013, h - cg, 0);
    g.box(c, V(0.024, 0.121, 0.537), 0.008, m.trim);
    const wp = (z: number, h: number) => V(faceX, c.y + h, z);
    g.patch(
      [wp(f * 0.258, -0.054), wp(-f * 0.258, -0.054), wp(-f * 0.258, 0.054), wp(f * 0.258, 0.054)],
      plate,
      n,
      true,
    );
  }
  for (const s of [-1, 1]) {
    const sail = [
      [1.27, 0.006],
      [1.68, 0.006],
      [1.47, 0.58],
      [1.36, 0.71],
    ];
    for (const offset of [-0.012, 0.003])
      g.patch(
        sail.map(([t, v]) => sideGlass(t, v, s).add(V(0, 0, offset * s))),
        m.trim,
        V(0, 0, (offset < 0 ? -1 : 1) * s),
      );
    const base = sideGlass(1.52, 0.1, s);
    g.bar(base, P(1.55, 1.02, s * 0.889), 0.026, m.trim);
    const ring = (t: number, a: number, k: number) => {
      const dz = 0.106 * Math.cos(a) * k,
        dh = 0.055 * Math.sin(a) * k + 0.09 * dz;
      return P(t + (s < 0 ? 0.31 : 0.46) * dz - 0.135 * dh, 1.038 + dh, s * (0.906 + dz));
    };
    const stations: Curve = [
      [1.454, 0.1],
      [1.468, 0.43],
      [1.495, 0.8],
      [1.54, 0.99],
      [1.585, 1],
      [1.621, 0.94],
    ];
    for (let j = 0; j < 4; j++) {
      const angles = Array.from({ length: 7 }, (_, i) => ((j + i / 6) * Math.PI) / 2),
        mid = ((j + 0.5) * Math.PI) / 2;
      g.panel(
        stations.map((v) => v[0]),
        angles,
        (t, a) => ring(t, a, profile(t, stations)),
        (t) => (t > 1.585 ? m.trim : m.paint),
        V(0, Math.sin(mid), s * Math.cos(mid)),
      );
    }
    const rim = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);
    g.patch(
      rim.map((a) => ring(1.454, a, 0.1)),
      m.paint,
      V(1, 0, 0),
    );
    g.patch(
      rim.map((a) => ring(1.621, a, 0.94)),
      m.trim,
      V(-1, 0, -s * 0.31),
    );
    g.patch(
      rim.map((a) => ring(1.6265, a, 0.022 * 0.81)),
      m.mirror,
      V(-1, 0.13, -s * 0.32),
    );
    g.panel(
      [0.022, 0.35, 0.68, 1],
      [...rim, 2 * Math.PI],
      (v, a) => ring(1.622 + 0.0045 * (1 - v * v), a, v * 0.81),
      m.mirror,
      V(-1, 0.13, -s * 0.32),
    );
  }
  for (const s of [-1, 1]) {
    const w = canopy(1.225, s * 0.2).addScaledVector(up, 0.004);
    const tip = canopy(1.229, s * 0.77).addScaledVector(up, 0.004);
    g.bar(w, tip, 0.008, m.trim);
    g.bar(canopy(1.188, s * 0.05).addScaledVector(up, 0.005), w, 0.006, m.gap);
  }
}

function wheel(m: Palette, sg: number) {
  const g = new Batch(),
    rotor = new THREE.Group();
  rotor.name = 'roll';
  // A revolved radial tyre profile forms shoulders and sidewalls around a hollow rim.
  const contour: [[number, number], ...[number, number][]] = [
    [0.183, -0.07],
    [0.198, -0.086],
    [0.247, -0.0925],
    [0.275, -0.09],
    [0.293, -0.079],
    [radius, -0.061],
    [radius, 0.061],
    [0.293, 0.079],
    [0.275, 0.09],
    [0.247, 0.0925],
    [0.198, 0.086],
    [0.183, 0.07],
    [0.183, -0.07],
  ];
  const tire = new THREE.LatheGeometry(
    contour.map(([r, z]) => new THREE.Vector2(r, z)),
    48,
  );
  tire.rotateX(Math.PI / 2);
  g.add(tire, m.rubber);
  for (const z of [-0.04, 0, 0.04]) {
    const t = new THREE.TorusGeometry(radius - 0.002, 0.0013, 4, 48);
    t.translate(0, 0, z);
    g.add(t, m.gap);
  }
  const rings = (r: number, z: number, thick: number, mat: Mat) => {
    const t = new THREE.TorusGeometry(r, thick, 6, 40);
    t.translate(0, 0, z * sg);
    g.add(t, mat);
  };
  rings(0.245, 0.0925, 0.0018, m.trim);
  rings(0.199, 0.083, 0.005, m.rubber);
  rings(0.187, 0.077, 0.009, m.alloy);
  rings(0.17, 0.067, 0.006, m.bezel);
  g.bar(V(0, 0, -0.065), V(0, 0, 0.06), 0.182, m.gap, 32);
  g.bar(V(0, 0, sg * 0.048), V(0, 0, sg * 0.063), 0.139, m.bezel, 32);
  const polar = (r: number, a: number, d: number) => V(r * Math.cos(a), r * Math.sin(a), sg * d);
  for (let i = 0; i < 8; i++) {
    const a = (2 * Math.PI * i) / 8;
    const points = [
      polar(0.054, a - 0.27, 0.083),
      polar(0.164, a - 0.114, 0.077),
      polar(0.184, a - 0.09, 0.079),
      polar(0.181, a + 0.11, 0.079),
      polar(0.124, a + 0.19, 0.085),
      polar(0.06, a + 0.25, 0.088),
    ];
    g.patch(points, m.alloy, V(0, 0, sg));
    g.patch(
      [points[1], points[0], polar(0.055, a - 0.25, 0.07), polar(0.163, a - 0.114, 0.068)],
      m.bezel,
      V(-Math.sin(a), Math.cos(a), sg * 0.1),
    );
  }
  g.bar(V(0, 0, sg * 0.065), V(0, 0, sg * 0.093), 0.058, m.alloy, 28);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.38;
    g.bar(polar(0.037, a, 0.092), polar(0.037, a, 0.096), 0.007, m.trim, 8);
  }
  g.finish(rotor);
  return rotor;
}

function clusterTexture() {
  const g = ctx(640, 224);
  g.fillStyle = '#192025';
  g.fillRect(0, 0, 640, 224);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [x, step, max, label] of [
    [150, 1, 7, 'об/мин ×1000'],
    [490, 20, 180, 'км/ч'],
  ] as const) {
    const y = 114,
      r = 94,
      divisions = (max / step) * 4;
    g.fillStyle = '#2c3539';
    g.beginPath();
    g.arc(x, y, r + 5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#151b20';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i <= divisions; i++) {
      const a = ((135 + (i / divisions) * 270) * Math.PI) / 180,
        major = i % 4 === 0;
      const color = step === 1 && i > divisions * 0.83 ? '#e68469' : '#d9e2dd';
      g.strokeStyle = color;
      g.lineWidth = major ? 3 : 1.6;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * (r - 3), y + Math.sin(a) * (r - 3));
      g.lineTo(x + Math.cos(a) * (r - (major ? 15 : 9)), y + Math.sin(a) * (r - (major ? 15 : 9)));
      g.stroke();
      if (major) {
        g.font = '17px Arial';
        g.fillStyle = color;
        g.fillText(String((i / 4) * step), x + Math.cos(a) * (r - 29), y + Math.sin(a) * (r - 29));
      }
    }
    g.fillStyle = '#a5b2b1';
    g.font = '14px Arial';
    g.fillText(label, x, y + 34);
  }
  g.fillStyle = '#313c40';
  g.fillRect(268, 71, 104, 75);
  g.fillStyle = '#d2dbd5';
  g.font = '18px monospace';
  g.fillText('БОРТ', 320, 94);
  g.fillStyle = '#809d98';
  g.fillRect(282, 121, 53, 4);
  g.fillRect(282, 130, 72, 3);
  const t = map(g);
  return new THREE.MeshBasicMaterial({ name: 'instrument graphics', map: t, color: 0xdfebe4 });
}
function radioTexture() {
  const g = ctx(288, 128);
  const glow = g.createLinearGradient(0, 0, 288, 128);
  glow.addColorStop(0, '#2d4348');
  glow.addColorStop(1, '#213139');
  g.fillStyle = glow;
  g.fillRect(0, 0, 288, 128);
  g.fillStyle = '#cbd8d4';
  g.font = '16px Arial';
  g.fillText('РАДИО', 18, 25);
  g.textAlign = 'right';
  g.fillText('FM', 269, 25);
  g.textAlign = 'left';
  g.font = '31px Arial';
  g.fillText('101.8', 18, 71);
  g.font = '14px Arial';
  g.fillText('МГц', 104, 71);
  g.strokeStyle = '#8ba69d';
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 0; i < 38; i++) {
    const x = 17 + i * 6.8;
    g.moveTo(x, 99);
    g.lineTo(x, i % 5 ? 103 : 109);
  }
  g.stroke();
  g.fillStyle = '#dcaa79';
  g.fillRect(143, 90, 3, 21);
  return new THREE.MeshBasicMaterial({ name: 'centre radio LCD', map: map(g), color: 0xc9d2cc });
}
function driverFrame(c: V3, tilt: number) {
  const u = V(Math.sin(tilt), Math.cos(tilt), 0),
    n = right.clone().cross(u);
  const local = (x: number, y: number, d = 0) =>
    c.clone().addScaledVector(right, x).addScaledVector(u, y).addScaledVector(n, d);
  const group = new THREE.Group();
  group.position.copy(c);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, u, n));
  return { local, n, group };
}
function dialPanel(g: Batch, f: ReturnType<typeof driverFrame>, w: number, h: number, m: Mat, d = 0) {
  g.patch(
    [
      f.local(-w / 2, -h / 2, d),
      f.local(w / 2, -h / 2, d),
      f.local(w / 2, h / 2, d),
      f.local(-w / 2, h / 2, d),
    ],
    m,
    f.n,
    true,
  );
}
function interior(g: Batch, m: Palette, cabin: THREE.Group) {
  g.box(P(2.35, 0.305, 0), V(2.4, 0.07, 1.5), 0.03, m.trim);
  for (const s of [-1, 1]) {
    const z = s * 0.36;
    g.box(P(2.13, 0.478, z), V(0.54, 0.154, 0.483), 0.07, m.cloth);
    g.box(P(2.12, 0.547, z), V(0.39, 0.031, 0.311), 0.015, m.insert);
    g.box(P(2.44, 0.793, z), V(0.139, 0.586, 0.464), 0.065, m.cloth, 0.15);
    g.box(P(2.376, 0.805, z), V(0.035, 0.392, 0.288), 0.017, m.insert, 0.15);
    for (const dz of [-0.068, 0.068]) g.bar(P(2.482, 1.058, z + dz), P(2.5, 1.153, z + dz), 0.009, m.bezel);
    g.box(P(2.507, 1.187, z), V(0.122, 0.177, 0.239), 0.054, m.cloth, 0.1);
    g.box(P(3.21, 1.126, z), V(0.125, 0.151, 0.22), 0.05, m.cloth, 0.14);
    g.box(P(2.3, 0.627, s * 0.764), V(1.75, 0.39, 0.062), 0.026, m.cabin);
    g.box(P(2.1, 0.673, s * 0.72), V(0.44, 0.07, 0.092), 0.03, m.cloth);
    g.box(P(1.86, 0.763, s * 0.729), V(0.15, 0.024, 0.021), 0.009, m.bezel);
    g.line(
      [1.24, 1.36, 1.63, 1.81, 1.884].map((t) => {
        const p = canopy(t, s * 0.959);
        p.y -= 0.017;
        p.z -= s * 0.013;
        return p;
      }),
      0.026,
      m.headliner,
    );
    g.line(
      [2.28, 2.28].map((t, j) => sideGlass(t, j ? 0.94 : 0.04, s).add(V(0, 0, -s * 0.014))),
      0.025,
      m.trim,
    );
    g.line(
      [2.97, 3.14, 3.32, 3.48].map((t) => canopy(t, s * 0.922).add(V(0, -0.013, -s * 0.013))),
      0.027,
      m.headliner,
    );
  }
  g.box(P(3.0, 0.496, 0), V(0.48, 0.154, 1.37), 0.055, m.cloth);
  g.box(P(3.19, 0.816, 0), V(0.145, 0.53, 1.33), 0.063, m.cloth, 0.19);
  // Inner lining stops at the actual glass aperture.
  g.panel(
    [1.87, 2.03, 2.32, 2.64, 2.87, 2.93],
    [-0.96, -0.63, 0, 0.63, 0.96],
    (t, u) => canopy(t, u).addScaledVector(up, -0.031),
    m.headliner,
    V(0, -1, 0),
  );
  const rows = [1.17, 1.26, 1.39, 1.51, 1.58, 1.66, 1.71];
  const heights: Curve = [
    [1.17, 0.875],
    [1.26, 0.892],
    [1.39, 0.928],
    [1.51, 0.932],
    [1.58, 0.908],
    [1.66, 0.817],
    [1.71, 0.679],
  ];
  const cols = [-1, -0.9, -0.55, -0.25, 0, 0.25, 0.55, 0.9, 1];
  function dash(t: number, v: number) {
    return P(t - 0.07 * v * v, profile(t, heights) - 0.019 * v * v, v * 0.758);
  }
  g.panel(rows, cols, dash, m.cabin, V(-0.5, 1, 0));
  g.panel(
    [0, 0.55, 1],
    cols,
    (v, u) => {
      const q = deck(1.13, u);
      q.y -= (1 - v) * 0.55;
      return q;
    },
    m.cabin,
    V(-1, 0, 0),
  );
  g.panel(
    [0, 0.45, 1],
    cols,
    (t, v) => {
      const a = deck(1.13, v),
        b = dash(1.2, v);
      return a.lerp(b, t);
    },
    m.trim,
    up,
  );
  for (const sg of [-1, 1]) {
    g.panel(
      [1.13, 1.3, 1.55, 1.67, 1.76, 2.13, 2.49, 2.93, 3.17],
      [0, 0.25, 0.74, 1],
      (t, v) => {
        const h = profile(t, belts),
          z = (shoulder(t) - 0.012) * sg;
        return P(sweep(t, 1), h - 0.015 - v * 0.45, z - sg * (0.008 + 0.04 * v));
      },
      m.cabin,
      V(0, 0, -sg),
    );
    g.panel(
      [1.13, 1.26, 1.39, 1.51, 1.58, 1.66, 1.71],
      [0, 0.5, 1],
      (t, v) => {
        const a = dash(t, sg),
          b = P(sweep(t, 1), profile(t, belts) - 0.012, sg * (shoulder(t) - 0.011));
        return a.lerp(b, v);
      },
      m.cabin,
      up,
    );
    g.panel(
      [1.13, 1.19, 1.26, 1.32],
      [0, 0.38, 0.72, 1],
      (t, v) => sideGlass(t, v, sg).add(V(0, -0.002, -0.009 * sg)),
      m.trim,
      V(0, 0, -sg),
    );
    g.panel(
      [1.13, 1.34, 1.59, 1.9, 2.25, 2.65, 3.04],
      [0, 1],
      (t, v) => {
        const w = shoulder(t);
        return P(sweep(t, 1), profile(t, belts) - 0.015 + v * 0.015, sg * (w - 0.027 + 0.027 * v));
      },
      m.trim,
      up,
    );
    g.line(
      [1.27, 1.58, 1.91, 2.24, 2.62, 2.94].map((t) =>
        P(sweep(t, 1), profile(t, belts) - 0.013, sg * (shoulder(t) - 0.018)),
      ),
      0.009,
      m.trim,
    );
  }
  for (const s of [-1, 1]) {
    const t = 1.56,
      z = s * 0.599;
    g.box(P(t, 0.895, z), V(0.052, 0.073, 0.17), 0.023, m.gap, 0.28);
    for (let j = 0; j < 3; j++)
      g.box(P(t + 0.026, 0.875 + j * 0.017, z), V(0.009, 0.004, 0.127), 0.001, m.bezel);
  }
  g.line(
    [-0.96, -0.72, -0.44, -0.16, 0.19, 0.58, 0.94].map((v) => dash(1.593, v).add(V(-0.003, 0, 0))),
    0.004,
    m.bezel,
  );
  const dz = -0.196 * width;
  const screen = driverFrame(P(1.548, 0.961, dz), 0.19);
  // Rounded visor over the instrument frame; the rearward end stays open.
  const archAngles = Array.from({ length: 21 }, (_, i) => Math.PI * (0.03 + (0.94 * i) / 20));
  const visor = (t: number, a: number) =>
    P(t, 0.907 + Math.sin(a) * (0.126 + (0.013 * (t - 1.37)) / 0.23), dz + 0.206 * Math.cos(a));
  g.panel([1.37, 1.44, 1.52, 1.595], archAngles, visor, m.trim, up);
  g.panel(
    archAngles,
    [0, 1],
    (a, v) => {
      const q = visor(1.595, a);
      q.y -= v * 0.011;
      q.z += (dz - q.z) * v * 0.03;
      return q;
    },
    m.bezel,
    V(-1, 0, 0),
  );
  dialPanel(g, screen, 0.377, 0.146, m.gap);
  dialPanel(g, screen, 0.348, 0.122, clusterTexture(), 0.002);
  const gaugeMount = screen.group;
  cabin.add(gaugeMount);
  const needles: THREE.Object3D[] = [];
  for (const px of [150, 490]) {
    const pivot = new THREE.Group();
    pivot.position.set((px / 640 - 0.5) * 0.348, (0.5 - 114 / 224) * 0.122, 0.004);
    const parts = new Batch();
    parts.patch([V(-0.005, -0.002, 0), V(0.042, 0, 0), V(-0.005, 0.002, 0)], m.redLit, V(0, 0, 1));
    parts.egg(V(0, 0, 0.001), V(0.004, 0.004, 0.002), m.trim);
    parts.finish(pivot);
    gaugeMount.add(pivot);
    needles.push(pivot);
  }
  const center = driverFrame(P(1.622, 0.85, 0.092), 0.39);
  dialPanel(g, center, 0.246, 0.149, m.gap);
  dialPanel(g, center, 0.196, 0.091, radioTexture(), 0.004);
  for (const x of [-0.096, 0, 0.096]) {
    const f = driverFrame(P(1.679, 0.747, 0.092 + x), 0.25);
    g.bar(f.local(0, 0), f.local(0, 0, 0.016), 0.021, m.bezel, 16);
    g.bar(f.local(0, 0, 0.016), f.local(0, 0, 0.019), 0.016, m.trim, 16);
  }
  g.box(P(2.01, 0.463, 0), V(0.58, 0.176, 0.157), 0.05, m.cabin, 0.045);
  g.bar(P(1.93, 0.519, 0.019), P(1.99, 0.645, 0.019), 0.013, m.bezel);
  g.egg(P(1.998, 0.661, 0.019), V(0.032, 0.03, 0.029), m.trim);
  const mount = driverFrame(sedanSeat.hub, steeringRake);
  g.bar(mount.local(0, 0, -0.16), mount.local(0, 0, 0.012), 0.044, m.trim);
  const rotating = new THREE.Group();
  rotating.name = 'steering-wheel';
  mount.group.add(rotating);
  cabin.add(mount.group);
  const wheel = new Batch(),
    ring = new THREE.TorusGeometry(sedanSeat.rimRadiusM, 0.015, 10, 56);
  wheel.add(ring, m.trim);
  for (const s of [-1, 1]) {
    wheel.patch(
      [
        V(s * 0.046, 0.036, 0),
        V(s * 0.15, 0.045, -0.002),
        V(s * 0.153, 0.014, 0.003),
        V(s * 0.051, -0.017, 0.02),
      ],
      m.bezel,
      V(0, 0, 1),
    );
    wheel.line(
      [V(s * 0.064, 0.019, 0.009), V(s * 0.101, 0.023, 0.008), V(s * 0.149, 0.035, 0.005)],
      0.012,
      m.trim,
    );
    wheel.bar(V(s * 0.037, -0.026, 0), V(s * 0.019, -0.153, -0.003), 0.011, m.bezel);
  }
  wheel.egg(V(0, -0.005, 0.014), V(0.078, 0.055, 0.029), m.cabin);
  wheel.finish(rotating);
  // Windshield mirror carries the same sky/horizon as the exterior mirrors.
  const centerMirror = P(1.713, 1.337, 0.012),
    towardDriver = P(2.2, 1.27, -0.196 * width)
      .sub(centerMirror)
      .normalize();
  const normal = towardDriver.add(V(-1, 0, 0)).normalize(),
    mr = up.clone().cross(normal).normalize(),
    mu = normal.clone().cross(mr);
  const mirrorPoint = (x: number, y: number, d: number) =>
    centerMirror.clone().addScaledVector(mr, x).addScaledVector(mu, y).addScaledVector(normal, d);
  const mirrorBody = new RoundedBoxGeometry(0.204, 0.074, 0.031, 2, 0.014);
  mirrorBody.applyMatrix4(new THREE.Matrix4().makeBasis(mr, mu, normal).setPosition(centerMirror));
  g.add(mirrorBody, m.trim);
  g.bar(P(1.724, 1.382, 0.012), mirrorPoint(0, 0.018, -0.015), 0.008, m.trim);
  g.box(P(1.724, 1.382, 0.012), V(0.05, 0.012, 0.043), 0.005, m.trim, -0.63);
  g.panel(
    [-0.092, -0.047, 0, 0.047, 0.092],
    [-0.027, 0, 0.027],
    (x, y) => mirrorPoint(x, y, 0.016 + 0.001 * (1 - (x / 0.092) ** 2)),
    m.mirror,
    normal,
  );
  return { steering: rotating, needles };
}

/**
 * Attach root at car position/quaternion (all coordinates are already CG-relative).
 * Hubs FL/FR/RL/RR steer about -Y; their children roll about -Z.
 * For a right turn the steering wheel rotates about its own -Z.
 * Attach a zero-transform perspective camera to driverMount (near 0.025 m, vertical FOV 65°).
 */
export function sedanView() {
  const root = new THREE.Group(),
    exterior = new THREE.Group(),
    cabin = new THREE.Group();
  root.name = 'city-sedan';
  exterior.name = 'exterior';
  cabin.name = 'cabin';
  root.add(exterior, cabin);
  const env = carReflectionSky(),
    mats = palette(env),
    outer = new Batch(),
    inside = new Batch();
  const reflective = Object.values(mats).filter(m => m.envMap).map(m => ({ material: m, day: m.reflectivity }));
  function setNightReflections(night: boolean) {
    for (const { material, day } of reflective) material.reflectivity = day * (night ? 0.026 : 1);
  }
  for (const m of [mats.paint, mats.trim, mats.rubber]) m.userData.castsShadow = true;
  shell(outer, mats);
  fascia(outer, mats);
  outer.finish(exterior);
  const { steering, needles } = interior(inside, mats, cabin);
  inside.finish(cabin);
  const wheels: THREE.Object3D[] = [],
    wheelSpins: THREE.Object3D[] = [];
  const models = [wheel(mats, -1), wheel(mats, 1)];
  for (let i = 0; i < 4; i++) {
    const axle = i >> 1,
      sg = i % 2 ? 1 : -1,
      hub = new THREE.Group();
    hub.name = ['FL', 'FR', 'RL', 'RR'][i];
    hub.position.copy(P(axles[axle], radius, (sg * track[axle]) / 2));
    const roll = axle === 0 ? models[i % 2] : models[i % 2].clone();
    hub.add(roll);
    exterior.add(hub);
    wheels.push(hub);
    wheelSpins.push(roll);
  }
  const driverEye = sedanSeat.eye,
    driverMount = new THREE.Group();
  driverMount.name = 'driver-camera';
  driverMount.position.copy(driverEye);
  const forward = V(1, -0.076, 0).normalize();
  driverMount.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().lookAt(driverEye, driverEye.clone().add(forward), up),
  );
  root.add(driverMount);
  function setInstruments(speedMps: number, rpm: number) {
    for (const [i, t] of [sat(rpm / 7000), sat((Math.abs(speedMps) * 3.6) / 180)].entries())
      needles[i].rotation.z = (-(135 + 270 * t) * Math.PI) / 180;
  }
  setInstruments(0, 0);
  // Capture ownership before integration reparents hubs or adds a camera to the mount.
  const geometries = new Set<THREE.BufferGeometry>(),
    materials = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>([env]);
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      geometries.add(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m);
    }
  });
  for (const m of materials)
    for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
  function dispose() {
    textures.forEach((t) => t.dispose());
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.clear();
    geometries.clear();
    materials.clear();
    root.clear();
  }
  return {
    root,
    exterior,
    cabin,
    wheels,
    wheelSpins,
    steering,
    driverEye,
    driverMount,
    setInstruments,
    setNightReflections,
    dispose,
  };
}
