import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { carOutline, parkedModels } from '../src/city/moscow/parked-cars.ts';
import { shape, conflict } from '../src/city/moscow/courtyard.ts';
import { center, dist, inside, mix, rect } from '../src/city/moscow/geometry.ts';
import { obstacleOutlines, obstacles } from '../src/city/moscow/drive-space.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';

const out = process.argv[2] ?? '/tmp/parking-integration';
mkdirSync(out, { recursive: true });
const extraSeeds = process.argv.slice(3).filter(a => /^\d+$/.test(a)).map(Number);
for (const seed of extraSeeds.length ? extraSeeds : [595722793, 4026347063, 992448573]) {
  const plan = generateDistrict('city', seed), cars = plan.parkedCars;
  const broken = process.argv.includes('--broken');
  if (broken) {
    // Fault injection in the audit copy only. Each displaced hull covers a real surveyed asset.
    const seat = plan.frontages.flatMap(f => f.seats)[0];
    const landing = plan.frontages.flatMap(f => f.pavements).find(p => p.kind === 'landing');
    const rail = plan.parcelBoundaries.find(b => b.spans.length).spans[0];
    const play = plan.yards.find(y => y.kind === 'play');
    [center(landing.poly), mix(rail.a, rail.b, 0.5), center(seat.footprints[0]), center(play.poly)]
      .forEach((at, i) => { cars[i] = { ...cars[i], at }; });
  }
  const byFabric = {}, byUse = {};
  for (const [groups, key] of [[byFabric, 'fabric'], [byUse, 'use']]) {
    for (const b of plan.blocks) {
      const row = groups[b[key]] ??= { blocks: 0, rows: 0, spaces: 0, cars: 0 };
      row.blocks++;
    }
    for (const l of plan.parking) {
      const row = groups[plan.blocks[l.blockId][key]];
      row.rows++; row.spaces += l.spaces.length;
    }
    for (const car of cars) groups[plan.blocks[plan.parking[car.lot].blockId][key]].cars++;
  }
  const footprints = cars.map(c => shape(carOutline(c)));
  const bins = new Map(), samples = {}, violations = {};
  function tiles(h, visit) {
    for (let i = Math.floor(h.x0 / 32); i <= Math.floor(h.x1 / 32); i++)
      for (let j = Math.floor(h.z0 / 32); j <= Math.floor(h.z1 / 32); j++) visit(i + ',' + j);
  }
  for (const [i, h] of footprints.entries()) tiles(h, k => {
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k).push(i);
  });
  function check(name, points, pad = 0) {
    samples[name] = (samples[name] ?? 0) + 1;
    const h = shape(points, pad);
    tiles(h, k => {
      for (const i of bins.get(k) ?? []) if (conflict(h, footprints[i]))
        (violations[name] ??= new Set()).add(i);
    });
  }
  // The native painter receives only triangles accepted by the ground renderer.
  const surfaces = new Surfaces(terrainSampler(plan.site), (a, b, c, material) => {
    if (material === 'sidewalk') check('renderedSidewalkTriangles', [a, b, c]);
  });
  urbanGround(plan, surfaces);
  for (const f of plan.fences) check('yardFences', [f.a, f.b], 0.07);
  for (const frontage of plan.frontages) {
    for (const seat of frontage.seats) for (const poly of seat.footprints) check('yardBenchesAndBins', poly);
    for (const p of frontage.pavements) check('pavedFrontagesAndLandings', p.poly);
    for (const g of frontage.gardens) if (g.rail) check('gardenRails', [g.rail.a, g.rail.b], 0.06);
  }
  for (const p of plan.parcelBoundaries) {
    for (const s of p.spans) check('parcelFences', [s.a, s.b], p.kind === 'verge' ? 0.03 : 0.045);
    for (const g of p.gates) check('parcelGates', [g.a, g.b], 0.10);
    for (const t of p.bollards) check('bollards', [t], 0.10);
  }
  for (const p of plan.parks) {
    for (const item of p.furniture) if (item.kind === 'bench') check('parkBenches', rect(item.at, item.headingRad, 1.86, 0.52));
    for (const z of p.zones) check('parkZones', z.poly);
  }
  for (const y of plan.yards) check('yard-' + y.kind, y.poly);
  for (const e of plan.equipment) check('playEquipment', [e.at], e.clearRadiusM);
  for (const e of plan.estateItems) check('estateEquipment', e.poly);
  for (const l of plan.parking) { check('parkingAisles', l.aisle); check('entryThroats', l.connection.poly); }
  const outlines = obstacleOutlines({ ...plan, parkedCars: [] }).map(o => shape(o.poly, 0.07));
  for (const o of outlines) check('nativeObstacleOutlines', o.points, o.pad);
  const hits = Object.fromEntries(Object.entries(violations).map(([name, indices]) => [name, [...indices].map(i => ({ i, ...cars[i] }))]));
  const ground = terrainSampler(plan.site);
  const surface = surfaces.compileSampler(), blocked = obstacles(plan);
  let onAsphalt = 0, solidCars = 0, maxWheelErrorM = 0;
  for (const c of cars) {
    if (blocked(c.at, 0.28, c.groundY)) solidCars++;
    const m = parkedModels[c.model], dx = Math.cos(c.heading), dz = Math.sin(c.heading);
    for (const f of [-m.wheelbase / 2, m.wheelbase / 2]) for (const r of [-m.track / 2, m.track / 2]) {
      const wheel = surface(c.at.x + dx * f - dz * r, c.at.z + dz * f + dx * r, c.groundY);
      if (wheel.material === 'asphalt') onAsphalt++;
      maxWheelErrorM = Math.max(maxWheelErrorM, Math.abs(wheel.height - c.groundY - c.forwardGrade * f - c.rightGrade * r));
    }
  }
  const report = { seed, cars: cars.length, byFabric, byUse, samples, hits, onAsphalt, solidCars, maxWheelErrorM };

  // Start at an actual stairwell, using the outward direction of its normal.
  const candidates = [];
  for (const house of plan.buildings.filter(b => b.kind === 'house')) for (const [door, e] of house.entrances.entries()) {
    if (e.kind !== 'stairwell') continue;
    const u = e.outward, at = { x: e.at.x + 1.35 * u.x, z: e.at.z + 1.35 * u.z };
    const visible = [];
    for (const [i, c] of cars.entries()) {
      if (plan.parking[c.lot].blockId !== house.blockId) continue;
      const d = dist(at, c.at), dx = c.at.x - at.x, dz = c.at.z - at.z;
      const angle = Math.atan2(dz * u.x - dx * u.z, dx * u.x + dz * u.z) * 180 / Math.PI;
      if (d < 5 || d > 27 || Math.abs(angle) > 25) continue;
      const line = shape([at, c.at], 0.15);
      if (outlines.some(o => conflict(line, o))) continue;
      visible.push({ index: i, lot: c.lot, space: c.space, model: c.model, paint: c.paint, at: c.at, groundY: c.groundY, distance: d, angle });
    }
    if (!visible.length) continue;
    visible.sort((a, b) => a.distance - b.distance);
    const closest = visible[0], score = 0.30 * Math.abs(closest.distance - 10) + 0.06 * Math.abs(closest.angle) - 0.56 * Math.min(4, visible.length);
    candidates.push({
      building: house.id, door, block: house.blockId, fabric: plan.blocks[house.blockId].fabric, at,
      yaw: Math.atan2(u.z, u.x), groundReference: surfaces.sample(at.x, at.z, ground(at.x, at.z)).height, visible, score
    });
  }
  report.candidates = candidates.sort((a, b) => a.score - b.score).slice(0, 8);
  writeFileSync(join(out, seed + '.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(seed, byFabric, Object.fromEntries(Object.entries(hits).map(([k, v]) => [k, v.length])), report.candidates[0]?.building);
  if (broken) {
    for (const [i, k] of ['renderedSidewalkTriangles', 'parcelFences', 'yardBenchesAndBins', 'yard-play'].entries())
      assert.ok(hits[k]?.some(c => c.i === i), 'Проверка пропустила внесённое пересечение ' + k);
  }
  assert.deepEqual(Object.keys(hits), [], 'Кузов пересекает готовый объект. См. отчёт ' + seed);
  assert.equal(onAsphalt, cars.length * 4);
  assert.equal(solidCars, cars.length);
  assert.ok(maxWheelErrorM < 0.028);
  assert.ok(cars.every((c, i) => footprints[i].points.every(p => inside(p, plan.parking[c.lot].spaces[c.space].poly))));
}
