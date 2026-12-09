import { courtUseNames } from "./court-uses.ts";
import { center, dist, mix, project, type Street, type Yard, type P } from './geometry.ts';
import type { Link } from './access.ts';
import type { Venue } from './commerce.ts';
import type { ConnectedTransit } from './transit.ts';
import { isShoreWalkLink } from './shore-routing.ts';
import type { Waterfront } from './waterfront.ts';
import type { Park } from './park.ts';
import type { CityAddress } from './addresses.ts';
import type { DetailedBuilding } from './buildings-detail.ts';

export interface CityPlace {
  id: string;
  kind:
    | 'home'
    | 'school'
    | 'nursery'
    | 'retail'
    | 'park'
    | 'court'
    | 'waterfront'
    | 'street'
    | 'metro'
    | 'bus';
  label: string;
  at: P;
  facing: P;
  approach?: P;
  level?: number;
  linkIndex: number;
  buildingId?: string;
  doorIndex?: number;
  yardIndex?: number;
}

/** Survey centimetres at the centre of the physical yard, independent of array order and approach. */
export function yardPlaceId(kind: Yard['kind'], at: P) {
  return `yard/${kind}/${Math.round(at.x * 100)}/${Math.round(at.z * 100)}`;
}

export function isNumericYardAddress(address: string) {
  return /^yard\/\d{1,5}\/\d{1,7}$/.test(address);
}

