import { точкаКузова, type Car } from './car.ts';
import { cross, dot, scale, вОсиКузова, повернуть, type Вектор } from './contact-math.ts';
import { bodyInertia, доНоса, type Passport } from './passport.ts';

export function atPoint(car: Car, p: Passport, point: Вектор, n: Вектор) {
  const r = { x: point.x - car.x, y: point.y - car.y, z: point.z - car.z };
  const lever = cross(r, n), local = вОсиКузова(car.q, lever), inertia = bodyInertia(p);
  const angular = повернуть(car.q, { x: local.x / inertia.x, y: local.y / inertia.y, z: local.z / inertia.z });
  const speed = car.vx * n.x + car.vy * n.y + car.vz * n.z + dot(lever, car.вращение);
  return { angular, inverseMass: 1 / p.mass + dot(lever, angular), speed };
}
export function applyImpulse(car: Car, p: Passport, n: Вектор, angular: Вектор, impulse: number): void {
  car.vx += n.x * impulse / p.mass;
  car.vy += n.y * impulse / p.mass;
  car.vz += n.z * impulse / p.mass;
  car.вращение.x += angular.x * impulse;
  car.вращение.y += angular.y * impulse;
  car.вращение.z += angular.z * impulse;
}

/** Та же опорная коробка в осях машины, которой кузов упирается в грунт. */
function hull(car: Car, p: Passport) {
  const floor = p.clearance ?? 0.18;
  const center = точкаКузова(car, доНоса(p) - p.length / 2, (p.height + floor) / 2 - p.cgHeight, 0);
  const basis = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }];
  return { center, axes: basis.map(axis => повернуть(car.q, axis)),
    size: [p.length / 2, (p.height - floor) / 2, p.width / 2 - 0.12] };
}
type Hull = ReturnType<typeof hull>;
const delta = (a: Вектор, b: Вектор): Вектор => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const reach = (box: Hull, n: Вектор) => box.size.reduce((sum, extent, i) => sum + extent * Math.abs(dot(n, box.axes[i])), 0);

/** Опорная точка грани/ребра/вершины со стороны другой машины. */
function facing(box: Hull, direction: Вектор, other: Вектор): Вектор {
  const point = { ...box.center };
  const toward = delta(other, box.center);
  for (let i = 0; i < 3; i++) {
    const axis = box.axes[i], component = dot(axis, direction), half = box.size[i];
    const offset = Math.abs(component) > 1e-5 ? Math.sign(component) * half
      : Math.max(-half, Math.min(half, dot(axis, toward)));
    point.x += axis.x * offset; point.y += axis.y * offset; point.z += axis.z * offset;
  }
  return point;
}

/** SAT по трём осям каждого кузова и девяти парам рёбер (Gottschalk et al.,
 * OBBTree). Слабина троса и односторонний контакт бамперов независимы. */
export function resolveBodyPair(a: Car, p: Passport, b: Car, other: Passport): void {
  // В обычном режиме буксировки между бамперами несколько метров.
  const radius = (v: Passport) => Math.hypot(Math.max(доНоса(v), v.length - доНоса(v)),
    Math.max(v.height - v.cgHeight, v.cgHeight), v.width / 2);
  const centers = delta(b, a);
  if (dot(centers, centers) > (radius(p) + radius(other)) ** 2) return;
  const first = hull(a, p), second = hull(b, other), separation = delta(second.center, first.center);
  const axes = [...first.axes, ...second.axes];
  for (const u of first.axes) for (const v of second.axes) axes.push(cross(u, v));
  let depth = Infinity, normal = axes[0];
  for (const axis of axes) {
    const norm = Math.sqrt(dot(axis, axis));
    if (norm < 1e-7) continue;
    const amount = dot(separation, axis);
    const overlap = (reach(first, axis) + reach(second, axis) - Math.abs(amount)) / norm;
    if (overlap <= 0) return;
    if (overlap < depth) { depth = overlap; normal = scale(axis, (amount >= 0 ? 1 : -1) / norm); }
  }
  const u = facing(first, normal, second.center), v = facing(second, scale(normal, -1), first.center);
  const hit = { x: (u.x + v.x) / 2, y: (u.y + v.y) / 2, z: (u.z + v.z) / 2 };
  const left = atPoint(a, p, hit, normal), right = atPoint(b, other, hit, normal);
  const impulse = Math.max(0, (left.speed - right.speed) / (left.inverseMass + right.inverseMass));
  applyImpulse(a, p, normal, left.angular, -impulse);
  applyImpulse(b, other, normal, right.angular, impulse);
  // Пересечение исправляется отдельно от скорости, чтобы кузова не подпрыгивали.
  const push = scale(normal, depth / (p.mass + other.mass));
  a.x -= push.x * other.mass; a.y -= push.y * other.mass; a.z -= push.z * other.mass;
  b.x += push.x * p.mass; b.y += push.y * p.mass; b.z += push.z * p.mass;
}
