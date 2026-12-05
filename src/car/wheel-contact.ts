import { add, cross, dot, scale, subtract, type Вектор } from './contact-math.ts';
import { tyreContactFrame } from './tyre.ts';
import type { Spot } from './ground.ts';
import type { Sampler, Wheel } from './car.ts';

export const CONTACT_MIN_N = 1;
const vertical = { x: 0, y: 1, z: 0 };
type Frame = { hub: Вектор; axle: Вектор; forward: Вектор };
export interface WheelPatch {
  point: Вектор;
  normal: Вектор;
  forward: Вектор;
  right: Вектор;
  soil?: Spot['soil'];
  material: string;
  loadN: number;
  compressionM: number;
  approachMps: number;
  rollingRadiusM: number;
  spinRadS: number;
  hubSpeedMps: number;
  alongMps: number;
  lateralMps: number;
  treadRelativeMps: number;
  use: number;
  longitudinalForceN: number;
  lateralForceN: number;
  slip: number;
  angle: number;
}

function treadOffset(axle: Вектор, n: Вектор, radius: number, crown: number) {
  const component = dot(n, axle);
  const projected = subtract(n, scale(axle, component));
  const length = Math.hypot(projected.x, projected.y, projected.z);
  return add(scale(n, -crown), scale(projected, length > 1e-8 ? -(radius - crown) / length : 0));
}

function surfacePoint(hub: Вектор, offset: Вектор, sample: Sampler) {
  const rubber = add(hub, offset);
  const spot = sample(rubber.x, rubber.z);
  const normal = { x: spot.nx, y: spot.ny, z: spot.nz };
  return {
    point: { x: rubber.x, y: spot.height, z: rubber.z },
    normal,
    spot,
    compression: spot.present === false ? -Infinity : (spot.height - rubber.y) * normal.y,
  };
}

export function bottomTravel(frame: Frame, w: Wheel, crown: number, up: Вектор, sample: Sampler) {
  const bottom = surfacePoint(frame.hub, treadOffset(frame.axle, vertical, w.radius, crown), sample);
  const projection = dot(bottom.normal, up);
  return projection > 0.15 ? w.travel + bottom.compression / projection : 0;
}

