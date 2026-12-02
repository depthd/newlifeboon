import assert from 'node:assert/strict';
import { createCar, изУглов, повернуть } from '../src/car/car.ts';
import { NIVA } from '../src/car/passport.ts';
import {
  armPose,
  cabinCamera,
  columnTilt,
  mirror,
  nivaEye,
  palmFrame,
  rimRadius,
  rimTube,
  wheel,
  wheelPoint,
  windshield,
  worldSight,
} from '../src/trial/niva-layout.ts';
import { dashboardFaces, gauges, instrumentX } from '../src/trial/niva-dash.ts';
import { WheelGripPose } from '../src/trial/niva-wheel.ts';
import { bindRim } from '../src/trial/rim.ts';
import { carFaces } from '../src/trial/view-car.ts';

const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const { lower, upper, halfWidth } = windshield;
const slope = (upper.x - lower.x) / (upper.y - lower.y);
const clearance = (p) => (lower.x + slope * (p.y - lower.y) - p.x) / Math.hypot(1, slope);
const body = { x: 0, y: 0, z: 0, q: изУглов(0) };
const exterior = carFaces(createCar(NIVA, 0, 0, 0), NIVA, body);
assert.ok(
  exterior.some((face) =>
    [lower, upper].every((p) =>
      [-halfWidth, halfWidth].every((z) => face.points.some((v) => distance(v, { ...p, z }) < 1e-8)),
    ),
  ),
  'exact exterior windshield polygon',
);
const dash = dashboardFaces.flatMap((f) => f.points);
const dashGap = Math.min(...dash.map(clearance));
assert.ok(dashGap > 0.004);
assert.ok(Object.values(mirror).every((p) => clearance(p) > 0.006));
near(clearance(wheel), 0.21767, 0.00001);
let rubberGap = Infinity,
  frontX = -Infinity;
for (let i = 0; i < 360; i++)
  for (let j = 0; j < 72; j++) {
    const a = (i * Math.PI) / 180,
      b = (j * Math.PI) / 36,
      r = rimRadius + rimTube * Math.cos(b);
    const point = wheelPoint(r * Math.cos(a), r * Math.sin(a), rimTube * Math.sin(b));
    rubberGap = Math.min(rubberGap, clearance(point));
    frontX = Math.max(frontX, point.x);
  }
assert.ok(rubberGap > 0.048);
assert.ok(Math.min(...dash.map((p) => p.x)) - frontX > 0.01, 'tube is clear of the whole dashboard');

let hits = 0,
  maxError = 0;
for (const [w, h] of [
  [695, 543],
  [508, 460],
  [186, 405],
  [808, 300],
]) {
  for (const look of [-0.65, -0.32, 0, 0.32, 0.65]) {
    const cam = cabinCamera(w, h, look);
    for (let degree = 0; degree < 360; degree++) {
      const a = (degree * Math.PI) / 180;
      // Construct the tilted rim independently in body coordinates.
      const point = {
        x: wheel.x - rimRadius * Math.sin(a) * Math.sin(columnTilt),
        y: wheel.y - rimRadius * Math.sin(a) * Math.cos(columnTilt),
        z: wheel.z + rimRadius * Math.cos(a),
      };
      const s = cam.screen(point);
      const hit = cam.pointerAngle(s.x, s.y, false);
      assert.notEqual(hit, null);
      maxError = Math.max(maxError, Math.abs(wrap(hit - a)));
      if (look === 0) assert.ok(s.x > 0 && s.x < w && s.y > 0 && s.y < h, 'entire grip fits the forward view');
      hits++;
    }
    const hub = cam.screen(wheel);
    assert.equal(cam.pointerAngle(hub.x, hub.y, false), null);
    for (const gauge of Object.values(gauges)) {
      const dial = cam.screen({ x: instrumentX, y: 0.508, z: gauge.z });
      if (look === 0) assert.equal(cam.pointerAngle(dial.x, dial.y, false), null, 'gauge axis clear of rubber');
    }
    for (const [yaw, pitch, roll] of [
      [0, 0, 0],
      [1.2, -0.19, 0.13],
      [-0.56, 0.21, -0.27],
      [2, -1.03, 0.67],
    ]) {
      const q = изУглов(yaw, pitch, roll),
        sight = worldSight(cam, q);
      const horizon = Math.max(-h * 0.25, Math.min(1.25 * h, cam.cy + cam.f * Math.tan(sight.pitch)));
      for (const p of [wheel, { x: 5, y: -0.64, z: 0.7 }, { x: 40, y: 4, z: 2 }]) {
        const d = повернуть(q, { x: p.x - nivaEye.x, y: p.y - nivaEye.y, z: p.z - nivaEye.z });
        const co = Math.cos(sight.yaw),
          si = Math.sin(sight.yaw);
        const t = sight.groundPoint(co * d.z - si * d.x, co * d.x + si * d.z, -d.y, (cam.cy - horizon) / cam.f);
        const x = (cam.f * t.x) / t.d,
          y = horizon - cam.cy + (cam.f * t.y) / t.d;
        const expected = cam.screen(p);
        near(cam.cx + x * Math.cos(sight.roll) - y * Math.sin(sight.roll), expected.x);
        near(cam.cy + x * Math.sin(sight.roll) + y * Math.cos(sight.roll), expected.y);
      }
    }
  }
}
assert.ok(maxError < 1e-10);
const view = cabinCamera(695, 543, 0);
const level = view.screen({ x: 100, y: nivaEye.y, z: wheel.z });
const topRim = view.screen(wheelPoint(0, -rimRadius - rimTube));
assert.ok(topRim.y - level.y > 0.12 * 543, 'road band above the wheel');

