import { createTerrainSpray, type TerrainParticle } from './terrain-spray.ts';
import { TRAIL_BOUNDS, TRAIL_POOL, TRAIL_START, TRAIL_VERGE, trailHeight, trailSoftness } from './forest-trail.ts';
import { step, центрКолеса, type Car, type Controls } from '../car/car.ts';
import { primaryPatch, type WheelPatch } from '../car/wheel-contact.ts';
import type { Spot } from '../car/ground.ts';
import { atPoint, applyImpulse } from '../car/two-body.ts';
import { NIVA, type Passport } from '../car/passport.ts';
import { createOffroadCar, offroadGround } from './offroad.ts';

export const CROSS_RUT_SPEED = 4.8;
export function crossRutInput(seconds: number): Controls {
  return { throttle: 0.42, steer: seconds >= 0.18 && seconds < 0.65 ? 0.30 : 0,
    brake: 0, handbrake: false, assist: false, lowRange: true, diffLock: true, direction: 'forward' };
}
export const MUD_START = { x: 42.5, z: -5.5, yaw: 0 };
export const MUD_FRESH_Z = -9.5;
export const MUD_BOUNDS = { xMin: 40, xMax: 57, zMin: -12, zMax: -2.5 };
export const SHOULDER = { xMin: 57, xMax: 63, zMin: -12, zMax: -4 };
export const MUD_PATCHES = [MUD_BOUNDS,
  { xMin: 44, xMax: 47, zMin: -3.5, zMax: 3.5 },
  { xMin: 49, xMax: 52, zMin: -3.5, zMax: 3.5 },
] as const;
export const MUD_EDGE_Z = -7.55;
export const MUD_EXIT_X = 58.5;
export const MUD_GENTLE_GAS = 0.28;
export const MUD_DEMO_SECONDS = 18;
const spacing = 0.10;
const { xMin, zMin } = MUD_BOUNDS, xMax = SHOULDER.xMax, zMax = MUD_PATCHES[1].zMax;
const cols = Math.round((xMax - xMin) / spacing) + 1, rows = Math.round((zMax - zMin) / spacing) + 1;
const bounded = (x: number) => Math.max(0, Math.min(1, x));
function smooth(x: number) { const s = bounded(x); return s * s * (3 - 2 * s); }

const inside = (box: typeof MUD_BOUNDS, x: number, z: number) =>
  x >= box.xMin && x <= box.xMax && z >= box.zMin && z <= box.zMax;
function patchAt(x: number, z: number): typeof MUD_BOUNDS | undefined {
  if (x < xMin || x > xMax || z < zMin || z > zMax) return;
  return MUD_PATCHES.find(box => inside(box, x, z));
}
/** У более сухих краёв участка слабый пласт тоньше. */
function softnessAt(x: number, z: number, patch = patchAt(x, z)): number {
  if (!patch) return 0;
  const margin = Math.min(x - patch.xMin, patch.xMax - x, z - patch.zMin, patch.zMax - z);
  const central = 1 - smooth((Math.min(Math.abs(z - MUD_START.z), Math.abs(z - MUD_FRESH_Z)) - 0.85) / 0.80);
  // Две неглубокие исходные лужи на основной трассе имеют более близкое дно.
  const thickness = patch === MUD_BOUNDS ? 0.24 + 0.76 * central : 0.40;
  return smooth(margin / 0.40) * thickness;
}
const softness = new Float32Array(cols * rows);
for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++)
  softness[j * cols + i] = softnessAt(xMin + spacing * i, zMin + spacing * j);

// На обеих контрольных полосах исходная опора горизонтальна.
function baseHeight(x: number, z: number): number {
  const edge = Math.min(x - xMin, MUD_BOUNDS.xMax - x, -4.25 - z);
  return offroadGround(x, z).height * (1 - smooth(edge / 0.4));
}
const baseHeights = Float64Array.from(softness, (_, i) =>
  baseHeight(xMin + (i % cols) * spacing, zMin + Math.floor(i / cols) * spacing));

export const TERRAIN_PRESETS = ['forest-trail', 'clay', 'clay-ruts', 'dirt', 'snow-loose', 'snow-packed', 'water-rock', 'water-clay'] as const;
export type TerrainPreset = typeof TERRAIN_PRESETS[number];
const coverAt = (x: number, z: number) => bounded(Math.min(
  x - xMin, MUD_BOUNDS.xMax - x, z - MUD_BOUNDS.zMin, MUD_BOUNDS.zMax - z) / 0.8);
