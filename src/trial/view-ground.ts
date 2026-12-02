import { OFFROAD_OBSTACLES, offroadGround } from './offroad.ts';
import type { Face, Point } from './view-car.ts';
import { TERRAIN_SPACING, type MudField } from './mud.ts';

type GroundTile = { x: number; z: number; levels: Map<number, Face[]> };
const tiles: GroundTile[] = [];
// Trail beyond these detailed tiles is flat in the physics sampler.
for (let x = -24; x < 104; x += 4) for (let z = -12; z < 12; z += 4) tiles.push({ x, z, levels: new Map() });
const soil: Record<string, readonly [number, number, number]> = {
  grass: [116, 134, 82],
  dirt: [157, 128, 87],
  mud: [105, 84, 62],
  gravel: [151, 144, 122],
  rock: [149, 148, 137],
};

function level(tile: GroundTile, subdivisions: number) {
  const cached = tile.levels.get(subdivisions);
  if (cached) return cached;
  const faces: Face[] = [],
    step = 4 / subdivisions;
  const rows: Point[][] = [];
  for (let iz = 0; iz <= subdivisions; iz++) {
    const z = tile.z + iz * step,
      row: Point[] = [];
    for (let ix = 0; ix <= subdivisions; ix++) {
      const x = tile.x + ix * step;
      row.push({ x, y: offroadGround(x, z).height, z });
    }
    rows.push(row);
  }
  function tessellate(ix: number, iz: number, cols: number, depth: number) {
    const a = rows[iz][ix],
      b = rows[iz][ix + cols],
      c = rows[iz + depth][ix + cols],
      d = rows[iz + depth][ix];
    const mx = (a.x + c.x) * 0.5,
      mz = (a.z + c.z) * 0.5,
      ground = offroadGround(mx, mz);
    // Measure the error of two candidate triangles against the finer physics
    // lattice. Split only across the varying dimension of a ridge or mud band.
    if (cols > 1 || depth > 1) {
      let planeError = 0,
        xError = 0,
        zError = 0;
      for (let j = 0; j <= depth; j++)
        for (let i = 0; i <= cols; i++) {
          const u = i / cols,
            v = j / depth,
            actual = rows[iz + j][ix + i].y;
          const expected =
            u >= v ? a.y + u * (b.y - a.y) + v * (c.y - b.y) : a.y + u * (c.y - d.y) + v * (d.y - a.y);
          planeError = Math.max(planeError, Math.abs(actual - expected));
          const left = rows[iz + j][ix].y,
            right = rows[iz + j][ix + cols].y;
          const top = rows[iz][ix + i].y,
            bottom = rows[iz + depth][ix + i].y;
          xError = Math.max(xError, Math.abs(actual - (left + u * (right - left))));
          zError = Math.max(zError, Math.abs(actual - (top + v * (bottom - top))));
        }
      const material = (u: number, v: number) =>
        offroadGround(a.x + (c.x - a.x) * u, a.z + (c.z - a.z) * v).material;
      const xChanges = material(0.03, 0.5) !== ground.material || material(0.97, 0.5) !== ground.material;
      const zChanges = material(0.5, 0.03) !== ground.material || material(0.5, 0.97) !== ground.material;
      if (planeError > 0.009 || (xChanges && cols > 1) || (zChanges && depth > 1)) {
        const splitX = cols > 1 && (depth === 1 || (xChanges && !zChanges) || (!zChanges && xError > zError));
        if (splitX) {
          tessellate(ix, iz, cols / 2, depth);
          tessellate(ix + cols / 2, iz, cols / 2, depth);
        } else {
          tessellate(ix, iz, cols, depth / 2);
          tessellate(ix, iz + depth / 2, cols, depth / 2);
        }
        return;
      }
    }
    const tone = soil[ground.material] ?? soil.dirt;
    // Slope lighting uses the same surface normal the contact sampler reports.
    const texture = 0.009 * Math.sin(0.48 * mx + 0.24 * mz) + 0.006 * Math.cos(0.68 * mx - 0.31 * mz);
    const shade = 0.91 + 0.4 * ground.nx + 0.29 * ground.nz + texture;
    const color = 'rgb(' + tone.map((channel) => Math.round(Math.min(255, channel * shade))).join(',') + ')';
    faces.push({ points: [a, b, c, d], color });
  }
  tessellate(0, 0, subdivisions, subdivisions);
  tile.levels.set(subdivisions, faces);
  return faces;
}

