import * as T from 'three';
import { wheelArch } from './arches.ts';
import { LOGAN } from '../passport.ts';
import { Assembly, Skin, P, V, section, steps, lerp, printTexture, type Finish } from './kit.ts';

const L = LOGAN.length,
  axles = [LOGAN.свесПеред, LOGAN.свесПеред + LOGAN.wheelbase];
const radius = LOGAN.wheelFront.radius,
  opening = radius + 0.058;
const sill = 0.215;
const belt = (t: number) =>
  section(t, [
    [0, 0.716],
    [0.28, 0.784],
    [1.18, 0.927],
    [2.28, 0.949],
    [3.32, 0.987],
    [3.75, 0.97],
    [L, 0.9],
  ]);
const half = (t: number) =>
  section(t, [
    [0, 0.755],
    [0.25, 0.84],
    [0.75, 0.865],
    [1.4, 0.85],
    [2.28, 0.848],
    [3.48, 0.866],
    [4.12, 0.84],
    [L, 0.772],
  ]);
const roofline = (t: number) =>
  section(t, [
    [1.18, belt(1.18)],
    [1.85, 1.455],
    [1.96, 1.483],
    [2.37, 1.495],
    [2.84, 1.48],
    [2.98, 1.448],
    [3.6, belt(3.6)],
  ]);
const roofWidth = (t: number) =>
  section(t, [
    [1.18, half(1.18) - 0.04],
    [1.85, 0.669],
    [2.5, 0.658],
    [2.98, 0.681],
    [3.6, half(3.6) - 0.04],
  ]);
const sweep = (t: number) =>
  section(t, [
    [0, 0.13],
    [0.4, 0],
    [L - 0.36, 0],
    [L, -0.12],
  ]);
function wall(t: number, h: number, side: number, inset = 0) {
  const w = section(h / belt(t), [
    [0, -0.045],
    [0.24, -0.034],
    [0.33, -0.011],
    [0.47, -0.022],
    [0.75, 0],
    [0.85, -0.006],
    [1, -0.04],
  ]);
  return P(t + sweep(t), h, side * (half(t) + w - inset));
}
function windowPoint(t: number, v: number, side: number) {
  return wall(t, belt(t), side).lerp(P(t, roofline(t), side * roofWidth(t)), v);
}
function crown(t: number, u: number) {
  return P(t + sweep(t) * u * u, belt(t) + 0.028 * (1 - u * u), (half(t) - 0.04) * u);
}
function canopy(t: number, u: number) {
  const crownHeight = 0.022 + 0.006 * Math.min(1, Math.abs(t - 2.4));
  return P(t, roofline(t) + crownHeight * (1 - u * u), roofWidth(t) * u);
}
const doorEnds = (v: number) => [
  lerp(1.37, 1.33, v),
  lerp(2.24, 2.29, v),
  section(v, [
    [0, 2.98],
    [0.22, 3.045],
    [0.58, 3.15],
    [1, 3.255],
  ]),
];
const heights = [0, 0.12, 0.24, 0.52, 0.67, 0.77, 0.82, 1];
const unit = [0, 1];
const stations = [
  ...new Set([
    0,
    0.27,
    0.46,
    1.18,
    1.28,
    1.85,
    2.28,
    2.98,
    3.6,
    3.89,
    L,
    ...axles.flatMap((a) => [
      a - opening - 0.024,
      a + opening + 0.024,
      ...steps(0, Math.PI, 28).map((theta) => a + Math.cos(theta) * opening),
    ]),
  ]),
].sort((a, b) => a - b);

