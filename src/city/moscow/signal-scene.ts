import * as THREE from 'three';
import type { P } from './geometry.ts';
import { Lamp, localSignalTime, pedestrianLamp, phaseAt, vehicleLamp, type JunctionSignal, type SignalHead } from './junction-signals.ts';
import type { Instances } from './scene-geometry.ts';

/** Lens sprites use flat emissive colors, with three instanced batches for the whole district. */
export function signalScene(
  signals: JunctionSignal[], enabled: boolean, props: Instances, groundAt: (pole: P) => number,
) {
  const group = new THREE.Group();
  group.name = 'moscow-signal-lamps';
  const carCount = signals.reduce((n, s) => n + s.approaches.reduce((a, v) => a + v.heads.length, 0), 0);
  const walkCount = signals.reduce((n, s) => n + s.crossings.reduce((a, v) => a + v.heads.length, 0), 0);
  if (!carCount) return { group, update: (_time: number) => {} };
  const bulbMaterial = new THREE.MeshBasicMaterial({ toneMapped: false });
  const bulbs = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 16), bulbMaterial, carCount * 3);
  const wait = new THREE.InstancedMesh(pedestrianShape(false), bulbMaterial, walkCount);
  const go = new THREE.InstancedMesh(pedestrianShape(true), bulbMaterial, walkCount);
  bulbs.name = 'T.1 lenses';
  wait.name = 'P.1 stop';
  go.name = 'P.1 walk';
  group.add(bulbs, wait, go);
  const bright = [new THREE.Color('#ff2729'), new THREE.Color('#ffb32a'), new THREE.Color('#28ed68')];
  const dark = [new THREE.Color('#361817'), new THREE.Color('#392c17'), new THREE.Color('#143323')];
  const poles = new Set<string>(), matrix = new THREE.Matrix4();
  const vehicleBits = [Lamp.Red, Lamp.Amber, Lamp.Green];
  let carIndex = 0, walkIndex = 0;
  const slots = signals.map((signal) => {
    const cars = signal.approaches.map((approach) => {
      const first = carIndex;
      for (const head of approach.heads) place(head, false);
      return { id: approach.groupId, first, end: carIndex, mask: -1 };
    });
    const walks = signal.crossings.map((crossing) => {
      const first = walkIndex;
      for (const head of crossing.heads) place(head, true);
      return { id: crossing.crossingId, first, end: walkIndex, mask: -1 };
    });
    return { signal, cars, walks };
  });
  // Color buffers are allocated once, with the instance transforms fixed at construction.
  update(0);
  for (const mesh of [bulbs, wait, go]) {
    mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    mesh.computeBoundingSphere();
  }
  return { group, update: enabled ? update : (_seconds: number) => {} };

  function place(head: SignalHead, pedestrian: boolean) {
    const { pole, facing, bottomM } = head;
    const ground = groundAt(pole);
    const yaw = Math.atan2(facing.x, facing.z);
    const bodyH = pedestrian ? 0.57 : 0.88;
    const bodyW = pedestrian ? 0.29 : 0.33;
    const poleId = pole.x + '/' + pole.z;
    if (!poles.has(poleId)) {
      poles.add(poleId);
      const h = bottomM + bodyH * 0.77;
      props.add('trunk', { ...pole, y: ground + h / 2 }, { x: 0.13, y: h, z: 0.13 }, '#737b7d');
      props.add('trunk', { ...pole, y: ground + 0.045 }, { x: 0.2, y: 0.09, z: 0.2 }, '#5b6161');
    }
    const at = (out: number, y: number, side = 0) => ({
      x: pole.x + facing.x * out + facing.z * side,
      y: ground + bottomM + y,
      z: pole.z + facing.z * out - facing.x * side,
    });
    const box = (out: number, y: number, w: number, h: number, d: number, color: string, side = 0) =>
      props.add('box', at(out, y, side), { x: w, y: h, z: d }, color, yaw);
    box(0.10, bodyH / 2, bodyW, bodyH, 0.18, '#2b2e2f');
    if (!pedestrian) box(0.025, bodyH / 2, 0.41, 0.96, 0.038, '#444a4a');
    const y = pedestrian ? [0.435, 0.16] : [0.733, 0.44, 0.15];
    for (const level of y) {
      // The visor casts a recognizable silhouette over each individual lens.
      box(0.234, level + 0.091, 0.235, 0.035, 0.16, '#202426');
      for (const side of [-1, 1])
        box(0.219, level + 0.045, 0.026, 0.105, 0.13, '#23282a', side * 0.105);
    }
    function lens(mesh: THREE.InstancedMesh, i: number, level: number, radius: number) {
      const p = at(0.195, level);
      matrix.makeRotationY(yaw).multiplyScalar(radius);
      matrix.elements[15] = 1;
      matrix.setPosition(p.x, p.y, p.z);
      mesh.setMatrixAt(i, matrix);
    }
    if (pedestrian) {
      const i = walkIndex++;
      for (const level of y) box(0.195, level, 0.21, 0.21, 0.007, '#171b1b');
      // Keep symbols above the dark square apertures on both faces.
      matrix.makeRotationY(yaw).multiplyScalar(0.088);
      matrix.elements[15] = 1;
      const r = at(0.201, y[0]), g = at(0.201, y[1]);
      wait.setMatrixAt(i, matrix.setPosition(r.x, r.y, r.z));
      go.setMatrixAt(i, matrix.setPosition(g.x, g.y, g.z));
    } else {
      for (let i = 0; i < 3; i++) lens(bulbs, carIndex * 3 + i, y[i], 0.093);
      carIndex++;
    }
  }

  function update(seconds: number) {
    let carDirty = false, pedDirty = false;
    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s];
      const t = localSignalTime(slot.signal, seconds), phase = phaseAt(slot.signal, t);
      for (let c = 0; c < slot.cars.length; c++) {
        const car = slot.cars[c];
        const mask = vehicleLamp(phase, car.id, enabled);
        if (car.mask === mask) continue;
        car.mask = mask;
        for (let i = car.first; i < car.end; i++)
          for (let k = 0; k < 3; k++) bulbs.setColorAt(i * 3 + k, mask & vehicleBits[k] ? bright[k] : dark[k]);
        carDirty = true;
      }
      for (let w = 0; w < slot.walks.length; w++) {
        const walk = slot.walks[w];
        const mask = pedestrianLamp(phase, walk.id, t, enabled);
        if (walk.mask === mask) continue;
        walk.mask = mask;
        for (let i = walk.first; i < walk.end; i++) {
          wait.setColorAt(i, mask & Lamp.Red ? bright[0] : dark[0]);
          go.setColorAt(i, mask & Lamp.Green ? bright[2] : dark[2]);
        }
        pedDirty = true;
      }
    }
    if (carDirty) bulbs.instanceColor!.needsUpdate = true;
    if (pedDirty) {
      wait.instanceColor!.needsUpdate = true;
      go.instanceColor!.needsUpdate = true;
    }
  }
}

