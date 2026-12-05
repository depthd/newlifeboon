import assert from 'node:assert/strict';
import { generateDistrict, gameRoads, type Mode } from '../src/city/moscow/district.ts';
import {
  area,
  center,
  dist,
  project,
  mix,
  inside,
  segmentDistance,
  type P,
} from '../src/city/moscow/geometry.ts';
import { planarize } from '../src/world/network.ts';
import { buildWorld } from '../src/world/world.ts';
import { buildNetwork } from '../src/city/traffic.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { waterfrontScene } from '../src/city/moscow/waterfront-scene.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { residentialInterior } from '../src/city/moscow/interiors.ts';
import { isShoreWalkLink } from '../src/city/moscow/shore-routing.ts';
import { publicJourney } from '../src/city/moscow/transit.ts';
import { зерно } from '../src/city/plan.ts';
import { roadWidth } from '../src/world/road.ts';

const key = (p: P) => Math.round(p.x * 1000) + ',' + Math.round(p.z * 1000);
function connected(links: { a: P; b: P }[]) {
  const adjacency = new Map<string, Set<string>>();
  for (const { a, b } of links)
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const k = key(from);
      if (!adjacency.has(k)) adjacency.set(k, new Set());
      adjacency.get(k)!.add(key(to));
    }
  const seen = new Set<string>(),
    stack = [key(links[0].a)];
  while (stack.length) {
    const here = stack.pop()!;
    if (seen.has(here)) continue;
    seen.add(here);
    for (const to of adjacency.get(here)!) if (!seen.has(to)) stack.push(to);
  }
  assert.equal(seen.size, adjacency.size, 'Разорванная сеть');
  return seen;
}
const broken = process.argv.includes('--broken');
const seeds = process.argv
  .slice(2)
  .filter((s) => s !== '--broken')
  .map(Number);
