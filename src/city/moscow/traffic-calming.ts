import { dist, inside, mix, project, segmentDistance, type Building, type P, type Street, type Yard } from './geometry.ts';
import type { Link } from './access.ts';
import type { Curb, Ramp } from './street-surface.ts';
import type { TrafficSign, russianTraffic } from './ru-traffic.ts';

export interface SpeedHump {
  at: P;
  axis: P;
  streetIndex: number;
  crossingId: string;
  width: number;
}
export const humpLength = 5.6, humpRise = 0.07;
const incline = 1.2;
export function humpPoint(h: SpeedHump, along: number, across: number): P {
  return { x: h.at.x + h.axis.x * along - h.axis.z * across,
    z: h.at.z + h.axis.z * along + h.axis.x * across };
}

/** Three affine faces per longitudinal interval. The toe stays flush at the gutter. */
export function humpFaces(h: SpeedHump) {
  const half = h.width / 2, end = humpLength / 2, crest = end - incline;
  const rows = [-end, -crest, crest, end];
  const row = (along: number) => {
    const height = Math.min(humpRise, (end - Math.abs(along)) * humpRise / incline);
    return [-half, -half + 4 * height, half - 4 * height, half].map(n => humpPoint(h, along, n));
  };
  const faces: P[][] = [], paint: P[][] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = row(rows[i - 1]), b = row(rows[i]);
    for (let j = 0; j < 3; j++) faces.push([a[j], a[j+1], b[j+1], b[j]]);
  }
  const square = 0.4, count = Math.floor((h.width - 8 * humpRise) / square);
  for (const dir of [-1, 1]) for (const row of [0, 1])
    for (let j = row; j < count; j += 2) {
      const along = end - 0.16 - row * square, n = (j - count / 2) * square;
      paint.push([humpPoint(h, dir * along, n), humpPoint(h, dir * along, n + square),
        humpPoint(h, dir * (along - square), n + square), humpPoint(h, dir * (along - square), n)]);
    }
  return { faces, paint };
}
export function humpHeight(h: SpeedHump, p: P) {
  const x = p.x - h.at.x, z = p.z - h.at.z;
  const along = Math.abs(h.axis.x * x + h.axis.z * z), across = Math.abs(h.axis.x * z - h.axis.z * x);
  return Math.max(0, Math.min(humpRise, (humpLength / 2 - along) * humpRise / incline, (h.width / 2 - across) / 4));
}

type Context = {
  streets: Street[];
  streetLights: (P & { station: number; streetIndex: number })[];
  crossings: (ReturnType<typeof russianTraffic>['crossings'][number] & { signalId?: string })[];
  groups: ReturnType<typeof russianTraffic>['groups'];
  signs: TrafficSign[];
  curbs: Curb[];
  ramps: Ramp[];
  links: Link[];
  yards: Yard[];
  buildings: Building[];
  trees: { at: P; crownM: number }[];
  cycling: { paths: { a: P; b: P; widthM: number; kind: string }[]; signs: { at: P }[] };
  transit: { lines: { streetIndices: number[] }[]; portals: { at: P }[] };
};
function toRing(p: P, ring: P[]) {
  if (inside(p, ring)) return 0;
  return Math.min(...ring.map((q, i) => dist(p, project(p, q, ring[(i + 1) % ring.length]))));
}

