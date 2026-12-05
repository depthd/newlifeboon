import { ALL_RED, GREEN } from '../signals.ts';
import { dist, inside, project, streetProfile, type P, type Street } from './geometry.ts';
import type { russianTraffic, TrafficMarking } from './ru-traffic.ts';
import type { carriageways, Curb, junctionLimits, Ramp } from './street-surface.ts';

type Traffic = ReturnType<typeof russianTraffic>;
type Junction = Traffic['junctions'][number];
type RoadGroup = Traffic['groups'][number];
type Crossing = Traffic['crossings'][number];

export const signalReferences = {
  // 6.2.14–6.2.16 (stop lines), 7.4 (installation), 7.5.2–7.5.3 (sequence).
  gost: 'https://www.mos.ru/upload/documents/files/6980/GOSTR52289-2019TehnicheskiesredstvaorganizaciidorojnogodvijeniyaP_.pdf',
  pdd: 'https://www.consultant.ru/document/cons_doc_LAW_2709/4b7a10a56ed37080fc96999db5f3db6f3aa58cc6/',
};

export interface SignalHead {
  id: string;
  /** Pole center in plan coordinates. Identical positions share one support. */
  pole: P;
  facing: P;
  bottomM: number;
  mount: 'curb' | 'median';
}

interface SignalApproach {
  groupId: string;
  streetIndex: number;
  crossingId: string | null;
  stopLineId: string;
  /** Center of the painted strip across this approach, even in the fallback mode. */
  stopLine: { a: P; b: P };
  heads: SignalHead[];
}

interface SignalCrossing {
  crossingId: string;
  /** The incoming group on this arm, and both groups actually crossed. */
  incomingGroupId: string;
  groupIds: string[];
  heads: SignalHead[];
}

type PhaseKind = 'red-amber' | 'vehicle-green' | 'amber' | 'all-red' | 'walk' | 'walk-flash';
interface Phase {
  kind: PhaseKind;
  startS: number;
  endS: number;
  vehicleGroupId: string | null;
  crossingIds: string[];
}

export interface JunctionSignal {
  id: string;
  junctionId: string;
  at: P;
  fallbackRule: Junction['rule'];
  approaches: SignalApproach[];
  crossings: SignalCrossing[];
  phases: Phase[];
  cycleS: number;
  offsetS: number;
}

export const Lamp = { Off: 0, Red: 1, Amber: 2, Green: 4 } as const;

export function localSignalTime(signal: JunctionSignal, seconds: number) {
  const t = (seconds + signal.offsetS) % signal.cycleS;
  return t < 0 ? t + signal.cycleS : t;
}

export function phaseAt(signal: JunctionSignal, localSeconds: number) {
  for (let i = 0; i < signal.phases.length; i++)
    if (localSeconds < signal.phases[i].endS) return signal.phases[i];
  return signal.phases[0];
}

/** Numeric masks are shared by the map, the renderer and movement rules. */
export function vehicleLamp(phase: Phase, groupId: string, enabled: boolean): number {
  if (!enabled) return Lamp.Off;
  if (phase.vehicleGroupId !== groupId) return Lamp.Red;
  switch (phase.kind) {
    case 'red-amber': return Lamp.Red | Lamp.Amber;
    case 'vehicle-green': return Lamp.Green;
    case 'amber': return Lamp.Amber;
    default: return Lamp.Red;
  }
}

export function pedestrianLamp(phase: Phase, crossingId: string, localSeconds: number, enabled: boolean): number {
  if (!enabled) return Lamp.Off;
  if (!phase.crossingIds.includes(crossingId)) return Lamp.Red;
  if (phase.kind === 'walk') return Lamp.Green;
  // Green flashes for the three seconds before red, at 1 Hz with a 50% duty cycle.
  return Math.floor((localSeconds - phase.startS) * 2) % 2 ? Lamp.Off : Lamp.Green;
}

