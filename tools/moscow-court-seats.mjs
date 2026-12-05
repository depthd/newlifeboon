import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { conflict, shape } from '../src/city/moscow/courtyard.ts';
import { dist, inside } from '../src/city/moscow/geometry.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';

for (const seed of [44, 595722793, 4026347063, 992448573]) {
  const plan = generateDistrict('city', seed);
  const base = terrainSampler(plan.site);
  const ground = new Surfaces(base, () => {});
  urbanGround(plan, ground);
  const sample = ground.compileSampler();
  const blocked = obstacles(plan);
  const counts = { center: 0, micro: 0, estate: 0 };
  for (const [i, frontage] of plan.frontages.entries()) {
    const houses = plan.buildings.filter((b) => b.blockId === i);
    const paths = plan.links
      .filter((l) => l.blockId === i)
      .map((l) => shape([l.a, l.b], { foot: 0.73, drive: 2.4, sidewalk: 1.65, crossing: 2.1 }[l.kind]));
    const parking = plan.parking
      .filter((l) => l.blockId === i)
      .flatMap((l) => [l.aisle, l.connection.poly, ...l.spaces.map((s) => s.poly)])
      .map((p) => shape(p));
    for (const seat of frontage.seats) {
      counts[plan.blocks[i].fabric]++;
      const house = houses.find((b) => b.id === seat.building);
      const entry = house.entrances.find((e) => e.doorIndex === seat.door);
      assert.equal(entry.kind, 'stairwell');
      assert.ok(entry.linkIndex !== null && dist(entry.at, seat.at) < 5.5);
      const facing = -Math.sin(seat.angle) * entry.outward.x + Math.cos(seat.angle) * entry.outward.z;
      assert.ok(facing > 0.99);
      for (const poly of seat.footprints) {
        assert.ok(![...paths, ...parking].some((s) => conflict(shape(poly), s)));
        assert.ok(!houses.some((b) => conflict(shape(poly), shape(b.poly))));
        assert.ok(frontage.pavements.some((p) => poly.every((v) => inside(v, p.poly))));
      }
      const ca = Math.cos(seat.angle),
        sa = Math.sin(seat.angle);
      const legs = [-0.35, 0.35].flatMap((k) =>
        [-0.17, 0.17].map((z) => ({
          x: seat.at.x + k * seat.length * ca - z * sa,
          z: seat.at.z + k * seat.length * sa + z * ca,
        })),
      );
      for (const p of [seat.at, seat.bin, ...legs]) {
        const surface = sample(p.x, p.z, base(p.x, p.z));
        assert.equal(surface.material, 'sidewalk');
        assert.ok(blocked(p, 0.12, surface.height));
      }
    }
  }
  console.log(JSON.stringify({ seed, counts }));
  assert.ok(counts.center + counts.micro > 0);
}
