import { OFFROAD_OBSTACLES, offroadGround } from './offroad.ts';
import type { Face, Point } from './view-car.ts';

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
