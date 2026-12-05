import * as THREE from 'three';
import { dist, mix, project, type P } from './geometry.ts';
import type { Instances, Surfaces } from './scene-geometry.ts';
import type { District } from './district.ts';
import { groundFacets } from './terrain.ts';
import { transportMarkings } from './transport-markings.ts';
import { transitWayfinding } from './transit-wayfinding.ts';
import type { ConnectedTransit, TransitPortal } from './transit.ts';

type Frame = { at: P; back: P; width: number; depth: number };
type Fixture = Frame & { top: number; variant: 'shelter' | 'vestibule' | 'marker' };
type Label = { metro: boolean; name: string; codes: string; color: string; badge?: string };
type Directory = { title: string; rows: string[] };
type Art = Label | Directory | 'M';
type Face = { at: P; y: number; normal: P; w: number; h: number; label: Art };
const unit = (p: P) => {
  const l = Math.hypot(p.x, p.z) || 1;
  return { x: p.x / l, z: p.z / l };
};
const opposite = (p: P) => ({ x: -p.x, z: -p.z });
const across = (p: P) => ({ x: p.z, z: -p.x });
const move = (p: P, u: P, d: number) => ({ x: p.x + u.x * d, z: p.z + u.z * d });
const local = (f: Frame, x: number, z: number) => move(move(f.at, across(f.back), x), f.back, z);
const yaw = (normal: P) => Math.atan2(normal.x, normal.z);
function distanceToFrame(p: P, f: Frame) {
  const x = p.x - f.at.x,
    z = p.z - f.at.z;
  return Math.hypot(
    Math.max(0, Math.abs(x * f.back.z - z * f.back.x) - f.width / 2),
    Math.max(0, Math.abs(x * f.back.x + z * f.back.z) - f.depth / 2),
  );
}

function threshold(f: Fixture, portal: TransitPortal) {
  const x = (portal.at.x - f.at.x) * f.back.z - (portal.at.z - f.at.z) * f.back.x;
  const side = Math.max(0, f.width / 2 - 0.75);
  return local(f, portal.kind === 'metro-entrance' ? 0 : Math.max(-side, Math.min(side, x)), -f.depth / 2);
}