export function groundFaces(cam: Point, co: number, si: number, halfFovTan: number): Face[][] {
  const visible = tiles
    .map((tile) => {
      const dx = tile.x + 2 - cam.x,
        dz = tile.z + 2 - cam.z;
      return {
        tile,
        depth: dx * co + dz * si,
        lateral: Math.abs(-dx * si + dz * co),
        dist: Math.hypot(dx, dz),
      };
    })
    .filter((t) => t.depth > -3 && t.dist < 120 && t.lateral < (t.depth + 3) * halfFovTan + 3)
    .sort((a, b) => b.depth - a.depth);
  return visible.map(({ tile, dist }) => {
    const onCourse = tile.z >= -4 && tile.z < 4;
    const subdivisions = onCourse && dist < 17 ? 16 : onCourse && dist < 37 ? 8 : dist < 55 ? 4 : 2;
    return level(tile, subdivisions);
  });
}

interface MudTile {
  x: number;
  z: number;
  endX: number;
  endZ: number;
  revision: number;
  faces: Face[];
}
const mudMeshes = new WeakMap<MudField, MudTile[]>();

// Terrain and tyre use the same 10 cm lattice. Keep metre tiles across both
// cameras. Only the tiles touched by a wheel or its normal stencil are rebuilt.
function rebuildMudTile(tile: MudTile, field: MudField) {
  const startX = tile.x,
    endX = tile.endX,
    startZ = tile.z,
    endZ = tile.endZ;
  const cols = Math.round((endX - startX) / TERRAIN_SPACING),
    rows = Math.round((endZ - startZ) / TERRAIN_SPACING);
  const points: Point[][] = [];
  const depths: number[][] = [];
  for (let j = 0; j <= rows; j++) {
    points[j] = [];
    depths[j] = [];
    for (let i = 0; i <= cols; i++) {
      const x = startX + i * TERRAIN_SPACING,
        z = startZ + j * TERRAIN_SPACING;
      points[j].push({ x, y: field.sample(x, z).height, z });
      depths[j].push(field.depthAt(x, z));
    }
  }
  const faces: Face[] = [];
  function section(x0: number, z0: number, x1: number, z1: number) {
    const a = points[z0][x0],
      b = points[z0][x1],
      c = points[z1][x1],
      d = points[z1][x0];
    const width = x1 - x0,
      length = z1 - z0;
    // Объединяем только копланарные клетки. Иначе диагональ каждого
    // прямоугольника должна совпасть с диагональю контактного треугольника.
    const slopeX = (b.y - a.y) / width, slopeZ = (d.y - a.y) / length;
    let planar = true;
    for (let j = z0; j <= z1 && planar; j++)
      for (let i = x0; i <= x1 && planar; i++)
        planar = Math.abs(points[j][i].y - (a.y + (i - x0) * slopeX + (j - z0) * slopeZ)) < 1e-13;
    if ((width > 1 || length > 1) && (!planar || width > 5 || length > 5)) {
      if (width >= length && width > 1) {
        const m = x0 + Math.floor(width / 2);
        section(x0, z0, m, z1);
        section(m, z0, x1, z1);
      } else {
        const m = z0 + Math.floor(length / 2);
        section(x0, z0, x1, m);
        section(x0, m, x1, z1);
      }
      return;
    }
    const x = (a.x + c.x) / 2,
      z = (a.z + c.z) / 2;
    const depth = 0.25 * (depths[z0][x0] + depths[z0][x1] + depths[z1][x1] + depths[z1][x0]);
    const pressed = field.compressedAt(x, z);
    const churn = Math.min(1, Math.sqrt(Math.max(0, depth) / 0.18) + 0.28 * pressed);
    const wet = field.softnessAt(x, z);
    const variation = 4 * Math.sin(x * 1.36 + z * 0.63) + 3 * Math.sin(x * 4.1 - z * 2.2);
    const spot = field.sample(x, z);
    const source = spot.material === 'grass' ? soil.grass : (spot.material === 'mud' && (field.preset === 'forest-trail' || field.preset === 'clay' || field.preset === 'clay-ruts')) ? [174 - 38 * wet, 120 - 44 * wet, 76 - 31 * wet]
      : spot.material === 'snow' ? (field.preset === 'snow-packed' ? [196, 212, 222] : [234, 240, 244]) : soil[spot.material] ?? soil.dirt;
    const base = soil[offroadGround(x, z).material] ?? soil.dirt;
    const feather = (field.preset === 'clay' || field.preset === 'clay-ruts') ? Math.min(1, wet * 4) : 1;
    const mx = source.map((v, k) => base[k] + (v - base[k]) * feather);
    const color = (slopeX: number, slopeZ: number) => {
      // Side lighting makes the sunward wall and the far lip distinct; the
      // dark floor is newly exposed wet earth, coloured only by measured depth.
      const light = Math.max(
        0.48,
        Math.min(1.35, 0.98 + (0.6 * slopeZ + 0.32 * slopeX) / Math.hypot(1, slopeX, slopeZ)),
      );
      const wetFloor = spot.material === 'snow' ? [151, 175, 188] : spot.material === 'grass' ? [81, 91, 48] : [77, 44, 30];
      const rgb = mx.map((channel, k) =>
        Math.round((channel + (wetFloor[k] - channel) * churn + variation) * light),
      );
      return 'rgb(' + rgb.join(',') + ')';
    };
    const dx = b.x - a.x,
      dz = d.z - a.z;
    const h1 = color((b.y - a.y) / dx, (c.y - b.y) / dz);
    if (planar) faces.push({ points: [a, b, c, d], color: h1 });
    else {
      faces.push({ points: [a, b, c], color: h1 });
      faces.push({ points: [a, c, d], color: color((c.y - d.y) / dx, (d.y - a.y) / dz) });
    }
  }
  section(0, 0, cols, rows);

  // Broken, irregular highlights indicate the wet surface. Each point sits on
  // the current terrain; a deep cut darkens the smear and removes its sheen.
  const seed = Math.sin(tile.x * 71.4 + tile.z * 216.8) * 43758.5453;
  const frac = (v: number) => v - Math.floor(v);
  for (let k = 0; (field.preset === 'clay' || field.preset === 'clay-ruts') && k < 4; k++) {
    const x = startX + (endX - startX) * (0.17 + 0.65 * frac(seed * (0.71 + k * 0.21)));
    const z = startZ + (endZ - startZ) * (0.14 + 0.68 * frac(seed * (0.47 + k * 0.43)));
    const wet = field.softnessAt(x, z),
      depth = field.depthAt(x, z);
    if (wet < 0.23) continue;
    const dx = (0.04 + 0.09 * frac(seed * 0.3 + k * 0.4)) * (endX - startX),
      dz = 0.014 + 0.023 * frac(seed * 0.7 + k * 0.33);
    const mark = (u: number, v: number) => {
      const px = x + u * dx,
        pz = z + v * dz;
      return { x: px, y: field.sample(px, pz).height + 0.001, z: pz };
    };
    const bright = depth < 0.01 && k % 3 === 0;
    faces.push({
      points: [mark(-1, -0.1), mark(-0.15, -0.65), mark(1, 0.1), mark(0.21, 0.68)],
      color: bright ? '#dcc5a051' : '#512e201f',
      detail: true,
    });
  }
  if (field.sample((startX + endX) / 2, (startZ + endZ) / 2).material === 'grass') {
    for (let k = 0; k < 15; k++) {
      const x = startX + (0.03 + 0.93 * frac(seed + k * 0.618)) * (endX - startX);
      const z = startZ + (0.04 + 0.92 * frac(seed * 0.39 + k * 0.373)) * (endZ - startZ);
      const y = field.sample(x, z).height, bent = field.compressedAt(x, z);
      faces.push({ points: [{ x: x - 0.02, y, z }, { x: x + 0.02, y, z },
        { x: x + 0.02 + 0.10 * bent, y: y + 0.12 * (1 - 0.94 * bent), z: z + 0.016 }],
        color: bent > 0.4 ? '#797c43' : '#697c42', detail: true });
    }
  }
  tile.faces = faces;
}

