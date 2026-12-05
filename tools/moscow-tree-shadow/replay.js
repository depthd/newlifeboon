export function replayTrees(T, old, current, { world, route }) {
  const scene = new T.Scene(),
    sun = new T.DirectionalLight(),
    cam = new T.PerspectiveCamera(76, 1200 / 760, 0.5, 1600);
  const wind = {
    uTime: { value: 0 },
    uWind: { value: 0.6 },
    uWindDir: { value: new T.Vector2(0.8, 0.6) },
    uNoise: { value: new T.Texture() },
  };
  const originalScene = new T.Scene();
  const a = old(originalScene, sun, wind, { город: true }),
    b = current(scene, sun, wind, { город: true });
  a.поставить(world.plantings);
  b.поставить(world.plantings);
  // Check that the full buffers used as the render reference really are the ones
  // emitted by the pinned original renderer, including per-tree leaf offsets.
  const relevant = (o) => o.name === 'листья' || o.name === 'кора';
  function equal(left, right, count) {
    if (left.length < count || right.length < count) throw Error('Short instance buffer');
    for (let i = 0; i < count; i++)
      if (left[i] !== right[i]) throw Error('Different full instance buffer at ' + i);
  }
  function leafUniforms(mesh) {
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    mesh.material.onBeforeCompile(shader);
    return shader.uniforms;
  }
  function verifyFullStreams() {
    const before = originalScene.children.filter(relevant),
      after = scene.children.filter(relevant);
    if (before.length !== after.length) throw Error('Different full batch counts');
    before.forEach((old, i) => {
      const current = after[i];
      if (old.name !== current.name) throw Error('Changed planting order');
      if (old.isInstancedMesh) {
        if (old.count !== current.count || old.geometry.index.count !== current.geometry.index.count)
          throw Error('Different bark batch');
        equal(old.instanceMatrix.array, current.instanceMatrix.array, old.count * 16);
      } else {
        const n = old.geometry.instanceCount;
        if (n !== current.geometry.instanceCount) throw Error('Different leaf count');
        equal(old.geometry.attributes.treeSlot.array, current.geometry.attributes.treeSlot.array, n);
        const u = leafUniforms(old),
          v = leafUniforms(current);
        for (const name of ['uTreeData', 'uTreeSum']) {
          const left = u[name].value.image.data;
          equal(left, v[name].value.image.data, left.length);
        }
      }
    });
  }
  const sunDir = new T.Vector3().fromArray(route[0].sun);
  cam.projectionMatrix.fromArray(world.projection);
  const stats = {},
    median = (x) => {
      const a = x.toSorted((a, b) => a - b),
        k = (a.length - 1) / 2;
      return (a[Math.floor(k)] + a[Math.ceil(k)]) / 2;
    };
  for (const radius of [170, 96]) {
    const light = sun.shadow.camera;
    light.left = light.bottom = -radius;
    light.right = light.top = radius;
    light.near = 1;
    light.far = 900;
    light.updateProjectionMatrix();
    const paired = [],
      mem = new WeakMap();
    let frame = 0,
      bytes = 0,
      peak = 0,
      uploads = 0,
      cold,
      verified = 0,
      previousLeafVersion = -1;
    for (let sweep = 0; sweep < 9; sweep++) {
      let sa = 0,
        sb = 0;
      for (let j = 0; j < world.poses.length; j++, frame++) {
        const pose = world.poses[j];
        cam.position.fromArray(pose);
        cam.quaternion.fromArray(pose, 3);
        cam.updateMatrixWorld();
        sun.target.position.copy(cam.position);
        sun.position.copy(cam.position).addScaledVector(sunDir, 450);
        sun.updateMatrixWorld();
        sun.target.updateMatrixWorld();
        sun.shadow.updateMatrices(sun);
        const refresh = frame % 3 === 0,
          swapped = frame % 2;
        const t0 = performance.now();
        (swapped ? b : a).кадр(cam, refresh);
        const t1 = performance.now();
        (swapped ? a : b).кадр(cam, refresh);
        const t2 = performance.now();
        if (sweep === 0 && j === 0) cold = [swapped ? t2 - t1 : t1 - t0, swapped ? t1 - t0 : t2 - t1];
        sa += swapped ? t2 - t1 : t1 - t0;
        sb += swapped ? t1 - t0 : t2 - t1;
        if (sweep === 8) {
          const leafVersion = scene.children.find((o) => o.name === 'листья').geometry.attributes.treeSlot
            .version;
          if (leafVersion !== previousLeafVersion) {
            verifyFullStreams();
            verified++;
            previousLeafVersion = leafVersion;
          }
          let frameBytes = 0,
            leaf = false;
          for (const obj of scene.children) {
            const attr = obj.geometry?.getAttribute(
              obj.name === 'листья' ? 'shadowTreeSlot' : 'shadowMatrices',
            );
            if (!attr || mem.get(attr) === attr.version) continue;
            frameBytes += !mem.has(attr)
              ? attr.array.byteLength
              : attr.updateRanges.reduce((s, r) => s + r.count * attr.array.BYTES_PER_ELEMENT, 0);
            mem.set(attr, attr.version);
            if (obj.name === 'листья') leaf = true;
          }
          if (leaf) frameBytes += 2048 * 4;
          if (j > 0) {
            bytes += frameBytes;
            peak = Math.max(peak, frameBytes);
            if (frameBytes) uploads++;
          }
        }
      }
      if (sweep > 0)
        paired.push([sa / world.poses.length, sb / world.poses.length, (sb - sa) / world.poses.length]);
    }
    stats[radius] = {
      poseCount: world.poses.length,
      verifiedFullLayouts: verified,
      repeats: 8,
      shadowEveryTicks: 3,
      cpuMsPerTick: paired,
      firstTickMs: cold,
      medianOriginal: median(paired.map((p) => p[0])),
      medianRevised: median(paired.map((p) => p[1])),
      medianPairedDelta: median(paired.map((p) => p[2])),
      extraBufferBytesPerTick: bytes / (world.poses.length - 1),
      peakExtraBufferBytes: peak,
      uploadTicks: uploads,
    };
  }

  return stats;
}