export function cityPlaces(
  buildings: DetailedBuilding[],
  venues: Venue[],
  parks: (Park & { blockId: number })[],
  yards: (Yard & { blockId: number })[],
  transit: ConnectedTransit,
  links: (Link & { blockId: number })[],
  book: { names: string[]; segments: { streetId: number }[]; buildings: Record<string, CityAddress> },
  streets: Street[],
  shore?: Waterfront | null,
) {
  const places: CityPlace[] = [];
  function address(id: string) {
    const a = book.buildings[id];
    return a ? book.names[a.streetId] + ', ' + a.number : '';
  }
  for (const b of buildings)
    for (const e of b.entrances) {
      if (e.linkIndex === null) continue;
      const kind =
        b.kind === 'house' && e.kind === 'stairwell'
          ? 'home'
          : (b.kind === 'school' || b.kind === 'nursery') && e.kind === 'public'
            ? b.kind
            : undefined;
      if (!kind) continue;
      const title =
        kind === 'home'
          ? 'Подъезд ' + b.entrances.slice(0, e.doorIndex + 1).filter((d) => d.kind === 'stairwell').length
          : kind === 'school'
            ? 'Школа'
            : 'Детский сад';
      places.push({
        id: b.id + '/door/' + e.doorIndex,
        kind,
        label: title + ' · ' + address(b.id),
        at: e.at,
        facing: { x: -e.outward.x, z: -e.outward.z },
        linkIndex: e.linkIndex,
        buildingId: b.id,
        doorIndex: e.doorIndex,
      });
    }
  for (const v of venues)
    places.push({
      id: v.id,
      kind: 'retail',
      label: v.name + ' · ' + address(v.buildingId),
      at: v.origin,
      facing: v.inward,
      linkIndex: v.linkIndex,
      buildingId: v.buildingId,
      doorIndex: v.doorIndex,
    });
  for (const p of parks)
    for (const [i, a] of p.anchors.entries()) {
      const path = p.paths.find((l) => dist(l.a, a.at) < 0.04 || dist(l.b, a.at) < 0.04);
      const to = path ? (dist(path.a, a.at) < 0.04 ? path.b : path.a) : p.boundary[0];
      places.push({
        id: 'park/' + p.blockId + '/' + i,
        kind: 'park',
        label: p.name + ' · вход ' + (i + 1),
        at: a.at,
        facing: { x: to.x - a.at.x, z: to.z - a.at.z },
        linkIndex: a.linkIndex,
      });
    }
  for (const [i, yard] of yards.entries()) {
    if (yard.kind === 'garden') continue;
    const target = center(yard.poly);
    let at: P | undefined,
      nearest = Infinity,
      linkIndex = -1;
    for (const [index, l] of links.entries()) {
      if (l.blockId !== yard.blockId || l.kind !== 'foot') continue;
      const p = project(target, l.a, l.b),
        distance = dist(p, target);
      if (distance < nearest) {
        nearest = distance;
        at = p;
        linkIndex = index;
      }
    }
    if (!at) continue;
    const link = links[linkIndex],
      far = dist(link.a, target) > dist(link.b, target) ? link.a : link.b;
    const approach = mix(at, far, Math.min(1, 8 / Math.max(0.01, dist(at, far))));
    places.push({
      id: yardPlaceId(yard.kind, target),
      yardIndex: i,
      kind: 'court',
      label:
        (yard.use ? courtUseNames[yard.use] : yard.kind === 'play' ? 'Детская площадка' : 'Спортивный двор') + ' · квартал ' + (yard.blockId + 1),
      at,
      approach,
      facing: { x: target.x - approach.x, z: target.z - approach.z },
      linkIndex,
    });
  }
  for (const p of transit.portals) {
    const linkIndex = links.findIndex(
      (l) => l.blockId === p.blockId && l.kind === 'sidewalk' && dist(p.at, project(p.at, l.a, l.b)) < 0.04,
    );
    if (linkIndex < 0) continue;
    const kind = p.kind === 'bus-stop' ? 'bus' : 'metro';
    const l = links[linkIndex],
      far = dist(p.at, l.a) > dist(p.at, l.b) ? l.a : l.b;
    const approach = mix(p.at, far, Math.min(1, 5.5 / Math.max(0.01, dist(p.at, far))));
    places.push({
      id: 'transport/' + p.id,
      kind,
      label:
        p.name +
        ' · ' +
        (kind === 'metro' ? 'вход метро' : 'остановка') +
        (p.direction ? ' · ' + (p.direction === 1 ? 'прямое направление' : 'обратное направление') : ''),
      at: p.at,
      approach,
      facing: { x: p.at.x - approach.x, z: p.at.z - approach.z },
      linkIndex,
    });
  }
  const walks = links.map((l, i) => ({ l, i })).filter(({ l }) => l.kind === 'sidewalk');
  for (const [id, label] of book.names.entries()) {
    const chain = streets.filter((_, i) => book.segments[i].streetId === id);
    const road = chain.reduce((best, s) => (dist(s.a, s.b) > dist(best.a, best.b) ? s : best));
    const middle = mix(road.a, road.b, 0.5),
      length = dist(road.a, road.b);
    const dir = { x: (road.b.x - road.a.x) / length, z: (road.b.z - road.a.z) / length };
    const proposed = {
      x: middle.x - dir.z * (road.width / 2 + 1.6),
      z: middle.z + dir.x * (road.width / 2 + 1.6),
    };
    let best: { at: P; i: number; d: number } | undefined;
    for (const { l, i } of walks) {
      const at = project(proposed, l.a, l.b),
        d = dist(at, proposed);
      if (!best || d < best.d) best = { at, i, d };
    }
    if (!best || best.d > road.width + 3) continue;
    const target = mix(middle, road.b, Math.min(0.5, ((road.width + 9) / length) * 2));
    places.push({
      id: 'street/' + id,
      kind: 'street',
      label,
      at: best.at,
      facing: { x: target.x - best.at.x, z: target.z - best.at.z },
      linkIndex: best.i,
    });
  }
  const bankPaths = new Map<string, { index: number; length: number }>();
  for (const [index, l] of links.entries()) {
    if (!isShoreWalkLink(l) || l.kind === 'crossing') continue;
    const length = dist(l.a, l.b),
      previous = bankPaths.get(l.shorePathId);
    if (!previous || length > previous.length) bankPaths.set(l.shorePathId, { index, length });
  }
  for (const [id, { index }] of bankPaths) {
    const l = links[index];
    if (!isShoreWalkLink(l)) continue;
    const at = mix(l.a, l.b, 0.5);
    const crossing = shore?.crossings.find(c => c.pathId === id);
    const lookout = id === 'walk-lower-terrace' || id === 'walk-far-bank-trail' || id.startsWith('walk-bank-');
    let label = 'Прогулочная набережная';
    if (crossing) label = crossing.roadId.startsWith('path:') ? 'Переход через велодорожку' : 'Переход у набережной';
    else if (id === 'walk-lower-terrace') label = 'Вид на реку с нижней террасы';
    else if (id === 'walk-far-bank-trail') label = 'Вид на реку с береговой тропы';
    else if (id.includes('terrace-access')) label = 'Спуск на нижнюю террасу';
    else if (id === 'walk-bridge') label = 'Пешеходный мост';
    else if (id === 'far-walk-landing' || id === 'walk-bridge-landing') label = 'Подход к мосту';
    else if (id.includes('woodland') || id.includes('fringe')) label = 'Лесная тропа над рекой';
    else if (id === 'far-walk-link' || id === 'walk-quay-link') label = 'Вход на набережную';
    else if (id.startsWith('walk-bank-')) label = 'Прогулка у воды';
    let facing = { x: l.b.x - l.a.x, z: l.b.z - l.a.z };
    if (lookout && shore) {
      // Only a riverside walk or terrace faces the water. Landings retain the route direction.
      let nearest = Infinity;
      const water = shore.water.points;
      for (let i = 0; i < water.length; i++) {
        const p = project(at, water[i], water[(i + 1) % water.length]);
        const d = dist(p, at);
        if (d > 0.001 && d < nearest) {
          nearest = d;
          facing = { x: p.x - at.x, z: p.z - at.z };
        }
      }
    }
    places.push({
      id: 'shore/' + id,
      kind: 'waterfront',
      label: label + ' · ' + (places.filter((p) => p.kind === 'waterfront').length + 1),
      at,
      level: (l.a.y + l.b.y) / 2,
      facing,
      linkIndex: index,
    });
  }
  return places;
}
