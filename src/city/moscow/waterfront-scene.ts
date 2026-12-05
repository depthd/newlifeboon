import type { ShorePlanting } from './shore-planting.ts';
import { dist, inside } from './geometry.ts';
import type { Instances, Surfaces } from './scene-geometry.ts';
import type { Waterfront, WaterfrontPoint as P3, WaterfrontRoad, WaterfrontStrip } from './waterfront.ts';

type Material = NonNullable<Parameters<Surfaces['triangle']>[4]>;
type Section = { p: P3; nx: number; nz: number; m: number };
const up = (p: P3, h: number): P3 => ({ ...p, y: p.y + h });
const lerp = (a: P3, b: P3, t: number): P3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
function sections(ps: P3[]): Section[] {
  const edges = ps.slice(1).map((b, i) => {
    const a = ps[i],
      d = dist(a, b);
    return { nx: (a.z - b.z) / d, nz: (b.x - a.x) / d, d };
  });
  let m = 0;
  return ps.map((p, i) => {
    const a = edges[Math.max(0, i - 1)],
      b = edges[Math.min(edges.length - 1, i)];
    if (i) m += a.d;
    const scale = 1 / Math.max(0.45, 1 + a.nx * b.nx + a.nz * b.nz);
    return { p, m, nx: (a.nx + b.nx) * scale, nz: (a.nz + b.nz) * scale };
  });
}
const offset = (s: Section, side: number, rise = 0): P3 => ({
  x: s.p.x + s.nx * side,
  y: s.p.y + rise,
  z: s.p.z + s.nz * side,
});
function here(ss: Section[], m: number): Section {
  let lo = 0,
    hi = ss.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ss[mid].m <= m) lo = mid;
    else hi = mid;
  }
  const a = ss[lo],
    b = ss[hi],
    t = Math.max(0, Math.min(1, (m - a.m) / (b.m - a.m)));
  return { m, p: lerp(a.p, b.p, t), nx: a.nx + (b.nx - a.nx) * t, nz: a.nz + (b.nz - a.nz) * t };
}

/** Road tops and wheel contacts use the same triangles. Vertical faces, undersides, water
 * and posts are visual geometry; the riverbed provides the physical bottom. All y are absolute. */