/** Standing and walking symbols use a low-poly head and filled silhouettes. */
function pedestrianShape(walk: boolean) {
  const stem = new THREE.Shape();
  const outline = walk
    ? [[-0.58,-0.83],[-0.20,-0.13],[-0.23,0.19],[-0.55,-0.16],[-0.72,-0.02],[-0.28,0.54],
      [0.12,0.50],[0.44,0.12],[0.72,0.02],[0.67,-0.19],[0.28,-0.15],[0.06,0.05],
      [0.10,-0.25],[0.54,-0.79],[0.35,-0.92],[-0.04,-0.48],[-0.37,-0.94]]
    : [[-0.61,0.04],[-0.52,0.42],[-0.25,0.51],[0.25,0.51],[0.52,0.42],[0.61,0.04],
      [0.41,-0.05],[0.29,0.21],[0.29,-0.89],[0.08,-0.89],[0,-0.29],[-0.08,-0.89],
      [-0.29,-0.89],[-0.29,0.21],[-0.41,-0.05]];
  stem.moveTo(outline[0][0], outline[0][1]);
  for (const [x, y] of outline.slice(1)) stem.lineTo(x, y);
  stem.closePath();
  const head = new THREE.Shape();
  head.absarc(walk ? 0.07 : 0, 0.76, 0.18, 0, Math.PI * 2, false);
  return new THREE.ShapeGeometry([head, stem], 8);
}