const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const sub = (a: P, b: P): P => ({ x: a.x - b.x, z: a.z - b.z });
const opposite = (v: P): P => ({ x: -v.x, z: -v.z });
const offset = (p: P, u: P, forward: number, right = 0): P => ({
  x: p.x + u.x * forward - u.z * right,
  z: p.z + u.z * forward + u.x * right,
});
const lineDepth = 0.4;
const atRoad = (p: P, s: Street) => dist(p, project(p, s.a, s.b));
const crossRoad = (c: Crossing, p: P, margin = 0) => {
  const span = sub(c.curbs[1], c.curbs[0]), size = Math.hypot(span.x, span.z);
  const delta = sub(p, c.at);
  return Math.abs(delta.x * span.z - delta.z * span.x) < size * (c.width / 2 + margin) &&
    Math.abs(dot(span, delta)) < size * (size / 2 + 2.5);
};

interface Arm {
  group: RoadGroup;
  crossing?: Crossing;
  length: number;
  reach: number;
  half: number;
  dividerHalf: number;
}
interface StreetFurniture {
  curbs: Curb[];
  ramps: Ramp[];
  medians: ReturnType<typeof carriageways>['medians'];
  trees: { at: P; crownM: number }[];
}

export function buildJunctionSignals(
  streets: Street[], traffic: Traffic, limits: ReturnType<typeof junctionLimits>,
  furniture: StreetFurniture, enabled: boolean,
) {
  const groups = new Map(traffic.groups.map((g) => [g.id, g]));
  const crossings = new Map(traffic.crossings.map((c) => [c.id, c]));
  const claimed = new Set<string>();
  const signals: JunctionSignal[] = [], stopLines: TrafficMarking[] = [];
  const occupied = traffic.signs.map((s) => s.pole);
  const geometry = streets.map((s, i) => ({ street: s, half: s.width / 2, i }));
  const medians = new Map<number, typeof furniture.medians>();
  for (const median of furniture.medians) {
    const list = medians.get(median.streetId);
    if (list) list.push(median);
    else medians.set(median.streetId, [median]);
  }

  function clear(p: P, arm: Arm, mount: SignalHead['mount'], placed: P[]) {
    if (occupied.some((other) => dist(other, p) < 0.62) || placed.some((other) => dist(other, p) < 0.62)) return false;
    if (traffic.crossings.some((c) => crossRoad(c, p, 0.42))) return false;
    if (geometry.some(({ street, half, i }) =>
      (mount === 'curb' || i !== arm.group.streetIndex) && atRoad(p, street) < half + 0.37)) return false;
    if (mount === 'median') {
      return (medians.get(arm.group.streetIndex) ?? []).some((m) => {
        const q = project(p, m.a, m.b);
        return dist(p, q) < m.widthM / 2 - 0.25 && dist(q, m.a) > 0.2 && dist(q, m.b) > 0.2;
      });
    }
    return furniture.curbs.some((c) => c.startHeightM > 0.09 && c.endHeightM > 0.09 &&
      dist(p, project(p, c.a, c.b)) < 1.53) &&
      !furniture.ramps.some((r) => inside(p, r.poly)) &&
      !furniture.trees.some((t) => dist(p, t.at) < t.crownM * 0.08 + 0.34);
  }

  function install(junction: Junction, arms: Arm[]) {
    const id = 'signal.' + junction.id;
    const approaches: SignalApproach[] = [], walks: SignalCrossing[] = [], lines: TrafficMarking[] = [];
    const placed: P[] = [];
    const addHead = (name: string, pole: P, facing: P, bottomM: number, mount: SignalHead['mount']): SignalHead => {
      placed.push(pole);
      return { id: id + '.' + name, pole, facing, bottomM, mount };
    };

    for (const arm of arms) {
      const { group, crossing, half, reach } = arm;
      const u = group.travel;
      const nearEdge = crossing ? -dot(sub(crossing.at, junction.at), u) + crossing.width / 2 : reach;
      const stopBack = nearEdge + 4.9;
      // Preserve room for another stop/crosswalk on the other end of the edge.
      if (stopBack + lineDepth > arm.length / 2) return;
      const center = offset(junction.at, u, -stopBack);
      if (traffic.crossings.some((c) => c.groupIds.includes(group.id) && crossRoad(c, center, 0.8))) return;
      const heads: SignalHead[] = [];
      for (const extra of [0.95, 1.35, 0.60, 1.70]) {
        const pole = offset(junction.at, u, -nearEdge - extra, half + 0.75);
        if (!clear(pole, arm, 'curb', placed)) continue;
        const median = offset(junction.at, u, -nearEdge - extra - 0.15);
        const left = offset(junction.at, u, -nearEdge - extra, -half - 0.75);
        const onMedian = arm.dividerHalf > 0.5 && clear(median, arm, 'median', placed);
        if (!onMedian && !clear(left, arm, 'curb', placed)) continue;
        heads.push(addHead(group.id + '.roadside', pole, opposite(u), 2.35, 'curb'));
        heads.push(addHead(group.id + '.duplicate', onMedian ? median : left, opposite(u), 2.55, onMedian ? 'median' : 'curb'));
        break;
      }
      if (!heads.length) return;
      const stopLineId = id + '.' + group.id + '.line';
      const corners = [
        offset(center, u, -lineDepth / 2, arm.dividerHalf),
        offset(center, u, -lineDepth / 2, half - 0.04),
        offset(center, u, lineDepth / 2, half - 0.04),
        offset(center, u, lineDepth / 2, arm.dividerHalf),
      ];
      lines.push({
        id: stopLineId, code: '1.12', kind: 'stop-line', at: center, streetIndex: group.streetIndex,
        width: half - 0.04 - arm.dividerHalf, groupIds: [group.id], ownerId: id, polygons: [corners],
      });
      approaches.push({
        groupId: group.id, streetIndex: group.streetIndex, crossingId: crossing?.id ?? null, stopLineId,
        stopLine: { a: offset(center, u, 0, arm.dividerHalf), b: offset(center, u, 0, half - 0.04) },
        heads,
      });
    }

    for (const arm of arms) {
      const { group, crossing, half } = arm;
      if (!crossing) continue;
      const u = group.travel, heads: SignalHead[] = [];
      const right = { x: -u.z, z: u.x };
      for (const side of [-1, 1]) {
        const facing = side === 1 ? opposite(right) : right;
        let pole: P | undefined;
        for (const gap of [0.85, 1.26, -0.75, -1.42, 1.72]) {
          const candidate = offset(crossing.at, u, Math.sign(gap) * (crossing.width / 2 + Math.abs(gap)), side * (half + 0.62));
          if (clear(candidate, arm, 'curb', placed)) { pole = candidate; break; }
        }
        if (!pole) return;
        heads.push(addHead(crossing.id + (side === 1 ? '.right' : '.left'), pole, facing, 2.1, 'curb'));
      }
      if (group.laneOffsets.length > 2 && arm.dividerHalf > 0.5) {
        const edge = (crossing.medianOpening ? dist(...crossing.medianOpening) : crossing.width) / 2;
        const pole = [0.36, 0.83, -0.36, -0.83]
          .map((gap) => offset(crossing.at, u, Math.sign(gap) * (edge + Math.abs(gap))))
          .find((p) => clear(p, arm, 'median', placed));
        if (!pole) return;
        // A back-to-back pair on one median support addresses both halves of the zebra.
        heads.push(addHead(crossing.id + '.island-left', pole, right, 2.1, 'median'));
        heads.push({ ...heads.at(-1)!, id: id + '.' + crossing.id + '.island-right', facing: opposite(right) });
      }
      walks.push({ crossingId: crossing.id, incomingGroupId: group.id, groupIds: crossing.groupIds, heads });
    }

    const phases: Phase[] = [];
    let cycleS = 0;
    function add(kind: PhaseKind, seconds: number, vehicleGroupId: string | null = null, crossingIds: string[] = []) {
      phases.push({ kind, startS: cycleS, endS: cycleS + seconds, vehicleGroupId, crossingIds });
      cycleS += seconds;
    }
    const exitM = Math.max(...arms.map((a) => a.crossing
      ? dist(a.crossing.at, junction.at) + a.crossing.width / 2 : a.reach));
    // A conservative clearance at a city turning speed of 8 m/s, including a car length.
    const allRed = Math.max(ALL_RED, Math.ceil((Math.max(...lines.map((l) => dist(l.at, junction.at))) + exitM + 5) / 8));
    for (const { group } of arms) {
      add('red-amber', 1, group.id);
      add('vehicle-green', GREEN + 2 * (group.laneOffsets.length - 1), group.id);
      add('amber', 3, group.id);
      add('all-red', allRed);
    }
    const walkIds = walks.map((w) => w.crossingId);
    const longestWalk = Math.max(...arms.flatMap(({ crossing }) => crossing ? [dist(...crossing.curbs)] : []));
    add('walk', Math.max(8, Math.ceil(longestWalk / 1.1)), null, walkIds);
    add('walk-flash', 3, null, walkIds);
    // A pedestrian who starts at the end of flashing can finish before the next release.
    add('all-red', Math.max(ALL_RED, Math.ceil(longestWalk / 1.1)));
    const offsetS = (Math.abs(Math.imul(Math.round(junction.at.x * 10), 73856093) ^
      Math.imul(Math.round(junction.at.z * 10), 19349663)) % (cycleS * 4)) / 4;
    signals.push({ id, junctionId: junction.id, at: junction.at, fallbackRule: junction.rule,
      approaches, crossings: walks, phases, cycleS, offsetS });
    stopLines.push(...lines);
    occupied.push(...placed);
    walks.forEach((w) => claimed.add(w.crossingId));
  }

  for (const j of traffic.junctions) {
    const a = j.approaches;
    if (a.length < 3 || a.length > 4 || a.some((s) => streets[s.streetIndex].kind === 'lane')) continue;
    // Keep local intersections on their existing priority rules. Require a continuous multilane avenue.
    if (!a.some((s) => groups.get(s.incoming)!.laneOffsets.length > 1 &&
      a.some((other) => dot(s.outward, other.outward) < -0.86 && groups.get(other.incoming)!.laneOffsets.length > 1)))
      continue;
    // T and X intersections only. Closely spaced arms make all-red clearance and curb placement unreliable.
    if (a.some((s, i) => a.some((other, k) => k > i && dot(s.outward, other.outward) > 0.72))) continue;
    const arms = a.map(({ incoming, streetIndex }): Arm => {
      const group = groups.get(incoming)!, street = streets[streetIndex], length = dist(group.a, group.b);
      const reach = limits[streetIndex][group.direction === 1 ? 1 : 0];
      const profile = streetProfile(street.width);
      const divider = profile.lanes[Math.floor(profile.lanes.length / 2)];
      const crossing = group.crossingIds.map((id) => crossings.get(id)!).filter((c) => {
        const back = -dot(sub(c.at, j.at), group.travel);
        return c.streetIndex === streetIndex && !claimed.has(c.id) &&
          back >= reach + c.width / 2 && back <= Math.min(length / 2, reach + c.width / 2 + 12);
      }).sort((a, b) => dist(a.at, j.at) - dist(b.at, j.at))[0];
      return { group, length, reach, half: street.width / 2, dividerHalf: divider.width / 2, crossing };
    }).sort((a, b) => Math.atan2(a.group.travel.z, a.group.travel.x) - Math.atan2(b.group.travel.z, b.group.travel.x));
    if (arms.filter((a) => a.crossing).length < 2) continue;
    install(j, arms);
  }

  const byJunction = new Map(signals.map((s) => [s.junctionId, s.id]));
  const byCrossing = new Map(signals.flatMap((s) => s.crossings.map((c) => [c.crossingId, s.id] as const)));
  const markings = enabled
    ? traffic.markings.filter((m) => m.kind !== 'yield-line' || !byJunction.has(m.ownerId)).concat(stopLines)
    : traffic.markings;
  return { signals, markings, byJunction, byCrossing };
}
