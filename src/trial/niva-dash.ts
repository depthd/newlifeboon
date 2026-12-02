import type { Point } from './view-car.ts';

import { apronX, wheel, windshield, type CabinCamera } from './niva-layout.ts';

type Face = { points: Point[]; lit: string; shade: string };
export type CameraPoint = { x: number; y: number; d: number };
export const instrumentX = apronX + 0.004;
export const dialY = wheel.y + 0.05;
export const displayY = dialY + 0.018;
// Niva Legend analogue cluster. Positive angles sweep clockwise on the dial.
// Both the printed marks and the live needles use this calibration.
export const dialAngle = (value: number, max: number) =>
  ((150 + 240 * Math.max(0, Math.min(1, value / max))) * Math.PI) / 180;
export const gauges = {
  rpm: { z: wheel.z - 0.103, max: 6.5, step: 0.5, numbers: [0, 2, 4, 6] },
  speed: { z: wheel.z + 0.103, max: 180, step: 10, numbers: [0, 60, 120, 180] },
};
const surfaces: Face[] = [];
const p = (x: number, y: number, z: number) => ({ x, y, z });
const face = (points: Point[], lit: string, shade = lit) => surfaces.push({ points, lit, shade });
function strip(a: Point[], b: Point[], lit: string, shade = lit) {
  face([...a, ...b.slice().reverse()], lit, shade);
}
const { lower, upper, halfWidth } = windshield;
const across = (x: number, y: number, half: number) => [p(x, y, -half), p(x, y, half)];
const front = (x: number, y: number, low: number, l: number, r: number, lit: string, shade = lit) =>
  face([p(x, y, l), p(x, y, r), p(x, low, r), p(x, low, l)], lit, shade);