export const WATER_BOUNDS = { xMin: 44, xMax: 54, zMin: -11, zMax: -3.5 };
export const WATER_LEVEL_M = 0;
export const TERRAIN_SPACING = spacing;

export interface Ripple { x: number; z: number; born: number; strength: number }
export interface ForestGrid {
  readonly x: number; readonly z: number; readonly columns: number; readonly rows: number;
  readonly baseline: Float64Array; readonly depth: Float64Array; readonly damage: Float64Array; readonly wetness: Float32Array;
}
export interface MudField {
  readonly forestGrid?: ForestGrid;
  readonly time: number;
  readonly ripples: readonly Ripple[];
  readonly spray: readonly TerrainParticle[];
  readonly waterBounds?: typeof WATER_BOUNDS;
  offsetAt(x: number, z: number): number;
  compressedAt(x: number, z: number): number;
  readonly preset: TerrainPreset;
  readonly patches: readonly typeof MUD_BOUNDS[];
  contains(x: number, z: number): boolean;
  waterAt(x: number, z: number): number;
  sample(x: number, z: number): Spot;
  depthAt(x: number, z: number): number;
  softnessAt(x: number, z: number): number;
  revisionAt(x: number, z: number): number;
  readonly maxDepth: number;
  readonly revision: number;
  advance(car: Car, passport: Passport, dt: number): void;
}

/** Одна карта хранит два независимых состояния: необратимую осадку (м)
 * и степень нарушения структуры покрытия. Грунт обновляется от нагрузки
 * и движения протектора.
 * Монотонное пластическое уплотнение и осадка при сдвиге — упрощённая
 * модель; коэффициенты относятся к этому синтетическому участку.
 * Условия измерений одной шины и границы сравнения приведены в docs/terrain-review.md. */
