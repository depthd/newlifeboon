// BASELINE_ROOT can point to the unmodified checkout with its dependencies.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { edgeIndex } from '../src/city/moscow/court-floor.ts';
import { inside as within } from '../src/surface/clip.ts';
import { inside } from '../src/city/moscow/geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { вырастить, horizontalEnvelope, openCrownOffset } from '../src/растения/дерево.ts';
import { ВАРИАНТОВ } from '../src/растения/деревья.ts';

const baseline = process.env.BASELINE_ROOT && (await import(pathToFileURL(resolve(process.env.BASELINE_ROOT, 'src/city/moscow/district.ts')))).generateDistrict;
const seeds = process.argv.slice(2).map(Number);
const template = new Map();
for (const [species, name] of Object.entries({ linden: 'липа', maple: 'клён', birch: 'берёза' })) {
  const forms = [];
  for (let k = 0; k < ВАРИАНТОВ; k++) {
    const s = вырастить(name, ВАРИАНТОВ + k + 1, { кПроезду: true, высокийШтамб: true });
    const { top, radius } = horizontalEnvelope(s, true);
    const limbs = s.ветки.filter(b => b.уровень > 0).flatMap(b => b.точки);
    const low = Math.min(...limbs.map(p => p.y - p.радиус), ...s.листья.map(l => l.y - l.длина));
    // Include bark thickness and leaf size; only the vertical bole lies below.
    assert(low / top >= 0.399, name + ' fork height');
    for (const p of s.ветки[0].точки.filter(p => p.y < top * 0.39)) assert(Math.hypot(p.x, p.z) < 0.0001);
    // Outer leaf anchors in 16 sectors establish *actual* overhang. A disc
    // touching a road can still belong to a tree with no foliage over it.
    const probes = Array(16);
    for (const leaf of s.листья) {
      const i = Math.floor((Math.atan2(leaf.z, leaf.x) + Math.PI) * 16 / (Math.PI * 2)) % 16;
      if (!probes[i] || Math.hypot(leaf.x, leaf.z) > Math.hypot(probes[i].x, probes[i].z)) probes[i] = leaf;
    }
    forms.push({ low: low / top, probes: probes.filter(Boolean).map(p => ({ x: p.x / radius, z: p.z / radius })) });
  }
  template.set(species, forms);
}

for (const seed of seeds.length ? seeds : [44, 70, 152]) {
  const plan = generateDistrict('city', seed);
  let before;
  if (baseline) {
    const old = baseline('city', seed);
    before = old.trees.length;
    const roots = new Set(old.trees.map(t => [t.blockId, t.at.x, t.at.z].join('/')));
    assert(plan.trees.every(t => roots.has([t.blockId, t.at.x, t.at.z].join('/'))));
    for (const field of ['buildings', 'links', 'parking', 'yards', 'estateItems', 'protectedCourts', 'parks']) {
      assert.deepEqual(plan[field], old[field], field);
    }
    for (const [i, f] of plan.courtFloors.entries()) for (const field of ['road', 'walk', 'commons']) {
      assert.deepEqual(f[field], old.courtFloors[i][field], field);
    }
  }
  const base = terrainSampler(plan.site), surfaces = new Surfaces(base, () => {}, () => {});
  surfaces.paint.tri = surfaces.soil.tri = () => {};
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler();
  const level = p => sample(p.x, p.z, base(p.x, p.z)).height;
  let overRoad = 0, leastHeadroom = Infinity, borders = 0, shrubs = 0, roots = 0;
  let patchCount = 0;
  for (const floor of plan.courtFloors) {
    const id = floor.blockId, poly = plan.blocks[id].poly, onRoad = within(floor.road), onWalk = within(floor.walk);
    const hard = edgeIndex([...floor.road, ...floor.walk]);
    const walls = edgeIndex(plan.buildings.filter(b => b.blockId === id).flatMap(b => b.sections?.length ? b.sections.map(s => s.poly) : [b.poly]));
    for (const p of plan.underplants) if (inside(p.at, poly)) {
      patchCount++;
      assert(!onRoad(p.at.x, p.at.z) && !onWalk(p.at.x, p.at.z));
      assert(hard(p.at, p.radius + 0.1) >= p.radius - 0.002, seed + ' herb footprint');
    }
    for (const t of plan.trees.filter(t => t.blockId === id)) {
      roots++;
      const { at, spread } = t;
      assert(spread && !onRoad(at.x, at.z) && !onWalk(at.x, at.z));
      const trunkCorner = Math.SQRT1_2 * 0.06 * t.crownM;
      assert(hard(at, trunkCorner + 0.1) >= trunkCorner - 0.002, seed + ' trunk footprint');
      assert(walls(at, trunkCorner + 0.1) >= trunkCorner - 0.002, seed + ' trunk next to wall');
      const c = Math.cos(spread.heading), n = Math.sin(spread.heading);
      const shift = t.crownHeading === undefined ? 0 : openCrownOffset * spread.along;
      assert(walls({x:at.x + shift*c, z:at.z + shift*n}, spread.along + 0.1) >= spread.along - 0.002);
      if (t.crownHeading === undefined) { assert(hard(at, spread.along + 0.1) >= spread.along); continue; }
      let over = false;
      const y = level(at);
      // A variant depends on scene instancing order. Check both choices.
      for (const form of template.get(t.species)) for (const p of form.probes) {
        const a = p.x * spread.along, b = p.z * spread.across;
        const q = { x: at.x + a*c - b*n, z: at.z + a*n + b*c };
        if (!onRoad(q.x, q.z)) continue;
        over = true;
        const clearance = y - level(q) + form.low * t.heightM;
        assert(clearance > 4.5, 'low branches over drive');
        leastHeadroom = Math.min(leastHeadroom, clearance);
      }
      if (over) overRoad++;
    }
    const beds = plan.frontages[id].gardens;
    borders += beds.length;
    for (const bush of [...plan.shrubs.filter(s => s.blockId === id), ...beds.flatMap(b => b.shrubs)]) {
      shrubs++;
      assert(bush.spread, 'missing bush form');
      const { along, across, heading } = bush.spread;
      for (let j = 0; j < 12; j++) {
        const angle = j * Math.PI / 6, a = along * Math.cos(angle), b = across * Math.sin(angle);
        const x = bush.at.x + a*Math.cos(heading) - b*Math.sin(heading), z = bush.at.z + a*Math.sin(heading) + b*Math.cos(heading);
        assert(!onRoad(x,z) && !onWalk(x,z), [seed,id,bush.at.x,bush.at.z,'shrub on paving'].join(' '));
      }
    }
  }
  assert.equal(patchCount, plan.underplants.length);
  assert(overRoad > 0 && borders > 0 && shrubs > 0);
  console.log(JSON.stringify({ seed, before, trees:plan.trees.length, ordinaryRoots:roots, shrubs, borders,
    patches:patchCount, overRoad, leastHeadroomM:+leastHeadroom.toFixed(2) }));
}
