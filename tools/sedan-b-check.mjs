// Run from the repository root. Optional output path writes an editor-ready GLB.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const output = process.argv[2];
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { include: output ? ['three/addons/exporters/GLTFExporter.js'] : [] },
  logLevel: 'error',
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage();
  const url = server.resolvedUrls.local[0] + 'sedan-check';
  await page.route(url, (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Sedan B QA</title>' }),
  );
  await page.goto(url);
  const result = await page.evaluate(async (save) => {
    const { sedanB } = await import('/src/car/sedan-b/model.ts');
    const { createCar, settleOnGround, step, PHYSICS_STEP } = await import('/src/car/car.ts');
    const { LOGAN: p } = await import('/src/car/passport.ts');
    const { wheelFrame } = await import('/src/car/suspension-geometry.ts');
    const model = sedanB(),
      { assembly, root } = model;
    const require = (ok, msg) => {
      if (!ok) throw Error(msg);
    };
    const reflective = new Set();
    root.traverse(node => { if (node.isMesh && node.material.envMap) reflective.add(node.material); });
    const day = [...reflective].map(material => material.reflectivity);
    require(day.length > 0, 'No reflective materials');
    model.setNightReflections(true);
    require([...reflective].every((m, i) => m.reflectivity < day[i]), 'Reflections stayed bright at night');
    model.setNightReflections(false);
    require([...reflective].every((m, i) => m.reflectivity === day[i]), 'Day reflections changed');
    const q0 = { x: 0, y: 0, z: 0, w: 1 },
      local = { q: q0, x: 0, y: 0, z: 0 };
    const ground = (x, z) => {
      const bump = x > 2 && x < 4 && z < 0,
        phase = (x - 2) * Math.PI;
      const slope = bump ? 0.09 * Math.sin(phase) * Math.PI : 0,
        norm = Math.hypot(1, slope);
      return {
        height: bump ? 0.09 * (1 - Math.cos(phase)) : 0,
        nx: -slope / norm,
        ny: 1 / norm,
        nz: 0,
        material: 'asphalt',
      };
    };
    const car = createCar(p, 0, 0, 0);
    settleOnGround(car, p, ground);
    let bytes;
    if (save) {
      // Convert the game lighting materials to their portable glTF equivalents on a clone.
      const { Group, MeshStandardMaterial, GLTFExporter } = await import('/tools/sedan-b-export.js');
      require(root instanceof Group, 'Model and exporter must share one Three.js instance');
      const copy = root.clone(true),
        mats = new Map();
      copy.traverse((node) => {
        if (!node.isMesh) return;
        const old = node.material;
        if (!mats.has(old))
          mats.set(
            old,
            new MeshStandardMaterial({
              name: old.name,
              color: old.color,
              map: old.map,
              side: old.side,
              transparent: old.transparent,
              opacity: old.opacity,
              metalness: /steel|steel wheel|reflector/.test(old.name) ? 0.65 : 0.03,
              roughness: /glass|enamel|lens/.test(old.name) ? 0.26 : 0.75,
            }),
          );
        node.material = mats.get(old);
      });
      const glb = await new GLTFExporter().parseAsync(copy, { binary: true });
      const blob = new Blob([glb]);
      const reader = new FileReader();
      bytes = await new Promise((resolve) => {
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
      });
    }
    const corners = ['FL', 'FR', 'RL', 'RR'];
    const delta = Math.max,
      extrema = corners.map(() => [Infinity, -Infinity]);
    let worst = 0,
      maxSteer = 0,
      maxSpin = 0;
    for (let i = 0; i < 960; i++) {
      step(
        car,
        p,
        p.шина,
        ground,
        { steer: i > 350 ? 0.16 : 0, throttle: 0.67, brake: 0, handbrake: false, assist: false },
        PHYSICS_STEP,
      );
      model.update(car, Math.hypot(car.vx, car.vz), car.steer * p.рулевое);
      root.updateMatrixWorld(true);
      for (const [j, id] of corners.entries()) {
        const w = car.wheels[j],
          frame = wheelFrame(local, w);
        const wheel = assembly.parts.get('wheel.' + id),
          carrier = wheel.mount.parent.parent;
        const point = carrier.position.clone(),
          axis = point.clone().set(0, 0, 1).applyQuaternion(carrier.quaternion);
        const spindle = wheel.mount.parent;
        worst = delta(
          worst,
          point.distanceTo(frame.hub),
          axis.distanceTo(frame.axle),
          Math.abs(spindle.rotation.z + w.spinAngle),
        );
        const anchor = assembly.parts.get('damper.' + id).mount;
        const end = anchor.localToWorld(point.set(0, 1, 0));
        const target = carrier.position.clone().addScaledVector(axis, -Math.sign(w.right) * 0.109);
        worst = delta(worst, end.distanceTo(target));
        extrema[j][0] = Math.min(extrema[j][0], w.travel);
        extrema[j][1] = Math.max(extrema[j][1], w.travel);
        maxSteer = delta(maxSteer, Math.abs(w.steer));
        maxSpin = delta(maxSpin, Math.abs(w.spinAngle));
      }
    }
    const range = Math.max(...extrema.map(([lo, hi]) => hi - lo));
    require(range > 0.02 && maxSpin > 1 && maxSteer > 0.015, 'Physics run did not exercise the rig');
    require(worst < 1e-6, 'Model diverged from chassis by ' + worst);
    for (const part of assembly.parts.values()) {
      const before = part.mesh.matrixWorld.clone();
      assembly.setInstalled(part.id, false);
      model.update(car, 0, car.steer * p.рулевое);
      require(!root.getObjectByName(part.id), 'Still attached: ' + part.id);
      assembly.setInstalled(part.id, true);
      root.updateMatrixWorld(true);
      require(part.mesh.matrixWorld.equals(before), 'Mount changed: ' + part.id);
    }
    return { parts: assembly.parts.size, ticks: 960, range, maxSpin, maxSteer, worst, bytes };
  }, !!output);
  const { bytes, ...stats } = result;
  if (output) {
    const buf = Buffer.from(bytes, 'base64');
    assert.equal(buf.toString('ascii', 0, 4), 'glTF');
    await writeFile(output, buf);
  }
  console.log(stats);
} finally {
  await browser?.close();
  await server.close();
}