export function createMudField(preset: TerrainPreset = 'clay', waterDepthM = 0.18): MudField {
  const trail = preset === 'forest-trail';
  const bounds = trail ? TRAIL_BOUNDS : { xMin: MUD_BOUNDS.xMin, xMax: SHOULDER.xMax, zMin: MUD_BOUNDS.zMin, zMax: MUD_PATCHES[1].zMax };
  const { xMin, xMax, zMin, zMax } = bounds;
  const cols = Math.round((xMax - xMin) / spacing) + 1, rows = Math.round((zMax - zMin) / spacing) + 1;
  const clay = trail || preset === 'clay' || preset === 'clay-ruts', loose = preset === 'snow-loose', packed = preset === 'snow-packed';
  const softBed = preset === 'water-clay';
  const flooded = preset === 'water-rock' || preset === 'water-clay';
  const waterBounds = trail ? TRAIL_POOL : flooded ? WATER_BOUNDS : undefined;
  const patches = trail ? [TRAIL_BOUNDS] : [...(clay ? MUD_PATCHES : [MUD_BOUNDS]), SHOULDER];
  const verge = trail ? TRAIL_VERGE : SHOULDER;
  function findPatch(x: number, z: number) {
    if (trail) {
      if (inside(verge, x, z)) return verge;
      return inside(TRAIL_BOUNDS, x, z) ? TRAIL_BOUNDS : undefined;
    }
    if (x > MUD_BOUNDS.xMax) return inside(SHOULDER, x, z) ? SHOULDER : undefined;
    return clay ? patchAt(x, z) : inside(MUD_BOUNDS, x, z) ? MUD_BOUNDS : undefined;
  }
  let time = 0, nextRing = 0;
  const ripples: Ripple[] = [];
  const spray = createTerrainSpray();
  const emitAfter = new Float64Array(4);
  const waterDepth = Number.isFinite(waterDepthM) ? Math.min(0.20, Math.max(0, waterDepthM)) : 0.18;
  // Границы и переломы откоса лежат на узлах той же сетки.
  const layerAt = (x: number, z: number) => softBed ? bounded(Math.min(
    x - WATER_BOUNDS.xMin, WATER_BOUNDS.xMax - x, z - WATER_BOUNDS.zMin, WATER_BOUNDS.zMax - z) / 0.6) : coverAt(x, z);
  const layer = trail ? Float32Array.from({ length: cols * rows }, (_, i) =>
    trailSoftness(xMin + (i % cols) * spacing, zMin + Math.floor(i / cols) * spacing)) : clay ? softness : Float32Array.from(softness, (_, i) =>
    layerAt(xMin + (i % cols) * spacing, zMin + Math.floor(i / cols) * spacing));
  const plasticLimit = clay ? 0.255 : softBed ? 0.12 : loose ? 0.105 : packed ? 0.009 : 0.012;
  const compactScale = loose ? 2.4 : packed ? 0.16 : preset === 'dirt' ? 0.22 : 1;
  const baseline = trail ? Float64Array.from(layer, (_, i) => {
    const x = xMin + (i % cols) * spacing, z = zMin + Math.floor(i / cols) * spacing;
    return trailHeight(x, z, offroadGround(x, z).height);
  }) : clay ? baseHeights : Float64Array.from(baseHeights, (_, i) => {
    const x = xMin + (i % cols) * spacing, z = zMin + Math.floor(i / cols) * spacing;
    const cover = coverAt(x, z);
    const underlying = offroadGround(x, z).height * (1 - cover);
    if (!flooded) return underlying + (loose ? 0.14 : packed ? 0.035 : 0) * cover;
    const bank = Math.min(x - WATER_BOUNDS.xMin, WATER_BOUNDS.xMax - x, z - WATER_BOUNDS.zMin, WATER_BOUNDS.zMax - z);
    return underlying - waterDepth * bounded(bank / 1.2);
  });
  const depth = new Float64Array(cols * rows), damage = new Float64Array(cols * rows);
  let revision = 0, maxDepth = 0;
  if (trail) {
    // The old logging ruts contain previously sheared clay under a firmer shoulder.
    for (let k = 0; k < layer.length; k++) {
      const x = xMin + (k % cols) * spacing, z = zMin + Math.floor(k / cols) * spacing;
      if (!inside(verge, x, z)) damage[k] = 0.56 * layer[k] ** 4;
    }
  }
  if (preset === 'clay-ruts') {
    // Measured across the tracks. The floor is 0.44 m wide, then two 0.26 m banks.
    // Two old ruts cross the lane at 38 degrees. They stop at the edge of the weak layer.
    const angle = 38 * Math.PI / 180;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x = xMin + i * spacing, z = zMin + j * spacing;
      if (!inside(MUD_BOUNDS, x, z)) continue;
      const across = (x - 49) * Math.sin(angle) + (z - MUD_START.z) * Math.cos(angle);
      const bank = smooth((0.48 - Math.abs(Math.abs(across) - 0.79)) / 0.26);
      const k = j * cols + i;
      depth[k] = 0.25 * softness[k] * bank;
      damage[k] = 0.6 * bank;
      maxDepth = Math.max(maxDepth, depth[k]);
    }
  }
  const tileX = Math.floor(xMin) - 1, tileZ = Math.floor(zMin) - 1;
  const tileCols = Math.ceil(xMax) - tileX + 1, tileRows = Math.ceil(zMax) - tileZ + 1;
  const tiles = new Uint32Array(tileCols * tileRows);
  function tileIndex(x: number, z: number): number {
    const i = Math.floor(x) - tileX, j = Math.floor(z) - tileZ;
    return i < 0 || i >= tileCols || j < 0 || j >= tileRows ? -1 : j * tileCols + i;
  }

  // Высота и разрушение на тех же двух треугольниках каждой клетки, что и нормаль.
  function at(x: number, z: number) {
    const gx = (x - xMin) / spacing, gz = (z - zMin) / spacing;
    const i = Math.min(cols - 2, Math.max(0, Math.floor(gx)));
    const j = Math.min(rows - 2, Math.max(0, Math.floor(gz)));
    const u = bounded(gx - i), v = bounded(gz - j), a = j * cols + i;
    const b = u >= v ? a + 1 : a + cols, c = a + cols + 1;
    const w1 = Math.abs(u - v), w2 = Math.min(u, v), w0 = 1 - w1 - w2;
    const d0 = depth[a], d1 = depth[b], d2 = depth[c];
    const y0 = baseline[a] - d0, y1 = baseline[b] - d1, y2 = baseline[c] - d2;
    return { d: w0 * d0 + w1 * d1 + w2 * d2, broken: w0 * damage[a] + w1 * damage[b] + w2 * damage[c],
      height: w0 * y0 + w1 * y1 + w2 * y2,
      dx: (u >= v ? y0 - y1 : y1 - y2) / spacing, dz: (u >= v ? y1 - y2 : y0 - y1) / spacing };
  }
  function waterAt(x: number, z: number, bedHeight?: number): number {
    return waterBounds && inside(waterBounds, x, z)
      ? Math.max(0, WATER_LEVEL_M - (bedHeight ?? at(x, z).height)) : 0;
  }
  function sample(x: number, z: number): Spot {
    const patch = findPatch(x, z);
    if (!patch) return offroadGround(x, z);
    const s = trail ? trailSoftness(x, z) : softnessAt(x, z, patch), a = at(x, z);
    const nx = a.dx, nz = a.dz, len = Math.hypot(nx, 1, nz);
    if (patch === verge) {
      return { height: a.height, nx: nx / len, ny: 1 / len, nz: nz / len, material: 'grass',
        soil: { x, z, grip: 0.42 + 0.045 * a.broken, resistance: 0.018 - 0.008 * a.broken, depth: 0 } };
    }
    const rut = Math.max(0, a.d);
    if (!clay) {
      const onBed = flooded && inside(WATER_BOUNDS, x, z);
      const rock = preset === 'water-rock';
      const material = loose || packed ? 'snow' : onBed ? (rock ? 'rock' : 'mud') : 'dirt';
      const grip = loose ? 0.48 - 0.12 * a.broken : packed ? 0.34 : onBed ? (rock ? 0.68 : 0.29 - 0.12 * a.broken) : 0.74;
      const resistance = loose ? Math.max(0.04, 0.105 - 0.56 * a.d) : packed ? 0.028 :
        onBed ? (rock ? 0.035 : 0.085 + 0.8 * rut + 0.04 * a.broken) : 0.020;
      return { height: a.height, nx: nx / len, ny: 1 / len, nz: nz / len, material,
        soil: { x, z, grip, resistance, depth: softBed ? rut : 0 } };
    }
    // Сдвиг разрушает сцепление структуры. Для сопротивления качению
    // важна глубина, на которую колесо врезалось в мягкий грунт.
    // В мокром центре свежая глина даёт 0.37 от сухого покрытия;
    // после ремолдинга остаётся 0.13, на кромке слабого слоя меньше.
    const virgin = trail || patch === MUD_BOUNDS ? 0.71 - 0.34 * s : 0.46 - 0.22 * s;
    const residual = trail || patch === MUD_BOUNDS ? 0.71 - 0.58 * s : 0.46 - 0.58 * s;
    const grip = virgin + (residual - virgin) * a.broken;
    const resistance = 0.026 + 0.041 * s + 1.30 * rut + 0.11 * s * a.broken
      + (trail ? 0.135 * s ** 4 : 0);
    return { height: a.height, nx: nx / len, ny: 1 / len, nz: nz / len,
      material: trail && s < 0.17 ? 'dirt' : 'mud', soil: { x, z, grip, resistance, depth: rut } };
  }

  function advance(car: Car, passport: Passport, dt: number): void {
    if (dt <= 0) return;
    time += dt;
    if (car.x + passport.length < xMin || car.x - passport.length > xMax
      || car.z + passport.length < zMin || car.z - passport.length > zMax) return;
    spray.emit(car, time, loose, waterAt);
    if (waterBounds) {
      // Still water, wheel drag only. Use submerged frontal area and dynamic pressure.
      // Depth at the bed stays distinct from immersion of an unloaded wheel.
      for (const [k, w] of car.wheels.entries()) {
        const hub = центрКолеса(car, w, w.travel);
        const immersed = Math.min(waterAt(hub.x, hub.z), WATER_LEVEL_M - hub.y + w.radius);
        if (immersed <= 0) continue;
        const speedAtSurface = Math.hypot(car.vx, car.vz) + 0.35 * Math.abs(primaryPatch(w.patches)?.treadRelativeMps ?? 0);
        if (time >= emitAfter[k] && speedAtSurface > 0.3) {
          ripples[nextRing] = { x: hub.x, z: hub.z, born: time, strength: bounded(speedAtSurface * immersed * 2.5) };
          nextRing = (nextRing + 1) % 40;
          emitAfter[k] = time + 0.14;
        }
        const point = { x: hub.x, y: WATER_LEVEL_M - immersed / 2, z: hub.z };
        const rx = point.x - car.x, ry = point.y - car.y, rz = point.z - car.z;
        const vx = car.vx + car.вращение.y * rz - car.вращение.z * ry;
        const vz = car.vz + car.вращение.x * ry - car.вращение.y * rx;
        const speed = Math.hypot(vx, vz);
        if (speed < 1e-8) continue;
        const n = { x: vx / speed, y: 0, z: vz / speed };
        const width = (k < 2 ? passport.wheelFront : passport.wheelRear).width;
        const response = atPoint(car, passport, point, n);
        const drag = 0.5 * 1000 * 1.0 * width * immersed * speed * speed;
        applyImpulse(car, passport, n, response.angular, -Math.min(drag * dt, speed / response.inverseMass));
      }

    }
    let changed = false;
    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      if (!w.down) continue;
      for (const contact of w.patches ?? []) {
        if (!contact.soil) continue;
        const { x, z } = contact.point;
        const patch = findPatch(x, z);
        const grass = patch === verge;
        if (!patch || (flooded && !softBed && !grass)) continue;
        const { forward, right: sideAxis, alongMps: along, lateralMps: across, treadRelativeMps: slipMps } = contact;
        // Project the patch-plane ellipse onto the height field. Its area scales
        // by normal.y. Invert that projection to evaluate each node in the patch.
        const det = forward.x * sideAxis.z - forward.z * sideAxis.x;
        if (Math.abs(det) < 1e-8) continue;
        // Упругая деформация протектора при качении не вырезает дорожку.
        const sliding = Math.max(0, Math.hypot(slipMps, across) - 0.15 * Math.abs(along) - 0.14);
        const width = (k < 2 ? passport.wheelFront : passport.wheelRear).width;
        const pressure = contact.loadN / (72000 * width * 0.24);
        const compactionDepth = 0.030 * Math.min(2, pressure) ** 0.55;
        const length = 0.34, side = width / 2 + 0.13;
        const xExtent = Math.hypot(length * forward.x, side * sideAxis.x), zExtent = Math.hypot(length * forward.z, side * sideAxis.z);
        const left = Math.max(0, Math.ceil((x - xExtent - xMin) / spacing));
        const right = Math.min(cols - 1, Math.floor((x + xExtent - xMin) / spacing));
        const back = Math.max(0, Math.ceil((z - zExtent - zMin) / spacing));
        const front = Math.min(rows - 1, Math.floor((z + zExtent - zMin) / spacing));
        let moved = false;
        const pushClay = (clay || softBed) && !grass;
        const bermOffset = side + spacing;
        const throwSide = bounded(0.5 + 0.35 * across);
        const throwBack = Math.max(-1, Math.min(1, slipMps)) * 0.12;
        const deposits = pushClay ? [-1, 1].map(sign => ({
          i: Math.round((sign * sideAxis.x * bermOffset - forward.x * throwBack) / spacing),
          j: Math.round((sign * sideAxis.z * bermOffset - forward.z * throwBack) / spacing),
          share: sign > 0 ? throwSide : 1 - throwSide,
        })) : [];
        for (let j = back; j <= front; j++) for (let i = left; i <= right; i++) {
          const dx = xMin + i * spacing - x, dz = zMin + j * spacing - z;
          const u = (sideAxis.z * dx - sideAxis.x * dz) / (det * length), v = (forward.x * dz - forward.z * dx) / (det * side);
          const radius2 = u * u + v * v;
          if (radius2 >= 1) continue;
          const a = j * cols + i;
          const gx = xMin + i * spacing, gz = zMin + j * spacing;
          if ((trail ? inside(verge, gx, gz) : gx > MUD_BOUNDS.xMax) !== grass) continue;
          const s = grass ? bounded(Math.min(gx - verge.xMin, verge.xMax - gx,
            gz - verge.zMin, verge.zMax - gz) / 0.25) : layer[a];
          if (s === 0) continue;
          const time = dt * pressure * (1 - radius2) ** 2;
          const compact = (grass ? 0.22 : compactScale) * compactionDepth * s;
          const limit = (grass ? 0.010 : plasticLimit) * s;
          const shear = Math.min(1, time * sliding / 0.55);
          const d = Math.min(limit, depth[a] + Math.max(0, compact - depth[a]) * Math.min(1, 3.5 * time)
            + (limit - depth[a]) * shear);
          const pressed = grass || loose || packed || preset === 'dirt' ? Math.min(1, 3 * time + shear) : shear;
          const disturbed = damage[a] + (1 - damage[a]) * pressed;
          if (d - depth[a] < 1e-9 && disturbed - damage[a] < 1e-9) continue;
          // A fraction of the displaced clay reaches the shoulders of the imprint.
          // Storage is bounded by the local layer and the assumed stable bank height.
          if (pushClay && d > depth[a]) {
            const displaced = (d - depth[a]) * (0.12 + 0.24 * bounded(sliding / 2));
            for (const target of deposits) {
              const ti = i + target.i, tj = j + target.j;
              if (ti <= 0 || ti >= cols - 1 || tj <= 0 || tj >= rows - 1) continue;
              if (trail && inside(verge, xMin + ti * spacing, zMin + tj * spacing)) continue;
              const dest = tj * cols + ti;
              if (layer[dest] > 0) depth[dest] = Math.max(-0.055 * layer[dest], depth[dest] - displaced * target.share);
            }
          }
          depth[a] = d; damage[a] = disturbed;
          maxDepth = Math.max(maxDepth, d);
          moved = true;
        }
        if (moved) {
          changed = true;
          // Соседняя плитка может читать изменившуюся граничную вершину.
          const margin = spacing + (pushClay ? bermOffset + Math.abs(throwBack) + spacing : 0);
          for (let j = Math.floor(z - zExtent - margin); j <= Math.floor(z + zExtent + margin); j++)
            for (let i = Math.floor(x - xExtent - margin); i <= Math.floor(x + xExtent + margin); i++) {
              const tile = tileIndex(i, j);
              if (tile >= 0) tiles[tile] = revision + 1;
            }
        }
      }
    }
    if (changed) revision++;
  }
  const forestGrid = trail ? { x: xMin, z: zMin, columns: cols, rows, baseline, depth, damage, wetness: layer } : undefined;
  return { forestGrid, preset, patches, sample, advance, softnessAt: trail ? trailSoftness : softnessAt, waterBounds, ripples, spray: spray.particles, get time() { return time; },
    contains: (x, z) => findPatch(x, z) !== undefined,
    waterAt,
    depthAt: (x, z) => findPatch(x, z) ? Math.max(0, at(x, z).d) : 0,
    offsetAt: (x, z) => findPatch(x, z) ? -at(x, z).d : 0,
    compressedAt: (x, z) => findPatch(x, z) ? at(x, z).broken : 0,
    revisionAt: (x, z) => tiles[tileIndex(x, z)] ?? 0,
    get maxDepth() { return maxDepth; }, get revision() { return revision; } };
}

