import groundTone from './survey/minties-ground-tone.json' with { type: 'json' };
import { ShapeUtils, Vector2 } from 'three';
import type { Material } from '../../surface/index.ts';
import type { Link } from './access.ts';
import { clipGround, groundFacets } from './terrain.ts';
import { cross, dist, inside, mix, project, type P } from './geometry.ts';
import type { Point3, Surfaces } from './scene-geometry.ts';
import type { DrivewayAprons } from './driveway-aprons.ts';
import { sourcePoint, surveyFeatures, surveyWorld, type SurveyPlacement } from './survey-paving.ts';

// TDB500V material codes. Surface geometry and pedestrian/parking uses come from the survey.
// Local heights and Moscow finish colours are game choices.
const appearance: Record<number, [string, number]> = {
  2201: ['#697e80', 0],
  2204: ['#798d8c', 0],
  2301: ['#747952', 0],
  2303: ['#717856', 0],
  2306: ['#6c7849', 0],
  2307: ['#8b9462', 0],
  2401: ['#958866', 0],
  2402: ['#929d6f', 0],
  2403: ['#819456', 0],
  2404: ['#7a8966', 0],
  2405: ['#8a945e', 0],
  2407: ['#b2a380', 0],
  2409: ['#958568', 0],
  2421: ['#797c77', 0.059],
  2422: ['#a8a79a', 0.094],
  2423: ['#9e998c', 0.106],
  2424: ['#ac9e89', 0.108],
  2425: ['#b2afa1', 0.11],
  2426: ['#a69b83', 0.058],
  2427: ['#a59a80', 0.09],
  2428: ['#a39782', 0.078],
  2430: ['#a3a198', 0.145],
};

const meshCache = new WeakMap<P[][], P[][]>();
function triangles(rings: P[][]) {
  const cached = meshCache.get(rings);
  if (cached) return cached;
  const vertices = rings.flat();
  const [outline, ...holes] = rings.map((ring) => ring.map(({ x, z }) => new Vector2(x, z)));
  const faces = ShapeUtils.triangulateShape(outline, holes).map((t) => t.map((i) => vertices[i]));
  meshCache.set(rings, faces);
  return faces;
}
function trim(poly: P[], boundary: P[]) {
  for (let i = 0; i < boundary.length && poly.length; i++) {
    const a = boundary[i],
      b = boundary[(i + 1) % boundary.length];
    poly = clipGround(poly, (p) => cross(a, b, p));
  }
  return poly;
}
// Municipal paving has full precedence. Between surveyed finishes the lawn takes
// its warm/dry or green cast from an 8 m vegetation index, never a photo texture.
const lawnTones = ['#9d9375','#9a9270','#98916e','#96916c','#94916a','#90916a','#8e9069','#8b8e66',
  '#888d65','#858a62','#81885e','#7c855c','#778358','#738057','#707e55','#6d7b53'];
