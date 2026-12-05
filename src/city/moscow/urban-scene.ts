import * as THREE from 'three';
import type { Material } from '../../surface/index.ts';
import type { District } from './district.ts';
import { dist, fits, mix, project, sidewalkWidth, type P } from './geometry.ts';
import { elevation, groundFacets, TERRAIN_STEP } from './terrain.ts';
import { Instances, Surfaces } from './scene-geometry.ts';
import { sportsFenceMesh } from './sports-fences.ts';
import { drawSign, priorityPlate } from './sign-face.ts';

const footWidth = 1.45;

export function entranceLandings(plan: District) {
  const landings = new Map<number, { poly: P[]; bearing: number; width: number }>();
  const neighbours = plan.blocks.map(() => [] as District['buildings']);
  for (const b of plan.buildings) neighbours[b.blockId].push(b);
  for (const b of plan.buildings) {
    if (b.kind !== 'house') continue;
    const width = { historic: 1.82, panel: 2.10, estate: 2.44 }[b.housingType];
    const obstacles = neighbours[b.blockId].filter(other => other !== b).map(other => other.poly);
    for (const entry of b.entrances) {
      const { at, linkIndex, edgeIndex, outward: n } = entry;
      if (entry.kind !== 'stairwell' || linkIndex === null || edgeIndex < 0) continue;
      const link = plan.links[linkIndex];
      if (link.kind !== 'foot') continue;
      const [door, end] = dist(at, link.a) < dist(at, link.b) ? [link.a, link.b] : [link.b, link.a];
      const length = dist(door, end);
      if (dist(at, door) > 0.005 || length < 0.70 || length > 1.23 ||
        (end.x - door.x) * n.x + (end.z - door.z) * n.z < 0.99 * length) continue;
      const half = Math.min(width / 2, dist(at, b.poly[edgeIndex]) - 0.03,
        dist(at, b.poly[(edgeIndex + 1) % b.poly.length]) - 0.03);
      if (half <= footWidth / 2) continue;
      const side = (p: P, d: number) => ({ x: p.x + n.z * d, z: p.z - n.x * d });
      // The short approach flares at the door, then meets the original path
      // at its existing width and grade. No kerb is added to the walking line.
      const turn = mix(door, end, 0.45);
      const poly = [side(door, -half), side(turn, -half), side(end, -footWidth / 2),
        side(end, footWidth / 2), side(turn, half), side(door, half)];
      if (fits(poly, plan.blocks[b.blockId].poly, obstacles, 0.02))
        landings.set(linkIndex, { poly, bearing: Math.atan2(n.z, n.x), width: half * 2 });
    }
  }
  return landings;
}

