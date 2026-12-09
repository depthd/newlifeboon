import * as THREE from 'three';
import { center, cutConvex, dist, inside, mix, rect, type P } from './geometry.ts';
import { TERRAIN_STEP } from './terrain.ts';
import type { Park } from './park.ts';
import type { EntranceItem, ParkAvenues } from './park-avenues.ts';
import { nearBoxes, shape, type YardEquipment } from './courtyard.ts';
import type { Instances, Surfaces } from './scene-geometry.ts';
import type { CourtSeat } from './residential-landscape.ts';
import type { CourtCommon } from './court-commons.ts';
import type { SurveyFurniture } from './minties-furniture.ts';

type Ground = (p: P) => number;
type XYZ = [x: number, y: number, z: number];
type EstateItem = { kind: string; at: P; poly: P[]; headingRad?: number; angle?: number; height?: number };
type Material = Parameters<Surfaces['triangle']>[4];
const TAU = 2 * Math.PI;
const wood = '#ae7949',
  lightWood = '#c99b65',
  iron = '#404d4d',
  steel = '#8c9996';
const rope = '#5c5044',
  coral = '#bf644a',
  blue = '#527e87',
  cream = '#e0cfac';
const colors = new Map<string, THREE.Color>();
const up = new THREE.Vector3(0, 1, 0);

// The existing batch accepts yaw. Full instance matrices also handle sloping chutes,
// diagonal braces and suspended ropes without creating a mesh per component.
class Frame {
  private co: number;
  private si: number;
  private base: number;
  private readonly props: Instances;
  private readonly ground: Ground;
  private readonly origin: P;
  private readonly angle: number;
  constructor(props: Instances, ground: Ground, origin: P, angle: number, lift: number) {
    this.props = props;
    this.ground = ground;
    this.origin = origin;
    this.angle = angle;
    this.base = ground(origin) + lift;
    this.co = Math.cos(angle);
    this.si = Math.sin(angle);
  }
  point([x, y, z]: XYZ): THREE.Vector3 {
    return new THREE.Vector3(
      this.origin.x + x * this.co - z * this.si,
      this.base + y,
      this.origin.z + x * this.si + z * this.co,
    );
  }
  box(x: number, y: number, z: number, l: number, h: number, d: number, tint: string) {
    this.props.add('box', this.point([x, y, z]), { x: l, y: h, z: d }, tint, -this.angle);
  }
  private instance(key: 'park-tube' | 'park-ring', mat: THREE.Matrix4, tint: string) {
    let group = this.props.groups.get(key);
    if (!group) {
      const geo =
        key === 'park-tube'
          ? new THREE.CylinderGeometry(0.5, 0.5, 1, 8)
          : new THREE.TorusGeometry(0.482, 0.018, 6, 20).rotateX(-Math.PI / 2);
      group = { geo, matrices: [], colors: [] };
      this.props.groups.set(key, group);
    }
    if (!colors.has(tint)) colors.set(tint, new THREE.Color(tint));
    group.matrices.push(mat);
    group.colors.push(colors.get(tint)!);
  }
  rod(a: XYZ, b: XYZ, diameter: number, tint: string) {
    const start = this.point(a),
      end = this.point(b);
    const delta = end.clone().sub(start),
      length = delta.length();
    if (length < 0.0001) return;
    const q = new THREE.Quaternion().setFromUnitVectors(up, delta.multiplyScalar(1 / length));
    this.instance(
      'park-tube',
      new THREE.Matrix4().compose(start.lerp(end, 0.5), q, new THREE.Vector3(diameter, length, diameter)),
      tint,
    );
  }
  leg(x: number, z: number, top: XYZ, diameter: number, tint: string) {
    const p = this.point([x, 0, z]);
    this.rod([x, this.ground(p) - this.base - 0.06, z], top, diameter, tint);
  }
  ring(x: number, y: number, z: number, diameter: number, tint: string) {
    this.instance(
      'park-ring',
      new THREE.Matrix4().makeScale(diameter, diameter, diameter).setPosition(this.point([x, y, z])),
      tint,
    );
  }
  board(a: XYZ, b: XYZ, width: number, thick: number, tint: string) {
    const start = this.point(a),
      end = this.point(b);
    const axis = end.clone().sub(start),
      length = axis.length();
    if (length < 0.0001) return;
    axis.multiplyScalar(1 / length);
    const across = new THREE.Vector3(-axis.z, 0, axis.x).normalize();
    const normal = across.clone().cross(axis);
    const size = new THREE.Vector3(length, thick, width),
      at = start.lerp(end, 0.5);
    this.props.add('box', at, size, tint).makeBasis(axis, normal, across).scale(size).setPosition(at);
  }
}

function bench(f: Frame, length: number, z = 0, back = true, arms = false) {
  for (const x of [-0.35, 0.35].map((t) => t * length)) {
    for (const side of [-0.17, 0.17]) f.leg(x, z + side, [x, 0.42, z + side], 0.057, iron);
    f.box(x, 0.397, z, 0.075, 0.065, 0.52, iron);
    if (back) f.rod([x, 0.38, z - 0.17], [x, 0.84, z - 0.29], 0.048, iron);
    if (arms) {
      f.rod([x, 0.43, z + 0.16], [x, 0.66, z + 0.16], 0.041, iron);
      f.rod([x, 0.66, z + 0.16], [x, 0.66, z - 0.24], 0.044, iron);
    }
  }
  for (let i = 0; i < 4; i++)
    f.box(0, 0.452, z - 0.18 + i * 0.12, length, 0.047, 0.105, i % 2 ? lightWood : wood);
  if (back) for (const y of [0.64, 0.79]) f.box(0, y, z - 0.24 - (y - 0.64) * 0.23, length, 0.105, 0.046, lightWood);
}
export function courtSeat(item: CourtSeat, props: Instances, ground: Ground, bolted = false) {
  const seat = new Frame(props, ground, item.at, item.angle, 0);
  bench(seat, item.length);
  if (bolted) for (const x of [-0.35*item.length,0.35*item.length]) for (const z of [-0.17,0.17]) {
    const at = seat.point([x,0,z]);
    props.add('box',{x:at.x,y:ground(at)+0.014,z:at.z},{x:0.14,y:0.028,z:0.115},'#4b5048',-item.angle);
  }
  litterBin(new Frame(props, ground, item.bin, item.angle, 0));
}
function litterBin(f: Frame) {
  // Open-topped metal litter bin on a small plinth.
  f.box(0, 0.06, 0, 0.32, 0.12, 0.32, iron);
  f.box(0, 0.23, 0, 0.34, 0.04, 0.34, '#272e2c');
  for (const side of [-1, 1]) {
    f.box(side*0.184, 0.39, 0, 0.025, 0.56, 0.39, iron);
    f.box(0, 0.39, side*0.184, 0.35, 0.56, 0.025, iron);
  }
}
function pergola(f: Frame, l: number, d: number, height: number) {
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      f.leg(x * l * 0.44, z * d * 0.43, [x * l * 0.44, height - 0.1, z * d * 0.43], 0.125, wood);
  for (const z of [-1, 1]) f.box(0, height - 0.13, z * d * 0.43, l, 0.16, 0.13, wood);
  for (let i = 0; i < 10; i++) f.box(l * (i / 9 - 0.5) * 0.96, height - 0.035, 0, 0.09, 0.07, d, lightWood);
  bench(f, Math.min(2.4, l * 0.77), -d * 0.18);
}
function lamp(f: Frame, props: Instances, heading: number, kind:'park'|'court'='park') {
  f.leg(0, 0, [0, 0.65, 0], 0.16, iron);
  f.rod([0, 0.6, 0], [0, 4.05, 0], 0.088, iron);
  f.rod([0, 4.02, 0], [0.46, 4.17, 0], 0.056, iron);
  f.box(0.48, 4.15, 0, 0.48, 0.086, 0.23, iron);
  f.box(0.48, 4.092, 0, 0.4, 0.032, 0.17, '#f1deb2');
  const lens = f.point([0.48, 4.068, 0]);
  props.lamps.push({ x: lens.x, y: lens.y, z: lens.z, dx: Math.cos(heading), dz: Math.sin(heading), kind });
}
function chess(f: Frame) {
  f.leg(0, 0, [0, 0.735, 0], 0.19, iron);
  f.box(0, 0.748, 0, 0.77, 0.055, 0.77, lightWood);
  const step = 0.075;
  f.box(0, 0.779, 0, step * 8, 0.014, step * 8, cream);
  for (let i = 0; i < 8; i++)
    for (let j = i % 2; j < 8; j += 2)
      f.box((i - 3.5) * step, 0.788, (j - 3.5) * step, step, 0.006, step, '#515950');
  for (const z of [-0.73, 0.73]) {
    f.leg(0, z, [0, 0.43, z], 0.085, iron);
    f.box(0, 0.45, z, 0.42, 0.055, 0.37, wood);
  }
}
function cycleRack(f: Frame, length: number, depth: number, capacity: number) {
  const hoops = Math.ceil(capacity / 2);
  for (let i = 0; i < hoops; i++) {
    const x = hoops > 1 ? (i / (hoops - 1) - 0.5) * (length - 0.08) : 0;
    for (const z of [-depth * 0.44, depth * 0.44]) f.leg(x, z, [x, 0.73, z], 0.05, steel);
    f.rod([x, 0.73, -depth * 0.44], [x, 0.79, -depth * 0.35], 0.05, steel);
    f.rod([x, 0.79, -depth * 0.35], [x, 0.79, depth * 0.35], 0.05, steel);
    f.rod([x, 0.79, depth * 0.35], [x, 0.73, depth * 0.44], 0.05, steel);
  }
}

