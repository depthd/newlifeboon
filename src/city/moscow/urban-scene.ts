import * as THREE from 'three';
import type { District } from './district.ts';
import { dist, mix, inset, project, sidewalkWidth, type P } from './geometry.ts';
import { elevation, groundFacets, TERRAIN_STEP } from './terrain.ts';
import { Instances, Surfaces } from './scene-geometry.ts';
import { drawSign, priorityPlate } from './sign-face.ts';

export function urbanScene(plan: District, surfaces: Surfaces, props: Instances) {
  const base = (p: P) => elevation(plan.site, p.x, p.z);
  const surface = (offset: number) => (p: P) => base(p) + offset;
  // Surrounding open land gives the finite playable district a visible horizon.
  const extent = plan.bounds,
    pad = 3900,
    ground = -5.4;
  const surround = (x0: number, z0: number, x1: number, z1: number) =>
    surfaces.polygon(
      [
        { x: x0, z: z0 },
        { x: x1, z: z0 },
        { x: x1, z: z1 },
        { x: x0, z: z1 },
      ],
      () => ground,
      '#818b78',
    );
  surround(extent.minX - pad, extent.minZ - pad, extent.maxX + pad, extent.minZ);
  surround(extent.minX - pad, extent.maxZ, extent.maxX + pad, extent.maxZ + pad);
  surround(extent.minX - pad, extent.minZ, extent.minX, extent.maxZ);
  surround(extent.maxX, extent.minZ, extent.maxX + pad, extent.maxZ);
  if (plan.shore)
    for (const edge of [extent.minX, extent.maxX]) {
      const water = plan.shore.water.points
        .filter((p) => Math.abs(p.x - edge) < 0.01)
        .sort((a, b) => a.z - b.z);
      if (water.length < 2) continue;
      const a = water[0],
        b = water[water.length - 1],
        toward = edge === extent.minX ? -pad : pad;
      surfaces.polygon([a, { ...a, x: edge + toward }, { ...b, x: edge + toward }, b], () => a.y, '#728f94');
    }
  const t = TERRAIN_STEP;
  for (let ix = -t; ix <= plan.width + t; ix += t)
    for (let iz = 0; iz <= plan.height + t; iz += t) {
      const points = [
        [ix, iz],
        [ix + t, iz],
        [ix + t, iz + t],
        [ix, iz + t],
      ].map(([x, z]) => ({ x, z, y: base({ x, z }) - 0.05 }));
      const shade = ['#879176', '#8b9478', '#889478', '#899475'][
        Math.abs((((ix / t) * 97) ^ ((iz / t) * 17)) % 4)
      ];
      surfaces.triangle(points[0], points[1], points[2], shade, 'grass');
      surfaces.triangle(points[0], points[2], points[3], shade, 'grass');
    }
  for (const b of plan.blocks)
    if (b.fabric === 'center' && b.use !== 'park') {
      const pad = inset(b.poly, b.widths);
      for (const cell of groundFacets(pad))
        surfaces.polygon(cell, surface(-0.026), b.use === 'employment' ? '#9c9789' : '#a9a28d', undefined, 'sidewalk');
    }
  for (const b of plan.buildings) {
    for (let i = 0; i < b.poly.length; i++)
      surfaces.ribbon(b.poly[i], b.poly[(i + 1) % b.poly.length], 1.35, surface(0.015), '#777a6e', undefined, 12, 'sidewalk');
  }
  for (const s of plan.streets) {
    surfaces.ribbon(s.a, s.b, s.width + (s.width > 20 ? 6.4 : 4.8), surface(0.012), '#777970', 'asphalt');
  }
  for (const s of plan.streets) surfaces.ribbon(s.a, s.b, s.width, surface(0.048), '#626666', 'asphalt', 6);
  function walkStrip(a: P, b: P, blockId: number, startHeight: number, endHeight: number, innerOffset = 0) {
    const block = plan.blocks[blockId],
      mid = mix(a, b, 0.5),
      len = dist(a, b);
    if (len < 0.01) return;
    const nx = (a.z - b.z) / len,
      nz = (b.x - a.x) / len;
    const nearest = block.poly
      .map((p, i) => ({
        i,
        d: Math.abs(dist(mid, project(mid, p, block.poly[(i + 1) % block.poly.length])) - block.widths[i]),
      }))
      .sort((a, b) => a.d - b.d)[0];
    const full = sidewalkWidth(block.widths[nearest.i]),
      steps = Math.ceil(len / 5);
    function edge(i: number, depth: number, outer: boolean) {
      const t = i / steps,
        p = mix(a, b, t),
        q = { x: p.x + nx * depth, z: p.z + nz * depth };
      return { ...q, y: base(q) + 0.048 + (outer ? startHeight * (1 - t) + endHeight * t : 0.15) };
    }
    for (let i = 0; i < steps; i++) {
      const left = edge(i, innerOffset, true),
        next = edge(i + 1, innerOffset, true),
        inside = edge(i, full, false),
        far = edge(i + 1, full, false);
      surfaces.triangle(left, next, far, '#aeada2', 'sidewalk');
      surfaces.triangle(left, far, inside, '#aeada2', 'sidewalk');
    }
  }
  for (const l of plan.links) {
    if (l.kind === 'drive') surfaces.ribbon(l.a, l.b, 4.8, surface(0.074), '#81817a', 'asphalt', 6);
    if (l.kind === 'foot') surfaces.ribbon(l.a, l.b, 1.45, surface(0.105), '#b2aa95', 'sidewalk', 8);
  }
  for (const l of plan.curbs) {
    walkStrip(l.a, l.b, l.blockId, l.startHeightM, l.endHeightM);
    const d = dist(l.a, l.b),
      nx = ((l.a.z - l.b.z) / d) * 0.07,
      nz = ((l.b.x - l.a.x) / d) * 0.07;
    const steps = Math.max(1, Math.ceil(d / 6));
    for (let i = 0; i < steps; i++) {
      const point = (k: number) => {
        const u = k / steps,
          p = mix(l.a, l.b, u),
          h = base(p) + 0.045;
        return {
          low: { ...p, y: h },
          high: { x: p.x + nx, z: p.z + nz, y: h + l.startHeightM * (1 - u) + l.endHeightM * u },
        };
      };
      const a = point(i),
        b = point(i + 1);
      surfaces.paint.quad(a.low, b.low, b.high, a.high, '#a5a598');
    }
  }
  for (const r of plan.ramps) {
    walkStrip(r.a, r.b, r.blockId, r.riseM, r.riseM, r.runM);
    const pts = r.poly.map((p, i) => ({ ...p, y: base(p) + 0.048 + (i < 2 ? 0 : r.riseM) }));
    surfaces.triangle(pts[0], pts[1], pts[2], '#b4b1a3', 'sidewalk');
    surfaces.triangle(pts[0], pts[2], pts[3], '#b4b1a3', 'sidewalk');
  }
  for (const l of plan.medians)
    surfaces.ribbon(l.a, l.b, l.widthM, surface(0.046 + l.heightM), '#a2a38d', 'curb', 6);
  for (const s of plan.laneLines) {
    const d = dist(s.a, s.b);
    for (let n = 0; n < d; n += 8)
      surfaces.ribbon(
        mix(s.a, s.b, n / d),
        mix(s.a, s.b, Math.min(d, n + 2) / d),
        s.widthM,
        surface(0.087),
        '#e3e3d6',
      );
  }
  for (const m of plan.markings)
    for (const poly of m.polygons) surfaces.polygon(poly, surface(0.092), '#ecebdd');
  for (const lot of plan.parking) {
    surfaces.polygon(lot.aisle, surface(0.09), '#888981', 'asphalt');
    surfaces.polygon(lot.connection.poly, surface(0.092), '#888981', 'asphalt');
    for (const space of lot.spaces) {
      surfaces.polygon(space.poly, surface(0.09), '#898a83', 'asphalt');
      for (let i = 0; i < 4; i++)
        surfaces.ribbon(space.poly[i], space.poly[(i + 1) % 4], 0.09, surface(0.11), '#e2ddcb');
    }
  }
  for (const y of plan.yards)
    surfaces.polygon(y.poly, surface(0.09), { garden: '#789066', pitch: '#648e78', play: '#af9476' }[y.kind], undefined, y.kind === 'garden' ? 'grass' : 'sidewalk');
  for (const f of plan.fences) {
    const d = dist(f.a, f.b),
      count = Math.ceil(d / 2.5),
      yaw = -Math.atan2(f.b.z - f.a.z, f.b.x - f.a.x);
    for (let j = 0; j < count; j++) {
      const a = mix(f.a, f.b, j / count),
        b = mix(f.a, f.b, (j + 1) / count),
        m = mix(a, b, 0.5),
        h = base(m);
      props.add('box', { ...a, y: base(a) + f.heightM / 2 }, { x: 0.09, y: f.heightM, z: 0.09 }, '#5d675d');
      for (const ratio of [0.2, 0.82])
        props.add(
          'box',
          { ...m, y: h + f.heightM * ratio },
          { x: dist(a, b), y: 0.045, z: 0.04 },
          '#687168',
          yaw,
        );
      if (f.kind !== 'mesh')
        for (const q of [0.25, 0.5, 0.75]) {
          const p = mix(a, b, q);
          props.add(
            'box',
            { ...p, y: base(p) + f.heightM * 0.45 },
            { x: 0.032, y: f.heightM * 0.85, z: 0.032 },
            '#6b766b',
          );
        }
    }
  }
  // Lampposts follow the public street; brackets reach out over the nearest lane.
  for (const road of plan.streets) {
    const len = dist(road.a, road.b),
      nx = (road.a.z - road.b.z) / len,
      nz = (road.b.x - road.a.x) / len;
    for (let u = 24; u < len - 16; u += road.width > 16 ? 35 : 43) {
      for (const side of road.width > 16 ? [-1, 1] : [1]) {
        const mid = mix(road.a, road.b, u / len),
          v = (road.width / 2 + 0.92) * side,
          x = mid.x + nx * v,
          z = mid.z + nz * v,
          h = base({ x, z }),
          height = road.width > 16 ? 9 : 6.4;
        if (plan.ramps.some((r) => Math.abs(r.a.x - x) < 4 && Math.abs(r.a.z - z) < 4)) continue;
        props.add('trunk', { x, y: h + height / 2, z }, { x: 0.17, y: height, z: 0.17 }, '#646c6a');
        props.add(
          'box',
          { x: x - nx * 0.56 * side, y: h + height, z: z - nz * 0.56 * side },
          { x: 1.35, y: 0.075, z: 0.09 },
          '#64706e',
          -Math.atan2(nz, nx),
        );
        props.add(
          'box',
          { x: x - nx * 1.1 * side, y: h + height - 0.03, z: z - nz * 1.1 * side },
          { x: 0.66, y: 0.11, z: 0.26 },
          '#d1c9a6',
          -Math.atan2(nz, nx),
        );
      }
    }
  }
  for (const path of plan.cycling.paths)
    if (path.kind === 'track') {
      surfaces.coloured(() => surfaces.ribbon(path.a, path.b, path.widthM, surface(0.18), '#9d7161', 'asphalt', 3));
    }
  type Panel = {
    at: P;
    pole: P;
    code: string;
    supportId: string;
    bottomHeight: number;
    facing: P;
    travel: P;
    plate?: District['signs'][number]['plate'];
  };
  const panels: Panel[] = [...plan.signs];
  for (const s of plan.destinations.signs)
    for (const dir of s.twoSided ? [1, -1] : [1]) {
      const facing = { x: s.facing.x * dir, z: s.facing.z * dir };
      panels.push({
        at: s.at,
        pole: s.at,
        code: s.code,
        supportId: s.targetId,
        bottomHeight: s.heightM,
        travel: { x: -facing.x, z: -facing.z },
        facing,
      });
    }
  for (const [i, s] of plan.cycling.signs.entries()) {
    const travel = { x: Math.cos(s.travelHeadingRad), z: Math.sin(s.travelHeadingRad) };
    panels.push({
      at: s.at,
      pole: s.at,
      code: s.code,
      supportId: 'cycle-' + i,
      bottomHeight: 1.75,
      travel,
      facing: { x: -travel.x, z: -travel.z },
    });
  }
  const group = new THREE.Group(),
    signTypes = new Map<string, Panel[]>();
  for (const s of panels) {
    if (!signTypes.has(s.code)) signTypes.set(s.code, []);
    signTypes.get(s.code)!.push(s);
  }
  const supports = new Set<string>();
  const atlas = signAtlas();
  for (const [code, signs] of signTypes) {
    const tile = atlas.add((ctx) => drawSign(ctx, code, 64, 64, 58));
    signs.forEach((s) => {
      const h = base(s.pole) + s.bottomHeight + 0.35;
      const size = code === '6.4' || code === '5.16' ? 0.7 : 0.82;
      atlas.face(tile, s.at, s.facing, h, size);
      if (!supports.has(s.supportId)) {
        supports.add(s.supportId);
        props.add(
          'trunk',
          { ...s.pole, y: base(s.pole) + (s.bottomHeight + 0.5) / 2 },
          { x: 0.095, y: s.bottomHeight + 0.5, z: 0.095 },
          '#828a88',
        );
      }
      const span = dist(s.pole, s.at);
      if (span > 0.48) {
        const p = mix(s.pole, s.at, 0.5);
        props.add(
          'box',
          { ...p, y: h },
          { x: span, y: 0.17, z: 0.14 },
          '#808883',
          -Math.atan2(s.at.z - s.pole.z, s.at.x - s.pole.x),
        );
      }
    });

  }
  const plates = new Map<string, number>();
  for (const s of plan.signs) {
    if (!s.plate) continue;
    const k = s.plate.arms
      .map((a) => [
        a.main,
        Math.round((a.outward.x * s.travel.x + a.outward.z * s.travel.z) * 20),
        Math.round((-a.outward.x * s.travel.z + a.outward.z * s.travel.x) * 20),
      ])
      .sort()
      .join('/');
    let tile = plates.get(k);
    if (tile === undefined) {
      const arms = s.plate.arms;
      tile = atlas.add(ctx => priorityPlate(ctx, arms, s.travel, 64, 64, 47 * 128 / 96));
      plates.set(k, tile);
    }
    atlas.face(tile, s.at, s.facing, base(s.pole) + s.bottomHeight - 0.32, 0.68);
  }
  group.add(...atlas.build());
  return group;
}

