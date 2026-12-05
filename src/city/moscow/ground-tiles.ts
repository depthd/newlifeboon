import * as THREE from 'three';

/** Positions, colours and UVs are static. Only the list of visible triangles
 * changes. The camera and the sun each keep one draw per material. */
export function groundTiles(source: THREE.BufferGeometry, materials: THREE.Material[]) {
  const pos = source.getAttribute('position'), index = source.getIndex()!;
  const geometry = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
  const buffer = new THREE.BufferAttribute(new Uint32Array(2 * index.count), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(buffer);
  // The two halves share all vertex attributes. A change to the small shadow
  // footprint must not repack or reupload the camera's long view of the street.
  const ranges = new WeakMap<object, { color: THREE.GeometryGroup; shadow: THREE.GeometryGroup }>();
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
    const group = geometry.groups[geometry.groups.length - 1];
    const passes = { color: { ...group }, shadow: { ...group } };
    ranges.set(group, passes);
    const packed = Array.from(cells.values(), cell => ({
      ids: Uint32Array.from(cell.ids), box: cell.box.expandByScalar(1), visible: false, caster: false,
    }));
    return { group, ...passes, cells: packed };
  });
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  // WebGLShadowMap uses the very same group object as the colour render list.
  mesh.onBeforeShadow = (_renderer, _scene, _eye, _light, _geometry, _depth, group) => {
    Object.assign(group, ranges.get(group)!.shadow);
  };
  mesh.onAfterShadow = (_renderer, _scene, _eye, _light, _geometry, _depth, group) => {
    Object.assign(group, ranges.get(group)!.color);
  };
  function pack(shadow: boolean) {
    const start = shadow ? index.count : 0;
    let offset = start;
    for (const tileGroup of tiles) {
      const range = shadow ? tileGroup.shadow : tileGroup.color;
      range.start = offset;
      for (const cell of tileGroup.cells) if (shadow ? cell.caster : cell.visible) {
        buffer.array.set(cell.ids, offset);
        offset += cell.ids.length;
      }
      range.count = offset - range.start;
      if (!shadow) Object.assign(tileGroup.group, range);
    }
    if (offset > start) {
      // Several camera updates may precede the next GPU draw (split views or
      // suspended rendering). Only the latest prefix of each half is needed.
      const pending = buffer.updateRanges.find(range => range.start === start);
      if (pending) pending.count = offset - start;
      else buffer.addUpdateRange(start, offset - start);
      buffer.needsUpdate = true;
    }
  }
  const frustum = new THREE.Frustum(), matrix = new THREE.Matrix4();
  function update(camera: THREE.Camera, sun: THREE.DirectionalLight) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    sun.updateWorldMatrix(true, false); sun.target.updateWorldMatrix(true, false);
    sun.shadow.updateMatrices(sun);
    const shadow = sun.shadow.getFrustum();
    let colorChanged = false, shadowChanged = false;
    for (const group of tiles) for (const cell of group.cells) {
      const visible = frustum.intersectsBox(cell.box);
      const caster = sun.castShadow && shadow.intersectsBox(cell.box);
      if (cell.visible !== visible) { cell.visible = visible; colorChanged = true; }
      if (cell.caster !== caster) { cell.caster = caster; shadowChanged = true; }
    }
    if (colorChanged) pack(false);
    if (shadowChanged) pack(true);
  }
  return {mesh, update};
}