export function commonFurniture(item: CourtCommon, props: Instances, ground: Ground) {
  const f = new Frame(props, ground, item.at, item.angle, 0);
  if (item.lamp) {
    const yaw = Math.atan2(item.at.z - item.lamp.z, item.at.x - item.lamp.x);
    lamp(new Frame(props, ground, item.lamp, yaw, 0), props, yaw, 'court');
  }
  if (item.kind === 'table') {
    chess(f);
    return;
  }
  if (item.kind === 'bikes') {
    cycleRack(f, 2.52, 1.05, 6);
    // A parked bicycle rests against a hoop. Both wheel planes run parallel
    // to the stand; the aisle stays clear on the open side of the pocket.
    for (const x of item.seed % 3 === 0 ? [-1.09, 0.16] : [0.16]) {
      const tint = item.seed % 2 ? '#805647' : '#4c6672';
      for (const z of [-0.47, 0.56]) {
        let last: XYZ = [x, 0.315, z + 0.315];
        for (let i = 1; i <= 16; i++) {
          const a = (i * Math.PI) / 8,
            next: XYZ = [x, 0.315 + Math.sin(a) * 0.315, z + Math.cos(a) * 0.315];
          f.rod(last, next, 0.031, '#393b38');
          if (i % 3 === 0) f.rod([x, 0.315, z], next, 0.01, steel);
          last = next;
        }
      }
      const crank: XYZ = [x, 0.34, -0.03],
        seat: XYZ = [x, 0.79, -0.23],
        head: XYZ = [x, 0.81, 0.41];
      for (const [a, b] of [
        [crank, seat],
        [seat, head],
        [head, crank],
        [[x, 0.315, -0.47], seat],
        [[x, 0.315, -0.47], crank],
        [[x, 0.315, 0.56], head],
      ] as [XYZ, XYZ][])
        f.rod(a, b, 0.033, tint);
      f.box(x, 0.83, -0.25, 0.13, 0.048, 0.22, '#363a37');
      f.rod([x, 0.78, 0.42], [x, 0.97, 0.45], 0.03, steel);
      f.rod([x - 0.2, 0.97, 0.45], [x + 0.2, 0.97, 0.45], 0.027, iron);
    }
    return;
  }
  const screen = item.seed % 2 ? '#637563' : '#797a6b';
  for (const x of [-2, 2]) for (const z of [-1.34, 1.35]) f.leg(x, z, [x, 1.75, z], 0.065, iron);
  for (let i = 0; i < 20; i++) f.box((i - 9.5) * 0.198, 0.86, 1.35, 0.17, 1.57, 0.055, screen);
  for (const x of [-2, 2])
    for (let i = 0; i < 13; i++) f.box(x, 0.86, (i - 6) * 0.204, 0.055, 1.57, 0.18, screen);
  for (const x of [-1.14, 0, 1.14]) {
    f.box(x, 0.57, 0.34, 0.98, 0.85, 0.77, '#536055');
    f.box(x, 1.025, 0.34, 1.04, 0.1, 0.85, x === 0 ? '#687c79' : '#515951');
    f.box(x, 1.088, 0.04, 0.32, 0.035, 0.057, iron);
    for (const side of [-0.37, 0.37]) f.box(x + side, 0.11, 0.08, 0.092, 0.16, 0.13, '#343835');
  }
}
function swing(f: Frame, l: number, d: number, nest: boolean, h: number, single = false) {
  const x = l * 0.455,
    z = d * 0.44;
  for (const side of [-1, 1]) {
    for (const leg of [-1, 1]) f.leg(side * x, leg * z, [side * x, h, 0], 0.105, steel);
    f.rod([side * x, 0.86, -z * (1 - 0.86 / h)], [side * x, 0.86, z * (1 - 0.86 / h)], 0.055, steel);
  }
  f.rod([-x - 0.05, h, 0], [x + 0.05, h, 0], 0.115, blue);
  if (!nest) {
    for (const seat of single ? [0] : [-l * 0.225, l * 0.225]) {
      for (const side of [-1, 1]) {
        const hook = seat + side * 0.22;
        f.rod([hook, h - 0.02, 0], [hook, 0.5, -0.085], 0.017, iron);
        f.rod([hook, h - 0.02, 0], [hook, 0.5, 0.085], 0.017, iron);
      }
      f.box(seat, 0.47, 0, 0.47, 0.065, 0.22, '#363f3c');
    }
    return;
  }
  const r = Math.min(0.57, z * 0.78);
  f.ring(0, 0.55, 0, r * 2, coral);
  f.ring(0, 0.44, 0, r * 0.95, rope);
  for (let i = 0; i < 8; i++) {
    const a = (TAU * (i + 0.5)) / 8,
      sx = r * Math.cos(a),
      sz = r * Math.sin(a);
    f.rod([sx, 0.55, sz], [0, 0.41, 0], 0.027, rope);
    if (i === 1 || i === 2 || i === 5 || i === 6)
      f.rod([sx, 0.55, sz], [Math.sign(sx) * r * 1.1, h - 0.05, 0], 0.032, rope);
  }
}
function slide(f: Frame, l: number, d: number, h: number) {
  const deck = Math.min(1.42, l * 0.3),
    w = Math.min(d * 0.67, 1.14);
  const station = -l * 0.2,
    end = l * 0.48,
    bottom = end - l * 0.12,
    lip = station + 0.4;
  for (const x of [station - 0.42, lip])
    for (const z of [-w * 0.46, w * 0.46]) f.leg(x, z, [x, h - 0.15, z], 0.082, wood);
  for (const z of [-w * 0.46, w * 0.46]) f.box(station, h - 0.19, z, 0.99, 0.105, 0.068, wood);
  f.box(station, deck, 0, 0.89, 0.095, w, lightWood);
  for (const z of [-w / 2, w / 2]) f.box(station, deck + 0.39, z, 0.86, 0.62, 0.06, blue);
  for (const z of [-1, 1]) {
    f.board([station, h, 0], [station, h - 0.22, z * w * 0.7], 1.03, 0.064, coral);
    f.leg(-l * 0.48, z * 0.27, [-l * 0.48, 0.1, z * 0.27], 0.045, steel);
    f.rod([-l * 0.48, 0.1, z * 0.27], [station - 0.39, deck, z * 0.27], 0.045, steel);
    f.rod([station - 0.39, deck, z * 0.27], [station - 0.39, deck + 0.48, z * 0.27], 0.045, steel);
  }
  for (let i = 1; i <= 5; i++) {
    const t = i / 5,
      x = -l * 0.48 + (station - 0.39 + l * 0.48) * t;
    const y = 0.1 + (deck - 0.1) * t;
    f.rod([x, y, -0.27], [x, y, 0.27], 0.047, steel);
  }
  const chute = Math.min(0.62, w * 0.84);
  for (const z of [-chute * 0.31, chute * 0.31]) f.leg(bottom, z, [bottom, 0.217, z], 0.05, steel);
  f.board([lip, deck, 0], [bottom, 0.23, 0], chute, 0.054, '#b3c1bf');
  f.board([bottom, 0.23, 0], [end, 0.2, 0], chute, 0.054, '#b3c1bf');
  for (const z of [-chute / 2, chute / 2]) {
    f.board([lip, deck + 0.09, z], [bottom, 0.31, z], 0.048, 0.19, coral);
    f.board([bottom, 0.31, z], [end, 0.27, z], 0.048, 0.16, coral);
  }
}
function sandbox(f: Frame, l: number, d: number, table: boolean) {
  const h = table ? 0.57 : 0.23;
  if (table)
    for (const x of [-1, 1])
      for (const z of [-1, 1]) f.leg(x * l * 0.4, z * d * 0.39, [x * l * 0.4, h, z * d * 0.39], 0.1, wood);
  f.box(0, h - 0.08, 0, l - 0.16, table ? 0.13 : 0.25, d - 0.16, '#d7bd85');
  for (const s of [-1, 1]) {
    f.box(0, h - 0.027, s * (d / 2 - 0.064), l, 0.15, 0.128, lightWood);
    f.box(s * (l / 2 - 0.064), h - 0.027, 0, 0.128, 0.15, d - 0.256, wood);
  }
}
// Khodynka's large sand play area has an open-sided shade structure and a sitting edge.
// Scale that arrangement to the reserved bay, leaving the front of the sand accessible.
function shadedSandbox(f: Frame, l: number, d: number) {
  sandbox(f, l, d, false);
  const h = 2.45;
  for (const x of [-l * 0.44, l * 0.44]) {
    for (const z of [-d * 0.44, d * 0.14]) f.leg(x, z, [x, h, z], 0.085, iron);
    f.box(x, h, -d * 0.15, 0.085, 0.11, d * 0.69, iron);
  }
  for (const z of [-d * 0.44, d * 0.14])
    f.box(0, h + 0.06, z, l * 0.96, 0.11, 0.085, iron);
  for (let i = 0; i < 13; i++)
    f.box(l * 0.92 * (i / 12 - 0.5), h + 0.14, -d * 0.15, l * 0.059, 0.055, d * 0.69, lightWood);
  f.box(0, 0.26, -d * 0.38, l * 0.83, 0.065, 0.28, wood);
}
// A low playhouse gives children a sheltered counter, a crawl opening and
// a first slide at a scale visibly different from the high bridge tower.
function toddlerHouse(f: Frame, l: number, d: number) {
  const x = -l * 0.19, w = d * 0.34, deck = 0.74, wall = 1.84;
  for (const z of [-w, w]) {
    for (const s of [x - 0.67, x + 0.67]) f.leg(s, z, [s, wall, z], 0.105, wood);
    f.box(x - 0.22, deck + 0.25, z, 0.86, 0.45, 0.075, '#5d8a82');
    f.box(x - 0.22, deck + 0.49, z, 0.86, 0.08, 0.12, lightWood);
    f.board([x, wall + 0.39, 0], [x, wall, z * 1.24], 1.69, 0.091, '#416f70');
    f.rod([x + 0.60, deck, z], [x + 0.60, deck + 0.66, z], 0.052, steel);
    f.rod([x + 0.60, deck + 0.65, z], [x - 0.15, deck + 0.65, z], 0.041, steel);
  }
  f.box(x, deck, 0, 1.47, 0.10, w * 2, lightWood);
  for (let i = 0; i < 3; i++)
    f.box(x - 0.85 - i * 0.161, 0.55 - i * 0.17, 0, 0.25, 0.08, 0.79, lightWood);
  const a = x + 0.67, b = l * 0.35, end = l * 0.48;
  f.board([a, deck, 0], [b, 0.18, 0], 0.59, 0.055, '#c7cecb');
  f.board([b, 0.18, 0], [end, 0.144, 0], 0.59, 0.055, '#c7cecb');
  for (const z of [-0.32, 0.32]) {
    f.board([a, deck + 0.10, z], [b, 0.27, z], 0.048, 0.17, '#cf8059');
    f.board([b, 0.27, z], [end, 0.23, z], 0.048, 0.145, '#cf8059');
    f.leg(b, z, [b, 0.17, z], 0.047, steel);
  }
}

