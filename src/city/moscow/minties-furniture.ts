import data from './data/minties-furniture.json' with { type: 'json' };
import osm from './data/minties-district.json' with { type: 'json' };
import type { Link } from './access.ts';
import type { SourcePlacement } from './minties-block.ts';
import { dist, inside, project, type Building, type P, type Yard } from './geometry.ts';

// The inventory measures bench lengths and point locations. The other kit
// dimensions are metres from the game's models. Angles follow adjacent paths.
const sizes = {
  'bench-flat': [1.8, 0.51],
  'bench-back': [1.8, 0.59],
  'bench-arms': [1.8, 0.61],
  'bench-table': [1.8, 1.36],
  'bench-special': [2, 0.6],
  chair: [0.74, 0.56],
  bin: [0.4, 0.4],
  'bicycle-rack': [1.7, 0.78],
  'single-swing': [2.05, 2.1],
  'double-swing': [3.6, 2.4],
  seesaw: [2.6, 0.64],
  sandbox: [2.3, 2.3],
  'sandbox-lid': [2.3, 2.3],
  slide: [3.8, 1.5],
  'toddler-house': [4.65, 2.72],
  'bridge-tower': [6.65, 2.85],
  roundabout: [1.7, 1.7],
  'spring-rider': [1.05, 0.62],
  'rope-net': [3.28, 3.28],
  'climbing-bridge': [2.9, 1.3],
  jumper: [1.65, 1.65],
} as const;
export type SurveyFurnitureKind = keyof typeof sizes;
export interface SurveyFurniture {
  at: P;
  kind: SurveyFurnitureKind;
  length: number;
  width: number;
  angle: number;
  capacity?: number;
  blockId: number;
  yardIndex: number | null;
}
export function isSurveyEquipment(k: SurveyFurnitureKind) {
  return !(k.startsWith('bench-') || k === 'chair' || k === 'bin' || k === 'bicycle-rack');
}
type Row = [number, number, SurveyFurnitureKind, number | null, number?];
const rows: Row[] = [...(data.rows as Row[])];
// OSM records the position and bicycle capacity. A two-sided hoop serves two
// cycles. The spacing of these simple racks is a rendering assumption.
const points = osm.points;
for (const { x, z, tags } of points)
  if (tags.amenity === 'bicycle_parking') {
    const capacity = Number(tags.capacity);
    if (Number.isSafeInteger(capacity) && capacity > 0) rows.push([x, z, 'bicycle-rack', null, capacity]);
  }

export function municipalFurniture(t: SourcePlacement, links: Link[], houses: Building[], yards: Yard[]) {
  const scale = Math.hypot(t.a, t.b),
    items: SurveyFurniture[] = [];
  for (const [x, z, kind, measuredLength, capacity] of rows) {
    const at = { x: t.tx + t.a * x - t.b * z, z: t.tz + t.b * x + t.a * z };
    if (!inside(at, t.clipPolygon)) continue;
    const rack = capacity ? Math.max(0.08, (Math.ceil(capacity / 2) - 1) * 0.84 + 0.08) : null;
    const length = (measuredLength ?? rack ?? sizes[kind][0]) * scale,
      width = sizes[kind][1] * scale;
    let angle = Math.atan2(t.b, t.a),
      distance = Infinity;
    function consider(a: P, b: P, away: boolean, penalty: number) {
      const target = project(at, a, b),
        d = dist(at, target) + penalty;
      if (d >= distance || dist(a, b) < 0.25) return;
      distance = d;
      angle = Math.atan2(b.z - a.z, b.x - a.x);
      if (((target.x - at.x) * -Math.sin(angle) + (target.z - at.z) * Math.cos(angle)) * (away ? -1 : 1) < 0)
        angle += Math.PI;
    }
    for (const l of links)
      if (l.kind === 'foot' || l.kind === 'drive') consider(l.a, l.b, false, l.kind === 'drive' ? 1 : 0);
    for (const house of houses)
      house.poly.forEach((v, i) => consider(v, house.poly[(i + 1) % house.poly.length], true, 0.35));
    // Minor survey offsets can put the point just beyond the recorded play
    // boundary. Treat that area as equipped but retain the observed location.
    let yardIndex: number | null = null,
      nearest = 4;
    for (const [i, yard] of yards.entries()) {
      if (yard.kind !== 'play') continue;
      if (inside(at, yard.poly)) {
        yardIndex = i;
        break;
      }
      for (const [j, a] of yard.poly.entries()) {
        const gap = dist(at, project(at, a, yard.poly[(j + 1) % yard.poly.length]));
        if (gap < nearest) {
          nearest = gap;
          yardIndex = i;
        }
      }
    }
    items.push({ at, kind, length, width, angle, capacity, blockId: t.blockId, yardIndex });
  }
  return items;
}