/** A rounded tyre may bear against the floor and either shoulder at once. */
export function wheelPatches(
  w: Wheel,
  frame: Frame,
  radius: number,
  crown: number,
  sample: Sampler,
  hubVelocity: Вектор,
  carrierOmega: Вектор,
  stiffness: number,
  unsprungMass: number,
  oneSided = false,
): WheelPatch[] {
  const { hub, axle } = frame;
  const patches: WheelPatch[] = [];
  const bottomOffset = treadOffset(axle, vertical, radius, crown);
  // For this wheel pose, identical seed normals give exactly the same tread offset.
  let tangentNormal: Вектор | undefined;
  let tangent: ReturnType<typeof surfacePoint>;
  const visit = (offset: Вектор) => {
    let candidate = surfacePoint(hub, offset, sample);
    if (candidate.spot.present === false) return;
    if (Math.abs(candidate.normal.x) + Math.abs(candidate.normal.z) > 1e-7) {
      const n = candidate.normal;
      if (
        !tangentNormal ||
        !Object.is(tangentNormal.x, n.x) ||
        !Object.is(tangentNormal.y, n.y) ||
        !Object.is(tangentNormal.z, n.z)
      ) {
        tangent = surfacePoint(hub, treadOffset(axle, n, radius, crown), sample);
        tangentNormal = n;
      }
      if (dot(tangent.normal, candidate.normal) > 0.996 && tangent.compression > candidate.compression)
        candidate = tangent;
    }
    const { normal, compression } = candidate;
    let { point, spot } = candidate;
    // A height field exposes the top face of a ledge even when sampled from
    // underneath. A tyre below that face cannot push the vehicle up through it.
    if (compression <= 0 || (oneSided && dot(subtract(hub, point), normal) <= 0)) return;
    const index = patches.findIndex((p) => dot(normal, p.normal) > 0.996);
    if (index >= 0 && patches[index].compressionM >= compression - 1e-9) return;
    // Project the compressed rubber back along the face normal. Vertical sampling
    // alone shifts the footprint uphill by compression * sin(slope).
    if (Math.abs(normal.x) + Math.abs(normal.z) > 1e-7) {
      const x = point.x + compression * normal.x,
        z = point.z + compression * normal.z;
      const surface = sample(x, z);
      const expectedY = point.y - compression / normal.y + compression * normal.y;
      if (
        surface.present !== false &&
        Math.abs(surface.height - expectedY) < 1e-6 &&
        surface.nx * normal.x + surface.ny * normal.y + surface.nz * normal.z > 0.996
      ) {
        point = { x, y: surface.height, z };
        spot = surface;
      }
    }
    const arm = subtract(point, hub);
    const motion = add(hubVelocity, cross(carrierOmega, arm));
    const velocity = spot.velocity ? subtract(motion, spot.velocity) : motion;
    const basis = tyreContactFrame(normal, axle, frame.forward, arm);
    const alongMps = dot(velocity, basis.forward);
    const relativeHub = spot.velocity ? subtract(hubVelocity, spot.velocity) : hubVelocity;
    const rolling = scale(cross(axle, arm), w.spin);
    const slipVelocity = subtract(velocity, rolling);
    const prior = w.patches?.find((p) => dot(normal, p.normal) > 0.95);
    const patch = {
      point,
      normal,
      forward: basis.forward,
      right: basis.right,
      soil: spot.soil,
      material: spot.material,
      compressionM: compression,
      loadN: 0,
      approachMps: -dot(velocity, normal),
      rollingRadiusM: basis.rollingRadius,
      spinRadS: w.spin,
      hubSpeedMps: Math.hypot(dot(relativeHub, basis.forward), dot(relativeHub, basis.right)),
      alongMps,
      lateralMps: dot(slipVelocity, basis.right),
      treadRelativeMps: dot(rolling, basis.forward) - alongMps,
      use: 0,
      longitudinalForceN: 0,
      lateralForceN: 0,
      slip: prior?.slip ?? 0,
      angle: prior?.angle ?? 0,
    };
    if (index >= 0) patches[index] = patch;
    else patches.push(patch);
  };
  visit(bottomOffset);
  // Seed the search on both shoulders and the leading/trailing tread. A seed finds
  // a facet; its own analytic tangency supplies the contact. Coplanar probes share a load.
  const probe = (axis: Вектор, factor: number) => {
    const seed = add(vertical, scale(axis, factor));
    const length = Math.hypot(seed.x, seed.y, seed.z);
    if (length > 1e-8) visit(treadOffset(axle, scale(seed, 1 / length), radius, crown));
  };
  // The bottom seed already finds the analytic support against this plane.
  // Uneven ground and independent materials on either shoulder still run every probe.
  const uniform = Math.abs(axle.y) < 0.8 && sample.singlePlane?.(hub.x, hub.y, hub.z, radius * 2);
  if (!uniform) for (const sign of [-1, 1]) {
    probe(axle, sign * 12);
    probe(axle, sign);
    probe(frame.forward, sign * 0.45);
    probe(frame.forward, sign);
  }
  // Each plane shares carcass displacement with the others. A local compliance
  // component keeps opposite walls and shallow V-grooves well conditioned.
  const coupling = patches.map((a) => patches.map((b) => (a === b ? 1 : 0.75 * dot(a.normal, b.normal))));
  const damping = 2 * 0.03 * Math.sqrt(unsprungMass * stiffness);
  // Engage damping continuously as the first 2 mm of rubber enter contact.
  const demand = patches.map((p) =>
    Math.max(0, stiffness * p.compressionM + damping * Math.min(1, p.compressionM / 0.002) * p.approachMps),
  );
  for (let it = 0; it < (patches.length > 1 ? 24 : 1); it++) {
    for (let i = 0; i < patches.length; i++) {
      let force = demand[i];
      for (let j = 0; j < patches.length; j++) if (i !== j) force -= coupling[i][j] * patches[j].loadN;
      patches[i].loadN = Math.max(0, force);
    }
  }
  return patches.filter((p) => p.loadN > CONTACT_MIN_N);
}

export function primaryPatch(patches?: readonly WheelPatch[]) {
  return patches?.reduce<WheelPatch | undefined>(
    (best, p) => (!best || best.loadN < p.loadN ? p : best),
    undefined,
  );
}

/** Sound's four wheel voices each use their dominant loaded face from the same physics tick. */
export function wheelSoundContact(w: Wheel) {
  const p = primaryPatch(w.patches);
  if (!p) return undefined;
  return {
    down: true,
    load: p.loadN,
    material: p.material,
    use: p.use,
    spin: p.spinRadS,
    radius: p.rollingRadiusM,
    along: p.alongMps,
    across: p.lateralMps,
    soilDepth: p.soil?.depth ?? 0,
  };
}
