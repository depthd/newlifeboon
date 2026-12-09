import { carOutline } from './parked-cars.ts';
import { trunkDiameter } from './courtyard.ts';
import { dist, inside, mix, project, rect, type P } from './geometry.ts';
import { elevation } from './terrain.ts';
import { зерно } from '../plan.ts';
import { круг, type Круг } from '../твердь.ts';
import type { District } from './district.ts';

export function spawnPoint(plan: District) {
  const rand = зерно(plan.seed ^ 0x682b);
  const candidates = plan.streets.filter(
    (s) =>
      dist(s.a, s.b) > 58 &&
      ![s.a, s.b].every((p) => p.x === 0 || p.z === 0 || p.x === plan.width || p.z === plan.height),
  );
  const road = candidates[Math.floor(rand() * candidates.length)] ?? plan.streets[0];
  const d = dist(road.a, road.b),
    ux = (road.b.x - road.a.x) / d,
    uz = (road.b.z - road.a.z) / d;
  const dir = rand() < 0.5 ? 1 : -1,
    t = 0.36 + 0.28 * rand(),
    offset = (road.width / 2 - 1.75) * dir;
  return {
    x: road.a.x + ux * d * t - uz * offset,
    z: road.a.z + uz * d * t + ux * offset,
    yaw: Math.atan2(uz * dir, ux * dir),
  };
}

type Rail = { a: P & { y: number }; b: P & { y: number } };
export type Obstacle = { poly: P[]; closed: boolean; level?: number; circle?: Круг };

export function obstacleOutlines(plan: District, rails: Rail[] = []): Obstacle[] {
  const outlines: Obstacle[] = [];
  function add(poly: P[], closed: boolean, level?: number) {
    outlines.push({ poly, closed, level });
  }
  function addTrunk(at: P, radius: number, level?: number) {
    // Keep the square bounds for the spatial index. Both the route probe
    // and the live physics use the actual circular stem for contact.
    outlines.push({ poly: rect(at, 0, 2 * radius, 2 * radius), closed: true, level, circle: круг(at.x, at.z, radius) });
  }
  for (const bay of plan.restBays) add(bay.seat,true);
  for (const e of plan.equipment) {
    const theta = e.headingRad,
      co = Math.cos(theta),
      si = Math.sin(theta);
    const box = (x: number, z: number, length: number, depth: number) =>
      add(
        rect(
          {
            x: e.at.x + x * co - z * si,
            z: e.at.z + x * si + z * co,
          },
          theta,
          length,
          depth,
        ),
        true,
      );
    if (e.kind === 'ping-pong' || e.kind === 'court-bench') box(0, 0, e.lengthM, e.widthM);
    if (e.kind === 'shade-bench') {
      box(0, -e.widthM * 0.18, Math.min(2.4, e.lengthM * 0.77), 0.6);
      for (const x of [-0.44, 0.44])
        for (const z of [-0.43, 0.43]) box(x * e.lengthM, z * e.widthM, 0.13, 0.13);
    }
    if (e.kind === 'drying-frame') for (const end of [-0.5, 0.5]) box(e.lengthM * end, 0, 0.09, 0.09);
  }
  for(const floor of plan.courtFloors??[]) for(const place of floor.commons)
    for(const outline of place.obstacles)add(outline,true);
  for (const car of plan.parkedCars) add(carOutline(car), true, car.groundY);
  const boundaryLevel = (p: P) => elevation(plan.site, p.x, p.z);
  for (const at of plan.kirov?.signs ?? []) add(rect(at,0,.12,.12),true,boundaryLevel(at));
  for (const ring of plan.kirov?.renewal?.rings ?? [])
    add(rect(ring.at,0,ring.radius*2,ring.radius*2),true,boundaryLevel(ring.at));
  for (const p of plan.kirov?.planters ?? []) add(rect(p,0,1.22,1.04),true,boundaryLevel(p));
  for (const site of plan.parcelBoundaries ?? []) {
    for (const span of site.spans) {
      const length = dist(span.a, span.b), count = Math.ceil(length / 10);
      const yaw = Math.atan2(span.b.z - span.a.z, span.b.x - span.a.x);
      for (let i = 0; i < count; i++) {
        const p = mix(span.a, span.b, (i + 0.5) / count);
        add(rect(p, yaw, length / count, site.kind === 'verge' ? 0.06 : 0.09), true, boundaryLevel(p));
      }
    }
    if (site.kind !== 'verge') {
      for (const gate of site.gates) {
        const yaw = Math.atan2(gate.b.z - gate.a.z, gate.b.x - gate.a.x);
        for (const post of [gate.a, gate.b]) add(rect(post, yaw, 0.19, 0.19), true, boundaryLevel(post));
      }
    }
    for (const p of site.bollards) add(rect(p, 0, 0.14, 0.14), true, boundaryLevel(p));
  }
  for (const f of plan.surveyFurniture) {
    if (f.kind === 'jumper') continue; // Flush trampoline mat can be walked across.
    add(rect(f.at, f.angle, f.length, f.width), true);
  }
  for (const b of plan.buildings) add(b.poly, true);
  for (const frontage of plan.frontages) for (const seat of frontage.seats)
    for (const poly of seat.footprints) add(poly, true);
  for (const f of plan.fences) add([f.a, f.b], false);
  for (const frontage of plan.frontages) for (const {rail} of frontage.gardens)
    if (rail) add([rail.a, rail.b], false);
  for (const tree of plan.trees) addTrunk(tree.at, trunkDiameter(tree) / 2);
  for (const tree of plan.fringe?.trees ?? []) {
    const diameter = Math.max(0.26, 0.036 * tree.height);
    addTrunk(tree.at, diameter / 2, tree.at.y);
  }
  for (const park of plan.parks) {
    for (const tree of park.trees) addTrunk(tree.at, tree.crownM * 0.065 / 2);
    for (const f of park.furniture) {
      if (f.kind === 'bench') add(rect(f.at, f.headingRad, 1.86, 0.52), true);
      if (f.kind === 'lamp') add(rect(f.at, 0, 0.14, 0.14), true);
    }
  }
  for (const avenue of plan.parkAvenues ?? []) for (const entrance of avenue.entrances ?? [])
    for (const bay of entrance.bays) for (const item of bay.items) add(item.footprint, true);
  for (const f of plan.shoreFurniture) {
    if (f.kind === 'native') {
      addTrunk(f.at, f.trunkRadius, f.groundY);
    } else {
      add(rect(f.at, f.heading, f.kind === 'bench' ? 1.85 : 0.29, f.kind === 'bench' ? 0.46 : 0.29), true, -0.09);
    }
  }
  const poles = new Set<string>();
  for (const s of plan.signs) {
    if (!poles.has(s.supportId)) {
      poles.add(s.supportId);
      add(rect(s.pole, 0, 0.095, 0.095), true);
    }
  }
  for (const signal of plan.signals)
    for (const approach of [...signal.approaches, ...signal.crossings])
      for (const head of approach.heads) {
        const key = head.pole.x + '/' + head.pole.z;
        if (poles.has(key)) continue;
        poles.add(key);
        add(rect(head.pole, 0, 0.16, 0.16), true);
      }
  for (const { a, b } of rails) add([a, b], false, (a.y + b.y) / 2);
  return outlines;
}

