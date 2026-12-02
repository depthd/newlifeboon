// World metres. X increases along the course; positive offset is the driver's right.
// Keep the road and forest in the same frame as the contact grid and the water plane (Y = 0).
export const FOREST_ROAD_BOUNDS = { xMin: 15, xMax: 90, zMin: -34, zMax: 1 };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
function smooth(v: number) {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
}
function curve(x: number) {
  const t = clamp01((x - 35) / 35);
  const u = clamp01((x - 61) / 12);
  const bend = t * t * t * (10 + t * (-15 + 6 * t));
  // Integrate a smooth change of heading to leave the hollow on the opposite diagonal.
  const exit = 12 * (u * u * u - 0.5 * u ** 4) + Math.max(0, x - 73);
  const z = -8 - 0.075 * (x - 25) - 15.1 * bend + 0.33 * exit;
  const slope = -0.075 - (15.1 / 35) * 30 * (t * (1 - t)) ** 2 + 0.33 * u * u * (3 - 2 * u);
  return { z, slope, scale: Math.sqrt(1 + slope * slope) };
}

/** Cross-section at world X. Offset is measured normal to the local tangent at this X. */
export function forestRoadAt(x: number, z: number) {
  const c = curve(x);
  return { centerZ: c.z, headingRad: Math.atan(c.slope), offsetM: (z - c.z) / c.scale,
    halfWidthM: 2.45 + 1.15 * wetReach(x) };
}

/** Inverse of forestRoadAt in the same cross-section. Yaw is the centre-line tangent. */
export function forestRoadPoint(x: number, offsetM = 0) {
  const c = curve(x);
  return { x, z: c.z + offsetM * c.scale, yaw: Math.atan(c.slope) };
}

function wetReach(x: number) {
  return smooth((x - 36) / 10) * smooth((68 - x) / 12);
}

function landscape(x: number, z: number) {
  // The main slopes follow X. Across them a shallow bench drains towards the bog.
  // Limit each hill by its banks; their outer feet meet the surrounding level ground.
  const b = FOREST_ROAD_BOUNDS;
  const edge = Math.max(0, Math.min(x - b.xMin, b.xMax - x, z - b.zMin, b.zMax - z));
  const descent = 2.55 * (1 - smooth((x - 21) / 24));
  const climb = 2.75 * smooth((x - 53) / 26);
  const approach = Math.min(descent, 0.46 * edge, 2.55 + 0.055 * (z + 8));
  const exit = Math.min(climb, 0.43 * edge);
  // A tilted terrace provides the exit camber. Its toe and crest are gently rounded.
  const xLimit = 0.72 * smooth((x - 51) / 13) * smooth((90 - x) / 8);
  const terrace = Math.min(xLimit, 0.72 * smooth((z + 29) / 9), 0.28 * edge);
  const startCamber = Math.min(0.35 * smooth((37 - x) / 9), 0.35 * smooth((z + 12) / 8), 0.2 * edge);
  return approach + exit + terrace + startCamber;
}

// A half-metre triangulated survey resolves the old tracks. Both triangles have the
// same diagonal as the editable 10 cm grid used to cut fresh tyre prints.
const bounds = FOREST_ROAD_BOUNDS;
const spacing = 0.5;
const columns = (bounds.xMax - bounds.xMin) / spacing + 1;
const rows = (bounds.zMax - bounds.zMin) / spacing + 1;

function originalRelief(x: number, z: number) {
  const bed = landscape(x, z);
  const reach = wetReach(x);
  if (!reach) return bed;
  const c = curve(x), offset = (z - c.z) / c.scale;
  const groove = smooth(1 - Math.abs(Math.abs(offset) - 0.74) / 0.54);
  const hollow = smooth(1 - Math.abs(offset - 0.25) / 2.8);
  return bed - reach * (0.105 * hollow + 0.095 * groove);
}
const survey = Float64Array.from({ length: columns * rows }, (_, i) =>
  originalRelief(bounds.xMin + (i % columns) * spacing, bounds.zMin + Math.floor(i / columns) * spacing));

/** Fresh (untracked) terrain in metres. After tyres have passed use field.sample(x,z).height. */
export function forestRoadHeight(x: number, z: number, underlying: number) {
  const margin = Math.min(x - bounds.xMin, bounds.xMax - x, z - bounds.zMin, bounds.zMax - z);
  if (margin <= 0) return underlying;
  const gx = (x - bounds.xMin) / spacing, gz = (z - bounds.zMin) / spacing;
  const i = Math.min(columns - 2, Math.floor(gx)), j = Math.min(rows - 2, Math.floor(gz));
  const u = gx - i, v = gz - j;
  const a = i + columns * j, side = survey[a + (u >= v ? 1 : columns)];
  const relief = (1 - Math.max(u, v)) * survey[a] + Math.abs(u - v) * side + Math.min(u, v) * survey[a + columns + 1];
  return relief + underlying * (1 - smooth(margin / 1.5));
}

/** Weakest clay sits on the outside of the first turn. Used by the soil solver and its visual material. */
export function forestRoadSoftness(x: number, z: number) {
  const reach = wetReach(x);
  if (!reach) return 0;
  const c = curve(x), offset = (z - c.z) / c.scale;
  const lane = smooth((4.8 - Math.abs(offset)) / 1.6);
  const pocket = smooth((x - 42) / 6) * smooth((62 - x) / 7) * smooth(1 - Math.abs(offset - 2.83) / 1.65);
  return reach * Math.min(1, (0.65 + 0.05 * smooth((offset + 0.45) / 1.1)) * lane + 0.72 * pocket);
}