// Two decks, a suspended-looking crossing, a sloping climbing wall and a
// silver exit chute. Slats give the larger tower an open, readable silhouette.
function bridgeTower(f: Frame, l: number, d: number) {
  const left = -l * 0.335, tall = l * 0.075, w = d * 0.33;
  const low = 1.18, high = 1.67, lowEnd = left + 0.57, highEntry = tall - 0.62;
  const rust = '#ad5342', rail = '#42676c', plank = '#c19563';
  for (const [x, h, top, size] of [[left, low, 2.12, 0.57], [tall, high, 2.81, 0.62]]) {
    for (const z of [-w, w])
      for (const s of [-size, size]) f.leg(x + s, z, [x + s, top, z], 0.117, wood);
    f.box(x, h, 0, size * 2.08, 0.12, w * 2, plank);
    for (const z of [-w, w]) {
      f.box(x, h + 0.61, z, size * 2.02, 0.065, 0.075, rail);
      for (let i = 0; i < 5; i++)
        f.box(x + size * (0.42 * i - 0.84), h + 0.32, z, 0.125, 0.54, 0.064, x === tall ? rust : plank);
    }
  }
  for (const z of [-1, 1])
    f.board([tall, 3.42, 0], [tall, 2.86, z * (w + 0.15)], 1.56, 0.093, rust);
  const span = highEntry - lowEnd;
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) / 6;
    f.box(lowEnd + t * span, low + (high - low) * t - 0.12 * Math.sin(Math.PI * t), 0,
      span / 6 - 0.023, 0.065, w * 1.63, plank);
  }
  for (const z of [-w * 0.86, w * 0.86]) {
    for (const lift of [0.24, 0.64])
      f.rod([lowEnd, low + lift, z], [highEntry, high + lift, z], 0.034, rust);
    for (let i = 0; i <= 4; i++) {
      const t = i / 4, h = low + (high - low) * t;
      f.rod([lowEnd + t * span, h - 0.1, z], [lowEnd + t * span, h + 0.64, z], 0.021, rope);
    }
  }
  const climbStart = -l * 0.49, climbEnd = left - 0.05;
  f.board([climbStart, 0.13, 0], [climbEnd, low, 0], w * 1.58, 0.083, '#8e6546');
  for (let i = 0; i < 8; i++) {
    const t = (i + 1) / 9;
    f.box(climbStart + t * (climbEnd - climbStart), 0.23 + t * (low - 0.13),
      (i % 3 - 1) * w * 0.45, 0.104, 0.09, 0.13, [rust, cream, rail][i % 3]);
  }
  const entry = tall + 0.62, base = l * 0.40, tail = l * 0.489;
  f.board([entry, high, 0], [base, 0.3, 0], 0.72, 0.059, '#c3d0cb');
  f.board([base, 0.3, 0], [tail, 0.235, 0], 0.72, 0.059, '#c3d0cb');
  for (const z of [-0.39, 0.39]) {
    f.board([entry, high + 0.15, z], [base, 0.42, z], 0.055, 0.23, rust);
    f.board([base, 0.42, z], [tail, 0.34, z], 0.055, 0.20, rust);
    f.leg(base, z, [base, 0.31, z], 0.057, steel);
  }
}

