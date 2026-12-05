// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-grass-window.mjs [/path/to/903d895]
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

async function bundle(root, world) {
  const entry = resolve(root, 'grass-window-check.js');
  const [{ output }] = await build({ root, configFile: false, logLevel: 'error', plugins: [{
    name: 'grass-window-check',
    resolveId: id => id === entry ? '\0' + entry : null,
    load: id => id === '\0' + entry ? [
      "export * from '/src/растения/поле.ts'",
      "export * from '/src/растения/показ.ts'",
      ...(world ? [
        "export { generateDistrict } from '/src/city/moscow/district.ts'",
        "export { buildMoscowWorld } from '/src/city/moscow/native-world.ts'",
        "export * as THREE from 'three'",
      ] : []),
    ].join('\n') : null,
  }], build: { write: false, target: 'es2022', lib: { entry, formats: ['es'], fileName: 'grass-window' } } });
  assert.equal(output.length, 1);
  return output[0].code;
}
const current = await bundle(resolve('.'), true);
const baseline = process.argv[2] ? await bundle(resolve(process.argv[2]), false) : current;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  await page.route('http://localhost/grass-test/**', r => {
    const url = r.request().url();
    if (url.endsWith('new.js') || url.endsWith('old.js'))
      return r.fulfill({ contentType: 'application/javascript', body: url.endsWith('new.js') ? current : baseline });
    return r.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await page.goto('http://localhost/grass-test/');
  const result = await page.evaluate(async () => {
    const old = await import('./old.js'), revised = await import('./new.js');
    const { generateDistrict, buildMoscowWorld, THREE } = revised;
    function finish(ход) {
      let step;
      do { step = ход.next(); } while (!step.done);
      return step.value;
    }
    function bytes(a, b, label) {
      if (a.byteLength !== b.byteLength) throw Error(`${label}: byte length ${a.byteLength} ≠ ${b.byteLength}`);
      const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) throw Error(`${label}: byte ${i}, ${x[i]} ≠ ${y[i]}`);
    }
    // Moving the window changes which index bin sees a triangle first. These
    // two intersecting triangles deliberately change paint order across a shift.
    const positions = Float32Array.of(-20, 1, 0, 64, 1, 0, 0, 1, 64, 0, 2, -20, 64, 2, 0, 0, 2, 64);
    const surface = { positions, indices: Uint32Array.of(0, 1, 2, 3, 4, 5), groups: [{ material: 'grass', start: 0, count: 6 }] };
    const scroll = revised.скользящееПоле(surface, {});
    const headings = [{ x0: 0, z0: -24 }, { x0: 0, z0: 8 }];
    const heights = [];
    for (const p of headings) {
      const window = { ...p, ширина: 80, глубина: 80 };
      const a = old.полеТравы(surface, null, window), b = finish(scroll(window));
      bytes(a.высоты, b.высоты, 'changed paint order');
      heights.push(b.высоты[((16 - p.z0) / 0.25) * (b.nx + 1) + 32]);
    }
    if (heights[0] === heights[1]) throw Error('Fixture did not change the paint order');

    const plan = generateDistrict('city', 2354163086);
    const world = buildMoscowWorld(plan, new URLSearchParams('street=city-79&along=0.08&direction=1'));
    const options = { покрытие: world.grassCover, растётВ: world.grassGrowsAt };
    const fresh = window => old.полеПоШагам(world.surface, null, window, options);
    const cached = revised.скользящееПоле(world.surface, options);
    const { x, z, y, yaw } = world.spawn;
    const bank = plan.places.find(p => p.id === 'shore/walk-to-water');
    const drive = (d, turn = 0) => [x + d * Math.cos(yaw), z + d * Math.sin(yaw) + turn, y + 1.8, yaw];
    const waypoints = [0, 2, 17, 18, 38, 58, 79, 101, 129, 158, 189, 221, 250, 278, 300, 281, 257, 238, 219].map(d => drive(d));
    waypoints.push(drive(219, 21), drive(219, 42));
    for (const step of [0, -17, -34, -56, -92, -113, -136, -163, -185, -201, -178, -125])
      waypoints.push([bank.at.x, bank.at.z + step, bank.level + 1.8, -Math.PI / 2]);
    waypoints.push(drive(0));

    const make = ({ создатьТраву }, source) => {
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(48, 1.5, 0.5, 1400);
      const grass = создатьТраву(scene, new THREE.DirectionalLight(), true);
      grass.источник(source);
      grass.вариант('остриё');
      return { scene, camera, grass, field: null };
    };
    const a = make(old, window => (function* () { return a.field = finish(fresh(window)); })());
    const b = make(revised, window => (function* () {
      const before = b.field;
      b.field = yield* cached(window);
      const common = before && revised.перекрытиеПоля(b.field, before);
      if (common) repeated.push((common.i1 - common.i0) * (common.j1 - common.j0) / (b.field.nx * b.field.nz));
      return b.field;
    })());
    const repeated = [];
    const meshByPosition = scene => new Map(scene.children.map(o => [o.position.toArray().join(), o]));
    const clock = performance.now.bind(performance);
    // Compare each installed window at the same camera pose, independent of how
    // many real CPU slices each version needs to finish it.
    performance.now = () => 0;
    try {
      const unused = cached({ x0: 0, z0: -500, ширина: 192, глубина: 192 });
      unused.next(); unused.return();
      for (const [k, [x, z, y, yaw]] of waypoints.entries()) {
        for (const { camera, grass } of [a, b]) {
          camera.position.set(x, y, z);
          camera.lookAt(x + Math.cos(yaw), y, z + Math.sin(yaw));
          grass.примятость.примять(x, z, x + 0.4, z + 0.4, 0.3, false);
          grass.кадр(camera, 0.05 * (k + 1));
        }
        bytes(a.field.высоты, b.field.высоты, `raw heights #${k}`);
        bytes(a.field.растёт, b.field.растёт, `raw mask #${k}`);
        const left = meshByPosition(a.scene), right = meshByPosition(b.scene);
        if (left.size !== right.size) throw Error(`tiles #${k}`);
        for (const [at, mesh] of left) {
          const other = right.get(at);
          if (!other || mesh.visible !== other.visible || mesh.geometry.instanceCount !== other.geometry.instanceCount ||
            !mesh.geometry.boundingSphere.center.equals(other.geometry.boundingSphere.center) ||
            mesh.geometry.boundingSphere.radius !== other.geometry.boundingSphere.radius) throw Error(`tile #${k} ${at}`);
          bytes(mesh.geometry.getAttribute('bladeId').array, other.geometry.getAttribute('bladeId').array, `roots #${k} ${at}`);
        }
        function uniforms(scene) {
          const shader = { vertexShader: '', fragmentShader: '', uniforms: {} };
          scene.children[0].material.onBeforeCompile(shader);
          return shader.uniforms;
        }
        const u = uniforms(a.scene), v = uniforms(b.scene);
        for (const key of ['uHeights', 'uMask', 'uTrample']) bytes(u[key].value.image.data, v[key].value.image.data, `${key} #${k}`);
        if (!Object.is(u.uHeightRef.value, v.uHeightRef.value)) throw Error(`height reference #${k}`);
      }
    } finally { performance.now = clock; }
    return { waypoints: waypoints.length, repeated: repeated.length,
      meanOverlap: repeated.reduce((a, b) => a + b, 0) / repeated.length };
  });
  assert.ok(result.repeated >= 15 && result.meanOverlap > 0.4, JSON.stringify(result));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
