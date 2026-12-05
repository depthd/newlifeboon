import * as THREE from 'three';

type P = { readonly x: number; readonly z: number };
interface Building {
  id: string;
  kind: string;
  poly: readonly P[];
  floors: number;
  doors: readonly P[];
}
export type FacadeBuilding = Building & {
  era: string;
  roof: string;
  eavesM: number;
  heightM: number;
  blockId: number;
  baseM?: number;
  housingClass?: string;
  estate?: unknown;
  finish?: string;
  storefront?: { name: string; kind: string; entrance?: P };
};

type Style = 'plaster' | 'brick' | 'panel' | 'modern' | 'stone' | 'school';
type V = [number, number, number];
type UV = [number, number, number, number];
type Face = [V, V, V, V];
const white = new THREE.Color(0xffffff);
function noise(seed: number, text: string) {
  let n = seed >>> 0;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619) >>> 0;
  return () => {
    n = (n + 0x6d2b79f5) >>> 0;
    let x = Math.imul(n ^ (n >>> 15), n | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function select<T>(list: readonly T[], random: () => number) {
  return list[Math.floor(random() * list.length)];
}
function skin(b: FacadeBuilding, r: () => number): Style {
  if (b.kind === 'nursery' || b.kind === 'school') return 'school';
  if (b.estate || b.era === 'post1991') {
    return /business|premium|elite|deluxe|прем|элит|бизнес/i.test(b.housingClass || '') ? 'stone' : 'modern';
  }
  if (b.era === 'pre1917' || b.era === '1917-1955') return r() < 0.28 ? 'brick' : 'plaster';
  return 'panel';
}
const palettes: Record<Style, string[]> = {
  plaster: ['#ffedcb', '#e9c5af', '#d2deca', '#e9dac7', '#e3dcd4'],
  brick: ['#e7b6a2', '#f6d2b6', '#d2b8a4'],
  panel: ['#e0dfd8', '#e9dfd0', '#ddded9', '#d9d4c8'],
  modern: ['#f1e0cd', '#dddeda', '#d2c3ad', '#e9dacc'],
  stone: ['#eedcc1', '#e4dfd4', '#d3c4b8'],
  school: ['#f2dfc9', '#f1ded6', '#dddfcc'],
};
const estateTints: Record<string, string> = {
  'render-light': '#ebdfce',
  'render-ochre': '#d7bc96',
  'brick-red': '#b77760',
  'fibre-cement': '#c4c6bf',
  clinker: '#ab7765',
  'architectural-concrete': '#c9c8bd',
  'glazed-brick': '#b09a88',
  limestone: '#e1d5bc',
  'relief-clinker': '#ae8170',
  'bronze-metal': '#aa927f',
};
function canvas(w: number, h: number) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  const g = el.getContext('2d');
  if (!g) throw new Error('Для фасадов требуется Canvas 2D');
  return g;
}
function texture(g: CanvasRenderingContext2D, repeat: boolean) {
  const t = new THREE.CanvasTexture(g.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// Four bays by four storeys. All window glass and emission share the same UV grid.
function wallMaterial(style: Style, seed: number) {
  const g = canvas(512, 512),
    light = canvas(512, 512),
    r = noise(seed, style);
  const classic = style === 'plaster' || style === 'brick';
  const modern = style === 'modern' || style === 'stone';
  function fill(color: string, x: number, y: number, w: number, h: number) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }
  const base = {
    plaster: '#e4dfd4',
    brick: '#bc8d79',
    panel: '#c4c6c1',
    modern: '#c1bfba',
    stone: '#cfcec5',
    school: '#d7c8b1',
  };
  fill(base[style], 0, 0, 512, 512);
  light.fillStyle = '#000';
  light.fillRect(0, 0, 512, 512);
  if (style === 'brick' || style === 'school') {
    for (let row = 0; row < 128; row++) {
      fill('#e2c9b342', 0, row * 4, 512, 1);
      for (let x = ((row % 2) - 2) * 5; x < 512; x += 10) {
        fill(r() < 0.5 ? '#391d1114' : '#ffebcd18', x, row * 4 + 1, 9, 3);
        fill('#d7ba9f55', x, row * 4, 1, 4);
      }
    }
  }
  for (let i = 0; i < 2600; i++)
    fill(r() < 0.5 ? '#221a1410' : '#fffcf316', r() * 512, r() * 512, 1 + r() * 2, 1);
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 4; i++) {
      const x = i * 128,
        y = j * 128;
      if (style === 'panel' || modern) {
        if (i % 3 === 1 && modern) fill(style === 'stone' ? '#afa798' : '#979695', x + 1, y, 127, 128);
        fill('#635e5888', x, y, 2, 128);
        fill('#f4f2dc88', x + 2, y, 1, 128);
        fill('#645f5688', x, y, 128, 2);
        if (style === 'stone') fill('#766f6244', x, y + 64, 128, 1);
      }
      const w = classic ? 50 : modern ? 79 : style === 'school' ? 96 : i % 2 ? 78 : 62;
      const h = classic ? 76 : modern ? 91 : 61;
      const a = x + (128 - w) / 2,
        b = y + (classic ? 24 : modern ? 14 : 31);
      if (classic) {
        fill('#7e736d', a - 5, b - 6, w + 10, h + 12);
        fill('#e5d7c5', a - 5, b - 8, w + 10, h + 11);
        fill('#fcf0d7', a - 7, b - 9, w + 14, 4);
        fill('#a99987', a - 7, b - 5, w + 14, 2);
      }
      fill('#675f57', a - 2, b - 2, w + 4, h + 5);
      fill(classic ? '#e5e0d1' : modern ? '#474c4e' : '#e1e2d9', a, b, w, h);
      const gx = a + 3,
        gy = b + 3,
        gw = w - 6,
        gh = h - 6,
        lit = r() < (modern ? 0.16 : 0.2);
      const glass = g.createLinearGradient(0, gy, 0, gy + gh);
      glass.addColorStop(0, lit ? '#b6a68c' : '#8d9fa7');
      glass.addColorStop(0.52, lit ? '#bdac90' : '#798d98');
      glass.addColorStop(1, lit ? '#7a7064' : '#4b5964');
      g.fillStyle = glass;
      g.fillRect(gx, gy, gw, gh);
      light.fillStyle = lit ? select(['#c7925c', '#b28257', '#dcc79b'], r) : '#000';
      light.fillRect(gx, gy, gw, gh);
      if (r() < 0.56) {
        const curtain = 0.13 + 0.21 * r();
        fill(lit ? '#dfccaba0' : '#d8d1c26b', gx, gy, gw * curtain, gh);
        fill('#cbc2af55', gx + gw * (1 - curtain / 2), gy, (gw * curtain) / 2, gh);
      }
      if (r() < 0.31) fill('#d8d4c7a6', gx, gy, gw, gh * (0.15 + 0.26 * r()));
      const frame = modern ? '#4b5051' : classic ? '#e2ddd0' : '#ccd0c9';
      const bar = (bx: number, by: number, bw: number, bh: number) => {
        fill(frame, bx, by, bw, bh);
        light.fillStyle = '#070706';
        light.fillRect(bx, by, bw, bh);
      };
      bar(a + w * (modern ? 0.37 : 0.5) - 1, b, 2, h);
      if (classic || style === 'school' || modern) bar(a, b + h * (classic ? 0.33 : 0.7), w, 2);
      if (style === 'school') bar(a + w * 0.76, b, 2, h);
      fill(classic ? '#f0e2c9' : '#cbd0cc', a - 4, b + h, w + 8, 3);
      fill('#3f393b59', a - 3, b + h + 3, w + 6, 3);
    }
  return new THREE.MeshLambertMaterial({
    map: texture(g, true),
    emissiveMap: texture(light, true),
    emissive: 0xffffff,
    emissiveIntensity: 0.6,
    vertexColors: true,
  });
}

class Batch {
  pos: number[] = [];
  rgb: number[] = [];
  uv: number[] = [];
  ix: number[] = [];
  material: THREE.Material;
  baseM = 0;
  roofBasis?: Side;
  constructor(material: THREE.Material) {
    this.material = material;
  }
  vertex(v: V, c: THREE.Color, u = 0, t = 0) {
    this.pos.push(v[0], v[1] + this.baseM, v[2]);
    this.rgb.push(c.r, c.g, c.b);
    this.uv.push(u, t);
  }
  quad(v: Face, c: THREE.Color, [u0, v0, u1, v1]: UV = [0, 0, 1, 1]) {
    const n = this.pos.length / 3;
    this.vertex(v[0], c, u0, v0);
    this.vertex(v[1], c, u1, v0);
    this.vertex(v[2], c, u1, v1);
    this.vertex(v[3], c, u0, v1);
    this.ix.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  tri(a: V, b: V, c: V, color: THREE.Color) {
    const n = this.pos.length / 3;
    const e = this.roofBasis;
    for (const v of [a, b, c]) {
      if (!e) this.vertex(v, color);
      else {
        const x = v[0] - e.a.x,
          z = v[2] - e.a.z;
        this.vertex(v, color, (x * e.dx + z * e.dz) / 4.8, (-x * e.dz + z * e.dx) / 3.2);
      }
    }
    this.ix.push(n, n + 1, n + 2);
  }
  finish(group: THREE.Group, name: string) {
    if (!this.ix.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.ix);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.name = name;
    if (name.endsWith('/detail')) mesh.userData.detailRange = 220;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}
interface Side {
  a: P;
  b: P;
  len: number;
  dx: number;
  dz: number;
}
function side(a: P, b: P): Side {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return { a, b, len, dx: (b.x - a.x) / len, dz: (b.z - a.z) / len };
}
function at(e: Side, s: number, y: number, d = 0): V {
  return [e.a.x + e.dx * s - e.dz * d, y, e.a.z + e.dz * s + e.dx * d];
}
function face(
  g: Batch,
  e: Side,
  lo: number,
  hi: number,
  bottom: number,
  top: number,
  d: number,
  c: THREE.Color,
  uv?: UV,
) {
  g.quad([at(e, lo, bottom, d), at(e, hi, bottom, d), at(e, hi, top, d), at(e, lo, top, d)], c, uv);
}
// Open-backed projections use hard normals on their folded edges.
function ledge(
  g: Batch,
  e: Side,
  lo: number,
  hi: number,
  y: number,
  h: number,
  back: number,
  front: number,
  c: THREE.Color,
) {
  const bl = at(e, lo, y, back),
    br = at(e, hi, y, back),
    tl = at(e, lo, y + h, back),
    tr = at(e, hi, y + h, back);
  const fl = at(e, lo, y, front),
    fr = at(e, hi, y, front),
    hl = at(e, lo, y + h, front),
    hr = at(e, hi, y + h, front);
  g.quad([fl, fr, hr, hl], c);
  g.quad([hl, hr, tr, tl], c);
  g.quad([bl, br, fr, fl], c);
  g.quad([bl, fl, hl, tl], c);
  g.quad([fr, br, tr, hr], c);
}
const distance = (p: P, q: P) => Math.hypot(p.x - q.x, p.z - q.z);
const interpolate = (p: P, q: P, t: number): P => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
const turn = (p: P, q: P, r: P) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
function clean(input: readonly P[]) {
  const ring = input.filter((v, i) => distance(v, input[(i + input.length - 1) % input.length]) > 1e-5);
  const p = ring.filter((q, i) => {
    const a = ring[(i + ring.length - 1) % ring.length],
      c = ring[(i + 1) % ring.length];
    return (
      Math.abs(turn(a, q, c)) > 1e-7 * (distance(a, q) + distance(q, c)) ||
      (q.x - a.x) * (c.x - q.x) + (q.z - a.z) * (c.z - q.z) < 0
    );
  });
  // Clockwise in (x,z) gives a wall tangent pointing right when viewed from outside.
  if (p.reduce((sum, v, i) => sum + turn(p[0], v, p[(i + 1) % p.length]), 0) > 0) p.reverse();
  return p;
}
function near(p: P, e: Side) {
  const s = Math.max(0, Math.min(e.len, (p.x - e.a.x) * e.dx + (p.z - e.a.z) * e.dz));
  return { s, d: Math.hypot(p.x - e.a.x - e.dx * s, p.z - e.a.z - e.dz * s) };
}

type Plane2 = [number, number, number];
const heightAt = (f: Plane2, p: P) => f[0] * p.x + f[1] * p.z + f[2];
const minus = (a: Plane2, b: Plane2): Plane2 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
function divide(poly: P[], cut: Plane2): [P[], P[]] {
  const d = poly.map((q) => heightAt(cut, q));
  if (d.every((h) => h >= -1e-8)) return [poly, []];
  if (d.every((h) => h <= 1e-8)) return [[], poly];
  const pos: P[] = [],
    neg: P[] = [];
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length,
      a = poly[i],
      b = poly[j];
    if (d[i] >= -1e-8) pos.push(a);
    if (d[i] <= 1e-8) neg.push(a);
    if ((d[i] < -1e-8 && d[j] > 1e-8) || (d[i] > 1e-8 && d[j] < -1e-8)) {
      const q = interpolate(a, b, d[i] / (d[i] - d[j]));
      pos.push(q);
      neg.push(q);
    }
  }
  return [pos, neg];
}
// The distance to a finite eave in its local square metric is the maximum of
// four planes. Their lower envelope gives sharp hips, ridges and re-entrant valleys.
function foldedRoof(
  g: Batch,
  walls: Batch,
  p: P[],
  edges: Side[],
  triangles: number[][],
  gable: boolean[],
  low: number,
  high: number,
  color: THREE.Color,
  trim: THREE.Color,
) {
  type Patch = { poly: P[]; f: Plane2 };
  const fields: Plane2[][] = edges.flatMap((e, i) => {
    if (gable[i]) return [];
    const off = e.dz * e.a.x - e.dx * e.a.z,
      along = e.dx * e.a.x + e.dz * e.a.z;
    return [
      [
        [-e.dz, e.dx, off],
        [e.dz, -e.dx, -off],
        [-e.dx, -e.dz, along],
        [e.dx, e.dz, -along - e.len],
      ] as Plane2[],
    ];
  });
  const ceiling = edges.reduce((s, e) => s + e.len, 0);
  let cells: Patch[] = triangles.map((ids) => ({ poly: ids.map((i) => p[i]), f: [0, 0, ceiling] }));
  for (const field of fields) {
    const updated: Patch[] = [];
    for (const old of cells) {
      const cuts = field.map((f) => minus(old.f, f));
      if (cuts.some((f) => old.poly.every((p) => heightAt(f, p) <= 1e-8))) {
        updated.push(old);
        continue;
      }
      let inner = old.poly;
      const outer: P[][] = [];
      for (const f of cuts) {
        const [kept, rejected] = divide(inner, f);
        if (rejected.length >= 3) outer.push(rejected);
        inner = kept;
        if (inner.length < 3) break;
      }
      if (inner.length < 3) {
        updated.push(old);
        continue;
      }
      for (const poly of outer) updated.push({ poly, f: old.f });
      for (const f of field) {
        let poly = inner;
        for (const other of field) {
          if (other !== f) poly = divide(poly, minus(f, other))[0];
          if (poly.length < 3) break;
        }
        if (poly.length >= 3) updated.push({ poly, f });
      }
    }
    cells = updated;
  }
  let peak = 0;
  for (const c of cells) for (const q of c.poly) peak = Math.max(peak, heightAt(c.f, q));
  const scale = (high - low) / (peak || 1);
  for (const { poly, f } of cells) {
    const v = (q: P): V => [q.x, low + scale * Math.max(0, heightAt(f, q)), q.z];
    for (let j = 1; j < poly.length - 1; j++) {
      const orientation = turn(poly[0], poly[j], poly[j + 1]);
      if (orientation < -1e-9) g.tri(v(poly[0]), v(poly[j]), v(poly[j + 1]), color);
      if (orientation > 1e-9) g.tri(v(poly[0]), v(poly[j + 1]), v(poly[j]), color);
    }
  }
  for (let i = 0; i < edges.length; i++)
    if (gable[i]) {
      const e = edges[i],
        stops = [0, e.len];
      for (const c of cells)
        for (const q of c.poly) {
          const hit = near(q, e);
          if (hit.d < 1e-6) stops.push(hit.s);
        }
      stops.sort((a, b) => a - b);
      const v = (s: number): V => {
        const q = interpolate(e.a, e.b, s / e.len);
        const h = Math.min(...fields.map((field) => Math.max(...field.map((f) => heightAt(f, q)))));
        return [q.x, low + scale * Math.max(0, h), q.z];
      };
      for (let j = 1; j < stops.length; j++)
        if (stops[j] - stops[j - 1] > 1e-6) {
          walls.quad([at(e, stops[j - 1], low), at(e, stops[j], low), v(stops[j]), v(stops[j - 1])], trim);
        }
    }
}

function roof(
  g: Batch,
  walls: Batch,
  p: P[],
  edges: Side[],
  b: FacadeBuilding,
  color: THREE.Color,
  trim: THREE.Color,
) {
  const low = b.eavesM,
    high = Math.max(low, b.heightM);
  const v = (q: P, h: number): V => [q.x, h, q.z];
  function top(a: V, b: V, c: V) {
    if ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) < 0) g.tri(a, c, b, color);
    else g.tri(a, b, c, color);
  }
  const main = edges.reduce((a, b) => (a.len > b.len ? a : b));
  g.roofBasis = main;
  const flat = b.roof === 'flat' || high - low < 0.08;
  if (
    !flat &&
    p.length === 4 &&
    edges.every((s, i) => Math.abs(s.dx * edges[(i + 1) % 4].dx + s.dz * edges[(i + 1) % 4].dz) < 0.035)
  ) {
    const k = edges.indexOf(main),
      [a, c, d, e] = [0, 1, 2, 3].map((i) => p[(i + k) % 4]);
    const left = interpolate(a, e, 0.5),
      right = interpolate(c, d, 0.5);
    const hip = b.roof === 'gabled' ? 0 : Math.min(0.5, distance(a, e) / (2 * main.len));
    const l = v(interpolate(left, right, hip), high),
      r = v(interpolate(right, left, hip), high);
    const A = v(a, low),
      C = v(c, low),
      D = v(d, low),
      E = v(e, low);
    top(A, C, r);
    if (hip < 0.5) top(A, r, l);
    top(D, E, l);
    if (hip < 0.5) top(D, l, r);
    if (hip > 0) {
      top(C, D, r);
      top(E, A, l);
    } else {
      walls.tri(C, D, r, trim);
      walls.tri(E, A, l, trim);
    }
    return;
  }
  const triangles = THREE.ShapeUtils.triangulateShape(
    p.map((q) => new THREE.Vector2(q.x, q.z)),
    [],
  );
  if (flat) {
    const deck = high - Math.min(0.16, (high - low) * 0.45);
    for (const [a, b, c] of triangles) top(v(p[a], deck), v(p[b], deck), v(p[c], deck));
    for (const s of edges) {
      // The top strip is offset inwards, so neither the parapet nor its coping crosses the footprint.
      face(walls, s, 0, s.len, low, high, 0, trim);
      walls.quad(
        [at(s, 0, high), at(s, s.len, high), at(s, s.len, high, -0.13), at(s, 0, high, -0.13)],
        trim,
      );
      walls.quad(
        [at(s, s.len, deck, -0.13), at(s, 0, deck, -0.13), at(s, 0, high, -0.13), at(s, s.len, high, -0.13)],
        trim,
      );
    }
    return;
  }
  // Sample an eave-distance field INSIDE each Earcut triangle. Identical subdivision
  // on either side of every diagonal keeps the roof watertight around re-entrant corners.
  const gable = edges.map((e, i) => {
    const prev = edges[(i + p.length - 1) % p.length],
      next = edges[(i + 1) % p.length];
    return (
      b.roof === 'gabled' &&
      turn(prev.a, e.a, e.b) < 0 &&
      turn(e.a, e.b, next.b) < 0 &&
      e.len < Math.min(prev.len, next.len) * 0.85 &&
      Math.abs(prev.dx * next.dx + prev.dz * next.dz) > 0.88
    );
  });
  if (edges.length <= 16) {
    foldedRoof(g, walls, p, edges, triangles, gable, low, high, color, trim);
    return;
  }
  const eaves = edges.filter((_, i) => !gable[i]);
  const n = Math.max(4, Math.min(12, Math.ceil(main.len / 4)));
  let peak = 0;
  function rise(q: P) {
    let h = Infinity;
    for (const e of eaves) h = Math.min(h, near(q, e).d);
    peak = Math.max(peak, h);
    return h;
  }
  const facets: [V, V, V][] = [];
  for (const [i, j, k] of triangles) {
    const a = p[i],
      c = p[j],
      d = p[k],
      rows: V[][] = [];
    for (let u = 0; u <= n; u++) {
      const row: V[] = [];
      for (let w = 0; w <= n - u; w++) {
        const q = {
          x: a.x + ((c.x - a.x) * u) / n + ((d.x - a.x) * w) / n,
          z: a.z + ((c.z - a.z) * u) / n + ((d.z - a.z) * w) / n,
        };
        row.push(v(q, rise(q)));
      }
      rows.push(row);
    }
    for (let u = 0; u < n; u++)
      for (let w = 0; w < n - u; w++) {
        facets.push([rows[u][w], rows[u + 1][w], rows[u][w + 1]]);
        if (w < n - u - 1) facets.push([rows[u + 1][w], rows[u + 1][w + 1], rows[u][w + 1]]);
      }
  }
  const scale = (high - low) / (peak || 1);
  const level = (p: V): V => [p[0], low + p[1] * scale, p[2]];
  for (const [a, c, d] of facets) top(level(a), level(c), level(d));
  for (let i = 0; i < p.length; i++)
    if (gable[i]) {
      const e = edges[i];
      for (let j = 0; j < n; j++) {
        const a = interpolate(e.a, e.b, j / n),
          c = interpolate(e.a, e.b, (j + 1) / n);
        walls.quad([v(a, low), v(c, low), v(c, low + rise(c) * scale), v(a, low + rise(a) * scale)], trim);
      }
    }
}

