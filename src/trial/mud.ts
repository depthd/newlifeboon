import { step, центрКолеса, type Car, type Controls } from '../car/car.ts';
import type { Spot } from '../car/ground.ts';
import { NIVA, type Passport } from '../car/passport.ts';
import { createOffroadCar, offroadGround } from './offroad.ts';

export const MUD_START = { x: 42.5, z: -5.5, yaw: 0 };
export const MUD_FRESH_Z = -9.5;
export const MUD_BOUNDS = { xMin: 40, xMax: 57, zMin: -12, zMax: -2.5 };
export const MUD_PATCHES = [MUD_BOUNDS,
  { xMin: 44, xMax: 47, zMin: -3.5, zMax: 3.5 },
  { xMin: 49, xMax: 52, zMin: -3.5, zMax: 3.5 },
] as const;
export const MUD_EDGE_Z = -7.55;
export const MUD_EXIT_X = 58.5;
export const MUD_GENTLE_GAS = 0.28;
export const MUD_DEMO_SECONDS = 18;
const spacing = 0.10;
const { xMin, xMax, zMin } = MUD_BOUNDS, zMax = MUD_PATCHES[1].zMax;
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
  const edge = Math.min(x - xMin, xMax - x, -4.25 - z);
  return offroadGround(x, z).height * (1 - smooth(edge / 0.4));
}
const baseHeights = Float64Array.from(softness, (_, i) =>
  baseHeight(xMin + (i % cols) * spacing, zMin + Math.floor(i / cols) * spacing));

export const TERRAIN_PRESETS = ['clay', 'dirt', 'snow-loose', 'snow-packed', 'water-rock', 'water-clay'] as const;
export type TerrainPreset = typeof TERRAIN_PRESETS[number];
const coverAt = (x: number, z: number) => bounded(Math.min(
  x - xMin, xMax - x, z - MUD_BOUNDS.zMin, MUD_BOUNDS.zMax - z) / 0.8);
export const WATER_BOUNDS = { xMin: 44, xMax: 54, zMin: -11, zMax: -3.5 };
export const WATER_LEVEL_M = 0;
export const TERRAIN_SPACING = spacing;