function chooseFixture(
  portal: TransitPortal,
  transit: ConnectedTransit,
  reserved: Frame[],
  ground: (p: P) => number,
  occupied?: (p: P, radius: number) => boolean,
): Fixture | undefined {
  const metro = portal.kind === 'metro-entrance';
  const nearby = transit.streets
    .map((s) => {
      const foot = project(portal.at, s.a, s.b);
      return { s, foot, clearance: dist(portal.at, foot) - s.width / 2 };
    })
    .filter((r) => r.clearance < 14)
    .sort((a, b) => a.clearance - b.clearance);
  const primary = metro ? opposite(portal.heading) : { x: -portal.heading.z, z: portal.heading.x };
  const directions = [primary];
  for (const { foot } of nearby.slice(0, metro ? 2 : 1)) {
    const n = unit({ x: portal.at.x - foot.x, z: portal.at.z - foot.z });
    if (directions.every((d) => d.x * n.x + d.z * n.z < 0.97)) directions.push(n);
  }
  const neighbors = transit.portals.filter((p) => dist(p.at, portal.at) < 14);
  const existing = reserved.filter((f) => dist(f.at, portal.at) < 17);

  function inspect(f: Frame) {
    // The test discs cover the whole rectangle, including the sign and roof overhangs.
    const spacing = Math.min(0.6, f.depth),
      cols = Math.ceil(f.width / spacing),
      rows = Math.ceil(f.depth / spacing);
    const dx = f.width / cols,
      dz = f.depth / rows,
      r = Math.hypot(dx, dz) / 2;
    let low = Infinity,
      high = -Infinity;
    for (let j = 0; j < rows; ++j)
      for (let i = 0; i < cols; ++i) {
        const p = local(f, (i + 0.5) * dx - f.width / 2, (j + 0.5) * dz - f.depth / 2);
        if (
          neighbors.some((q) => dist(p, q.at) < 1.1 + r) ||
          existing.some((q) => distanceToFrame(p, q) < 0.14 + r)
        )
          return;
        for (const { s } of nearby) {
          const clearance = dist(p, project(p, s.a, s.b)) - s.width / 2;
          // The access graph runs along the pavement 1.4 m behind the curb.
          if (clearance < 0.07 + r || Math.abs(clearance - 1.4) < 0.68 + r) return;
        }
        if (occupied?.(p, r)) return;
        const h = ground(p);
        if (!Number.isFinite(h)) return;
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    for (const x of [-f.width / 2, f.width / 2])
      for (const z of [-f.depth / 2, f.depth / 2]) {
        const h = ground(local(f, x, z));
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    if (high - low < 0.46) return high;
  }

  for (const small of [false, true]) {
    const variant = small ? 'marker' : metro ? 'vestibule' : 'shelter';
    const width = small ? (metro ? 1.08 : 0.96) : metro ? 3.55 : 5.18;
    const depth = small ? 0.2 : metro ? 3.8 : 1.7;
    for (const d of directions) {
      if (Math.hypot(d.x, d.z) < 0.5) continue;
      const back = unit(d);
      const offsets = small ? [1.32, 1.68, -0.99, 2.15] : [1.38 + depth / 2, 2.25 + depth / 2];
      for (const offset of offsets)
        for (const side of small ? [0, 1.6, -1.6, 3, -3] : [0, 1.5, -1.5, 3, -3]) {
          const at = move(move(portal.at, back, offset), across(back), side);
          const frame = { at, back, width, depth };
          const top = inspect(frame);
          if (top === undefined) continue;
          const fixture: Fixture = { ...frame, top, variant };
          // A narrow flag is read from the sidewalk; it has no doorway to reach.
          if (variant === 'marker') return fixture;
          const door = threshold(fixture, portal);
          const steps = Math.max(1, Math.ceil(dist(door, portal.at) / 0.5));
          let clear = true;
          for (let k = 0; k <= steps && clear; k++) {
            const p = mix(portal.at, door, k / steps);
            clear = !occupied?.(p, 0.75) && !existing.some(other => distanceToFrame(p, other) < 0.75);
          }
          if (clear) return fixture;
        }
    }
  }
}

function paveSite(f: Fixture, portal: TransitPortal, call: P | undefined, surfaces: Surfaces) {
  // Continue the street's raised paving across the grass verge and under the
  // shelter. The same patches enter the wheel surface and the native grass mask.
  const half = f.width / 2, deep = f.depth / 2;
  const bearing = Math.atan2(-f.back.x, f.back.z);
  const height = (p: P) => surfaces.ground(p.x, p.z) + 0.202;
  function patch(poly: P[]) {
    for (const part of groundFacets(poly)) surfaces.polygon(part, height, '#aeada2', 'sidewalk', 'sidewalk', bearing);
  }
  function strip(a: P, b: P, width: number) {
    if (dist(a, b) < 0.05) return;
    const n = across(unit({ x: b.x - a.x, z: b.z - a.z }));
    patch([move(a, n, width / 2), move(b, n, width / 2), move(b, n, -width / 2), move(a, n, -width / 2)]);
  }
  patch([local(f, -half, -deep), local(f, half, -deep), local(f, half, deep), local(f, -half, deep)]);
  if (f.variant !== 'marker') strip(portal.at, threshold(f, portal), 1.5);
  if (call) {
    const curb = move(call, { x: -portal.heading.z, z: portal.heading.x }, 1.78);
    strip(curb, portal.at, 3.2);
  }
}

const iron = '#394851',
  enamel = '#d7e0e1',
  timber = '#a77850',
  granite = '#968d81';
function buildFixture(f: Fixture, label: Label, directory: Directory, props: Instances, ground: (p: P) => number, faces: Face[]) {
  const front = opposite(f.back),
    rotation = yaw(f.back);
  function box(x: number, z: number, y: number, w: number, h: number, d: number, color: string) {
    props.add('box', { ...local(f, x, z), y: f.top + y }, { x: w, y: h, z: d }, color, rotation);
  }
  function standing(x: number, z: number, w: number, d: number, height: number, color: string) {
    const p = local(f, x, z),
      bottom = ground(p) - 0.08,
      top = f.top + height;
    props.add('box', { ...p, y: (top + bottom) / 2 }, { x: w, y: top - bottom, z: d }, color, rotation);
  }
  function board(
    x: number,
    z: number,
    y: number,
    w: number,
    h: number,
    n: P,
    art: Art,
    twoSides = false,
  ) {
    const c = local(f, x, z),
      thickness = 0.16;
    props.add('box', { ...c, y: f.top + y }, { x: w + 0.032, y: h + 0.032, z: thickness }, iron, yaw(n));
    for (const normal of twoSides ? [n, opposite(n)] : [n]) {
      faces.push({ at: move(c, normal, thickness / 2 + 0.004), y: f.top + y, normal, w, h, label: art });
    }
  }
  if (f.variant === 'marker') {
    standing(0, 0, 0.105, 0.105, label.metro ? 3.04 : 2.67, iron);
    const w = f.width - 0.06;
    board(0, 0, 2.38, w, 0.34, front, label, true);
    if (directory.rows.length) board(0, 0, 1.65, w, 0.6, front, directory, true);
    if (label.metro) board(0, 0, 2.98, 0.7, 0.5, front, 'M', true);
  } else if (f.variant === 'shelter') {
    // Cantilever roof on rear posts. The long front and both ends stay open.
    for (const x of [-2.16, -0.54, 1.05]) standing(x, 0.55, 0.09, 0.11, 2.64, iron);
    box(-0.55, 0, 2.68, 3.98, 0.12, 1.62, iron);
    box(-0.55, 0, 2.76, 3.92, 0.045, 1.57, enamel);
    for (const x of [-1.34, 0.26]) standing(x, 0.35, 0.095, 0.34, 0.45, iron);
    for (const z of [0.2, 0.38, 0.56]) box(-0.54, z, 0.49, 2.25, 0.075, 0.15, timber);
    for (const y of [0.82, 0.98]) box(-0.54, 0.56, y, 2.25, 0.13, 0.06, timber);
    if (directory.rows.length) board(-0.55, 0.5, 1.68, 2.17, 0.68, front, directory);
    board(-0.52, -0.72, 2.4, 2.26, 0.52, front, label);
    standing(2.07, 0, 0.1, 0.1, 2.62, iron);
    const tangent = across(f.back);
    const approaching = unit({ x: front.x * 0.66 - tangent.x * 0.75, z: front.z * 0.66 - tangent.z * 0.75 });
    board(2.07, 0, 2.39, 0.96, 0.32, approaching, label, true);
  } else {
    // A surface vestibule with twin glazed doors set behind the threshold.
    for (const x of [-1.49, 1.49]) {
      standing(x, 0.3, 0.23, 2.39, 0.63, granite);
      for (const z of [-0.77, 1.34]) standing(x, z, 0.13, 0.13, 2.86, iron);
      box(x, 0.34, 1.74, 0.095, 2.05, 2.17, '#719396');
      box(x, 0.36, 1.38, 0.13, 0.055, 2.2, enamel);
      standing(x, -1.28, 0.22, 1.0, 0.55, granite);
      box(x, -1.28, 0.57, 0.27, 0.075, 1.07, '#bdb3a3');
    }
    standing(0, 1.44, 3.03, 0.15, 2.78, '#68797c');
    for (const x of [-0.65, 0.65]) {
      standing(x, 0.74, 1.23, 0.12, 2.36, iron);
      box(x, 0.66, 1.29, 1.08, 1.97, 0.055, '#87a6aa');
      box(x, 0.624, 0.37, 1.1, 0.14, 0.05, enamel);
      box(x - Math.sign(x) * 0.39, 0.59, 1.16, 0.045, 0.36, 0.065, enamel);
    }
    box(0, 0.27, 2.84, 3.46, 0.17, 2.78, iron);
    box(0, 0.27, 2.95, 3.39, 0.065, 2.72, '#b8c5c6');
    if (directory.rows.length) board(-1.49, 0.29, 1.64, 1.82, 0.68, opposite(across(f.back)), directory, true);
    board(0, -1.08, 2.55, 2.6, 0.53, front, label);
    box(0, -0.86, 3.12, 0.11, 0.34, 0.12, iron);
    board(0, -0.86, 3.52, 1.11, 0.76, front, 'M', true);
  }
}
// The same atlas is built offline in browsers, workers and bare Node. Browser
// text uses local system fonts. The small bitmap face is for canvasless hosts.
const glyphs: Record<string, string> = {
  А: '75575',
  Б: '74657',
  В: '65656',
  Г: '74444',
  Д: '3557d',
  Е: '74647',
  Ё: '74647',
  Ж: 'b5e5b',
  З: '71617',
  И: '99bd9',
  Й: '99bd9',
  К: '55655',
  Л: '35555',
  М: '9ff99',
  Н: '55755',
  О: '75557',
  П: '75555',
  Р: '75644',
  С: '74447',
  Т: '72222',
  У: '55717',
  Ф: '27a72',
  Х: '55255',
  Ц: '999f1',
  Ч: '55711',
  Ш: 'bbbbb',
  Щ: 'bbbF1',
  Ъ: 'c4757',
  Ы: '99dbd',
  Ь: '44657',
  Э: '71317',
  Ю: '9dbb9',
  Я: '75355',
  D: '65556',
  F: '74644',
  G: '74657',
  I: '72227',
  J: '11157',
  L: '44447',
  N: '9db99',
  Q: '75573',
  R: '75655',
  S: '74617',
  U: '55557',
  V: '55552',
  W: '99ff9',
  Y: '55222',
  Z: '71247',
  '0': '75557',
  '1': '26227',
  '2': '71247',
  '3': '71317',
  '4': '55711',
  '5': '74617',
  '6': '74657',
  '7': '71222',
  '8': '75757',
  '9': '75717',
  '-': '00700',
  '—': '00f00',
  '/': '11244',
  '.': '00002',
  '·': '00200',
  '«': '03630',
  '»': '06360',
  ' ': '00000',
};
for (const [i, c] of [...'ABCEHKMOPTX'].entries()) glyphs[c] = glyphs['АВСЕНКМОРТХ'[i]];

const tileW = 512,
  tileH = 128;
function makePage(labels: Art[]) {
  const cols = Math.min(2, labels.length),
    width = tileW * cols;
  const height = THREE.MathUtils.ceilPowerOfTwo(tileH * Math.ceil(labels.length / cols));
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : typeof document !== 'undefined'
        ? document.createElement('canvas')
        : undefined;
  if (canvas) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas?.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
    | undefined;
  const pixels = ctx ? undefined : new Uint8Array(width * height * 4);
  function rect(x: number, y: number, w: number, h: number, color: string) {
    if (ctx) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      return;
    }
    const rgb = parseInt(color.slice(1), 16);
    for (let j = Math.max(0, Math.floor(y)); j < Math.min(height, Math.ceil(y + h)); j++)
      for (let i = Math.max(0, Math.floor(x)); i < Math.min(width, Math.ceil(x + w)); i++) {
        const k = (j * width + i) * 4;
        pixels![k] = rgb >> 16;
        pixels![k + 1] = rgb >> 8;
        pixels![k + 2] = rgb;
        pixels![k + 3] = 255;
      }
  }
  function words(value: string, x: number, y: number, limit: number, size: number, color: string) {
    if (ctx) {
      ctx.font = '600 ' + size + 'px Arial, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(value, x, y, limit);
    } else {
      const chars = [...value.toUpperCase()],
        cellY = size / 6,
        cellX = Math.min(cellY, limit / Math.max(1, chars.length * 5));
      for (const [i, c] of chars.entries()) {
        const rows = glyphs[c] ?? '72102';
        for (let j = 0; j < 5; j++)
          for (let k = 0; k < 4; k++)
            if (parseInt(rows[j], 16) & (8 >> k))
              rect(x + (5 * i + k) * cellX, y + (j - 2.5) * cellY, cellX, cellY, color);
      }
    }
  }
  // Polygon follows the flared legs and open centre of the Moscow metro M.
  const mark = [
    [0, 1],
    [0.22, 0.04],
    [0.5, 0.57],
    [0.78, 0.04],
    [1, 1],
    [0.74, 1],
    [0.73, 0.9],
    [0.78, 0.9],
    [0.7, 0.57],
    [0.5, 0.94],
    [0.3, 0.57],
    [0.22, 0.9],
    [0.27, 0.9],
    [0.26, 1],
  ];
  function metroM(x: number, y: number, w: number, h: number) {
    for (let i = 0; i < h; i++) {
      const scan = (i + 0.5) / h,
        cuts: number[] = [];
      for (let j = 0; j < mark.length; j++) {
        const a = mark[j],
          b = mark[(j + 1) % mark.length];
        if (a[1] > scan !== b[1] > scan) cuts.push(a[0] + ((b[0] - a[0]) * (scan - a[1])) / (b[1] - a[1]));
      }
      cuts.sort((a, b) => a - b);
      for (let j = 0; j + 1 < cuts.length; j += 2)
        rect(x + cuts[j] * w, y + i, (cuts[j + 1] - cuts[j]) * w, 1, '#da222c');
    }
  }
  for (const [i, label] of labels.entries()) {
    const x = (i % cols) * tileW,
      y = Math.floor(i / cols) * tileH;
    rect(x, y, tileW, tileH, '#f1f1e9');
    if (label === 'M') {
      metroM(x + 40, y + 9, tileW - 80, tileH - 24);
      continue;
    }
    if ('rows' in label) {
      rect(x, y, tileW, tileH, '#213943');
      rect(x, y, 10, tileH, '#f3bd46');
      words(label.title, x + 23, y + 20, 473, 28, '#f7cb60');
      const lineH = 84 / Math.max(1, label.rows.length);
      label.rows.forEach((row, i) => words(row, x + 23, y + 37 + (i + 0.5) * lineH,
        473, Math.min(34, lineH * 0.87), '#f9f8ee'));
      continue;
    }
    rect(x + 1, y + 1, 106, tileH - 2, label.metro ? '#f1f1e9' : '#175379');
    if (label.metro) metroM(x + 9, y + 33, 89, 61);
    else {
      rect(x + 25, y + 27, 57, 65, '#ffffff');
      rect(x + 30, y + 39, 47, 24, '#175379');
      rect(x + 29, y + 88, 10, 10, '#ffffff');
      rect(x + 69, y + 88, 10, 10, '#ffffff');
      rect(x + 32, y + 74, 9, 7, '#175379');
      rect(x + 66, y + 74, 9, 7, '#175379');
      rect(x + 42, y + 31, 23, 4, '#175379');
    }
    const accent = /^#[0-9a-f]{6}$/i.test(label.color) ? label.color : '#24577a';
    rect(x + 108, y + 8, 6, 49, accent);
    if (label.badge) {
      rect(x + 403, y + 6, 100, 53, '#f4c04c');
      words(label.badge, x + 416, y + 33, 75, 38, '#23333a');
    }
    words(label.codes, x + 124, y + 34, label.badge ? 266 : 372, 35, '#253d4a');
    words(label.name, x + 124, y + 84, 374, 42, '#17292f');
  }
  const texture =
    ctx && canvas ? new THREE.CanvasTexture(canvas) : new THREE.DataTexture(pixels!, width, height);
  texture.flipY = true;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { texture, cols, width, height };
}

function addSigns(group: THREE.Group, faces: Face[]) {
  const byArt = new Map<Face['label'], Face[]>();
  for (const face of faces) {
    const list = byArt.get(face.label);
    if (list) list.push(face);
    else byArt.set(face.label, [face]);
  }
  const keys = [...byArt.keys()];
  for (let page = 0; page < keys.length; page += 32) {
    const arts = keys.slice(page, page + 32),
      { texture, cols, width, height } = makePage(arts);
    const positions: number[] = [],
      normals: number[] = [],
      uvs: number[] = [],
      indices: number[] = [];
    for (const [i, k] of arts.entries()) {
      const x = (i % cols) * tileW,
        y = Math.floor(i / cols) * tileH;
      const l = (x + 1.5) / width,
        r = (x + tileW - 1.5) / width,
        b = 1 - (y + tileH - 1.5) / height,
        t = 1 - (y + 1.5) / height;
      for (const f of byArt.get(k)!) {
        const index = positions.length / 3,
          right = across(f.normal);
        for (const [sx, sy] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          const p = move(f.at, right, (sx * f.w) / 2);
          positions.push(p.x, f.y + (sy * f.h) / 2, p.z);
          normals.push(f.normal.x, 0, f.normal.z);
        }
        uvs.push(l, b, r, b, r, t, l, t);
        indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ map: texture, roughness: 0.82, metalness: 0.04 }),
    );
    mesh.name = 'Transit signs';
    group.add(mesh);
  }
}