const signStyles = [
  { type: 'pharmacy', match: /аптек|pharm|chemist/i, ink: '#f1ffed', bg: '#226a58', label: 'АПТЕКА' },
  {
    type: 'cafe',
    match: /кафе|коф|пекар|cafe|coffee|bake|restaurant|ресторан/i,
    ink: '#ffe8ba',
    bg: '#714239',
    label: 'КАФЕ',
  },
  {
    type: 'boutique',
    match: /бутик|одеж|ателье|boutique|fashion/i,
    ink: '#f6e8d1',
    bg: '#373634',
    label: 'БУТИК',
  },
  { type: 'book', match: /книг|книж|book/i, ink: '#f4e3bd', bg: '#384f68', label: 'КНИГИ' },
  {
    type: 'grocery',
    match: /продукт|маркет|grocery|market/i,
    ink: '#fff1d2',
    bg: '#516344',
    label: 'ПРОДУКТЫ',
  },
  { type: 'other', match: /.*/, ink: '#f3ede1', bg: '#4e5559', label: 'МАГАЗИН' },
];
function signStyle(kind: string) {
  return signStyles.find((s) => s.match.test(kind)) || signStyles[5];
}
interface SignPage {
  ctx: CanvasRenderingContext2D;
  mat: THREE.MeshLambertMaterial;
  used: number;
}
class Signs {
  pages: SignPage[] = [];
  entries = new Map<string, { mat: THREE.Material; uv: UV }>();
  get(store: NonNullable<FacadeBuilding['storefront']>) {
    const style = signStyle(store.kind),
      name = store.name.trim() || style.label,
      key = style.type + '|' + name;
    const known = this.entries.get(key);
    if (known) return known;
    let page = this.pages[this.pages.length - 1];
    if (!page || page.used === 64) {
      const ctx = canvas(1024, 1024),
        map = texture(ctx, false);
      const mat = new THREE.MeshLambertMaterial({
        map,
        emissiveMap: map,
        emissive: 0xffffff,
        emissiveIntensity: 0.28,
      });
      page = { ctx, mat, used: 0 };
      this.pages.push(page);
    }
    const idx = page.used++,
      x = (idx % 4) * 256,
      y = Math.floor(idx / 4) * 64,
      ctx = page.ctx;
    ctx.fillStyle = style.bg;
    ctx.fillRect(x, y, 256, 64);
    ctx.fillStyle = style.ink;
    ctx.fillRect(x + 6, y + 16, 244, 1);
    ctx.fillRect(x + 6, y + 47, 244, 1);
    const serif = style.type === 'cafe' || style.type === 'boutique' || style.type === 'book';
    ctx.font = serif ? '600 30px Georgia, serif' : 'bold 28px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let mid = x + 128,
      max = 236;
    if (style.type === 'pharmacy') {
      ctx.fillRect(x + 12, y + 28, 22, 7);
      ctx.fillRect(x + 20, y + 20, 7, 23);
      mid += 14;
      max -= 30;
    }
    ctx.fillText(name, mid, y + 32, max);
    const entry = {
      mat: page.mat,
      uv: [(x + 2) / 1024, 1 - (y + 50) / 1024, (x + 254) / 1024, 1 - (y + 14) / 1024] as UV,
    };
    page.mat.map!.needsUpdate = true;
    this.entries.set(key, entry);
    return entry;
  }
}

