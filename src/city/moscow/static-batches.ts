import * as THREE from 'three';

/** Each street tile retains its own bounds for the main camera and shadow
 * camera. On supporting GPUs all visible tiles of a material use one submission. */
export function prepareStaticBatches(root: THREE.Object3D, multiDraw: boolean) {
  const details: { bounds: THREE.Box3; range: number; set: (visible: boolean) => void; visible: boolean }[] = [];
  root.updateMatrixWorld(true);
  function track(mesh: THREE.Mesh, set: (visible: boolean) => void) {
    if (mesh.userData.detailRange)
      details.push({ bounds: new THREE.Box3().setFromObject(mesh), range: mesh.userData.detailRange, set, visible: true });
  }
  for (const group of root.children) {
    const pack = multiDraw && (group.name === 'city-facades' || group.name === 'city-paint');
    if (!pack) {
      group.traverse(mesh => { if (mesh instanceof THREE.Mesh) track(mesh, v => { mesh.visible = v; }); });
      continue;
    }
    const byMaterial = new Map<THREE.Material, THREE.Mesh[]>();
    for (const mesh of group.children) {
      if (!(mesh instanceof THREE.Mesh) || Array.isArray(mesh.material)) continue;
      if (mesh instanceof THREE.InstancedMesh) {
        track(mesh, v => { mesh.visible = v; });
        continue;
      }
      const tiles = byMaterial.get(mesh.material);
      if (tiles) tiles.push(mesh);
      else byMaterial.set(mesh.material, [mesh]);
    }
    for (const [material, tiles] of byMaterial) {
      const first = tiles[0];
      if (tiles.length === 1) { track(first, v => { first.visible = v; }); continue; }
      const vertices = tiles.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
      const indices = tiles.reduce((n, m) => n + (m.geometry.index?.count ?? 0), 0);
      const batch = new THREE.BatchedMesh(tiles.length, vertices, indices, material);
      batch.castShadow = first.castShadow; batch.receiveShadow = first.receiveShadow;
      batch.sortObjects = false;
      for (const tile of tiles) {
        const id = batch.addInstance(batch.addGeometry(tile.geometry));
        batch.setMatrixAt(id, tile.matrix);
        track(tile, v => batch.setVisibleAt(id, v));
        group.remove(tile);
        tile.geometry.dispose();
      }
      group.add(batch);
    }
  }
  root.updateMatrixWorld(true);
  root.traverse(o => { o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; });
  return (eye: THREE.Vector3) => {
    for (const d of details) {
      const visible = d.bounds.distanceToPoint(eye) <= d.range;
      if (visible !== d.visible) { d.set(visible); d.visible = visible; }
    }
  };
}