export function mudFaces(field: MudField, cam: Point, co: number, si: number, halfFovTan: number): Face[][] {
  let tiles = mudMeshes.get(field);
  if (!tiles) {
    tiles = [];
    const edges = (x: boolean) => {
      const result = new Set<number>();
      for (const patch of field.patches) {
        const start = x ? patch.xMin : patch.zMin,
          end = x ? patch.xMax : patch.zMax;
        result.add(start);
        result.add(end);
        for (let i = Math.ceil(start); i < end; i++) result.add(i);
      }
      return [...result].sort((a, b) => a - b);
    };
    const xx = edges(true),
      zz = edges(false);
    for (let j = 1; j < zz.length; j++)
      for (let i = 1; i < xx.length; i++) {
        const x = xx[i - 1],
          z = zz[j - 1],
          endX = xx[i],
          endZ = zz[j];
        if (field.contains((x + endX) * 0.5, (z + endZ) * 0.5))
          tiles.push({ x, z, endX, endZ, revision: -1, faces: [] });
      }
    mudMeshes.set(field, tiles);
  }
  const visible = tiles
    .map((tile) => {
      const x = (tile.x + tile.endX) * 0.5 - cam.x,
        z = (tile.z + tile.endZ) * 0.5 - cam.z;
      return { tile, depth: x * co + z * si, left: Math.abs(z * co - x * si) };
    })
    .filter(({ depth, left }) => depth > -0.75 && left < (depth + 0.75) * halfFovTan + 0.75)
    .sort((a, b) => b.depth - a.depth);
  return visible.map(({ tile }) => {
    const revision = field.revisionAt((tile.x + tile.endX) * 0.5, (tile.z + tile.endZ) * 0.5);
    if (tile.revision !== revision) {
      rebuildMudTile(tile, field);
      tile.revision = revision;
    }
    return tile.faces;
  });
}