// Display bays are opaque: interiors have local shelving and reflections, with no glass sorting.
function displayMaterial(seed: number) {
  const g = canvas(512, 1024),
    r = noise(seed, 'display');
  for (let row = 0; row < signStyles.length; row++)
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(i * 128, row * 128);
      g.scale(1, 0.5);
      const type = signStyles[row].type;
      function box(c: string, x: number, y: number, w: number, h: number) {
        g.fillStyle = c;
        g.fillRect(x, y, w, h);
      }
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#939a93');
      grad.addColorStop(0.3, '#68665b');
      grad.addColorStop(0.66, '#88765c');
      grad.addColorStop(1, '#464848');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 256);
      if (type === 'cafe') {
        box('#5a4b41', 7, 70, 113, 123);
        box('#b7a283', 14, 78, 43, 59);
        box('#373c36', 77, 80, 30, 46);
        box('#ada68f', 80, 84, 24, 2);
        box('#ada68f', 80, 89, 17, 2);
        box('#433f38', 61, 0, 2, 43);
        g.fillStyle = '#dbb077';
        g.beginPath();
        g.moveTo(48, 55);
        g.lineTo(58, 39);
        g.lineTo(67, 39);
        g.lineTo(78, 55);
        g.fill();
        box('#edcc8f', 49, 55, 28, 3);
        box('#927459', 10, 170, 113, 6);
        box('#51443c', 19, 176, 3, 44);
        box('#51443c', 112, 176, 3, 44);
        for (const x of [25, 79]) {
          box('#d7cfb6', x, 162, 9, 7);
          box('#66745a', x + 18, 148, 5, 17);
          box('#baad86', x + 16, 158, 9, 12);
          box('#443e36', x - 11, 183, 22, 6);
          box('#443e36', x - 12, 166, 3, 47);
          box('#443e36', x + 8, 188, 3, 24);
        }
      } else if (type === 'boutique') {
        box('#b1a089', 15, 58, 98, 152);
        box('#cabcaa', 18, 61, 92, 145);
        const coat = ['#65535a', '#776855', '#827360', '#6c7278'][i];
        g.fillStyle = '#d5bc9b';
        g.beginPath();
        g.ellipse(62, 76, 8, 13, 0, 0, Math.PI * 2);
        g.fill();
        box('#c7a98c', 59, 84, 7, 9);
        g.fillStyle = coat;
        g.beginPath();
        g.moveTo(49, 92);
        g.lineTo(73, 92);
        g.lineTo(84, 131);
        g.lineTo(74, 137);
        g.lineTo(71, 122);
        g.lineTo(76, 166);
        g.lineTo(49, 166);
        g.lineTo(53, 121);
        g.lineTo(48, 137);
        g.lineTo(39, 131);
        g.closePath();
        g.fill();
        box('#514b49', 55, 166, 5, 35);
        box('#514b49', 66, 166, 5, 35);
        box('#695e54', 40, 203, 45, 5);
      } else {
        for (let j = 0; j < 3; j++) {
          const y = 95 + j * 47;
          for (let x = 3; x < 125; x += type === 'book' ? 6 : 10) {
            const h = type === 'book' ? 14 + r() * 16 : 8 + r() * 15;
            const c =
              type === 'pharmacy'
                ? select(['#d0d5c7', '#abbfb3', '#b2c7ca', '#ddd6c2'], r)
                : select(['#afa48f', '#c6bdab', '#967965', '#747d71', '#ac8064', '#888b8c'], r);
            box(c, x, y - h, 4 + r() * 5, h);
            if (type === 'pharmacy') box('#709488', x, y - h + 3, 4, 2);
          }
          box('#484a44', 0, y, 128, 4);
        }
        box('#efe2b5', 13, 12, 101, 3);
      }
      g.fillStyle = '#b9ccce35';
      g.beginPath();
      g.moveTo(0, 10);
      g.lineTo(128, 51);
      g.lineTo(128, 104);
      g.lineTo(0, 58);
      g.fill();
      box('#383f42', 0, 0, 4, 256);
      box('#383f42', 0, 59, 128, 4);
      g.restore();
    }
  const map = texture(g, true);
  return new THREE.MeshLambertMaterial({
    map,
    emissiveMap: map,
    emissive: 0xe3c7a6,
    emissiveIntensity: 0.19,
  });
}
function roofMaterial(seed: number) {
  const g = canvas(256, 256),
    r = noise(seed, 'roofing');
  g.fillStyle = '#ebedea';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8; i++) {
    const x = i * 32,
      y = 32 + Math.floor(r() * 150);
    g.fillStyle = '#bfc2bd';
    g.fillRect(x, 0, 1.3, 256);
    g.fillStyle = '#faf9ef';
    g.fillRect(x + 1.3, 0, 1.2, 256);
    g.fillStyle = '#c9ccc6';
    g.fillRect(x, y, 32, 1);
  }
  for (let i = 0; i < 2800; i++) {
    g.fillStyle = r() < 0.5 ? '#5c5b5712' : '#ffffff65';
    g.fillRect(r() * 256, r() * 256, 1 + r(), 1);
  }
  return new THREE.MeshLambertMaterial({ map: texture(g, true), vertexColors: true });
}

