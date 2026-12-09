import { cross, cutConvex, dist, mix, type P } from './geometry.ts';
import { courtDriveWidth, type Ramp } from './street-surface.ts';

export const drivewayBackRun = 1.8;

export function apronDepth(r: Ramp, surveyed = false) {
  if (!surveyed) return r.sidewalkWidthM + (r.riseM ? drivewayBackRun : 0);
  // The mapped lane can start on the far edge of an acute parcel corner.
  // Carry the vehicle surface to that actual junction before allowing the turn.
  const end = r.surveyDriveEnd ? cross(r.a, r.b, r.surveyDriveEnd) / r.widthM : 0;
  return Math.max(r.sidewalkWidthM, end) + courtDriveWidth / 2;
}

export function rampFootprint(r: Ramp, depth: number) {
  return [r.a, r.b, mix(r.b, r.poly[2], depth / r.runM), mix(r.a, r.poly[3], depth / r.runM)];
}

export function drivewayRise(r: Ramp, depth: number) {
  const uphill = depth / r.runM;
  const downhill = 1 - (depth - r.sidewalkWidthM) / drivewayBackRun;
  return r.riseM * Math.max(0, Math.min(1, uphill, downhill));
}

function bounds(poly: P[]) {
  return {
    x0: Math.min(...poly.map(p => p.x)), x1: Math.max(...poly.map(p => p.x)),
    z0: Math.min(...poly.map(p => p.z)), z1: Math.max(...poly.map(p => p.z)),
  };
}

// A curb on the opening's own street already has its planned side slopes.
// At an acute corner the pavement of the adjoining street can reach behind it.
function sharesFront(r: Ramp, front?: { a: P; b: P }) {
  return front && Math.abs(cross(r.a, r.b, front.a)) < 1e-6 && Math.abs(cross(r.a, r.b, front.b)) < 1e-6;
}

export function drivewayAprons(ramps: Ramp[], surveyed: boolean) {
  const tie = drivewayBackRun;
  const aprons = ramps.filter(r => r.kind === 'drive').map(r => {
    const length = dist(r.a, r.b), ux = (r.b.x - r.a.x) / length, uz = (r.b.z - r.a.z) / length;
    const at = (u: number, v: number) => ({ x: r.a.x + ux * u - uz * v, z: r.a.z + uz * u + ux * v });
    const rect = (u0: number, u1: number, v0: number, v1: number) =>
      [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
    const end = apronDepth(r, surveyed);
    const core = rampFootprint(r, end);
    const transition = rect(-tie, length + tie, 0, end + tie);
    // Keep every corner and grade break on both sides of the common edge.
    // A single survey triangle can span the entire side of an apron.
    const bands = [rect(0, length, end, end + tie)];
    const depths = r.riseM ? [0, r.runM, r.sidewalkWidthM, r.sidewalkWidthM + drivewayBackRun, end] : [0, end];
    for (const [left, right] of [[-tie, 0], [length, length + tie]]) {
      for (let i = 1; i < depths.length; i++) {
        if (depths[i] > depths[i - 1]) bands.push(rect(left, right, depths[i - 1], depths[i]));
      }
      bands.push(rect(left, right, end, end + tie));
    }
    return { r, length, ux, uz, end, core, transition, bands, box: bounds(transition) };
  });
  return {
    footprint: aprons.map(a => a.core),
    cut(poly: P[], blend = false, front?: { a: P; b: P }) {
      if (!aprons.length) return [poly];
      const b = bounds(poly);
      let pieces = [poly];
      for (const { r, box, transition, core, bands } of aprons) {
        if (box.x1 < b.x0 || box.x0 > b.x1 || box.z1 < b.z0 || box.z0 > b.z1) continue;
        pieces = pieces.flatMap(p => {
          if (!blend || sharesFront(r, front)) return cutConvex(p, core).outside;
          const { outside, inside } = cutConvex(p, transition);
          if (!inside.length) return outside;
          for (const band of bands) {
            const part = cutConvex(inside, band).inside;
            if (part.length) outside.push(part);
          }
          return outside;
        });
      }
      return pieces;
    },
    // The survey can end at a high paving slab, at a loose-surface track or
    // halfway around a bend. Bring its actual finish into the common asphalt
    // plane and recover its original elevation at the outside of the bands.
    level(p: P, native: number, front?: { a: P; b: P }) {
      let nearest = tie, apronLevel = native;
      for (const { r, box, length, ux, uz, end } of aprons) {
        if (p.x < box.x0 || p.x > box.x1 || p.z < box.z0 || p.z > box.z1) continue;
        if (sharesFront(r, front)) continue;
        const x = p.x - r.a.x, z = p.z - r.a.z;
        const u = ux * x + uz * z, v = ux * z - uz * x;
        if (v < 0) continue;
        const d = Math.max(0, -u, u - length, v - end);
        if (d >= nearest) continue;
        nearest = d;
        apronLevel = 0.048 + drivewayRise(r, v);
      }
      return apronLevel + (native - apronLevel) * nearest / tie;
    },
  };
}

export type DrivewayAprons = ReturnType<typeof drivewayAprons>;