// Footwells close the shell below the instrument panel on narrow screens.
strip(across(-1.25, -0.46, 0.765), across(0.61, -0.46, 0.765), '#303637', '#202528');
strip(across(0.61, -0.46, 0.765), across(0.575, -0.1, 0.737), '#22292b', '#373b3a');
for (const side of [-1, 1]) {
  const z = side * 0.104;
  face(
    [p(-0.49, -0.14, z), p(0.55, -0.11, z), p(0.61, -0.46, z * 1.64), p(-0.49, -0.46, z * 1.64)],
    '#343a3b',
    '#252a2d',
  );
}
strip(across(-0.49, -0.14, 0.104), across(0.55, -0.11, 0.104), '#3a4040', '#34393a');
for (const [x, z, height] of [
  [0.24, 0.005, 0.083],
  [0.09, 0.06, 0.005],
]) {
  for (let k = 0; k < 4; k++) {
    const bottom = -0.117 + k * 0.009,
      half = 0.039 - k * 0.007;
    const ring = Array.from({ length: 14 }, (_, j) => {
      const a = (2 * Math.PI * j) / 14;
      return p(x + Math.cos(a) * half, bottom, z + Math.sin(a) * half);
    });
    face(ring, k % 2 ? '#373e3e' : '#1f2628');
  }
  face(
    [
      p(x, -0.085, z - 0.006),
      p(x, -0.085, z + 0.006),
      p(x - 0.025, height, z + 0.006),
      p(x - 0.025, height, z - 0.006),
    ],
    '#808681',
    '#424c4d',
  );
  face(
    Array.from({ length: 16 }, (_, j) => {
      const a = (2 * Math.PI * j) / 16;
      return p(x - 0.026, height + 0.024 * Math.sin(a), z + 0.022 * Math.cos(a));
    }),
    '#51595a',
    '#22282a',
  );
}
// Hood and scuttle meet at the verified lower windshield seam. Two subtle
// pressed ribs, parked blades and the seal distinguish paint from dash vinyl.
strip(across(1.632, 0.24, 0.8064), across(lower.x, lower.y, halfWidth), '#9aa480', '#707c60');
for (const side of [-1, 1]) {
  const s = (x: number, y: number, z: number) => p(x, y, z * side);
  face(
    [s(0.85, 0.327, 0.61), s(1.57, 0.253, 0.57), s(1.54, 0.257, 0.548), s(0.85, 0.328, 0.595)],
    '#9da78b',
    '#819071',
  );
  face(
    [s(0.88, 0.345, 0.57), s(0.88, 0.348, 0.09), s(0.865, 0.352, 0.085), s(0.862, 0.347, 0.57)],
    '#393f3e',
    '#1c2221',
  );
  face([s(0.81, 0.344, 0.41), s(0.87, 0.349, 0.22), s(0.876, 0.351, 0.23), s(0.82, 0.346, 0.43)], '#353a38');
}
strip(across(upper.x, upper.y, halfWidth), across(-1.35, 0.92, 0.79), '#898984', '#656763');
strip(across(upper.x, upper.y, halfWidth), across(0.351, 0.912, 0.789), '#444b49', '#363c3b');
strip(across(0.351, 0.912, 0.789), across(0.287, 0.911, 0.795), '#7d817a', '#656963');
for (const side of [-1, 1]) {
  const s = (x: number, y: number, z: number) => p(x, y, z * side);
  face(
    [s(lower.x, lower.y, halfWidth), s(-1.25, 0.31, 0.81), s(-1.25, -0.65, 0.76), s(0.81, -0.64, 0.76)],
    '#444b4c',
    '#23292b',
  );
  face(
    [s(0.8, 0.335, 0.805), s(-1.25, 0.32, 0.8), s(-1.25, 0.278, 0.755), s(0.76, 0.282, 0.747)],
    '#626665',
    '#393e3d',
  );
  face(
    [s(0.77, 0.282, 0.747), s(-1.25, 0.278, 0.755), s(-1.25, 0.241, 0.75), s(0.74, 0.246, 0.74)],
    '#353b3b',
    '#1c2123',
  );
  face(
    [s(0.26, 0.21, 0.747), s(0.12, 0.21, 0.747), s(0.08, 0.174, 0.746), s(0.26, 0.174, 0.746)],
    '#232829',
    '#555a56',
  );
  face(
    [s(0.15, 0.16, 0.748), s(0.07, 0.16, 0.748), s(-0.09, -0.015, 0.71), s(-0.04, -0.015, 0.71)],
    '#656967',
    '#343938',
  );
  // The A-post has depth. Its cabin-facing and side-facing flats remain
  // visible at different angles from the off-centre left-hand seat.
  const pillar = [
    [s(lower.x, lower.y, halfWidth), s(upper.x, upper.y, halfWidth)],
    [s(0.784, 0.341, 0.726), s(0.367, 0.919, 0.73)],
    [s(0.719, 0.341, 0.746), s(0.309, 0.916, 0.753)],
    [s(0.707, 0.335, 0.797), s(0.295, 0.92, 0.799)],
  ];
  strip(pillar[0], pillar[1], '#454d4c', '#343b3c');
  strip(pillar[1], pillar[2], '#666c68', '#484f4f');
  strip(pillar[2], pillar[3], '#4a5151', '#343b3c');
  strip(pillar[0], [s(0.799, 0.333, 0.797), s(0.38, 0.927, 0.797)], '#1c2526');
}
strip(across(lower.x, lower.y, halfWidth), across(0.78, 0.342, 0.795), '#262c2b', '#151a1a');
// A continuous wraparound pad, rolled leading edge and vertical apron.
const dashboardStart = surfaces.length;
const dash = [
  across(0.78, 0.342, 0.795),
  across(0.744, 0.404, 0.78),
  across(0.677, 0.424, 0.765),
  across(apronX + 0.032, 0.422, 0.75),
  across(apronX + 0.007, 0.407, 0.74),
  across(apronX, 0.375, 0.737),
  across(apronX, -0.24, 0.737),
];
const colors = [
  ['#515857', '#606766'],
  ['#68706e', '#606765'],
  ['#646a68', '#555c5b'],
  ['#626866', '#484f4e'],
  ['#4d5352', '#393f3e'],
  ['#353c3d', '#23292b'],
];
for (let i = 0; i < colors.length; i++) strip(dash[i], dash[i + 1], colors[i][0], colors[i][1]);
front(apronX - 0.004, 0.319, 0.075, 0.226, 0.648, '#32393b', '#2d3334');
front(apronX - 0.008, 0.256, 0.215, 0.382, 0.495, '#131819', '#414746');

// The centre stack stands proud of the passenger shelf and meets the pad
// along a sloping cap. The stepped reveal around the vents catches daylight.
const fascia = apronX - 0.016;
strip(
  [p(fascia + 0.14, 0.398, -0.101), p(fascia + 0.14, 0.398, 0.224)],
  [p(fascia, 0.486, -0.092), p(fascia, 0.486, 0.217)],
  '#757a75',
  '#515858',
);
for (const [outer, inner] of [
  [-0.101, -0.092],
  [0.224, 0.217],
])
  face(
    [p(fascia + 0.14, 0.398, outer), p(fascia, 0.486, inner), p(fascia, 0.1, inner), p(apronX + 0.017, 0.13, outer)],
    '#32393a',
  );