function pyramid(f: Frame, l: number, d: number, height: number) {
  f.leg(0, 0, [0, height, 0], 0.14, wood);
  const corners: XYZ[] = [
    [-l * 0.46, 0.08, -d * 0.46],
    [l * 0.46, 0.08, -d * 0.46],
    [l * 0.46, 0.08, d * 0.46],
    [-l * 0.46, 0.08, d * 0.46],
  ];
  for (let i = 0; i < 4; i++) {
    const [x, y, z] = corners[i],
      [nx, , nz] = corners[(i + 1) % 4];
    f.rod([x, y, z], [0, height, 0], 0.038, rope);
    f.rod([(x + nx) / 2, y, (z + nz) / 2], [0, height, 0], 0.025, rope);
    for (const t of [0.22, 0.42, 0.6, 0.77])
      f.rod([x * (1 - t), height * t, z * (1 - t)], [nx * (1 - t), height * t, nz * (1 - t)], 0.028, coral);
  }
}
function rider(f: Frame, l: number, d: number) {
  let prev: XYZ = [0.105, 0.04, 0];
  for (let i = 1; i <= 18; i++) {
    const a = (i / 18) * TAU * 3,
      p: XYZ = [0.105 * Math.cos(a), 0.04 + i * 0.022, 0.105 * Math.sin(a)];
    f.rod(prev, p, 0.047, iron);
    prev = p;
  }
  f.box(0, 0.55, 0, l * 0.72, 0.26, d * 0.33, coral);
  f.box(-l * 0.08, 0.69, 0, l * 0.42, 0.068, d * 0.53, lightWood);
  f.box(l * 0.3, 0.71, 0, l * 0.21, 0.28, d * 0.3, coral);
  f.rod([l * 0.31, 0.81, -d * 0.47], [l * 0.31, 0.81, d * 0.47], 0.044, iron);
  f.rod([l * 0.19, 0.4, -d * 0.47], [l * 0.19, 0.4, d * 0.47], 0.055, steel);
}
function pullups(f: Frame, length: number, z: number, grip = steel) {
  const a = length * 0.45;
  for (const [x, h] of [
    [-a, 2.4],
    [0, 2.4],
    [a, 1.96],
  ])
    f.leg(x, z, [x, h, z], 0.086, blue);
  f.rod([-a, 2.33, z], [0, 2.33, z], 0.036, grip);
  f.rod([0, 1.89, z], [a, 1.89, z], 0.036, grip);
}
function parallels(f: Frame, length: number, width: number, offset: number, grip = steel) {
  const a = length * 0.46,
    spacing = Math.min(0.57, width - 0.1);
  for (const z of [offset - spacing / 2, offset + spacing / 2]) {
    for (const x of [-a * 0.87, a * 0.87]) f.leg(x, z, [x, 1.29, z], 0.057, blue);
    f.rod([-a, 1.3, z], [a, 1.3, z], 0.043, grip);
  }
}
function goal(f: Frame, length: number, width: number) {
  const h = 2,
    x = length * 0.45,
    z = width / 2 - 0.045,
    back = -x;
  for (const side of [-z, z]) {
    f.leg(x, side, [x, h, side], 0.08, '#e1e2d7');
    f.rod([x, h, side], [back, h * 0.67, side], 0.046, steel);
    f.leg(back, side, [back, h * 0.67, side], 0.049, steel);
    f.rod([back, 0.055, side], [x, 0.055, side], 0.047, steel);
    for (let i = 1; i < 5; i++) {
      const u = i / 5,
        dx = back + u * (x - back);
      f.rod([dx, 0.065, side], [dx, h * (0.67 + 0.33 * u), side], 0.012, cream);
    }
  }
  f.rod([x, h, -z], [x, h, z], 0.08, '#e1e2d7');
  for (const y of [0.055, h * 0.67]) f.rod([back, y, -z], [back, y, z], 0.04, steel);
  for (let i = 1; i < 14; i++) {
    const u = z * (i / 7 - 1);
    f.rod([back, 0.055, u], [back, h * 0.67, u], 0.011, cream);
    f.rod([back, h * 0.67, u], [x, h, u], 0.011, cream);
  }
  for (let i = 1; i < 7; i++) {
    const y = (h * 0.67 * i) / 7;
    f.rod([back, y, -z], [back, y, z], 0.011, cream);
    for (const side of [-z, z]) f.rod([back, y, side], [x, y, side], 0.011, cream);
  }
}
function hoop(f: Frame) {
  f.leg(-0.5, 0, [-0.5, 3.37, 0], 0.115, iron);
  f.rod([-0.5, 2.78, 0], [0.03, 3.4, 0], 0.06, steel);
  f.rod([-0.5, 3.37, 0], [0.03, 3.37, 0], 0.078, steel);
  f.box(0.03, 3.45, 0, 0.065, 1.04, 1.8, '#d1d8ce');
  for (const z of [-0.27, 0.27]) f.box(0.066, 3.31, z, 0.014, 0.43, 0.035, coral);
  for (const y of [3.11, 3.51]) f.box(0.066, y, 0, 0.014, 0.032, 0.57, coral);
  f.box(0.139, 3.05, 0, 0.17, 0.041, 0.09, coral);
  f.ring(0.44, 3.0413, 0, 0.485, coral);
  for (let i = 0; i < 8; i++) {
    const a = (TAU * i) / 8;
    f.rod(
      [0.44 + 0.22 * Math.cos(a), 3.03, 0.22 * Math.sin(a)],
      [0.44 + 0.14 * Math.cos(a + 0.32), 2.7, 0.14 * Math.sin(a + 0.32)],
      0.012,
      cream,
    );
  }
  f.ring(0.44, 2.7, 0, 0.295, cream);
}

function clip(poly: P[], signed: (p: P) => number): P[] {
  const result: P[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length],
      a = signed(p),
      b = signed(q);
    if (a >= 0) result.push(p);
    if (a < 0 !== b < 0) result.push(mix(p, q, a / (a - b)));
  }
  return result;
}

function circlePoints(p: P, r: number, n: number): P[] {
  return Array.from({ length: n }, (_, i) => ({
    x: p.x + r * Math.cos(i * TAU / n),
    z: p.z + r * Math.sin(i * TAU / n),
  }));
}

