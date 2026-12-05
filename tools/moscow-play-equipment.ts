import { resolvePlace } from '../src/city/moscow/yard-links.ts';
import assert from 'node:assert/strict';
import { InstancedMesh } from 'three';
import { generateDistrict, type District, type Mode } from '../src/city/moscow/district.ts';
import { center, dist, inside, inset, mix, project, sidewalkWidth, type P } from '../src/city/moscow/geometry.ts';
import { parkScene } from '../src/city/moscow/park-scene.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';

const fixtures = [
  {
    seed: 3222181716, place: 'yard/27/101', main: 'bridge-tower',
    approach: { x: 1834.0118985397953, z: 148.81632632078487 }, heading: -2.2394578971346375,
  },
  {
    seed: 616422570, place: 'yard/37/235', main: 'toddler-house',
    approach: { x: 103.83224430097087, z: 1433.9595091153844 }, heading: 0,
  },
] as const;
const pathRadius = { drive: 3, foot: 1.25, sidewalk: 1.8, crossing: 2.25 };
const edgeGap = (at: P, ring: P[]) => Math.min(...ring.map((p, i) => dist(at, project(at, p, ring[(i + 1) % ring.length]))));

function verifyYards(plan: District) {
  const land = plan.blocks.map(b => inset(b.poly, b.widths.map(w => w + sidewalkWidth(w) + 1)));
  const byYard = new Map<number, District['equipment']>();
  for (const item of plan.equipment) {
    const { at, yardIndex, blockId, kind, finish, clearRadiusM: radius } = item;
    const yard = plan.yards[yardIndex];
    assert.equal(finish === 'sport', yard.kind === 'pitch');
    assert.equal(yard.blockId, blockId);
    for (const poly of [yard.poly, land[blockId]]) {
      assert.ok(inside(at, poly) && edgeGap(at, poly) > radius, 'Оборудование вышло за площадку');
    }
    assert.ok(plan.links.every(l => l.blockId !== blockId ||
      dist(at, project(at, l.a, l.b)) >= radius + pathRadius[l.kind] - 1e-6), 'Оборудование перекрыло проход или проезд');
    if (kind !== 'goal') {
      const mid = center(yard.poly);
      let nearest: P | undefined, gap = Infinity;
      for (const l of plan.links) {
        if (l.blockId !== blockId || l.kind !== 'foot') continue;
        const p = project(mid, l.a, l.b), d = dist(p, mid);
        if (d < gap) {
          nearest = p;
          gap = d;
        }
      }
      if (nearest && gap > 2) {
        const end = mix(nearest, mid, 0.67);
        assert.ok(dist(at, project(at, nearest, end)) >= radius + 0.9 - 1e-6, 'Проход в центре двора занят');
      }
    }
    if (!byYard.has(yardIndex)) byYard.set(yardIndex, []);
    byYard.get(yardIndex)!.push(item);
  }

  let workouts = 0, pitches = 0, maxTriangles = 0;
  for (const items of byYard.values()) {
    const activities = items.filter(e => e.kind !== 'goal');
    const kinds = new Set(activities.map(e => e.kind === 'shaded-sandbox' ? 'sandbox' : e.kind));
    assert.equal(kinds.size, activities.length, 'Активность продублирована');
    const field = items.find(e => e.pitch)?.pitch;
    for (const [i, a] of items.entries()) {
      for (const b of items.slice(i + 1)) {
        assert.ok(dist(a.at, b.at) >= a.clearRadiusM + b.clearRadiusM - 1e-6, 'Зоны оборудования пересеклись');
      }
      if (field && a.kind !== 'goal') {
        assert.ok(!inside(a.at, field) && edgeGap(a.at, field) >= a.clearRadiusM + 0.18 - 1e-6,
          'Свободное игровое поле занято');
      }
    }
    if (field) {
      assert.equal(items.filter(e => e.kind === 'goal').length, 2);
      pitches++;
    }
    if (kinds.has('pull-up-bars') && (kinds.has('parallel-bars') || kinds.has('exercise-bench'))) workouts++;

    const props = new Instances(), surfaces = new Surfaces(() => 0);
    parkScene([], items, [], surfaces, props, () => 0);
    assert.ok(props.groups.size <= 3, 'Оборудование вышло за три общих геометрии');
    assert.ok(props.build().children.every(mesh => mesh instanceof InstancedMesh));
    const triangles = [...props.groups.values()].reduce((sum, { geo, matrices }) =>
      sum + (geo.index?.count ?? geo.getAttribute('position').count) * matrices.length / 3, 0);
    maxTriangles = Math.max(maxTriangles, triangles);
    for (const item of activities.filter(e => e.kind !== 'hopscotch')) {
      const support = surfaces.sample(item.at.x, item.at.z, 0);
      assert.equal(support.material, 'sidewalk');
      assert.ok(Math.abs(support.height - 0.122) < 1e-6, 'Покрытие изменило высоту опоры');
    }
  }
  if (plan.mode === 'city') assert.ok(pitches > 0 && workouts > 0, 'Нет обычного поля или взрослого воркаута');
  assert.ok(maxTriangles <= 5000, 'Слишком сложная геометрия оборудования одного двора');
  console.log(plan.mode, plan.seed, byYard.size, 'дворов', pitches, 'полей', workouts, 'воркаутов, максимум', maxTriangles, 'треугольников');
  return byYard;
}

for (const fixture of fixtures) {
  const plan = generateDistrict('city', fixture.seed);
  const place = resolvePlace(plan, fixture.place);
  assert.ok(place?.yardIndex !== undefined);
  const equipment = verifyYards(plan).get(place.yardIndex) ?? [];
  assert.ok(place?.approach && dist(place.approach, fixture.approach) < 1e-8, 'Сместилась точка входа для камеры');
  assert.ok(place.facing && Math.abs(Math.atan2(place.facing.z, place.facing.x) - fixture.heading) < 1e-8,
    'Изменилось направление камеры');
  assert.ok(equipment.some(e => e.kind === fixture.main));
  assert.ok(equipment.some(e => e.kind === 'nest-swing'));
  assert.ok(equipment.some(e => e.kind === 'hopscotch'));
  assert.ok(equipment.some(e => e.kind === 'sandbox' || e.kind === 'shaded-sandbox'));
}
for (const mode of ['center', 'micro'] as Mode[]) verifyYards(generateDistrict(mode, 42));
