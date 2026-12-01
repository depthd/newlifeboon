import type { Car } from '../car/car.ts';
import type { Passport } from '../car/passport.ts';
import { resizeCanvas } from './view.ts';

export function drawSuspension(canvas: HTMLCanvasElement, car: Car, passport: Passport) {
  const { ctx, w, h } = resizeCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const cell = w / car.wheels.length;
  const names = ['Пер. лев.', 'Пер. пр.', 'Зад. лев.', 'Зад. пр.'];
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  car.wheels.forEach((wheel, i) => {
    const x = (i + 0.5) * cell;
    const bottom = h - 24, range = Math.max(1, h - 46);
    const compression = Math.min(1, Math.max(0, wheel.travel / passport.suspension.travel));
    const loaded = wheel.load > 1;
    ctx.fillStyle = '#34413b'; ctx.fillRect(x - 6, bottom - range, 12, range);
    ctx.fillStyle = loaded ? '#dafe63' : '#ffae72';
    ctx.fillRect(x - 6, bottom - range * compression, 12, Math.max(2, range * compression));
    ctx.fillStyle = '#d9e3d8';
    ctx.fillText(loaded ? Math.round(wheel.travel * 1000) + ' мм' : 'вывес', x, 14);
    ctx.fillText(names[i], x, h - 7);
  });
}