// Clip each convex piece to the same grid diagonal as elevation().
class Pavement {
  private readonly surfaces: Surfaces;
  readonly ground: Ground;
  constructor(surfaces: Surfaces, ground: Ground) {
    this.surfaces = surfaces;
    this.ground = ground;
  }
  patch(poly: P[], lift: number, tint: string, material?: Material, cover = material, pavingBearing?: number) {
    if (poly.length < 3) return;
    const step = TERRAIN_STEP / 2;
    const xmin = Math.floor(Math.min(...poly.map((p) => p.x)) / step),
      xmax = Math.floor(Math.max(...poly.map((p) => p.x)) / step);
    const zmin = Math.floor(Math.min(...poly.map((p) => p.z)) / step),
      zmax = Math.floor(Math.max(...poly.map((p) => p.z)) / step);
    for (let i = xmin; i <= xmax; i++) {
      const x = i * step;
      const strip = clip(
        clip(poly, (p) => p.x - x),
        (p) => x + step - p.x,
      );
      if (strip.length < 3) continue;
      for (let j = zmin; j <= zmax; j++) {
        const z = j * step;
        const cell = clip(
          clip(strip, (p) => p.z - z),
          (p) => z + step - p.z,
        );
        if (cell.length < 3) continue;
        for (const sign of [-1, 1]) {
          const half = clip(cell, (p) => sign * (p.x - x - p.z + z));
          if (half.length < 3) continue;
          const vertices = half.map((p) => ({ ...p, y: this.ground(p) + lift }));
          for (let k = 1; k + 1 < vertices.length; k++)
            this.surfaces.triangle(vertices[0], vertices[k], vertices[k + 1], tint, material, cover, 0, pavingBearing);
        }
      }
    }
  }
  strip(a: P, b: P, w: number, h: number, tint: string, material?: Material, flags = false) {
    const len = dist(a, b);
    if (len < 0.0001 || w <= 0) return;
    const x = ((a.z - b.z) * w) / (len * 2),
      z = ((b.x - a.x) * w) / (len * 2);
    this.patch(
      [
        { x: a.x + x, z: a.z + z },
        { x: b.x + x, z: b.z + z },
        { x: b.x - x, z: b.z - z },
        { x: a.x - x, z: a.z - z },
      ],
      h,
      tint,
      material, material, flags ? Math.atan2(b.z - a.z, b.x - a.x) : undefined,
    );
  }
  disk(p: P, r: number, h: number, tint: string, mat: Material, n = 12, pavingBearing?: number) {
    this.patch(circlePoints(p, r, n), h, tint, mat, mat, pavingBearing);
  }
}
function courtLines(pave: Pavement, poly: P[]) {
  // A rectangular court may have an extra collinear vertex for the entrance.
  const c = center(poly);
  let u = { x: 1, z: 0 },
    longest = 0;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length],
      l = dist(p, q);
    if (l > longest) {
      longest = l;
      u = { x: (q.x - p.x) / l, z: (q.z - p.z) / l };
    }
  });
  const point = (x: number, z: number) => ({ x: c.x + x * u.x - z * u.z, z: c.z + x * u.z + z * u.x });
  const extent = (p: P) => Math.abs((p.z - c.z) * u.x - (p.x - c.x) * u.z);
  const a = longest / 2 - 1.05,
    b = Math.max(...poly.map(extent)) - 0.85;
  if (a < 7 || b < 4) return;
  const line = (x: number, z: number, x2: number, z2: number) =>
    pave.strip(point(x, z), point(x2, z2), 0.073, 0.142, '#e1decb');
  function arc(x: number, r: number, start: number, span: number, steps: number) {
    for (let i = 0; i < steps; i++) {
      const p = start + (span * i) / steps,
        q = start + (span * (i + 1)) / steps;
      line(x + r * Math.cos(p), r * Math.sin(p), x + r * Math.cos(q), r * Math.sin(q));
    }
  }
  line(-a, -b, a, -b);
  line(a, -b, a, b);
  line(a, b, -a, b);
  line(-a, b, -a, -b);
  line(0, -b, 0, b);
  arc(0, 1.8, 0, TAU, 24);
  for (const s of [-1, 1]) {
    const x = s * (a - 5.8),
      z = 2.45;
    line(s * a, -z, x, -z);
    line(x, -z, x, z);
    line(x, z, s * a, z);
    arc(x, 1.8, s < 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI, 12);
  }
}
function footballPitch(pave: Pavement, poly: P[]) {
  const [a, b, c, d] = poly;
  const end = mix(a, d, 0.5), far = mix(b, c, 0.5), middle = mix(end, far, 0.5);
  const radius = Math.min(2.4, dist(a, d) * 0.20);
  const line = (p: P, q: P) => pave.strip(p, q, 0.09, 0.111, '#ede9d6');
  pave.patch(poly, 0.10, '#597f72', 'sidewalk');
  for (let i = 0; i < 4; i++) line(poly[i], poly[(i + 1) % 4]);
  line(mix(a, b, 0.5), mix(d, c, 0.5));
  const circle = (t: number) => ({ x: middle.x + radius * Math.cos(t), z: middle.z + radius * Math.sin(t) });
  for (let i = 0; i < 20; i++) line(circle(TAU * i / 20), circle(TAU * (i + 1) / 20));
}
const mainPaving = {
  district: { surface: '#b5a28a', shoulder: '#9e9381', edge: '#777266', joint: '#938573', pitch: 3.2 },
  square: { surface: '#c4b8a4', shoulder: '#aa9e89', edge: '#7d7568', joint: '#9e907e', pitch: 1.65 },
  pocket: { surface: '#b8a484', shoulder: '#a99b80', edge: '#817465', joint: '#9c8b74', pitch: 0 },
};
const trail = { surface: '#a88f72', shoulder: '#98866c', edge: '#817864', joint: '', pitch: 0 };
const parkWalk = { surface: '#baa789', shoulder: '#a18f75', edge: '#807664', joint: '', pitch: 0 };
function pathStyle(p: Park, role: Park['paths'][number]['role'], entrance?: ParkAvenues['entrances'][number]['kind']) {
  if (entrance === 'side') return { ...trail, surface: '#c4b397', lift: 0.151 };
  if (entrance === 'sport') return { ...trail, surface: '#a5a59e', shoulder: '#91928b', edge: '#777a73', lift: 0.151 };
  if (entrance === 'forecourt') return { ...mainPaving[p.type], surface: '#d1c7b2', pitch: 2.2, lift: 0.151 };
  if (role === 'avenue' || role === 'entry') return { ...mainPaving[p.type], lift: 0.151 };
  if (role === 'walk') return { ...parkWalk, lift: 0.143 };
  return { ...trail, lift: 0.136 };
}
function pathEdges(
  path: Park['paths'][number], style: ReturnType<typeof pathStyle>, pave: Pavement,
  bays: Pick<ParkAvenues['restBays'][number], 'path' | 'poly'>[],
) {
  if (path.role === 'approach') return;
  const len = dist(path.a, path.b), half = path.widthM / 2;
  const first = half + 0.85, last = len - first;
  if (last - first < 1) return;
  const x = (path.b.x - path.a.x) / len, z = (path.b.z - path.a.z) / len;
  const along = (p: P) => (p.x - path.a.x) * x + (p.z - path.a.z) * z;
  const point = (m: number, offset: number) => ({
    x: path.a.x + m * x - offset * z, z: path.a.z + m * z + offset * x,
  });
  const shoulder = path.role === 'avenue' ? 0.36 : 0.19;
  for (const sign of [-1, 1]) {
    const mouths = bays.filter(({ path: own, poly }) =>
      own === path && ((poly[2].z - path.a.z) * x - (poly[2].x - path.a.x) * z) * sign > 0)
      .map(({ poly }) => {
        const stations = poly.map(along);
        return { a: Math.min(...stations) - 0.09, b: Math.max(...stations) + 0.09 };
      });
    mouths.push({ a: last, b: last });
    mouths.sort((a, b) => a.a - b.a);
    let a = first;
    for (const mouth of mouths) {
      const b = Math.min(last, mouth.a);
      if (b - a > 0.1) {
        const line = (edge: number, width: number, rise: number, tint: string) =>
          pave.strip(point(a, edge * sign), point(b, edge * sign), width, style.lift + rise, tint);
        line(half - shoulder / 2, shoulder, 0.004, style.shoulder);
        line(half - 0.048, 0.072, 0.008, style.edge);
        if (style.pitch > 0) {
          // Both halves meet at the same station. The offset cycle surface
          // masks the joints wherever it runs above this paving.
          for (let m = Math.ceil(a / style.pitch) * style.pitch; m < b; m += style.pitch) {
            pave.strip(point(m, sign * (half - shoulder - 0.01)), point(m, 0),
              0.023, style.lift + 0.006, style.joint);
          }
        }
      }
      a = Math.max(a, mouth.b);
    }
  }
}
function groundCover(p: Park, pave: Pavement, avenues?: ParkAvenues) {
  pave.patch(p.boundary, 0.028, '#86956b', 'grass');
  for (const zone of p.zones) {
    const swatches: Record<string, string> = {
      grass: '#9bab79',
      rubber: '#bb856c',
      sport: '#6e9080',
      pavers: '#b5ac9e',
      gravel: '#c3b9a2',
    };
    pave.patch(
      zone.poly,
      0.128,
      swatches[zone.surface] ?? '#a89e86',
      zone.surface === 'grass' ? 'grass' : 'sidewalk',
    );
    if (zone.kind === 'court') courtLines(pave, zone.poly);
  }
  const entrances = avenues?.entrances ?? [];
  const profile = new Map(entrances.map(e => [e.path, e.kind]));
  const styleFor = (path: Park['paths'][number]) => pathStyle(p, path.role, profile.get(path));
  const joins = new Map<string, { at: P; degree: number; path: Park['paths'][number] }>();
  const surfaces: { outline: ReturnType<typeof shape>; path: Park['paths'][number]; joint: boolean }[] = [];
  for (const path of p.paths) {
    const style = styleFor(path);
    const length = dist(path.a, path.b);
    if (length < 0.0001) continue;
    const bearing = Math.atan2(path.b.z - path.a.z, path.b.x - path.a.x);
    surfaces.push({ outline: shape(rect(mix(path.a, path.b, 0.5), bearing, length, path.widthM)), path, joint: false });
    for (const at of [path.a, path.b]) {
      const key = at.x + ',' + at.z,
        join = joins.get(key);
      if (!join) {
        joins.set(key, { at, degree: 1, path });
        continue;
      }
      join.degree++;
      if (
        path.widthM > join.path.widthM ||
        (path.widthM === join.path.widthM && style.lift > styleFor(join.path).lift)
      )
        join.path = path;
    }
  }
  for (const { at, degree, path } of joins.values()) {
    if (degree < 2) continue;
    surfaces.push({ outline: shape(circlePoints(at, path.widthM / 2, 16)), path, joint: true });
  }
  // Draw each part of the junction once. Continue the main avenue's flagstone
  // courses across entry paths, and use the round joint only to fill open corners.
  surfaces.sort((a, b) => styleFor(b.path).lift - styleFor(a.path).lift ||
    Number(a.joint) - Number(b.joint) ||
    Number(b.path.role === 'avenue') - Number(a.path.role === 'avenue') || b.path.widthM - a.path.widthM);
  const laid: ReturnType<typeof shape>[] = [];
  for (const { outline, path } of surfaces) {
    let pieces = [outline.points];
    for (const previous of laid) {
      if (nearBoxes(outline, previous)) pieces = pieces.flatMap(poly => cutConvex(poly, previous.points).outside);
    }
    const style = styleFor(path);
    const bearing = style.pitch > 0 ? Math.atan2(path.b.z - path.a.z, path.b.x - path.a.x) : undefined;
    for (const poly of pieces) pave.patch(poly, style.lift, style.surface, 'sidewalk', 'sidewalk', bearing);
    laid.push(outline);
  }
  if (!avenues) return;
  for (const { poly, path } of avenues.restBays) {
    const lift = styleFor(path).lift;
    pave.patch(poly, lift - 0.0015, p.type === 'district' ? '#c1ab90' : '#cbb89c', 'sidewalk', 'sidewalk', Math.atan2(path.b.z-path.a.z,path.b.x-path.a.x));
    // The edge stones stop at the mouth, leaving a continuous step-free floor.
    for (let i = 1; i < poly.length; i++) {
      pave.strip(poly[i], poly[(i + 1) % poly.length], 0.085, lift + 0.007, '#8a7b67');
    }
  }
  for (const { poly, trim } of avenues.beds) {
    pave.patch(poly, 0.046, '#765f48', undefined, 'sidewalk');
    if (trim) poly.forEach((v, i) => {
      pave.strip(v, poly[(i + 1) % poly.length], 0.097, 0.055, '#a6987b');
    });
  }
  const mouths: Pick<ParkAvenues['restBays'][number], 'path' | 'poly'>[] = [...avenues.restBays];
  for (const { path, bays } of entrances) {
    const style = styleFor(path);
    for (const { poly } of bays) {
      const bearing = style.pitch > 0 ? Math.atan2(path.b.z - path.a.z, path.b.x - path.a.x) : undefined;
      pave.patch(poly, style.lift - 0.0015, style.surface, 'sidewalk', 'sidewalk', bearing);
      mouths.push({ path, poly });
    }
  }
  for (const path of p.paths) pathEdges(path, styleFor(path), pave, mouths);
}

