import { MathUtils, type Vector3 } from 'three';
import { Skin, lerp, section, steps, type Finish } from './kit.ts';

type Wall = (station: number, height: number, side: number) => Vector3;
type Profile = [number, number][];

interface ArchSection {
  side: number;
  front: boolean;
  axle: number;
  radius: number;
  opening: number;
  sill: number;
  stations: number[];
  cap: (t: number) => number;
  belt: (t: number) => number;
  jamb: (v: number) => number;
  wall: Wall;
}

// Draw the lip and shoulder in side elevation. Corresponding corners form one
// face of the pressing. The circular tub and the jamb are its mounting datums.
export function wheelArch(panel: Skin, shell: Skin, m: Finish, sectionSpec: ArchSection) {
  const { side, front, axle, radius, opening, sill, stations, cap, belt, jamb, wall } = sectionSpec;
  const lip: Profile = [
    [0, 0.68],
    [0.173, 0.68],
    [0.318, 0.562],
    [0.39, 0.423],
    [0.414, sill],
  ];
  const shoulder: Profile = front
    ? [
        [0, 0.762],
        [0.218, 0.762],
        [0.385, 0.602],
        [0.47, 0.436],
        [0.502, sill],
      ]
    : [
        [0, 0.751],
        [0.211, 0.751],
        [0.351, 0.603],
        [0.436, 0.425],
        [0.467, sill],
      ];
  const innerFoot = opening + 0.024;
  const circle = [
    axle - innerFoot,
    ...steps(Math.PI, 0, 40).map((a) => axle + opening * Math.cos(a)),
    axle + innerFoot,
  ];
  const sorted = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  const knots = (profile: Profile) => profile.flatMap(([run]) => [axle - run, axle + run]);
  const ts = sorted([...stations, ...knots(shoulder)]);
  const arc = sorted([...circle, ...[...ts, ...knots(lip)].filter((t) => Math.abs(t - axle) < innerFoot)]);
  function bottom(t: number) {
    const d = Math.abs(t - axle);
    if (d < opening) return radius + Math.sqrt(opening * opening - d * d);
    return lerp(radius, sill, Math.min(1, (d - opening) / 0.024));
  }
  const foldHeight = (t: number) =>
    belt(t) * 0.855 + 0.065 * (1 - MathUtils.smoothstep(Math.abs(t - axle), 0.22, 0.54));
  function flank(t: number, h: number) {
    const waist = belt(t),
      p = wall(t, h, side);
    const v = MathUtils.clamp((h - 0.289) / (waist - 0.289), 0, 1);
    const toJamb = Math.abs(t - jamb(v));
    const toEnd = front ? t - ts[0] : ts[ts.length - 1] - t;
    const blend = MathUtils.smoothstep(toJamb, 0, 0.16) * MathUtils.smoothstep(toEnd, 0, 0.29);
    const fold = foldHeight(t);
    const upper = wall(t, waist, side).z,
      shoulderWidth = upper + side * 0.025;
    const plane =
      h >= fold
        ? lerp(shoulderWidth, upper, (h - fold) / (waist - fold))
        : shoulderWidth + side * (fold - h) * 0.015;
    return p.setZ(lerp(p.z, plane, blend));
  }
  const lipWidth = (t: number) => 0.865 - 0.012 * Math.abs(t - axle);
  const rim = (t: number) => wall(t, section(Math.abs(t - axle), lip), side).setZ(side * lipWidth(t));
  const hole = (t: number) => wall(t, bottom(t), side).setZ(side * (lipWidth(t) - 0.006));
  const crest = (t: number) => flank(t, section(Math.abs(t - axle), shoulder));
  const lipCuts = sorted([...arc, ...knots(lip)]);
  panel.grid(lipCuts, [0, 1], (t, v) => (v ? rim(t) : hole(t)), m.paint);
  for (const sign of [-1, 1]) {
    for (let j = 1; j < shoulder.length; j++) {
      const a = axle + sign * shoulder[j - 1][0],
        b = axle + sign * shoulder[j][0];
      const c = axle + sign * lip[j - 1][0],
        d = axle + sign * lip[j][0];
      const cuts = ts.filter((t) => t >= Math.min(a, b) && t <= Math.max(a, b));
      panel.grid(cuts, [0, 1], (t, v) => (v ? crest(t) : rim(lerp(c, d, (t - a) / (b - a)))), m.paint);
    }
  }
  // Continue the horizontal body line into the jamb on a shared row of vertices.
  for (const upper of [false, true]) {
    panel.grid(
      ts,
      steps(0, 1, 6),
      (t, v) => {
        const lower = section(Math.abs(t - axle), shoulder),
          ceiling = cap(t);
        const fold = MathUtils.clamp(foldHeight(t), lower, ceiling);
        return flank(t, upper ? lerp(fold, ceiling, v) : lerp(lower, fold, v));
      },
      m.paint,
    );
  }

  // The return sweeps upwards inboard of the visible opening for suspension jounce.
  const vault = (t: number) => bottom(t) + 0.11 * MathUtils.smoothstep(bottom(t), sill, 0.445);
  const tub = (t: number, width: number) => wall(t, vault(t), side).setZ(side * width);
  panel.grid(arc, [0, 1], (t, v) => (v ? tub(t, 0.797) : hole(t)), m.paint);
  shell.grid(arc, [0.478, 0.797], tub, m.iron);
  shell.grid(arc, [0, 1], (t, v) => wall(t, lerp(0.145, vault(t), v), side).setZ(side * 0.478), m.iron);
  if (front) {
    // The fixed inner wing closes the engine bay with the outer panel removed.
    const apron = sorted([...ts, ...arc]);
    const flange = (t: number) => {
      const p = wall(t, cap(t), side);
      p.z -= side * 0.08;
      return p;
    };
    shell.grid(
      apron,
      [0, 1],
      (t, v) => {
        const width = Math.min(0.797, Math.abs(wall(t, bottom(t), side).z) - 0.022);
        return v ? flange(t) : tub(t, width);
      },
      m.iron,
    );
    shell.grid(apron, [0, 1], (t, v) => (v ? wall(t, cap(t), side) : flange(t)), m.iron);
  }
  return flank;
}
