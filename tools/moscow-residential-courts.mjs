// Run from the checkout with Node 24: node tools/moscow-residential-courts.mjs
import assert from 'node:assert/strict';
import { зерно } from '../src/city/plan.ts';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { fiveStoreyBlocks, fiveStoreyFabric } from '../src/city/moscow/five-storey-blocks.ts';
import { microFabric } from '../src/city/moscow/micro.ts';
import { cross, dist, inside, mix, project } from '../src/city/moscow/geometry.ts';
import { sourcePoint } from '../src/city/moscow/survey-paving.ts';
import survey from '../src/city/moscow/data/minties-district.json' with { type: 'json' };
import { interiorTarget } from '../src/city/moscow/interior-target.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';

const personRadius = 0.3;
const footprint = ({ id, poly, doors, floors }) => ({ id, poly, doors, floors });
const footMaterials = new Set(['sidewalk', 'asphalt', 'curb', 'marking']);

function checkRoute(path, driving, ground, sample, occupied, label, pavedDrive = false) {
  assert.ok(path.length >= 2, label);
  for (let j = 1; j < path.length; j++) {
    const a = path[j - 1],
      b = path[j],
      steps = Math.max(1, Math.ceil(dist(a, b) / 0.25));
    for (let i = 0; i <= steps; i++) {
      const p = mix(a, b, i / steps),
        surface = sample(p.x, p.z, ground(p.x, p.z));
      assert.ok(
        driving
          ? surface.material === 'asphalt' || (pavedDrive && surface.material === 'sidewalk')
          : footMaterials.has(surface.material),
        `${label}, segment ${j}, (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${surface.material}`,
      );
      // The final endpoint is the door in the actual collision wall.
      if (!driving && j === path.length - 1 && dist(p, b) <= personRadius + 0.01) continue;
      assert.ok(
        !occupied(p, driving ? 1.05 : personRadius, surface.height),
        `${label}, blocked at ${p.x}, ${p.z}`,
      );
    }
  }
}

function checkGate(plan, court, occupied, ground, label) {
  const yard = plan.yards.findIndex((y) => y.blockId === court.blockId && y.poly === court.play);
  assert.ok(yard >= 0, label);
  const gates = plan.gates.filter((g) => g.yardIndex === yard && g.open && g.widthM > 2 * personRadius);
  const walk = plan.links.filter(
    (l) => l.blockId === court.blockId && l.kind === 'foot' && inside(l.a, court.play) !== inside(l.b, court.play),
  );
  // Intersect the actual path and open span. A gate elsewhere on the fence
  // cannot make a blocked approach pass this check.
  const passable = gates.some((g) =>
    walk.some((l) => {
      const a = cross(g.a, g.b, l.a),
        b = cross(g.a, g.b, l.b);
      if (a * b > 0 || Math.abs(a - b) < 1e-8) return false;
      const at = mix(l.a, l.b, a / (a - b));
      return (
        dist(at, project(at, g.a, g.b)) < 0.001 &&
        Math.min(dist(at, g.a), dist(at, g.b)) > personRadius &&
        !occupied(at, personRadius, ground(at.x, at.z))
      );
    }),
  );
  assert.ok(passable, `${label}, missing open playground entrance`);
}

