import * as THREE from 'three';
import type { Скелет } from './дерево.ts';

export function casterEnvelope(tree: Скелет, minShare: number) {
  const mid = tree.высота / 2;
  let distanceSq = 0, extent = 0, weight = 0;
  // Twig contraction stays inside its branch ring. A leaf can rotate and grow by
  // 1/sqrt(minShare); changing its azimuth does not change distance to this axis.
  function include(p: {x:number; y:number; z:number; вес:number}, tip: number) {
    const dy = p.y - mid;
    distanceSq = Math.max(distanceSq, p.x * p.x + dy * dy + p.z * p.z);
    extent = Math.max(extent, tip);
    weight = Math.max(weight, p.вес);
  }
  for (const branch of tree.ветки) for (const p of branch.точки) include(p, p.радиус);
  const reach = Math.hypot(1, 0.32) / Math.sqrt(minShare);
  for (const p of tree.листья) include(p, p.длина * reach);
  // treeSway: maximum lean + sway, per unit wind. The separate branch motion
  // weighs at most one, acts across the wind and rises by 0.35 of its amplitude.
  return { mid, radius: Math.sqrt(distanceSq) + extent, bend: (0.85 * 0.03 + 0.008) * tree.высота * weight ** 2 };
}

interface Caster {
  center: THREE.Vector3;
  radius: number;
  bend: number;
  leaves: number;
}

function spareAttribute(geo: THREE.BufferGeometry, name: string, original: THREE.InstancedBufferAttribute) {
  let spare = geo.getAttribute(name) as THREE.InstancedBufferAttribute | undefined;
  if (!spare || spare.count < original.count) {
    if (spare) geo.dispose();
    spare = new THREE.InstancedBufferAttribute(original.array.slice(), original.itemSize).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, spare); // Three uploads geometry attributes before onBeforeShadow.
  }
  return spare;
}

function upload(attr: THREE.InstancedBufferAttribute, size: number) {
  attr.clearUpdateRanges();
  if (size) attr.addUpdateRange(0, size);
  attr.needsUpdate = true;
}

/** One layout in original planting order. Colour and other lights keep the original buffers. */
export function shadowLayout(
  sun: THREE.DirectionalLight, trees: Caster[], groups: [THREE.InstancedMesh, number[]][],
  leaves: THREE.Mesh<THREE.InstancedBufferGeometry>, starts: THREE.DataTexture,
  depthStarts: {value: THREE.Texture}, fullStarts: THREE.DataTexture,
) {
  const mask = new Uint8Array(trees.length);
  const geo = leaves.geometry, slots = geo.getAttribute('treeSlot') as THREE.InstancedBufferAttribute;
  const leafCount = geo.instanceCount;
  let leafShadow = leafCount, packedSlots = slots, active = false;
  const prepared = new THREE.Matrix4(), sphere = new THREE.Sphere();
  // A second view or light can request a pass after this layout was prepared.
  const matches = (light: THREE.Camera) => active && light === sun.shadow.camera && prepared.equals(sun.shadow.matrix);
  leaves.onBeforeShadow = (_r, _o, _eye, light) => {
    if (!matches(light)) return;
    geo.instanceCount = leafShadow;
    geo.setAttribute('treeSlot', packedSlots);
    depthStarts.value = starts;
  };
  leaves.onAfterShadow = (_r, _o, _eye, light) => {
    if (!active || light !== sun.shadow.camera) return;
    geo.instanceCount = leafCount;
    geo.setAttribute('treeSlot', slots);
    depthStarts.value = fullStarts;
  };
  const batches = groups.map(([mesh, indices]) => {
    const original = mesh.instanceMatrix;
    let packed = original, count = indices.length;
    mesh.onBeforeShadow = (_r, _o, _eye, light) => {
      if (matches(light)) { mesh.instanceMatrix = packed; mesh.count = count; }
    };
    mesh.onAfterShadow = (_r, _o, _eye, light) => {
      if (active && light === sun.shadow.camera) { mesh.instanceMatrix = original; mesh.count = indices.length; }
    };
    return () => {
      count = indices.reduce((sum, i) => sum + mask[i], 0);
      packed = original;
      if (!count || count === indices.length) return;
      packed = spareAttribute(mesh.geometry, 'shadowMatrices', original);
      let offset = 0;
      indices.forEach((i, j) => {
        if (mask[i]) {
          packed.array.set(original.array.subarray(j * 16, j * 16 + 16), offset);
          offset += 16;
        }
      });
      upload(packed, offset);
    };
  });

  function update(wind: number) {
    const frustum = sun.shadow.getFrustum();
    prepared.copy(sun.shadow.matrix);
    let changed = !active, omitted = 0;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      sphere.center.copy(t.center);
      sphere.radius = t.radius + wind * (t.bend + 0.234) + 0.02;
      const keep = +frustum.intersectsSphere(sphere);
      if (mask[i] !== keep) changed = true;
      mask[i] = keep;
      omitted += 1 - keep;
    }
    active = omitted > 0;
    if (!active || !changed) return;
    for (const pack of batches) pack();
    if (!leafCount || omitted === trees.length) { leafShadow = 0; return; }
    packedSlots = spareAttribute(geo, 'shadowTreeSlot', slots);
    leafShadow = 0;
    const offsets = starts.image.data as Float32Array;
    for (let i = 0; i < trees.length; i++) if (mask[i]) {
      offsets[i] = leafShadow;
      packedSlots.array.fill(i, leafShadow, leafShadow + trees[i].leaves);
      leafShadow += trees[i].leaves;
    }
    upload(packedSlots, leafShadow);
    starts.needsUpdate = true;
  }
  return { update, disable() { active = false; } };
}
