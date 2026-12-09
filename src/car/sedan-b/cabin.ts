import * as T from 'three';
import { Assembly, Skin, P, V, steps, section, printTexture, type Finish } from './kit.ts';

const rake = 0.33;
export const sedanSeat = {
  eye: P(2.22, 1.27, -0.354),
  hub: P(1.68, 0.958, -0.354),
  rimRadiusM: 0.166,
  rimRight: V(0, 0, 1),
  rimUp: V(Math.sin(rake), Math.cos(rake), 0),
};
function faceAxes(tilt: number) {
  const horizontal = V(0, 0, 1),
    up = V(Math.sin(tilt), Math.cos(tilt), 0);
  return new T.Matrix4().makeBasis(horizontal, up, horizontal.clone().cross(up));
}
function clusterFace() {
  const texture = printTexture(768, 302, (g) => {
    g.fillStyle = '#161a1c';
    g.fillRect(0, 0, 768, 302);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [cx, max, count, label] of [
      [178, 7, 7, '×1000'],
      [590, 180, 9, 'km/h'],
    ] as const) {
      g.strokeStyle = '#808184';
      g.lineWidth = 5;
      g.beginPath();
      g.arc(cx, 151, 134, 0, Math.PI * 2);
      g.stroke();
      for (let i = 0; i <= count * 4; i++) {
        const a = ((135 + (270 * i) / (count * 4)) * Math.PI) / 180,
          major = i % 4 === 0;
        const x = Math.cos(a),
          y = Math.sin(a);
        g.strokeStyle = count === 7 && i > 23 ? '#cd6251' : '#edebe3';
        g.lineWidth = major ? 4 : 2;
        g.beginPath();
        g.moveTo(cx + 123 * x, 151 + 123 * y);
        g.lineTo(cx + (major ? 108 : 115) * x, 151 + (major ? 108 : 115) * y);
        g.stroke();
        if (major) {
          g.font = '22px sans-serif';
          g.fillStyle = '#efefec';
          g.fillText(String((i * max) / (count * 4)), cx + 89 * x, 151 + 89 * y);
        }
      }
      g.font = '16px sans-serif';
      g.fillStyle = '#b9b8ad';
      g.fillText(label, cx, 202);
    }
    g.fillStyle = '#a0784a';
    g.fillRect(321, 118, 126, 56);
    g.fillStyle = '#251f19';
    g.font = '24px monospace';
    g.fillText('000042', 384, 146);
  });
  return new T.MeshBasicMaterial({ name: 'printed instruments', map: texture });
}
function seatInsert(g: Skin, m: Finish, t: number, h: number, z: number, w: number, back: boolean) {
  const geom = new T.PlaneGeometry(w, back ? 0.385 : 0.348, 8, 6);
  // Cloth crown follows the padding; align every stripe with the seat centreline.
  const pos = geom.getAttribute('position'),
    uv = geom.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      camber = 0.012 * (1 - ((2 * x) / w) ** 2);
    const q = back ? P(t + y * 0.17 - camber, h + y, z + x) : P(t + y, h + camber, z + x);
    pos.setXYZ(i, q.x, q.y, q.z);
    uv.setXY(i, x / 0.105, y / 0.105);
  }
  geom.computeVertexNormals();
  g.geo(geom, m.fabric);
}
export function cabin(root: T.Group, a: Assembly, m: Finish) {
  for (const s of [-1, 1]) {
    const z = s * 0.36,
      id = s < 0 ? 'driver' : 'passenger';
    const g = a.panel(root, 'seat.' + id, s < 0 ? 'Сиденье водителя' : 'Сиденье пассажира', P(2.2, 0.356, z));
    for (const rail of [-0.155, 0.155]) g.box(P(2.16, 0.366, z + rail), V(0.42, 0.06, 0.03), m.iron);
    g.box(P(2.12, 0.468, z), V(0.494, 0.148, 0.495), m.cloth, 0.068);
    seatInsert(g, m, 2.13, 0.543, z, 0.34, false);
    g.box(P(2.378, 0.79, z), V(0.138, 0.53, 0.478), m.cloth, 0.058, 0.17);
    seatInsert(g, m, 2.307, 0.8, z, 0.323, true);
    for (const y of [-0.07, 0.07]) g.rod(P(2.42, 1.024, z + y), P(2.44, 1.134, z + y), 0.008, m.bezel);
    g.box(P(2.442, 1.168, z), V(0.118, 0.166, 0.224), m.cloth, 0.047, 0.12);
    g.box(P(2.26, 0.509, z - s * 0.248), V(0.048, 0.038, 0.025), m.red, 0.008);
    g.finish();
  }
  const bench = a.panel(root, 'seat.bench', 'Задний диван', P(3.0, 0.38));
  bench.box(P(2.91, 0.488), V(0.48, 0.16, 1.38), m.cloth, 0.071);
  bench.box(P(3.155, 0.783), V(0.14, 0.53, 1.37), m.cloth, 0.058, 0.17);
  for (const s of [-1, 1]) {
    const z = s * 0.435;
    seatInsert(bench, m, 2.92, 0.569, z, 0.37, false);
    seatInsert(bench, m, 3.085, 0.794, z, 0.37, true);
    for (const k of [-0.066, 0.066]) bench.rod(P(3.2, 1.03, z + k), P(3.21, 1.117, z + k), 0.007, m.bezel);
    bench.box(P(3.212, 1.145, z), V(0.113, 0.147, 0.219), m.cloth, 0.044, 0.13);
    bench.box(P(3.01, 0.578, s * 0.195), V(0.048, 0.027, 0.039), m.red, 0.007);
  }
  bench.finish();
  const floor = new Skin(root);
  floor.box(P(2.18, 0.307), V(2.18, 0.052, 1.46), m.trim);
  floor.finish();

  const dash = a.panel(root, 'dashboard', 'Передняя панель', P(1.3, 0.794));
  const cross = [-1, -0.82, -0.48, 0, 0.48, 0.82, 1],
    ts = [1.17, 1.29, 1.43, 1.53, 1.59, 1.64];
  const dashH = (t: number) =>
    section(t, [
      [1.17, 0.897],
      [1.29, 0.914],
      [1.43, 0.931],
      [1.53, 0.929],
      [1.59, 0.898],
      [1.64, 0.728],
    ]);
  dash.grid(ts, cross, (t, u) => P(t - 0.051 * u * u, dashH(t) - 0.019 * u * u, 0.762 * u), m.dash);
  dash.grid(
    [0, 1],
    cross,
    (v, u) => P(1.64 - 0.051 * u * u - 0.058 * v, 0.728 - 0.18 * v - 0.019 * u * u, 0.762 * u),
    m.trim,
  );
  dash.box(P(1.587, 0.741, 0.47), V(0.049, 0.161, 0.439), m.dash, 0.02);
  dash.box(P(1.616, 0.791, 0.49), V(0.01, 0.016, 0.079), m.seal, 0.006);

  // Local dashboard objects face the driver: X across the dash, Y up, Z toward the eye.
  const frame = (id: string, label: string, center: T.Vector3, tilt: number, parent = root) => {
    const node = a.mount(parent, id, label, center);
    node.parent!.quaternion.setFromRotationMatrix(faceAxes(tilt));
    return new Skin(node);
  };
  const gauges = frame('cluster', 'Комбинация приборов', P(1.485, 0.971, -0.354), 0.14);
  gauges.box(V(), V(0.39, 0.166, 0.075), m.seal, 0.035);
  const visor = steps(0, Math.PI, 24);
  gauges.grid(
    visor,
    [-0.065, 0.077],
    (theta, d) => V(0.208 * Math.cos(theta), 0.125 * Math.sin(theta) - 0.026, d),
    m.trim,
  );
  const panel = new T.PlaneGeometry(0.354, 0.139);
  panel.translate(0, 0, 0.04);
  gauges.geo(panel, clusterFace());
  gauges.finish();
  const needles = [178, 590].map((px) => {
    const pivot = new T.Group();
    pivot.position.set((px / 768 - 0.5) * 0.354, 0, 0.042);
    const g = new Skin(pivot);
    g.box(V(0.02), V(0.042, 0.0024, 0.001), m.red, 0.0005);
    g.rod(V(0, 0, 0.001), V(0, 0, 0.003), 0.0035, m.trim);
    g.finish();
    gauges.node.add(pivot);
    return pivot;
  });
  const consolePanel = frame('console', 'Центральная консоль', P(1.58, 0.765, 0.015), 0.3);
  consolePanel.box(V(), V(0.267, 0.422, 0.075), m.bezel, 0.021);
  consolePanel.box(V(0, 0, 0.036), V(0.239, 0.39, 0.022), m.trim, 0.012);
  function vent(g: Skin, x: number, y: number, d: number, r: number) {
    g.rod(V(x, y, d), V(x, y, d + 0.01), r, m.bezel, 26);
    g.rod(V(x, y, d + 0.01), V(x, y, d + 0.012), r * 0.84, m.seal, 26);
    for (const k of [-1, 0, 1]) {
      const len = r * (k ? 1.32 : 1.55);
      g.box(V(x, y + k * r * 0.36, d + 0.014), V(len, 0.004, 0.004), m.trim, 0.001);
    }
  }
  // Twin round centre vents and the two outer vents mirror the chosen dashboard.
  for (const x of [-0.061, 0.061]) vent(consolePanel, x, 0.148, 0.043, 0.046);
  for (const z of [-0.669, 0.669]) {
    const point = P(1.562, 0.875, z),
      ring = new T.Group();
    ring.position.copy(point).sub(dash.origin);
    ring.quaternion.setFromRotationMatrix(faceAxes(0.27));
    dash.node.add(ring);
    const g = new Skin(ring);
    vent(g, 0, 0, 0, 0.046);
    g.finish();
  }
  const display = printTexture(256, 48, (c) => {
    c.fillStyle = '#192522';
    c.fillRect(0, 0, 256, 48);
    c.fillStyle = '#d5bc8c';
    c.font = '29px monospace';
    c.fillText('FM   101.8', 12, 34);
  });
  consolePanel.box(V(0, 0.05, 0.051), V(0.215, 0.054, 0.017), m.seal, 0.005);
  const radio = new T.PlaneGeometry(0.126, 0.024);
  radio.translate(0.018, 0.056, 0.064);
  consolePanel.geo(radio, new T.MeshBasicMaterial({ name: 'radio display', map: display }));
  for (const x of [-0.044, -0.018, 0.008, 0.034, 0.06, 0.086])
    consolePanel.box(V(x, 0.031, 0.061), V(0.018, 0.009, 0.006), m.dash, 0.002);
  consolePanel.rod(V(-0.082, 0.05, 0.06), V(-0.082, 0.05, 0.069), 0.015, m.trim, 16);
  for (const x of [-0.067, 0, 0.067]) {
    consolePanel.rod(V(x, -0.04, 0.049), V(x, -0.04, 0.064), 0.023, m.seal, 18);
    consolePanel.box(V(x, -0.032, 0.065), V(0.004, 0.012, 0.002), m.bezel, 0.001);
  }
  for (const x of [-0.067, 0, 0.067]) {
    const arc = steps(0.18, Math.PI * 0.94, 14).map((t) =>
      V(x + 0.029 * Math.cos(t), -0.04 + 0.029 * Math.sin(t), 0.056),
    );
    for (let i = 1; i < arc.length; i++) consolePanel.rod(arc[i - 1], arc[i], 0.0018, m.bezel, 4);
  }
  for (const x of [-0.075, -0.042]) {
    consolePanel.box(V(x, -0.134, 0.055), V(0.023, 0.037, 0.014), m.seal, 0.003);
    consolePanel.box(V(x, -0.13, 0.064), V(0.011, 0.003, 0.002), m.bezel, 0.001);
  }
  consolePanel.finish();
  dash.finish();
  const steer = frame('steering', 'Рулевое колесо', sedanSeat.hub, rake);
  steer.geo(new T.TorusGeometry(sedanSeat.rimRadiusM, 0.016, 12, 56), m.trim);
  for (const [x, y] of [
    [-0.147, 0.04],
    [0.147, 0.04],
    [0, -0.151],
  ]) {
    steer.rod(V(x * 0.29, y * 0.25, 0.005), V(x, y, 0), 0.021, m.trim);
  }
  for (const s of [-1, 1]) {
    steer.grid(
      [0, 0.6, 1],
      [0, 1],
      (u, v) => V(s * (0.055 + 0.101 * u), 0.005 + 0.031 * u + (0.043 - 0.019 * u) * v, 0.018 - 0.018 * u),
      m.trim,
    );
  }
  const boss = new T.SphereGeometry(1, 24, 16);
  boss.scale(0.088, 0.057, 0.032);
  boss.translate(0, 0.003, 0.014);
  steer.geo(boss, m.dash);
  steer.rod(V(0, 0, -0.14), V(0, 0, 0), 0.031, m.seal, 20);
  steer.finish();
  const tunnel = a.panel(root, 'tunnel', 'Тоннель с МКПП и ручником', P(2.04, 0.337));
  tunnel.box(P(2.01, 0.379), V(0.63, 0.1, 0.176), m.trim, 0.038);
  tunnel.box(P(1.87, 0.437), V(0.12, 0.03, 0.118), m.seal, 0.014);
  tunnel.rod(P(1.87, 0.441), P(1.905, 0.604), 0.012, m.bezel);
  tunnel.box(P(1.912, 0.62), V(0.052, 0.05, 0.052), m.trim, 0.022);
  tunnel.rod(P(2.23, 0.423, -0.042), P(2.06, 0.493, -0.042), 0.014, m.trim);
  tunnel.finish();
  const pedals = a.panel(root, 'pedals', 'Педальный узел', P(1.41, 0.63, -0.35));
  for (const [z, w, h] of [
    [-0.492, 0.049, 0.067],
    [-0.373, 0.069, 0.056],
    [-0.27, 0.04, 0.092],
  ]) {
    pedals.rod(P(1.41, 0.626, z), P(1.505, 0.437, z), 0.009, m.iron);
    pedals.box(P(1.514, 0.435, z), V(0.019, h, w), m.rubber, 0.005, 0.16);
  }
  pedals.finish();
  const mirror = a.panel(root, 'mirror.inside', 'Салонное зеркало', P(1.747, 1.368, 0.018));
  mirror.rod(P(1.747, 1.368, 0.018), P(1.78, 1.3, 0.018), 0.009, m.trim);
  mirror.box(P(1.79, 1.3, 0.018), V(0.033, 0.065, 0.201), m.seal, 0.014);
  mirror.box(P(1.808, 1.3, 0.018), V(0.005, 0.048, 0.181), m.mirror, 0.002);
  mirror.finish();
  return { steering: steer.node, needles };
}
