import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateDistrict, type District } from '../src/city/moscow/district.ts';
import { dist, inside, project, type P } from '../src/city/moscow/geometry.ts';
import { Lamp, localSignalTime, pedestrianLamp, phaseAt, vehicleLamp } from '../src/city/moscow/junction-signals.ts';
import { russianTraffic } from '../src/city/moscow/ru-traffic.ts';
import { Instances } from '../src/city/moscow/scene-geometry.ts';
import { signalScene } from '../src/city/moscow/signal-scene.ts';

const dot = (a: P, b: P) => a.x * b.x + a.z * b.z;
const sub = (a: P, b: P) => ({ x: a.x - b.x, z: a.z - b.z });
const right = (u: P) => ({ x: -u.z, z: u.x });

function checkPlan(plan: District) {
  assert.ok(plan.signals.length > 0 && plan.signals.length < plan.junctions.length);
  const controlled = new Set<string>();
  const allPoles: P[] = [];
  for (const signal of plan.signals) {
    const j = plan.junctions.find((j) => j.id === signal.junctionId)!;
    assert.equal(j.signalId, signal.id);
    assert.equal(j.control, 'signal');
    assert.equal(j.rule, signal.fallbackRule);
    assert.deepEqual(signal.approaches.map((a) => a.groupId).sort(), j.approaches.map((a) => a.incoming).sort());
    assert.ok(j.approaches.every((a) => plan.streets[a.streetIndex].kind !== 'lane'));
    assert.ok(signal.crossings.length >= 2);
    for (const a of signal.approaches) {
      const group = plan.groups.find((g) => g.id === a.groupId)!;
      const road = plan.streets[a.streetIndex];
      const cross = plan.crossings.find((c) => c.id === a.crossingId);
      assert.equal(a.heads.length, 2);
      const mark = plan.markings.find((m) => m.id === a.stopLineId)!;
      assert.equal(mark.code, '1.12');
      assert.deepEqual(mark.groupIds, [a.groupId]);
      for (const p of mark.polygons.flat()) {
        const lateral = dot(sub(p, mark.at), right(group.travel));
        assert.ok(lateral > 0 && lateral < road.width / 2);
        if (cross) assert.ok(dot(sub(cross.at, p), group.travel) > cross.width / 2 + 1);
      }
      for (const head of a.heads) assert.ok(dot(head.facing, group.travel) < -0.999);
      const roadHead = a.heads[0];
      const gap = dot(sub(roadHead.pole, mark.at), group.travel);
      assert.ok(gap >= 3 && gap <= 10);
      assert.ok(dot(sub(roadHead.pole, mark.at), right(group.travel)) > road.width / 2);
      assert.ok(!plan.markings.some((m) => m.ownerId === j.id && m.kind === 'yield-line'));
    }

    for (const c of signal.crossings) {
      const cross = plan.crossings.find((x) => x.id === c.crossingId)!;
      const approach = signal.approaches.find((a) => a.groupId === c.incomingGroupId)!;
      assert.equal(cross.signalId, signal.id);
      assert.equal(cross.rule, 'yield-to-pedestrians');
      assert.equal(cross.control, 'signal');
      assert.equal(approach.crossingId, cross.id);
      assert.deepEqual(c.groupIds, cross.groupIds);
      assert.ok(!controlled.has(cross.id), 'Одна зебра получила два контроллера');
      controlled.add(cross.id);
      const span = sub(cross.curbs[1], cross.curbs[0]);
      const size = dist(...cross.curbs);
      for (const h of c.heads.filter((h) => h.mount === 'curb')) {
        const side = dot(sub(h.pole, cross.at), span) / size;
        assert.ok(Math.abs(side) > size / 2 + 0.5);
        assert.ok(side * dot(span, h.facing) < 0);
      }
      assert.equal(c.heads.filter((h) => h.mount === 'curb').length, 2);
      const group = plan.groups.find((g) => g.id === c.incomingGroupId)!;
      if (group.laneOffsets.length > 2) assert.equal(c.heads.filter((h) => h.mount === 'median').length, 2);
    }

    const unique = new Set<string>();
    for (const a of [...signal.approaches, ...signal.crossings]) for (const h of a.heads) {
      const key = h.pole.x + '/' + h.pole.z;
      if (unique.has(key)) continue; // One island support has two pedestrian heads.
      unique.add(key);
      assert.ok(!allPoles.some((q) => dist(q, h.pole) < 0.61));
      assert.ok(!plan.ramps.some((r) => inside(h.pole, r.poly)));
      assert.ok(!plan.buildings.some((b) => inside(h.pole, b.poly)));
      allPoles.push(h.pole);
      for (const c of plan.crossings) {
        const span = sub(c.curbs[1], c.curbs[0]), q = sub(h.pole, c.at), size = dist(...c.curbs);
        const along = Math.abs(dot(right(span), q)) / size;
        const across = Math.abs(dot(span, q)) / size;
        assert.ok(along >= c.width / 2 + 0.4 || across > size / 2 + 2.5);
      }
      if (h.mount === 'curb') {
        assert.ok(plan.streets.every((s) => dist(h.pole, project(h.pole, s.a, s.b)) > s.width / 2 + 0.36));
      } else {
        assert.ok(plan.medians.some((m) => dist(h.pole, project(h.pole, m.a, m.b)) < m.widthM / 2 - 0.2));
      }
    }

    const green = new Set<string>();
    for (let k = 0; k < signal.phases.length; k++) {
      const p = signal.phases[k], previous = signal.phases.at(k - 1)!;
      assert.equal(p.startS, k ? previous.endS : 0);
      assert.equal(phaseAt(signal, p.startS), p);
      assert.equal(phaseAt(signal, p.endS - 0.001), p);
      if (p.kind === 'red-amber') assert.equal(previous.kind, 'all-red');
      if (p.kind === 'amber') assert.equal(p.endS - p.startS, 3);
      if (p.kind === 'all-red') assert.ok(p.endS - p.startS >= 2);
      if (p.kind === 'vehicle-green') {
        assert.equal(previous.kind, 'red-amber');
        green.add(p.vehicleGroupId!);
      }
      if (p.kind === 'walk') assert.equal(previous.kind, 'all-red');
      if (p.kind === 'walk-flash') {
        const id = signal.crossings[0].crossingId;
        assert.equal(p.endS - p.startS, 3);
        assert.equal(pedestrianLamp(p, id, p.startS + 0.25, true), Lamp.Green);
        assert.equal(pedestrianLamp(p, id, p.startS + 0.75, true), Lamp.Off);
      }
      const cars = signal.approaches.map((a) => vehicleLamp(p, a.groupId, true));
      const people = signal.crossings.map((c) => pedestrianLamp(p, c.crossingId, p.startS, true));
      assert.ok(cars.filter((v) => v !== Lamp.Red).length <= 1);
      assert.ok(!people.includes(Lamp.Green) || cars.every((v) => v === Lamp.Red));
    }
    assert.equal(green.size, signal.approaches.length);
    assert.equal(signal.phases.at(-1)!.endS, signal.cycleS);
    assert.equal(localSignalTime(signal, -signal.offsetS), 0);
    assert.equal(localSignalTime(signal, signal.cycleS - signal.offsetS), 0);
  }
  for (const j of plan.junctions) {
    if (j.signalId) continue;
    assert.ok(j.rule === 'equal' || j.rule === 'priority');
    assert.ok(!plan.signals.some((s) => s.junctionId === j.id));
  }
}

