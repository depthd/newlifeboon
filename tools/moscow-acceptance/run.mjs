// Node 24+. One full city at a time; each run uses the pinned sample on the current checkout.
import fs from 'node:fs';
import path from 'node:path';
import { generateDistrict } from '../../src/city/moscow/district.ts';
import { housing } from './housing.mjs';
import { arrivals } from './arrivals.mjs';
import { routes } from './routes.mjs';

const output = path.resolve(process.argv[2] ?? 'build/moscow-acceptance');
const { sample } = JSON.parse(fs.readFileSync(new URL('sample.json', import.meta.url), 'utf8'));
if (sample.length !== 24 || new Set(sample).size !== 24) throw Error('Expected 24 distinct seeds');
fs.mkdirSync(output, { recursive: true });
const totals = {},
  failedSeeds = [];
for (const seed of sample.toSorted((a, b) => a - b)) {
  const counts = {},
    failures = [],
    metrics = {};
  function check(name, passed, details) {
    const row = (counts[name] ??= { checked: 0, failed: 0 });
    row.checked++;
    if (!passed) {
      row.failed++;
      failures.push({ name, details });
    }
  }
  try {
    const city = generateDistrict('city', seed);
    check('generation', true);
    for (const suite of [housing, routes, arrivals]) suite(city, { metrics, check });
  } catch (error) {
    check('exception', false, error.stack);
  }
  fs.writeFileSync(
    path.join(output, seed + '.json'),
    JSON.stringify({ seed, counts, metrics, failures }, null, 2),
  );
  if (failures.length) failedSeeds.push(seed);
  for (const [name, row] of Object.entries(counts)) {
    const total = (totals[name] ??= { checked: 0, failed: 0, firstFailure: null });
    total.checked += row.checked;
    total.failed += row.failed;
    if (row.failed && !total.firstFailure)
      total.firstFailure = { seed, details: failures.find((f) => f.name === name).details };
  }
  console.log(seed, Object.fromEntries(Object.entries(counts).filter(([, r]) => r.failed)));
}
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ totals, failedSeeds }, null, 2));
console.log(
  'Full counts and coordinates:',
  output,
  '— cities with failures:',
  failedSeeds.length,
  '/',
  sample.length,
);
process.exitCode = failedSeeds.length ? 1 : 0;
