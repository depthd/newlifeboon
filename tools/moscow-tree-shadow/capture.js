// Injected into the production viewer by review.mjs only. Both draws share the live scene and frozen uniforms.
window.surveyQuiet = true;
const travelTrace = [];
window.surveyStep = () => {
  кадр(1 / 60, 1 / 60);
  travelTrace.push([...camera.position.toArray(), ...camera.quaternion.toArray()]);
};
window.treeReplay = () => ({
  plantings: scenery.plantings,
  poses: travelTrace,
  projection: camera.projectionMatrix.toArray(),
  sun: кСолнцу.toArray(),
});
const gl = renderer.getContext(),
  direct = renderer.renderBufferDirect;
let passes,
  isolateTrees = false;
renderer.renderBufferDirect = function (cam, sc, g, mat, obj, group) {
  const tree = obj.name === 'листья' || obj.name === 'кора',
    depth = cam === shadowBox;
  if (isolateTrees && (!tree || !depth)) return;
  const before = renderer.info.render.triangles,
    calls = renderer.info.render.calls;
  direct.call(renderer, cam, sc, g, mat, obj, group);
  if (passes) {
    const row = ((depth ? passes.shadow : passes.color)[tree ? obj.name : 'rest'] ??= [0, 0]);
    row[0] += renderer.info.render.calls - calls;
    row[1] += renderer.info.render.triangles - before;
  }
};
const copyScene = new THREE.Scene(),
  copyEye = new THREE.Camera();
const copyMat = new THREE.RawShaderMaterial({
  glslVersion: THREE.GLSL3,
  uniforms: { depthMap: { value: null } },
  depthTest: false,
  depthWrite: false,
  vertexShader: 'in vec3 position; void main(){gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader:
    'precision highp float; precision highp int; uniform highp sampler2D depthMap; out vec4 rgba; void main(){uint d=floatBitsToUint(texelFetch(depthMap,ivec2(gl_FragCoord.xy),0).r); rgba=vec4(d&255u,(d>>8)&255u,(d>>16)&255u,d>>24)/255.;}',
});
const copyQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat);
copyQuad.frustumCulled = false;
copyScene.add(copyQuad);
const copyTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
const copyDepth = new THREE.WebGLRenderTarget(1, 1, {
  depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
});
// Copy the actual depth attachment. Sampling the copy avoids changing the renderer’s shadow sampler.
function depthBytes() {
  const target = sun.shadow.map,
    w = target.width,
    h = target.height;
  copyDepth.setSize(w, h);
  copyTarget.setSize(w, h);
  renderer.setRenderTarget(copyDepth);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, renderer.properties.get(target).__webglFramebuffer);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, renderer.properties.get(copyDepth).__webglFramebuffer);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
  const blitError = gl.getError();
  renderer.resetState();
  if (blitError !== gl.NO_ERROR) throw Error('Shadow depth copy failed: ' + blitError);
  copyMat.uniforms.depthMap.value = copyDepth.depthTexture;
  const data = new Uint8Array(w * h * 4);
  renderer.setRenderTarget(copyTarget);
  renderer.render(copyScene, copyEye);
  renderer.readRenderTargetPixels(copyTarget, 0, 0, w, h, data);
  renderer.setRenderTarget(null);
  if (!data.some((v, i) => v !== data[i % 4])) {
    const packed = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, packed);
    throw Error(
      'Empty shadow depth ' +
        [
          w,
          h,
          blitError,
          gl.getError(),
          data.slice(0, 4),
          packed.slice(0, 4),
          packed.some((v, i) => v !== packed[i % 4]),
        ],
    );
  }
  return data;
}
// Disabling the two packing callbacks submits the full original planting streams.
function drawTreeFrame(useNew, save, isolated) {
  const reset = [];
  if (!useNew)
    for (const o of scene.children)
      if (o.name === 'листья' || o.name === 'кора') {
        reset.push([o, o.onBeforeShadow, o.onAfterShadow]);
        o.onBeforeShadow = o.onAfterShadow = () => {};
      }
  passes = { shadow: {}, color: {} };
  isolateTrees = isolated;
  try {
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  } finally {
    for (const [o, a, b] of reset) {
      o.onBeforeShadow = a;
      o.onAfterShadow = b;
    }
    isolateTrees = false;
  }
  const counts = passes;
  passes = undefined;
  const color = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, color);
  if (!isolated && !color.some((v, i) => v !== color[i % 4])) throw Error('Empty colour');
  let png;
  if (save) {
    const canvas = document.createElement('canvas');
    canvas.width = gl.drawingBufferWidth;
    canvas.height = gl.drawingBufferHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(renderer.domElement, 0, 0);
    const cab = document.getElementById('city-cab');
    if (cab && !cab.hidden) ctx.drawImage(cab, 0, 0, canvas.width, canvas.height);
    png = canvas.toDataURL('image/png').split(',')[1];
  }
  return { counts, color, png, depth: depthBytes() };
}
window.pair = (radius, yaw, wind, time, save, isolated) => {
  const q = camera.quaternion.clone();
  camera.rotateY((yaw * Math.PI) / 180);
  camera.updateMatrixWorld();
  const size = radius === 170 ? 2048 : 1024;
  renderer.setPixelRatio(size === 1024 ? 0.68 : 1);
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    sun.shadow.mapSize.set(size, size);
  }
  shadowRadius = radius;
  shadowBox.left = shadowBox.bottom = -radius;
  shadowBox.right = shadowBox.top = radius;
  shadowBox.updateProjectionMatrix();
  трава.ветер(wind);
  window.__времяТравы(time);
  renderer.shadowMap.needsUpdate = true;
  кадрТравы();
  const ref = drawTreeFrame(false, save, isolated),
    after = drawTreeFrame(true, save, isolated);
  function compare(a, b) {
    let diff = 0;
    for (let i = 0; i < a.length; i += 4)
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) diff++;
    return diff;
  }
  const result = {
    radius,
    yaw,
    wind,
    time,
    isolated,
    pixels: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    camera: camera.position.toArray(),
    quaternion: camera.quaternion.toArray(),
    sun: sun.position.clone().sub(sun.target.position).normalize().toArray(),
    before: ref.counts,
    after: after.counts,
    colorDiff: compare(ref.color, after.color),
    depthDiff: compare(ref.depth, after.depth),
    ref: ref.png,
    new: after.png,
  };
  camera.quaternion.copy(q);
  camera.updateMatrixWorld();
  return result;
};
window.surveyRenderer = () =>
  gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