function rimLine(g: Skin, points: T.Vector3[], r: number, mat: T.Material) {
  for (let i = 1; i < points.length; i++) g.rod(points[i - 1], points[i], r, mat, 6);
}
function door(a: Assembly, root: T.Group, m: Finish, s: number, rear: boolean) {
  const i = Number(rear),
    side = s < 0 ? 'L' : 'R',
    id = (rear ? 'R' : 'F') + side;
  const label = (rear ? 'Задняя' : 'Передняя') + (s < 0 ? ' левая' : ' правая') + ' дверь';
  const pivot = wall(doorEnds(1)[i], 0.75, s, 0.023);
  const g = a.panel(root, 'door.' + id, label, pivot);
  // One ruled surface generates the skin, inner card and four closing returns.
  function skin(u: number, v: number, inset = 0) {
    const ends = doorEnds(v),
      t = lerp(ends[i] + 0.004, ends[i + 1] - 0.004, u);
    return wall(t, lerp(0.289, belt(t), v), s, inset);
  }
  g.grid([0, 0.18, 0.55, 0.88, 1], heights, (u, v) => skin(u, v), m.paint);
  g.grid(unit, heights, (u, v) => skin(u, v, 0.065), m.trim);
  for (const u of unit) g.grid([0, 0.065], heights, (d, v) => skin(u, v, d), m.paint);
  for (const v of unit) g.grid(unit, [0, 0.065], (u, d) => skin(u, v, d), m.paint);
  const lo = doorEnds(1)[i],
    hi = doorEnds(1)[i + 1];
  const ts = [lo + 0.004, ...stations.filter((t) => t > lo + 0.004 && t < hi - 0.004), hi - 0.004];
  // Window frames follow the roof rake. The permanent pillars sit inside the reveal.
  g.grid(ts, [0, 0.06, 0.925, 1], (t, v) => windowPoint(t, v, s), m.glass);
  g.grid(ts, [0, 0.052], (t, v) => windowPoint(t, v, s).add(V(0, 0, s * 0.003)), m.seal);
  g.grid(ts, [0.925, 1], (t, v) => windowPoint(t, v, s).add(V(0, 0, s * 0.003)), m.paint);
  for (const t of [lo + 0.016, hi - 0.019]) {
    g.grid([t - 0.012, t + 0.012], unit, (k, v) => windowPoint(k, v, s).add(V(0, 0, s * 0.003)), m.seal);
  }
  for (const u of unit)
    rimLine(
      g,
      heights.map((v) => skin(u, v, -0.002)),
      0.0038,
      m.seal,
    );
  rimLine(
    g,
    [0, 0.25, 0.6, 1].map((u) => skin(u, 0, -0.002)),
    0.0036,
    m.seal,
  );
  const handle = skin(0.84, 0.8);
  g.box(handle, V(0.115, 0.033, 0.036), m.seal, 0.014);
  const c = skin(0.56, 0.54, 0.073);
  const insert = new T.MeshPhongMaterial({
    name: 'door pinstripes',
    map: m.fabric.map!.clone(),
    side: T.DoubleSide,
  });
  insert.map!.repeat.set(7, 2);
  insert.map!.needsUpdate = true;
  g.grid([0.08, 0.88], [0.48, 0.84], (u, v) => skin(u, v, 0.069), insert);
  g.box(c, V(0.34, 0.055, 0.077), m.trim, 0.018);
  g.box(skin(0.22, 0.72, 0.083), V(0.1, 0.027, 0.02), m.bezel);
  if (rear) {
    const crank = skin(0.21, 0.49, 0.079);
    const tip = crank.clone().add(V(-0.048, -0.034, -s * 0.014));
    g.rod(crank, tip, 0.01, m.trim);
    g.rod(tip, tip.clone().add(V(0, 0, -s * 0.027)), 0.014, m.trim);
  } else {
    const foot = windowPoint(1.48, 0.15, s);
    g.rod(foot, foot.clone().add(V(-0.025, 0.014, 0.078 * s)), 0.022, m.seal);
    const mirror = foot.clone().add(V(-0.044, 0.045, 0.132 * s));
    g.box(mirror, V(0.117, 0.097, 0.171), m.trim, 0.034);
    g.box(mirror.clone().add(V(-0.055, 0, 0)), V(0.008, 0.066, 0.132), m.mirror, 0.004);
  }
  g.finish();
}