front(fascia, 0.486, 0.1, -0.092, 0.217, '#505758', '#272d2e');
front(fascia - 0.002, 0.47, 0.357, -0.081, 0.206, '#202628', '#434a49');
for (const [l, r] of [
  [-0.071, 0.055],
  [0.069, 0.197],
]) {
  front(fascia - 0.003, 0.458, 0.368, l, r, '#131819');
  for (let i = 0; i < 5; i++)
    front(fascia - 0.004, 0.447 - i * 0.016, 0.442 - i * 0.016, l + 0.004, r - 0.004, '#7f8581', '#4d5453');
  front(fascia - 0.005, 0.42, 0.411, l + 0.047, r - 0.037, '#999e95');
}
front(fascia - 0.005, 0.339, 0.302, -0.071, 0.196, '#1c2021');
for (let i = 0; i < 6; i++)
  front(fascia - 0.006, 0.332, 0.308, -0.065 + 0.044 * i, -0.028 + 0.044 * i, i === 3 ? '#855345' : '#424948');
for (const z of [-0.03, 0.062, 0.154]) {
  for (const [r, lit, shade] of [
    [0.035, '#888c85', '#333a39'],
    [0.028, '#424749', '#25292a'],
  ] as const) {
    face(
      Array.from({ length: 20 }, (_, i) =>
        p(fascia - 0.01, 0.25 + Math.sin((i * Math.PI) / 10) * r, z + Math.cos((i * Math.PI) / 10) * r),
      ),
      lit,
      shade,
    );
  }
  front(fascia - 0.011, 0.274, 0.264, z - 0.002, z + 0.002, '#d7d4be');
}
front(apronX - 0.004, 0.369, 0.247, -0.701, -0.586, '#202729', '#3c4445');
for (let i = 0; i < 5; i++)
  front(apronX - 0.007, 0.356 - i * 0.022, 0.35 - i * 0.022, -0.694, -0.593, '#707877', '#454d4e');
front(fascia - 0.005, 0.174, 0.109, -0.071, 0.195, '#24292c', '#343c3d');
front(fascia - 0.006, 0.16, 0.13, -0.018, 0.137, '#434c49');
for (const [l, r] of [
  [-0.65, -0.5],
  [0.29, 0.57],
]) {
  face([p(0.732, 0.407, l), p(0.732, 0.407, r), p(0.713, 0.416, r), p(0.713, 0.416, l)], '#313b3d');
}

// The instrument hood is one closed arch rooted in the pad, with a brow
// projecting towards the driver and a recessed, darker lens.
const arch = (x: number, low: number, heights: number[], half: number) => {
  const points = heights.map((y, i) => p(x, y, wheel.z + half * ((2 * i) / (heights.length - 1) - 1)));
  return [p(x, low, wheel.z - half), ...points, p(x, low, wheel.z + half)];
};
const crown = [-0.077, 0.015, 0.053, 0.077, 0.089, 0.077, 0.053, 0.015, -0.077].map((height) => dialY + height);
const rear = arch(
  apronX + 0.115,
  0.345,
  crown.map((y) => 0.345 + (y - 0.345) * 0.45),
  0.228,
);
const brow = arch(apronX - 0.023, 0.36, crown, 0.232);
const lens = arch(
  instrumentX,
  0.365,
  crown.map((y) => y - 0.014),
  0.219,
);
for (let i = 0; i < brow.length - 1; i++) {
  strip([rear[i], rear[i + 1]], [brow[i], brow[i + 1]], '#626968', '#373d3f');
}
face(brow, '#333a3c', '#222729');
face(lens, '#292f32', '#171d20');
for (let i = 0; i < brow.length - 1; i++) strip([brow[i], brow[i + 1]], [lens[i], lens[i + 1]], '#474e4e', '#121719');
for (const gauge of Object.values(gauges)) {
  const z = gauge.z;
  const at = (a: number, r: number) => p(instrumentX - 0.002, dialY + r * Math.sin(a), z + r * Math.cos(a));
  for (const [r, lit, shade] of [
    [0.067, '#858983', '#282e30'],
    [0.063, '#383f42', '#1c2225'],
  ] as const)
    face(
      Array.from({ length: 40 }, (_, i) => at((i * Math.PI) / 20, r)),
      lit,
      shade,
    );
  for (let value = 0; value < gauge.max; value += gauge.step) {
    const start = -dialAngle(value, gauge.max);
    const end = -dialAngle(value + gauge.step, gauge.max);
    face(
      [at(start, 0.057), at(end, 0.057), at(end, 0.054), at(start, 0.054)],
      gauge === gauges.rpm && value >= 6 ? '#b54b3a' : '#cb8b4e',
    );
  }
  for (let value = 0; value <= gauge.max; value += gauge.step) {
    const a = -dialAngle(value, gauge.max);
    const r = (value / gauge.step) % 2 === 0 ? 0.047 : 0.052;
    face([at(a - 0.014, r), at(a - 0.014, 0.06), at(a + 0.014, 0.06), at(a + 0.014, r)], '#e1e3d8');
  }
}
front(instrumentX - 0.002, displayY + 0.043, displayY - 0.048, wheel.z - 0.054, wheel.z + 0.054, '#21282a', '#293133');