/** Adds solid fixtures to the caller's instance batch. The returned group owns the printed sign faces. */
export function transitScene(
  t: ConnectedTransit,
  props: Instances,
  ground: (p: P) => number,
  occupied?: (p: P, radius: number) => boolean,
  city?: { plan: District; surfaces: Surfaces },
): THREE.Group {
  const group = new THREE.Group(),
    faces: Face[] = [],
    reserved: Frame[] = [];
  group.name = 'Public transport';
  const calls = new Map<string, P>();
  for (const run of t.runs ?? []) for (const call of run.calls) for (const id of call.portalIds) calls.set(id, call.at);
  const sites = new Map<string, TransitPortal[]>(),
    lines = new Map(t.lines.map((l) => [l.id, l]));
  for (const p of t.portals) {
    const ps = sites.get(p.siteId);
    if (ps) ps.push(p);
    else sites.set(p.siteId, [p]);
  }
  const fixtures = new Map<string, Fixture>();
  for (const [siteId, ps] of sites) {
    const f = chooseFixture(ps[0], t, reserved, ground, occupied);
    if (f) {
      fixtures.set(siteId, f);
      reserved.push(f);
    }
  }
  const guides = transitWayfinding(t, new Set(fixtures.keys()));
  const labels = new Map<string, Label>();
  const placed = [];
  for (const [siteId, ps] of sites) {
    const p = ps[0], f = fixtures.get(siteId);
    placed.push({ siteId, variant: f?.variant ?? 'unplaced', at: f?.at ?? p.at });
    if (!f) continue;
    const guide = guides.get(siteId)!;
    const metro = p.kind === 'metro-entrance', ls = ps.map(q => lines.get(q.lineId));
    const codes = [...new Set(ls.map((l, i) => l?.code || ps[i].lineId))].join(' · ');
    const color = ls[0]?.color ?? '#24577a';
    const badge = metro ? String(guide.exit) : guide.platforms[0]?.index;
    const key = JSON.stringify([metro, p.name, codes, color, badge]);
    let label = labels.get(key);
    if (!label) {
      label = { metro, name: p.name, codes, color, badge };
      labels.set(key, label);
    }
    const metres = (distance: number) => Math.round(distance) + ' м';
    const services = (site: string) => guides.get(site)!.services.map(s => s.code + ' · ' + (s.next ?? 'Высадка'));
    const rows = metro ? guide.platforms.flatMap(platform =>
      services(platform.siteId).map(service => platform.index + '   ' + service + '   ' + metres(platform.distanceM))
    ) : services(siteId);
    const platform = guide.platforms[0];
    if (!metro && platform) rows.push('Метро «' + platform.station + '» · выход ' + platform.exit + ' · ' + metres(platform.distanceM));
    if (city) {
      paveSite(f, p, metro ? undefined : calls.get(p.id), city.surfaces);
      f.top += 0.202;
    }
    buildFixture(f, label, { title: metro ? 'К остановкам автобуса' : 'Следующая остановка', rows }, props, ground, faces);
  }
  group.userData.sites = placed;
  addSigns(group, faces);
  if (city) group.add(transportMarkings(city.plan, city.surfaces));
  return group;
}
