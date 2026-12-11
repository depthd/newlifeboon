import { clearPorchWall, porchDepth, type EntranceSpace, type PorchWall } from './residential-entrances.ts';
import type { KirovPorch } from './kirov-yard.ts';
import { brightShop } from './night-light.ts';
import * as THREE from 'three';
import type { Entrance } from './buildings-detail.ts';
import type { EstateSection } from './estate.ts';
import type { CityAddress } from './addresses.ts';
import { addressMountHeightM, housePlate, streetPlate } from './address-plates.ts';
import { cross, sidewalkWidth, type Block, type Building as PlannedBuilding } from './geometry.ts';

// Moscow visual references (street photographs, not texture assets):
// Pyatnitskaya 8, sign band and masonry piers: https://www.mos.ru/upload/content/files/pyatnitskaya_u.pdf#page=120
// P-44 ends and loggias: https://www.mos.ru/upload/documents/files/5717/Aktualizatsiya_Alboma_koloristiki_MKA_itog.pdf#page=69
// ZILART street-level glazing and perpendicular sign: https://rrg.ru/docs/RRG_presentation.pdf#page=4
type P = { readonly x: number; readonly z: number };
interface Building {
  id: string;
  kind: string;
  poly: readonly P[];
  floors: number;
  doors: readonly P[];
}
export type FacadeBuilding = Building & {
  surveyHeight?: PlannedBuilding['surveyHeight'];
  era: string;
  roof: string;
  eavesM: number;
  heightM: number;
  blockId: number;
  baseM?: number;
  housingClass?: string;
  estate?: unknown;
  finish?: string;
  oldBrick?: boolean;
  residentialPanel?: boolean;
  yardPorches?: readonly KirovPorch[];
  entranceSpace?: readonly (EntranceSpace | undefined)[];
  groundFloorHeight?: number;
  sections?: readonly EstateSection[];
  parentId?: string;
  partyNeighbour?: string;
  entrances?: readonly Entrance[];
  streetBlock?: Pick<Block, 'poly' | 'widths'>;
  addressPlaque?: CityAddress['plaque'];
  storefront?: { name: string; kind: string; entrance?: P };
};

type Style = 'plaster' | 'brick' | 'panel' | 'modern' | 'stone' | 'school' | 'block' | 'timber' | 'steel' | 'concrete';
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
  if (b.surveyHeight?.wallMaterial) return b.surveyHeight.wallMaterial;
  if (b.yardPorches) return 'panel';
  if (b.kind === 'nursery' || b.kind === 'school') return 'school';
  if (b.kind === 'service') return 'brick';
  if (b.estate || b.era === 'post1991') {
    return /business|premium|elite|deluxe|прем|элит|бизнес/i.test(b.housingClass || '') ? 'stone' : 'modern';
  }
  if (b.era === 'pre1917' || b.era === '1917-1955') return r() < 0.28 ? 'brick' : 'plaster';
  return b.id.startsWith('minties-') ? 'plaster' : 'panel';
}
const palettes: Record<Style, string[]> = {
  plaster: ['#ffedcb', '#e9c5af', '#d2deca', '#e9dac7', '#e3dcd4'],
  brick: ['#e7b6a2', '#f6d2b6', '#d2b8a4'],
  panel: ['#e0dfd8', '#e9dfd0', '#ddded9', '#d9d4c8'],
  modern: ['#f1e0cd', '#dddeda', '#d2c3ad', '#e9dacc'],
  stone: ['#eedcc1', '#e4dfd4', '#d3c4b8'],
  school: ['#f2dfc9', '#f1ded6', '#dddfcc'],
  block: ['#dbd6c6','#c8c0ab','#dbd7c9'],
  concrete: ['#c5c6c0','#d3cfc6','#c9c7bc'],
  timber: ['#a79378','#baa78d','#a59781'],
  steel: ['#abb3b2','#b3bab8','#a7afa8'],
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
function wallMaterial(style: Style, seed: number, cladBrick: boolean, oldBrick = false, residentialPanel = false, recentMasonry = false) {
  const g = canvas(512, 512),
    light = canvas(512, 512),
    r = noise(seed, style);
  const classic = !recentMasonry && (style === 'plaster' || style === 'brick');
  const modern = recentMasonry || style === 'modern' || style === 'stone';
  type Rect = [number, number, number, number];
  const windows: { pane: Rect; bars: Rect[] }[] = [];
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
    block: '#c4bfb0', concrete: '#b7b9b4', timber: '#b19779', steel: '#acb5b4',
  };
  fill(oldBrick ? '#c1ae92' : base[style], 0, 0, 512, 512);
  light.fillStyle = '#000';
  light.fillRect(0, 0, 512, 512);
  if (style === 'brick' || style === 'school' || cladBrick || oldBrick) {
    for (let row = 0; row < 128; row++) {
      fill(cladBrick ? '#eee5d472' : '#e2c9b342', 0, row * 4, 512, 1);
      for (let x = ((row % 2) - 2) * 5; x < 512; x += 10) {
        fill(r() < 0.5 ? '#391d1114' : '#ffebcd18', x, row * 4 + 1, 9, 3);
        fill('#d7ba9f55', x, row * 4, 1, 4);
      }
    }
  }
  if (style === 'block') {
    for (let y = 0; y < 512; y += 13) {
      fill('#71695644', 0, y, 512, 1);
      for (let x = y % 26 ? 0 : 14; x < 512; x += 28) fill('#71695644', x, y, 1, 13);
    }
  } else if (style === 'timber') {
    for (let y = 0; y < 512; y += 7) {
      fill('#65564470', 0, y, 512, 1);
      fill('#dfcaaa44', 0, y + 1, 512, 1);
    }
  } else if (style === 'steel') {
    for (let x = 0; x < 512; x += 5) {
      fill('#53626c44', x, 0, 1, 512);
      fill('#d4dfdc66', x + 1, 0, 1, 512);
    }
  }
  for (let i = 0; i < 2600; i++)
    fill(r() < 0.5 ? '#221a1410' : '#fffcf316', r() * 512, r() * 512, 1 + r() * 2, 1);
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 4; i++) {
      const x = i * 128,
        y = j * 128;
      if (residentialPanel) {
        fill(select(['#b9b6aa','#c5c1b4','#bdbdb5','#cecabd','#c3c4b9'],r),x,y,128,128);
        // Exposed aggregate varies below the repainted joints and the drip edge.
        for (let k=0;k<430;k++) {
          fill(r()<0.5?'#665c4d28':'#f6eddc40',x+r()*127,y+r()*127,0.8+r()*1.7,0.8+r()*1.5);
        }
        const shade=g.createLinearGradient(0,y,0,y+34);
        shade.addColorStop(0,'#4d493c34'); shade.addColorStop(1,'#4d493c00');
        g.fillStyle=shade; g.fillRect(x,y,128,34);
      }
      if ((style === 'panel' && !oldBrick) || style === 'modern' || style === 'stone') {
        if (i % 3 === 1 && modern && !cladBrick) fill(style === 'stone' ? '#afa798' : '#979695', x + 1, y, 127, 128);
        fill('#635e5888', x, y, 2, 128);
        fill('#f4f2dc88', x + 2, y, 1, 128);
        fill('#645f5688', x, y, 128, 2);
        if (style === 'stone' && !cladBrick) fill('#766f6244', x, y + 64, 128, 1);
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
        // The middle storeys carry hood moulds, aligned with the vertical bay.
        // On exposed brick the head is a shallow soldier course.
        if (style === 'plaster' && j % 2 === 1) {
          g.fillStyle = '#d7c8b3';
          g.beginPath();
          g.moveTo(a - 9, b - 9); g.lineTo(a + w / 2, b - 20); g.lineTo(a + w + 9, b - 9);
          g.fill();
          fill('#f1e4ce', a - 9, b - 10, w + 18, 3);
        } else if (style === 'brick') {
          for (let k = -3; k < w + 4; k += 5) fill('#956a58', a + k, b - 13, 4, 6);
        }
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
      if (residentialPanel) {
        const shadow=g.createLinearGradient(0,gy,0,gy+gh);
        shadow.addColorStop(0,'#232a2f9c'); shadow.addColorStop(.3,'#33414155');
        shadow.addColorStop(1,'#6e746d00'); g.fillStyle=shadow; g.fillRect(gx,gy,gw,gh);
        const curtainWidth=gw*(.15+.22*r());
        const cloth=select(['#dbd6cbb0','#b1b8b2ad','#bcaaa5b8','#d1c5a5a8'],r);
        for(const [left,width] of [[gx,curtainWidth],[gx+gw-curtainWidth*.6,curtainWidth*.6]]) {
          fill(cloth,left,gy,width,gh);
          for(let offset=2;offset<width;offset+=4)fill('#655d572b',left+offset,gy,1.3,gh);
        }
        // Discoloured runoff starts at the sill corners and fades down the concrete.
        for(const sx of [gx-1,gx+gw-1]) {
          const top=b+h+4,run=6+14*r(),stain=g.createLinearGradient(0,top,0,top+run);
          stain.addColorStop(0,'#675d4e52'); stain.addColorStop(1,'#675d4e00');
          g.fillStyle=stain;g.fillRect(sx,top,1.5+r()*1.8,run);
        }
      }
      light.fillStyle = lit ? select(['#c7925c', '#b28257', '#dcc79b'], r) : '#000';
      light.fillRect(gx, gy, gw, gh);
      if (r() < 0.56) {
        const curtain = 0.13 + 0.21 * r();
        fill(lit ? '#dfccaba0' : '#d8d1c26b', gx, gy, gw * curtain, gh);
        fill('#cbc2af55', gx + gw * (1 - curtain / 2), gy, (gw * curtain) / 2, gh);
      }
      if (r() < 0.31) fill('#d8d4c7a6', gx, gy, gw, gh * (0.15 + 0.26 * r()));
      const frame = modern ? '#4b5051' : classic ? '#e2ddd0' : '#ccd0c9';
      const bars: Rect[] = [];
      windows.push({ pane: [gx - x, gy - y, gw, gh], bars });
      const bar = (bx: number, by: number, bw: number, bh: number) => {
        bars.push([bx - x, by - y, bw, bh]);
        fill(frame, bx, by, bw, bh);
        light.fillStyle = '#070706';
        light.fillRect(bx, by, bw, bh);
      };
      bar(a + w * (modern ? 0.37 : 0.5) - 1, b, 2, h);
      if (residentialPanel && (i+j)%3!==0) bar(a, b+h*.28, w*.5, 2);
      if (classic || style === 'school' || modern) bar(a, b + h * (classic ? 0.33 : 0.7), w, 2);
      if (style === 'school') bar(a + w * 0.76, b, 2, h);
      fill(classic ? '#f0e2c9' : '#cbd0cc', a - 4, b + h, w + 8, 3);
      fill('#3f393b59', a - 3, b + h + 3, w + 6, 3);
    }
  const material = new THREE.MeshLambertMaterial({
    map: texture(g, true),
    emissiveMap: texture(light, true),
    emissive: 0xffffff,
    emissiveIntensity: 0.6,
    vertexColors: true,
  });
  const dayMap = material.emissiveMap;
  let nightMap: THREE.CanvasTexture | undefined;
  function residentialWindows() {
    // Sixteen by sixteen rooms versus four by four facade bays. Each room still fits the
    // drawn opening and mullions, with a different switch, curtain and colour temperature.
    const ctx = canvas(512, 512), random = noise(seed, 'night/' + style);
    ctx.scale(0.25, 0.25);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 2048, 2048);
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      if (random() > (style === 'school' ? 0.025 : 0.23)) continue;
      const { pane: [x,y,w,h], bars } = windows[(j % 4) * 4 + i % 4];
      ctx.save();
      ctx.translate(i * 128, j * 128);
      ctx.fillStyle = select(['#dbb886','#b79975','#e7d6ac','#a8bbc2','#86725d'], random);
      ctx.fillRect(x,y,w,h);
      ctx.fillStyle = 'rgba(32,26,23,.5)';
      ctx.fillRect(x,y,w * (0.12 + random() * 0.39),h);
      ctx.fillStyle = '#050504';
      for (const rect of bars) ctx.fillRect(...rect);
      ctx.restore();
    }
    const map = texture(ctx, true);
    map.repeat.setScalar(0.25);
    return map;
  }
  material.userData.setNight = (on: boolean) => {
    material.emissiveMap = on ? (nightMap ??= residentialWindows()) : dayMap;
    material.emissiveIntensity = on ? 0.75 : 0.6;
  };
  material.addEventListener('dispose', () => { nightMap?.dispose(); dayMap?.dispose(); });
  return material;
}