export interface MudField {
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
 * Сравнение с экспериментом на одной шине: doi:10.1016/j.jterra.2014.09.003. */
export function createMudField(preset: TerrainPreset = 'clay', waterDepthM = 0.18): MudField {
  const clay = preset === 'clay', loose = preset === 'snow-loose', packed = preset === 'snow-packed';
  const flooded = preset === 'water-rock' || preset === 'water-clay';
  const patches = clay ? MUD_PATCHES : [MUD_BOUNDS];
  const findPatch = clay ? patchAt : (x: number, z: number) => inside(MUD_BOUNDS, x, z) ? MUD_BOUNDS : undefined;
  const waterDepth = Number.isFinite(waterDepthM) ? Math.min(0.20, Math.max(0.05, waterDepthM)) : 0.18;
  // Границы и переломы откоса лежат на узлах той же сетки.
  const baseline = clay ? baseHeights : Float64Array.from(baseHeights, (_, i) => {
    const x = xMin + (i % cols) * spacing, z = zMin + Math.floor(i / cols) * spacing;
    const cover = coverAt(x, z);
    const underlying = offroadGround(x, z).height * (1 - cover);
    if (!flooded) return underlying + (loose ? 0.14 : packed ? 0.035 : 0) * cover;
    const bank = Math.min(x - WATER_BOUNDS.xMin, WATER_BOUNDS.xMax - x, z - WATER_BOUNDS.zMin, WATER_BOUNDS.zMax - z);
    return underlying - waterDepth * bounded(bank / 1.2);
  });
  const depth = new Float64Array(cols * rows), damage = new Float64Array(cols * rows);
  let revision = 0, maxDepth = 0;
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
    return flooded && inside(WATER_BOUNDS, x, z)
      ? Math.max(0, WATER_LEVEL_M - (bedHeight ?? at(x, z).height)) : 0;
  }
  function sample(x: number, z: number): Spot {
    const patch = findPatch(x, z);
    if (!patch) return offroadGround(x, z);
    const s = softnessAt(x, z, patch), a = at(x, z);
    const nx = a.dx, nz = a.dz, len = Math.hypot(nx, 1, nz);
    if (!clay) {
      const water = waterAt(x, z, a.height);
      const material = loose || packed ? 'snow' : water > 0 ? (preset === 'water-rock' ? 'rock' : 'mud') : 'dirt';
      const grip = loose ? 0.48 - 0.12 * a.broken : packed ? 0.34 : water > 0 ? (preset === 'water-rock' ? 0.68 : 0.29) : 0.74;
      const resistance = loose ? Math.max(0.04, 0.105 - 0.56 * a.d) : packed ? 0.028 :
        water > 0 ? (preset === 'water-rock' ? 0.035 : 0.125) + 0.38 * water : 0.020;
      return { height: a.height, nx: nx / len, ny: 1 / len, nz: nz / len, material,
        soil: { x, z, grip, resistance, depth: 0 } };
    }
    // Сдвиг разрушает сцепление структуры. Для сопротивления качению
    // важна глубина, на которую колесо врезалось в мягкий грунт.
    // В мокром центре свежая глина даёт 0.37 от сухого покрытия;
    // после ремолдинга остаётся 0.13, на кромке слабого слоя меньше.
    const virgin = patch === MUD_BOUNDS ? 0.71 - 0.34 * s : 0.46 - 0.22 * s;
    const residual = patch === MUD_BOUNDS ? 0.71 - 0.58 * s : 0.46 - 0.58 * s;
    const grip = virgin + (residual - virgin) * a.broken;
    const resistance = 0.026 + 0.041 * s + 1.30 * a.d + 0.11 * s * a.broken;
    return { height: a.height, nx: nx / len, ny: 1 / len, nz: nz / len,
      material: 'mud', soil: { x, z, grip, resistance, depth: a.d } };
  }

  function advance(car: Car, passport: Passport, dt: number): void {
    if ((!clay && !loose) || dt <= 0) return;
    if (car.x + passport.length < xMin || car.x - passport.length > xMax
      || car.z + passport.length < zMin || car.z - passport.length > zMax) return;
    let changed = false;
    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      for (const contact of terrainPatches(car,w)) {
        const {x,z} = contact.point;
        if (!contact.soil || !findPatch(x,z)) continue;
        const heading = Math.atan2(contact.forward.z,contact.forward.x), f = Math.cos(heading), h = Math.sin(heading);
        // Упругая деформация протектора при качении не вырезает дорожку.
        const sliding = Math.max(0, Math.hypot(contact.treadRelativeMps, contact.lateralMps) - 0.15 * Math.abs(contact.alongMps) - 0.14);
        const width = (k < 2 ? passport.wheelFront : passport.wheelRear).width;
        const pressure = contact.loadN / (72000 * width * 0.24);
        const compactionDepth = 0.030 * Math.min(2, pressure) ** 0.55;
        const length = 0.34, side = width / 2 + 0.13;
        const xExtent = Math.hypot(length * f, side * h), zExtent = Math.hypot(length * h, side * f);
        const left = Math.max(0, Math.ceil((x - xExtent - xMin) / spacing));
        const right = Math.min(cols - 1, Math.floor((x + xExtent - xMin) / spacing));
        const back = Math.max(0, Math.ceil((z - zExtent - zMin) / spacing));
        const front = Math.min(rows - 1, Math.floor((z + zExtent - zMin) / spacing));
        let moved = false;
        for (let j = back; j <= front; j++) for (let i = left; i <= right; i++) {
          const dx = xMin + i * spacing - x, dz = zMin + j * spacing - z;
          const u = (dx * f + dz * h) / length, v = (-dx * h + dz * f) / side;
          const radius2 = u * u + v * v;
          if (radius2 >= 1) continue;
          const a = j * cols + i, s = clay ? softness[a] : coverAt(xMin + i * spacing, zMin + j * spacing);
          if (s === 0) continue;
          const time = dt * pressure * (1 - radius2) ** 2;
          const compact = (loose ? 2.4 : 1) * compactionDepth * s;
          const limit = (loose ? 0.105 : 0.255) * s;
          const shear = Math.min(1, time * sliding / 0.55);
          const d = Math.min(limit, depth[a] + Math.max(0, compact - depth[a]) * Math.min(1, 3.5 * time)
            + (limit - depth[a]) * shear);
          const disturbed = damage[a] + (1 - damage[a]) * shear;
          if (d - depth[a] < 1e-9 && disturbed - damage[a] < 1e-9) continue;
          depth[a] = d; damage[a] = disturbed;
          maxDepth = Math.max(maxDepth, d);
          moved = true;
        }
        if (moved) {
          changed = true;
          // Соседняя плитка может читать изменившуюся граничную вершину.
          for (let j = Math.floor(z - zExtent - spacing); j <= Math.floor(z + zExtent + spacing); j++)
            for (let i = Math.floor(x - xExtent - spacing); i <= Math.floor(x + xExtent + spacing); i++) {
              const tile = tileIndex(i, j);
              if (tile >= 0) tiles[tile] = revision + 1;
            }
        }
      }
    }
    if (changed) revision++;
  }
  return { preset, patches, sample, advance, softnessAt,
    contains: (x, z) => findPatch(x, z) !== undefined,
    waterAt,
    depthAt: (x, z) => findPatch(x, z) ? at(x, z).d : 0,
    revisionAt: (x, z) => tiles[tileIndex(x, z)] ?? 0,
    get maxDepth() { return maxDepth; }, get revision() { return revision; } };
}

