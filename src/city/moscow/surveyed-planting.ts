import * as THREE from 'three';
import { зерно } from '../plan.ts';
import type { CourtyardTree } from './courtyard.ts';
import { inside, type P } from './geometry.ts';
import type { SourcePlacement } from './minties-block.ts';
import { sourcePoint, surveyPavingAt } from './survey-paving.ts';
import type { Surfaces } from './scene-geometry.ts';
import { groundFacets } from './terrain.ts';

type MeasuredTree = CourtyardTree & { blockId: number; survey: NonNullable<CourtyardTree['survey']> };

// Evergreen boughs retain their needles. Pine's open bole and high crown are
// distinct from the low skirts of spruce and thuja recorded in the inventory.
function evergreen(pine: boolean, variant: number) {
  const rng = зерно(713 + variant * 239 + Number(pine));
  const positions: number[] = [],
    colors: number[] = [];
  const shades = ['#594c40', '#77644f', '#394e42', '#50684e', '#657b59', '#698264'].map((c) => new THREE.Color(c));
  type V = [number, number, number];
  function tri(a: V, b: V, c: V, shade: number) {
    positions.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) shades[shade].toArray(colors, colors.length);
  }
  const point = (angle: number, radius: number, height: number): V => [
    Math.cos(angle) * radius,
    height,
    Math.sin(angle) * radius,
  ];
  for (let i = 0; i < 7; i++) {
    const a = point((i * 6.283) / 7, 0.026, 0),
      b = point(((i + 1) * 6.283) / 7, 0.026, 0),
      top = point(0, 0, 0.98);
    tri(a, top, b, i % 2);
  }
  const tiers = pine ? 8 : 10;
  for (let j = 0; j < tiers; j++) {
    const u = j / (tiers - 1),
      h0 = pine ? 0.53 + u * 0.44 : 0.16 + u * 0.82;
    const spread = pine ? Math.sqrt(1 - u * 0.96) * (0.58 + 0.43 * Math.sin(u * 3.1)) : 1 - u * 0.94;
    const n = pine ? 5 : 8;
    for (let k = 0; k < n; k++) {
      const a = ((k + rng() * 0.32) * 6.283) / n + j * 2.4,
        r = spread * (0.43 + 0.07 * rng());
      const root = point(a, 0.014, h0),
        mid = point(a, r * (pine ? 0.6 : 0.47), h0 - (pine ? 0.075 : 0.03));
      const top = point(a, r * 0.69, h0 + (pine ? 0.055 : 0.023)),
        tip = point(a, r, h0 - (pine ? 0.015 : 0.09));
      if (pine) tri(root, point(a - 0.07, r * 0.62, h0 - 0.063), mid, 1);
      else {
        // A spruce whorl starts at the bole. A dark underside and overlapping
        // lateral sprays give each bough depth when seen from the driver's seat.
        const collar = point(a, 0, h0);
        const left = point(a - 0.48, r * 0.59, h0 - 0.052);
        const right = point(a + 0.48, r * 0.59, h0 - 0.052);
        const outerLeft = point(a - 0.31, r * 0.86, h0 - 0.08);
        const outerRight = point(a + 0.29, r * 0.90, h0 - 0.085);
        tri(collar, left, mid, 2);
        tri(collar, mid, right, 3);
        tri(left, top, mid, 3);
        tri(mid, top, right, 2);
        tri(left, outerLeft, top, 3);
        tri(outerLeft, tip, top, 4);
        tri(top, tip, outerRight, 3);
        tri(top, outerRight, right, 3);
        tri(right, tip, left, 2);
      }
      for (let b = 0; b < 3; b++) {
        const angle = a + (b - 1) * (pine ? 0.2 : 0.15);
        const x = point(angle - 0.12, r * 0.7, h0 - 0.036),
          z = point(angle + 0.12, r * 0.74, h0 - 0.04);
        const end = point(angle, r * (0.86 + rng() * 0.16), tip[1] + rng() * 0.024);
        tri(mid, x, end, 2 + ((b + k) % 3));
        tri(top, end, z, 3 + ((j + b) % 3));
        tri(mid, end, z, 2 + ((b + j) % 2));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function municipalUnderstory(trees: CourtyardTree[], placements: SourcePlacement[], surfaces: Surfaces) {
  const group = new THREE.Group(),
    placementById = new Map(placements.map((t) => [t.blockId, t]));
  const geometry = new Map<string, THREE.BufferGeometry>();
  const batches = new Map<string, { shape: THREE.BufferGeometry; matrices: THREE.Matrix4[] }>();
  function instance(shape: string, root: P, matrix: THREE.Matrix4) {
    // A block can contain hundreds of conifers. Cull the unseen street cells
    // while sharing the branch geometry between all cells of the same kind.
    const key = `${shape}/${Math.floor(root.x / 96)}/${Math.floor(root.z / 96)}`;
    if (!batches.has(key)) batches.set(key, { shape: geometry.get(shape)!, matrices: [] });
    batches.get(key)!.matrices.push(matrix);
  }
  const ground = (p: P) => surfaces.ground(p.x, p.z);
  // The regional high-grass field blankets every uncovered ground triangle.
  // In a surveyed residential parcel the surface polygons form the lawn and
  // the measured trees supply local herbs and leaf litter. Mask only that
  // decorative field. A ground mask never enters wheel or foot collision.
  for (const placement of placements) {
    for (const cell of groundFacets(placement.clipPolygon)) {
      const corners = cell.map((p) => ({ ...p, y: ground(p) + 0.26 }));
      for (let i = 2; i < corners.length; i++)
        surfaces.extraCover?.(corners[0], corners[i - 1], corners[i], 'sidewalk');
    }
  }
  for (const entry of trees) {
    if (!entry.survey || !('blockId' in entry)) continue;
    const t = entry as MeasuredTree,
      s = t.survey,
      placement = placementById.get(t.blockId);
    if (!placement) continue;
    const rng = зерно(s.stemId),
      root = t.at;
    if (s.trunkOnly) {
      // A subsidiary stem can share its entire measured crown with a neighbour.
      // Show its bole beneath that crown once, at the surveyed stem position.
      if (!geometry.has('trunk')) {
        const g = new THREE.CylinderGeometry(0.35, 0.5, 1, 7).translate(0, 0.5, 0);
        const colors = new Float32Array(g.getAttribute('position').count * 3);
        const tint = new THREE.Color('#716550');
        for (let k = 0; k < colors.length; k += 3) tint.toArray(colors, k);
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geometry.set('trunk', g);
      }
      const diameter = s.trunkM || 0.12;
      const m = new THREE.Matrix4().makeScale(diameter, t.heightM * 0.68, diameter);
      m.setPosition(root.x, surfaces.sample(root.x, root.z, ground(root)).height, root.z);
      instance('trunk', root, m);
      continue;
    }
    if (s.model === 'сосна' || s.model === 'ель') {
      const v = s.stemId % 3,
        key = s.model + v;
      if (!geometry.has(key)) geometry.set(key, evergreen(s.model === 'сосна', v));
      const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -s.yaw);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(root.x, surfaces.sample(root.x, root.z, ground(root)).height, root.z),
        rotation,
        new THREE.Vector3(s.length, t.heightM, s.width),
      );
      // The inventory offset locates the centre of the crown polygon. It
      // does not measure a leaning trunk. Spruce keeps an upright leader.
      if (s.model === 'сосна') {
        m.elements[4] += s.dx / 0.75;
        m.elements[6] += s.dz / 0.75;
      }
      instance(key, root, m);
    }
    const soft = (p: P) => {
      const local = sourcePoint(placement, p);
      return (
        !surveyPavingAt(local.x, local.z) &&
        inside(p, placement.clipPolygon) &&
        surfaces.sample(p.x, p.z, ground(p)).material === 'grass'
      );
    };
    if (t.heightM > 5 && s.length > 3 && s.width > 2) {
      // Each drift belongs to the outer half of a surveyed crown. Bare shade
      // at a trunk gives way to occasional low, broad-leaf plants in the light.
      // Reject footways and parking before drawing even a single plant.
      const c = Math.cos(s.yaw),
        n = Math.sin(s.yaw);
      for (let drift = 0; drift < 3; drift++) {
        const a = rng() * Math.PI * 2,
          r = 0.27 + rng() * 0.22;
        const u = Math.cos(a) * s.length * r,
          v = Math.sin(a) * s.width * r;
        const patch = { x: root.x + s.dx + c * u - n * v, z: root.z + s.dz + n * u + c * v };
        if (!soft(patch)) continue;
        const grass = surfaces.sample(patch.x, patch.z, ground(patch)).height;
        for (let shoot = 0; shoot < 6; shoot++) {
          const angle = rng() * Math.PI * 2,
            dx = Math.cos(angle),
            dz = Math.sin(angle);
          const fund = 0.24 * rng(),
            x = patch.x + dx * fund,
            z = patch.z + dz * fund;
          const length = 0.15 + 0.12 * rng(),
            height = 0.065 + 0.11 * rng();
          const p = (u: number, v: number, h: number) => ({
            x: x + u * dx - v * dz,
            z: z + u * dz + v * dx,
            y: grass + h,
          });
          const foot = p(0, 0, 0.008),
            ridge = p(length * 0.52, 0, height),
            side = p(length * 0.48, -0.032, height * 0.74),
            tip = p(length, 0.012, height * 0.65);
          const shade = ['#667b4c', '#829057', '#738953'][shoot % 3];
          surfaces.paint.tri(foot, side, ridge, shade);
          surfaces.paint.tri(side, tip, ridge, shade);
        }
      }
    }
    if (!soft(root) || t.heightM < 3.6 || (s.trunkM < 0.13 && t.heightM < 8)) continue;
    // Exposed soil and low herbs occur at the measured trunk. A root collar
    // is emitted only where its complete footprint is on planted ground.
    const radius = Math.min(1.05, Math.max(0.33, s.trunkM * 2.1));
    const rim = Array.from({ length: 10 }, (_, i) => {
      const a = ((i + rng() * 0.27) * 6.283) / 10,
        r = radius * (0.76 + rng() * 0.24);
      return { x: root.x + Math.cos(a) * r, z: root.z + Math.sin(a) * r };
    });
    if (!rim.every(soft)) continue;
    const center = { ...root, y: ground(root) + 0.043, tint: '#716447' };
    const ring = rim.map((p) => ({ ...p, y: ground(p) + 0.027, tint: rng() < 0.5 ? '#999071' : '#89936a' }));
    for (let i = 0; i < ring.length; i++) surfaces.earth(center, ring[i], ring[(i + 1) % ring.length]);
    for (let i = 0; i < 4; i++) {
      const a = rng() * 6.283,
        r = radius * (0.25 + rng() * 0.43),
        dx = Math.cos(a),
        dz = Math.sin(a);
      const p = { x: root.x + dx * r, z: root.z + dz * r };
      const y = surfaces.sample(p.x, p.z, ground(p)).height;
      const point = (u: number, v: number, h: number) => ({
        x: p.x + u * dx - v * dz,
        z: p.z + u * dz + v * dx,
        y: y + h,
      });
      const length = 0.08 + rng() * 0.12;
      surfaces.paint.tri(
        point(0, 0, 0.005),
        point(length * 0.5, -0.029, 0.014),
        point(length, 0, 0.017),
        '#a08a5e',
      );
      if (i % 2 === 0)
        surfaces.paint.tri(
          point(0, 0.01, 0.006),
          point(0.035, -0.021, 0.07),
          point(length, 0.015, 0.11),
          '#798758',
        );
    }
  }
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const { shape, matrices } of batches.values()) {
    const mesh = new THREE.InstancedMesh(shape, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
