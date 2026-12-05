import * as THREE from 'three';

/** Positions, colours and UVs are static. Only the list of visible triangles
 * changes. Keep one ordinary draw per material, including off-screen casters. */
export function groundTiles(source: THREE.BufferGeometry, materials: THREE.Material[]) {
  const pos = source.getAttribute('position'), index = source.getIndex()!;
  const geometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
  const buffer = new THREE.BufferAttribute(new Uint32Array(index.count), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(buffer);
  const point = new THREE.Vector3();
  const tiles = source.groups.map(g => {
    const cells = new Map<number, { ids: number[]; box: THREE.Box3 }>();
    for (let k = g.start; k < g.start + g.count; k += 3) {
      const a = index.getX(k), b = index.getX(k + 1), c = index.getX(k + 2);
      const ix = Math.floor((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 384);
      const iz = Math.floor((pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 384);
      const key = ix * 65536 + iz;
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = { ids: [], box: new THREE.Box3() });
      for (const id of [a, b, c]) {
        cell.ids.push(id);
        cell.box.expandByPoint(point.fromBufferAttribute(pos, id));
      }
    }
    geometry.addGroup(0, 0, g.materialIndex);
    return Array.from(cells.values(), cell => ({
      ids: Uint32Array.from(cell.ids), box: cell.box.expandByScalar(1), visible: false,
    }));
  });
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4();
  function update(camera: THREE.Camera, sun: THREE.DirectionalLight) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    sun.updateWorldMatrix(true, false); sun.target.updateWorldMatrix(true, false);
    sun.shadow.updateMatrices(sun);
    const shadow = sun.shadow.getFrustum();
    let changed = false;
    for (const group of tiles) for (const cell of group) {
      const visible = frustum.intersectsBox(cell.box) || (sun.castShadow && shadow.intersectsBox(cell.box));
      if (cell.visible !== visible) { cell.visible = visible; changed = true; }
    }
    if (!changed) return;
    let offset = 0;
    for (let i=0; i<tiles.length; i++) {
      const start = offset;
      for (const cell of tiles[i]) if (cell.visible) {
        buffer.array.set(cell.ids,offset);
        offset += cell.ids.length;
      }
      geometry.groups[i].start = start;
      geometry.groups[i].count = offset - start;
    }
    geometry.setDrawRange(0,offset);
    buffer.clearUpdateRanges(); buffer.addUpdateRange(0,offset); buffer.needsUpdate = true;
  }
  return {mesh, update};
}
