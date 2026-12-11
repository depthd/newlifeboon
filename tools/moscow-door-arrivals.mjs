import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { dist, inside, mix, project } from '../src/city/moscow/geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { fencePanels } from '../src/city/moscow/sports-fences.ts';
import { municipalUnderstory } from '../src/city/moscow/surveyed-planting.ts';
import { Matrix4 } from 'three';

const key = (p) => Math.round(p.x * 100) + ',' + Math.round(p.z * 100);
const hard = new Set(['asphalt', 'marking', 'curb', 'sidewalk']);
const seeds = process.argv[2] ? process.argv[2].split(',').map(Number) : [44, 70, 152];
const selected = process.argv[3] && new Set(process.argv[3].split(',').map(Number));
const pilot = process.argv[4];
for (const seed of seeds) {
  const plan = pilot
      ? generateDistrict('micro', seed, 'inland-upland', true, pilot === 'five-storey' ? pilot : true)
      : generateDistrict('city', seed),
    ground = terrainSampler(plan.site);
  const surfaces = new Surfaces(
    ground,
    () => {},
    () => {},
  );
  surfaces.paint.tri = surfaces.soil.tri = () => {};
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler(),
    occupied = obstacles(plan);
  if (plan.seed === 44 && !pilot && !selected) {
    const placement = plan.sourcePlacements.find((p) => p.blockId === 19);
    const tree = plan.trees
      .filter((t) => t.blockId === 19 && t.survey?.model === 'ель' && !t.survey.trunkOnly)
      .sort(
        (a, b) =>
          Math.hypot(b.survey.dx, b.survey.dz) / b.heightM - Math.hypot(a.survey.dx, a.survey.dz) / a.heightM,
      )[0];
    assert.ok(placement && tree);
    const crown = municipalUnderstory([tree], [placement], surfaces).children[0],
      matrix = new Matrix4();
    crown.getMatrixAt(0, matrix);
    assert.ok(
      Math.hypot(matrix.elements[4], matrix.elements[6]) < 0.01,
      'spruce leader is above its surveyed stem',
    );
    const vertices = crown.geometry.getAttribute('position');
    let boughsAtStem = 0;
    for (let i = 0; i < vertices.count; i += 3) {
      const rs = [0, 1, 2].map((j) => Math.hypot(vertices.getX(i + j), vertices.getZ(i + j)));
      if (Math.min(...rs) < 0.02 && Math.max(...rs) > 0.12) boughsAtStem++;
    }
    assert.ok(boughsAtStem >= 8, 'lower branches meet the bole');
    const support = (p) => sample(p.x, p.z, ground(p.x, p.z)).height;
    const fences = plan.fences.filter((f) => f.blockId === 19 && f.kind === 'mesh');
    assert.ok(fences.length > 0);
    for (const f of fences)
      for (const { a, b, ay, by } of fencePanels(f, support)) {
        for (let j = 0; j <= 24; j++) {
          const t = j / 24;
          assert.ok(ay + (by - ay) * t + 0.075 >= support(mix(a, b, t)), 'mesh penetrates finished pavement');
        }
      }
  }
  const errors = [],
    counts = {},
    blocks = {},
    lengths = { open: [], closed: [] };
  for (const block of plan.blocks) {
    if (selected && !selected.has(block.id)) continue;
    const mapped = plan.sourcePlacements.some((s) => s.blockId === block.id);
    const closed = plan.protectedCourts.find((c) => c.blockId === block.id);
    const type = closed ? 'closed' : mapped ? 'surveyed' : block.fabric;
    const drives = plan.links.filter((l) => l.blockId === block.id && l.kind === 'drive');
    const adjacent = new Map(),
      edges = [];
    function failure(p, car) {
      if (car && closed?.parcels.some((r) => inside(p, r))) return 'protected courtyard';
      const { height, material } = sample(p.x, p.z, ground(p.x, p.z));
      const paved = car
        ? material === 'asphalt' || material === 'marking' || (mapped && material === 'sidewalk')
        : hard.has(material);
      if (!paved) return material;
      if (occupied(p, car ? 1.05 : 0.3, height)) return 'obstacle';
    }
    function trace(a, b, car, door) {
      const n = Math.max(1, Math.ceil(dist(a, b) / 0.28));
      for (let i = 0; i <= n; i++) {
        const p = mix(a, b, i / n);
        if (door && dist(p, door) <= 0.315) continue;
        const reason = failure(p, car);
        if (reason) return { reason, p };
      }
    }
    for (const l of drives) {
      const problem = trace(l.a, l.b, true);
      if (problem) continue;
      const a = key(l.a),
        b = key(l.b);
      if (!adjacent.has(a)) adjacent.set(a, []);
      if (!adjacent.has(b)) adjacent.set(b, []);
      adjacent.get(a).push(b);
      adjacent.get(b).push(a);
      edges.push(l);
    }
    const queue = plan.entries.filter((e) => e.blockId === block.id).map((e) => key(e.at));
    const reached = new Set(queue);
    for (let i = 0; i < queue.length; i++)
      for (const node of adjacent.get(queue[i]) ?? [])
        if (!reached.has(node)) {
          reached.add(node);
          queue.push(node);
        }
    const reachable = edges.filter((l) => reached.has(key(l.a)));
    const housing = plan.buildings.filter((b) => b.blockId === block.id && b.kind === 'house');
    if (housing.length) blocks[type] = (blocks[type] ?? 0) + 1;
    for (const house of housing) {
      for (const entry of house.entrances.filter(
        (e) => e.kind === 'stairwell' && e.primaryDoorIndex === undefined,
      )) {
        const door = closed ? house.entrances.find((e) => e.primaryDoorIndex === entry.doorIndex) : entry;
        const arrival = house.arrivals?.find((a) => a.doorIndex === door?.doorIndex);
        const label = { type, block: block.id, house: house.id, door: entry.doorIndex };
        counts[type] = (counts[type] ?? 0) + 1;
        if (!arrival) {
          errors.push({ ...label, reason: 'missing arrival' });
          continue;
        }
        if (closed) {
          assert.ok(door && door.kind === 'stairwell');
          assert.ok(door.outward.x * entry.outward.x + door.outward.z * entry.outward.z < -0.8);
          const a = interiorTarget(house, entry.doorIndex, seed, plan.venues),
            b = interiorTarget(house, door.doorIndex, seed, plan.venues);
          assert.equal(a.building, b.building);
          assert.equal(a.seed, b.seed);
        }
        assert.ok(dist(arrival.walk[0], arrival.stop) < 0.001 && dist(arrival.walk.at(-1), door.at) < 0.001);
        lengths[closed ? 'closed' : 'open'].push(
          arrival.walk.slice(1).reduce((sum, p, i) => sum + dist(p, arrival.walk[i]), 0),
        );
        const curbside =
          arrival.street &&
          plan.streets.some(
            (s) => Math.abs(s.width / 2 - 1.6 - dist(arrival.stop, project(arrival.stop, s.a, s.b))) < 0.05,
          );
        if (
          failure(arrival.stop, true) ||
          !(curbside || reachable.some((l) => dist(arrival.stop, project(arrival.stop, l.a, l.b)) < 0.045))
        ) {
          errors.push({
            ...label,
            reason: 'car ' + (failure(arrival.stop, true) ?? 'disconnected'),
            at: arrival.stop,
          });
          continue;
        }
        for (let i = 1; i < arrival.walk.length; i++) {
          const err = trace(arrival.walk[i - 1], arrival.walk[i], false, door.at);
          if (err) {
            errors.push({ ...label, reason: 'walk ' + err.reason, at: err.p });
            break;
          }
        }
      }
    }
  }
  const reasons = {};
  for (const e of errors) reasons[e.type + ' ' + e.reason] = (reasons[e.type + ' ' + e.reason] ?? 0) + 1;
  const walkMetres = Object.fromEntries(
    Object.entries(lengths)
      .filter(([, v]) => v.length)
      .map(([k, v]) => {
        v.sort((a, b) => a - b);
        return [k, { median: +v[Math.floor(v.length / 2)].toFixed(2), maximum: +v.at(-1).toFixed(2) }];
      }),
  );
  console.log(
    JSON.stringify({ seed, pilot, blocks, counts, walkMetres, reasons, examples: errors.slice(0, 15) }),
  );
  assert.equal(errors.length, 0, 'Each residential section must have a paved and unobstructed arrival');
}