class Batch {
  pos: number[] = [];
  rgb: number[] = [];
  uv: number[] = [];
  ix: number[] = [];
  material: THREE.Material;
  baseM = 0;
  roofBasis?: Side;
  readonly plainUV: UV;
  constructor(material: THREE.Material, plainUV: UV = [0, 0, 1, 1]) {
    this.material = material;
    this.plainUV = plainUV;
  }
  vertex(v: V, c: THREE.Color, u = 0, t = 0) {
    this.pos.push(v[0], v[1] + this.baseM, v[2]);
    this.rgb.push(c.r, c.g, c.b);
    this.uv.push(u, t);
  }
  quad(v: Face, c: THREE.Color, [u0, v0, u1, v1]: UV = this.plainUV) {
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
  level?: number; // local datum for a level portal
  portalStart?: number;
  portalEnd?: number;
}
function side(a: P, b: P): Side {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return { a, b, len, dx: (b.x - a.x) / len, dz: (b.z - a.z) / len };
}
function at(e: Side, s: number, y: number, d = 0): V {
  return [e.a.x + e.dx * s - e.dz * d, y + (e.level ?? 0), e.a.z + e.dz * s + e.dx * d];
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

// Sections and adjoining street houses share the wall below the neighbour's roof.
function partyRoof(e: Side, sections: readonly { poly: readonly P[]; height: number }[] | undefined, poly: readonly P[]) {
  for (const section of sections ?? []) {
    if (section.poly === poly) continue;
    const ring = section.poly;
    const outside = ring.some(p => (p.z - e.a.z) * e.dx - (p.x - e.a.x) * e.dz > 0.02);
    if (!outside) continue;
    if (ring.some((a, i) => {
      const b = ring[(i + 1) % ring.length];
      return (distance(a, e.a) < 0.02 && distance(b, e.b) < 0.02) ||
        (distance(a, e.b) < 0.02 && distance(b, e.a) < 0.02);
    })) return section.height;
  }
  return 0;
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
  adjoining: number[],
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
    for (const [i, s] of edges.entries()) {
      if (adjoining[i] >= high - 0.01) continue;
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
    match: /продукт|grocery/i,
    ink: '#fff1d2',
    bg: '#516344',
    label: 'ПРОДУКТЫ',
  },
  { type: 'pickup', match: /pickup/i, ink: '#f6edff', bg: '#615579', label: 'ВЫДАЧА' },
  { type: 'service', match: /atelier|salon/i, ink: '#f8ead9', bg: '#536464', label: 'МАСТЕРСКАЯ' },
  { type: 'mall', match: /market/i, ink: '#fff2d6', bg: '#4d5366', label: 'ТОРГОВЫЙ ЦЕНТР' },
  { type: 'other', match: /.*/, ink: '#f3ede1', bg: '#4e5559', label: 'МАГАЗИН' },
];
function signStyle(kind: string) {
  return signStyles.find((s) => s.match.test(kind))!;
}
interface SignPage {
  ctx: CanvasRenderingContext2D;
  mat: THREE.MeshLambertMaterial;
  used: number;
}
class Signs {
  pages: SignPage[] = [];
  entries = new Map<string, { mat: THREE.Material; uv: UV; blade: UV }>();
  get(store: NonNullable<FacadeBuilding['storefront']>, classic: boolean) {
    const style = signStyle(store.kind),
      name = store.name.trim() || style.label,
      key = style.type + '|' + name + '|' + classic;
    const known = this.entries.get(key);
    if (known) return known;
    let page = this.pages[this.pages.length - 1];
    if (!page || page.used === 32) {
      const ctx = canvas(1024, 1024),
        map = texture(ctx, false);
      const mat = new THREE.MeshLambertMaterial({
        map,
        emissiveMap: map,
        emissive: 0xffffff,
        emissiveIntensity: 0.28,
        alphaTest: 0.36,
      });
      mat.name = 'city-shop-signs';
      page = { ctx, mat, used: 0 };
      this.pages.push(page);
    }
    const idx = page.used++,
      x = (idx % 4) * 256,
      y = Math.floor(idx / 4) * 128,
      ctx = page.ctx;
    if (!classic) {
      ctx.fillStyle = style.bg;
      ctx.fillRect(x, y, 256, 64);
    }
    // Individual letters on the historic frieze. The same cutout atlas holds
    // both sides of the perpendicular sign, so it remains legible along the street.
    ctx.fillStyle = classic ? style.bg : style.ink;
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
    ctx.fillStyle = style.bg;
    ctx.fillRect(x, y + 64, 64, 64);
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 5, y + 69, 54, 54);
    ctx.fillStyle = style.ink;
    ctx.font = 'bold 37px Georgia, serif';
    ctx.fillText(style.type === 'pharmacy' ? '+' : name.charAt(0).toUpperCase(), x + 32, y + 97, 44);
    const entry = {
      mat: page.mat,
      blade: [(x + 1) / 1024, 1 - (y + 127) / 1024, (x + 63) / 1024, 1 - (y + 65) / 1024] as UV,
      uv: [(x + 2) / 1024, 1 - (y + 50) / 1024, (x + 254) / 1024, 1 - (y + 14) / 1024] as UV,
    };
    page.mat.map!.needsUpdate = true;
    this.entries.set(key, entry);
    return entry;
  }
}

// Display bays are opaque: interiors have local shelving and reflections, with no glass sorting.
function displayMaterial(seed: number) {
  const g = canvas(512, signStyles.length * 128),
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
      if (type === 'cafe' && (i === 0 || i === 3)) {
        // Counter and seating share one lease. A run of four panes should not
        // suggest four identical rooms, each with its own coffee machine.
        box('#685449', 5, 65, 117, 129);
        box('#473c34', 19, 84, 89, 5);
        for (let k = 0; k < 5; k++) {
          const left = 20 + k * 17;
          box('#b79a71', left, 66, 10, 17);
          box('#d7ba89', left + 2, 70, 6, 4);
        }
        box('#413e37', 0, 157, 125, 9);
        box('#a88460', 4, 166, 115, 49);
        if (i === 0) {
          box('#363d3f', 22, 126, 50, 29);
          box('#b2a898', 26, 132, 41, 5);
          box('#d5c7ac', 38, 143, 9, 9);
          box('#b6a48b', 84, 140, 11, 17);
        } else {
          box('#b8c0b780', 13, 118, 94, 37);
          for (let k = 0; k < 5; k++) {
            g.fillStyle = '#d1a063';
            g.beginPath(); g.ellipse(26 + k * 16, 144, 7, 4, -0.22, 0, Math.PI * 2); g.fill();
          }
        }
      } else if (type === 'cafe') {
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
      } else if (type === 'mall') {
        // See into a gallery with lit tenant portals across the aisle.
        box('#484c52', 0, 61, 128, 119);
        for (const x of [3, 67]) {
          box('#bca68d', x, 82, 57, 78);
          box('#696f75', x + 3, 99, 51, 61);
          box(i % 2 ? '#887260' : '#5d746e', x, 83, 57, 14);
          box('#e9d8b7', x + 12, 88, 32, 3);
          box('#aa9582', x + 28, 99, 3, 61);
        }
        box('#dac9a6', 0, 54, 128, 3);
        box('#aea091', 0, 169, 128, 19);
      } else if (type === 'pickup') {
        box('#d3ccd2', 4, 40, 120, 157);
        for (let j = 0; j < 3; j++) for (let k = 0; k < 4; k++) {
          box('#746980', 8 + k * 28, 48 + j * 47, 26, 44);
          box('#d4cbd2', 28 + k * 28, 67 + j * 47, 3, 5);
        }
        box('#807985', 12, 176, 67, 39);
      } else if (type === 'service') {
        box('#bab4a4', 9, 36, 110, 142);
        box('#6a7679', 18, 49, 42, 87);
        box('#a2b3b0', 20, 51, 38, 81);
        box('#72685d', 9, 145, 110, 8);
        box('#504b46', 19, 152, 5, 65);
        box('#504b46', 107, 152, 5, 65);
        box('#5a554c', 72, 131, 31, 13);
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
    name: 'city-shop-windows',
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

// Joinery, vestibules and their finishes share one city texture. The vestibule image spans the complete
// glazed opening, including sidelights, so mullions do not repeat the room.
// Give solid details a nonzero UV footprint inside the white swatch.
// llvmpipe's anisotropic sampler can return black for collapsed UVs.
const detailWhiteUV: UV = [206 / 512, 1 - 538 / 768, 210 / 512, 1 - 534 / 768];
const plaqueCell = (digit: number) => [112 + (digit % 4) * 32, 574 + Math.floor(digit / 4) * 34];
const keypadUV: UV = [124 / 512, 1 - 565 / 768, 157 / 512, 1 - 517 / 768];
const noticeUV: UV = [121 / 512, 1 - 759 / 768, 238 / 512, 1 - 681 / 768];
function entranceMaterial(seed: number) {
  const g = canvas(512, 768), rand = noise(seed, 'entrance joinery');
  function box(color: string, x: number, y: number, w: number, h: number) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }
  function polygon(color: string, points: [number, number][]) {
    g.fillStyle = color;
    g.beginPath();
    for (const [i, [x, y]] of points.entries()) {
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
  }
  box('#a7794f', 0, 0, 256, 256);
  for (let i = 0; i < 980; i++)
    box(i % 3 ? '#553b2a25' : '#f8d19438', rand() * 256, rand() * 256, 0.7 + rand(), 8 + rand() * 68);
  for (const x of [10, 70, 136, 196]) {
    for (const [y, h] of [[11, 140], [165, 79]]) {
      box('#66472f', x, y, 50, h);
      box('#cb9a66', x + 3, y + 3, 45, h - 5);
      box('#725136', x + 5, y + 5, 40, h - 10);
      box('#a67850', x + 9, y + 9, 33, h - 18);
    }
  }
  box('#43362c', 127, 0, 3, 256);
  // Painted steel, a narrow wired-glass inspection pane and a kick plate.
  g.save();
  g.translate(256, 0);
  box('#a4aaa7', 0, 0, 256, 256);
  box('#787f7e', 7, 5, 242, 247);
  box('#a7aeab', 11, 8, 234, 239);
  for (let i = 0; i < 1450; i++)
    box(i % 4 ? '#f2eee024' : '#39484b1e', 12 + rand() * 231, 10 + rand() * 229, 1 + rand() * 2, 1);
  box('#5a6668', 22, 24, 53, 105);
  box('#a5b6b7', 26, 28, 45, 98);
  for (let x = 30; x < 71; x += 8) box('#788886', x, 28, 1, 98);
  for (let y = 33; y < 126; y += 6) box('#82908d', 26, y, 45, 1);
  box('#737e7b', 14, 218, 228, 27);
  for (const x of [22, 233]) for (const y of [222, 241]) box('#c9cdca', x, y, 2, 2);
  g.restore();
  for (const rich of [false, true]) {
    g.save();
    g.translate(rich ? 256 : 0, 256);
    box(rich ? '#aa997c' : '#96a4a0', 0, 0, 256, 256);
    polygon(rich ? '#ece0bd' : '#c9d1c6', [[0, 0], [256, 0], [196, 58], [50, 58]]);
    polygon(rich ? '#72695a' : '#627071', [[0, 0], [50, 58], [50, 175], [0, 256]]);
    polygon(rich ? '#cabc9d' : '#acb9b8', [[256, 0], [196, 58], [196, 175], [256, 256]]);
    polygon(rich ? '#bcb09a' : '#9aa5a4', [[0, 256], [50, 175], [196, 175], [256, 256]]);
    for (const y of [185, 204, 233]) box('#716e653e', 0, y, 256, 1.5);
    for (const x of [43, 210]) polygon('#f9efcc', [[x, 5], [x + 5, 5], [x * .66 + 44, 49], [x * .66 + 41, 49]]);
    box('#475456', 90, 75, 58, 100);
    box('#bbcaca', 94, 79, 50, 91);
    box('#889e8d', 94, 129, 50, 32);
    box('#c6c7ae', 94, 155, 50, 13);
    box('#4f5956', 117, 79, 3, 91);
    if (rich) {
      for (let x = 154; x < 195; x += 5) box('#746446', x, 59, 2, 115);
      box('#8a7760', 13, 144, 48, 36);
      box('#e3d6ba', 11, 140, 50, 5);
    } else {
      for (let j = 0; j < 5; j++) for (let k = 0; k < 4; k++)
        box('#d7dcce', 53 + k * 8, 99 + j * 7, 7, 6);
    }
    polygon('#b5d7e325', [[9, 0], [46, 0], [128, 256], [106, 256]]);
    g.restore();
  }
  // Glazed ceramic facing still survives around Moscow's replacement steel doors.
  box('#a3b2ac', 0, 512, 256, 256);
  const tiles = ['#779da0', '#719597', '#829e9d', '#88a4a0'];
  for (let y = 0; y < 256; y += 16) for (let x = 0; x < 256; x += 16)
    box(select(tiles, rand), x + 1, 513 + y, 15, 15);
  g.save();
  g.translate(256, 512);
  const sky = g.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#acc1c5');
  sky.addColorStop(0.58, '#788c91');
  sky.addColorStop(1, '#505b5b');
  g.fillStyle = sky;
  g.fillRect(0, 0, 256, 256);
  polygon('#e4edea35', [[15, 0], [52, 0], [122, 256], [100, 256]]);
  polygon('#c7d7ce2e', [[151, 0], [161, 0], [221, 256], [210, 256]]);
  g.restore();
  // The concrete-porch cheeks use only the left of the ceramic swatch.
  g.font = 'bold 25px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let digit = 0; digit < 10; digit++) {
    const [x, y] = plaqueCell(digit);
    box('#354c5c', x, y, 32, 34);
    g.fillStyle = '#fff6e2';
    g.fillText(String(digit), x + 16, y + 18);
  }
  // Brushed intercom face. The display, key reader and buttons fit one 13 cm unit.
  box('#9caaa8', 123, 516, 36, 51);
  box('#3c4647', 128, 521, 24, 9);
  box('#91c7a8', 132, 524, 12, 3);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++)
    box('#394343', 129 + i * 6, 534 + j * 5, 4, 3);
  box('#444e50', 135, 556, 10, 5);
  // The spare swatch below the address digits is a glazed residents' notice board.
  box('#575c56', 120, 680, 120, 80);
  box('#acac9a', 123, 683, 114, 74);
  box('#35515d', 124, 684, 112, 14);
  g.font = 'bold 9px sans-serif';
  g.fillStyle = '#ede9d9';
  g.fillText('ОБЪЯВЛЕНИЯ', 180, 691);
  for (const [x, y, w, h] of [[128, 703, 26, 40], [158, 701, 29, 46], [193, 704, 17, 26], [213, 702, 19, 34]]) {
    box('#eeeadd', x, y, w, h);
    box('#646c69', x + 3, y + 4, w - 6, 2);
    for (let row = 10; row < h - 4; row += 4) box('#90918a', x + 3, y + row, w - 7 - (row % 3), 1);
  }
  // Solid details sample the interior of this white, non-emitting swatch.
  // Reserve it in the unused part of the ceramic swatch, beyond the widest cheek.
  const emission = canvas(512, 768);
  emission.drawImage(g.canvas, 0, 0);
  emission.fillStyle = '#000';
  emission.fillRect(200, 528, 16, 16);
  box('#fff', 200, 528, 16, 16);
  const mat = new THREE.MeshLambertMaterial({ map: texture(g, false), vertexColors: true, emissive: 0xffffff,
    emissiveMap: texture(emission, false), emissiveIntensity: 0.17 });
  mat.name = 'city-entrance-panels';
  return mat;
}
function entranceUV(column: number, row: number): UV {
  return [(column * 256 + 1) / 512, 1 - (row * 256 + 255) / 768,
    (column * 256 + 255) / 512, 1 - (row * 256 + 1) / 768];
}

const frame = new THREE.Color('#43494a'),
  glass = new THREE.Color('#708389');
const sill = new THREE.Color('#c7c1b2'),
  metal = new THREE.Color('#858c88');
const lamp = new THREE.Color('#ffe2ab'),
  doorDark = new THREE.Color('#515853');
const timber = new THREE.Color('#56453b');
const shopBase = new THREE.Color('#605e56'),
  plinth = new THREE.Color('#928f87');
export type FacadeGround = (x: number, z: number) => number;
const thresholdDepth = 0.34;
const apronDepth = 0.72;
const thresholdLip = 0.015;

// Survey the whole small landing so the uphill jamb and the front lip clear the
// pavement. A horizontal threshold may sit a few centimetres higher at the other jamb.
export function facadeThreshold(surface: FacadeGround, at: P, outward: P, halfWidth: number) {
  let high = surface(at.x, at.z), low = high;
  for (const d of [0, thresholdDepth]) for (const s of [-halfWidth, 0, halfWidth]) {
    const y = surface(at.x + outward.x * d + outward.z * s, at.z + outward.z * d - outward.x * s);
    high = Math.max(high, y);
    low = Math.min(low, y);
  }
  return { top: high + thresholdLip, bottom: low - 0.06 };
}

interface PlinthRun { lo: number; hi: number; bottom: number; cap: number }
interface WindowBay { lo: number; hi: number; stair?: FacadeDoor }
type EdgeGround = (e: Side, s: number) => number;

function streetWall(e: Side, block: NonNullable<FacadeBuilding['streetBlock']>) {
  return block.poly.some((a, i) => {
    const b = block.poly[(i + 1) % block.poly.length];
    const along = side(a, b);
    if (e.dx * along.dx + e.dz * along.dz > -0.97) return false;
    const back = block.widths[i] + sidewalkWidth(block.widths[i]);
    return [e.a, e.b].every(p => {
      const setback = cross(a, b, p) / along.len - back;
      const station = (p.x - a.x) * along.dx + (p.z - a.z) * along.dz;
      return setback >= -0.15 && setback <= 4.2 && station >= 0 && station <= along.len;
    });
  });
}

// Reuse a layout along the full height. Subdivide only between real stair axes,
// then distribute widths in each run without accumulating an end-bay remainder.
function windowBays(e: Side, target: number, rhythm: readonly number[], stairs: FacadeDoor[]): WindowBay[] {
  const bays: WindowBay[] = [];
  function run(lo: number, hi: number) {
    const count = Math.max(1, Math.round((hi - lo) / target));
    const weights = Array.from({ length: count }, (_, i) => rhythm[i % rhythm.length]);
    const unit = (hi - lo) / weights.reduce((sum, w) => sum + w, 0);
    for (let i = 0; i < count; i++) {
      const end = i === count - 1 ? hi : lo + weights[i] * unit;
      bays.push({ lo, hi: end });
      lo = end;
    }
  }
  let start = 0;
  for (const stair of [...stairs].sort((a, b) => a.s - b.s)) {
    const half = 0.92, lo = stair.s - half, hi = stair.s + half;
    if (lo < start + 1.3 || hi > e.len - 1.3) continue;
    run(start, lo);
    bays.push({ lo, hi, stair });
    start = hi;
  }
  run(start, e.len);
  return bays;
}

// Each bay samples the actual ground. Merge adjacent bays with the same cap:
// the top edge steps in masonry courses, while the buried skirt closes the shell.
function steppedPlinth(e: Side, bays: WindowBay[], baseY: number, grade?: EdgeGround): PlinthRun[] {
  if (!grade) return [{ lo: 0, hi: e.len, bottom: -2.5, cap: baseY }];
  const runs: PlinthRun[] = [], course = 0.20;
  let left = grade(e, 0);
  for (const { lo, hi } of bays) {
    const right = grade(e, hi), mid = grade(e, (lo + hi) / 2);
    const cap = baseY + Math.round(Math.max(left, mid, right) / course) * course;
    const bottom = Math.min(left, mid, right) - 0.20;
    const last = runs[runs.length - 1];
    if (last && last.cap === cap) {
      last.hi = hi;
      last.bottom = Math.min(last.bottom, bottom);
    } else runs.push({ lo, hi, bottom, cap });
    left = right;
  }
  return runs;
}

interface FacadeDoor {
  i: number;
  s: number;
  info?: Entrance;
  level: number;
  bottom: number;
}
function locateDoor(q: P, edges: Side[], entries?: readonly Entrance[]): FacadeDoor {
  // cityFacades cleans and reverses the ring. A section also retains its parent
  // building's entrance list, so neither the original edge nor door index is local.
  const info = entries?.find(d => distance(d.at, q) < 0.02);
  let edge = 0, nearest = near(q, edges[0]);
  for (let i = 1; i < edges.length; i++) {
    const next = near(q, edges[i]);
    const alignment = (e: Side) => info ? e.dx * info.outward.z - e.dz * info.outward.x : 0;
    if (next.d < nearest.d - 1e-7 ||
      (Math.abs(next.d - nearest.d) <= 1e-7 && alignment(edges[i]) > alignment(edges[edge]))) {
      edge = i; nearest = next;
    }
  }
  return { i: edge, s: nearest.s, info, level: 0, bottom: -0.06 };
}
function opening(e: Side, door: FacadeDoor, publicEntry: boolean) {
  const half = Math.min(e.len / 2, Math.max(0.35, (door.info?.widthM ?? (publicEntry ? 1.8 : 1.25)) / 2));
  return { half, x: Math.max((e.portalStart ?? 0) + half, Math.min((e.portalEnd ?? e.len) - half, door.s)) };
}
const brass = new THREE.Color('#bf9d64'), trimStone = new THREE.Color('#a69b88');
const enamel = ['#778882', '#82949c', '#9c877b'].map(c => new THREE.Color(c));

// Chistoprudny Boulevard 14/3, survey photograph 5: moulded arch, glazed
// transom, paired timber leaves. The later masonry type has a straight lintel.
// https://www.mos.ru/upload/documents/files/5767/AKTGIKEsprilChistoprydnii14str3FKR3Chistoprydnii14str3FKR3.pdf#page=39
function masonryEntrance(g: Batch, e: Side, l: number, r: number, h: number,
  pad: number, rise: number, arch: boolean, street: boolean) {
  const x = (l + r) / 2, half = (r - l) / 2;
  face(g, e, l, r, 0.035, h, 0.088, street ? white : trimStone, entranceUV(0, 0));
  for (const [a, b] of [[l - pad, l], [r, r + pad]]) {
    if (b - a < 0.01) continue;
    ledge(g, e, a, b, 0.015, h + 0.075, 0.025, 0.21, sill);
    ledge(g, e, a + pad * 0.28, b - pad * 0.28, 0.47, h - 0.38, 0.20, 0.235, trimStone);
    ledge(g, e, a, b, 0.02, 0.48, 0.20, 0.24, plinth);
  }
  if (arch && rise > 0.24) {
    // Each voussoir has its own front, soffit and outer return. The glass is
    // set behind the masonry and fills only the area below the intrados.
    const point = (angle: number, rim: number, d: number) =>
      at(e, x + Math.cos(angle) * (half + rim), h + 0.09 + Math.sin(angle) * (rise + rim), d);
    const [u0, v0, u1, v1] = entranceUV(1, 2);
    for (let k = 0; k < 9; k++) {
      const a = Math.PI * (1 - k / 9), b = Math.PI * (1 - (k + 1) / 9);
      const depth = k === 4 ? 0.26 : 0.21;
      const s0 = x + Math.cos(a) * half, s1 = x + Math.cos(b) * half;
      g.quad([at(e, s0, h, 0.09), at(e, s1, h, 0.09), point(b, 0, 0.09), point(a, 0, 0.09)], white,
        [u0 + (u1-u0)*(s0-l)/(r-l), v0, u0 + (u1-u0)*(s1-l)/(r-l), v0 + (v1-v0)*Math.sin((a+b)/2)]);
      g.quad([point(a, pad * 0.28, depth + 0.025), point(b, pad * 0.28, depth + 0.025),
        point(b, pad * 0.72, depth + 0.025), point(a, pad * 0.72, depth + 0.025)], trimStone);
      g.quad([point(a, 0, depth), point(b, 0, depth), point(b, pad, depth), point(a, pad, depth)], k === 4 ? white : sill);
      g.quad([point(a, 0, 0.085), point(b, 0, 0.085), point(b, 0, depth), point(a, 0, depth)], trimStone);
      g.quad([point(a, pad, depth), point(b, pad, depth), point(b, pad, 0), point(a, pad, 0)], sill);
    }
    const chord = half * Math.sqrt(1 - 0.35 ** 2);
    face(g, e, x - chord, x + chord, h + 0.09 + rise * 0.35, h + 0.12 + rise * 0.35, 0.115, timber);
  } else {
    face(g, e, l, r, h, h + rise, 0.09, white, entranceUV(1, 2));
    face(g, e, x - 0.027, x + 0.027, h, h + rise, 0.12, timber);
    ledge(g, e, l - pad, r + pad, h + rise, 0.13, 0, 0.24, sill);
  }
  ledge(g, e, l, r, h - 0.015, 0.09, 0.085, 0.15, timber);
  for (const s of [x - 0.10, x + 0.065])
    ledge(g, e, s, s + 0.035, 0.88, 0.24, 0.09, 0.16, brass);
}

interface PorchSite {
  space?: EntranceSpace;
  floor: (s: number, d: number) => number;
  register?: (wall: PorchWall) => void;
}

function returnWall(e: Side, site: PorchSite, lo: number, hi: number, front: number, level: number) {
  const pos = (d: number) => {
    const [x, , z] = at(e, (lo + hi) / 2, 0, d);
    return { x, z };
  };
  const wall = { a: pos(0), b: pos(front), width: hi - lo, level };
  if (!clearPorchWall(wall, site.space)) return;
  site.register?.(wall);
  return Math.min(site.floor(lo, 0), site.floor(hi, 0), site.floor(lo, front), site.floor(hi, front)) - 0.015;
}

// Projecting slab with side returns at Kirovogradskaya 16k1: https://pastvu.com/p/574509
// Low painted surround and board at Fersmana 7: https://commons.wikimedia.org/wiki/File:Moscow,_Fersmana_Street_7_(3).jpg
// Sizes below are design dimensions in metres. Only the finish and replacement joinery vary by stair.
function yardEntrance(g: Batch, lights: Batch, e: Side, l: number, r: number, left: number, right: number,
  h: number, ceiling: number, depth: number, porch: KirovPorch, site: PorchSite, level: number) {
  const x = (l + r) / 2, folded = porch.canopy === 'folded', glazed = porch.canopy === 'glazed';
  const skin = new THREE.Color(porch.enamel), casing = glazed ? metal : folded ? skin.clone().lerp(sill, 0.48) : sill;
  const thickness = folded ? 0.055 : glazed ? 0.10 : 0.16;
  const fall = folded ? Math.min(0.16, depth * 0.15) : 0;
  const head = Math.min(h + (glazed ? 0.41 : 0.31), ceiling - thickness - fall);
  const canopy = head >= h + 0.09 && depth >= 0.30;
  const transom = canopy ? head : Math.min(h + 0.28, ceiling);
  const paintedLeaf: UV = [343/512, 1-252/768, 508/512, 1-5/768];
  face(g, e, l, r, 0.035, h, 0.088, skin, folded ? paintedLeaf : entranceUV(1, 0));
  const meeting = l + Math.max(0, r - l - 0.94);
  if (meeting > l + 0.12) face(g, e, meeting, meeting + 0.018, 0.04, h, 0.097, frame);
  face(g, e, l + 0.026, r - 0.026, 0.055, 0.21, 0.099, metal);
  if (glazed) {
    face(g, e, meeting + 0.10, r - 0.16, 1.03, h - 0.15, 0.102, white, entranceUV(1, 2));
  }
  if (transom > h + 0.06) {
    face(g, e, l, r, h, transom, 0.084, frame);
    face(g, e, l + 0.035, r - 0.035, h + 0.032, transom - 0.025, 0.09, white, entranceUV(1, 2));
    face(g, e, x - 0.017, x + 0.017, h, transom, 0.105, casing);
  }
  const handle = r - 0.14, pull = glazed ? 0.51 : 0.27;
  for (const y of [0.92, 0.92 + pull - 0.033])
    ledge(g, e, handle-0.017, handle+0.017, y, 0.033, 0.09, 0.163, metal);
  ledge(g, e, handle-0.02, handle+0.02, 0.92, pull, 0.151, 0.185, metal);
  const cap = folded ? skin : glazed ? frame : sill;
  for (const [a, b] of [[left, l], [r, right]]) {
    if (b - a < 0.055) continue;
    // Keep tiled concrete, painted steel and glass distinguishable in low sun.
    const [u0, v0, , v1] = entranceUV(0, 2);
    const jambLeft = folded && b === l ? Math.max(a, l - 0.19) : a;
    const jambRight = folded && a === r ? Math.min(b, r + 0.19) : b;
    face(g, e, jambLeft, jambRight, 0.018, Math.max(h, transom), 0.075, casing,
      porch.canopy === 'concrete' ? [u0, v0, u0 + Math.min(0.16, (b-a) / 6), v1] : undefined);
    if (!canopy || b - a < 0.26) continue;
    const inset = 0.055, width = glazed ? 0.067 : 0.145;
    const lo = a === left ? a + inset : b - inset - width, hi = lo + width;
    const front = Math.min(depth - 0.11, glazed ? 0.99 : 0.77);
    const floor = folded ? undefined : returnWall(e, site, lo, hi, front, level);
    if (floor !== undefined) {
      if (glazed) {
        // A wind screen runs perpendicular to the wall between the front post and the rear jamb.
        for (const d of [0, front - width]) ledge(g, e, lo, hi, floor, head - 0.055 - floor, d, d + width, frame);
        ledge(g, e, lo, hi, head - 0.055, 0.055, 0, front, frame);
        ledge(g, e, lo, hi, 0.46, 0.055, width, front - width, frame);
        for (const [d0, d1] of [[width, front - width], [front - width, width]]) {
          const s = d0 === width ? lo + 0.014 : hi - 0.014;
          g.quad([at(e,s,0.515,d0), at(e,s,0.515,d1), at(e,s,head-0.055,d1), at(e,s,head-0.055,d0)],
            white, entranceUV(1, 2));
        }
      } else {
        ledge(g, e, lo, hi, floor, head - floor, 0, front, casing);
        face(g, e, lo, hi, floor, Math.min(0.38, head), front + 0.003, plinth);
      }
    } else {
      // A wall-hung bracket keeps the full approach open. Its top follows the roof soffit.
      const mid = (lo + hi) / 2, tip = depth - 0.08;
      const bearing = head + fall * (1 - tip / depth);
      const heel = Math.max(2.08, head - 0.37);
      ledge(g, e, mid-0.045, mid+0.045, heel-0.035, 0.15, 0, 0.042, metal);
      for (const [s, reverse] of [[mid - 0.024, false], [mid + 0.024, true]] as const) {
        const points: Face = [at(e,s,heel,0), at(e,s,bearing-0.052,tip), at(e,s,bearing,tip), at(e,s,heel+0.055,0)];
        if (reverse) points.reverse();
        g.quad(points, frame);
      }
      g.quad([at(e,mid-0.024,heel,0), at(e,mid+0.024,heel,0),
        at(e,mid+0.024,bearing-0.052,tip), at(e,mid-0.024,bearing-0.052,tip)], frame);
    }
  }
  if (canopy) {
    const back = head + fall;
    g.quad([at(e,left,head+thickness,depth), at(e,right,head+thickness,depth),
      at(e,right,back+thickness), at(e,left,back+thickness)], cap);
    g.quad([at(e,left,back), at(e,right,back), at(e,right,head,depth), at(e,left,head,depth)], cap);
    face(g, e, left, right, head, head + thickness, depth, cap);
    for (const [s, reverse] of [[left, false], [right, true]] as const) {
      const points: Face = [at(e,s,back), at(e,s,head,depth), at(e,s,head+thickness,depth), at(e,s,back+thickness)];
      if (reverse) points.reverse();
      g.quad(points, cap);
    }
    const d = depth * 0.54, soffit = back - fall * d / depth;
    ledge(g, e, x-0.17, x+0.17, soffit-0.065, 0.08, d-0.065, d+0.065, frame);
    lights.quad([at(e,x-0.14,soffit-0.067,d-0.05), at(e,x+0.14,soffit-0.067,d-0.05),
      at(e,x+0.14,soffit-0.067,d+0.05), at(e,x-0.14,soffit-0.067,d+0.05)], lamp);
  } else {
    ledge(g, e, x - 0.15, x + 0.15, h + 0.003, 0.065, 0, 0.124, frame);
    face(lights, e, x - 0.13, x + 0.13, h + 0.012, h + 0.055, 0.126, lamp);
  }
}

function noticeBoard(g: Batch, e: Side, lo: number, hi: number, d: number) {
  const width = Math.min(0.63, hi - lo - 0.04);
  if (width < 0.32) return;
  const x = (lo + hi) / 2, y = 1.46, halfH = width * 0.34;
  ledge(g, e, x-width/2, x+width/2, y-halfH, 2*halfH, d, d+0.035, frame);
  face(g, e, x-width/2+0.012, x+width/2-0.012, y-halfH+0.012, y+halfH-0.012, d+0.037, white, noticeUV);
}

// The built ZILART courtyard has glazed bays flanking a solid service pier.
// https://burowhite.com/zilart (Daniil Annenkov, courtyard elevation).
function glazedEntrance(g: Batch, lights: Batch, e: Side, l: number, r: number, left: number, right: number,
  h: number, top: number, depth: number, rich: boolean, site: PorchSite, level: number) {
  const jamb = rich ? 0.16 : 0.09;
  const pier = Math.min(0.52, (l-left) * 0.53);
  const a = Math.min(l, left + jamb + pier), b = Math.max(r, right - jamb);
  const finish = rich ? brass : metal;
  face(g, e, a, b, 0.045, top, 0.09, white, entranceUV(rich ? 1 : 0, 1));
  if (a > left + 0.05) {
    ledge(g, e, left, a, 0.015, top - 0.015, 0, 0.113, frame);
    noticeBoard(g, e, left + 0.025, a - 0.035, 0.113);
  }
  for (const [lo, hi] of [[left, Math.min(left+jamb, a)], [b, right]]) {
    if (hi - lo < 0.01) continue;
    const floor = returnWall(e, site, lo, hi, depth, level);
    const bottom = floor ?? 0.012;
    ledge(g, e, lo, hi, bottom, top - bottom, 0, floor === undefined ? 0.12 : depth, finish);
  }
  ledge(g, e, left, right, top, rich ? 0.16 : 0.10, 0, depth, finish);
  for (const q of [l, r]) {
    const post = q === l ? q - 0.045 : q;
    if (post >= left && post + 0.045 <= right)
      ledge(g, e, post, post + 0.045, 0.04, top - 0.04, 0.09, 0.155, frame);
  }
  ledge(g, e, a, b, h - 0.055, 0.055, 0.09, 0.15, frame);
  face(g, e, a, b, 0.045, 0.10, 0.112, frame);
  // One fixed narrow leaf beside the active leaf. A continuous pull gives scale from the path.
  const meeting = r - 0.96;
  if (meeting > l + 0.14) face(g, e, meeting - 0.016, meeting + 0.016, 0.10, h, 0.116, frame);
  ledge(g, e, r - 0.15, r - 0.105, 0.70, rich ? 1.06 : 0.76, 0.11, 0.196, finish);
  if (top - h > 0.32) {
    const y = top - 0.16;
    face(g, e, a, b, y, top, 0.118, frame);
    for (let j = 0; j < 3; j++) face(g, e, a, b, y+0.026+j*0.046, y+0.037+j*0.046, 0.129, metal);
  }
  lights.quad([at(e, left+jamb, top-0.003, depth*0.62), at(e, right-jamb, top-0.003, depth*0.62),
    at(e, right-jamb, top-0.003, depth*0.80), at(e, left+jamb, top-0.003, depth*0.80)], lamp);
}

type EntryFamily = 'masonry' | 'porch' | 'lobby';
function entryFamily(b: FacadeBuilding): EntryFamily {
  if (b.yardPorches || b.oldBrick) return 'porch';
  if (b.sections?.length || b.era === 'post1991') return 'lobby';
  return b.era === 'pre1917' || b.era === '1917-1955' ? 'masonry' : 'porch';
}
function entranceWing(family: EntryFamily, housingClass?: string) {
  if (family === 'lobby') return housingClass === 'premium' ? 1.55 : housingClass === 'business' ? 1.16 :
    housingClass === 'comfort' ? 0.76 : 0.45;
  return family === 'porch' ? 0.95 : 0.24;
}
// Extra stationary pier on the left carries the notice case, clear of the active leaf.
function noticePier(family: EntryFamily) {
  return family === 'masonry' ? 0.69 : family === 'lobby' ? 0.55 : 0;
}
function residentialDoor(b: FacadeBuilding, door: FacadeDoor, shopDoor?: FacadeDoor) {
  return b.kind === 'house' && door !== shopDoor && (!door.info || door.info.kind === 'stairwell');
}
function entrance(
  g: Batch, lights: Batch, edge: Side, door: FacadeDoor, b: FacadeBuilding, style: Style,
  neighbours: FacadeDoor[], shopDoor: FacadeDoor | undefined, storeyTop: number, street: boolean, groundAt?: FacadeGround, register?: (wall: PorchWall) => void,
) {
  const e = { ...edge, level: door.level }, store = door === shopDoor;
  const broad = store || door.info?.kind === 'public' || b.kind === 'school' || b.kind === 'nursery';
  const residential = residentialDoor(b, door, shopDoor), family = entryFamily(b);
  const lobby = !broad && (residential ? family === 'lobby' : style === 'modern' || style === 'stone');
  const classic = style === 'brick' || style === 'plaster';
  const { half, x } = opening(e, door, broad);
  const l = x - half, r = x + half;
  const h = Math.min((b.eavesM - door.level) * 0.90, broad ? 2.54 : residential ? (lobby ? 2.23 : 2.14) : 2.24);
  const d = store ? 0.14 : 0.065;
  const dark = classic ? timber : frame;
  ledge(g, e, l, r, door.bottom - door.level, door.level - door.bottom, 0, thresholdDepth, sill);
  if (groundAt) {
    // The leaf swings over a level sill. A short bevel meets the actual footpath
    // at its centre as well as both edges, including paving over a cross slope.
    const inset = (s: number) => at(e, s, 0, thresholdDepth);
    const outer = [l, x, r].map(s => {
      const v = at(edge, s, 0, apronDepth);
      v[1] = groundAt(v[0], v[2]) - (b.baseM ?? 0) + 0.01;
      return v;
    });
    const under = (v: V): V => [v[0], v[1] - 0.07, v[2]];
    const inner = [inset(l), inset(x), inset(r)];
    for (let k = 0; k < 2; k++) {
      g.quad([outer[k], outer[k+1], inner[k+1], inner[k]], sill);
      g.quad([under(outer[k]), under(outer[k+1]), outer[k+1], outer[k]], plinth);
    }
    g.quad([under(inner[0]), under(outer[0]), outer[0], inner[0]], plinth);
    g.quad([under(outer[2]), under(inner[2]), inner[2], outer[2]], plinth);
  }
  face(g, e, Math.max(0, l - 0.08), Math.min(e.len, r + 0.08), 0.012, h + 0.09, d, dark);
  face(g, e, l, r, 0.02, h, d + 0.013, broad || lobby ? glass : doorDark);
  if (b.kind === 'service') {
    face(g, e, l + 0.04, x - 0.025, 0.05, h - 0.04, d + 0.025, timber);
    face(g, e, x + 0.025, r - 0.04, 0.05, h - 0.04, d + 0.025, timber);
    ledge(g, e, l - 0.10, r + 0.10, h + 0.05, 0.12, 0, 0.12, sill);
    return;
  }
  if (residential && half > 0.38 && h >= 2.05) {
    const rich = lobby && (b.housingClass === 'business' || b.housingClass === 'premium');
    const wing = entranceWing(family, b.housingClass);
    let left = Math.max(e.portalStart ?? 0, l - wing - noticePier(family));
    let right = Math.min(e.portalEnd ?? e.len, r + wing);
    for (const other of neighbours) {
      if (other === door || other.i !== door.i) continue;
      const span = opening(e, other, other.info?.kind === 'public');
      if (span.x < x) left = Math.max(left, Math.min(l, (span.x + span.half + l) / 2));
      else right = Math.min(right, Math.max(r, (r + span.x - span.half) / 2));
      if (other === shopDoor) {
        // The shop glazing on this wall reserves 34 cm beside this opening.
        if (span.x < x) left = Math.max(left, l - 0.34);
        else right = Math.min(right, r + 0.34);
      }
    }
    const ceiling = Math.min(storeyTop, b.eavesM) - door.level - 0.055;
    const space = b.entranceSpace?.[door.info?.doorIndex ?? -1];
    const site: PorchSite = { space, register, floor(s, d) {
      const [px, , pz] = at(e, s, 0, d);
      return (groundAt?.(px, pz) ?? (b.baseM ?? 0)) - (b.baseM ?? 0) - door.level;
    } };
    const plannedDepth = (d: number) => porchDepth(space, edge.a, { x: e.dx, z: e.dz }, left, right, d);
    let intercomFace = 0.078;
    let unit = r + 0.045;
    if (family === 'masonry') {
      const pad = Math.min(wing, l - left, right - r);
      const rise = Math.max(0.10, Math.min(street ? 0.62 : 0.30, ceiling - h - pad - 0.09));
      masonryEntrance(g, e, l, r, h, pad, rise, street && b.era === 'pre1917', street);
      noticeBoard(g, e, left, l - pad - 0.06, 0);
      // A brass-framed bulkhead on the jamb, within reach of the masonry head.
      if (pad >= 0.16) {
        ledge(g, e, r + 0.012, r + pad - 0.012, 1.99, 0.16, 0.19, 0.255, timber);
        face(lights, e, r + 0.03, r + pad - 0.03, 2.015, 2.12, 0.257, lamp);
      } else {
        face(lights, e, x - 0.09, x + 0.09, h + 0.012, h + 0.048, 0.152, lamp);
      }
      if (pad >= 0.17) intercomFace = 0.235;
      else {
        unit = r + pad + 0.012;
        intercomFace = 0;
      }
    } else if (family === 'porch') {
      const porch = b.yardPorches?.[door.info?.doorIndex ?? -1] ?? {
        canopy: b.era === '1971-1991' ? 'concrete' : 'folded',
        enamel: select(enamel, noise(b.blockId, b.parentId ?? b.id)).getStyle(),
      };
      const projection = porch.canopy === 'concrete' ? 1.18 : porch.canopy === 'glazed' ? 1.12 : 0.96;
      yardEntrance(g, lights, e, l, r, left, right, h, ceiling, plannedDepth(projection), porch, site, (b.baseM ?? 0) + door.level);
      const bareWall = porch.canopy === 'folded';
      if (l - left >= 0.56)
        noticeBoard(g, e, left + (bareWall ? 0.07 : 0.21), l - (bareWall ? 0.22 : 0.03), bareWall ? 0 : 0.075);
      else noticeBoard(g, e, r + 0.22, right - 0.21, bareWall ? 0 : 0.075);
    } else {
      const depth = Math.max(0.12, plannedDepth(rich ? 0.48 : 0.28));
      const top = h + Math.max(0.10, Math.min(rich ? 0.86 : 0.44, ceiling - h - 0.17));
      glazedEntrance(g, lights, e, l, r, left, right, h, top, depth, rich, site, (b.baseM ?? 0) + door.level);
      // The fixed service pier also carries the entry phone, below the notice case.
      unit = left + Math.min(0.23, (l - left) * 0.40);
      intercomFace = 0.113;
    }
    const lcdY = lobby ? 1.04 : 1.23;
    if ((lobby ? l-left : right-r) >= 0.19 && unit + 0.123 <= right) {
      ledge(g, e, unit, unit+0.123, lcdY-0.095, 0.23, intercomFace, intercomFace+0.030, frame);
      face(g, e, unit+0.007, unit+0.116, lcdY-0.088, lcdY+0.128, intercomFace+0.032, white, keypadUV);
    }
    const doorIndex = door.info?.doorIndex;
    if (doorIndex !== undefined) {
      const mainDoor = door.info?.primaryDoorIndex ?? doorIndex;
      const number = b.entrances?.filter(entry => entry.kind === 'stairwell' && entry.primaryDoorIndex === undefined && entry.doorIndex <= mainDoor).length;
      if (number) {
        const digits = String(number), width = lobby ? 0.22 : 0.16;
        const cheek = family === 'porch' && right - r > digits.length * width + 0.23;
        const onPier = lobby && l - left >= digits.length * width + 0.39;
        const center = onPier ? left + Math.min(0.34, (l - left) * 0.40) : cheek ? r + 0.12 + digits.length * width / 2 : x + half * 0.32;
        // The plaque sits on one leaf or beside it at standing eye level. Use the same
        // parent-house sequence as the map and apartment directory.
        for (const [i, digit] of [...digits].entries()) {
          const [sx, sy] = plaqueCell(Number(digit));
          const start = center + (i - digits.length / 2) * width;
          face(g, e, start, start + width, 1.73, 1.96, onPier ? 0.118 : cheek ? 0.080 : 0.109, white,
            [(sx + 1) / 512, 1 - (sy + 33) / 768, (sx + 31) / 512, 1 - (sy + 1) / 768]);
        }
      }
    }
    return;
  }
  if (half > 0.38) {
    if (broad || lobby) {
      face(g, e, l + 0.03, r - 0.03, h * 0.79, h * 0.815, d + 0.029, dark);
      face(g, e, l + 0.03, r - 0.03, 0.06, 0.18, d + 0.029, metal);
      if (half >= 0.79) face(g, e, x - 0.024, x + 0.024, 0.04, h, d + 0.035, dark);
    } else {
      face(g, e, l + 0.11, r - 0.11, h * (style === 'panel' ? 0.63 : 0.46), h - 0.16, d + 0.025, glass);
    }
    const handle = half >= 0.79 ? x + 0.09 : r - 0.15;
    face(g, e, handle, handle + 0.042, h * 0.37, h * (lobby ? 0.68 : 0.55), d + 0.046, sill);
  }
  if (store || door.level + h + 0.3 >= b.eavesM || e.len < 2.3) return;
  const secondary = door.info?.kind === 'secondary';
  const pad = style === 'panel' ? 0.6 : lobby ? 0.54 : 0.2;
  const left = Math.max(0, l - pad), right = Math.min(e.len, r + pad);
  if (style === 'panel' || lobby) {
    if (left < l - 0.08) face(g, e, left, l - 0.08, 0.04, h + 0.14, 0.053, lobby ? glass : plinth);
    if (right > r + 0.08) face(g, e, r + 0.08, right, 0.04, h + 0.14, 0.053, lobby ? glass : plinth);
  }
  ledge(g, e, left, right, h + 0.13, style === 'panel' ? 0.19 : 0.09,
    0, secondary ? 0.32 : style === 'panel' ? 1.08 : lobby ? 0.95 : 0.48,
    style === 'panel' ? sill : lobby ? frame : timber);
  face(lights, e, x - 0.15, x + 0.15, h + 0.03, h + 0.105, 0.11, lamp);
}
function balcony(g: Batch, e: Side, x: number, y: number, width: number, style: Style, c: THREE.Color, enclosure: number) {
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
  if (enclosure > h + 0.4) {
    face(g, e, l, r, y + h, y + enclosure, depth - 0.035, glass);
    g.quad([at(e, l, y + h), at(e, l, y + h, depth - 0.035),
      at(e, l, y + enclosure, depth - 0.035), at(e, l, y + enclosure)], glass);
    g.quad([at(e, r, y + h, depth - 0.035), at(e, r, y + h), at(e, r, y + enclosure),
      at(e, r, y + enclosure, depth - 0.035)], glass);
    face(g, e, x - 0.033, x + 0.033, y + h, y + enclosure, depth, metal);
    face(g, e, l, r, y + enclosure - 0.055, y + enclosure, depth, frame);
  }
  face(g, e, l, r, y + h, y + h + 0.055, depth + 0.025, frame);
}
// A shop occupies a run of bays on the wall of its *actual* public entrance.
// The next entrance on that wall bounds the lease even when the assigned door
// lies near a corner. An estate shop owns the street side of its section.
function storeFront(
  solid: Batch, display: Batch, sign: Batch, label: { uv: UV; blade: UV },
  e: Side, door: FacadeDoor, doors: FacadeDoor[], pitch: number, groundTop: number,
  store: NonNullable<FacadeBuilding['storefront']>, bright: boolean, classic: boolean, estate: boolean, tint: THREE.Color,
  plinthRuns: PlinthRun[], baseY: number, grade?: EdgeGround,
) {
  const { x, half } = opening(e, door, true);
  const mall = store.kind === 'market';
  const sideBays = mall ? 3.2 : classic ? 1.65 : 2;
  let l = Math.max(0.08, estate ? 0 : pitch * Math.floor(x / pitch - sideBays));
  let r = Math.min(e.len - 0.08, estate ? e.len : pitch * Math.ceil(x / pitch + sideBays));
  for (const other of doors) {
    if (other === door || other.i !== door.i) continue;
    const reserve = opening(e, other, other.info?.kind === 'public');
    if (reserve.x < x) l = Math.max(l, reserve.x + reserve.half + 0.34);
    else r = Math.min(r, reserve.x - reserve.half - 0.34);
  }
  if (r - l < 1.5 || groundTop < 1.55) return;
  const top = groundTop - 0.09;
  const band = Math.min(mall ? 0.94 : classic ? 0.64 : 0.76, (top - door.level) * 0.22);
  const sillHeight = classic ? 0.42 : estate ? 0.14 : 0.25;
  const head = top - band;
  const row = signStyles.indexOf(signStyle(store.kind));
  const casing = classic ? tint : shopBase;
  for (const run of plinthRuns) {
    const lo = Math.max(l, run.lo), hi = Math.min(r, run.hi);
    if (hi > lo) face(solid, e, lo, hi, run.cap - baseY - 0.12, top, 0.045, casing);
  }
  for (const [lo, hi] of [[l, x - half - 0.09], [x + half + 0.09, r]]) {
    if (hi - lo < 0.55) continue;
    // Leave masonry piers on the historic bay grid. Modern units have a thin
    // metal mullion between floor-height sheets and a continuous transom.
    let a = lo;
    for (let k = Math.floor(lo / pitch) + 1; a < hi - 0.001; k++) {
      const b = Math.min(k * pitch, hi);
      const inset = classic ? 0.23 : 0.055;
      if (b - a > inset * 2 + 0.25) {
        const left = a + inset, right = b - inset;
        const support = grade ? Math.max(grade(e, left), grade(e, right), grade(e, (left + right) / 2)) : 0;
        const sillY = support + sillHeight;
        const u = (k % 4) / 4 + Number(bright);
        face(display, e, left, right, sillY, head, 0.072, white,
          [u + 0.002, 1 - (row + 1) / signStyles.length + 0.002, u + 0.248, 1 - row / signStyles.length - 0.002]);
        if (classic) {
          face(solid, e, left - 0.05, right + 0.05, sillY - 0.10, sillY, 0.11, sill);
          face(solid, e, left - 0.06, right + 0.06, head, head + 0.085, 0.11, sill);
        } else {
          face(solid, e, left, right, head - 0.44, head - 0.39, 0.086, frame);
        }
      }
      a = b;
    }
  }
  const doorHead = door.level + 2.64;
  if (head > doorHead + 0.14) {
    face(solid, e, x - half, x + half, doorHead, head, 0.083, frame);
    face(solid, e, x - half + 0.055, x + half - 0.055, doorHead + 0.05, head - 0.05, 0.092, glass);
  }
  let boardDepth = 0.125, boardL = l, boardR = r;
  if (mall) {
    // Keep the letters on the outer fascia, in sight from below the canopy.
    const lo = Math.max(l, x - 3.5), hi = Math.min(r, x + 3.5);
    const highest = Math.max(grade?.(e, lo) ?? 0, grade?.(e, hi) ?? 0, door.level);
    if (head - highest >= 2.55) {
      const projection = classic ? 0.85 : 1.35;
      ledge(solid, e, lo, hi, head - 0.06, 0.11, 0.04, projection, frame);
      ledge(solid, e, lo + 0.08, hi - 0.08, head - 0.09, 0.035, 0.25, projection - 0.09, sill);
      ledge(solid, e, lo, hi, head + 0.05, top - head - 0.05, projection - 0.09, projection, classic ? sill : frame);
      boardDepth = projection + 0.012;
      boardL = lo; boardR = hi;
    }
  }
  const boardW = Math.min(boardR - boardL - 0.12, band * 6.8);
  const midX = Math.max(boardL + boardW / 2, Math.min(boardR - boardW / 2, x));
  const midY = top - band * 0.49;
  face(sign, e, midX - boardW / 2, midX + boardW / 2, midY - boardW / 14,
    midY + boardW / 14, boardDepth, white, label.uv);
  ledge(solid, e, l, r, top, 0.065, 0.04, classic ? 0.18 : 0.12, classic ? sill : frame);
  const bladeY = head + 0.04, size = Math.min(0.54, top - bladeY - 0.07);
  if (size < 0.35 || r - l < 4.2) return;
  const jamb = r - x >= x - l ? r - 0.15 : l + 0.15;
  if (bladeY - (grade?.(e, jamb) ?? 0) < 2.45) return;
  if (Math.abs(jamb - midX) < boardW / 2 + 0.25) return;
  ledge(solid, e, jamb - 0.035, jamb + 0.035, bladeY + size - 0.075, 0.06, 0.04, 0.22, frame);
  const a = at(e, jamb - 0.022, bladeY, 0.20), b = at(e, jamb - 0.022, bladeY, 0.20 + size);
  const c = at(e, jamb + 0.022, bladeY, 0.20 + size), d = at(e, jamb + 0.022, bladeY, 0.20);
  const raised = (p: V): V => [p[0], p[1] + size, p[2]];
  sign.quad([a, b, raised(b), raised(a)], white, label.blade);
  sign.quad([c, d, raised(d), raised(c)], white, label.blade);
  solid.quad([b, c, raised(c), raised(b)], frame);
}
/** Builds one owned set of materials/textures per city. Dispose it via group.userData.dispose(). */
export function cityFacades(buildings: FacadeBuilding[], seed: number, groundAt?: FacadeGround,
  registerWall?: (wall: PorchWall) => void): THREE.Group {
  const group = new THREE.Group();
  group.name = 'city-facades';
  const base = new THREE.MeshLambertMaterial({ vertexColors: true });
  let roofing: THREE.MeshLambertMaterial | undefined;
  const lit = new THREE.MeshBasicMaterial({ vertexColors: true });
  const signAtlas = new Signs(),
    skins = new Map<string, THREE.MeshLambertMaterial>();
  let displays: THREE.MeshLambertMaterial | undefined, entrancePanels: THREE.MeshLambertMaterial | undefined;
  const tiles = new Map<string, Map<THREE.Material, Batch>>();
  const partyNeighbours = new Map(buildings.filter(b => b.partyNeighbour).map(b => [b.id, b]));
  let foundation = 0;
  function batch(tile: string, material: THREE.Material) {
    let parts = tiles.get(tile);
    if (!parts) {
      parts = new Map();
      tiles.set(tile, parts);
    }
    let part = parts.get(material);
    if (!part) {
      part = new Batch(material, material === entrancePanels ? detailWhiteUV : undefined);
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
    // Surveyed landings can sit exactly on a vertex of an otherwise straight wall.
    // Continue the mounting plane only while the kink fits behind the 6 cm door frame.
    for (const [i, edge] of edges.entries()) {
      const next = edges[(i + 1) % edges.length];
      if (edge.dx * next.dx + edge.dz * next.dz > 0.95) {
        const reach = 0.06 / Math.max(1e-8, Math.abs(edge.dx * next.dz - edge.dz * next.dx));
        edge.portalEnd = edge.len + Math.min(next.len, reach);
        next.portalStart = -Math.min(edge.len, reach);
      }
    }
    const r = noise(seed, b.blockId + '/' + b.id),
      style = skin(b, r);
    const modern = style === 'modern' || style === 'stone' || (b.surveyHeight?.year ?? 0) >= 1999;
    const classic = !modern && (style === 'plaster' || style === 'brick');
    const rhythmVariant = Math.floor(noise(seed, b.blockId + '/' + (b.parentId ?? b.id) + '/elevation')() * 3);
    const economy = style === 'modern' && /econom|standard|mass|эконом|стандарт/i.test(b.housingClass || '');
    const tint = new THREE.Color(
      b.oldBrick ? select(['#e4d8c6','#c6bdab','#d6c6ab','#d7d2c4'],r) : (b.finish && estateTints[b.finish]) || select(economy ? palettes.panel : palettes[style], r),
    );
    const trim = tint.clone().multiplyScalar(classic ? 0.88 : 0.75);
    const tile = Math.floor(p[0].x / 340) + ',' + Math.floor(p[0].z / 340);
    const detailTile = Math.floor(p[0].x / 144) + ',' + Math.floor(p[0].z / 144) + '/detail';
    const cladBrick = /clinker|brick/.test(b.finish ?? '');
    const recentMasonry = (b.surveyHeight?.year ?? 0) >= 1999 && style === 'brick';
    const finishKey = recentMasonry ? 'survey-modern-brick' : b.oldBrick ? 'five-storey-brick' : b.residentialPanel ? 'residential-panel' : cladBrick ? 'estate-brick' : style;
    let material = skins.get(finishKey);
    if (!material) {
      // All brick-clad estate tiers share the same bonded masonry map.
      material = wallMaterial(cladBrick ? 'stone' : style, seed, cladBrick, b.oldBrick, b.residentialPanel, recentMasonry);
      material.name = 'city-wall-' + finishKey;
      skins.set(finishKey, material);
    }
    const wall = batch(tile, material),
      solid = batch(detailTile, entrancePanels ??= entranceMaterial(seed));
    const n = Math.max(1, Math.round(b.floors) || 1),
      baseY = Math.min(0.52, b.eavesM * 0.09);
    const typicalFloor = (b.eavesM - baseY) / n;
    // The survey height includes the estate parapet; the ground-storey level
    // is measured from the pavement, not from the top of our plinth.
    const nominalGroundTop = n === 1 ? b.eavesM :
      Math.min(b.eavesM - 0.1, Math.max(baseY + 0.1, b.groundFloorHeight ?? (baseY + typicalFloor)));
    const doorEdges = b.doors.map(q => locateDoor(q, edges, b.entrances));
    const major = edges.reduce((imax, e, i) => (e.len > edges[imax].len ? i : imax), 0);
    const neighbour = b.partyNeighbour && partyNeighbours.get(b.partyNeighbour);
    const neighbours = neighbour ? [{ poly: neighbour.poly, height: neighbour.eavesM + (neighbour.baseM ?? 0) - foundation }] : b.sections;
    const adjoining = edges.map(e => partyRoof(e, neighbours, b.poly));
    const store = b.storefront;
    let shopDoor: FacadeDoor | undefined;
    if (store) {
      const entry = store.entrance;
      const index = entry ? b.doors.findIndex(q => distance(q, entry) < 0.02) : 0;
      shopDoor = doorEdges[index];
      if (!shopDoor) {
        shopDoor = entry ? locateDoor(entry, edges, b.entrances) : { i: major, s: edges[major].len / 2, level: 0, bottom: -0.06 };
        doorEdges.push(shopDoor);
      }
    }
    if (groundAt) for (const door of doorEdges) {
      const e = edges[door.i];
      const broad = door === shopDoor || door.info?.kind === 'public' || b.kind === 'school' || b.kind === 'nursery';
      const { x, half } = opening(e, door, broad);
      const terminal = { x: e.a.x + e.dx * x, z: e.a.z + e.dz * x };
      const landing = facadeThreshold(groundAt, terminal, { x: -e.dz, z: e.dx }, half);
      door.level = landing.top - foundation;
      door.bottom = landing.bottom - foundation;
    }
    const targetBay = classic ? 3.1 : style === 'school' ? 3.8 : style === 'stone' ? 3.45 : economy ? 3.0 : 3.24;
    const grade: EdgeGround | undefined = groundAt
      ? (e, s) => groundAt(e.a.x + e.dx * s, e.a.z + e.dz * s) - foundation
      : undefined;
    const elevations = edges.map((e, i) => {
      const street = !b.streetBlock || streetWall(e, b.streetBlock);
      const entries = doorEdges.filter(d => d.i === i);
      const blindEnd = style === 'panel' && b.kind === 'house' && n >= 5 && !entries.length &&
        p.length === 4 && e.len < edges[major].len * 0.54;
      const stairs = entryFamily(b) === 'porch' && n >= 4 ? entries.filter(d => residentialDoor(b, d, shopDoor)) : [];
      const rhythm = b.kind !== 'house' || blindEnd || e.len < 12 ? [1] :
        classic && street ? [[0.92, 0.92, 1.16], [1.12, 0.91, 0.91, 1.06], [1.15, 0.90, 0.90, 1.05]][rhythmVariant] :
        modern ? [[1.14, 0.86], [1], [1.10, 1.10, 0.80]][rhythmVariant] : [1];
      const bays = windowBays(e, targetBay, rhythm, stairs);
      return { bays, street, entries, blindEnd, runs: adjoining[i] ? [] : steppedPlinth(e, bays, baseY, grade) };
    });
    let groundTop = nominalGroundTop;
    if (groundAt && n > 1) {
      // Keep the upper rows horizontal between a common first-floor datum and
      // the original eaves. Allow full door clearance on the uphill side.
      for (const { runs } of elevations)
        for (const run of runs) groundTop = Math.max(groundTop, run.cap + 1.95);
      for (const door of doorEdges) groundTop = Math.max(groundTop, door.level + (door === shopDoor ? 3.43 : 2.86));
      groundTop = Math.min(groundTop, b.eavesM - (n - 1) * Math.min(2.25, typicalFloor * 0.78));
    }
    const upperH = n > 1 ? (b.eavesM - groundTop) / (n - 1) : typicalFloor;
    const plaque = b.addressPlaque;
    const plaqueAboveBase = plaque
      ? (groundAt?.(plaque.at.x, plaque.at.z) ?? foundation) - foundation + addressMountHeightM
      : Infinity;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i], { bays, street, entries, blindEnd, runs } = elevations[i];
      const pitch = e.len / Math.max(1, Math.round(e.len / targetBay));
      const u = Math.floor(r() * 4) / 4,
        v = Math.floor(r() * 4) / 4;
      const shell = batch(tile, base);
      if (adjoining[i] > 0) {
        const start = adjoining[i] - 0.16;
        if (b.eavesM > start) face(shell, e, 0, e.len, start, b.eavesM, 0, tint);
        continue;
      }
      const residential = entries.filter(d => residentialDoor(b, d, shopDoor));
      const position = plaque && plaque.normal.x * -e.dz + plaque.normal.z * e.dx > 0.99 ? near(plaque.at, e) : undefined;
      const address = plaque && position && position.d < 0.18 && plaqueAboveBase < groundTop + 0.14
        ? position.s : undefined;
      const blankGround = bays.map(({ lo, hi, stair }) => {
        const mid = (lo + hi) / 2;
        const halfWindow = (hi - lo) * (classic ? 0.26 : modern ? 0.34 : 0.32);
        // Keep the address plates over a solid pier even as the window grid varies.
        if (stair || (address !== undefined && mid + halfWindow > address + streetPlate.center - streetPlate.width / 2 &&
          mid - halfWindow < address + housePlate.center + housePlate.width / 2)) return true;
        return residential.some(door => {
          const { x, half } = opening(e, door, false);
          const family = entryFamily(b), wing = entranceWing(family, b.housingClass);
          return mid + halfWindow > x - half - wing - noticePier(family) && mid - halfWindow < x + half + wing;
        });
      });
      function wallRows(lo: number, hi: number, bottom: number, top: number, floor: boolean) {
        if (e.len < 1.8) {
          face(shell, e, lo, hi, bottom, top, 0, trim);
          return;
        }
        const v0 = v + (floor ? 0 : 0.25), v1 = v + (floor ? 0.25 : n / 4);
        let span: { lo: number; hi: number; u0: number; u1: number; slope: number } | undefined;
        function flush() {
          if (span) face(wall, e, span.lo, span.hi, bottom, top, 0, tint, [span.u0, v0, span.u1, v1]);
          span = undefined;
        }
        for (const [k, bay] of bays.entries()) {
          const a = Math.max(bay.lo, lo), b = Math.min(bay.hi, hi), width = bay.hi - bay.lo;
          if (b - a < 1e-6) continue;
          if (blindEnd || bay.stair || (floor && blankGround[k])) {
            flush();
            // Sample the window-free edge with a nonzero span and full storey height.
            const masonry = style === 'brick' || cladBrick;
            const strips = masonry ? Math.ceil((b - a) / 0.43) : 1;
            const blank = blindEnd ? 0 : u + 1 / 512;
            for (let j = 0; j < strips; j++)
              face(wall, e, a + (b - a) * j / strips, a + (b - a) * (j + 1) / strips, bottom, top, 0, tint,
                [blank, v0, blank + (blindEnd ? 14 : 16) / 512, v1]);
            continue;
          }
          const slope = 0.25 / width;
          const u0 = u + k / 4 + (a - bay.lo) * slope, u1 = u + k / 4 + (b - bay.lo) * slope;
          if (span && Math.abs(span.hi - a) < 1e-6 && Math.abs(span.slope - slope) < 1e-6) {
            span.hi = b;
            span.u1 = u1;
          } else {
            flush();
            span = { lo: a, hi: b, u0, u1, slope };
          }
        }
        flush();
      }
      const windowBase = Math.max(baseY, groundTop - (nominalGroundTop - baseY));
      const basePaint = b.oldBrick || b.residentialPanel ? select([new THREE.Color('#72574b'),new THREE.Color('#69665b'),new THREE.Color('#65736b')],noise(seed,b.id+'/plinth')) : plinth;
      for (const run of runs) {
        face(shell, e, run.lo, run.hi, run.bottom, run.cap, 0, basePaint);
        if (runs.length > 1) {
          face(shell, e, run.lo, run.hi, run.cap - 0.045, run.cap, 0.035, plinth);
          shell.quad([at(e, run.lo, run.cap, 0.035), at(e, run.hi, run.cap, 0.035),
            at(e, run.hi, run.cap), at(e, run.lo, run.cap)], plinth);
        }
        const start = Math.max(run.cap, windowBase);
        // Expose the basement where the street falls away, keeping the windows level.
        if (start > run.cap) face(shell, e, run.lo, run.hi, run.cap, start, 0, trim);
        if (groundTop > start) wallRows(run.lo, run.hi, start, groundTop, true);
      }
      if (n > 1) wallRows(0, e.len, groundTop, b.eavesM, false);
      if (e.len > 2 && classic) {
        ledge(solid, e, 0, e.len, b.eavesM - 0.21, 0.16, 0, 0.18, trim);
        if (n > 1) ledge(solid, e, 0, e.len, groundTop - 0.06, 0.12, 0, 0.10, sill);
        if (entries.length && bays.length >= 3 && n > 1) {
          const pier = Math.min(0.44, pitch * 0.13);
          for (const start of [0, e.len - pier]) {
            face(solid, e, start, start + pier, start === 0 ? runs[0].cap : runs[runs.length - 1].cap, b.eavesM - 0.21, 0.045, sill);
            ledge(solid, e, start, start + pier, groundTop - 0.20, 0.19, 0, 0.13, sill);
          }
        }
      }
      if (classic && e.len >= 14 && e.len > 0.72 * edges[major].len) {
        const pipe = Math.max(0.35, Math.min(pitch * 0.12, 0.66));
        const bottom = (grade?.(e, pipe) ?? 0) + 0.28;
        ledge(solid, e, pipe, pipe + 0.1, bottom, b.eavesM - bottom - 0.24, 0.01, 0.11, metal);
      }
      if (classic && street && b.kind === 'house' && bays.length >= 3 && n > 1) {
        for (const { lo, hi } of bays) {
          const mid = (lo + hi) / 2, half = (hi - lo) * 0.25;
          for (let floor = 0; floor < Math.min(n - 1, 2); floor++) {
            const y = groundTop + (floor + 0.19) * upperH;
            ledge(solid, e, mid - half, mid + half, y, 0.075, 0, 0.13, sill);
          }
        }
      }
      if (b.yardPorches && entries.length) {
        const y = Math.max(...entries.map(d=>d.level))+2.98;
        const pipe = new THREE.Color('#a68b43');
        ledge(solid,e,.03,e.len-.03,y,.048,.12,.17,pipe);
        for(let x=1.6;x<e.len-.2;x+=3.8) ledge(solid,e,x-.02,x+.02,y-.026,.094,.035,.18,metal);
        for (const door of entries) if (b.yardPorches[door.info?.doorIndex ?? -1]?.canopy==='concrete') {
          const x=Math.min(e.len-.15,door.s+1.6);
          ledge(solid,e,x-.023,x+.023,door.level+1.10,y-door.level-1.10,.12,.165,pipe);
        }
      }
      for (const { lo, hi, stair } of bays) {
        if (!stair) continue;
        const x = stair.s;
        face(solid, e, lo, hi, groundTop - 0.025, b.eavesM, 0.026, trim);
        for (let j = 1; j < n; j++) {
          const y = groundTop + (j - 0.79) * upperH;
          face(solid, e, x - 0.54, x + 0.54, y, y + 0.91, 0.038, frame);
          face(solid, e, x - 0.46, x + 0.46, y + 0.07, y + 0.84, 0.053, glass);
          face(solid, e, x - 0.023, x + 0.023, y + 0.07, y + 0.84, 0.062, metal);
        }
      }
      if (modern && b.kind === 'house' && n >= 3 && e.len >= 10) {
        // Express the section with either tall piers, paired openings or
        // continuous spandrels. The plinth remains shared along each section.
        if (rhythmVariant === 1) {
          for (let j = 1; j < n; j++)
            face(solid, e, 0.08, e.len - 0.08, groundTop + j * upperH - 0.08,
              groundTop + j * upperH + (j + 1 < n ? 0.065 : 0), 0.10, trim);
        } else {
          for (let k = rhythmVariant === 0 ? 1 : 2; k < bays.length; k += rhythmVariant === 0 ? 1 : 3) {
            const x = bays[k].lo;
            ledge(solid, e, x - 0.12, x + 0.12, groundTop, b.eavesM - groundTop - 0.04, 0, 0.13, trim);
          }
        }
        if (!(shopDoor?.i === i)) {
          face(solid, e, 0.02, e.len - 0.02, groundTop - 0.21, groundTop - 0.035, 0.08, trim);
          if (street) ledge(solid, e, 0.02, e.len - 0.02, groundTop - 0.04, 0.075, 0, 0.15, trim);
        }
      }
      const loggias = (style === 'panel' && !blindEnd) || (modern && !street && rhythmVariant === 2);
      if (loggias && n >= 3 && e.len >= 14 && e.len > 0.62 * edges[major].len) {
        const candidates = bays.filter(bay => !bay.stair && bay.hi - bay.lo >= 2.45);
        const stacks = b.oldBrick ? Math.floor((candidates.length+1)/2.7) :
          Math.min(style === 'panel' ? 4 : 2, Math.floor((candidates.length + 2) / 4));
        for (let col = 0; col < stacks; col++) {
          const q = (col + [0.38, 0.5, 0.62][rhythmVariant]) / stacks;
          const { lo, hi } = candidates[Math.floor(q * candidates.length)];
          const width = Math.min(3.2, (hi - lo) * (style === 'panel' ? 0.96 : 0.82));
          for (let j = 1; j < n; j++) {
            const enclosed = style === 'panel' && j + 1 < n && (rhythmVariant !== 0 || (j + col) % 4 !== 0);
            const floorY=groundTop+(j-1)*upperH+0.02;
            if (b.oldBrick || b.residentialPanel) {
              const household=noise(seed,b.id+'/balcony/'+i+'/'+col+'/'+j);
              const glazed=household()<0.57;
              const paint=new THREE.Color(select(['#b2ada0','#817963','#b5b4aa','#7e9086','#9a7661','#858d92'],household));
              balcony(solid,e,(lo+hi)/2,floorY,width,style,paint,glazed ? upperH-0.18 : 0);
              const x=(lo+hi)/2;
              for (const dx of [-0.46,-0.23,0,0.23,0.46]) {
                const mid=x+dx*width;
                face(solid,e,mid-.019,mid+.019,floorY+.17,floorY+.89,.972,metal);
              }
              if (glazed) {
                for (const dx of [-0.46,-0.23,0.23,0.46]) {
                  const mid=x+dx*width;
                  face(solid,e,mid-.032,mid+.032,floorY+.9,floorY+upperH-.15,.975,white);
                }
                ledge(solid,e,x-width/2-.055,x+width/2+.055,floorY+upperH-.15,.07,0,1.04,sill);
              }
            } else balcony(solid, e, (lo+hi)/2, floorY, width, style, trim, enclosed ? upperH - 0.02 : 0);
          }
        }
      }
      if (store && shopDoor && shopDoor.i === i) {
        displays ??= displayMaterial(seed);
        const label = signAtlas.get(store, classic);
        storeFront(solid, batch(tile, displays), batch(detailTile, label.mat), label, e, shopDoor,
          doorEdges, pitch, groundTop, store, brightShop(store.kind, store.entrance ?? e.a, seed), classic, !!b.sections?.length, tint, runs, baseY, grade);
      }
      for (const door of entries)
        entrance(solid, batch(detailTile, lit), e, door, b, style, doorEdges, shopDoor, groundTop, street, groundAt, registerWall);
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
    roof(batch(tile, roofing), batch(tile, base), p, edges, b, adjoining, roofColor, trim);
  }
  const materials = new Set<THREE.Material>([base, lit]);
  for (const [tile, parts] of tiles)
    for (const [mat, part] of parts) {
      part.finish(group, tile);
      materials.add(mat);
    }
  tiles.clear();
  if (displays) {
    displays.defines ??= {};
    displays.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        #ifdef CITY_SHOP_NIGHT
          totalEmissiveRadiance *= mix(0.06, 1.0, step(1.0, vEmissiveMapUv.x));
        #endif`);
    };
  }
  group.userData.setNight = (on: boolean) => {
    for (const skin of skins.values()) skin.userData.setNight(on);
    const flags = displays?.defines;
    if (displays && flags && on !== ('CITY_SHOP_NIGHT' in flags)) {
      if (on) flags.CITY_SHOP_NIGHT = 1;
      else delete flags.CITY_SHOP_NIGHT;
      displays.emissiveIntensity = on ? 0.95 : 0.19;
      displays.needsUpdate = true;
    }
  };
  group.userData.dispose = () => {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    const maps = new Set<THREE.Texture>();
    for (const m of materials) {
      if (m instanceof THREE.MeshLambertMaterial) {
        if (m.map) maps.add(m.map);
        if (m.emissiveMap && !m.userData.setNight) maps.add(m.emissiveMap);
      }
      m.dispose();
    }
    maps.forEach((t) => t.dispose());
    group.clear();
  };
  return group;
}