for (const mode of ['city', 'center', 'micro', 'estate'] as const) {
  const plan = generateDistrict(mode, 42);
  checkPlan(plan);
  console.log(mode, plan.signals.length + '/' + plan.junctions.length, 'регулируемых узлов');
}

const plan = generateDistrict('city', 42);
const off = generateDistrict('city', 42, 'auto', false);
const baseline = russianTraffic(off.streets, off.links.filter((l) => l.kind === 'crossing'), off.links);
assert.deepEqual(off.signals, plan.signals);
assert.deepEqual(off.humps, plan.humps);
assert.deepEqual(off.signs, plan.signs);
const humpOwners = new Set(off.humps.map((h) => 'hump-' + h.crossingId));
const humpSigns = off.signs.filter((s) => humpOwners.has(s.ownerId));
assert.equal(humpSigns.length, 4 * off.humps.length);
assert.deepEqual(off.signs, [...baseline.signs, ...humpSigns]);
assert.deepEqual(off.markings, baseline.markings);
assert.deepEqual(off.groups, baseline.groups);
assert.ok(off.junctions.every((j) => j.control === j.rule));
assert.ok(off.crossings.every((c) => c.control === c.rule));
assert.deepEqual(off.junctions.map(({ signalId: _id, control: _control, ...j }) => j), baseline.junctions);
assert.deepEqual(JSON.parse(JSON.stringify(plan)).signals, plan.signals);

const signal = plan.signals[0];
const pass = signal.phases.find((p) => p.kind === 'vehicle-green')!;
const request = signal.phases.find((p) => p.kind === 'walk')!;
const scene = signalScene([signal], true, new Instances(), () => 0);
const lamps = scene.group.children as THREE.InstancedMesh[];
assert.equal(lamps.length, 3);
const identity = lamps.map((m) => [m.instanceMatrix, m.instanceColor]);
scene.update(pass.startS - signal.offsetS + 0.25);
const versions = lamps.map((m) => m.instanceColor!.version);
scene.update(pass.startS - signal.offsetS + 0.5);
assert.deepEqual(lamps.map((m) => m.instanceColor!.version), versions);
const color = new THREE.Color();
lamps[0].getColorAt(2, color);
assert.equal(color.getHexString(), '28ed68');
scene.update(request.startS - signal.offsetS + 0.25);
lamps[0].getColorAt(0, color);
assert.equal(color.getHexString(), 'ff2729');
lamps[2].getColorAt(0, color);
assert.equal(color.getHexString(), '28ed68');
for (const [i, mesh] of lamps.entries()) {
  assert.equal(mesh.instanceMatrix, identity[i][0]);
  assert.equal(mesh.instanceColor, identity[i][1]);
}
const dark = signalScene([signal], false, new Instances(), () => 0);
dark.update(23);
(dark.group.children[0] as THREE.InstancedMesh).getColorAt(0, color);
assert.equal(color.getHexString(), '361817');
console.log('Геометрия, границы фаз, режим без сигнализации и повторное использование буферов проверены.');