export function obstacles(plan: District, rails: Rail[] = []) {
  const cells = new Map<string, Obstacle[]>();
  for (const object of obstacleOutlines(plan, rails)) {
    const xs = object.poly.map((p) => p.x),
      zs = object.poly.map((p) => p.z);
    for (let i = Math.floor((Math.min(...xs) - 2) / 32); i <= Math.floor((Math.max(...xs) + 2) / 32); i++)
      for (let j = Math.floor((Math.min(...zs) - 2) / 32); j <= Math.floor((Math.max(...zs) + 2) / 32); j++) {
        const key = i + ',' + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(object);
      }
  }
  return (p: P, radius: number, height?: number) => {
    for (const o of cells.get(Math.floor(p.x / 32) + ',' + Math.floor(p.z / 32)) ?? []) {
      if (o.level !== undefined && (height === undefined || Math.abs(height - o.level) > 1.65)) continue;
      if (o.circle) {
        if (dist(p, o.circle) < radius + o.circle.r) return true;
        continue;
      }
      if (o.closed && inside(p, o.poly)) return true;
      for (let i = 0; i < (o.closed ? o.poly.length : o.poly.length - 1); i++)
        if (dist(p, project(p, o.poly[i], o.poly[(i + 1) % o.poly.length])) < radius) return true;
    }
    return false;
  };
}

/** A user may choose any generated street on the map. A normal new game uses spawnPoint. */
export function selectedSpawn(plan: District, id: string | null, progress: number, direction = 1) {
  const ordinary = id?.match(/^city-(\d+)$/);
  const road = ordinary ? plan.streets[Number(ordinary[1])] : undefined;
  const shore = plan.shore?.roads.find((s) => id === 'water-' + s.id);
  if (!road && !shore) return;
  const points = shore?.points ?? [
      { ...road!.a, y: 0 },
      { ...road!.b, y: 0 },
    ],
    width = shore?.widthM ?? road!.width;
  const ds = points.slice(1).map((p, i) => dist(p, points[i]));
  let travel =
    Math.min(0.94, Math.max(0.06, Number.isFinite(progress) ? progress : 0.5)) *
    ds.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ds.length; i++) {
    const d = ds[i];
    if (d < 0.001) continue;
    if (travel > d && i < ds.length - 1) {
      travel -= d;
      continue;
    }
    const a = points[i],
      b = points[i + 1],
      u = travel / d,
      dx = (b.x - a.x) / d,
      dz = (b.z - a.z) / d;
    const dir = shore?.oneWay || direction >= 0 ? 1 : -1;
    const lane = shore?.oneWay ? 0 : (width / 2 - 1.75) * dir;
    return {
      x: a.x + dx * travel - dz * lane,
      z: a.z + dz * travel + dx * lane,
      y: shore ? a.y + (b.y - a.y) * u : undefined,
      yaw: Math.atan2(dz * dir, dx * dir),
    };
  }
}
