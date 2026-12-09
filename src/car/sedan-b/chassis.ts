import * as T from 'three';
import type { Wheel } from '../car.ts';
import { LOGAN } from '../passport.ts';
import { wheelFrame } from '../suspension-geometry.ts';
import { Assembly, Skin, P, V, steps, type Finish } from './kit.ts';

const bodyLocal = { x: 0, y: 0, z: 0, q: { x: 0, y: 0, z: 0, w: 1 } };
const Y = V(0, 1, 0);

function roadWheel(g: Skin, m: Finish, s: number, r: number) {
  const turn = (rz: number[][], mat: T.Material) => {
    const geo = new T.LatheGeometry(
      rz.map(([rad, z]) => new T.Vector2(rad, z * s)),
      48,
    );
    geo.rotateX(Math.PI / 2);
    g.geo(geo, mat);
  };
  turn(
    [
      [0.183, -0.068],
      [0.201, -0.084],
      [0.264, -0.092],
      [0.289, -0.084],
      [r, -0.066],
      [r, 0.066],
      [0.289, 0.084],
      [0.264, 0.092],
      [0.201, 0.084],
      [0.183, 0.068],
      [0.183, -0.068],
    ],
    m.rubber,
  );
  turn(
    [
      [0.173, -0.069],
      [0.185, -0.068],
      [0.188, 0.07],
      [0.184, 0.084],
      [0.176, 0.087],
      [0.169, 0.073],
      [0.161, 0.067],
    ],
    m.steel,
  );
  for (const z of [-0.043, 0, 0.043])
    turn(
      [
        [r, z - 0.0018],
        [r + 0.0003, z],
        [r, z + 0.0018],
      ],
      m.seal,
    );
  // A stamped, dished wheel with real vent apertures and four raised wheel bolts.
  const shape = new T.Shape();
  shape.absarc(0, 0, 0.174, 0, Math.PI * 2, false);
  for (let i = 0; i < 12; i++) {
    const angle = (Math.PI * 2 * i) / 12,
      hole = new T.Path();
    hole.absellipse(
      0.134 * Math.cos(angle),
      0.134 * Math.sin(angle),
      0.013,
      0.018,
      0,
      Math.PI * 2,
      true,
      angle,
    );
    shape.holes.push(hole);
  }
  const dish = new T.ShapeGeometry(shape, 16);
  const position = dish.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const r = Math.hypot(position.getX(i), position.getY(i));
    position.setZ(i, s * (0.064 + 0.024 * (1 - r / 0.174) ** 2 - 0.013 * Math.sin((r / 0.174) * Math.PI)));
  }
  dish.computeVertexNormals();
  g.geo(dish, m.steel);
  turn(
    [
      [0.086, 0.072],
      [0.074, 0.089],
      [0.051, 0.095],
      [0.047, 0.096],
    ],
    m.steel,
  );
  g.rod(V(0, 0, s * 0.081), V(0, 0, s * 0.098), 0.045, m.trim, 24);
  for (let i = 0; i < 4; i++) {
    const x = 0.061 * Math.cos((i * Math.PI) / 2 + 0.24),
      y = 0.061 * Math.sin((i * Math.PI) / 2 + 0.24);
    g.rod(V(x, y, s * 0.081), V(x, y, s * 0.094), 0.009, m.iron, 6);
  }
  g.rod(V(0.135, 0.095, s * 0.067), V(0.137, 0.099, s * 0.089), 0.004, m.seal, 6);
}

