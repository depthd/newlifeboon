import assert from 'node:assert/strict';
import { WheelGripPose } from '../src/trial/niva-wheel.ts';

const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
for (const fps of [10, 15, 30, 60]) {
  const dt = 1 / fps;
  for (const start of [-2.77, -Math.PI / 2, 0.24, Math.PI / 2]) {
    const pose = new WheelGripPose();
    const rest = [...pose.angles];
    pose.hold(start, 0);
    for (const [from, to] of [
      [0, 9.35],
      [9.35, -9.35],
      [-9.35, 0],
    ]) {
      const samples = Math.ceil(Math.abs(to - from) / (18 * dt));
      for (let n = 0; n <= samples; n++) {
        const angle = from + ((to - from) * n) / samples;
        pose.step(angle, dt);
        const lead = pose.active;
        assert.ok(lead === 0 || lead === 1);
        assert.ok(Math.abs(wrap(pose.angles[lead] - start - angle)) < 1e-8, 'loaded grip must track its point');
        assert.ok(
          (lead === 0 ? 1 : -1) * Math.cos(pose.angles[lead]) <= 0.120001,
          'the opposite hand must take the load across the centreline',
        );
        assert.equal(pose.lift[lead], 0);
      }
    }
    pose.hold(null, 0);
    for (let frame = 0; frame < fps; frame++) pose.step(0, dt);
    assert.equal(pose.active, -1);
    pose.angles.forEach((value, i) => assert.ok(Math.abs(wrap(value - rest[i])) < 1e-6));
    pose.step(0.35, dt);
    assert.ok(pose.active >= 0, 'keyboard steering moves a loaded hand');
  }
}
console.log('Niva wheel grips passed at 10, 15, 30 and 60 Hz.');