function entranceObject(f: Frame, item: EntranceItem, park: Park) {
  switch (item.kind) {
    case 'gate-wing': {
      // Short masonry wings mark the sides of the forecourt. The full route stays open.
      for (const x of [-1.04, 1.04]) {
        f.box(x, 1.05, 0, 0.5, 2.2, 0.56, '#b6a48b');
        f.box(x, 2.19, 0, 0.57, 0.12, 0.64, '#d7c9b0');
      }
      for (const h of [0.46, 1.32]) f.box(0, h, 0, 2.08, 0.07, 0.07, iron);
      for (const x of [-0.66,-0.44,-0.22,0,0.22,0.44,0.66])
        f.box(x, 0.93, 0, 0.045, 1.27, 0.045, iron);
      break;
    }
    case 'seat':
      bench(f, 2.05);
      break;
    case 'cycle-stand':
      for (const x of [-0.5, 0.5]) f.leg(x, 0, [x, 0.73, 0], 0.07, iron);
      f.rod([-0.5,0.73,0],[-0.4,0.83,0],0.07,iron);
      f.rod([-0.4,0.83,0],[0.4,0.83,0],0.07,iron);
      f.rod([0.4,0.83,0],[0.5,0.73,0],0.07,iron);
      break;
    case 'directory': {
      for (const x of [-0.48,0.48]) f.leg(x, 0, [x, 1.97, 0], 0.073, iron);
      f.box(0, 1.45, 0, 1.1, 1.09, 0.1, '#425a50');
      const xs = park.boundary.map(p => p.x), zs = park.boundary.map(p => p.z);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      const scale = 0.76 / Math.max(maxX-minX, maxZ-minZ, 1);
      const map = (p: P, face: number): XYZ => [
        (p.x - (minX + maxX) / 2) * scale * face, 1.39 - (p.z - (minZ + maxZ) / 2) * scale, 0.065 * face,
      ];
      for (const face of [-1, 1]) {
        f.box(0,1.42,face * 0.055,0.98,0.89,0.012,'#b3c09d');
        for (const p of park.paths) f.rod(map(p.a,face),map(p.b,face),p.role === 'avenue' ? 0.024 : 0.014,'#efe3c6');
        const [x,y,z] = map(item.at,face);
        f.box(x,y,z,0.037,0.037,0.015,'#b35b42');
      }
      break;
    }
  }
}