export function waterfrontScene(
  w: Waterfront,
  surfaces: Surfaces,
  props: Instances,
  planting: ShorePlanting[] = [],
) {
  const railSegments: { a: P3; b: P3 }[] = [];
  const mesh = surfaces.paint;
  function top(a: P3, b: P3, c: P3, d: P3, tint: string, material?: Material, cover = material) {
    surfaces.triangle(a, b, c, tint, material, cover);
    surfaces.triangle(a, c, d, tint, material, cover);
  }
  function box(p: P3, x: number, y: number, z: number, color: string, yaw = 0) {
    props.add('box', p, { x, y, z }, color, yaw);
  }
  function verticalBeam(a: P3, b: P3, width: number, height: number, color: string) {
    const len = dist(a, b);
    if (len < 0.001) return;
    const nx = ((a.z - b.z) * width) / (2 * len),
      nz = ((b.x - a.x) * width) / (2 * len);
    const p = (v: P3, k: number, h: number) => ({ x: v.x + k * nx, y: v.y + h, z: v.z + k * nz });
    const al = p(a, -1, 0),
      ar = p(a, 1, 0),
      bl = p(b, -1, 0),
      br = p(b, 1, 0);
    const A = up(al, height),
      B = up(bl, height),
      C = up(br, height),
      D = up(ar, height);
    mesh.quad(A, B, C, D, color);
    mesh.quad(al, bl, B, A, color);
    mesh.quad(br, ar, D, C, color);
    mesh.quad(al, A, D, ar, color);
    mesh.quad(bl, br, C, B, color);
  }
  // Bank facets can be twisted or vertical. The same diagonal is used for paint and contact.
  for (const s of w.banks) {
    const [a, b, c, d] = s.points;
    if (Math.abs(a.z - d.z) < 0.001 && Math.abs(a.x - d.x) < 0.001) {
      const palette = ['#7f7974', '#8e817a', '#8c827a', '#9c8c84', '#a1938a'];
      const courses = Math.max(2, Math.ceil(Math.max(a.y - d.y, b.y - c.y) / 0.56));
      const blocks = Math.ceil(dist(a, b) / 1.75);
      for (let row = 0; row < courses; row++) {
        const coursesAt = (t: number, rise: number) => lerp(lerp(d, c, t), lerp(a, b, t), rise / courses);
        for (let block = 0; block <= blocks; block++) {
          const x = Math.max(0, (block - (row % 2) * 0.5) / blocks);
          const next = Math.min(1, (block + 1 - (row % 2) * 0.5) / blocks);
          if (next <= x) continue;
          mesh.quad(coursesAt(x, row), coursesAt(next, row),
            coursesAt(next, row + 1), coursesAt(x, row + 1), palette[(block * 7 + row * 3) % palette.length]);
        }
      }
      verticalBeam(a, b, 0.46, 0.16, '#b4a69e');
    } else if (s.finish === 'revetment' || s.finish === 'granite' || s.finish === 'terrace') {
      const color = s.finish === 'terrace' ? '#aca59a' : s.finish === 'granite' ? '#978c83' : '#777b70';
      surfaces.coloured(() => top(a, b, c, d, color, 'sidewalk'));
      if (s.finish === 'terrace') {
        const n = Math.ceil(dist(a, b) / 2.3);
        for (let i = 0; i < n; i++) {
          const x = i / n;
          verticalBeam(up(lerp(a, b, x), 0.01), up(lerp(d, c, x), 0.01), 0.028, 0.008, '#969184');
        }
        verticalBeam(up(a, 0.013), up(b, 0.013), 0.32, 0.015, '#bbafa2');
      }
      if (s.finish !== 'revetment') continue;
      const n = Math.ceil(dist(a, b) / 4.6);
      for (let i = 0; i < n; i++) {
        const x = (i + 0.22 + 0.56 * ((i * 0.618) % 1)) / n;
        const p = lerp(lerp(a, b, x), lerp(d, c, x), 0.38 + 0.22 * (i % 3));
        const size = 0.35 + 0.18 * ((i * 3) % 4);
        box(up(p, -0.07), size, 0.23 + size * 0.31, size * 0.87, i % 2 ? '#8a8b7f' : '#6a7066', i * 0.73);
      }
    } else {
      top(a, b, c, d, '#89936e', 'grass');
      if (s.id.startsWith('bank-7-')) {
        const phase = a.x * 0.173;
        if (Math.sin(phase * 0.57) < -0.31) continue;
        for (let i = 0; i < 3; i++) {
          const x = 0.17 + i * 0.27;
          const fraction = 0.25 + 0.42 * (0.5 + 0.5 * Math.sin(phase + i * 2.39));
          // Interpolate on the drawn diagonal so roots follow the bank face.
          const p = fraction < x
            ? lerp(lerp(a, b, (x - fraction) / (1 - fraction)), c, fraction)
            : lerp(lerp(a, d, (fraction - x) / (1 - x)), c, x);
          const size = 0.57 + 1.15 * Math.abs(Math.sin(phase + i));
          props.add('crown', up(p, size * 0.24), { x: size * 1.28, y: size * 0.85, z: size },
            i === 1 ? '#75875d' : '#687b56', phase);
        }
      }
    }
  }
  const water = w.water.points,
    half = water.length / 2;
  for (let i = 1; i < half; i++) {
    const a = water[i - 1],
      b = water[i],
      c = water[water.length - 1 - i],
      d = water[water.length - i];
    top(up(a, -2.8), up(b, -2.8), up(c, -2.8), up(d, -2.8), '#596557', 'grass');
    // Deeper channel and softer littoral bands, aligned to the actual bank samples.
    const bands = [0, 0.09, 0.28, 0.74, 0.92, 1],
      colors = ['#4d7271', '#496e6e', '#466b6d', '#4a7070', '#507473'];
    for (let k = 1; k < bands.length; k++) {
      const lo = bands[k - 1],
        hi = bands[k];
      top(lerp(a, d, lo), lerp(b, c, lo), lerp(b, c, hi), lerp(a, d, hi), colors[k - 1], undefined, 'sidewalk');
    }
    for (let j = 0; j < 2; j++) {
      const t = 0.14 + 0.72 * ((i * 0.618034 + j * 0.3727) % 1);
      const u = lerp(lerp(a, d, t), lerp(b, c, t), 0.12 + 0.32 * j);
      const v = { ...u, x: u.x + 2.2 + ((i * 3 + j) % 7), z: u.z - 0.22 };
      const q = up(u, 0.015),
        r = up(v, 0.015);
      mesh.tri(q, { ...q, z: q.z + 0.075 }, r, '#69908d');
    }
  }
  if (w.plaza) {
    const [a, b, c, d] = w.plaza.points;
    top(a, b, c, d, '#bab5a9', 'sidewalk');
    // Paving joints follow the quadrilateral, including a slightly sinuous frontage.
    for (let i = 1; i < 6; i++)
      verticalBeam(up(lerp(a, b, i / 6), 0.004), up(lerp(d, c, i / 6), 0.004), 0.035, 0.004, '#94958a');
  }
  for (const c of w.piers) {
    const height = c.topY - c.baseY,
      p = { x: c.at.x, y: c.baseY + height / 2, z: c.at.z };
    if (c.kind === 'abutment') {
      box(p, c.widthM, height, c.depthM, '#888986');
      box(up(p, height / 2 - 0.18), c.widthM + 0.16, 0.36, c.depthM + 0.18, '#aaa8a1');
      continue;
    }
    const shaft = c.widthM * 0.34;
    for (const side of [-1, 1]) {
      const foot = { ...p, x: p.x + side * c.widthM * 0.29 };
      box(foot, shaft, height, c.depthM, '#898d89');
      box({ ...foot, y: c.topY - 0.12 }, shaft * 0.84, 0.24, c.depthM + 0.25, '#484f4c');
    }
    box({ ...p, y: c.topY - 0.49 }, c.widthM + 1.7, 0.62, c.depthM + 0.65, '#a1a39d');
    const wet = inside(c.at, water);
    box({ ...p, y: wet ? water[0].y - 0.12 : c.baseY + 0.32 },
      c.widthM + 0.45, 0.68, c.depthM + 0.6, '#737b77');
    if (!wet && c.topY > 1.65) {
      for (const side of [-1, 1]) {
        const x = p.x + side * c.widthM * 0.29, z = p.z;
        const a = { x: x - shaft / 2, z: z - c.depthM / 2, y: 0 };
        const b = { ...a, x: x + shaft / 2 };
        const d = { ...a, z: z + c.depthM / 2 };
        const e = { ...b, z: d.z };
        railSegments.push({ a, b }, { a: b, b: e }, { a: e, b: d }, { a: d, b: a });
      }
    }
  }
  const crossed = new Set(w.crossings.map((c) => c.pathId));
  const roadShapes = w.roads.map((r) => ({ r, ss: sections(r.points) }));
  function exposed(roadId: string, p: P3) {
    // Leave openings beside merging ramps and any level crossing.
    for (const c of w.crossings) {
      if (c.roadId !== roadId) continue;
      const x = (c.a.x + c.b.x) / 2,
        z = (c.a.z + c.b.z) / 2;
      if (Math.hypot(x - p.x, z - p.z) < dist(c.a, c.b) / 2 + 4) return false;
    }
    for (const { r } of roadShapes) {
      if (r.id === roadId) continue;
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1],
          b = r.points[i],
          dx = b.x - a.x,
          dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
        if (
          Math.abs(p.y - a.y - (b.y - a.y) * t) < 0.8 &&
          Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz) < r.widthM / 2 + 0.5
        )
          return false;
      }
    }
    return true;
  }
  function pavement(s: WaterfrontStrip, ss: Section[], color: string, material: Material, depth: number) {
    const half = s.widthM / 2;
    for (let i = 1; i < ss.length; i++) {
      const a = ss[i - 1],
        b = ss[i];
      const l = offset(a, -half),
        r = offset(a, half),
        L = offset(b, -half),
        R = offset(b, half);
      top(l, L, R, r, color, material);
      if (!depth) continue;
      const u = up(l, -depth),
        v = up(L, -depth),
        y = up(r, -depth),
        z = up(R, -depth);
      mesh.quad(u, y, z, v, '#68706e');
      mesh.quad(l, u, v, L, '#969d99');
      mesh.quad(r, R, z, y, '#8b9390');
      if (depth >= 0.5) {
        for (const side of [-1, 1]) {
          const run = side * half * 0.72;
          verticalBeam(offset(a, run, -depth + 0.07), offset(b, run, -depth + 0.07),
            Math.min(0.52, half * 0.23), depth * 0.32, '#656d69');
        }
      }
      if (i === 1) mesh.quad(l, r, y, u, '#818987');
      if (i === ss.length - 1) mesh.quad(L, v, z, R, '#818987');
    }
  }
  function railing(id: string, ss: Section[], side: number, depth: number, cycle: boolean) {
    const end = ss[ss.length - 1].m;
    let previous: P3 | undefined;
    for (let m = 0; m < end; m += 3.8) {
      const s = here(ss, m),
        p = offset(s, side),
        overWater = inside(p, water);
      if (m < 5 || m > end - 5 || (!overWater && p.y - depth < 1.1) || !exposed(id, p)) {
        previous = undefined;
        continue;
      }
      const height = cycle ? 1.32 : 1.04;
      box(up(p, height / 2), 0.12, height, 0.13, '#6d7773');
      if (previous) {
        railSegments.push({ a: previous, b: p });
        verticalBeam(up(previous, height - 0.09), up(p, height - 0.09), 0.11, 0.095, '#a4aaa4');
        if (cycle) {
          verticalBeam(up(previous, 0.2), up(p, 0.2), 0.072, 0.075, '#828b86');
          for (let i = 1; i < 9; i++)
            box(up(lerp(previous, p, i / 9), 0.7), 0.035, 0.94, 0.035, '#727e76');
        } else {
          verticalBeam(up(previous, 0.55), up(p, 0.55), 0.13, 0.26, '#87928c');
          verticalBeam(up(previous, 0.62), up(p, 0.62), 0.16, 0.05, '#a4aba4');
          verticalBeam(previous, p, 0.24, 0.24, '#aaa99d');
        }
      }
      previous = p;
    }
  }
  function stripe(ss: Section[], side: number, width: number, from: number, to: number, color: string) {
    if (to - from < 0.025) return;
    let a = here(ss, from);
    const draw = (b: Section) => {
      top(
        offset(a, side - width / 2, 0.006),
        offset(b, side - width / 2, 0.006),
        offset(b, side + width / 2, 0.006),
        offset(a, side + width / 2, 0.006),
        color,
        'marking',
      );
      a = b;
    };
    // Preserve all intermediate height and heading knots even for a solid line.
    for (let j = 0; j < ss.length; j++) {
      const b = ss[j];
      if (b.m > from + 0.001 && b.m < to - 0.001) draw(b);
    }
    draw(here(ss, to));
  }
  function laneMark(
    r: WaterfrontRoad,
    ss: Section[],
    side: number,
    width: number,
    dash: number,
    gap: number,
    color: string,
  ) {
    const end = ss[ss.length - 1].m;
    const cuts = [...r.markingGaps, { fromM: end, toM: end }];
    let head = 0;
    for (const cut of cuts) {
      if (cut.fromM > head) {
        if (!gap) stripe(ss, side, width, head, cut.fromM, color);
        else
          for (let m = Math.floor(head / (dash + gap)) * (dash + gap); m < cut.fromM; m += dash + gap)
            stripe(ss, side, width, Math.max(head, m), Math.min(m + dash, cut.fromM), color);
      }
      head = Math.max(head, cut.toM);
    }
  }
  for (const { r, ss } of roadShapes) {
    pavement(r, ss, '#4e5353', 'asphalt', r.deckDepthM);
    if (r.kind === 'bridge') {
      for (const bearing of w.piers.filter((p) => p.roadId === r.id && p.kind === 'abutment')) {
        const s = ss.findIndex(({ p }) => p.z <= bearing.at.z);
        if (s <= 0) continue;
        const a = ss[s - 1], b = ss[s];
        const m = a.m + (b.m - a.m) * (a.p.z - bearing.at.z) / (a.p.z - b.p.z);
        const from = here(ss, m - 0.11), to = here(ss, m + 0.11), edge = r.widthM / 2 - 0.095;
        // The elastomer and steel joint sits flush in the asphalt, under the lane paint.
        top(offset(from, -edge, 0.003), offset(to, -edge, 0.003),
          offset(to, edge, 0.003), offset(from, edge, 0.003), '#3a403f');
      }
      for (let m = 30; m < ss[ss.length - 1].m - 12; m += 42)
        for (const side of [-1, 1]) {
          const arm = here(ss, m),
            at = offset(arm, side * (r.widthM / 2 + 0.12));
          if (!exposed(r.id, at)) continue;
          box(up(at, 3.98), 0.16, 7.96, 0.16, '#727a77');
          const head = offset(arm, side * (r.widthM / 2 - 1.6), 7.92);
          verticalBeam(up(at, 7.87), head, 0.1, 0.08, '#747c77');
          box(head, 0.54, 0.11, 0.34, '#d7cba7');
        }
    }
    if (r.centerMark === 'double-solid')
      for (const s of [-0.15, 0.15]) laneMark(r, ss, s, 0.13, 0, 0, '#e1dfd3');
    if (r.centerMark === 'broken') laneMark(r, ss, 0, 0.12, 3, 6, '#dfdfd5');
    if (r.laneMark === 'broken')
      for (const side of [-1, 1]) laneMark(r, ss, (side * r.widthM) / 4, 0.12, 3, 6, '#dfdfd5');
    for (const side of [-1, 1]) {
      laneMark(r, ss, side * (r.widthM / 2 - 0.23), 0.13, 0, 0, '#d4d4c8');
      if (r.deckDepthM) railing(r.id, ss, side * (r.widthM / 2 - 0.12), r.deckDepthM, false);
    }
  }
  for (const p of w.paths) {
    if (crossed.has(p.id)) continue;
    const ss = sections(p.points),
      bike = p.kind === 'bike',
      end = ss[ss.length - 1].m;
    if (bike) surfaces.coloured(() => pavement(p, ss, '#995e50', 'asphalt', p.deckDepthM ?? 0));
    else pavement(p, ss, '#b8b1a3', 'sidewalk', p.deckDepthM ?? 0);
    if (bike)
      for (let m = 2; m < end - 2; m += 7) stripe(ss, 0, 0.075, m, Math.min(m + 1.3, end - 1), '#d0b8a6');
    if (p.deckDepthM)
      for (const side of [-1, 1])
        railing('path:' + p.id, ss, side * (p.widthM / 2 - 0.1), p.deckDepthM, true);
  }
  for (const c of w.crossings) {
    const ss = sections([c.a, c.b]),
      m = ss[1].m;
    if (c.control === 'signals') {
      // Hardware is neutral; signal timing belongs to the traffic system.
      for (const [s, k] of [
        [ss[0], 1],
        [ss[1], -1],
      ] as const) {
        const edge = offset(s, k * (c.widthM / 2 + 0.63)),
          fx = -s.nz * k,
          fz = s.nx * k;
        const p = { x: edge.x + fx * 0.6, y: edge.y, z: edge.z + fz * 0.6 };
        box(up(p, 1.08), 0.075, 2.16, 0.075, '#828b87');
        box(up(p, 2.04), 0.19, 0.53, 0.19, '#384341');
        for (const [dy, col] of [
          [0.15, '#653e3b'],
          [0, '#65583a'],
          [-0.15, '#385548'],
        ] as const) {
          const q = { x: p.x + 0.107 * fx, y: p.y + 2.04 + dy, z: p.z + 0.107 * fz };
          box(q, 0.112, 0.082, 0.022, col, Math.atan2(fx, fz));
        }
      }
    }
    if (c.kind === 'bike') {
      for (const side of [-1, 1])
        for (let s = 0.1; s < m - 0.08; s += 0.8)
          stripe(ss, side * (c.widthM / 2 - 0.2), 0.4, s, Math.min(m, s + 0.4), '#eceade');
    } else {
      const n = Math.max(1, Math.floor(m / 1.05)),
        pitch = m / n;
      for (let i = 0; i < n; i++)
        stripe(ss, 0, c.widthM, 0.22 * pitch + i * pitch, 0.72 * pitch + i * pitch, '#e9e7da');
    }
  }

  // Metal parapets on a granite plinth. Break them at low bridge landings.
  const barriers = [...w.roads, ...w.paths.filter((p) => p.deckDepthM)];
  function occupied(p: P3, clearTop: number) {
    for (const b of barriers)
      for (let i = 1; i < b.points.length; i++) {
        const a = b.points[i - 1],
          v = b.points[i],
          radius = b.widthM / 2 + 1.4;
        if (
          p.x < Math.min(a.x, v.x) - radius ||
          p.x > Math.max(a.x, v.x) + radius ||
          p.z < Math.min(a.z, v.z) - radius ||
          p.z > Math.max(a.z, v.z) + radius
        )
          continue;
        const dx = v.x - a.x,
          dz = v.z - a.z,
          t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
        const y = a.y + (v.y - a.y) * t;
        if (
          y > p.y - 0.4 &&
          y - p.y < clearTop &&
          Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) < radius
        )
          return true;
      }
    return false;
  }
  function quayRailing(ss: Section[], isExposed: (p: P3) => boolean, baseRise: number) {
    let previous: P3 | undefined;
    const end = ss[ss.length - 1].m;
    for (let m = 0.65; m < end; m += 3.8) {
      const p = up(here(ss, m).p, baseRise);
      if (!isExposed(p)) {
        previous = undefined;
        continue;
      }
      box(up(p, 0.48), 0.095, 0.96, 0.095, '#454e4b');
      if (previous) {
        railSegments.push({ a: previous, b: p });
        verticalBeam(up(previous, 0.88), up(p, 0.88), 0.09, 0.075, '#55605b');
        verticalBeam(up(previous, 0.18), up(p, 0.18), 0.055, 0.052, '#4e5853');
        for (let i = 1; i < 6; i++) box(up(lerp(previous, p, i / 6), 0.54), 0.034, 0.68, 0.034, '#58635c');
      }
      previous = p;
    }
  }
  quayRailing(sections(w.quayEdge), (p) => !occupied(p, 2), 0.16);
  const terraces = w.banks.filter((b) => b.finish === 'granite' && b.id.startsWith('bank-1-'));
  if (terraces.length) {
    const upperEdge = sections([terraces[0].points[3], ...terraces.map((s) => s.points[2])]);
    const lowerEdge = sections([terraces[0].points[0], ...terraces.map((s) => s.points[1])]);
    quayRailing(upperEdge, (p) => {
      const from = upperEdge[0].p.x, to = upperEdge.at(-1)!.p.x;
      const low = here(lowerEdge, (p.x - from) / (to - from) * lowerEdge.at(-1)!.m);
      return p.y - low.p.y > 0.46;
    }, 0.03);
  }
  // Promenade luminaires occupy the verge and clear the whole bridge soffit.
  for (const path of w.paths) {
    const onFarBank = path.id === 'far-walk-west' || path.id === 'far-walk-east';
    if (path.kind !== 'walk' || (!path.id.startsWith('walk-bank-') && !onFarBank)) continue;
    const ss = sections(path.points),
      finish = ss[ss.length - 1].m;
    const side = onFarBank ? 1 : -1;
    for (let m = 16; m < finish - 7; m += 34) {
      const s = here(ss, m),
        p = offset(s, side * (path.widthM / 2 + 1.2));
      if (occupied(p, 6.6)) continue;
      box(up(p, 0.18), 0.3, 0.36, 0.3, '#686d65');
      box(up(p, 2.67), 0.107, 5.25, 0.107, '#565f5b');
      const head = offset(s, side * (path.widthM / 2 + 0.55), 5.24);
      verticalBeam(up(p, 5.19), up(head, -0.05), 0.09, 0.08, '#59615b');
      box(head, 0.55, 0.13, 0.36, '#565e59');
      box(up(head, -0.076), 0.47, 0.025, 0.27, '#f3dfb2');
    }
  }

  for (const f of planting) {
    const p = { ...f.at, y: -0.09 },
      yaw = -f.heading,
      h = f.height;
    if (f.kind === 'bench') {
      for (const side of [-0.65, 0.65]) {
        const at = { x: p.x + side * Math.cos(yaw), z: p.z - side * Math.sin(yaw), y: 0.16 };
        box(at, 0.09, 0.43, 0.48, '#55605c', yaw);
      }
      box(up(p, 0.48), 1.85, 0.095, 0.46, '#a18058', yaw);
      const back = { x: p.x - Math.sin(f.heading) * 0.2, z: p.z + Math.cos(f.heading) * 0.2, y: p.y + 0.72 };
      box(back, 1.85, 0.28, 0.065, '#967650', yaw);
      continue;
    }
    if (f.kind === 'linden') continue; // The native renderer supplies the linden trees.
    props.add('trunk', up(p, h * 0.29), { x: 0.29, y: h * 0.59, z: 0.29 }, '#776e59');
    for (let i = 0; i < 4; i++) {
      const a = i * 2.39 + f.heading,
        spread = i ? f.radius * 0.46 : 0;
      const at = {
        x: p.x + Math.cos(a) * spread,
        z: p.z + Math.sin(a) * spread,
        y: p.y + h * (i ? 0.59 : 0.77),
      };
      props.add(
        'crown',
        at,
        { x: 1.55 * f.radius, y: h * 0.55, z: 1.45 * f.radius },
        ['#77835d', '#70815b', '#839367', '#77895c'][i],
        a,
      );
    }
  }
  for (const sign of w.signs) {
    const p = sign.at,
      h = sign.faceYaw,
      fx = Math.cos(h),
      fz = Math.sin(h);
    box(up(p, 1.31), 0.075, 2.62, 0.075, '#828b88');
    const face = (x: number, y: number, d: number): P3 => ({
      x: p.x + fz * x + fx * d,
      y: p.y + 2.4 + y,
      z: p.z - fx * x + fz * d,
    });
    function disc(radius: number, forward: number, tint: string) {
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12,
          b = a + Math.PI / 12;
        mesh.tri(
          face(0, 0, forward),
          face(radius * Math.cos(a), radius * Math.sin(a), forward),
          face(radius * Math.cos(b), radius * Math.sin(b), forward),
          tint,
        );
      }
    }
    function stroke(x: number, y: number, u: number, v: number, thick: number, col: string, d = 0.065) {
      const len = Math.hypot(u - x, v - y),
        nx = (-(v - y) * thick) / len / 2,
        ny = ((u - x) * thick) / len / 2;
      mesh.quad(
        face(x + nx, y + ny, d),
        face(u + nx, v + ny, d),
        face(u - nx, v - ny, d),
        face(x - nx, y - ny, d),
        col,
      );
    }
    disc(0.32, -0.04, '#8a9490');
    disc(0.321, 0.04, '#e7e8df');
    disc(0.299, 0.05, '#2873a8');
    for (const cx of [-0.132, 0.142])
      for (let i = 0; i < 14; i++) {
        const a = (i * 2 * Math.PI) / 14,
          b = ((i + 1) * 2 * Math.PI) / 14;
        stroke(
          cx + 0.073 * Math.cos(a),
          -0.068 + 0.073 * Math.sin(a),
          cx + 0.073 * Math.cos(b),
          -0.068 + 0.073 * Math.sin(b),
          0.016,
          '#f3f5e9',
        );
      }
    for (const [x, y, u, v] of [
      [-0.132, -0.068, -0.057, 0.042],
      [-0.057, 0.042, 0.016, -0.068],
      [0.016, -0.068, -0.132, -0.068],
      [0.016, -0.068, 0.097, 0.045],
      [-0.057, 0.042, 0.097, 0.045],
      [0.142, -0.068, 0.084, 0.104],
      [0.084, 0.104, 0.121, 0.104],
      [-0.067, 0.065, -0.028, 0.065],
      [-0.05, 0.065, -0.057, 0.042],
    ])
      stroke(x, y, u, v, 0.017, '#f3f5e9');
    if (sign.code === '4.4.2') stroke(-0.204, -0.204, 0.204, 0.204, 0.052, '#c3453e', 0.071);
  }
  return railSegments;
}