for (const seed of [44, 70]) {
  const plan = generateDistrict('city', seed),
    ground = terrainSampler(plan.site);
  const surfaces = new Surfaces(
    ground,
    () => {},
    () => {},
  );
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler(),
    occupied = obstacles(plan);
  const used = new Set();
  assert.ok(
    plan.sourcePlacements.some((t) => t.profile === 'estate'),
    'Expected a modern surveyed housing estate',
  );
  assert.ok(plan.sourcePlacements.length > 1, 'Expected different neighbourhood windows');
  for (const t of plan.sourcePlacements) {
    const label = `survey city ${seed}, block ${t.blockId}`;
    const houses = plan.buildings.filter((b) => b.blockId === t.blockId);
    if (t.profile === 'estate') {
      assert.ok(houses.filter((b) => (b.surveyHeight?.year ?? 0) >= 1999).length >= 4, label);
      assert.ok(
        houses.every((b) => b.housingType === 'estate'),
        label,
      );
      assert.ok(
        plan.estateItems.every((e) => e.blockId !== t.blockId),
        label,
      );
    }
    assert.ok(houses.filter((b) => b.kind === 'house').length >= 4, label);
    assert.ok(Math.abs(Math.hypot(t.a, t.b) - 1) < 1e-10, label);
    for (const b of houses) {
      const id = b.id.slice(('minties-' + t.blockId + '-').length);
      assert.ok(!used.has(id), `Duplicate survey building ${id}`);
      used.add(id);
      const original = survey.buildings.find((o) => o.id === id);
      assert.ok(original, label);
      for (const p of b.poly) {
        const q = sourcePoint(t, p);
        assert.ok(
          original.ring.some(([x, z]) => Math.hypot(x - q.x, z - q.z) < 0.001),
          `Altered outline of ${id}`,
        );
      }
      if (original.surveyHeight) assert.equal(b.heightM, original.surveyHeight.heightM, label);
      assert.ok(
        b.entrances.every((e) => e.linkIndex !== null),
        `Unconnected door in ${id}`,
      );
    }
    const house = houses.find((b) => b.id === t.buildingId);
    assert.deepEqual(t.walkPath.at(-1), house.entrances[t.doorIndex].at, label);
    if (house.id.endsWith('-osm:w96820258')) {
      const door = house.entrances[t.doorIndex];
      const levels = [1.94, 1.72, 1.39, 0.8].map((v) => {
        const x = door.at.x + v * door.outward.x,
          z = door.at.z + v * door.outward.z;
        return sample(x, z, ground(x, z)).height;
      });
      for (let n = 1; n < levels.length; n++)
        assert.ok(levels[n] - levels[n - 1] > 0.09 && levels[n] - levels[n - 1] < 0.14, label + ' stoop rise');
      assert.ok(interiorTarget(house, t.doorIndex, seed), label + ' apartment entrance');
      for(const id of ['18-shoulder-north','18-shoulder-middle']){
        const lot=plan.parking.findIndex(l=>l.blockId===t.blockId && l.sourceBayId===id);
        assert.ok(lot>=0,label+' missing '+id);
        const cars=plan.parkedCars.filter(c=>c.lot===lot).length;
        assert.ok(cars>0 && cars<plan.parking[lot].spaces.length,label+' occupied and available '+id);
      }
    }
    assert.ok(
      plan.entries.some((e) => e.blockId === t.blockId && dist(e.at, t.drivePath[0]) < 0.001),
      label,
    );
    checkRoute(t.drivePath, true, ground, sample, occupied, label + ' drive', true);
    checkRoute(t.walkPath, false, ground, sample, occupied, label + ' walk');
  }
  assert.deepEqual(new Set(plan.residentialCourts.map((c) => c.accessType)), new Set(['through', 'turnaround']));
  const olderBlocks = fiveStoreyBlocks(plan.blocks, new Set(plan.sourcePlacements.map(c => c.blockId)), seed);
  for (const court of plan.residentialCourts) {
    const block = plan.blocks[court.blockId],
      label = `city ${seed} block ${block.id}`;
    const random = зерно(seed ^ Math.imul(block.id + 1, 0x45d9f3b));
    const older = olderBlocks.has(block.id) ? fiveStoreyFabric(block, random, seed) : undefined;
    const original = older?.buildings.length ? older : microFabric(block, random, 'residential');
    const houses = plan.buildings.filter((b) => b.blockId === block.id),
      h = houses.find((b) => b.id === court.buildingId);
    assert.deepEqual(houses.map(footprint), original.buildings.map(footprint), label);
    assert.deepEqual(court.walkPath.at(-1), h?.entrances[court.doorIndex]?.at, label);
    const gates = plan.entries.filter((e) => e.blockId === block.id);
    const endpoints =
      court.accessType === 'through' ? [court.drivePath[0], court.drivePath.at(-1)] : [court.drivePath[0]];
    for (const at of endpoints)
      assert.ok(
        gates.some((g) => dist(at, g.at) < 0.001),
        `${label}, disconnected street mouth`,
      );
    if (court.accessType === 'turnaround') assert.ok(inside(court.drivePath.at(-1), court.turningHead), label);
    else assert.ok(dist(...endpoints) > 20, `${label}, coincident through gates`);
    checkRoute(court.drivePath, true, ground, sample, occupied, `${label} drive`);
    checkRoute(court.walkPath, false, ground, sample, occupied, `${label} walk`);
    checkGate(plan, court, occupied, ground, label);
  }
}