// Moving the camera while the pointer is captured must contribute zero turn.
let camera = view,
  delta = 0,
  held = false;
const rim = {
  setPointerCapture() {},
  hasPointerCapture() {
    return false;
  },
};
bindRim(
  rim,
  (h) => (held = h),
  (d) => (delta += d),
  (e, holding) => camera.pointerAngle(e.clientX, e.clientY, holding),
);
const event = (p) => ({ clientX: p.x, clientY: p.y, pointerId: 1, button: 0, preventDefault() {} });
const start = event(view.screen(wheelPoint(rimRadius, 0)));
rim.onpointerdown(start);
assert.ok(held);
camera = cabinCamera(695, 543, -0.4);
rim.onpointermove(start);
near(delta, 0);
rim.onpointerup(start);
assert.equal(held, false);

let handGap = Infinity,
  transfers = 0,
  maxJump = 0;
for (const hz of [15, 30, 60])
  for (const rate of [3, 9, 18]) {
    const pose = new WheelGripPose();
    pose.hold(-2.77, 0);
    let angle = 0;
    for (const direction of [1, -1, 1])
      for (let i = 0; i < Math.ceil((8 * hz) / rate); i++) {
        const previous = [...pose.angles],
          lead = pose.active,
          step = (direction * rate) / hz;
        pose.step((angle += step), 1 / hz);
        if (pose.active !== lead) {
          transfers++;
          const jump = Math.abs(wrap(pose.angles[pose.active] - previous[pose.active]));
          maxJump = Math.max(maxJump, jump / Math.abs(step));
          assert.ok(jump <= Math.abs(step) * 2.5, 'receiving hand follows the moving rim through transfer');
        }
        const palms = [];
        for (const [i, side] of [
          [0, -1],
          [1, 1],
        ]) {
          const frame = palmFrame(pose.angles[i], side, pose.lift[i]);
          palms.push(frame(0, 0));
          for (const u of [-0.05, 0.04])
            for (const v of [-0.047, 0.065]) handGap = Math.min(handGap, clearance(frame(u, v)));
          const wrist = frame(-0.025, 0.046),
            arm = armPose(wrist, side);
          near(distance(arm.shoulder, arm.elbow), 0.315);
          near(distance(wrist, arm.elbow), 0.28);
        }
        assert.ok(distance(...palms) > 0.055, 'hands occupy distinct sections of rubber');
      }
  }
assert.ok(handGap > 0.015);
console.log({
  hubNormalMm: Math.round(clearance(wheel) * 1000),
  rubberNormalMm: +(rubberGap * 1000).toFixed(2),
  dashNormalMm: +(dashGap * 1000).toFixed(2),
  handEnvelopeMm: +(handGap * 1000).toFixed(2),
  projectedHits: hits,
  maxAngularErrorRad: maxError,
  transfers,
  maxTransferToRimStep: +maxJump.toFixed(2),
});