const frame = new THREE.Color('#43494a'),
  glass = new THREE.Color('#708389');
const sill = new THREE.Color('#c7c1b2'),
  metal = new THREE.Color('#858c88');
const lamp = new THREE.Color('#ffe2ab'),
  doorDark = new THREE.Color('#515853');
const shopBase = new THREE.Color('#605e56'),
  plinth = new THREE.Color('#928f87');
function entrance(
  g: Batch,
  lights: Batch,
  e: Side,
  s: number,
  b: FacadeBuilding,
  style: Style,
  store: boolean,
) {
  const broad = store || b.kind === 'school' || b.kind === 'nursery';
  const half = Math.min(broad ? 0.98 : 0.71, e.len / 2);
  const x = Math.max(half, Math.min(e.len - half, s)),
    l = x - half,
    r = x + half;
  const h = Math.min(b.eavesM * 0.77, broad ? 2.54 : 2.28),
    d = store ? 0.12 : 0.065;
  face(g, e, l - 0.09, r + 0.09, 0.015, h + 0.12, d, frame);
  face(g, e, l, r, 0.03, h, d + 0.018, broad ? glass : doorDark);
  if (half > 0.38) {
    face(g, e, l + 0.11, r - 0.11, h * 0.48, h - 0.14, d + 0.026, glass);
    if (broad) {
      face(g, e, l + 0.04, r - 0.04, h * 0.79, h * 0.815, d + 0.034, frame);
      face(g, e, l + 0.03, r - 0.03, 0.06, 0.2, d + 0.033, metal);
    }
    face(g, e, x - 0.026, x + 0.026, 0.06, h, d + 0.036, frame);
    face(g, e, x + 0.105, x + 0.15, h * 0.38, h * 0.56, d + 0.046, sill);
  }
  if (!store && h + 0.3 < b.eavesM && e.len > 2.3) {
    ledge(
      g,
      e,
      Math.max(0, l - 0.32),
      Math.min(e.len, r + 0.32),
      h + 0.13,
      0.13,
      0,
      style === 'panel' ? 0.98 : 0.58,
      metal,
    );
    face(lights, e, x - 0.15, x + 0.15, h + 0.03, h + 0.11, 0.095, lamp);
  }
}
function balcony(g: Batch, e: Side, x: number, y: number, width: number, style: Style, c: THREE.Color) {
  const h = style === 'stone' ? 0.98 : 0.9,
    depth = style === 'panel' ? 0.95 : 0.76;
  const l = x - width / 2,
    r = x + width / 2;
  ledge(g, e, l, r, y, 0.14, 0, depth + 0.06, sill);
  const inner = style === 'modern' || style === 'stone' ? glass : c;
  face(g, e, l, r, y + 0.14, y + h, depth, inner);
  g.quad(
    [at(e, l, y + 0.14, 0), at(e, l, y + 0.14, depth), at(e, l, y + h, depth), at(e, l, y + h, 0)],
    inner,
  );
  g.quad(
    [at(e, r, y + 0.14, depth), at(e, r, y + 0.14, 0), at(e, r, y + h, 0), at(e, r, y + h, depth)],
    inner,
  );
  ledge(g, e, l, r, y + h, 0.055, depth - 0.07, depth + 0.035, frame);
}
function storeFront(
  solid: Batch,
  display: Batch,
  sign: Batch,
  uv: UV,
  e: Side,
  s: number,
  store: NonNullable<FacadeBuilding['storefront']>,
  eaves: number,
) {
  const span = Math.min(e.len - 0.12, Math.max(5.5, Math.min(13, store.name.length * 0.43 + 4.4)));
  if (span < 1.6) return;
  const x = Math.max(span / 2 + 0.06, Math.min(e.len - span / 2 - 0.06, s)),
    l = x - span / 2,
    r = x + span / 2;
  const top = Math.min(eaves - 0.09, 3.55),
    bandH = Math.min(0.82, top * 0.24),
    sillY = 0.28;
  face(solid, e, l, r, 0.025, top, 0.043, shopBase);
  const row = signStyles.indexOf(signStyle(store.kind));
  for (const [a, b] of [
    [l + 0.14, Math.min(s - 1.1, r - 0.14)],
    [Math.max(s + 1.1, l + 0.14), r - 0.14],
  ]) {
    if (b - a < 0.24) continue;
    const panes = Math.max(1, Math.round((b - a) / 1.45));
    face(display, e, a, b, sillY, top - bandH - 0.1, 0.068, white, [
      0,
      1 - (row + 1) / 8 + 0.001,
      panes / 4,
      1 - row / 8 - 0.001,
    ]);
    ledge(solid, e, a, b, sillY - 0.11, 0.11, 0.05, 0.14, sill);
  }
  const boardW = Math.min(span - 0.12, bandH * 7),
    boardH = boardW / 7;
  const midY = top - bandH / 2;
  face(sign, e, x - boardW / 2, x + boardW / 2, midY - boardH / 2, midY + boardH / 2, 0.11, white, uv);
  ledge(solid, e, l, r, top, 0.06, 0.045, 0.2, frame);
}