export function body(root: T.Group, a: Assembly, m: Finish) {
  const shell = new Skin(root);
  // Keep the floor and rear bulkhead out of the volume occupied by the wheel tubs.
  const frontHeel = axles[0] + opening + 0.024,
    rearHeel = axles[1] - opening - 0.024;
  for (const [start, end, width] of [
    [0.97, frontHeel, 0.95],
    [frontHeel, rearHeel, 1.48],
    [rearHeel, 3.57, 0.95],
  ])
    shell.box(P((start + end) / 2, 0.259), V(end - start, 0.075, width), m.iron, 0.024);
  shell.box(P(1.28, 0.62), V(0.072, 0.61, 1.48), m.trim);
  shell.box(P(3.282, 0.558), V(0.077, 0.468, 0.95), m.trim, 0.018, 0.13);
  shell.box(P(3.32, 0.849), V(0.077, 0.122, 1.44), m.trim, 0.018, 0.13);
  shell.box(P(3.46, 0.939), V(0.37, 0.044, 1.44), m.trim);
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'L' : 'R';
    door(a, root, m, s, false);
    door(a, root, m, s, true);
    const fender = a.panel(root, 'fender.F' + side, 'Переднее крыло ' + side, P(1.18, 0.8, 0.79 * s));
    for (const front of [true, false]) {
      const doorEdge = (v: number) => doorEnds(v)[front ? 0 : 2];
      const jamb = [...new Set([...heights, 0.22, 0.58])]
        .map((v) => [doorEdge(v), v])
        .sort((a, b) => a[0] - b[0]);
      const limit = (t: number) => lerp(0.289, belt(t), section(t, jamb));
      const start = front ? 0 : jamb[0][0],
        end = front ? jamb[jamb.length - 1][0] : L;
      const cuts = [
        ...jamb.map(([t]) => t),
        ...steps(start, end, 30),
        0.25,
        0.28,
        0.4,
        0.75,
        1.18,
        3.32,
        3.48,
        3.75,
        L - 0.36,
        4.12,
      ].filter((t) => t >= start && t <= end);
      const surface = wheelArch(front ? fender : shell, shell, m, {
        side: s,
        front,
        axle: axles[front ? 0 : 1],
        radius,
        opening,
        sill,
        stations: cuts,
        cap: limit,
        belt,
        jamb: doorEdge,
        wall,
      });
      if (!front && s === 1)
        rimLine(
          shell,
          steps(0, 2 * Math.PI, 30).map((phi) =>
            surface(3.84 + 0.077 * Math.cos(phi), 0.8 + 0.073 * Math.sin(phi)).add(V(0, 0, s * 0.002)),
          ),
          0.0025,
          m.seal,
        );
    }
    fender.finish();
    shell.grid([1.37, 1.93, 2.24, 2.7, 2.98], [sill, 0.242, 0.287], (t, h) => wall(t, h, s), m.paint);
    shell.box(P(2.15, 0.282, 0.746 * s), V(1.76, 0.047, 0.12), m.trim);
    rimLine(
      shell,
      [1.19, 1.48, 1.85, 1.96, 2.37, 2.84, 2.98, 3.3, 3.59].map((t) =>
        windowPoint(t, 1, s).add(V(0, -0.03, -s * 0.033)),
      ),
      0.018,
      m.liner,
    );
    for (const [t0, t1] of [
      [1.18, 1.33],
      [2.267, 2.31],
      [3.255, 3.6],
    ]) {
      shell.grid([t0, t1], unit, (t, v) => windowPoint(t, v, s), m.paint);
      shell.grid([t0, t1], unit, (t, v) => windowPoint(t, v, s).add(V(0, 0, -s * 0.021)), m.trim);
    }
    shell.grid([2.267, 2.31], heights, (t, v) => wall(t, lerp(0.275, belt(t), v), s, 0.029), m.paint);
    shell.box(P(2.28, 0.6, 0.744 * s), V(0.047, 0.69, 0.067), m.trim, 0.012);
    const beltLoop = windowPoint(2.287, 0.61, s).add(V(0, 0, -s * 0.038));
    shell.grid(
      [-0.016, 0.016],
      [0, 1],
      (w, v) =>
        beltLoop
          .clone()
          .lerp(P(2.3, 0.376, s * 0.718), v)
          .add(V(w, 0, 0)),
      m.trim,
    );
  }
  for (const [front, start, end] of [
    [true, 0, 1.18],
    [false, 3.6, L],
  ] as const) {
    const lid = a.panel(
      root,
      front ? 'hood' : 'trunk',
      front ? 'Капот' : 'Крышка багажника',
      P(front ? end : start, belt(front ? end : start)),
    );
    const ts = steps(start, end, 10);
    lid.grid(ts, steps(-0.82, 0.82, 12), crown, m.paint);
    lid.grid(ts, steps(-0.82, 0.82, 6), (t, u) => crown(t, u).add(V(0, -0.019, 0)), m.trim);
    for (const s of [-1, 1]) {
      shell.grid(ts, [0.824, 0.91, 1], (t, u) => crown(t, u * s), m.paint);
      lid.grid(ts, [0, -0.019], (t, d) => crown(t, s * 0.82).add(V(0, d, 0)), m.paint);
    }
    shell.box(P((start + end) / 2, 0.41), V(end - start - 0.34, 0.06, 0.95), m.iron);
    const bumper = a.panel(
      root,
      front ? 'nose' : 'tail',
      front ? 'Передняя панель и бампер' : 'Задняя панель и бампер',
      P(front ? 0.2 : L - 0.2, 0.48),
    );
    const t = front ? 0 : L,
      face = (u: number, v: number, d = 0) => {
        const h = lerp(sill, belt(t), v) + 0.028 * (1 - u * u) * v;
        const returnDepth = section(v, [
          [0, 0.078],
          [0.1, 0.035],
          [0.28, 0],
          [0.4, 0.003],
          [0.46, 0.035],
          [0.52, 0.045],
          [0.58, 0.027],
          [0.81, 0.018],
          [0.94, 0.008],
          [1, 0],
        ]);
        return P(t + sweep(t) * u * u + (front ? 1 : -1) * (returnDepth - d), h, (half(t) - 0.04) * u);
      };
    const contour = [0, 0.1, 0.28, 0.4, 0.46, 0.52, 0.58, 0.81, 0.94, 1];
    // The rear lid includes its number-plate recess all the way down to the slam panel.
    if (front) bumper.grid(steps(-1, 1, 24), contour, (u, v) => face(u, v), m.paint);
    else {
      bumper.grid(
        steps(-1, 1, 24),
        contour.filter((v) => v <= 0.46),
        (u, v) => face(u, v),
        m.paint,
      );
      for (const s of [-1, 1]) {
        bumper.grid(
          steps(0.795, 1, 6),
          contour.filter((v) => v >= 0.46),
          (u, v) => face(s * u, v),
          m.paint,
        );
        rimLine(
          lid,
          contour.filter((v) => v >= 0.46).map((v) => face(s * 0.79, v, 0.003)),
          0.004,
          m.seal,
        );
      }
      lid.grid(
        steps(-0.79, 0.79, 24),
        contour.filter((v) => v >= 0.46),
        (u, v) => face(u, v),
        m.paint,
      );
      rimLine(
        lid,
        steps(-0.79, 0.79, 18).map((u) => face(u, 0.465, 0.004)),
        0.005,
        m.seal,
      );
    }
    for (const s of [-1, 1])
      bumper.grid(unit, contour, (u, v) => face(s, v).lerp(wall(t, lerp(sill, belt(t), v), s), u), m.paint);
    const band = (l: number, r: number, b: number, h: number, mat: T.Material, d: number, target = bumper) =>
      target.grid(
        steps(l, r, 16),
        [b, ...contour.filter((v) => v > b && v < h), h],
        (u, v) => face(u, v, d),
        mat,
      );
    if (front) {
      band(-0.81, 0.81, 0.13, 0.34, m.seal, 0.006);
      band(-0.788, 0.788, 0.204, 0.221, m.trim, 0.01);
      band(-0.55, 0.55, 0.625, 0.97, m.seal, 0.007);
      for (const v of [0.7, 0.8, 0.9]) band(-0.55, 0.55, v, v + 0.016, m.bezel, 0.011);
      for (const s of [-1, 1]) {
        band(0.56 * s, 0.982 * s, 0.623, 0.97, m.seal, 0.008);
        band(0.577 * s, 0.969 * s, 0.649, 0.944, m.silver, 0.013);
        for (const [center, span] of [
          [0.663, 0.077],
          [0.844, 0.075],
        ]) {
          bumper.grid(
            steps(0, 2 * Math.PI, 24),
            [0, 0.34, 0.72, 1],
            (phi, r) => {
              const u = center + span * r * Math.cos(phi),
                v = 0.797 + 0.131 * r * Math.sin(phi);
              return face(u * s, v, 0.016 + 0.018 * r * r);
            },
            m.silver,
          );
          const bulb = face(center * s, 0.797, 0.026);
          bumper.rod(bulb, bulb.clone().add(V(0.011, 0, 0)), 0.014, m.bright, 16);
        }
        for (let k = 0; k < 14; k++) {
          const u = 0.585 + k * 0.026;
          rimLine(
            bumper,
            [0.674, 0.792, 0.932].map((v) => face(s * u, v, 0.038)),
            0.0013,
            m.bezel,
          );
        }
        band(0.932 * s, 0.963 * s, 0.665, 0.927, m.amber, 0.016);
      }
    } else {
      band(-0.82, 0.82, 0.035, 0.16, m.trim, 0.006);
      band(-0.33, 0.33, 0.557, 0.79, m.bezel, 0.003, lid);
      band(-0.32, 0.32, 0.563, 0.775, m.trim, 0.006, lid);
      band(-0.107, 0.107, 0.8, 0.834, m.seal, 0.006, lid);
      for (const s of [-1, 1]) {
        band(0.804 * s, 0.988 * s, 0.425, 0.961, m.seal, 0.008);
        band(0.819 * s, 0.974 * s, 0.44, 0.944, m.red, 0.012);
        band(0.819 * s, 0.974 * s, 0.577, 0.647, m.bright, 0.015);
        bumper.grid(
          [L - 0.21, L - 0.04, L],
          [0, 0.32, 1],
          (t, v) =>
            wall(t, lerp(belt(t) - 0.043 - 0.24 * ((t - L + 0.21) / 0.21), belt(t) - 0.014, v), s, -0.004),
          m.red,
        );
      }
    }
    const number = printTexture(256, 60, (g) => {
      g.fillStyle = '#dedfd8';
      g.fillRect(0, 0, 256, 60);
      g.strokeStyle = '#36383c';
      g.lineWidth = 4;
      g.strokeRect(3, 3, 250, 54);
      g.fillStyle = '#292d32';
      g.font = 'bold 38px sans-serif';
      g.textAlign = 'center';
      g.fillText('В 042 ВВ  77', 128, 44);
    });
    const plate = new T.MeshLambertMaterial({ name: 'registration plate', map: number, side: T.DoubleSide });
    // A flat plate and plinth keep the lettering square across the curved pressing.
    const bottomV = front ? 0.36 : 0.579,
      topV = front ? 0.55 : 0.756,
      owner = front ? bumper : lid;
    const c = face(0, (bottomV + topV) / 2, 0.046);
    owner.box(c, V(0.024, 0.121, 0.476), m.trim, 0.007);
    owner.grid(
      [-0.226, 0.226],
      [-0.051, 0.051],
      (z, y) => c.clone().add(V(front ? 0.013 : -0.013, y, front ? -z : z)),
      plate,
    );
    lid.finish();
    bumper.finish();
  }
  // Liners and the bulkhead remain when a lid is lifted from its hinges.
  for (const s of [-1, 1]) {
    shell.box(P(3.88, 0.597, s * 0.594), V(0.62, 0.32, 0.073), m.trim, 0.031);
  }
  shell.box(P(0.81, 0.567), V(0.5, 0.26, 0.57), m.iron, 0.068);
  shell.box(P(0.84, 0.707), V(0.41, 0.058, 0.49), m.trim, 0.026);
  for (const z of [-0.155, -0.05, 0.055, 0.16])
    shell.box(P(0.84, 0.739, z), V(0.33, 0.012, 0.02), m.iron, 0.004);
  shell.box(P(0.9, 0.587, -0.427), V(0.219, 0.164, 0.16), m.seal, 0.014);
  const ridge = [1.18, 1.21, 1.82, 1.85, 1.96, 2.37, 2.84, 2.98, 3.02, 3.56, 3.6];
  for (let i = 1; i < ridge.length; i++) {
    const glass = i === 2 || i === 9;
    const us = steps(-0.945, 0.945, 14);
    shell.grid([ridge[i - 1], ridge[i]], us, canopy, glass ? m.glass : m.paint);
    for (const s of [-1, 1])
      shell.grid([ridge[i - 1], ridge[i]], [0.945, 0.967, 1], (t, u) => canopy(t, u * s), m.paint);
    if (!glass && ridge[i - 1] >= 1.85 && ridge[i] <= 2.98)
      shell.grid(
        [ridge[i - 1], ridge[i]],
        [-0.98, 0, 0.98],
        (t, u) => canopy(t, u).add(V(0, -0.022, 0)),
        m.liner,
      );
  }
  for (const s of [-1, 1]) {
    shell.rod(canopy(1.225, s * 0.19), canopy(1.24, s * 0.77), 0.006, m.trim);
    shell.rod(canopy(1.203, s * 0.09), canopy(1.225, s * 0.19), 0.006, m.trim);
  }
  shell.rod(canopy(2.76, 0), P(2.94, 1.79), 0.0035, m.trim, 6);
  shell.finish();
}