function lawnTone(t: SurveyPlacement, world: P) {
  const p = sourcePoint(t, world);
  const x = Math.floor((p.x-groundTone.min)/groundTone.step), z = Math.floor((p.z-groundTone.min)/groundTone.step);
  return lawnTones[parseInt(groundTone.rows[z]?.[x] ?? '8', 16)];
}
function lawnBase(t: SurveyPlacement, surfaces: Surfaces, base: (p: P) => number) {
  for (const facet of groundFacets(t.clipPolygon)) {
    const lowX = Math.floor(Math.min(...facet.map(p => p.x)) / 8) * 8, hiX = Math.max(...facet.map(p=>p.x));
    const lowZ = Math.floor(Math.min(...facet.map(p => p.z)) / 8) * 8, hiZ = Math.max(...facet.map(p=>p.z));
    for (let x = lowX; x < hiX; x += 8) {
      const col = clipGround(clipGround(facet, p=>p.x-x), p=>x+8-p.x);
      for (let z = lowZ; z < hiZ; z += 8) {
        const part = clipGround(clipGround(col, p=>p.z-z), p=>z+8-p.z);
        const v = part.map(p => ({...p, y:base(p)-.032, tint:lawnTone(t,p)}));
        for (let i=2;i<v.length;i++) {
          const a=v[0], b=v[i-1], c=v[i];
          if (Math.abs(cross(a,b,c))>.001) surfaces.soil.tri(a,b,c,a.tint,undefined,[a.tint,b.tint,c.tint]);
        }
      }
    }
  }
}
function mutedSoil(p: P, tone: string) {
  const k =
    0.94 + 0.055 * Math.sin(p.x * 0.39 + Math.cos(p.z * 0.23)) + 0.035 * Math.cos(p.z * 0.52 - p.x * 0.18);
  const rgb = parseInt(tone.slice(1), 16);
  return (
    '#' +
    [16, 8, 0]
      .map((shift) =>
        Math.round(((rgb >> shift) & 255) * k)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
export function surveyedGround(
  t: SurveyPlacement,
  paths: Link[],
  surfaces: Surfaces,
  base: (p: P) => number,
  openings: DrivewayAprons,
) {
  lawnBase(t, surfaces, base);
  const { covers, kerbs } = surveyFeatures(t);
  const boundary = t.clipPolygon.map((p) => sourcePoint(t, p));
  for (const f of covers) {
    const style = appearance[f.code];
    if (!style) continue;
    const [color, rise] = f.infillFinish ? [f.infillFinish === 'worn' ? '#a59b85' : f.infillFinish === 'unspecified' ? '#92918a' : style[0], f.osm ? .047 : f.use === 'park' ? .054 : .051] as const : style;
    const walk = f.use === 'pėsč' || f.use === 'dvir';
    const road = f.use === 'park' || f.use === 'kelias' || f.use === 'nuovaža';
    const paved = f.code >= 2421;
    const stone = f.code >= 2423 && f.code <= 2425;
    const mat: Material = road || (f.code === 2421 && !walk) ? 'asphalt' : 'sidewalk';
    const bearing =
      Math.atan2(f.rings[0][1].z - f.rings[0][0].z, f.rings[0][1].x - f.rings[0][0].x) + Math.atan2(t.b, t.a);
    for (const tri of triangles(f.rings)) {
      const clipped = trim(tri, boundary);
      if (clipped.length < 3) continue;
      const world = clipped.map((p) => surveyWorld(t, p));
      for (const part of openings.cut(world, true)) for (const cell of groundFacets(part)) {
        const corners = cell.map((p) => ({
          ...p,
          y: base(p) + openings.level(p, paved ? rise : 0.012),
          tint: paved ? color : mutedSoil(p, f.code === 2404 || f.code === 2402 || f.code === 2307 ? lawnTone(t, p) : color),
        }));
        for (let i = 2; i < corners.length; i++) {
          const a = corners[0],
            b = corners[i - 1],
            c = corners[i];
          if (!paved) surfaces.earth(a, b, c);
          else if (f.infillFinish === 'worn' || f.infillFinish === 'unspecified')
            surfaces.coloured(() => surfaces.triangle(a, b, c, color, mat, mat, bearing));
          else if (f.code === 2421 && !walk) surfaces.triangle(a, b, c, color, mat, mat, bearing);
          else
            surfaces.coloured(() =>
              surfaces.triangle(a, b, c, color, mat, mat, bearing, stone ? bearing : undefined),
            );
        }
      }
    }
  }
  // Survey lines distinguish driving kerbs from the smaller edges of paved paths.
  // Lower a kerb to the surrounding finish where a playable approach crosses it.
  const pathsByCell = new Map<number, Link[]>();
  const cellKey = (x: number, z: number) => x * 8192 + z;
  for (const l of paths) {
    if (l.kind !== 'foot' && l.kind !== 'drive') continue;
    for (let x = Math.floor((Math.min(l.a.x, l.b.x) - 2) / 8); x <= Math.floor((Math.max(l.a.x, l.b.x) + 2) / 8); x++) {
      for (let z = Math.floor((Math.min(l.a.z, l.b.z) - 2) / 8); z <= Math.floor((Math.max(l.a.z, l.b.z) + 2) / 8); z++) {
        const key = cellKey(x, z);
        const links = pathsByCell.get(key);
        if (links) links.push(l); else pathsByCell.set(key, [l]);
      }
    }
  }
  const kerbFace = (a: Point3, b: Point3, c: Point3, tone: string, bearing: number) => {
    const det = cross(a, b, c);
    if (Math.abs(det) < 1e-8) return;
    for (const part of openings.cut([a, b, c], true)) {
      const corners = part.map(p => {
        const y = a.y + ((b.y-a.y)*cross(a,p,c) + (c.y-a.y)*cross(a,b,p)) / det;
        const ground = base(p);
        return {...p, y: ground + openings.level(p, y-ground)};
      });
      for (let i=2; i<corners.length; i++)
        surfaces.triangle(corners[0], corners[i-1], corners[i], tone, 'curb', 'curb', bearing);
    }
  };
  for (const kerb of kerbs) {
    for (let i = 1; i < kerb.path.length; i++) {
      const a = surveyWorld(t, kerb.path[i - 1]),
        b = surveyWorld(t, kerb.path[i]);
      const count = Math.ceil(dist(a, b) / 1.8);
      for (let j = 0; j < count; j++) {
        const start = mix(a, b, j / count),
          end = mix(a, b, (j + 1) / count),
          p = mix(start, end, 0.5);
        if (!inside(start, t.clipPolygon) || !inside(end, t.clipPolygon)) continue;
        const routes = pathsByCell.get(cellKey(Math.floor(p.x / 8), Math.floor(p.z / 8)));
        if (routes?.some((l) => dist(p, project(p, l.a, l.b)) < (l.kind === 'drive' ? 1.5 : 0.85))) continue;
        const tall = kerb.code === 2431,
          half = tall ? 0.075 : 0.055,
          rise = tall ? 0.155 : 0.108;
        const len = dist(start, end);
        if (len < 0.01) continue;
        const nx = ((end.z - start.z) * half) / len,
          nz = ((start.x - end.x) * half) / len;
        const corner = (a: P, k: number, dy: number) => ({
          x: a.x + k * nx,
          z: a.z + k * nz,
          y: base(a) + dy,
        });
        const left = corner(start, 1, rise),
          right = corner(start, -1, rise),
          farLeft = corner(end, 1, rise),
          farRight = corner(end, -1, rise);
        const bearing = Math.atan2(end.z - start.z, end.x - start.x);
        kerbFace(left, right, farRight, '#a6a396', bearing);
        kerbFace(left, farRight, farLeft, '#a6a396', bearing);
        for (const k of [-1, 1]) {
          const l = corner(start, k, rise),
            r = corner(end, k, rise),
            u = corner(start, k * 1.14, 0.015),
            v = corner(end, k * 1.14, 0.015);
          kerbFace(l, u, v, '#949286', bearing);
          kerbFace(l, v, r, '#949286', bearing);
        }
      }
    }
  }
}

// The 2000 photograph documents a short raised stoop on the entrance facade
// of Minties 18. The tread depths and rises are a reconstruction for the one
// reviewed entrance. Sample the apron the player actually walks on.
export function mintiesPorch(at: P, outward: P, surfaces: Surfaces) {
  const local = (u: number, v: number) => ({
    x: at.x + outward.z * u + outward.x * v,
    z: at.z - outward.x * u + outward.z * v,
  });
  const outer = local(0, 1.94);
  const base = surfaces.sample(outer.x, outer.z, surfaces.ground(outer.x, outer.z)).height;
  const vertical = (p: P, y: number) => ({ ...p, y });
  surfaces.coloured(() => {
    for (const [i, depth] of [1.86, 1.53, 1.2].entries()) {
      const width = 1.38 - i * 0.035,
        low = base + i * 0.115,
        high = low + 0.115;
      const rim = [local(-width, -0.06), local(width, -0.06), local(width, depth), local(-width, depth)];
      const top = [
        local(-width + 0.018, -0.06),
        local(width - 0.018, -0.06),
        local(width - 0.018, depth - 0.018),
        local(-width + 0.018, depth - 0.018),
      ];
      surfaces.polygon(top, () => high, '#aaa79b', 'sidewalk');
      for (let j = 1; j <= 3; j++) {
        const k = (j + 1) % 4;
        surfaces.triangle(
          vertical(rim[j], low - 0.012),
          vertical(rim[k], low - 0.012),
          vertical(top[k], high),
          '#878679',
          'sidewalk',
        );
        surfaces.triangle(
          vertical(rim[j], low - 0.012),
          vertical(top[k], high),
          vertical(top[j], high),
          '#878679',
          'sidewalk',
        );
      }
    }
  });
}