// All panel faces share a shader. Preserve each original sign drawing and its
// surveyed orientation, including the separately oriented priority plates.
function signAtlas() {
  const size = 128, pad = 2, stride = size + pad * 2, side = 8, capacity = side * side;
  const pages: { canvas: HTMLCanvasElement; positions: number[]; uv: number[]; indices: number[] }[] = [];
  let tiles = 0;
  function add(draw: (ctx: CanvasRenderingContext2D) => void) {
    const tile = tiles++, slot = tile % capacity;
    if (slot === 0) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = side * stride;
      pages.push({ canvas, positions: [], uv: [], indices: [] });
    }
    const ctx = pages[pages.length - 1].canvas.getContext('2d')!;
    ctx.save();
    ctx.translate(slot % side * stride + pad, Math.floor(slot / side) * stride + pad);
    ctx.beginPath(); ctx.rect(0, 0, size, size); ctx.clip();
    draw(ctx);
    ctx.restore();
    return tile;
  }
  function face(tile: number, at: P, facing: P, height: number, width: number) {
    const page = pages[Math.floor(tile / capacity)], slot = tile % capacity;
    const yaw = Math.atan2(facing.x, facing.z);
    const x = at.x + facing.x * 0.045, z = at.z + facing.z * 0.045;
    const rx = Math.cos(yaw) * width / 2, rz = -Math.sin(yaw) * width / 2;
    const bottom = height - width / 2, top = height + width / 2;
    const i = page.positions.length / 3;
    page.positions.push(x-rx, top, z-rz, x+rx, top, z+rz, x-rx, bottom, z-rz, x+rx, bottom, z+rz);
    page.indices.push(i, i+2, i+1, i+2, i+3, i+1);
    const u = (slot % side * stride + pad) / page.canvas.width;
    const v = 1 - (Math.floor(slot / side) * stride + pad) / page.canvas.height;
    const span = size / page.canvas.width;
    page.uv.push(u, v, u+span, v, u, v-span, u+span, v-span);
  }
  function build() {
    return pages.map(({ canvas, positions, uv, indices }) => {
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(indices); geo.computeBoundingSphere();
      return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, alphaTest: 0.5 }));
    });
  }
  return { add, face, build };
}