function parkObjects(park: Park, props: Instances, pave: Pavement, avenues?: ParkAvenues) {
  for (const entrance of avenues?.entrances ?? []) for (const bay of entrance.bays)
    for (const item of bay.items) entranceObject(new Frame(props, pave.ground, item.at, item.angle, 0.1495), item, park);
  const bays = new Map(avenues?.restBays.map(({ bench, path }) => [bench, pathStyle(park, path.role).lift]));
  for (const item of park.furniture) {
    const zone = park.zones.find(z => inside(item.at, z.poly));
    let h = bays.get(item) ?? (zone ? 0.128 : 0.028);
    if (zone?.kind === 'play') {
      h += 0.012;
      const tint = item.kind === 'shaded-sandbox' ? '#c8ae7e'
        : item.kind === 'rope-pyramid' ? '#75918f' : '#bc674c';
      pave.disk(item.at, item.radiusM, h, tint, 'sidewalk', 24);
    }
    const f = new Frame(
      props,
      pave.ground,
      item.at,
      item.headingRad - (item.kind === 'bench' ? Math.PI / 2 : 0),
      h,
    );
    switch (item.kind) {
      case 'bench':
        bench(f, 1.86);
        break;
      case 'lamp':
        lamp(f, props, item.headingRad);
        break;
      case 'chess-table':
        chess(f);
        break;
      case 'nest-swing':
        swing(f, 3.55, 2.1, true, 2.45);
        break;
      case 'shaded-sandbox':
        shadedSandbox(f, 2.7, 2);
        break;
      case 'rope-pyramid':
        pyramid(f, 3.8, 3.8, 3.65);
        break;
      case 'spring-rider':
        rider(f, 1.15, 0.66);
        break;
      case 'workout-bars':
        pullups(f, 2.35, -0.67);
        parallels(f, 1.74, 0.72, 0.48);
        break;
      case 'hoop':
        hoop(f);
        break;
    }
  }
}
function yardPad(e: YardEquipment, pave: Pavement) {
  const { at, lengthM, widthM, clearRadiusM: r, headingRad: angle } = e;
  const co = Math.cos(angle), si = Math.sin(angle);
  const lens = Math.min(r * 0.93, Math.max(r * 0.8, lengthM * 0.57));
  const cross = Math.min(r * 0.87, Math.max(r * 0.61, widthM * 0.69));
  const asymmetry = e.finish === 'sport' ? 0 : 0.035;
  const outline = Array.from({ length: 14 }, (_, i) => {
    const t = TAU * i / 14, k = 1 + asymmetry * Math.sin(t * 3);
    const x = Math.cos(t) * lens * k, z = Math.sin(t) * cross * k;
    return { x: at.x + x * co - z * si, z: at.z + x * si + z * co };
  });
  if (e.wornPlay) {
    if (e.kind==='swing' || e.kind==='nest-swing') {
      const centre = rect(at,angle,Math.min(lengthM,2.25),Math.min(widthM,1.56));
      pave.patch(centre,.12,'#817367');
    }
    return;
  }
  const sand = e.kind === 'sandbox' || e.kind === 'shaded-sandbox';
  const base = e.finish === 'sport' ? '#3d6c6d' : sand ? '#c1a77d' :
    e.finish === 'junior' ? '#c49372' : e.kind === 'bridge-tower' ? '#5d8684' : '#a56757';
  pave.patch(outline, 0.122, base, 'sidewalk');
  if (e.kind === 'bridge-tower' || e.kind === 'toddler-house' || e.kind === 'pull-up-bars') {
    // A broad inset at the working end reads at eye level without a decal
    // texture or separate draw. Keep the whole strip inside the checked pad.
    const inset = outline.map((q) => mix(at, q, 0.8));
    const patch = clip(inset, (q) => (q.x - at.x) * co + (q.z - at.z) * si - lens * 0.19);
    pave.patch(patch, 0.124, e.finish === 'sport' ? '#748e82' : e.kind === 'bridge-tower' ? '#c09b6d' : '#e1be87');
  }
}
function hopscotch(e: YardEquipment, pave: Pavement) {
  const { at, headingRad: angle } = e, co = Math.cos(angle), si = Math.sin(angle);
  const point = (x: number, z: number) => ({ x: at.x + x * co - z * si, z: at.z + x * si + z * co });
  const rows = [[0], [-0.24, 0.24], [0], [-0.24, 0.24], [0]];
  for (const [i, row] of rows.entries()) for (const z of row) {
    const x = (i - 2) * 0.55, w = 0.225;
    const ring = [point(x - w, z - w), point(x + w, z - w), point(x + w, z + w), point(x - w, z + w)];
    pave.patch(ring, 0.105, i % 2 ? '#76968c' : '#bf8966');
    for (let j = 0; j < ring.length; j++)
      pave.strip(ring[j], ring[(j + 1) % ring.length], 0.047, 0.108, '#eee3bc');
  }
}
function yardObject(e: YardEquipment, props: Instances, pave: Pavement) {
  if (e.kind === 'hopscotch') {
    hopscotch(e, pave);
    return;
  }
  const f = new Frame(props, pave.ground, e.at, e.headingRad, 0.122);
  const l = e.lengthM, d = e.widthM, grip = '#df985c';
  if(e.kind==='shade-bench'){pergola(f,l,d,2.46);return;}
  if(e.kind==='court-bench'){bench(f,l,0,true,true);return;}
  if(e.kind==='ping-pong'){
    const top='#52776d', side='#e5e3d3';
    for(const x of [-l*.34,l*.34]){
      f.box(x,.12,0,.26,.23,d*.67,'#a8a699');
      f.box(x,.45,0,.15,.57,d*.56,'#94968d');
    }
    f.box(0,.728,0,l,.06,d,top);
    for(const z of [-d/2+.011,0,d/2-.011])f.box(0,.761,z,l,.005,.021,side);
    for(const x of [-l/2+.011,l/2-.011])f.box(x,.761,0,.02,.005,d,side);
    f.box(0,.84,0,.022,.15,d+.12,'#586762');
    f.box(0,.919,0,.022,.012,d+.12,side);
    return;
  }
  if(e.kind==='drying-frame'){
    for(const x of [-l/2,l/2]){
      f.leg(x,0,[x,1.87,0],.075,'#60786c');
      f.rod([x,1.85,-d/2],[x,1.85,d/2],.058,'#60786c');
    }
    for(const z of [-.46,-.15,.15,.46]){
      f.rod([-l/2,1.84,z*d],[0,1.79,z*d],.015,'#9b9d8e');
      f.rod([0,1.79,z*d],[l/2,1.84,z*d],.015,'#9b9d8e');
    }
    return;
  }
  if (e.kind !== 'goal') yardPad(e, pave);
  switch (e.kind) {
    case 'toddler-house':
      toddlerHouse(f, l, d);
      break;
    case 'bridge-tower':
      bridgeTower(f, l, d);
      break;
    case 'slide':
      slide(f, l, d, 2.55);
      break;
    case 'swing':
    case 'nest-swing':
      swing(f, l, d, e.kind === 'nest-swing', 2.38);
      break;
    case 'sandbox':
      sandbox(f, l, d, false);
      break;
    case 'shaded-sandbox':
      shadedSandbox(f, l, d);
      break;
    case 'rope-pyramid':
      pyramid(f, l, d, 2.95);
      break;
    case 'spring-rider':
      rider(f, l, d);
      break;
    case 'pull-up-bars':
      pullups(f, l, 0, grip);
      for (let i = 1; i < 7; i++)
        f.rod([-l * 0.44, 0.31 * i, -0.048], [-l * 0.12, 0.31 * i, -0.048], 0.037, grip);
      f.leg(-l * 0.12, -0.048, [-l * 0.12, 2.37, -0.048], 0.078, blue);
      break;
    case 'parallel-bars':
      parallels(f, l, d, 0, grip);
      break;
    case 'exercise-bench':
      for (const x of [-l * 0.35, l * 0.30])
        for (const z of [-d * 0.41, d * 0.41])
          f.leg(x, z, [x, x < 0 ? 0.38 : 0.67, z], 0.075, iron);
      f.board([-l * 0.43, 0.39, 0], [l * 0.4, 0.68, 0], d * 0.83, 0.09, blue);
      f.rod([l * 0.41, 0.88, -d * 0.43], [l * 0.41, 0.88, d * 0.43], 0.049, steel);
      break;
    case 'goal':
      if (e.pitch) footballPitch(pave, e.pitch);
      goal(f, l, d);
      break;
  }
}
function estateObject(item: EstateItem, props: Instances, pave: Pavement) {
  const { poly, at } = item;
  if (poly.length < 3) return;
  const angle = item.headingRad ?? item.angle ?? Math.atan2(poly[1].z - poly[0].z, poly[1].x - poly[0].x);
  const co = Math.cos(angle),
    si = Math.sin(angle);
  const span = (u: number, v: number) => {
    const s = poly.map((p) => (p.x - at.x) * u + (p.z - at.z) * v);
    return Math.max(...s) - Math.min(...s);
  };
  const l = span(co, si),
    d = span(-si, co);
  if (l < 0.1 || d < 0.1) return;
  const f = new Frame(props, pave.ground, at, angle, 0.125);
  let surface = '#ad8270';
  switch (item.kind) {
    case 'sand-table':
      sandbox(f, l, d, true);
      surface = '#bfad8b';
      break;
    case 'slide-tower':
      slide(f, l, d, item.height ?? 3.2);
      break;
    case 'nest-swing':
      swing(f, l, d, true, item.height ?? 2.4);
      break;
    case 'rope-pyramid':
      pyramid(f, l, d, item.height ?? 3.7);
      break;
    case 'spring-rider':
      rider(f, l, d);
      break;
    case 'pull-up-bars':
      pullups(f, l, 0);
      break;
    case 'parallel-bars':
      parallels(f, l, d, 0);
      break;
    case 'bench':
      bench(f, l);
      surface = '#b2aa98';
      break;
    case 'pergola-seat':
      pergola(f, l, d, item.height ?? 2.7);
      surface = '#b2aa98';
      break;
    default:
      return;
  }
  pave.patch(poly, 0.125, surface, 'sidewalk');
}