for (const mode of ['center', 'micro', 'estate', 'city'] as Mode[]) {
  let prev = '';
  const defaultSeeds = mode === 'city' ? [6, 42, 44, 3974987321] : [6, 42, 44];
  for (const seed of seeds.length ? seeds : defaultSeeds) {
    const start = performance.now(),
      p = generateDistrict(mode, seed);
    assert.ok(
      Math.abs(p.blocks.reduce((v, b) => v + area(b.poly), 0) - p.width * p.height) < 0.1,
      'Кварталы покрывают район',
    );
    assert.equal(new Set(p.buildings.map((b) => b.id)).size, p.buildings.length);
    connected(p.streets);
    if (broken) {
      const door = key(p.buildings[0].doors[0]);
      p.links = p.links.filter((l) => key(l.a) !== door && key(l.b) !== door);
    }
    // City edges meet at endpoints. The shore landing can fall inside an indexed sidewalk.
    const cityLinks = p.links.filter(l => !('shorePathId' in l));
    const networkEdges: { a: P; b: P }[] = [...p.links];
    for (const l of p.links.filter(isShoreWalkLink)) {
      for (const at of [l.a, l.b]) {
        if (at.shoreNode !== undefined) continue;
        const sidewalk = cityLinks.find(v => v.kind === 'sidewalk' && dist(at, project(at, v.a, v.b)) < 0.0001);
        assert.ok(sidewalk, 'Береговой подход не попал на городской тротуар');
        networkEdges.push({ a: sidewalk.a, b: at });
      }
    }
    const reachable = connected(networkEdges);
    for (const b of p.buildings) {
      assert.ok(b.doors.length > 0 && area(b.poly) > 20);
      for (const d of b.doors) {
        assert.ok(reachable.has(key(d)), b.id + ' без пешеходного маршрута');
        assert.ok(
          b.poly.some((v, i) => dist(d, project(d, v, b.poly[(i + 1) % b.poly.length])) < 0.01),
          b.id + ' вход за пределами фасада',
        );
      }
    }
    // Check interiors along physical paths independently of the routing algorithm.
    const buildingBounds = p.buildings.map((b) => ({
      poly: b.poly,
      x0: Math.min(...b.poly.map((q) => q.x)),
      x1: Math.max(...b.poly.map((q) => q.x)),
      z0: Math.min(...b.poly.map((q) => q.z)),
      z1: Math.max(...b.poly.map((q) => q.z)),
    }));
    for (const l of p.links) {
      const samples = Math.ceil(dist(l.a, l.b) / 2);
      for (let j = 0; j < samples; j++) {
        const point = mix(l.a, l.b, (j + 0.5) / samples);
        assert.ok(
          !buildingBounds.some(
            (b) =>
              point.x > b.x0 && point.x < b.x1 && point.z > b.z0 && point.z < b.z1 && inside(point, b.poly),
          ),
          'Проход пересекает здание',
        );
      }
    }
    const crossings = cityLinks.filter((l) => l.kind === 'crossing');
    assert.equal(p.crossings.length, crossings.length, 'Разметка требуется на каждом переходе');
    assert.equal(
      p.ramps.filter((r) => r.kind === 'crossing').length,
      2 * crossings.length,
      'Понижения с двух сторон',
    );
    for (const crossing of p.crossings) {
      assert.equal(p.links[crossing.linkIndex].kind, 'crossing');
      for (const sign of ['5.19.1', '5.19.2'])
        for (const direction of [-1, 1])
          assert.ok(
            p.signs.some((s) => s.ownerId === crossing.id && s.code === sign && s.direction === direction),
            'Переход без щита',
          );
      assert.ok(
        p.markings.some((m) =>
          m.ownerId === crossing.id && m.kind === 'zebra' &&
          m.code === (crossing.width > 6 ? '1.14.2' : '1.14.1') && m.polygons.length > 0,
        ),
        'Нет разметки',
      );
      assert.ok(
        !p.medians.some((m) => segmentDistance(m.a, m.b, ...crossing.curbs) < 1.9),
        'Разделитель закрывает переход',
      );
    }
    if (mode === 'city' && seed === 3974987321) {
      const walk = p.crossings.find(c => c.streetIndex === 48 && dist(c.at, { x: 25.19, z: 13.22 }) < 10);
      assert.ok(walk, 'Пропал переход между кварталами 20 и 44 у острого примыкания');
      const link = p.links[walk.linkIndex];
      for (const block of [20, 44]) {
        assert.ok(cityLinks.some(l => l.blockId === block && l.kind === 'sidewalk' &&
          [link.a, link.b].some(at => Math.min(dist(at, l.a), dist(at, l.b)) < 0.001)),
          'Переход не соединён с тротуаром квартала ' + block);
        assert.ok(p.ramps.some(r => r.blockId === block && r.kind === 'crossing' &&
          r.widthM >= walk.width - 0.001 && walk.curbs.some(at => dist(at, project(at, r.a, r.b)) < 0.001)),
          'Нет полного понижения в квартале ' + block);
      }
      // Street 49 runs along z = 0. Even the nearest corner of the reserved sign area must clear it.
      const road = p.streets[48], len = dist(road.a, road.b);
      const nearestZ = walk.at.z - (walk.width / 2 + 0.8) * Math.abs(road.b.z - road.a.z) / len
        - (road.width / 2 + 1.3) * Math.abs(road.b.x - road.a.x) / len;
      assert.ok(nearestZ > p.streets[49].width / 2, 'Площадка перехода заходит на соседнюю улицу');
    }
    for (const park of p.parks) {
      assert.ok(park.entries.length >= 1 && park.paths.length > 0, park.status);
      for (const a of park.anchors) {
        const l = p.links[a.linkIndex];
        assert.equal(l.kind, 'sidewalk');
        assert.ok(dist(a.at, mix(l.a, l.b, a.t)) < 0.005, 'Вход в парк указывает на другой тротуар');
      }
      assert.ok(
        park.entries.every((e) => reachable.has(key(e))),
        'Парк отрезан от района',
      );
    }
    for (const b of p.buildings) {
      assert.ok(b.heightM >= b.eavesM && b.heightM > 2.5 * b.floors);
      for (const e of b.entrances) {
        assert.notEqual(e.linkIndex, null);
        const l = p.links[e.linkIndex!];
        assert.ok(dist(e.at, project(e.at, l.a, l.b)) < 0.05, 'Неверный индекс пути к входу');
      }
    }
    for (const l of p.parking) {
      const road = p.links[l.connection.driveIndex];
      assert.equal(road.kind, 'drive');
      assert.ok(dist(l.connection.at, project(l.connection.at, road.a, road.b)) < 0.1, 'Нет въезда в карман');
      for (const bay of l.spaces)
        assert.ok(area(bay.poly) > 12 && inside(center(bay.poly), p.blocks[l.blockId].poly));
    }
    for (const f of p.fences)
      assert.ok(
        !p.links.some((l) => l.blockId === f.blockId && segmentDistance(l.a, l.b, f.a, f.b) < 0.08),
        'Ограда перекрыла маршрут',
      );

    assert.ok(p.buildings.some((b) => b.storefront || b.kind === 'shop'));
    if (mode === 'micro') {
      const schools = p.buildings.filter((b) => b.kind === 'school').length;
      assert.ok(schools > 0 && schools < p.blocks.length);
    }
    if (p.shore) {
      const layers = new Surfaces(() => -9);
      const rails = waterfrontScene(p.shore, layers, new Instances(), p.shoreFurniture);
      const fastGround = layers.compileSampler();
      function checkContact(x: number, z: number, h: number) {
        const original = layers.sample(x, z, h);
        assert.deepEqual(fastGround(x, z, h), original, 'Изменился контакт колеса с городской поверхностью');
        return original;
      }
      const obstruction = obstacles(p, rails);
      if (p.shore.gradeSeparation) {
        const high = rails.find((r) => r.a.y > 5 && r.b.y > 5);
        assert.ok(high);
        const mid = mix(high.a, high.b, 0.5),
          h = (high.a.y + high.b.y) / 2;
        assert.ok(
          obstruction(mid, 0.3, h) && !obstruction(mid, 0.3, h - 10),
          'Ограда эстакады должна действовать только на её уровне',
        );
      }
      for (const fixture of p.shoreFurniture)
        assert.ok(!inside(fixture.at, p.shore.water.points), 'Дерево или скамья в реке');
      for (const road of p.shore.roads)
        for (let i = 1; i < road.points.length; i += 7) {
          const a = road.points[i - 1],
            b = road.points[i],
            at = mix(a, b, 0.5),
            y = (a.y + b.y) / 2;
          assert.ok(
            Math.abs(checkContact(at.x, at.z, y + 0.5).height - y) < 0.3,
            road.id + ' не имеет своей физической поверхности',
          );
        }
      const level = p.shore.gradeSeparation;
      if (level) {
        assert.ok(level.clearanceM > 4.5);
        for (const y of [level.upperY, level.lowerY])
          assert.ok(
            Math.abs(checkContact(level.at.x, level.at.z, y + 0.4).height - y) < 0.18,
            'Потерян отдельный уровень эстакады',
          );
      }
      assert.equal(p.shore.route, undefined, 'Обычная генерация не должна задавать экскурсию');
    }
    assert.equal(p.cycling.parksWithoutRoute.length, 0);
    if (p.shore?.bikeParkAnchor) assert.equal(p.cycling.waterfront, 'attached');
    for (const route of p.cycling.routes) {
      let point = p.cycling.destinations[route.from].at;
      for (const step of route.steps) {
        const path = p.cycling.paths[step.pathIndex];
        assert.ok(dist(point, step.reverse ? path.b : path.a) < 0.05, 'Разрыв веломаршрута');
        point = step.reverse ? path.a : path.b;
      }
      assert.ok(dist(point, p.cycling.destinations[route.to].at) < 0.05);
    }
    for (const path of p.cycling.paths) if (path.facility === 'zebra') assert.equal(path.kind, 'dismount');
    assert.ok(
      p.transit.lines.some((l) => l.kind === 'metro') && p.transit.lines.some((l) => l.kind === 'bus'),
    );
    for (const stop of p.transit.portals)
      assert.ok(reachable.has(key(stop.at)), 'Вход в транспорт отрезан от пешеходной сети');
    const startDoor = p.buildings[0].doors[0],
      endDoor = p.buildings.at(-1)!.doors[0];
    const trip = publicJourney(p.transit, p.links, startDoor, endDoor, { requireTransit: true });
    assert.ok(
      trip && trip.legs.some((l) => l.kind === 'ride') && trip.seconds > 0,
      'Невозможна поездка между зданиями',
    );
    assert.ok(dist(trip.legs[0].from, startDoor) < 0.01 && dist(trip.legs.at(-1)!.to, endDoor) < 0.01);
    const interiors = p.buildings
      .filter((b) => b.kind === 'house')
      .slice(0, 12)
      .flatMap((b) => {
        const door = b.entrances.find((e) => e.kind === 'stairwell');
        const target = door && interiorTarget(b, door.doorIndex, seed,p.venues);
        if (!target) return [];
        const bld = target.building,
          floor = residentialInterior(bld, target.housingClass, зерно(target.seed), target.doorIndex, 1);
        const upper = residentialInterior(
          bld,
          target.housingClass,
          зерно(target.seed),
          target.doorIndex,
          bld.floors,
        );
        assert.ok(dist(floor.entrance, door.at) < 0.01 && dist(upper.entrance, door.at) < 0.01);
        assert.ok(floor.areas.apartmentM2 <= floor.areas.footprintM2 + 0.1);
        for (const core of floor.vertical) assert.ok(upper.vertical.some((c) => c.spaceId === core.spaceId));
        return floor.status;
      });
    assert.ok(
      interiors.some((s) => s !== 'unavailable'),
      'Нет доступных подъездов',
    );
    assert.ok(p.destinations.signs.some((s) => s.kind === 'bus-stop'));
    const roads = gameRoads(p.streets);
    roads.forEach((r, i) => assert.ok(Math.abs(roadWidth(r.type) - p.streets[i].width) < 0.01));
    assert.equal(planarize(roads).edges.length, roads.length, 'Движок потерял улицу');
    if (seed === 42 && mode !== 'city') {
      const world = buildWorld(roads, 'plateau'),
        traffic = buildNetwork(world);
      assert.equal(world.shapes.length, roads.length);
      assert.ok(traffic.ends.every((pair) => pair.length === 2 && pair.every((end) => end !== null)));
    }
    const signature = JSON.stringify(p.streets);
    assert.notEqual(signature, prev, 'При смене зерна улицы остались прежними');
    prev = signature;
    if (seed === 42) assert.deepEqual(generateDistrict(mode, seed), p, 'Повторная генерация изменила карту');
    console.log(
      mode,
      seed,
      p.blocks.length,
      'кварталов,',
      p.buildings.length,
      'зданий,',
      p.links.length,
      'отрезков,',
      Math.round(performance.now() - start),
      'мс',
    );
  }
}