export function createMudCar(passport: Passport = NIVA, field = createMudField(), z = MUD_START.z): Car {
  return createOffroadCar(passport, { ...MUD_START, z }, field.sample);
}
export function stepMud(car: Car, passport: Passport, field: MudField, controls: Controls, dt: number): void {
  step(car, passport, passport.шина, field.sample, controls, dt);
  field.advance(car, passport, dt);
}

// Legacy cars still have one planar contact. Niva supplies the points from its force calculation.
function terrainPatches(car: Car, w: Car['wheels'][number]) {
  if (!w.down || w.load <= 1) return [];
  if (w.patches) return w.patches;
  if (!w.soil) return [];
  const center = центрКолеса(car,w,w.travel);
  const {x,z} = w.soil, y = center.y-w.radius;
  const ry=y-car.y, rx=x-car.x, rz=z-car.z, omega=car.вращение;
  const vx=car.vx+omega.y*rz-omega.z*ry, vz=car.vz+omega.x*ry-omega.y*rx;
  const yaw=car.yaw+w.steer, f=Math.cos(yaw), h=Math.sin(yaw);
  const alongMps=vx*f+vz*h;
  return [{point:{x,y,z},forward:{x:f,y:0,z:h},soil:w.soil,material:w.material,loadN:w.load,hubSpeedMps:Math.hypot(vx,vz),
    treadRelativeMps:w.spin*w.radius-alongMps,alongMps,lateralMps:-vx*h+vz*f}];
}

export function terrainContact(field: MudField, car: Car, wheel: Car['wheels'][number]) {
  const patches = terrainPatches(car,wheel);
  const patch = patches.reduce<(typeof patches)[number] | undefined>(
    (best,p) => p.soil && (!best || p.loadN > best.loadN) ? p : best, undefined);
  if (!patch) return null;
  const {x,y,z}=patch.point;
  return { material:patch.material,x,y,z,loadN:patch.loadN,alongMps:patch.alongMps,
    treadRelativeMps:patch.treadRelativeMps,lateralMps:patch.lateralMps,
    hubSpeedMps:patch.hubSpeedMps,
    rutM:field.depthAt(x,z),waterM:field.waterAt(x,z) };
}
