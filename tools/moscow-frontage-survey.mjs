// Sample the street as a pedestrian or driver would encounter it along its length.
// node tools/moscow-frontage-survey.mjs [seed ...]
import { generateDistrict } from '../src/city/moscow/district.ts';
import { center, cross, dist, mix, sidewalkWidth } from '../src/city/moscow/geometry.ts';

const limit = 60;
const interval = 10;
const seeds = process.argv.length > 2 ? process.argv.slice(2).map(Number)
  : [2354163086, 3222181716, 616422570, 306050186, 3270427717, 3974987321];
if (seeds.some(s => !Number.isInteger(s) || s < 0 || s > 0xffffffff)) throw Error('Expected unsigned city seeds');

function perpendicularHit(origin, direction, edges) {
  let nearest = Infinity;
  for (const [a, b] of edges) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const den = direction.x * dz - direction.z * dx;
    if (Math.abs(den) < 1e-8) continue;
    const x = a.x - origin.x, z = a.z - origin.z;
    const t = (x * dz - z * dx) / den;
    const at = (x * direction.z - z * direction.x) / den;
    if (t > 0 && t <= limit && at >= 0 && at <= 1) nearest = Math.min(nearest, t);
  }
  return nearest;
}

const samples = new Map();
function record(key, sample) {
  if (!samples.has(key)) samples.set(key, []);
  samples.get(key).push(sample);
}
for (const seed of seeds) {
  const city = generateDistrict('city', seed);
  const walls = city.buildings.flatMap(b => b.poly.map((p, i) => [p, b.poly[(i + 1) % b.poly.length]]));
  for (const block of city.blocks) {
    const middle = center(block.poly);
    for (let i = 0; i < block.poly.length; i++) {
      const a = block.poly[i], b = block.poly[(i + 1) % block.poly.length];
      const length = dist(a, b), steps = Math.ceil(length / interval);
      if (!steps) continue;
      const sign = Math.sign(cross(a, b, middle));
      const normal = { x: sign * (a.z - b.z) / length, z: sign * (b.x - a.x) / length };
      const half = block.widths[i], backOfWalk = half + sidewalkWidth(half);
      const minX = Math.min(a.x, b.x) - limit, maxX = Math.max(a.x, b.x) + limit;
      const minZ = Math.min(a.z, b.z) - limit, maxZ = Math.max(a.z, b.z) + limit;
      const edges = walls.filter(([p, q]) => !(p.x < minX && q.x < minX || p.x > maxX && q.x > maxX ||
        p.z < minZ && q.z < minZ || p.z > maxZ && q.z > maxZ));
      for (let j = 0; j < steps; j++) {
        const distance = perpendicularHit(mix(a, b, (j + 0.5) / steps), normal, edges);
        const sample = { distance, backOfWalk, length: length / steps };
        record(block.fabric, sample);
        if (block.fabric === 'center' && 2 * half < 9) record('center-two-lane', sample);
      }
    }
  }
}
function metrics(rows) {
  const length = rows.reduce((m, r) => m + r.length, 0);
  const pct = predicate => +(100 * rows.reduce((m, r) => m + (predicate(r) ? r.length : 0), 0) / length).toFixed(1);
  let walked = 0;
  const median = rows.sort((a, b) => a.distance - b.distance).find(r => (walked += r.length) >= length / 2).distance;
  return { samples: rows.length, sideLengthKm: +(length / 1000).toFixed(2),
    medianFromStreetAxisM: Number.isFinite(median) ? +median.toFixed(1) : null,
    wallWithin15mPct: pct(r => r.distance <= 15), openAt60mPct: pct(r => r.distance > limit),
    wallWithin3mOfSidewalkPct: pct(r => r.distance <= r.backOfWalk + 3) };
}
console.log(JSON.stringify({ seeds, limitM: limit, sampleSpacingM: interval,
  byFabric: Object.fromEntries([...samples].map(([key, rows]) => [key, metrics(rows)])) }, null, 2));