function corner(root: T.Group, a: Assembly, m: Finish, i: number) {
  const front = i < 2,
    s = i % 2 ? 1 : -1,
    id = ['FL', 'FR', 'RL', 'RR'][i];
  const t = LOGAN.свесПеред + (front ? 0 : LOGAN.wheelbase);
  const nominal = P(t, LOGAN.wheelFront.radius, (s * (front ? LOGAN.trackFront : LOGAN.trackRear)) / 2);
  const carrier = new T.Group();
  carrier.name = 'carrier.' + id;
  carrier.position.copy(nominal);
  root.add(carrier);
  const disk = new Skin(carrier);
  disk.rod(V(0, 0, -0.071 * s), V(0, 0, 0.042 * s), front ? 0.111 : 0.127, m.iron, 32);
  disk.rod(V(0, 0, 0.042 * s), V(0, 0, 0.049 * s), 0.06, m.bezel, 24);
  disk.finish();
  const roll = new T.Group();
  roll.name = 'spindle.' + id;
  carrier.add(roll);
  const rim = a.mount(roll, 'wheel.' + id, 'Колесо ' + id, V());
  const skin = new Skin(rim);
  roadWheel(skin, m, s, LOGAN.wheelFront.radius);
  skin.finish();
  const armMount = front ? P(t, 0.281, 0.36 * s) : P(t - 0.43, 0.295, 0.58 * s);
  const arm = a.mount(root, 'arm.' + id, (front ? 'Нижний рычаг ' : 'Продольный рычаг ') + id, armMount);
  const armSkin = new Skin(arm);
  // Local +Y reaches from the bushing to the upright. A second branch forms the front wishbone.
  armSkin.rod(V(), V(0, 1), 0.024, m.iron);
  if (front) {
    armSkin.rod(V(0.155, 0, 0), V(0, 0.92, 0), 0.021, m.iron);
    armSkin.rod(V(0.155, 0, 0), V(), 0.019, m.iron);
  }
  armSkin.finish();
  const top = P(t + (front ? 0.026 : 0.072), front ? 0.716 : 0.686, (front ? 0.563 : 0.536) * s);
  const damper = a.mount(root, 'damper.' + id, 'Амортизатор ' + id, top);
  const damperSkin = new Skin(damper);
  damperSkin.rod(V(), V(0, 0.64), 0.027, m.iron);
  damperSkin.rod(V(0, 0.64), V(0, 1), 0.012, m.silver);
  damperSkin.finish();
  const springTop = front ? top : P(t - 0.083, 0.662, 0.478 * s);
  const spring = a.mount(root, 'spring.' + id, 'Пружина ' + id, springTop);
  const springSkin = new Skin(spring);
  const turns = steps(0, 1, 72).map((v) =>
    V(0.048 * Math.cos(v * Math.PI * 10), v, 0.048 * Math.sin(v * Math.PI * 10)),
  );
  // Generate at a physical rest length, then normalize the longitudinal coordinate once.
  const rest = 0.31;
  const path = new T.CatmullRomCurve3(turns.map((q) => V(q.x, q.y * rest, q.z)));
  const coil = new T.TubeGeometry(path, 72, 0.006, 6, false);
  coil.scale(1, 1 / rest, 1);
  springSkin.geo(coil, m.iron);
  springSkin.finish();

  const basis = new T.Matrix4(),
    forward = V(),
    up = V(),
    axle = V(),
    end = V(),
    direction = V();
  const armSocket = arm.parent!,
    damperSocket = damper.parent!,
    springSocket = spring.parent!;
  function connect(socket: T.Object3D, target: T.Vector3) {
    direction.subVectors(target, socket.position);
    socket.scale.y = direction.length();
    socket.quaternion.setFromUnitVectors(Y, direction.normalize());
  }
  function updateLinks() {
    const hub = carrier.position;
    end.copy(hub).addScaledVector(axle, -s * 0.095);
    end.y -= 0.036;
    connect(armSocket, end);
    end.copy(hub).addScaledVector(axle, -s * 0.109);
    connect(damperSocket, end);
    if (!front) {
      end.x += 0.08;
      end.z -= s * 0.106;
    }
    connect(springSocket, end);
  }
  axle.set(0, 0, 1);
  updateLinks();
  return (w: Wheel) => {
    const f = wheelFrame(bodyLocal, w);
    carrier.position.copy(f.hub);
    basis.makeBasis(forward.copy(f.forward), up.copy(f.up), axle.copy(f.axle));
    carrier.quaternion.setFromRotationMatrix(basis);
    roll.rotation.z = -w.spinAngle;
    updateLinks();
  };
}

export function runningGear(root: T.Group, a: Assembly, m: Finish) {
  const corners = [0, 1, 2, 3].map((i) => corner(root, a, m, i));
  return (wheels: Wheel[]) => corners.forEach((update, i) => update(wheels[i]));
}
