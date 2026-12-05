// Export the unmodified game's metre coordinates for an independent polygon overlay.
import { readFileSync, writeFileSync } from 'node:fs';
import { generateDistrict } from '../../src/city/moscow/district.ts';

const fixtures = JSON.parse(readFileSync(new URL('../../docs/moscow-historic-courts/measurements.json', import.meta.url)));
const ring = poly => poly.map(p => [p.x, p.z]);
const cities = fixtures.map(({seed, after}) => {
  const {blocks, buildings, streets} = generateDistrict('city', seed);
  return {
    seed, reported: after.metrics,
    axes: streets.map(s => ring([s.a, s.b])),
    blocks: blocks.filter(b => b.fabric === 'center' && b.use !== 'park').map(b => ({
      id: b.id, outline: ring(b.poly),
      houses: buildings.filter(h => h.blockId === b.id).map(h => ring(h.poly)),
    })),
  };
});
writeFileSync(process.argv[2], JSON.stringify(cities));