// These are surveyed point positions. Their supporting material is already in
// the municipal ground survey; the kit follows its sampled height at the legs.
export function surveyFurnitureScene(items: SurveyFurniture[], props: Instances, ground: Ground) {
  for (const { kind, at, angle, length: l, width: d, capacity } of items) {
    const f = new Frame(props, ground, at, angle, 0);
    switch (kind) {
      case 'bench-flat':
      case 'bench-back':
      case 'bench-arms':
      case 'bench-special':
      case 'chair':
        bench(f, l, 0, kind !== 'bench-flat', kind === 'bench-arms');
        break;
      case 'bench-table':
        bench(f, l, d * 0.32, false);
        bench(f, l, -d * 0.32, false);
        f.box(0, 0.77, 0, l, 0.07, d * 0.49, lightWood);
        for (const x of [-l * 0.34, l * 0.34]) f.leg(x, 0, [x, 0.74, 0], 0.065, iron);
        break;
      case 'bin':
        litterBin(f);
        break;
      case 'slide':
        slide(f, l, d, 2.55);
        break;
      case 'single-swing':
      case 'double-swing':
        swing(f, l, d, false, 2.38, kind === 'single-swing');
        break;
      case 'sandbox':
      case 'sandbox-lid':
        sandbox(f, l, d, false);
        if (kind === 'sandbox-lid') {
          for (let i = 0; i < 4; i++)
            f.box(-l * 0.28 + i * l * 0.09, 0.23, 0, l * 0.084, 0.05, d * 0.94, lightWood);
        }
        break;
      case 'toddler-house':
        toddlerHouse(f, l, d);
        break;
      case 'bridge-tower':
        bridgeTower(f, l, d);
        break;
      case 'rope-net':
        pyramid(f, l, d, 2.95);
        break;
      case 'spring-rider':
        rider(f, l, d);
        break;
      case 'seesaw':
        f.rod([0, 0, 0], [0, 0.49, 0], 0.22, steel);
        f.board([-l * 0.49, 0.32, 0], [l * 0.49, 0.65, 0], d * 0.44, 0.1, wood);
        for (const sign of [-1, 1]) {
          const seat = 0.49 + sign * 0.145;
          f.box(sign * l * 0.4, seat, 0, 0.39, 0.07, 0.36, coral);
          f.rod([sign * l * 0.27, seat, 0], [sign * l * 0.27, seat + 0.26, 0], 0.035, iron);
          f.rod([sign * l * 0.27, seat + 0.26, -0.14], [sign * l * 0.27, seat + 0.26, 0.14], 0.032, iron);
        }
        break;
      case 'roundabout':
        f.rod([0, 0.08, 0], [0, 0.19, 0], d * 0.96, blue);
        f.ring(0, 0.64, 0, d * 0.65, coral);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2,
            x = Math.cos(a) * d * 0.315,
            z = Math.sin(a) * d * 0.315;
          f.rod([x, 0.18, z], [x, 0.64, z], 0.04, iron);
          f.box(x, 0.33, z, 0.28, 0.05, 0.22, wood);
        }
        break;
      case 'climbing-bridge':
        for (const side of [-d * 0.45, d * 0.45]) {
          f.leg(-l * 0.49, side, [-l * 0.49, 1.3, side], 0.06, blue);
          f.leg(l * 0.49, side, [l * 0.49, 1.3, side], 0.06, blue);
          f.rod([-l * 0.49, 1.3, side], [l * 0.49, 1.3, side], 0.056, steel);
        }
        for (let i = 0; i < 8; i++) {
          const x = l * (i / 7 - 0.5) * 0.92;
          f.rod([x, 1.3, -d * 0.45], [x, 1.3, d * 0.45], 0.04, coral);
        }
        break;
      case 'bicycle-rack': {
        cycleRack(f,l,d,capacity??4);
        break;
      }
      case 'jumper':
        f.rod([0, 0.018, 0], [0, 0.055, 0], d * 0.94, '#3f4943');
        f.ring(0, 0.07, 0, d, blue);
        break;
    }
  }
}

/** Append once before build(). Furniture is instanced, ground covers also enter the surface index.
 * Plan angles run from +x towards +z and path widths are in metres. */
export function parkScene(
  parks: Park[],
  courtyardEquipment: YardEquipment[],
  estateItems: EstateItem[],
  surfaces: Surfaces,
  props: Instances,
  ground: Ground,
  avenues?: readonly ParkAvenues[],
): void {
  const pave = new Pavement(surfaces, ground);
  for (let i = 0; i < parks.length; i++) {
    groundCover(parks[i], pave, avenues?.[i]);
    parkObjects(parks[i], props, pave, avenues?.[i]);
  }
  for (const eq of courtyardEquipment) yardObject(eq, props, pave);
  for (const item of estateItems) estateObject(item, props, pave);
}
