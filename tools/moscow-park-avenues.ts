import assert from 'node:assert/strict';
import { зерно } from '../src/city/plan.ts';
import { generateDistrict, type Mode } from '../src/city/moscow/district.ts';
import { center, dist, inside, inset, mix, segmentDistance, sidewalkWidth, type P } from '../src/city/moscow/geometry.ts';
import { parkAvenues } from '../src/city/moscow/park-avenues.ts';
import { parkScene } from '../src/city/moscow/park-scene.ts';
import { generatePark } from '../src/city/moscow/park.ts';
import { Instances, Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { elevation } from '../src/city/moscow/terrain.ts';

type Plan = ReturnType<typeof generateDistrict>;
const fixtures: [Mode, number][] = [
  ['city', 2354163086], ['city', 127871339], ['city', 3801762091], ['center', 42],
];

function corridorGap(poly: P[], { a, b, widthM }: { a: P; b: P; widthM: number }) {
  if (inside(a, poly) || inside(b, poly)) return -widthM / 2;
  return Math.min(...poly.map((p, i) => segmentDistance(p, poly[(i + 1) % poly.length], a, b))) - widthM / 2;
}

function compare(park: Plan['parks'][number], tracks: Plan['cycling']['paths'], ground: (p: P) => number) {
  const before = structuredClone(park);
  const detail = parkAvenues(park, tracks);
  assert.deepEqual(park, before, 'Обустройство изменило пешую сеть, входы или оборудование');
  assert.deepEqual(detail, parkAvenues(park, tracks));
  assert.ok(detail.restBays.length > 0 && detail.beds.length > 0);
  assert.ok(detail.restBays.length <= park.furniture.filter(f => f.kind === 'bench').length);
  assert.ok(detail.shrubs.length <= 3 * detail.beds.length && detail.shrubs.length <= 198);
  for (const { poly, path } of [...detail.beds, ...detail.restBays]) {
    assert.ok(poly.every(p => inside(p, park.boundary)));
    assert.ok(park.paths.every(p => p === path || corridorGap(poly, p) > 0.37), 'Занята соседняя дорожка');
    assert.ok(tracks.every(p => (p.kind !== 'track' && p.kind !== 'crossing') ||
      corridorGap(poly, p) > 0.59), 'Занята велополоса');
  }
  const mask: P[][] = [];
  const old = new Surfaces(() => -9);
  const fresh = new Surfaces(() => -9, undefined, (a, b, c, material) => {
    if (material === 'sidewalk') mask.push([a, b, c]);
  });
  parkScene([park], [], [], old, new Instances(), ground);
  parkScene([park], [], [], fresh, new Instances(), ground, [detail]);
  const original = old.compileSampler(), support = fresh.compileSampler();
  for (const path of park.paths) {
    const len = dist(path.a, path.b);
    for (const t of [0.08, 0.19, 0.37, 0.66, 0.91]) {
      const mid = mix(path.a, path.b, t);
      for (const side of [-0.46, 0, 0.46]) {
        const x = mid.x + (path.a.z - path.b.z) * side * path.widthM / len;
        const z = mid.z + (path.b.x - path.a.x) * side * path.widthM / len;
        const a = original(x, z, ground({ x, z })), b = support(x, z, ground({ x, z }));
        assert.equal(a.material, b.material);
        assert.ok(Math.abs(a.height - b.height) < 1e-6, 'Сместилась опора на существующей дорожке');
      }
    }
  }
  for (const { poly, bench } of detail.restBays) {
    const mouth = mix(poly[0], poly[1], 0.5);
    for (const at of [mouth, mix(mouth, bench.at, 0.5), bench.at]) {
      assert.equal(support(at.x, at.z, ground(at)).material, 'sidewalk', 'Площадка у лавки разорвана');
    }
  }
  for (const { at } of detail.shrubs) {
    assert.ok(detail.beds.some(({ poly }) => inside(at, poly)), 'Куст вне посадочной полосы');
    assert.equal(support(at.x, at.z, ground(at)).material, 'grass', 'Куст стоит на мощении');
    assert.ok(mask.some(poly => inside(at, poly)), 'Трава проходит сквозь посадочную полосу');
  }
  for (const { poly } of detail.beds) {
    const at = center(poly);
    assert.equal(support(at.x, at.z, ground(at)).material, 'grass');
  }
  assert.equal(fresh.paint.build().children.length, old.paint.build().children.length,
    'Мощение добавило отрисовки поверх существующих плиток');
  return detail;
}

for (const [mode, seed] of fixtures) {
  const plan = generateDistrict(mode, seed);
  assert.ok(plan.parks.length > 0);
  for (const park of plan.parks) {
    const tracks = plan.cycling.paths.filter(p => p.blockId === park.blockId || p.blockId === null);
    const detail = compare(park, tracks, (p) => elevation(plan.site, p.x, p.z));
    assert.ok(detail.beds.some(d => d.path.role === 'avenue') && detail.restBays.some(d => d.path.role === 'avenue'));
    if (seed === 2354163086 && park.blockId === 29) {
      const at = detail.restBays.find(d => d.path.role === 'avenue')!.bench.at;
      const crossing = {
        a: { x: at.x - 7, z: at.z }, b: { x: at.x + 7, z: at.z }, widthM: 2.5, lengthM: 14,
        blockId: park.blockId, kind: 'track', facility: 'park-avenue',
      } as const;
      const revised = parkAvenues(park, [...tracks, crossing]);
      assert.ok(revised.restBays.every(bay => bay.bench.at !== at));
      assert.ok(revised.beds.every(bed => corridorGap(bed.poly, crossing) > 0.89));
    }
    console.log(mode, seed, park.blockId, park.type, detail.restBays.length, detail.beds.length, detail.shrubs.length);
  }
}

const block = { id: 0, poly: [{ x: 0, z: 0 }, { x: 95, z: 0 }, { x: 95, z: 84 }, { x: 0, z: 84 }], widths: [5, 5, 5, 5] };
const sidewalk = inset(block.poly, block.widths.map(w => w + sidewalkWidth(w) / 2));
const pocket = { ...generatePark(block, sidewalk.map((a, i) =>
  ({ a, b: sidewalk[(i + 1) % sidewalk.length], kind: 'sidewalk' })), зерно(5)), blockId: 0 };
assert.equal(pocket.type, 'pocket');
const pocketDetail = compare(pocket, [], () => 0);
console.log(pocket.type, pocketDetail.restBays.length, pocketDetail.beds.length, pocketDetail.shrubs.length);
