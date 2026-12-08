import * as T from 'three';
import { Assembly, materials } from './kit.ts';
import { body } from './body.ts';
import { cabin } from './cabin.ts';
import { runningGear } from './chassis.ts';
import type { Car } from '../car.ts';

export function sedanB() {
  const root = new T.Group(),
    assembly = new Assembly(),
    m = materials();
  root.name = 'Liveborn.Sedan.B';
  body(root, assembly, m);
  const { steering, needles } = cabin(root, assembly, m);
  const wheels = runningGear(root, assembly, m);
  const reflective = Object.values(m)
    .filter(material => material.envMap)
    .map(material => ({ material, day: material.reflectivity }));
  function setNightReflections(night: boolean) {
    for (const { material, day } of reflective) material.reflectivity = day * (night ? 0.026 : 1);
  }
  function update(car: Car, speed: number, handwheel: number) {
    wheels(car.wheels);
    steering.rotation.z = -handwheel;
    const angle = (fraction: number) => (-(135 + 270 * T.MathUtils.clamp(fraction, 0, 1)) * Math.PI) / 180;
    needles[0].rotation.z = angle(car.rpm / 7000);
    needles[1].rotation.z = angle((Math.abs(speed) * 3.6) / 180);
  }
  return { root, assembly, update, setNightReflections };
}