export const dashboardFaces: readonly Face[] = surfaces.slice(dashboardStart);

// Only the large moulded pieces receive grain. The tile and its composited
// surfaces are reused while the eye is still.
function vinylGrain() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 32;
  const c = tile.getContext('2d')!;
  let seed = 93;
  for (let i = 0; i < 280; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    c.fillStyle = i % 2 ? 'rgba(255,255,255,.022)' : 'rgba(0,0,0,.031)';
    c.fillRect(seed % 32, (seed >>> 16) % 32, 1, 1);
  }
  return c.createPattern(tile, 'repeat')!;
}

export class CabinShell {
  private readonly grain = vinylGrain();
  private layer = document.createElement('canvas');
  private lastLook = NaN;
  private lastScale = 0;

  draw(ctx: CanvasRenderingContext2D, camera: CabinCamera, w: number, h: number, look: number) {
    const { f, cx, cy, project } = camera;
    const scale = ctx.getTransform().a;
    const px = Math.round(w * scale),
      py = Math.round(h * scale);
    if (
      this.lastScale !== scale ||
      this.layer.width !== px ||
      this.layer.height !== py ||
      Math.abs(this.lastLook - look) > 0.00025 ||
      !Number.isFinite(this.lastLook)
    ) {
      if (this.layer.width !== px || this.layer.height !== py) {
        this.layer.width = px;
        this.layer.height = py;
      }
      this.lastLook = look;
      this.lastScale = scale;
      const c = this.layer.getContext('2d')!;
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, w, h);
      for (const surface of surfaces) {
        const points = surface.points.map(project);
        c.beginPath();
        let top = Infinity,
          bottom = -Infinity,
          count = 0;
        const vertex = (v: CameraPoint) => {
          const x = cx + (f * v.x) / v.d,
            y = cy + (f * v.y) / v.d;
          if (count++ === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
          top = Math.min(y, top);
          bottom = Math.max(y, bottom);
        };
        for (let i = 0; i < points.length; i++) {
          const a = points[i],
            b = points[(i + 1) % points.length];
          if (a.d >= 0.06) vertex(a);
          if (a.d >= 0.06 !== b.d >= 0.06) {
            const t = (0.06 - a.d) / (b.d - a.d);
            vertex({ d: 0.06, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
          }
        }
        if (count < 3 || top > h || bottom < 0) continue;
        c.closePath();
        if (surface.lit !== surface.shade && bottom - top > 0.5) {
          const gradient = c.createLinearGradient(0, top, 0, bottom);
          gradient.addColorStop(0, surface.lit);
          gradient.addColorStop(1, surface.shade);
          c.fillStyle = gradient;
        } else c.fillStyle = surface.lit;
        c.fill();
        c.lineWidth = 0.55;
        c.strokeStyle = c.fillStyle;
        c.stroke();
        if (
          surface.lit !== surface.shade &&
          bottom - top > 12 &&
          surface.points.length === 4 &&
          surface.points[0].x <= 0.78
        ) {
          c.fillStyle = this.grain;
          c.fill();
        }
      }
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ecebdf';
      for (const { z, max, numbers } of Object.values(gauges)) {
        for (const value of numbers) {
          const a = dialAngle(value, max);
          const v = project(p(instrumentX - 0.003, dialY - 0.036 * Math.sin(a), z + 0.036 * Math.cos(a)));
          if (v.d <= 0.06) continue;
          c.font = `600 ${Math.max(6, Math.min(12, (f / v.d) * 0.016))}px sans-serif`;
          c.fillText(String(value), cx + (f * v.x) / v.d, cy + (f * v.y) / v.d);
        }
      }
    }
    ctx.drawImage(this.layer, 0, 0, w, h);
  }
}
