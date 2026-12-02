import { wheelFrame, type Car } from '../car/car.ts';
import type { Passport } from '../car/passport.ts';
import type { MudField } from './mud.ts';
import { resizeCanvas } from './view.ts';

/** Вертикальный срез через задние ступицы. Масштаб метра по обеим осям одинаков. */
export function drawRutSection(canvas: HTMLCanvasElement, car: Car, p: Passport, field: MudField) {
  const { ctx, w, h } = resizeCanvas(canvas);
  if (!w || !h) return;
  const wheels = car.wheels.slice(2).map(wheel => ({ wheel, ...wheelFrame(car, wheel) }));
  const [left, right] = wheels.map(frame => frame.hub);
  const cx = (left.x + right.x) / 2, cz = (left.z + right.z) / 2;
  const span = Math.hypot(right.x - left.x, right.z - left.z);
  if (span < 0.05) return;
  const dx = (right.x - left.x) / span, dz = (right.z - left.z) / span;
  const original = field.sample(cx, cz).height - field.offsetAt(cx, cz);
  const scale = Math.min(w / 2.8, h / 1.20);
  const screenY = (height: number) => h * 0.7 - (height - original) * scale;
  ctx.clearRect(0, 0, w, h);
  const surface = new Path2D(), fresh = new Path2D();
  const water: { x: number; top: number; bottom: number }[] = [];
  for (let i = 0; i <= 96; i++) {
    const px = w * i / 96, side = (px - w / 2) / scale;
    const x = cx + dx * side, z = cz + dz * side;
    const height = field.sample(x, z).height;
    const depth = field.waterAt(x, z);
    water.push({ x: px, top: screenY(height + depth), bottom: screenY(height) });
    surface[i ? 'lineTo' : 'moveTo'](px, screenY(height));
    fresh[i ? 'lineTo' : 'moveTo'](px, screenY(height - field.offsetAt(x, z)));
  }
  const ground = new Path2D(surface);
  ground.lineTo(w, h); ground.lineTo(0, h); ground.closePath();
  ctx.fillStyle = '#77533a'; ctx.fill(ground);
  ctx.lineWidth = 2; ctx.strokeStyle = '#d49b62'; ctx.stroke(surface);
  ctx.strokeStyle = '#abb5a4'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.stroke(fresh); ctx.setLineDash([]);
  ctx.fillStyle = '#438ea5a0';
  for (let i = 1; i < water.length; i++) {
    const a = water[i - 1], b = water[i];
    if (a.top === a.bottom && b.top === b.bottom) continue;
    ctx.beginPath(); ctx.moveTo(a.x, a.top); ctx.lineTo(b.x, b.top);
    ctx.lineTo(b.x, b.bottom); ctx.lineTo(a.x, a.bottom); ctx.closePath(); ctx.fill();
  }
  const points = wheels.map(({hub}) => ({ x: w / 2 + ((hub.x - cx) * dx + (hub.z - cz) * dz) * scale, y: screenY(hub.y) }));
  ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); ctx.lineTo(points[1].x, points[1].y);
  ctx.strokeStyle = '#a7b0a5'; ctx.lineWidth = 3; ctx.stroke();
  for (const [index, frame] of wheels.entries()) {
    const { x, y } = points[index], radius = frame.wheel.radius * scale, width = p.wheelRear.width * scale;
    ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.atan2(frame.axle.y, frame.axle.x * dx + frame.axle.z * dz));
    ctx.fillStyle = '#293330'; ctx.strokeStyle = '#e8e8d8'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.roundRect(-width/2, -radius, width, radius * 2, Math.min(width/3, 5));
    ctx.fill(); ctx.stroke(); ctx.restore();
  }
}
