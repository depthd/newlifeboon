import type { District } from './district.ts';
import type { P } from './geometry.ts';
import { clipGround, groundFacets, TERRAIN_STEP } from './terrain.ts';

// SP 396 §5.5.7 and the Simonskaya embankment design use a 20‰ fall.
const FALL = 0.02;
const TRANSITION = 18;
// The ground surface is 98 mm below the original asphalt. Limit excavation
// so the survey mesh below the road cannot punch through the new pavement.
const MAX_CUT = 0.065;
type Span = [number, number];

export function carriagewayGrades(plan: District, survey: (p: P) => number) {
  const grades = new Map<number, ReturnType<typeof grade>>();
  for (const [id, road] of plan.streets.entries()) {
    const medians = plan.medians.filter(m => m.streetId === id);
    if (!medians.length || road.width < 15) continue;
    const dx = road.b.x - road.a.x, dz = road.b.z - road.a.z;
    const length = Math.hypot(dx, dz), ux = dx / length, uz = dz / length;
    const across = (p: P) => (p.z - road.a.z) * ux - (p.x - road.a.x) * uz;
    const along = (p: P) => (p.x - road.a.x) * ux + (p.z - road.a.z) * uz;
    const at = (s: number, v: number): P => ({ x: road.a.x + ux * s - uz * v, z: road.a.z + uz * s + ux * v });
    const half = road.width / 2, median = medians[0].widthM / 2;
    // The existing median ends clear junctions, pedestrian and cycle crossings
    // and river approaches. Keep the two carriageways on grade at drive mouths.
    let runs = medians.map(({ a, b }): Span => [along(a), along(b)]);
    for (const { stationM } of plan.entries.filter(e => e.streetId === id)) {
      const clearance = Math.max(6, half * 0.9);
      runs = runs.flatMap(([a, b]): Span[] => {
        const lo = stationM - clearance, hi = stationM + clearance;
        if (hi <= a || lo >= b) return [[a, b]];
        const remaining: Span[] = [[a, lo], [hi, b]];
        return remaining.filter(([u, v]) => v > u);
      });
    }
    runs = runs.filter(([a, b]) => b - a >= 2 * TRANSITION);
    if (runs.length) grades.set(id, grade(survey, length, half, median, runs, along, across, at));
  }
  return grades;
}

function grade(survey: (p: P) => number, length: number, half: number, median: number, runs: Span[],
  along: (p: P) => number, across: (p: P) => number, at: (s: number, v: number) => P) {
  // Subdivide where either gutter crosses a survey edge. In the full profile
  // the travel lanes then lie on the two intended planes between stations.
  const stations = [0, length];
  for (const side of [-half, half]) {
    const a = at(0, side), b = at(length, side);
    for (const [lo, hi] of [[a.x, b.x], [a.z, b.z], [a.x - a.z, b.x - b.z]]) {
      for (let k = Math.floor(Math.min(lo, hi) / TERRAIN_STEP) + 1; k * TERRAIN_STEP < Math.max(lo, hi); k++) {
        const s = length * (k * TERRAIN_STEP - lo) / (hi - lo);
        if (runs.some(([from, to]) => s > from && s < to)) stations.push(s);
      }
    }
  }
  for (const [a, b] of runs)
    for (let i = 0; i <= 4; i++) stations.push(a + TRANSITION * i / 4, b - TRANSITION * i / 4);
  const ordered = stations.sort((a, b) => a - b).filter((n, i, list) => !i || n - list[i - 1] > 1e-6);
  const edges = [-half, -median, median, half];
  const design = (s: number, v: number) => survey(at(s, Math.sign(v) * half)) + (half - Math.abs(v)) * FALL;
  function height(p: P) {
    const natural = survey(p), s = along(p), v = across(p);
    if (Math.abs(v) >= half) return natural;
    const run = runs.find(([a, b]) => s > a && s < b);
    if (!run) return natural;
    const t = Math.min(1, Math.min(s - run[0], run[1] - s) / TRANSITION);
    const weight = t * t * (3 - 2 * t);
    function cut(offset: number) {
      const original = offset === v ? natural : survey(at(s, offset));
      return Math.max(-MAX_CUT, design(s, offset) - original);
    }
    if (Math.abs(v) >= median) return natural + weight * cut(v);
    // A divided avenue can retain different gutter elevations. The two inner
    // edges meet through the raised median, which is outside the traffic lanes.
    const u = (v + median) / (2 * median);
    return natural + weight * ((1 - u) * cut(-median) + u * cut(median));
  }
  function strips(poly: P[], cuts: number[], coordinate: (p: P) => number) {
    const values = poly.map(coordinate), lo = Math.min(...values), hi = Math.max(...values);
    const out: P[][] = [];
    let remaining = poly;
    for (const cut of cuts) {
      if (cut <= lo + 1e-7 || cut >= hi - 1e-7) continue;
      const piece = clipGround(remaining, q => cut - coordinate(q));
      if (piece.length >= 3) out.push(piece);
      remaining = clipGround(remaining, q => coordinate(q) - cut);
    }
    if (remaining.length >= 3) out.push(remaining);
    return out;
  }
  function facets(poly: P[]) {
    return strips(poly, ordered, along).flatMap(strip => {
      const ss = strip.map(along), from = Math.min(...ss), to = Math.max(...ss);
      const run = runs.find(([a, b]) => from < b - 1e-7 && to > a + 1e-7);
      if (!run) return groundFacets(strip);
      const full = from >= run[0] + TRANSITION - 1e-7 && to <= run[1] - TRANSITION + 1e-7;
      return strips(strip, edges, across).flatMap(band => {
        const vs = band.map(across), lo = Math.min(...vs), hi = Math.max(...vs);
        const terrain = groundFacets(band);
        // A whole lane patch needs just one plane when the designed grade is
        // above the cut limit on every face of the surveyed ground below it.
        const lane = (lo >= median - 1e-7 && hi <= half + 1e-7) || (hi <= -median + 1e-7 && lo >= -half - 1e-7);
        return full && lane && terrain.every(cell => cell.every(p => design(along(p), across(p)) >= survey(p) - MAX_CUT))
          ? [band] : terrain;
      });
    });
  }
  return { height, facets, at, length, half };
}
