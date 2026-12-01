import type { Wheel } from './car.ts';

/** У трёх открытых симметричных дифференциалов скорость входа равна
 * средней скорости четырёх колёс. Инерция мотора действует на эту среднюю:
 * переброс оборотов между колёсами сам по себе маховик не ускоряет. */
export function coupleAwd(
  wheels: Wheel[], changes: number[], brakeSteps: number[], reflectedInertia: number, locked: boolean,
): void {
  const invFront = 1 / wheels[0].inertia, invRear = 1 / wheels[2].inertia;
  const carrierInv = (invFront + invRear) / 8;
  const change = (changes[0] + changes[1] + changes[2] + changes[3]) / 4;
  const coupling = reflectedInertia / (1 + reflectedInertia * carrierInv);
  const reaction = coupling * change / 4;
  for (let i = 0; i < 4; i++) {
    const spin = wheels[i].spin + changes[i] - reaction / wheels[i].inertia;
    wheels[i].spin = Math.sign(spin) * Math.max(0, Math.abs(spin) - brakeSteps[i]);
  }
  if (!locked) return;

  // Муфта связывает два водила, не полуоси. Одинаковый по модулю
  // импульс приложен к переднему и заднему валу в разные стороны.
  const difference = (wheels[0].spin + wheels[1].spin - wheels[2].spin - wheels[3].spin) / 2;
  const crossTerm = (invFront - invRear) / 4;
  const effectiveInv = (invFront + invRear) / 2 - coupling * crossTerm ** 2;
  const impulse = -difference / effectiveInv;
  for (let i = 0; i < 4; i++) {
    const direction = i < 2 ? 0.5 : -0.5;
    wheels[i].spin += impulse * (direction - coupling * crossTerm / 4) / wheels[i].inertia;
  }
}