export function urbanScene(plan: District, surfaces: Surfaces, props: Instances) {
  const base = (p: P) => elevation(plan.site, p.x, p.z);
  const surface = (offset: number) => (p: P) => base(p) + offset;
  // Clip pavements to the survey planes. A long chord can bury the pavement
  // on a crest or leave a raised edge across a hollow.
  function gradedPolygon(poly: P[], rise: number, color: string, material?: Material, bearing = 0) {
    const height = surface(rise);
    for (const cell of groundFacets(poly)) surfaces.polygon(cell, height, color, material, material, bearing);
  }
  function gradedStrip(a: P, b: P, width: number, rise: number, color: string, material?: Material) {
    const length = dist(a, b);
    if (length < 0.01) return;
    const nx = (a.z - b.z) * width / (2 * length), nz = (b.x - a.x) * width / (2 * length);
    const poly = [{ x: a.x + nx, z: a.z + nz }, { x: b.x + nx, z: b.z + nz },
      { x: b.x - nx, z: b.z - nz }, { x: a.x - nx, z: a.z - nz }];
    gradedPolygon(poly, rise, color, material, Math.atan2(b.z - a.z, b.x - a.x));
  }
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
  const left = plan.fringe ? 0 : -t,
    right = plan.fringe ? plan.width - 1 : plan.width + t,
    top = plan.fringe ? plan.height - 1 : plan.height + t;
  for (let ix = left; ix <= right; ix += t)
    for (let iz = 0; iz <= top; iz += t) {
      const shade = ['#879176', '#8b9478', '#889478', '#899475'][
        Math.abs((((ix / t) * 97) ^ ((iz / t) * 17)) % 4)
      ];
      // Join the new surveyed ground at the boundary, with no overlapping
      // apron from a full last city cell.
      if (plan.fringe && (ix + t > plan.width || iz + t > plan.height)) {
        const x = Math.min(ix + t, plan.width), z = Math.min(iz + t, plan.height);
        for (const cell of groundFacets([{ x: ix, z: iz }, { x, z: iz }, { x, z }, { x: ix, z }]))
          surfaces.polygon(cell, surface(-0.05), shade, 'grass');
        continue;
      }
      const points = [
        [ix, iz],
        [ix + t, iz],
        [ix + t, iz + t],
        [ix, iz + t],
      ].map(([x, z]) => ({ x, z, y: base({ x, z }) - 0.05 }));
      surfaces.triangle(points[0], points[1], points[2], shade, 'grass');
      surfaces.triangle(points[0], points[2], points[3], shade, 'grass');
    }
  for (const house of plan.buildings) {
    for (let i = 0; i < house.poly.length; i++)
      gradedStrip(house.poly[i], house.poly[(i + 1) % house.poly.length], 1.35, 0.015, '#777a6e', 'sidewalk');
  }
  for (const frontage of plan.frontages) {
    for (const bed of frontage.gardens) {
      for (const cell of groundFacets(bed.poly))
        surfaces.polygon(cell, surface(-0.025), '#75634d', undefined, 'sidewalk');
      if (bed.fabric === 'estate') bed.poly.forEach((v, i) =>
        surfaces.ribbon(v, bed.poly[(i + 1) % bed.poly.length], 0.095, surface(0.024), '#8e8978', undefined, 2, 'sidewalk'));
      if (!bed.rail) continue;
      const {a,b} = bed.rail, length = dist(a,b), bays = Math.ceil(length / 1.85);
      const yaw = -Math.atan2(b.z-a.z, b.x-a.x);
      for (let j = 0; j <= bays; j++) {
        const post = mix(a,b,j/bays);
        props.add('box', {...post, y: base(post) + 0.245}, {x: 0.05, y: 0.49, z: 0.05}, '#49564e', yaw);
        if (j === bays) break;
        const mid = mix(a,b,(j+0.5)/bays);
        const slope = (base(mix(a,b,(j+1)/bays)) - base(post)) / (length/bays);
        for (const h of [0.19,0.42]) {
          const rail = props.add('box', {...mid, y: base(mid)+h}, {x: length/bays, y: 0.036, z: 0.035}, '#53665a', yaw);
          rail.elements[1] = length / bays * slope;
        }
      }
    }
  }
  for (const s of plan.streets) {
    gradedStrip(s.a, s.b, s.width + (s.width > 20 ? 6.4 : 4.8), 0.012, '#777970', 'asphalt');
    gradedStrip(s.a, s.b, s.width, 0.048, '#626666', 'asphalt');
  }
  function walkStrip(a: P, b: P, blockId: number, startHeight: number, endHeight: number, innerOffset = 0) {
    const block = plan.blocks[blockId],
      mid = mix(a, b, 0.5),
      len = dist(a, b);
    if (len < 0.01) return;
    const nx = (a.z - b.z) / len,
      nz = (b.x - a.x) / len;
    const bearing = Math.atan2(b.z - a.z, b.x - a.x);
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
      const verge = block.fabric !== 'center' && full >= 3 && innerOffset === 0 &&
        startHeight > 0.12 && endHeight > 0.12 && len >= 6;
      const strip = (lo: number, hi: number, material: 'grass' | 'sidewalk' | 'curb') => {
        const a = edge(i, lo, lo === innerOffset), b = edge(i + 1, lo, lo === innerOffset);
        const c = edge(i + 1, hi, false), d = edge(i, hi, false);
        surfaces.triangle(a, b, c, '#949584', material, material, bearing);
        surfaces.triangle(a, c, d, '#949584', material, material, bearing);
      };
      if (verge) {
        strip(0, 0.16, 'curb');
        strip(0.16, 1.07, 'grass');
        strip(1.07, 1.17, 'curb');
        strip(1.17, full, 'sidewalk');
      } else if (innerOffset === 0 && startHeight === endHeight && startHeight > 0) {
        strip(0, 0.16, 'curb');
        strip(0.16, full, 'sidewalk');
      } else {
        surfaces.triangle(left, next, far, '#aeada2', 'sidewalk', 'sidewalk', bearing);
        surfaces.triangle(left, far, inside, '#aeada2', 'sidewalk', 'sidewalk', bearing);
      }
    }
  }
  const landings = entranceLandings(plan);
  for (const [i, l] of plan.links.entries()) {
    if ('shorePathId' in l) continue; // waterfrontScene draws these at their surveyed height.
    const landing = landings.get(i);
    if (landing) {
      for (const cell of groundFacets(landing.poly))
        surfaces.polygon(cell, surface(0.105), '#b2aa95', 'sidewalk', 'sidewalk', landing.bearing);
    } else if (l.kind === 'drive') gradedStrip(l.a, l.b, 4.8, 0.074, '#81817a', 'asphalt');
    else if (l.kind === 'foot') gradedStrip(l.a, l.b, footWidth, 0.105, '#b2aa95', 'sidewalk');
  }
  for (const l of plan.curbs) {
    walkStrip(l.a, l.b, l.blockId, l.startHeightM, l.endHeightM);
    const d = dist(l.a, l.b),
      nx = ((l.a.z - l.b.z) / d) * 0.07,
      nz = ((l.b.x - l.a.x) / d) * 0.07;
    if (d >= 18 && l.startHeightM > 0.1 && l.endHeightM > 0.1) {
      const alongX = (l.b.x - l.a.x) / d, alongZ = (l.b.z - l.a.z) / d;
      const at = (u: number, v: number) => ({ x: l.a.x + alongX * u - alongZ * v, z: l.a.z + alongZ * u + alongX * v });
      for (let u = Math.min(d / 2, base(l.a) < base(l.b) ? 4 : d - 4); u < d - 1; u += 43) {
        const panel = (u0: number, u1: number, v0: number, v1: number, h: number, tone: string) => {
          const points = [at(u0,v0), at(u1,v0), at(u1,v1), at(u0,v1)].map(p => ({...p, y:base(p)+h}));
          surfaces.paint.quad(points[0], points[1], points[2], points[3], tone);
        };
        panel(u-0.38, u+0.38, -0.5, -0.08, 0.057, '#55544f');
        for (let slot = 0; slot < 6; slot++)
          panel(u-0.31+slot*0.11, u-0.26+slot*0.11, -0.44, -0.14, 0.062, '#343634');
      }
    }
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
  // Meet the built back of the sidewalk at its actual elevation, including at a
  // lowered driveway. Sampling after the curb pass avoids a second 18 cm step.
  for (const frontage of plan.frontages) for (const p of frontage.pavements) {
    const [a,b,c,d] = p.poly, rise = p.kind === 'landing' ? 0.035 : 0.022;
    const finish = (poly: P[], height: (pt: P) => number) => {
      for (const cell of groundFacets(poly))
        surfaces.polygon(cell, height, '#ada89a', 'sidewalk', 'sidewalk', p.bearing);
    };
    if (!p.joinsSidewalk) {
      finish(p.poly, surface(rise));
      continue;
    }
    const slopeStart = (inner: P, edge: P) => mix(edge, inner, Math.min(1, 1.5 / Math.max(0.01, dist(inner,edge))));
    const u = slopeStart(a,d), v = slopeStart(b,c);
    finish([a,b,v,u],surface(rise));
    const sidewalkRise = (inner: P, edge: P) => {
      const probe = mix(edge, inner, -0.07/Math.max(0.01,dist(edge,inner)));
      return Math.max(rise, surfaces.sample(probe.x,probe.z,base(probe)).height-base(probe));
    };
    const h0 = sidewalkRise(a,d), h1 = sidewalkRise(b,c), span = dist(d,c);
    finish([u,v,c,d], pt => {
      const edge = project(pt,d,c), t = dist(edge,d)/Math.max(span,0.001);
      const width = dist(mix(u,v,t),edge);
      const amount = Math.max(0,1-dist(pt,edge)/Math.max(0.001,width));
      return base(pt) + rise + amount * (h0*(1-t)+h1*t-rise);
    });
  }
  for (const l of plan.medians)
    gradedStrip(l.a, l.b, l.widthM, 0.046 + l.heightM, '#a2a38d', 'curb');
  for (const s of plan.laneLines) {
    const d = dist(s.a, s.b);
    for (let n = 0; n < d; n += 8)
      gradedStrip(
        mix(s.a, s.b, n / d),
        mix(s.a, s.b, Math.min(d, n + 2) / d),
        s.widthM,
        0.057,
        '#e3e3d6',
      );
  }
  for (const m of plan.markings)
    for (const poly of m.polygons) gradedPolygon(poly, 0.068, '#ecebdd');
  for (const lot of plan.parking) {
    gradedPolygon(lot.aisle, 0.09, '#888981', 'asphalt');
    gradedPolygon(lot.connection.poly, 0.092, '#888981', 'asphalt');
    for (const space of lot.spaces) {
      gradedPolygon(space.poly, 0.09, '#898a83', 'asphalt');
      for (let i = 0; i < 4; i++)
        surfaces.ribbon(space.poly[i], space.poly[(i + 1) % 4], 0.09, surface(0.11), '#e2ddcb');
    }
  }
  const equipped = new Set(plan.equipment.map((item) => item.yardIndex));
  for (const [i, yard] of plan.yards.entries()) {
    // The path level and cover stay the same. In ordinary courts the colored
    // parts belong to equipment bays, with a neutral surface between them.
    const tint = yard.kind === 'pitch' ? '#648e78' : equipped.has(i) ? '#999c8e' : '#af9476';
    for (const cell of groundFacets(yard.poly)) {
      if (yard.kind === 'garden') surfaces.polygon(cell, surface(0.014), '#789066', 'grass');
      else surfaces.polygon(cell, surface(0.09), tint, undefined, 'sidewalk');
    }
  }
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
        props.lamps.push({ x: x - nx * 1.1 * side, z: z - nz * 1.1 * side, y: h + height - 0.1,
          dx: nz, dz: -nx, kind: road.width > 16 ? 'avenue' : 'street' });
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
  group.add(...atlas.build(), sportsFenceMesh(plan.fences, base));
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