export function createMudCar(passport: Passport = NIVA, field = createMudField(), z = MUD_START.z): Car {
  const car = createOffroadCar(passport, field.preset === 'forest-trail' ? TRAIL_START : { ...MUD_START, z }, field.sample);
  if (field.preset === 'clay-ruts') {
    car.vx = CROSS_RUT_SPEED;
    for (const wheel of car.wheels) wheel.spin = car.vx / wheel.radius;
  }
  return car;
}
export function stepMud(car: Car, passport: Passport, field: MudField, controls: Controls, dt: number): void {
  step(car, passport, passport.шина, field.sample, controls, dt);
  field.advance(car, passport, dt);
}

function patchSample(field: MudField, p: WheelPatch) {
  const { x, y, z } = p.point;
  return { material: p.material, x, y, z, contactY: y, surfaceY: field.sample(x, z).height,
    normal: { ...p.normal }, forward: { ...p.forward }, right: { ...p.right },
    normalX: p.normal.x, normalZ: p.normal.z, loadN: p.loadN,
    wallXN: p.normal.x * p.loadN, wallZN: p.normal.z * p.loadN,
    alongMps: p.alongMps, lateralMps: p.lateralMps, treadRelativeMps: p.treadRelativeMps, hubSpeedMps: p.hubSpeedMps,
    longitudinalForceN: p.longitudinalForceN, lateralForceN: p.lateralForceN,
    tyreFxN: p.longitudinalForceN, tyreFyN: p.lateralForceN,
    rutM: field.depthAt(x, z), waterM: field.waterAt(x, z) };
}

/** All loaded faces in solver order, including a face outside the editable area. */
export function terrainContacts(field: MudField, wheel: Car['wheels'][number]) {
  return wheel.down ? (wheel.patches ?? []).map(p => patchSample(field, p)) : [];
}

/** One representative soil contact for existing single-voice consumers. */
export function terrainContact(field: MudField, _car: Car, wheel: Car['wheels'][number]) {
  const patch = wheel.down && primaryPatch(wheel.patches?.filter(p => p.soil));
  return patch ? patchSample(field, patch) : null;
}