/** Builds one owned set of materials/textures per city. Dispose it via group.userData.dispose(). */
export function cityFacades(buildings: FacadeBuilding[], seed: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-facades';
  const base = new THREE.MeshLambertMaterial({ vertexColors: true });
  let roofing: THREE.MeshLambertMaterial | undefined;
  const lit = new THREE.MeshBasicMaterial({ vertexColors: true });
  const signAtlas = new Signs(),
    skins = new Map<Style, THREE.MeshLambertMaterial>();
  let displays: THREE.MeshLambertMaterial | undefined;
  const tiles = new Map<string, Map<THREE.Material, Batch>>();
  let foundation = 0;
  function batch(tile: string, material: THREE.Material) {
    let parts = tiles.get(tile);
    if (!parts) {
      parts = new Map();
      tiles.set(tile, parts);
    }
    let part = parts.get(material);
    if (!part) {
      part = new Batch(material);
      parts.set(material, part);
    }
    part.baseM = foundation;
    return part;
  }
  for (const b of buildings) {
    foundation = b.baseM ?? 0;
    if (!Number.isFinite(b.heightM) || !Number.isFinite(b.eavesM) || b.eavesM <= 0) continue;
    const p = clean(b.poly);
    if (p.length < 3) continue;
    const edges = p.map((q, i) => side(q, p[(i + 1) % p.length]));
    const r = noise(seed, b.blockId + '/' + b.id),
      style = skin(b, r);
    const classic = style === 'plaster' || style === 'brick';
    const economy = style === 'modern' && /econom|standard|mass|эконом|стандарт/i.test(b.housingClass || '');
    const tint = new THREE.Color(
      (b.finish && estateTints[b.finish]) || select(economy ? palettes.panel : palettes[style], r),
    );
    const trim = tint.clone().multiplyScalar(classic ? 0.88 : 0.75);
    const tile = Math.floor(p[0].x / 800) + ',' + Math.floor(p[0].z / 800);
    const detailTile = Math.floor(p[0].x / 144) + ',' + Math.floor(p[0].z / 144) + '/detail';
    let material = skins.get(style);
    if (!material) {
      material = wallMaterial(style, seed);
      skins.set(style, material);
    }
    const wall = batch(tile, material),
      solid = batch(detailTile, base);
    const n = Math.max(1, Math.round(b.floors) || 1),
      baseY = Math.min(0.52, b.eavesM * 0.09);
    const floorH = (b.eavesM - baseY) / n;
    const doorEdges = b.doors.map((q) => {
      let best = { i: 0, ...near(q, edges[0]) };
      for (let i = 1; i < edges.length; i++) {
        const hit = near(q, edges[i]);
        if (hit.d < best.d) best = { i, ...hit };
      }
      return best;
    });
    const major = edges.reduce((imax, e, i) => (e.len > edges[imax].len ? i : imax), 0);
    const entry = b.storefront?.entrance;
    const shopIndex = entry ? b.doors.findIndex((d) => Math.hypot(d.x - entry.x, d.z - entry.z) < 0.02) : 0;
    const shopDoor = doorEdges[shopIndex] || doorEdges[0] || { i: major, s: edges[major].len * 0.5 };
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i],
        targetBay = classic
          ? 3.1
          : style === 'school'
            ? 3.8
            : style === 'stone'
              ? 3.45
              : economy
                ? 3.0
                : 3.24;
      const bays = Math.max(1, Math.round(e.len / targetBay)),
        pitch = e.len / bays;
      const u = Math.floor(r() * 4) / 4,
        v = Math.floor(r() * 4) / 4;
      face(batch(tile, base), e, 0, e.len, -2.5, baseY, 0, plinth);
      if (e.len < 1.8) face(batch(tile, base), e, 0, e.len, baseY, b.eavesM, 0, trim);
      else face(wall, e, 0, e.len, baseY, b.eavesM, 0, tint, [u, v, u + bays / 4, v + n / 4]);
      if (e.len > 2 && classic) {
        ledge(solid, e, 0, e.len, b.eavesM - 0.21, 0.16, 0, 0.18, trim);
        if (n > 1) ledge(solid, e, 0, e.len, baseY + floorH - 0.06, 0.12, 0, 0.085, trim);
      }
      if (classic && e.len >= 14 && e.len > 0.72 * edges[major].len) {
        const pipe = Math.max(0.35, Math.min(pitch * 0.12, 0.66));
        ledge(solid, e, pipe, pipe + 0.1, 0.28, b.eavesM - 0.52, 0.01, 0.11, metal);
      }
      const shaftBays = new Set<number>();
      if (style === 'panel' && n >= 4 && bays >= 4)
        for (const door of doorEdges)
          if (door.i === i) {
            const col = Math.min(bays - 1, Math.floor(door.s / pitch));
            if (shaftBays.has(col)) continue;
            shaftBays.add(col);
            const x = (col + 0.5) * pitch;
            face(solid, e, col * pitch, (col + 1) * pitch, baseY, b.eavesM, 0.026, trim);
            for (let j = 1; j < n; j++) {
              const y = baseY + (j - 0.12) * floorH;
              face(solid, e, x - 0.63, x + 0.63, y, y + 0.88, 0.043, frame);
              face(solid, e, x - 0.55, x + 0.55, y + 0.07, y + 0.8, 0.054, glass);
              face(solid, e, x - 0.025, x + 0.025, y + 0.07, y + 0.8, 0.062, metal);
              face(solid, e, col * pitch, (col + 1) * pitch, y + 0.96, y + 1.0, 0.04, plinth);
            }
          }
      if (!classic && style !== 'school' && n >= 3 && e.len >= 14 && e.len > 0.62 * edges[major].len) {
        const stacks = Math.min(economy ? 2 : 3, Math.max(1, Math.floor(bays / 5)));
        const step = n > 13 ? 2 : 1,
          phase = Math.floor(r() * 2);
        for (let col = 0; col < stacks; col++) {
          const bay = Math.min(bays - 1, Math.floor(((col + 0.5) * bays) / stacks));
          if (shaftBays.has(bay)) continue;
          for (let j = 1 + (step === 2 ? phase : 0); j < n; j += step) {
            balcony(
              solid,
              e,
              (bay + 0.5) * pitch,
              baseY + j * floorH + 0.02,
              Math.min(2.9, pitch * 0.87),
              style,
              trim,
            );
          }
        }
      }
      const store = b.storefront;
      if (store && shopDoor.i === i) {
        displays ??= displayMaterial(seed);
        const entry = signAtlas.get(store);
        storeFront(
          solid,
          batch(tile, displays),
          batch(detailTile, entry.mat),
          entry.uv,
          e,
          shopDoor.s,
          store,
          b.eavesM,
        );
      }
      for (const door of doorEdges)
        if (door.i === i)
          entrance(solid, batch(detailTile, lit), e, door.s, b, style, !!store && door === shopDoor);
      if (store && !doorEdges.length && shopDoor.i === i)
        entrance(solid, batch(detailTile, lit), e, shopDoor.s, b, style, true);
    }
    const roofColor = new THREE.Color(
      select(
        b.roof === 'flat'
          ? ['#737775', '#858580', '#777e7a']
          : classic
            ? ['#6d7773', '#76817d', '#785e54', '#686e70']
            : ['#747b7c', '#6d7274'],
        r,
      ),
    );
    if (!roofing) {
      roofing = roofMaterial(seed);
      roofing.name = 'city-roof';
    }
    roof(batch(tile, roofing), batch(tile, base), p, edges, b, roofColor, trim);
  }
  const materials = new Set<THREE.Material>([base, lit]);
  for (const [tile, parts] of tiles)
    for (const [mat, part] of parts) {
      part.finish(group, tile);
      materials.add(mat);
    }
  tiles.clear();
  group.userData.dispose = () => {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    const maps = new Set<THREE.Texture>();
    for (const m of materials) {
      if (m instanceof THREE.MeshLambertMaterial) {
        if (m.map) maps.add(m.map);
        if (m.emissiveMap) maps.add(m.emissiveMap);
      }
      m.dispose();
    }
    maps.forEach((t) => t.dispose());
    group.clear();
  };
  return group;
}