export const obstacleSigns = OFFROAD_OBSTACLES.map((ob) => {
  const x = ob.x - ob.length / 2,
    z = ob.z + Math.max(4.5, ob.width / 2 + 0.8);
  return { x, z, height: offroadGround(x, z).height, label: ob.label };
});
export function padFaces(): Face[] {
  const out: Face[] = [];
  const quad = (x: number, z: number, dx: number, dz: number, color: string) => {
    out.push({
      color,
      points: [
        { x, y: 0, z },
        { x: x + dx, y: 0, z },
        { x: x + dx, y: 0, z: z + dz },
        { x, y: 0, z: z + dz },
      ],
    });
  };

  // Survey crosses every ten metres give a reference during a lateral slide.
  for (let x = -60; x <= 100; x += 10)
    for (let z = -40; z <= 175; z += 10) {
      quad(x - 0.65, z - 0.055, 1.3, 0.11, '#82877e');
      quad(x - 0.055, z - 0.65, 0.11, 1.3, '#82877e');
    }
  for (const [x, z] of [
    [7, -3],
    [7, 3],
    [18, -3],
    [18, 5],
    [39, 52],
    [66, 52],
  ]) {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3,
        b = ((i + 1) * Math.PI) / 3;
      out.push({
        color: i < 3 ? '#ffa752' : '#d66c32',
        points: [
          { x: x + 0.24 * Math.cos(a), z: z + 0.24 * Math.sin(a), y: 0 },
          { x: x + 0.24 * Math.cos(b), z: z + 0.24 * Math.sin(b), y: 0 },
          { x, y: 0.55, z },
        ],
      });
    }
  }
  return out;
}
