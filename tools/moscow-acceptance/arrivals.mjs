import { dist, inside, project, mix, segmentDistance } from '../../src/city/moscow/geometry.ts';
import { глубинаКруга } from '../../src/city/твердь.ts';
import { elevation } from '../../src/city/moscow/terrain.ts';
import { streetLamps, urbanGround } from '../../src/city/moscow/urban-scene.ts';
import { courtyardLamps } from '../../src/city/moscow/night-light.ts';
import { Surfaces, Instances } from '../../src/city/moscow/scene-geometry.ts';
import { publicSpaces, staticCollisions } from './internals.mjs';
export function arrivals(p, r) {
  const check = r.check,
    terrain = (x, z) => elevation(p.site, x, z);
  const surfaces = new Surfaces(terrain), props = new Instances();
  urbanGround(p, surfaces);
  streetLamps(p, props);
  const { rails, occupied } = publicSpaces(p, surfaces, props, q => terrain(q.x, q.z));
  const sample = surfaces.compileSampler();
  const courtPoles = courtyardLamps(p, props, (x, z) => sample(x, z, terrain(x, z)), occupied);
  const { solidAt } = staticCollisions(p, rails, courtPoles);
  const depth = (q, radius, level) => глубинаКруга(solidAt(level ?? terrain(q.x, q.z)), q.x, q.z, radius);
  const houses = new Map(p.buildings.map((b) => [b.id, b]));
  for (const s of p.places) {
    const d = houses.get(s.buildingId)?.entrances[s.doorIndex];
    if (d) {
      const q = { x: d.at.x + 1.35 * d.outward.x, z: d.at.z + 1.35 * d.outward.z };
      const overlap = depth(q, 0.3);
      check('arrival_' + s.kind, overlap <= 0, { id: s.id, at: s.at, spawn: q, overlap });
    } else {
      const l = p.links[s.linkIndex];
      const tested = [s.approach ?? s.at, s.at, ...[0.25, 0.5, 0.75].map((t) => mix(l.a, l.b, t))];
      check(
        'arrival_' + s.kind,
        tested.some((q) => depth(q, 0.36, s.level) <= 0),
        { id: s.id, at: s.at },
      );
    }
    if (s.kind === 'court') {
      const yard = p.yards[Number(s.id.split('/').at(-1))];
      const gap = inside(s.at, yard.poly)
        ? 0
        : Math.min(
            ...yard.poly.map((v, i) => dist(s.at, project(s.at, v, yard.poly[(i + 1) % yard.poly.length]))),
          );
      if (gap > 0.05) {
        const paths = p.links.filter((l) => l.blockId === yard.blockId && l.kind === 'foot');
        const serving = paths.some(
          (l) =>
            inside(l.a, yard.poly) ||
            inside(l.b, yard.poly) ||
            yard.poly.some(
              (v, i) => segmentDistance(l.a, l.b, v, yard.poly[(i + 1) % yard.poly.length]) < 0.001,
            ),
        );
        check('yardEdgeLink', serving, { id: s.id, at: s.at, gap });
      } else check('yardEdgeLink', true);
      if (gap > (r.metrics.maxYardPointGap ?? 0)) {
        r.metrics.maxYardPointGap = gap;
        r.metrics.farthestYard = { id: s.id, at: s.at };
      }
    }
  }
}