/** Only an unregulated local approach with a nearby child destination and room for both signed approaches. */
export function trafficCalming(plan: Context, limits: number[][], otherPoles: P[]) {
  const humps: SpeedHump[] = [], signs: TrafficSign[] = [];
  const bus = new Set(plan.transit.lines.flatMap(l => l.streetIndices));
  const childSites = [...plan.buildings.filter(b => b.kind === 'school' || b.kind === 'nursery'),
    ...plan.yards.filter(y => y.kind === 'play')].map(y => y.poly);
  const poles = [...plan.signs.map(s => s.pole), ...plan.cycling.signs.map(s => s.at), ...plan.streetLights, ...otherPoles];
  for (const crossing of plan.crossings) {
    const i = crossing.streetIndex, s = plan.streets[i], half = s.width / 2;
    if (s.kind !== 'lane' || bus.has(i) || crossing.signalId ||
      !childSites.some(poly => toRing(crossing.at, poly) <= 65)) continue;
    const length = dist(s.a, s.b), station = dist(s.a, crossing.at);
    const axis = { x: (s.b.x - s.a.x) / length, z: (s.b.z - s.a.z) / length };
    // Place on the longer approach. Keep the nearest toe 12 m away from the zebra.
    const delta = 12 + crossing.width / 2 + humpLength / 2;
    for (const side of station < length / 2 ? [1,-1] : [-1,1]) {
      const along = station + side * delta;
      if (along < limits[i][0] + 12 || along > length - limits[i][1] - 12) continue;
      const h: SpeedHump = { at: mix(s.a, s.b, along / length), axis, streetIndex: i, crossingId: crossing.id, width: s.width };
      if (humps.some(other => other.streetIndex === i || dist(other.at, h.at) < 65)) continue;
      const left = humpPoint(h, 0, -half), right = humpPoint(h, 0, half);
      if (plan.ramps.some(r => segmentDistance(left, right, r.a, r.b) < humpLength / 2 + 1) ||
        plan.transit.portals.some(p => dist(p.at, h.at) < 25) ||
        plan.streets.some((r, j) => i !== j && segmentDistance(left, right, r.a, r.b) < r.width / 2 + 3)) continue;
      if (!plan.streetLights.some(l => l.streetIndex === i && Math.abs(l.station - along) <= 18)) continue;
      function sign(code: '5.20' | '3.24', direction: 1 | -1, distance: number): TrafficSign | undefined {
        const station = along - direction * distance;
        if (station < limits[i][0] + 2 || station > length - limits[i][1] - 2) return;
        const curb = humpPoint(h, -direction * distance, direction * half);
        if (!plan.curbs.some(c => c.startHeightM > 0.12 && c.endHeightM > 0.12 &&
          dist(curb, project(curb, c.a, c.b)) < 0.02)) return;
        const at = humpPoint(h, -direction * distance, direction * (half + 2.18));
        if (poles.some(p => dist(p, at) < 1.25) || plan.trees.some(t => dist(t.at, at) < t.crownM * 0.48) ||
          plan.links.some(l => dist(at, project(at, l.a, l.b)) < ({ drive: 3, foot: 1.25, crossing: 2.6, sidewalk: 0.85 }[l.kind])) ||
          plan.cycling.paths.some(p => p.kind === 'track' && dist(at, project(at, p.a, p.b)) < p.widthM / 2 + 0.55) ||
          plan.buildings.some(b => toRing(at, b.poly) < 0.55)) return;
        const group = plan.groups.find(g => g.streetIndex === i && g.direction === direction)!;
        const ownerId = 'hump-' + crossing.id, id = ownerId + '/' + code + '/' + direction;
        return { id, ownerId, groupId: group.id, streetIndex: i, supportId: id, mount: 'roadside', role: 'primary',
          code, kind: code === '5.20' ? 'speed-hump' : 'speed-limit', direction, at, pole: at, bottomHeight: 2.5,
          travel: group.travel, facing: { x: -group.travel.x, z: -group.travel.z } };
      }
      const panels: TrafficSign[] = [];
      for (const direction of [1,-1] as const) {
        const here = sign('5.20', direction, humpLength / 2);
        // Keep speed signs before the toe, even when the usable stretch ends at a junction.
        let limit: TrafficSign | undefined;
        for (const d of [30, 25, 20, 15, 10]) {
          limit = sign('3.24', direction, d);
          if (limit) break;
        }
        if (here && limit) panels.push(here, limit);
      }
      if (panels.length !== 4) continue;
      humps.push(h);
      signs.push(...panels);
      poles.push(...panels.map(s => s.pole));
      break;
    }
  }
  return { humps, signs };
}
