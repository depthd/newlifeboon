import { forestWorld, hasForestLayer, hideForestLayer } from './forest-render.ts';
import { nivaCabinAnchors } from '../car/niva-cabin-anchors.ts';
import { TerrainRaster } from './terrain-raster.ts';
import { type Car, углы, точкаКузова, wheelFrame } from '../car/car.ts';
import { carFaces, visualPose, type Point, type Face, type Inspection } from './view-car.ts';
import { groundFaces, mudFaces, obstacleSigns, padFaces } from './view-ground.ts';
import { SPRAY_LIFETIME } from './terrain-spray.ts';
import { WATER_LEVEL_M, type MudField } from './mud.ts';
import { offroadGround } from './offroad.ts';
import { type Passport, доНоса } from '../car/passport.ts';
import { pointAt, trackLength, halfWidth, practiceLaneWidth, laneOffset, trackSurface } from './course.ts';

import { NivaCabin } from './niva-cabin.ts';
import { cabinCamera, worldSight } from './niva-layout.ts';

export interface ViewOptions {
  nivaLook?: number;
  wheelAngle?: number;
  poseScale?: number;
  offroad?: boolean;
  inspection?: Inspection | 'soil';
  mud?: MudField;
  winch?: { anchor: Point; hitch: Point; attached: boolean; tensionN: number; lengthM?: number };
  skidpad?: boolean;
  tow?: { car: Car; passport: Passport; a: Point; b: Point; tensionN: number; ropeLength: number };
}
type RoadFace = Face & { practiceOnly?: boolean };
const pad = padFaces();
type Projected = { x: number; y: number; d: number };
const angleDelta = (to: number, from: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const world = (x: number, y: number, z: number): Point => ({ x, y, z });
const roadPoint = (s: number, offset: number, y = 0): Point => {
  const p = pointAt(s);
  return world(p.x + Math.sin(p.yaw) * offset, y, p.z - Math.cos(p.yaw) * offset);
};
const trees: Point[] = [];
let seed = 1701;
function random(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
for (let i = 0; i < 650; i++) {
  const x = (random() - 0.5) * 470 + 60,
    z = (random() - 0.5) * 365 + 38;
  if (laneOffset(x, z) < 53) continue;
  trees.push(world(x, 6 + 12 * random(), z));
}

const terrain: RoadFace[] = [];
function strip(
  start: number,
  end: number,
  inner: number,
  outer: number,
  h: number,
  color: string,
  practiceOnly = false,
) {
  terrain.push({
    points: [
      roadPoint(start, inner, h),
      roadPoint(end, inner, h),
      roadPoint(end, outer, h),
      roadPoint(start, outer, h),
    ],
    color,
    practiceOnly,
  });
}
const pieces = 160;
for (let i = 0; i < pieces; i++) {
  const s = (trackLength * i) / pieces,
    e = (trackLength * (i + 1)) / pieces;
  strip(s, e, -halfWidth, halfWidth, 0, '#505654');
  strip(s, e, -practiceLaneWidth - 0.05, -practiceLaneWidth + 0.05, 0.01, '#e2e1c9', true);
  for (const rut of [-0.82, 0.82]) strip(s, e, rut - 0.16, rut + 0.16, 0.002, '#4b514f');
  for (const side of [-1, 1]) {
    strip(s, e, side * (halfWidth - 0.18), side * (halfWidth - 0.07), 0.01, '#e8e7d9');
    if (((s > 108 && s < 238) || s > 345) && side < 0) {
      strip(s, e, -halfWidth - 0.8, -halfWidth, 0.012, i % 2 ? '#fcde93' : '#bc643f');
    }
  }
  if (i % 4 === 0) strip(s, s + 1.6, -0.055, 0.055, 0.01, '#a1a299');
}
for (let i = 0; i < 24; i++) {
  const width = 12 / 24;
  for (let j = 0; j < 2; j++)
    strip(
      84 + j * 0.48,
      84 + (j + 1) * 0.48,
      -6 + i * width,
      -6 + (i + 1) * width,
      0.015,
      (i + j) % 2 ? '#eeeadd' : '#242c2b',
    );
}
function cone(s: number, offset: number) {
  const center = roadPoint(s, offset);
  const pt = (dx: number, dy: number, dz: number) => world(center.x + dx, dy, center.z + dz);
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const a = (i * 2 * Math.PI) / sides,
      b = ((i + 1) * 2 * Math.PI) / sides;
    for (const [low, high, color] of [
      [0, 0.23, '#e77736'],
      [0.23, 0.34, '#f3edd7'],
      [0.34, 0.58, '#da6733'],
    ] as const) {
      const vertex = (angle: number, h: number) =>
        pt(Math.cos(angle) * (0.22 - 0.32 * h), h, Math.sin(angle) * (0.22 - 0.32 * h));
      terrain.push({ points: [vertex(a, low), vertex(b, low), vertex(b, high), vertex(a, high)], color });
    }
  }
}
// Открытый металлический отбойник — ориентир на внешнем краю виража, за зоной съезда.
for (const [start, end] of [
  [125, 218],
  [362, 455],
]) {
  for (let s = start; s < end; s += 4) {
    const a = roadPoint(s, 11, 0.46),
      b = roadPoint(s + 4, 11, 0.46);
    terrain.push({ points: [a, b, { ...b, y: 0.77 }, { ...a, y: 0.77 }], color: '#969b87' });
    terrain.push({
      points: [
        { ...a, y: 0.74 },
        { ...b, y: 0.74 },
        { ...b, y: 0.82 },
        { ...a, y: 0.82 },
      ],
      color: '#ccd0b8',
    });
    terrain.push({
      points: [a, roadPoint(s + 0.14, 11, 0.46), roadPoint(s + 0.14, 11, 0), roadPoint(s, 11, 0)],
      color: '#717c70',
    });
  }
}
for (const s of [110, 113, 116, 176, 180, 235, 238, 351, 354]) cone(s, s === 176 || s === 180 ? -6.35 : 6.35);

export function resizeCanvas(canvas: HTMLCanvasElement) {
  const w = Math.round(canvas.clientWidth),
    h = Math.round(canvas.clientHeight);
  const scale = Math.min(1.65, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { w, h, ctx };
}

const signTextures = new Map<string, HTMLCanvasElement>();
function signTexture(label: string) {
  let image = signTextures.get(label);
  if (image) return image;
  image = document.createElement('canvas');
  const ctx = image.getContext('2d')!;
  ctx.font = '600 26px Arial';
  image.width = Math.ceil(ctx.measureText(label).width) + 24;
  image.height = 43;
  ctx.fillStyle = '#3f4940';
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.font = '600 26px Arial';
  ctx.fillStyle = '#f9e9b8';
  ctx.fillText(label, 12, 30);
  signTextures.set(label, image);
  return image;
}

export class TrackView {
  private soilLayer?: TerrainRaster;
  private heading = 0;
  private cameraHeight: number | undefined;
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cockpit = false,
  ) {}
  private cabin?: NivaCabin;
  get nivaCabin() {
    return this.cabin ??= new NivaCabin();
  }
  reset(yaw: number) {
    this.cabin?.reset();
    this.heading = yaw;
    this.cameraHeight = undefined;
  }
  draw(
    car: Car,
    p: Passport,
    dt: number,
    trail: readonly { x: number; z: number }[] = [],
    practice = false,
    options: ViewOptions = {},
  ) {
    const { ctx, w, h } = resizeCanvas(this.canvas);
    if (w <= 0 || h <= 0) return;
    const speed = Math.hypot(car.vx, car.vz);
    // Камера держится за траекторию. Когда нос уходит вбок, это видно на фоне дороги.
    const nose = car.yaw;
    const slip = angleDelta(Math.atan2(car.vz, car.vx), nose);
    const followsCourse = Math.min(0.75, Math.max(0, (speed - 2) / 8)) * Math.max(0, Math.cos(slip));
    const heading = nose + slip * followsCourse;
    this.heading += angleDelta(heading, this.heading) * (1 - Math.exp(-12 * dt));
    const mode = !this.cockpit ? options.inspection : undefined;
    const soilCamera = mode === 'soil';
    const inspection = mode === 'rear' || mode === 'front' ? mode : undefined;
    const niva = this.cockpit && p.ярлык === 'niva';
    const axleView = options.inspection === 'front' || options.inspection === 'rear';
    const scale = inspection || (niva && axleView) ? 1 : (options.poseScale ?? 1);
    const pose = visualPose(car, scale),
      poseAngles = углы(pose.q);
    const rig = options.tow,
      trailCamera = !!rig && !this.cockpit;
    const look = niva ? options.nivaLook ?? 0 : 0;
    let yaw = this.cockpit ? nose + look : this.heading + 0.24;
    const muddy = (x: number, z: number) => options.mud?.contains(x, z);
    const courseHeight = (x: number, z: number) =>
      muddy(x, z) ? options.mud!.sample(x, z).height : options.offroad ? offroadGround(x, z).height : 0;
    let cam: Point;
    if (this.cockpit) {
      const eye = p.ярлык === 'niva' ? nivaCabinAnchors(p).eye :
        { x: доНоса(p) - p.глаз[0], y: p.глаз[1] - p.cgHeight, z: -0.196 * p.width };
      cam = точкаКузова(pose, eye.x, eye.y, eye.z);
    } else if (soilCamera) {
      const { hub, forward, axle } = wheelFrame(car, car.wheels[2]);
      const target = world(hub.x - 0.4 * forward.x, hub.y, hub.z - 0.4 * forward.z);
      const x = target.x - 1.3 * forward.x - 1.62 * axle.x,
        z = target.z - 1.3 * forward.z - 1.62 * axle.z;
      cam = world(x, Math.max(courseHeight(x, z) + 0.49, hub.y + 0.48), z);
      yaw = Math.atan2(target.z - z, target.x - x);
    } else if (inspection) {
      // Look along the selected axle from just outside the bumper. A small
      // offset also reveals wheel width, the front links and the bite in soil.
      const pair = inspection === 'front' ? [0, 1] : [2, 3];
      const l = wheelFrame(car, car.wheels[pair[0]]).hub,
        r = wheelFrame(car, car.wheels[pair[1]]).hub;
      const target = world((l.x + r.x) * 0.5, (l.y + r.y) * 0.5, (l.z + r.z) * 0.5);
      const hd = inspection === 'front' ? 1 : -1;
      const distance = Math.max(2.6, Math.min(3.45, (2.6 * h) / w));
      const x = target.x + hd * distance * Math.cos(nose) + 0.96 * Math.sin(nose);
      const z = target.z + hd * distance * Math.sin(nose) - 0.96 * Math.cos(nose);
      yaw = Math.atan2(target.z - z, target.x - x);
      cam = world(x, Math.max(courseHeight(x, z) + 0.46, target.y + 0.3), z);
    } else {
      const hc = Math.cos(this.heading),
        hs = Math.sin(this.heading);
      let cx = car.x,
        cz = car.z,
        behind = options.offroad ? 6.5 : 7.1,
        side = options.offroad ? 2.6 : 2.0;
      let y = car.y + 2.35;
      if (options.mud?.forestGrid) {
        behind = 6.1;
        side = 2.45;
        y = car.y + 2.65;
      } else if (options.mud && muddy(car.x, car.z)) {
        behind = 4.9;
        side = 4.7;
        y = car.y + 2.75;
      }
      if (trailCamera && rig) {
        cx = (car.x + rig.car.x) * 0.5;
        cz = (car.z + rig.car.z) * 0.5;
        behind = 4.5;
        side = 11;
        y = Math.max(car.y, rig.car.y) + 4;
      }
      const x = cx - behind * hc + side * hs,
        z = cz - behind * hs - side * hc;
      if (options.mud?.forestGrid && !trailCamera) yaw = Math.atan2(cz + 1.65 * hs - z, cx + 1.65 * hc - x);
      else if (trailCamera || (options.mud && muddy(car.x, car.z))) yaw = Math.atan2(cz - z, cx - x);
      // Follow height more slowly than a sprung chassis so heave stays observable.
      this.cameraHeight =
        this.cameraHeight === undefined
          ? y
          : this.cameraHeight + (y - this.cameraHeight) * (1 - Math.exp(-3.5 * dt));
      cam = world(x, Math.max(this.cameraHeight, courseHeight(x, z) + 1.4), z);
    }
    const cabin = niva ? cabinCamera(w, h, look) : undefined;
    const sight = cabin && worldSight(cabin, pose.q);
    if (sight) yaw = sight.yaw;
    const pitch = sight?.pitch ?? poseAngles.pitch, roll = sight?.roll ?? -poseAngles.roll;
    const co = Math.cos(yaw),
      si = Math.sin(yaw);
    const f = cabin?.f ?? Math.min(w * 0.88, h * 0.95);
    const cy = cabin?.cy ?? h * 0.38;
    const horizon = this.cockpit
      ? Math.max(-h * 0.25, Math.min(h * 1.25, cy + Math.tan(pitch) * f))
      : inspection
        ? h * 0.48
        : soilCamera
          ? h * 0.31
          : muddy(car.x, car.z)
            ? h * 0.235
            : h * 0.36;
    // Rotate the whole exterior, including distant cues. The dashboard is attached
    // to the body, so a rightward body roll tilts the external horizon left.
    ctx.save();
    if (this.cockpit) {
      const pivotY = cabin ? cy : horizon;
      ctx.translate(w / 2, pivotY);
      ctx.rotate(roll);
      ctx.translate(-w / 2, -pivotY);
    }
    const margin = this.cockpit
      ? Math.min(
          Math.hypot(w, h),
          5 + Math.max(w, h) * (Math.abs(Math.sin(roll)) + 1 - Math.cos(roll)),
        )
      : 0;
    const woods = options.mud?.forestGrid ? forestWorld(options.mud, this.canvas) : undefined;
    if (woods && hasForestLayer(this.canvas)) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.restore();
    } else {
      hideForestLayer(this.canvas);
      const sky = ctx.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, woods ? '#8ea7b0' : '#709fb5');
      sky.addColorStop(0.7, '#bed3d2');
      sky.addColorStop(1, woods ? '#e5e2c9' : '#f4ddaa');
      ctx.fillStyle = sky;
      ctx.fillRect(-margin, -margin - 1, w + 2 * margin, Math.max(0, margin + horizon + 2));
      for (let i = 0; !woods && i < 22; i++) {
        const a = ((i + 0.36 * Math.cos(i * 5)) * 2 * Math.PI) / 22,
          relative = Math.atan2(Math.sin(a - yaw), Math.cos(a - yaw));
        if (Math.abs(relative) > 1.15) continue;
        const sx = w / 2 + Math.tan(relative) * f,
          cy = h * (0.085 + 0.105 * (1 + Math.sin(i * 11)) * 0.5);
        const size = h * (0.024 + 0.016 * (1 + Math.sin(i * 3)) * 0.5);
        for (let j = 0; j < 5; j++) {
          ctx.beginPath();
          ctx.ellipse(
            sx + (j - 2) * size * 0.9,
            cy + size * 0.22 * Math.sin(i + j),
            size * (1.5 - Math.abs(j - 2) * 0.18),
            size * (0.36 + 0.15 * Math.cos(j)),
            0,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = 'rgba(244,239,212,.13)';
          ctx.fill();
        }
      }
      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath();
        ctx.moveTo(-margin, horizon);
        for (let x = -margin - 4; x <= w + margin + 6; x += 6) {
          const a = yaw + Math.atan((x - w / 2) / f);
          const wave =
            Math.sin(3 * a + layer * 1.5) * 0.3 +
            Math.sin(7 * a + layer) * 0.19 +
            Math.sin(19 * a + 0.7 * layer) * 0.07;
          ctx.lineTo(x, horizon - h * (0.065 - layer * 0.016 + wave * 0.095));
        }
        ctx.lineTo(w + margin, horizon);
        ctx.closePath();
        ctx.fillStyle = ['#9baea8', '#899d91', '#758c79'][layer];
        ctx.fill();
      }
      const field = ctx.createLinearGradient(0, horizon, 0, h);
      field.addColorStop(0, options.skidpad ? '#b4b9ac' : '#98a780');
      field.addColorStop(1, options.skidpad ? '#545a59' : '#778753');
      ctx.fillStyle = field;
      ctx.fillRect(-margin, horizon - 1, w + 2 * margin, h + margin - horizon + 2);
    }
    const horizonOffset = (cy - horizon) / f;
    const cameraPoint = (v: Point): Projected => {
      const x = v.x - cam.x,
        z = v.z - cam.z;
      const ahead = co * x + si * z, down = cam.y - v.y;
      const side = -si * x + co * z;
      return sight ? sight.groundPoint(side, ahead, down, horizonOffset) : { x: side, y: down, d: ahead };
    };
    for (let ti = 0; !woods && ti < trees.length; ti++) {
      const tree = trees[ti];
      if (options.skidpad && tree.x > -120 && tree.x < 170 && tree.z > -100 && tree.z < 215) continue;
      if (options.offroad && tree.x > -25 && tree.x < 110 && Math.abs(tree.z) < 12) continue;
      const t = cameraPoint(world(tree.x, 0, tree.z));
      if (t.d < 0.7) continue;
      const sx = w / 2 + (f * t.x) / t.d,
        base = horizon + (f * t.y) / t.d,
        height = (tree.y * f) / t.d;
      if (sx + height * 0.4 < 0 || sx - height * 0.4 > w) continue;
      ctx.fillStyle = t.d > 140 ? '#627f70' : '#4b6d55';
      if (ti % 4 === 0) {
        const width = height * (0.34 + 0.04 * Math.sin(ti));
        ctx.fillRect(sx - height * 0.04, base - height * 0.34, height * 0.08, height * 0.34);
        for (let k = 0; k < 4; k++) {
          ctx.beginPath();
          ctx.ellipse(
            sx + Math.sin(k * 3.9) * width * 0.51,
            base - height * (0.55 + k * 0.08),
            width * 0.76,
            height * 0.25,
            0,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = k % 2 === 0 ? '#607b60' : '#6b8867';
          ctx.fill();
        }
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(sx, base - height);
      ctx.lineTo(sx + height * 0.22, base - height * 0.42);
      ctx.lineTo(sx + height * 0.14, base - height * 0.43);
      ctx.lineTo(sx + height * 0.29, base - height * 0.09);
      ctx.lineTo(sx, base);
      ctx.lineTo(sx - height * 0.3, base - height * 0.11);
      ctx.lineTo(sx - height * 0.13, base - height * 0.45);
      ctx.lineTo(sx - height * 0.21, base - height * 0.4);
      ctx.closePath();
      ctx.fill();
    }
    // Трава вдали, полигон, тень и машина рисуются в физическом масштабе.
    const drawFace = (points: Projected[], color: string, seam = true) => {
      const near = 0.35;
      if (points.every((t) => t.d < near)) return;
      let clipped = points;
      if (points.some((t) => t.d < near)) {
        clipped = [];
        for (let i = 0; i < points.length; i++) {
          const a = points[i],
            b = points[(i + 1) % points.length];
          if (a.d >= near) clipped.push(a);
          if (a.d >= near !== b.d >= near) {
            const v = (near - a.d) / (b.d - a.d);
            clipped.push({ x: a.x + v * (b.x - a.x), y: a.y + v * (b.y - a.y), d: near });
          }
        }
      }
      const left = -(w / 2 + margin) / f,
        right = -left,
        top = (-margin - horizon) / f,
        bottom = (h + margin - horizon) / f;
      if (
        clipped.every((v) => v.x < left * v.d) ||
        clipped.every((v) => v.x > right * v.d) ||
        clipped.every((v) => v.y < top * v.d) ||
        clipped.every((v) => v.y > bottom * v.d)
      )
        return;
      ctx.beginPath();
      for (let i = 0; i < clipped.length; i++) {
        const a = clipped[i],
          px = w / 2 + (f * a.x) / a.d,
          py = horizon + (f * a.y) / a.d;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      if (!seam) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    };
    const paintFace = (face: Face) => drawFace(face.points.map(cameraPoint), face.color, !face.detail);
    if (options.offroad) {
      if (woods) {
        woods.draw(ctx, cam, yaw, cameraPoint, w, h, f, horizon, this.cockpit ? roll : 0, cabin ? cy : horizon);
      } else {
        for (const [start, end] of [
          [-1500, -24],
          [104, 1500],
        ])
          paintFace({
            points: [world(start, 0, -3.5), world(end, 0, -3.5), world(end, 0, 3.5), world(start, 0, 3.5)],
            color: '#918062',
          });
        for (const tile of groundFaces(cam, co, si, (w * 0.5 + margin) / f))
          for (const face of tile) paintFace(face);
        if (options.mud) {
          this.soilLayer ??= new TerrainRaster();
          const tiles = mudFaces(options.mud, cam, co, si, (w * 0.5 + margin) / f);
          const pool = options.mud.waterBounds, y = WATER_LEVEL_M;
          const water = pool && { points: [world(pool.xMin, y, pool.zMin), world(pool.xMax, y, pool.zMin),
            world(pool.xMax, y, pool.zMax), world(pool.xMin, y, pool.zMax)], color: '#3e95a68f' };
          this.soilLayer.draw(ctx, tiles, cameraPoint, w, h, f, horizon, this.cockpit ? roll : 0, cabin ? cy : horizon, water);
        }
      }
      if (options.mud?.waterBounds) {
        const { xMin, xMax, zMin, zMax } = options.mud.waterBounds;
        const y = WATER_LEVEL_M;
        for (const ring of options.mud.ripples) {
          const age = options.mud.time - ring.born;
          if (age > 0.9) continue;
          const radius = 0.045 + 0.45 * age;
          ctx.beginPath();
          let started = false;
          for (let j = 0; j <= 14; j++) {
            const angle = j * Math.PI / 7;
            const x = ring.x + radius * Math.cos(angle), z = ring.z + radius * Math.sin(angle);
            const p = cameraPoint(world(x, y + 0.002, z));
            if (p.d <= 0.35 || x <= xMin || x >= xMax || z <= zMin || z >= zMax || options.mud.waterAt(x, z) <= 0) { started = false; continue; }
            ctx[started ? 'lineTo' : 'moveTo'](w / 2 + f * p.x / p.d, horizon + f * p.y / p.d);
            started = true;
          }
          ctx.strokeStyle = 'rgba(207,239,237,' + (0.65 * (1 - age / 0.9) * ring.strength) + ')';
          ctx.lineWidth = 1; ctx.stroke();
        }
      }
      const nearest = obstacleSigns
        .filter((s) => cameraPoint(world(s.x, s.height, s.z)).d > 1.5)
        .sort((a, b) => Math.hypot(a.x - cam.x, a.z - cam.z) - Math.hypot(b.x - cam.x, b.z - cam.z))[0];
      for (const label of nearest && !woods && !mode && !muddy(car.x, car.z) ? [nearest] : []) {
        const top = cameraPoint(world(label.x, label.height + 0.9, label.z)),
          foot = cameraPoint(world(label.x, label.height, label.z));
        if (top.d < 1.5 || top.d > 60) continue;
        const sx = w / 2 + (f * top.x) / top.d,
          sy = horizon + (f * top.y) / top.d;
        const size = Math.max(8, Math.min(17, (f * 0.44) / top.d)),
          labelWidth = size * (label.label.length * 0.57 + 1.1);
        ctx.strokeStyle = '#4d463a';
        ctx.lineWidth = Math.min(3, Math.max(1, (f * 0.06) / top.d));
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(w / 2 + (f * foot.x) / foot.d, horizon + (f * foot.y) / foot.d);
        ctx.stroke();
        ctx.drawImage(signTexture(label.label), sx - labelWidth / 2, sy - size * 1.5, labelWidth, size * 1.5);
      }
    } else if (options.skidpad) {
      for (const face of pad) paintFace(face);
    } else {
      for (const face of terrain) if (!face.practiceOnly || practice) paintFace(face);
    }
    const sorted: { depth: number; draw: () => void }[] = [];
    const rope = (a: Point, b: Point, length: number, tension: number, winch = false) => {
      const chord = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      const sag = Math.sqrt(Math.max(0, (3 * chord * (length - chord)) / 8));
      const interpolate = (t: number) => {
        const x = a.x + t * (b.x - a.x),
          z = a.z + t * (b.z - a.z);
        return cameraPoint(
          world(x, Math.max(courseHeight(x, z) + 0.023, a.y + t * (b.y - a.y) - 4 * t * (1 - t) * sag), z),
        );
      };
      let a0 = interpolate(0);
      for (let i = 1; i <= 16; i++) {
        const b0 = interpolate(i / 16),
          v = a0;
        a0 = b0;
        if (Math.min(v.d, b0.d) < 0.35) continue;
        sorted.push({
          depth: (v.d + b0.d) * 0.5,
          draw: () => {
            ctx.beginPath();
            ctx.moveTo(w / 2 + (f * v.x) / v.d, horizon + (f * v.y) / v.d);
            ctx.lineTo(w / 2 + (f * b0.x) / b0.d, horizon + (f * b0.y) / b0.d);
            ctx.lineWidth = Math.max(2, (f * 0.041) / v.d);
            ctx.strokeStyle = '#39372f';
            ctx.stroke();
            ctx.lineWidth = Math.max(1, (f * 0.022) / v.d);
            ctx.strokeStyle = winch
              ? tension > 50
                ? '#f0dca2'
                : '#a9b3ad'
              : tension > 20
                ? '#ffe267'
                : '#c6b886';
            ctx.stroke();
          },
        });
      }
    };
    if (options.winch) {
      const { anchor, hitch, attached, tensionN, lengthM } = options.winch;
      const floor = courseHeight(anchor.x, anchor.z);
      const side = 0.15,
        top = anchor.y + 0.28;
      const corners = [
        [-side, -side],
        [side, -side],
        [side, side],
        [-side, side],
      ];
      // A timber deadman above the far bank and a bright band at the attachment.
      for (let i = 0; i < 4; i++) {
        const a = corners[i],
          b = corners[(i + 1) % 4];
        for (const [lo, hi, color] of [
          [floor, anchor.y - 0.075, i % 2 ? '#6d5138' : '#8e6c47'],
          [anchor.y - 0.075, anchor.y + 0.065, '#fac46d'],
          [anchor.y + 0.065, top, '#6d5039'],
        ] as const) {
          const pts = [
            world(anchor.x + a[0], lo, anchor.z + a[1]),
            world(anchor.x + b[0], lo, anchor.z + b[1]),
            world(anchor.x + b[0], hi, anchor.z + b[1]),
            world(anchor.x + a[0], hi, anchor.z + a[1]),
          ];
          const projected = pts.map(cameraPoint);
          sorted.push({
            depth: projected.reduce((sum, p) => sum + p.d, 0) / 4,
            draw: () => drawFace(projected, color),
          });
        }
      }
      if (attached)
        rope(
          hitch,
          anchor,
          lengthM ?? Math.hypot(hitch.x - anchor.x, hitch.y - anchor.y, hitch.z - anchor.z),
          tensionN,
          true,
        );
    }
    const mud = options.mud;
    if (mud) {
      for (const drop of mud.spray) {
        const age = mud.time - drop.born;
        if (age >= SPRAY_LIFETIME) continue;
        const x = drop.x + drop.vx * age, z = drop.z + drop.vz * age;
        const y = drop.y + (drop.vy - 4.905 * age) * age;
        if (y <= courseHeight(x, z) || (y < WATER_LEVEL_M && mud.waterAt(x, z) > 0)) continue;
        const v = cameraPoint(world(x, y, z));
        if (v.d < 0.35) continue;
        sorted.push({ depth: v.d, draw: () => {
          const sx = w / 2 + f * v.x / v.d, sy = horizon + f * v.y / v.d;
          const size = Math.max(0.8, Math.min(12, f * drop.radius / v.d));
          if (drop.material === 'water') {
            const exposure = Math.min(age, woods ? 0.012 : 0.025);
            const tail = cameraPoint(world(x - drop.vx * exposure, y - (drop.vy - 9.81 * age) * exposure, z - drop.vz * exposure));
            if (tail.d > 0.35) {
              ctx.beginPath();
              ctx.moveTo(w / 2 + f * tail.x / tail.d, horizon + f * tail.y / tail.d);
              ctx.lineTo(sx, sy);
              ctx.strokeStyle = woods
                ? (drop.radius > 0.028 ? '#d0ccad8a' : '#98a3a879')
                : (drop.radius > 0.028 ? '#d2edf2b0' : '#a9d8e29e');
              ctx.lineWidth = woods ? Math.max(0.65, size * 0.63) : size;
              ctx.lineCap = 'round';
              ctx.stroke();
            }
            return;
          }
          ctx.fillStyle = drop.material === 'snow' ? '#ebf5f3' : drop.radius > 0.05 ? '#64351e' : '#9a6037';
          ctx.beginPath();
          ctx.ellipse(sx, sy, size * 1.35, size, age * 5 + drop.wheel, 0, Math.PI * 2);
          ctx.fill();
        } });
      }
    }
    if (this.cockpit) {
      sorted.sort((a, b) => b.depth - a.depth);
      for (const item of sorted) item.draw();
      // Two real corners of the bonnet provide a cue for pitch against the road.
      const nose = доНоса(p);
      const top = p.силуэт
        .filter(([back]) => back > 0 && back < 1.1)
        .reduce((v, [, height]) => Math.max(v, height), 0.45);
      const near = Math.min(p.стёкла.от - 0.05, 1.8);
      if (!niva) paintFace({
        color: '#788b90',
        points: [
          точкаКузова(pose, nose - near, top + 0.08 - p.cgHeight, -p.width * 0.42),
          точкаКузова(pose, nose - 0.12, top - 0.035 - p.cgHeight, -p.width * 0.4),
          точкаКузова(pose, nose - 0.12, top - 0.035 - p.cgHeight, p.width * 0.4),
          точкаКузова(pose, nose - near, top + 0.08 - p.cgHeight, p.width * 0.42),
        ],
      });
      ctx.restore();
      if (cabin) {
        const ground = options.mud?.sample ?? (options.offroad ? offroadGround : trackSurface);
        this.nivaCabin.draw(ctx, car, options.wheelAngle ?? 0, look, dt, w, h, cabin, woods?.setting.trees ?? trees, ground, options.mud?.waterAt);
      }
      return;
    }
    const tail = (woods ? [] : trail.slice(-16)).map(({ x, z }) => cameraPoint(world(x, courseHeight(x, z) + 0.025, z)));
    ctx.strokeStyle = '#dafe639e';
    ctx.lineWidth = Math.max(2, h * 0.004);
    ctx.beginPath();
    let visible = false;
    for (const point of tail) {
      if (point.d <= 0.35) {
        visible = false;
        continue;
      }
      const sx = w / 2 + (f * point.x) / point.d,
        sy = horizon + (f * point.y) / point.d;
      if (visible) ctx.lineTo(sx, sy);
      else ctx.moveTo(sx, sy);
      visible = true;
    }
    ctx.stroke();
    const bodies = [{ car, p, pose }];
    if (rig) bodies.push({ car: rig.car, p: rig.passport, pose: visualPose(rig.car, scale) });
    for (const body of bodies) {
      const shadow: Projected[] = [],
        yaw = body.car.yaw;
      for (let i = 0; i < 18; i++) {
        const a = (i * 2 * Math.PI) / 18,
          dx = body.p.length * 0.49 * Math.cos(a),
          dz = body.p.width * 0.55 * Math.sin(a);
        const x = body.car.x + dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const z = body.car.z + dx * Math.sin(yaw) + dz * Math.cos(yaw);
        shadow.push(cameraPoint(world(x, courseHeight(x, z) + 0.016, z)));
      }
      drawFace(shadow, options.mud || inspection ? '#3e2b1942' : options.offroad ? '#564d38' : '#363c39');
      for (const face of carFaces(body.car, body.p, body.pose, inspection)) {
        let polygon = face.points;
        if (mud && face.part === 'wheel' && muddy(polygon[0].x, polygon[0].z)) {
          const clear = polygon.map((p) => p.y - courseHeight(p.x, p.z));
          if (clear.every((h) => h < 0)) continue;
          if (clear.some((h) => h < 0)) {
            polygon = [];
            for (let j = 0; j < clear.length; j++) {
              const k = (j + 1) % clear.length,
                a = face.points[j],
                b = face.points[k];
              if (clear[j] >= 0) polygon.push(a);
              if (clear[j] >= 0 !== clear[k] >= 0) {
                const t = clear[j] / (clear[j] - clear[k]);
                polygon.push(world(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t));
              }
            }
          }
        }
        const points = polygon.map(cameraPoint);
        sorted.push({
          depth:
            (face.anchor
              ? cameraPoint(face.anchor).d
              : points.reduce((sum, v) => sum + v.d, 0) / points.length) -
            (face.layer ?? 0) * 0.0001 +
            (!inspection && face.part === 'suspension' ? body.p.length : 0),
          draw: () => {
            if (inspection && face.part === 'shell') ctx.globalAlpha = 0.21;
            if (face.wire && points.length === 2) {
              const [a, b] = points;
              if (Math.min(a.d, b.d) > 0.35) {
                ctx.strokeStyle = face.color;
                ctx.lineWidth = Math.max(1.1, (f * face.wire) / a.d);
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(w / 2 + (f * a.x) / a.d, horizon + (f * a.y) / a.d);
                ctx.lineTo(w / 2 + (f * b.x) / b.d, horizon + (f * b.y) / b.d);
                ctx.stroke();
                ctx.lineCap = 'butt';
              }
            } else {
              drawFace(points, face.color);
              if (mud?.waterBounds && face.part === 'wheel') {
                const wet = polygon.flatMap((a, i) => {
                  const b = polygon[(i + 1) % polygon.length];
                  const cut = (p: Point) => Math.min(WATER_LEVEL_M - p.y, mud.waterAt(p.x, p.z) - 1e-6);
                  const from = cut(a), to = cut(b), submerged = from > 0;
                  if (submerged === (to > 0)) return submerged ? [a] : [];
                  const t = from / (from - to);
                  const shore = world(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
                  return submerged ? [a, shore] : [shore];
                });
                if (wet.length >= 3) drawFace(wet.map(cameraPoint), woods ? '#615e4c85' : '#3e95a68f', false);
              }
            }
            ctx.globalAlpha = 1;
          },
        });
      }
    }
    if (rig) rope(rig.a, rig.b, rig.ropeLength, rig.tensionN);
    sorted.sort((a, b) => b.depth - a.depth);
    for (const item of sorted) item.draw();
    if (soilCamera && mud) {
      const { hub, forward, axle } = wheelFrame(car, car.wheels[2]);
      // Sample the actual rut just behind the near rear wheel. The vertical
      // scale marks the original terrain height and its new floor in metres.
      let depth = 0.001,
        x = hub.x,
        z = hub.z;
      for (let j = -2; j <= 2; j++)
        for (let i = 2; i <= 11; i++) {
          const sx = hub.x - i * 0.1 * forward.x + j * 0.06 * axle.x,
            sz = hub.z - i * 0.1 * forward.z + j * 0.06 * axle.z;
          const d = mud.depthAt(sx, sz);
          if (d > depth) {
            depth = d;
            x = sx;
            z = sz;
          }
        }
      if (depth > 0.004) {
        const y = courseHeight(x, z),
          floor = cameraPoint(world(x, y + 0.002, z)),
          old = cameraPoint(world(x, y + depth, z));
        if (Math.min(floor.d, old.d) > 0.35) {
          const sx = w / 2 + (f * floor.x) / floor.d,
            bot = horizon + (f * floor.y) / floor.d,
            top = horizon + (f * old.y) / old.d;
          ctx.beginPath();
          ctx.moveTo(sx, bot);
          ctx.lineTo(sx, top);
          ctx.strokeStyle = '#fbdfa0';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(sx - 10, top);
          ctx.lineTo(sx + 10, top);
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#a1e3de';
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(sx - 6, bot);
          ctx.lineTo(sx + 6, bot);
          ctx.strokeStyle = '#f6d199';
          ctx.stroke();
          const label = (depth * 100).toFixed(depth < 0.1 ? 1 : 0).replace('.', ',') + ' см';
          ctx.font = 'bold 12px Arial';
          const len = ctx.measureText(label).width + 8;
          const lx = Math.max(3, Math.min(w - len - 3, sx - len - 11)),
            ly = Math.max(38, Math.min(h - 22, top - 8));
          ctx.fillStyle = '#283731e6';
          ctx.fillRect(lx, ly, len, 18);
          ctx.fillStyle = '#ffe4a1';
          ctx.fillText(label, lx + 4, ly + 13);
        }
      }
    }
    if (inspection) {
      const pair = inspection === 'front' ? [0, 1] : [2, 3];
      const guide = (a: Point, b: Point, dash: boolean) => {
        const aa = cameraPoint(a),
          bb = cameraPoint(b);
        if (Math.min(aa.d, bb.d) < 0.35) return;
        ctx.beginPath();
        ctx.moveTo(w / 2 + (f * aa.x) / aa.d, horizon + (f * aa.y) / aa.d);
        ctx.lineTo(w / 2 + (f * bb.x) / bb.d, horizon + (f * bb.y) / bb.d);
        ctx.setLineDash(dash ? [5, 4] : []);
        ctx.lineWidth = 3.3;
        ctx.strokeStyle = '#283731b0';
        ctx.stroke();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = dash ? '#a1e3de' : '#ffe4a1';
        ctx.stroke();
        ctx.setLineDash([]);
      };
      const wheel = car.wheels[pair[0]];
      guide(
        точкаКузова(car, wheel.ahead, 0.78 - p.cgHeight, -p.width * 0.48),
        точкаКузова(car, wheel.ahead, 0.78 - p.cgHeight, p.width * 0.48),
        true,
      );
      for (const i of pair) {
        const { hub, axle } = wheelFrame(car, car.wheels[i]);
        const pt = (s: number) => world(hub.x + axle.x * s, hub.y + axle.y * s, hub.z + axle.z * s);
        guide(pt(-0.19), pt(0.19), false);
      }
    }
    ctx.restore();
  }
}
