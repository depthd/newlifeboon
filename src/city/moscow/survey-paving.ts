import osm from './data/minties-district.json' with { type: 'json' };
import photo from './survey/ortho-infill.json' with { type: 'json' };
import data from './survey/minties-surfaces.json' with { type: 'json' };
import { inside, type P } from './geometry.ts';

// Coordinates in the survey are tenths of a metre east and south of the LKS94 origin.
export type SurveyPlacement = {
  a: number;
  b: number;
  tx: number;
  tz: number;
  blockId: number;
  clipPolygon: P[];
};
type Bounds = { x0: number; z0: number; x1: number; z1: number };
type Cover = { id: number; code: number; use: string; rings: P[][]; box: Bounds; infillFinish?: string; osm?: boolean };
type Edge = { code: number; path: P[]; box: Bounds };
const grid = 40;
const polygons = new Map<number, Cover[]>();
const photograph = new Map<number, Cover[]>();
const edges = new Map<number, Edge[]>();
const gridKey = (x: number, z: number) => x * 2048 + z;

function decode(pairs: number[]): P[] {
  const points: P[] = [];
  for (let i = 0; i < pairs.length; i += 2) points.push({ x: pairs[i] / 10, z: pairs[i + 1] / 10 });
  return points;
}
function bounds(points: P[]): Bounds {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x);
    z1 = Math.max(z1, p.z);
  }
  return { x0, z0, x1, z1 };
}
function eachCell(box: Bounds, visit: (key: number) => void) {
  for (let x = Math.floor(box.x0 / grid); x <= Math.floor(box.x1 / grid); x++)
    for (let z = Math.floor(box.z0 / grid); z <= Math.floor(box.z1 / grid); z++) visit(gridKey(x, z));
}
function index<T extends { box: Bounds }>(table: Map<number, T[]>, value: T) {
  eachCell(value.box, (key) => {
    const found = table.get(key);
    if (found) found.push(value);
    else table.set(key, [value]);
  });
}
let indexed = false;
function prepare() {
  if (indexed) return;
  for (const row of data.polygons as [number, number, string, number[][]][]) {
    const [id, code, use, raw] = row;
    const rings = raw.map(decode);
    index(polygons, { id, code, use, rings, box: bounds(rings[0]) });
  }
  for (const [, code, raw] of data.kerbs as [number, number, number[]][]) {
    const path = decode(raw);
    index(edges, { code, path, box: bounds(path) });
  }
  const infill = photo.features as { materialCode?: number; kind: string; finish: string; ring: number[][] }[];
  for (const [i, zone] of infill.entries()) {
    const ring = zone.ring.map(([x, z]) => ({x, z}));
    if (ring.length < 3) continue;
    const use = zone.kind === 'parking' ? 'park' : zone.kind === 'foot' ? 'pėsč' : 'kelias';
    const code = zone.materialCode ?? (zone.finish === 'worn' ? 2426 : zone.finish === 'paved' ? 2422 : 2421);
    index(photograph, {id: -i-1, code, use, rings:[ring], box:bounds(ring), infillFinish:zone.finish});
  }
  // OSM delineates outdoor lots even where the municipal material layer ends.
  for (const [i, zone] of osm.areas.entries()) {
    const tags = zone.tags;
    if (tags.amenity !== 'parking' || (tags.parking !== 'surface' && tags.parking !== 'street_side')) continue;
    const ring = zone.ring.map(([x, z]) => ({x, z}));
    if (ring.length < 3) continue;
    const finish = tags.surface === 'asphalt' ? 'asphalt' : tags.surface === 'paving_stones' ? 'paved' : 'unspecified';
    index(photograph, {id:-10000-i, code:finish === 'paved' ? 2424 : 2421, use:'park', rings:[ring],
      box:bounds(ring), infillFinish:finish, osm:true});
  }
  indexed = true;
}
export function sourcePoint(t: SurveyPlacement, p: P): P {
  const x = p.x - t.tx,
    z = p.z - t.tz,
    s = t.a * t.a + t.b * t.b;
  return { x: (t.a * x + t.b * z) / s, z: (t.a * z - t.b * x) / s };
}
export function surveyWorld(t: SurveyPlacement, p: P): P {
  return { x: t.tx + t.a * p.x - t.b * p.z, z: t.tz + t.b * p.x + t.a * p.z };
}
export function surveyPavingAt(x: number, z: number, includePhotograph = false): Cover | undefined {
  prepare();
  const key = gridKey(Math.floor(x / grid), Math.floor(z / grid));
  const mapped = polygons.get(key)?.find(
    (f) =>
      f.code >= 2421 &&
      f.code <= 2430 &&
      x >= f.box.x0 &&
      x <= f.box.x1 &&
      z >= f.box.z0 &&
      z <= f.box.z1 &&
      inside({ x, z }, f.rings[0]) &&
      !f.rings.slice(1).some((r) => inside({ x, z }, r)),
  );
  return mapped ?? (includePhotograph ? photograph.get(key)?.find(f=>inside({x,z},f.rings[0])) : undefined);
}
export function surveyFeatures(t: SurveyPlacement) {
  prepare();
  const box = bounds(t.clipPolygon.map((p) => sourcePoint(t, p)));
  const covers = new Set<Cover>(),
    kerbs = new Set<Edge>();
  eachCell(box, (key) => {
    for (const record of photograph.get(key) ?? []) covers.add(record);
    for (const record of polygons.get(key) ?? []) covers.add(record);
    for (const record of edges.get(key) ?? []) kerbs.add(record);
  });
  return { covers, kerbs };
}
