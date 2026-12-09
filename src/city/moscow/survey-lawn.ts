import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { inside, type P } from './geometry.ts';
import type { SourcePlacement } from './minties-block.ts';
import { sourcePoint, surveyFeatures, surveyWorld, surveyPavingAt } from './survey-paving.ts';
import type { Surfaces } from './scene-geometry.ts';
import { inside as inRegion } from '../../surface/clip.ts';
import { edgeIndex, type CourtFloor } from './court-floor.ts';

// A loose patch of mown blades and clover at actual walking scale. The lower
// half lies almost flat; individual tussocks rise only 3–10 centimetres.
function lowGrass() {
  const pos: number[] = [],
    rgb: number[] = [];
  const rng = зерно(2587),
    colors = ['#71854d', '#87945b', '#849756', '#667d48', '#9c9b67'].map((c) => new THREE.Color(c));
  for (let i = 0; i < 48; i++) {
    const t = rng() * Math.PI * 2,
      r = Math.sqrt(rng()) * 0.49,
      x = r * Math.cos(t),
      z = r * Math.sin(t);
    const angle = rng() * Math.PI * 2,
      dx = Math.cos(angle),
      dz = Math.sin(angle),
      length = 0.07 + rng() * 0.13;
    const width = i % 4 === 0 ? 0.025 : 0.014,
      h = 0.032 + rng() * 0.064;
    pos.push(
      x,
      0.006,
      z,
      x + dx * length * 0.44 - dz * width,
      h * 0.79,
      z + dz * length * 0.44 + dx * width,
      x + dx * length,
      h,
      z + dz * length,
    );
    const color = colors[i % colors.length];
    for (let j = 0; j < 3; j++) color.toArray(rgb, rgb.length);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function municipalLawns(placements: SourcePlacement[], surfaces: Surfaces, courts: CourtFloor[] = []) {
  const group = new THREE.Group(),
    batches = new Map<string, THREE.Matrix4[]>();
  const grass = new Set([2306, 2307, 2402, 2403, 2404]);
  function add(at: P, size: number, yaw: number) {
    const soil = surfaces.sample(at.x, at.z, surfaces.ground(at.x, at.z));
    if (soil.material !== 'grass') return;
    const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(size, size, size * 0.8));
    m.setPosition(at.x, soil.height + 0.002, at.z);
    const key = Math.floor(at.x / 40) + '/' + Math.floor(at.z / 40);
    const batch = batches.get(key);
    if (batch) batch.push(m);
    else batches.set(key, [m]);
  }
  for (const t of placements) {
    const { covers } = surveyFeatures(t),
      border = t.clipPolygon.map((p) => sourcePoint(t, p));
    const xs = border.map((p) => p.x),
      zs = border.map((p) => p.z),
      minX = Math.min(...xs),
      maxX = Math.max(...xs),
      minZ = Math.min(...zs),
      maxZ = Math.max(...zs);
    for (const f of covers) {
      if (!grass.has(f.code)) continue;
      const rng = зерно(f.id),
        x0 = Math.max(minX, f.box.x0),
        x1 = Math.min(maxX, f.box.x1),
        z0 = Math.max(minZ, f.box.z0),
        z1 = Math.min(maxZ, f.box.z1);
      const inGrass = (p: P) =>
        inside(p, f.rings[0]) &&
        !f.rings.slice(1).some((r) => inside(p, r)) &&
        inside(p, border) &&
        !surveyPavingAt(p.x, p.z);
      for (let x = x0; x < x1; x += 1.46)
        for (let z = z0; z < z1; z += 1.46) {
          const local = { x: x + rng() * 1.42, z: z + rng() * 1.42 };
          const patch =
            Math.sin(local.x * 0.41 + local.z * 0.08 + Math.sin(local.z * 0.38)) *
            Math.cos(local.z * 0.51 - local.x * 0.19);
          if (rng() > 0.31 + patch * 0.29 || !inGrass(local)) continue;
          const size = 0.68 + rng() * 0.55;
          const edge = 0.67 * size;
          // Reject edges of adjacent paving and openings in the source soil ring.
          if (
            ![
              [edge, 0],
              [-edge, 0],
              [0, edge],
              [0, -edge],
            ].every(([dx, dz]) => inGrass({ x: local.x + dx, z: local.z + dz }))
          )
            continue;
          add(surveyWorld(t, local), size, rng() * Math.PI * 2);
        }
    }
  }
  for (const court of courts) {
    const onSoil = inRegion(court.soft),
      edge = edgeIndex(court.soft),
      rng = зерно(court.blockId * 6271 + 7759);
    for (const ring of court.soft)
      for (const [i, a] of ring.entries()) {
        const b = ring[(i + 1) % ring.length],
          length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 3) continue;
        const ux = (b.x - a.x) / length,
          uz = (b.z - a.z) / length;
        for (let d = 0.7 + rng() * 2; d < length - 0.7; d += 2 + rng() * 4.1) {
          const n = 0.68 + rng() * 1.25;
          const at = { x: a.x + ux * d - uz * n, z: a.z + uz * d + ux * n };
          if (!onSoil(at.x, at.z) || edge(at, 0.86) < 0.85) continue;
          const size = 0.68 + rng() * 0.57;
          add(at, size, rng() * 2 * Math.PI);
        }
      }
  }
  if (!batches.size) return group;
  const geo = lowGrass(),
    mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const matrices of batches.values()) {
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.userData.detailRange = 43;
    group.add(mesh);
  }
  return group;
}
