// Check the sides and back of a street apron where a surveyed drive turns.
// The longitudinal public-street wheel probes are in moscow-street-interfaces.ts.
import assert from 'node:assert/strict';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { dist, mix, project } from '../src/city/moscow/geometry.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { courtDriveWidth } from '../src/city/moscow/street-surface.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';

const seeds = process.argv.slice(2).map(Number);
for (const seed of seeds.length ? seeds : [44, 70, 152, 91]) {
  const plan = generateDistrict('city', seed), ground = terrainSampler(plan.site);
  const surfaces = new Surfaces(ground, () => {}, () => {});
  surfaces.paint.tri = surfaces.soil.tri = () => {};
  urbanGround(plan, surfaces);
  const sample = surfaces.compileSampler();
  const level = p => sample(p.x, p.z, ground(p.x, p.z)).height - ground(p.x, p.z);
  const surveyed = new Set(plan.sourcePlacements.map(s => s.blockId));
  let checks = 0, maxStepM = 0;
  for (const ramp of plan.ramps) {
    if (ramp.kind !== 'drive' || !surveyed.has(ramp.blockId)) continue;
    const c = mix(ramp.a, ramp.b, 0.5), half = ramp.widthM / 2;
    const ux = (ramp.b.x - ramp.a.x) / ramp.widthM, uz = (ramp.b.z - ramp.a.z) / ramp.widthM;
    const end = ramp.sidewalkWidthM + courtDriveWidth / 2;
    const local = p => ({
      u: (p.x - c.x) * ux + (p.z - c.z) * uz,
      v: (p.z - c.z) * ux - (p.x - c.x) * uz,
    });
    for (const link of plan.links) {
      if (link.kind !== 'drive' || link.blockId !== ramp.blockId) continue;
      if (dist(c, project(c, link.a, link.b)) > Math.hypot(half, end) + 1) continue;
      const length = dist(link.a, link.b);
      if (length < 0.1) continue;
      const dx = (link.b.x - link.a.x) / length, dz = (link.b.z - link.a.z) / length;
      for (const wheel of [-0.78, 0, 0.78]) {
        const at = s => ({ x: link.a.x + dx*s - dz*wheel, z: link.a.z + dz*s + dx*wheel });
        const a = local(at(0)), b = local(at(length));
        for (const [axis, edge] of [['u', -half], ['u', half], ['v', end]]) {
          const t = (edge - a[axis]) / (b[axis] - a[axis]);
          if (!(t >= 0 && t <= 1)) continue;
          const s = t * length, p = at(s), q = local(p);
          if (q.v < ramp.sidewalkWidthM - 0.001 || q.v > end + 0.001 || Math.abs(q.u) > half + 0.001) continue;
          const step = Math.abs(level(at(s + 0.02)) - level(at(s - 0.02)));
          assert.ok(step < 0.011, `seed ${seed}, block ${ramp.blockId}, (${p.x}, ${p.z}): ${step} m at apron edge`);
          maxStepM = Math.max(maxStepM, step);
          checks++;
        }
      }
    }
  }
  assert.ok(checks > 0);
  console.log(JSON.stringify({ seed, checks, maxStepM }));
}
