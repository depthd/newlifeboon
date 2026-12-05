import * as THREE from 'three';
import type { P } from './geometry.ts';
import { twoStoreyHeights, type InteriorHouse } from './interior-profile.ts';
import { residentialInterior, type InteriorPlan, type HousingClass } from './interiors.ts';

type Space = InteriorPlan['spaces'][number];
type Portal = InteriorPlan['portals'][number];
type Core = InteriorPlan['vertical'][number];
type Point3 = P & { yM: number };
type Line = { a: P; b: P };
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.z - b.z);
const mix = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const middle = (l: Line) => mix(l.a, l.b, 0.5);
const limit = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function segmentDist(p: P, l: Line) {
  const x = l.b.x - l.a.x,
    z = l.b.z - l.a.z;
  return dist(p, mix(l.a, l.b, limit(((p.x - l.a.x) * x + (p.z - l.a.z) * z) / (x * x + z * z || 1), 0, 1)));
}
function wallOnEdge(wall: Line, a: P, b: P): Line | undefined {
  const len = dist(a, b);
  if (len < 1e-4) return;
  const x = (b.x - a.x) / len, z = (b.z - a.z) / len;
  const across = (p: P) => (p.x - a.x) * z - (p.z - a.z) * x;
  if (Math.abs(across(wall.a)) > 1e-4 || Math.abs(across(wall.b)) > 1e-4) return;
  const along = (p: P) => (p.x - a.x) * x + (p.z - a.z) * z;
  const left = along(wall.a), right = along(wall.b);
  const lo = Math.max(0, Math.min(left, right)), hi = Math.min(len, Math.max(left, right));
  if (hi - lo >= 0.72) return { a: mix(a, b, lo / len), b: mix(a, b, hi / len) };
}
function directoryWalls(start: Space, reference: Portal, spaces: Map<string, Space>, portals: Portal[], walls: Line[]) {
  const origin = middle(reference);
  const connected = new Set([start.id]);
  for (const id of connected) {
    const owner = spaces.get(id)!;
    // Clip the rendered solid wall to this room. A single wall can continue
    // past a room boundary, and the window cuts must stay clear of fittings.
    const hosts = walls.flatMap(w => owner.poly.flatMap((a, i) => {
      const piece = wallOnEdge(w, a, owner.poly[(i + 1) % owner.poly.length]);
      return piece ? [piece] : [];
    }));
    if (hosts.length) {
      const len = dist(reference.a, reference.b);
      const x = (reference.b.x - reference.a.x) / len, z = (reference.b.z - reference.a.z) / len;
      const forward = (p: P) => (p.z - origin.z) * x - (p.x - origin.x) * z;
      const side = Math.sign(forward(owner.center)) || 1;
      function score(w: Line) {
        const dx = w.b.x - w.a.x, dz = w.b.z - w.a.z, length = dist(w.a, w.b);
        const t = ((origin.x - w.a.x) * dx + (origin.z - w.a.z) * dz) / length;
        const p = mix(w.a, w.b, limit(t, 0.36, length - 0.36) / length);
        const depth = side * forward(p);
        const lateral = Math.abs((p.x - origin.x) * x + (p.z - origin.z) * z);
        const ahead = depth > 0.35 && lateral <= depth;
        return dist(p, origin) + (ahead ? 0 : 4);
      }
      return { owner, hosts: hosts.sort((a, b) => score(a) - score(b)) };
    }
    // An entrance can end in a 10 cm strip sharing an open passage with the
    // actual lobby. Continue along public openings until there is a mount.
    for (const p of portals) {
      if (p.kind !== 'passage') continue;
      const next = spaces.get(p.from === id ? p.to : p.to === id ? p.from : '');
      if (next && ['vestibule', 'lobby', 'landing', 'hall'].includes(next.role)) connected.add(next.id);
    }
  }
}
const flatRange = (first: number, last: number) => 'КВ. ' + first + (last > first ? '–' + last : '');
function inside(p: P, poly: P[]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
    if (Math.abs(c) < 1e-7) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return !!sign;
}
function rng(seed: number) {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const yawTo = (a: P, b: P) => Math.atan2(a.x - b.x, a.z - b.z);
const liftName = (core: Core) => core.car === 'service' ? 'Грузопассажирский лифт' : 'Пассажирский лифт';

const css = `
*{box-sizing:border-box}html,body{height:100%;margin:0;overflow:hidden}body{color:#efeee8;background:#1f2726;font:15px/1.35 system-ui,sans-serif;user-select:none}button,select{font:inherit;color:inherit}button{cursor:pointer;border:1px solid #ffffff36;background:#2c3533;color:#f9f8f2;padding:9px 13px;border-radius:6px;min-height:40px}button:hover,select:hover{background:#46524e}button:focus-visible,select:focus-visible,canvas:focus-visible{outline:2px solid #e8ba70;outline-offset:2px}button:disabled{opacity:.4;cursor:default}[hidden]{display:none!important}.scene{position:absolute;inset:0;width:100%;height:100%;outline:0;touch-action:none}.bar{position:absolute;top:0;left:0;right:0;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px;pointer-events:none;background:linear-gradient(#151b1b9c,transparent)}.bar button{pointer-events:auto;background:#202927ef}.info{filter:drop-shadow(0 1px 3px #000);text-shadow:0 1px 6px #0009}.info small{font-weight:550;font-size:13px}.info strong{display:block;font-size:clamp(21px,3vw,32px);line-height:1.15;letter-spacing:-.025em}.status{max-width:38ch;color:#fff4d5}.mapbox{position:absolute;right:20px;bottom:20px;width:min(254px,37vw);background:#f4f1e8;color:#243330;border:1px solid #29352d77;box-shadow:0 3px 20px #0003;border-radius:8px;overflow:hidden}.mapbox.large{width:min(510px,85vw)}.mapbox button{background:transparent;color:inherit;border:0;border-radius:0;font-size:13px;font-weight:650;width:100%;display:flex;justify-content:space-between}.mapbox button:hover{background:#e2e0d5}.mapbox canvas{display:block;width:100%;height:clamp(110px,21vh,180px);touch-action:manipulation;cursor:crosshair}.large canvas{height:min(38vh,330px)}.mapbox p{margin:0;padding:4px 12px 9px;color:#52605a;font-size:11px}.actions{position:absolute;left:20px;bottom:20px;max-width:calc(100% - min(254px,37vw) - 60px);display:flex;flex-direction:column;align-items:flex-start;gap:7px}.actions>small{background:#17201fdf;border-radius:5px;padding:6px 10px}.actions button,.actions select{background:#23312eed}.commands{display:flex;gap:5px;flex-wrap:wrap;align-items:center}.commands select{border:1px solid #ffffff48;border-radius:5px;padding:9px;min-height:40px}.commands button.hot,.sheet .hot{background:#e1ba76;color:#232c26;border-color:#e1ba76;font-weight:650}.aim{position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;border-radius:5px;background:#fff9;box-shadow:0 0 2px #000;pointer-events:none}.shade{position:absolute;inset:0;background:#172422ba;display:grid;place-items:center;padding:18px}.sheet{width:min(430px,100%);background:#f5f2e9;color:#23312c;border-radius:10px;padding:24px;box-shadow:0 8px 40px #0004}.sheet h2{margin:0;font-size:22px}.sheet p{white-space:pre-line}.sheet .buttons{display:flex;gap:8px;flex-wrap:wrap}.pad{display:none;position:absolute;left:15px;bottom:15px;width:92px;height:92px;border-radius:100%;border:1px solid #fffc;background:#23312e80;touch-action:none}.pad i{position:absolute;left:31px;top:31px;width:28px;height:28px;border-radius:50%;background:#fffc}.pad:before{content:'▲';position:absolute;top:3px;left:38px;color:#fff;font-size:12px}
body.outline .actions,body.outline .aim,body.outline .pad,body.outline #mapSize,body.outline .mapbox p{display:none}body.outline .mapbox{width:min(580px,90vw);left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%)}body.outline .mapbox canvas{height:min(55vh,420px);cursor:default}
@media(pointer:coarse),(max-width:650px){.bar{padding:10px}.bar button{min-height:44px}.actions{left:10px;bottom:116px;max-width:calc(100% - 20px)}.actions>small{display:none}.pad{display:block}.mapbox{right:10px;bottom:10px;width:min(185px,48vw)}.mapbox canvas{height:110px}.large canvas{height:min(39vh,270px)}.mapbox p{display:none}.mapbox button{font-size:12px;padding:8px;white-space:nowrap}.commands button{min-height:44px}}@media(max-height:460px){.bar{padding:6px 12px}.mapbox canvas{height:85px}.actions{bottom:8px;left:120px}.actions>small{display:none}.large canvas{height:40vh}}`;
const html = `
<canvas class="scene" tabindex="0" aria-label="Вид от первого лица"></canvas>
<header class="bar"><div class="info"><small id="level"></small><strong id="place"></strong><div class="status" role="status"></div></div><button id="leave">Выйти на улицу</button></header>
<div class="aim"></div><aside class="mapbox"><button id="mapSize" aria-expanded="false">План этажа <span>Развернуть</span></button><canvas id="map" aria-label="План помещений. Нажатие строит маршрут"></canvas><p>▲ Вы здесь · Л лифт · ↑ лестница<br>Нажмите на комнату, чтобы пройти к ней</p></aside>
<div class="actions"><div class="commands"></div><small>WASD — идти · Потяните мышью — осмотреться · E — действие</small></div>
<div class="pad" aria-label="Джойстик движения"><i></i></div><div class="shade" hidden><section class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="question"><h2 id="question"></h2><p></p><div class="buttons"></div></section></div>`;

type DoorBody = {
  portal: Portal;
  root: THREE.Group;
  yaw: number;
  inward: number;
  open: number;
  target: number;
  slider: boolean;
  leaf: THREE.Group;
  secondLeaf?: THREE.Group;
  indicator?: THREE.Mesh;
};
type Cabin = {
  group: THREE.Group;
  shutters: THREE.Group[];
  display?: THREE.Mesh;
};
type Fitting = { pos: P; ux: number; uz: number; w: number; d: number };
function hitsFitting(p: P, f: Fitting, r: number) {
  const x = p.x - f.pos.x,
    z = p.z - f.pos.z;
  return Math.abs(x * f.ux + z * f.uz) < f.w / 2 + r && Math.abs(z * f.ux - x * f.uz) < f.d / 2 + r;
}
type Deck = {
  fittings: Fitting[];
  group: THREE.Group;
  doors: DoorBody[];
  cabins: Map<string, Cabin>;
  down: THREE.Group;
  above: THREE.Group;
  dispose: () => void;
};
class Assets {
  readonly cube = new THREE.BoxGeometry(1, 1, 1);
  readonly mats = new Map<string, THREE.Material>();
  readonly textures: THREE.Texture[] = [];
  readonly decor: InteriorPlan['profile']['decor'];
  constructor(
    readonly doc: Document,
    readonly plan: InteriorPlan,
  ) {
    this.decor = plan.profile.decor;
  }
  mat(color: string) {
    let m = this.mats.get(color);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color });
      this.mats.set(color, m);
    }
    return m;
  }
  light() {
    let material = this.mats.get('lamp');
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color: '#fff3d4' });
      this.mats.set('lamp', material);
    }
    return material;
  }
  glass() {
    let mat = this.mats.get('glazing');
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: '#b8d5d5',
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      });
      this.mats.set('glazing', mat);
    }
    return mat;
  }
  canvas(w: number, h: number) {
    const c = this.doc.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  surface(wood: boolean) {
    const key = wood ? 'parquet' : 'tile';
    let mat = this.mats.get(key);
    if (mat) return mat;
    const c = this.canvas(192, 192),
      g = c.getContext('2d')!;
    const pattern = rng(wood ? 27 : 13);
    if (wood) {
      for (let row = 0; row < 8; row++)
        for (let j = -1; j < 3; j++) {
          g.fillStyle = ['#a68567', '#b79975', '#ad8e6e', '#b59877'][Math.floor(pattern() * 4)];
          const x = j * 96 + (row % 2) * 48;
          g.fillRect(x, row * 24, 96, 24);
          g.fillStyle = '#755f4e';
          g.fillRect(x, row * 24, 96, 1);
          g.fillRect(x, row * 24, 1, 24);
          g.fillStyle = '#76695744';
          for (let t = 0; t < 14; t++)
            g.fillRect(x + pattern() * 80, row * 24 + 2 + pattern() * 19, 6 + pattern() * 25, 0.6);
        }
    } else {
      const { tile, tileAccent, paving } = this.decor;
      g.fillStyle = tile;
      g.fillRect(0, 0, 192, 192);
      const n = paving === 'terrazzo' ? 3500 : paving === 'pattern' ? 1000 : 210;
      for (let i = 0; i < n; i++) {
        g.fillStyle = pattern() < 0.45 ? '#ffffff35' : '#534f4934';
        g.fillRect(pattern() * 192, pattern() * 192, 1 + pattern() * 2.8, 1.4);
      }
      g.fillStyle = tileAccent;
      g.fillRect(0, 0, 192, paving === 'slabs' ? 2 : 3);
      g.fillRect(0, 0, paving === 'slabs' ? 2 : 3, 192);
      if (paving === 'pattern') {
        for (const x of [0, 192]) for (const y of [0, 192]) {
          g.beginPath();
          g.moveTo(x, y - 45);
          g.lineTo(x + 45, y);
          g.lineTo(x, y + 45);
          g.lineTo(x - 45, y);
          g.fill();
        }
      }
    }
    const tx = new THREE.CanvasTexture(c);
    tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
    tx.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tx);
    mat = new THREE.MeshLambertMaterial({ map: tx, side: THREE.DoubleSide });
    this.mats.set(key, mat);
    return mat;
  }
  plaque(text: string) {
    let mat = this.mats.get('sign:' + text);
    if (mat) return mat;
    const c = this.canvas(384, 144),
      g = c.getContext('2d')!;
    g.fillStyle = '#344744';
    g.fillRect(0, 0, 384, 144);
    g.fillStyle = '#fff7e2';
    g.font = '600 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 192, 73, 356);
    const tx = new THREE.CanvasTexture(c);
    tx.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(tx);
    mat = new THREE.MeshBasicMaterial({ map: tx });
    this.mats.set('sign:' + text, mat);
    return mat;
  }
  dispose() {
    this.cube.dispose();
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
function makeDeck(
  plan: InteriorPlan, lower: InteriorPlan | undefined, nextHeight: number | undefined,
  assets: Assets, entranceNumber: number,
): Deck {
  const h = plan.storeyHeightM;
  const { decor } = assets;
  const historic = plan.profile.family === 'historic';
  const modern = plan.profile.family === 'modern';
  const flatNumbers = new Map(plan.apartments.map((a) => [a.id, a.number]));
  const group = new THREE.Group(),
    down = new THREE.Group(),
    above = new THREE.Group();
  group.position.y = plan.floorElevationM;
  group.add(down, above);
  const geos: THREE.BufferGeometry[] = [],
    instances: THREE.InstancedMesh[] = [];
  const batches = new Map<THREE.Material, THREE.Matrix4[]>();
  const obj = new THREE.Object3D();
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    t: number,
    d: number,
    angle: number,
    color: string | THREE.Material,
    parent?: THREE.Group,
  ) => {
    if (Math.min(w, t, d) < 0.0001) return;
    const mat = typeof color === 'string' ? assets.mat(color) : color;
    obj.position.set(x, y, z);
    obj.rotation.set(0, angle, 0);
    obj.scale.set(w, t, d);
    obj.updateMatrix();
    if (parent) {
      const m = new THREE.Mesh(assets.cube, mat);
      m.applyMatrix4(obj.matrix);
      parent.add(m);
    } else {
      let list = batches.get(mat);
      if (!list) batches.set(mat, (list = []));
      list.push(obj.matrix.clone());
    }
  };
  const beam = (a: P, b: P, lo: number, hi: number, thick: number, col: string, parent?: THREE.Group) => {
    const m = mix(a, b, 0.5);
    box(m.x, (hi + lo) / 2, m.z, dist(a, b), hi - lo, thick, -Math.atan2(b.z - a.z, b.x - a.x), col, parent);
  };
  const label = (
    a: P,
    b: P,
    y: number,
    text: string,
    facing: P,
    w: number,
    hh: number,
    parent: THREE.Group = group,
  ) => {
    const c = mix(a, b, 0.5),
      dx = b.x - a.x,
      dz = b.z - a.z,
      len = Math.hypot(dx, dz) || 1;
    const sign = -dz * (facing.x - c.x) + dx * (facing.z - c.z) < 0 ? -1 : 1;
    const geo = new THREE.PlaneGeometry(w, hh);
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, assets.plaque(text));
    mesh.rotation.y = -Math.atan2(dz, dx) + (sign < 0 ? Math.PI : 0);
    mesh.position.set(c.x - ((sign * dz) / len) * 0.078, y, c.z + ((sign * dx) / len) * 0.078);
    parent.add(mesh);
    return mesh;
  };
  const cap = h - 0.08,
    head = Math.min(2.16, cap - 0.12);
  for (const s of plan.spaces) {
    const [a, b, , d] = s.poly,
      dx = b.x - a.x,
      dz = b.z - a.z,
      ang = -Math.atan2(dz, dx),
      w = dist(a, b),
      depth = dist(a, d);
    const c = mix(b, d, 0.5);
    if (s.role === 'stairs' || s.role === 'lift') continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        s.poly.flatMap((p) => [p.x, 0.001, p.z]),
        3,
      ),
    );
    const rate = s.apartment && s.role !== 'bath' ? 1.9 : decor.tileSize;
    geo.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute([0, 0, w / rate, 0, w / rate, depth / rate, 0, depth / rate], 2),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.computeVertexNormals();
    geos.push(geo);
    group.add(new THREE.Mesh(geo, assets.surface(!!s.apartment && s.role !== 'bath')));
    box(c.x, cap + 0.035, c.z, w, 0.07, depth, ang, '#edeae1');
    const lights = Math.min(8, Math.max(1, Math.floor(Math.max(w, depth) / 4)));
    for (let i = 0; i < lights; i++) {
      const p =
        w >= depth
          ? mix(mix(a, d, 0.5), mix(b, s.poly[2], 0.5), (i + 0.5) / lights)
          : mix(mix(a, b, 0.5), mix(d, s.poly[2], 0.5), (i + 0.5) / lights);
      const lamp = Math.min(historic ? 0.44 : 1.05, Math.max(w, depth) * 0.45);
      const wide = modern && s.role === 'lobby' && plan.profile.hall > 1.85;
      const breadth = wide ? 0.34 : historic ? 0.28 : 0.18;
      const angle = ang + (w < depth ? Math.PI / 2 : 0);
      box(p.x, cap - 0.035, p.z, lamp, 0.055, breadth, angle, decor.metal);
      box(p.x, cap - 0.069, p.z, lamp * 0.92, 0.015, breadth * 0.79, angle, assets.light());
    }
  }
  const fittings: Fitting[] = [];
  for (const s of plan.spaces) {
    if (!['kitchen', 'livingKitchen', 'bedroom', 'living', 'bath'].includes(s.role)) continue;
    const portals = plan.portals.filter((p) => p.from === s.id || p.to === s.id).map(middle);
    const bed = s.role === 'bedroom',
      bath = s.role === 'bath',
      sofa = s.role === 'living';
    const width = bed ? 1.95 : bath ? 0.54 : sofa ? 1.75 : 1.55,
      depth = bed ? 0.88 : bath ? 0.39 : sofa ? 0.68 : 0.55;
    let placed = false;
    for (let i = 0; i < 4 && !placed; i++) {
      const a = s.poly[i],
        b = s.poly[(i + 1) % 4],
        len = dist(a, b);
      if (len < width + 0.28) continue;
      const ux = (b.x - a.x) / len,
        uz = (b.z - a.z) / len,
        angle = -Math.atan2(uz, ux);
      const sign = -(s.center.x - a.x) * uz + (s.center.z - a.z) * ux > 0 ? 1 : -1,
        nx = -uz * sign,
        nz = ux * sign;
      for (const gap of [0.16, (len - width) / 2, len - width - 0.16]) {
        const mid = mix(a, b, (gap + width / 2) / len),
          c = { x: mid.x + nx * (depth / 2 + 0.09), z: mid.z + nz * (depth / 2 + 0.09) };
        const f = { pos: c, ux, uz, w: width, d: depth };
        // Give the swing, room navigation point and each approach a clear lane.
        if (
          !inside({ x: c.x + (nx * depth) / 2, z: c.z + (nz * depth) / 2 }, s.poly) ||
          hitsFitting(s.center, f, 0.29) ||
          portals.some(
            (p) =>
              hitsFitting(p, f, 1.05) ||
              Array.from({ length: 15 }, (_, j) => mix(p, s.center, j / 14)).some((q) =>
                hitsFitting(q, f, 0.28),
              ),
          )
        )
          continue;
        const part = (x: number, y: number, z: number, w: number, h: number, d: number, col: string) =>
          box(c.x + x * ux + z * nx, y, c.z + x * uz + z * nz, w, h, d, angle, col);
        if (bed) {
          part(0, 0.22, 0, width, 0.31, depth, '#7b6958');
          part(0, 0.43, 0, width * 0.99, 0.18, depth, '#e1ddc9');
          part(0.24, 0.54, 0, width - 0.52, 0.075, depth * 0.99, '#8e9f91');
          part(-0.69, 0.56, 0, 0.42, 0.12, depth * 0.77, '#f3edda');
        } else if (sofa) {
          part(0, 0.35, 0, width, 0.42, depth, '#81928a');
          part(0, 0.7, -depth * 0.38, width, 0.4, 0.16, '#74877d');
          for (const end of [-1, 1]) part(end * (width / 2 - 0.08), 0.52, 0, 0.16, 0.32, depth, '#74877d');
        } else if (bath) {
          part(0, 0.44, 0, width * 0.9, 0.72, depth * 0.95, '#bba78e');
          part(0, 0.83, 0, width, 0.1, depth, '#efece1');
          part(0, 0.887, 0, width * 0.6, 0.012, depth * 0.54, '#a8b7b2');
          part(0, 0.97, -depth * 0.3, 0.035, 0.16, 0.05, '#8c9896');
        } else {
          part(0, 0.46, 0, width, 0.85, depth, '#a29276');
          part(0, 0.91, 0, width + 0.02, 0.055, depth + 0.025, '#e3d8c3');
          part(-width * 0.24, 0.944, 0, 0.39, 0.014, 0.29, '#879d9c');
          part(-width * 0.24, 1.015, -0.17, 0.04, 0.14, 0.08, '#808f8a');
          part(width * 0.23, 0.947, 0, 0.4, 0.012, 0.32, '#41494a');
          for (const x of [-0.29, 0, 0.29]) part(x, 0.74, depth / 2, 0.12, 0.02, 0.036, '#736f61');
        }
        fittings.push(f);
        placed = true;
        break;
      }
    }
  }
  const solidWalls: Line[] = [];
  function wall(a: P, b: P) {
    beam(a, b, 0, cap, 0.1, decor.paint);
    const dado = modern ? 0.24 : historic ? 1.17 : 1.24;
    beam(a, b, 0.08, dado, 0.108, decor.base);
    beam(a, b, 0, 0.085, 0.128, decor.trim);
    if (!modern) beam(a, b, dado - 0.025, dado, 0.12, decor.trim);
    if (historic) beam(a, b, cap - 0.09, cap - 0.037, 0.14, decor.base);
    const len = dist(a, b);
    if (len < 0.002) return;
    solidWalls.push({ a, b });
    const nx = (a.z - b.z) / len,
      nz = (b.x - a.x) / len,
      c = mix(a, b, 0.5);
    for (const side of [-1, 1]) {
      const q = { x: c.x + side * nx * 0.1, z: c.z + side * nz * 0.1 };
      const privateRoom = plan.spaces.find((s) => s.apartment && inside(q, s.poly));
      if (!privateRoom) continue;
      const offset = (p: P) => ({ x: p.x + side * nx * 0.062, z: p.z + side * nz * 0.062 });
      beam(offset(a), offset(b), 0.1, cap, 0.016, privateRoom.role === 'bath' ? '#dce4df' : '#eee6da');
    }
  }
  // The model keeps sill lines in its plan. Cut each collinear window span
  // out of the full-height wall before adding its sill, glazing and lintel.
  for (const seg of plan.walls) {
    const dx = seg.b.x - seg.a.x,
      dz = seg.b.z - seg.a.z,
      l = Math.hypot(dx, dz);
    if (l < 1e-5) continue;
    const along = (p: P) => ((p.x - seg.a.x) * dx + (p.z - seg.a.z) * dz) / (l * l);
    const collinear = (p: P) => Math.abs((p.x - seg.a.x) * dz - (p.z - seg.a.z) * dx) < l * 1e-5;
    const spans = plan.windows
      .filter((win) => collinear(win.a) && collinear(win.b))
      .map((win) => {
        const a = along(win.a),
          b = along(win.b);
        return [Math.max(0, Math.min(a, b)), Math.min(1, Math.max(a, b))];
      })
      .filter(([a, b]) => b > a + 1e-6)
      .sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    for (const [lo, hi] of spans) {
      if (lo > cursor) wall(mix(seg.a, seg.b, cursor), mix(seg.a, seg.b, lo));
      const a = mix(seg.a, seg.b, Math.max(lo, cursor)),
        b = mix(seg.a, seg.b, hi);
      if (hi > cursor) {
        beam(a, b, 0, 0.85, 0.11, decor.paint);
        beam(a, b, head, cap, 0.11, decor.paint);
        beam(a, b, 0.85, head, 0.035, '#c7dee1');
        beam(a, b, 0.82, 0.9, 0.19, '#f3eddf');
        const m = mix(a, b, 0.5),
          ang = -Math.atan2(b.z - a.z, b.x - a.x);
        for (const v of [a, m, b]) box(v.x, (head + 0.85) / 2, v.z, 0.048, head - 0.85, 0.09, ang, '#eff0e5');
        beam(a, b, head - 0.34, head - 0.3, 0.09, '#f0f0e5');
        const owner = plan.spaces.find((s) => s.apartment && inside(m, s.poly));
        if (owner && dist(a, b) > 0.6) {
          const nx = Math.sin(ang),
            nz = Math.cos(ang),
            side = nx * (owner.center.x - m.x) + nz * (owner.center.z - m.z) > 0 ? 1 : -1;
          const n = Math.max(2, Math.floor(dist(a, b) / 0.1));
          for (let j = 1; j < n; j++) {
            const v = mix(a, b, j / n);
            box(v.x + side * nx * 0.1, 0.43, v.z + side * nz * 0.1, 0.078, 0.43, 0.09, ang, '#ebece1');
          }
        }
      }
      cursor = Math.max(cursor, hi);
    }
    if (cursor < 1) wall(mix(seg.a, seg.b, cursor), seg.b);
  }
  const doors: DoorBody[] = [],
    cabins = new Map<string, Cabin>();
  const spaces = new Map(plan.spaces.map((s) => [s.id, s]));
  for (const p of plan.portals) {
    if (p.kind === 'passage') continue;
    const w = dist(p.a, p.b),
      c = middle(p),
      a = -Math.atan2(p.b.z - p.a.z, p.b.x - p.a.x);
    const target = spaces.get(p.to)!,
      from = spaces.get(p.from),
      lift = p.kind === 'lift',
      outer = p.kind === 'entrance';
    beam(p.a, p.b, head, cap, 0.1, decor.paint);
    beam(p.a, p.b, head - 0.055, head, 0.145, '#514f45');
    for (const end of [p.a, p.b]) box(end.x, head / 2, end.z, 0.055, head, 0.145, a, '#514f45');
    const root = new THREE.Group(),
      leaf = new THREE.Group();
    root.add(leaf);
    root.position.set(p.a.x, 0, p.a.z);
    root.rotation.y = a;
    group.add(root);
    const nx = -(p.b.z - p.a.z) / w,
      nz = (p.b.x - p.a.x) / w,
      sign = nx * (target.center.x - c.x) + nz * (target.center.z - c.z) >= 0 ? 1 : -1;
    const doorColor = lift ? decor.cabin : p.kind === 'apartment' ? decor.wood : decor.door;
    const vestibuleDoor = target.role === 'vestibule' || from?.role === 'vestibule';
    const glazed = !lift && ((outer && plan.profile.glazedEntry) || vestibuleDoor || (modern && target.role === 'stairs'));
    if (glazed) {
      for (const x of [0.046, w - 0.046]) box(x, head / 2, 0, 0.066, head - 0.04, 0.068, 0, decor.door, leaf);
      for (const y of [0.13, 1.02, head - 0.06])
        box(w / 2, y, 0, w - 0.05, y === 0.13 ? 0.24 : 0.08, 0.068, 0, decor.door, leaf);
      box(w / 2, head / 2, 0, w - 0.15, head - 0.23, 0.016, 0, assets.glass(), leaf);
    } else if (!lift) {
      box(w / 2, head / 2, 0, w - 0.045, head - 0.04, 0.042, 0, doorColor, leaf);
      if (historic && (outer || p.kind === 'apartment')) for (const side of [-1, 1]) {
        for (const y of [0.43, 1.51]) {
          box(w / 2, y, 0.025 * side, w * 0.77, 0.67, 0.022, 0, decor.wood, leaf);
          box(w / 2, y, 0.038 * side, w * 0.66, 0.55, 0.012, 0, doorColor, leaf);
        }
      }
    }
    let secondLeaf: THREE.Group | undefined;
    let indicator: THREE.Mesh | undefined;
    if (lift) {
      secondLeaf = new THREE.Group();
      root.add(secondLeaf);
      for (const [part, x] of [[leaf, w * 0.25], [secondLeaf, w * 0.75]] as const) {
        box(x, head / 2, 0, w / 2 - 0.012, head - 0.04, 0.04, 0, doorColor, part);
      }
      const core = plan.vertical.find((core) => core.spaceId === p.to)!;
      const labelA = mix(p.a, p.b, 0.08), labelB = mix(p.a, p.b, 0.92);
      indicator = label(labelA, labelB, Math.min(head + 0.18, cap - 0.13),
        '—', from!.center, 0.25, 0.15);
      const buttonPoint = {
        x: p.b.x - nx * sign * 0.081 + (p.b.x - p.a.x) / w * 0.13,
        z: p.b.z - nz * sign * 0.081 + (p.b.z - p.a.z) / w * 0.13,
      };
      box(buttonPoint.x, 1.11, buttonPoint.z, 0.104, 0.23, 0.035, a, decor.metal);
      box(buttonPoint.x - nx * sign * 0.025, 1.11, buttonPoint.z - nz * sign * 0.025,
        0.029, 0.031, 0.015, a, '#d7e1d6');
      label(labelA, labelB, Math.min(head + 0.38, cap - 0.32), core.car === 'service' ? 'ГРУЗОПАСС.' : 'ПАССАЖИРСКИЙ',
        from!.center, Math.min(0.81, w * 0.85), 0.13);
    } else {
      for (const side of [-1, 1]) box(w * 0.82, 0.96, 0.04 * side, 0.12, 0.026, 0.057, 0, '#cab995', leaf);
    }
    if (from && (p.kind === 'apartment' || target.role === 'stairs')) {
      const text = target.role === 'stairs' ? 'ЛЕСТНИЦА' : 'КВ. ' + flatNumbers.get(target.apartment!);
      label(p.a, p.b, Math.min(head + 0.16, cap - 0.105), text, from.center, Math.min(w, 0.57), 0.18);
    }
    doors.push({ portal: p, root, leaf, yaw: a, inward: sign, open: 0, target: 0, slider: lift, secondLeaf, indicator });
  }
  function stairs(path: Point3[], parent: THREE.Group | undefined) {
    const rel = (p: Point3) => p.yM - plan.floorElevationM;
    const half = dist(path[1], path[4]) || 1.25;
    for (const [a, b] of [
      [path[1], path[2]],
      [path[3], path[4]],
    ]) {
      const n = Math.max(2, Math.ceil(Math.abs(rel(b) - rel(a)) / 0.17)),
        yaw = -Math.atan2(b.z - a.z, b.x - a.x);
      for (let i = 0; i < n; i++) {
        const p = mix(a, b, (i + 0.5) / n),
          top = rel(a) + ((rel(b) - rel(a)) * (i + 1)) / n;
        box(p.x, top - 0.1, p.z, dist(a, b) / n + 0.016, 0.2, half * 0.96, yaw, '#b3b0a5', parent);
        const lip = mix(a, b, i / n);
        box(lip.x, top + 0.002, lip.z, 0.024, 0.014, half * 0.94, yaw, '#6b716a', parent);
      }
      const dx = (b.x - a.x) / dist(a, b),
        dz = (b.z - a.z) / dist(a, b);
      const sign = -dz * (path[0].x - a.x) + dx * (path[0].z - a.z) > 0 ? 1 : -1;
      const railP = (f: number) =>
        new THREE.Vector3(
          a.x + (b.x - a.x) * f - sign * dz * half * 0.43,
          rel(a) + (rel(b) - rel(a)) * f + 0.89,
          a.z + (b.z - a.z) * f + sign * dx * half * 0.43,
        );
      for (let j = 0; j <= 4; j++) {
        const v = railP(j / 4);
        box(v.x, v.y - 0.44, v.z, 0.035, 0.88, 0.035, 0, decor.metal, parent);
      }
      const va = railP(0),
        vb = railP(1),
        m = new THREE.Mesh(assets.cube, assets.mat(historic ? decor.wood : decor.metal));
      m.position.copy(va).lerp(vb, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
      m.scale.set(0.055, va.distanceTo(vb), 0.055);
      (parent ?? group).add(m);
    }
    const far = mix(path[2], path[3], 0.5),
      angle = -Math.atan2(path[2].z - path[1].z, path[2].x - path[1].x);
    box(far.x, rel(path[2]) - 0.075, far.z, 1.08, 0.15, half * 2, angle, '#b9b6ad', parent);
  }
  for (const core of plan.vertical) {
    const s = spaces.get(core.spaceId)!,
      p = s.center;
    if (core.kind === 'stairs') {
      const low = lower?.vertical.find((c) => c.spaceId === core.spaceId)?.pathUp;
      const path = core.pathUp.length ? core.pathUp : low;
      if (!path?.length) continue;
      const a = path[1],
        b = path[2],
        width = dist(path[1], path[4]) * 2;
      box(p.x, -0.075, p.z, 1.13, 0.15, width, -Math.atan2(b.z - a.z, b.x - a.x), '#b9b6ad');
      const [v0, v1, , v3] = s.poly,
        centre = mix(v1, v3, 0.5),
        ang = -Math.atan2(v1.z - v0.z, v1.x - v0.x);
      const full = (level: number, colour: string, parent: THREE.Group) =>
        box(centre.x, level, centre.z, dist(v0, v1), 0.1, dist(v0, v3), ang, colour, parent);
      if (core.pathUp.length) {
        stairs(core.pathUp, undefined);
        const aboveHeight = nextHeight ?? h;
        for (let i = 0; i < 4; i++)
          beam(s.poly[i], s.poly[(i + 1) % 4], h - 0.08, h + aboveHeight - 0.06, 0.1, decor.paint, above);
        full(h + aboveHeight - 0.04, '#e5e3d8', above);
      } else full(h - 0.04, '#e5e3d8', above);
      if (low?.length) {
        stairs(low, down);
        const lowerHeight = lower!.storeyHeightM;
        full(-lowerHeight - 0.055, '#b1b1a6', down);
        for (let i = 0; i < 4; i++)
          beam(s.poly[i], s.poly[(i + 1) % 4], -lowerHeight, -0.06, 0.1, decor.paint, down);
      } else full(-0.061, '#aea99b', down);
    } else {
      const cabin = new THREE.Group(), shutters: THREE.Group[] = [];
      group.add(cabin);
      const car: Cabin = { group: cabin, shutters };
      cabins.set(s.id, car);
      const [a, b, , d] = s.poly,
        w = dist(a, b),
        depth = dist(a, d),
        ang = -Math.atan2(b.z - a.z, b.x - a.x);
      box(p.x, -0.04, p.z, w, 0.08, depth, ang, '#757d77', cabin);
      // A cab keeps its physical height through the tall entrance storey.
      const cabHead = Math.min(2.16, head);
      box(p.x, cabHead + 0.032, p.z, w, 0.064, depth, ang, '#dedbcf', cabin);
      box(p.x, cabHead - 0.014, p.z, w * 0.47, 0.016, depth * 0.44, ang, assets.light(), cabin);
      const portal = doors.find((d) => d.portal.to === s.id)?.portal;
      if (portal) {
        const c = middle(portal), w = dist(portal.a, portal.b);
        const ux = (portal.b.x - portal.a.x) / w, uz = (portal.b.z - portal.a.z) / w;
        const sign = -uz * (p.x - c.x) + ux * (p.z - c.z) < 0 ? -1 : 1;
        const nx = -uz * sign, nz = ux * sign;
        const origin = { x: c.x + nx * 0.132, z: c.z + nz * 0.132 };
        const fa = { x: origin.x - ux * w / 2, z: origin.z - uz * w / 2 };
        const fb = { x: origin.x + ux * w / 2, z: origin.z + uz * w / 2 };
        const coords = (v: P) => (v.x - c.x) * ux + (v.z - c.z) * uz;
        const low = Math.min(...s.poly.map(coords)) + 0.13;
        const high = Math.max(...s.poly.map(coords)) - 0.13;
        beam({ x: origin.x + low * ux, z: origin.z + low * uz }, fa, 0, cabHead, 0.08, decor.cabin, cabin);
        beam(fb, { x: origin.x + high * ux, z: origin.z + high * uz }, 0, cabHead, 0.08, decor.cabin, cabin);
        for (const [a, b] of [[fa, origin], [origin, fb]]) {
          const shutter = new THREE.Group();
          cabin.add(shutter);
          shutters.push(shutter);
          beam(a, b, 0, cabHead, 0.04, decor.cabin, shutter);
        }
      }
      const rails = plan.marks.filter((m) => m.kind === 'cabin' && inside(middle(m), s.poly));
      for (const m of rails) {
        beam(m.a, m.b, 0, cabHead, 0.065, decor.cabin, cabin);
        beam(m.a, m.b, 0.85, 0.9, 0.1, decor.metal, cabin);
      }
      if (rails.length) {
        const m = rails[0],
          a = mix(m.a, m.b, 0.25),
          b = mix(m.a, m.b, 0.42),
          c = mix(a, b, 0.5);
        const dx = p.x - c.x,
          dz = p.z - c.z,
          len = Math.hypot(dx, dz) || 1,
          ang = -Math.atan2(b.z - a.z, b.x - a.x);
        box(
          c.x + (dx * 0.045) / len,
          1.32,
          c.z + (dz * 0.045) / len,
          dist(a, b),
          0.62,
          0.052,
          ang,
          '#4b5656',
          cabin,
        );
        car.display = label(a, b, 1.5, String(plan.floorNumber), p, 0.17, 0.1, cabin);
        for (let j = 0; j < 4; j++)
          box(
            c.x + (dx * 0.078) / len,
            1.12 + j * 0.077,
            c.z + (dz * 0.078) / len,
            0.065,
            0.044,
            0.035,
            ang,
            '#b9bdb3',
            cabin,
          );
      }
    }
  }
  const mat = plan.marks.find((mark) => mark.kind === 'doormat');
  if (mat) {
    const c = middle(mat);
    box(c.x, 0.012, c.z, dist(mat.a, mat.b), 0.02, 0.37,
      -Math.atan2(mat.b.z - mat.a.z, mat.b.x - mat.a.x), '#454945');
  }

  // Put the entry directory and mailboxes on solid wall segments close to
  // the threshold. On upper floors, use the wall that actually hosts the core.
  const entry = plan.portals.find((p) => p.kind === 'entrance');
  const coreDoor = plan.portals.find((p) => p.kind === 'lift') ??
    plan.portals.find((p) => spaces.get(p.to)?.role === 'stairs');
  const entryRoom = entry && spaces.get(entry.to);
  const approach = entryRoom?.role === 'vestibule' && plan.portals.find(
    (p) => p !== entry && (p.from === entryRoom.id || p.to === entryRoom.id),
  );
  const firstHall = approach && spaces.get(approach.from === entryRoom?.id ? approach.to : approach.from);
  if (approach && entryRoom)
    label(approach.a, approach.b, Math.min(head + 0.215, cap - 0.11), 'ПОДЪЕЗД ' + entranceNumber,
      entryRoom.center, 0.76, 0.17);
  const start = firstHall || entryRoom || (coreDoor && spaces.get(coreDoor.from));
  const reference = approach || entry || coreDoor;
  const mount = start && reference && directoryWalls(start, reference, spaces, plan.portals, solidWalls);
  if (mount && reference) {
    const { owner, hosts } = mount;
    const origin = middle(reference);
    const host = hosts[0];
    if (host) {
      const len = dist(host.a, host.b);
      const ux = (host.b.x - host.a.x) / len, uz = (host.b.z - host.a.z) / len;
      const side = -uz * (owner.center.x - host.a.x) + ux * (owner.center.z - host.a.z) < 0 ? -1 : 1;
      const nx = -uz * side, nz = ux * side, angle = -Math.atan2(uz, ux);
      const width = Math.min(len - 0.14, modern ? 1.45 : 1.16);
      const start = limit((origin.x - host.a.x) * ux + (origin.z - host.a.z) * uz - width / 2,
        0.07, len - width - 0.07);
      const anchor = (u: number) => mix(host.a, host.b, (start + width * u) / len);
      const panelBox = (u: number, y: number, offset: number, w: number, t: number, d: number, color: string) => {
        const p = anchor(u);
        box(p.x + nx * offset, y, p.z + nz * offset, w, t, d, angle, color);
      };
      if (entryRoom) {
        if (modern && plan.profile.hall > 1.65 && len >= 1.55) {
          const slats = Math.ceil(width / 0.075);
          for (let i = 0; i < slats; i++)
            panelBox((i + 0.5) / slats, 1.15, 0.065, 0.023, 2.12, 0.039, decor.wood);
        }
        const n = Math.max(2, Math.floor(width / 0.22));
        panelBox(0.5, 1.16, 0.097, width + 0.045, 0.55, 0.027, decor.trim);
        for (let col = 0; col < n; col++) for (let row = 0; row < 3; row++) {
          const u = (col + 0.5) / n, y = 0.991 + row * 0.165;
          panelBox(u, y, 0.132, width / n - 0.014, 0.151, 0.055, modern ? decor.wood : decor.metal);
          panelBox(u, y + 0.031, 0.162, width / n * 0.56, 0.013, 0.008, '#313e3b');
        }
        const range = plan.apartmentNumbers;
        const text = range?.first != null && range.last != null ? flatRange(range.first, range.last)
          : plan.apartmentCountInSection ? flatRange(1, plan.apartmentCountInSection) : 'ПОДЪЕЗД ' + entranceNumber;
        const backing = (p: P) => ({ x: p.x + nx * 0.024, z: p.z + nz * 0.024 });
        label(backing(anchor(0)), backing(anchor(1)), 1.65, text, owner.center, width, 0.22);
        if (modern && plan.profile.hall > 1.65) {
          const approaches = plan.portals.filter((p) => p.from === owner.id || p.to === owner.id).map(middle);
          for (const wall of hosts.slice(1)) {
            const w = Math.min(1.42, dist(wall.a, wall.b) - 0.26);
            if (w < 1.04) continue;
            const c = middle(wall), len = dist(wall.a, wall.b);
            const ux = (wall.b.x - wall.a.x) / len, uz = (wall.b.z - wall.a.z) / len;
            const side = -uz * (owner.center.x - c.x) + ux * (owner.center.z - c.z) < 0 ? -1 : 1;
            const nx = -uz * side, nz = ux * side, d = 0.37;
            const pos = { x: c.x + nx * 0.25, z: c.z + nz * 0.25 };
            const bench = { pos, ux, uz, w, d };
            if (!inside(pos, owner.poly) || hitsFitting(owner.center, bench, 0.27) ||
              approaches.some((p) => hitsFitting(p, bench, 0.85) ||
                Array.from({ length: 11 }, (_, i) => mix(p, owner.center, i / 10)).some((q) =>
                  hitsFitting(q, bench, 0.26)))) continue;
            const angle = -Math.atan2(uz, ux);
            box(pos.x, 0.455, pos.z, w, 0.086, d, angle, decor.wood);
            for (const u of [-0.4, 0.4])
              box(pos.x + ux * w * u, 0.225, pos.z + uz * w * u, 0.055, 0.45, d * 0.77, angle, decor.metal);
            fittings.push(bench);
            break;
          }
        }
      } else {
        const flats = plan.apartments;
        const text = flats.length ? flatRange(flats[0].number, flats.at(-1)!.number) : owner.label.toUpperCase();
        label(anchor(0), anchor(1), 1.67, text, owner.center, width, 0.215);
        label(anchor(0), anchor(1), 1.99, 'ЭТАЖ ' + plan.floorNumber, owner.center, width, 0.26);
      }
    }
  }
  if (entry && entryRoom && (firstHall || entryRoom).role !== 'vestibule') {
    const source = middle(entry), n = plan.inward, right = { x: -n.z, z: n.x };
    const relative = (p: P, axis: P) => (p.x - source.x) * axis.x + (p.z - source.z) * axis.z;
    // The first wall straight ahead of the threshold is visible through a
    // glazed vestibule. Its sign points to the actual portal in the plan.
    const facing = plan.walls.flatMap((w) => {
      const alongA = relative(w.a, right), alongB = relative(w.b, right), len = dist(w.a, w.b);
      if (len < 0.9 || Math.abs(alongA - alongB) < len * 0.97 || alongA * alongB > 0) return [];
      const c = mix(w.a, w.b, alongA / (alongA - alongB));
      const depth = relative(c, n);
      if (depth < 2.25 || depth > 10 || plan.windows.some((v) => segmentDist(c, v) < 0.53)) return [];
      return [{ w, c, depth }];
    }).sort((a, b) => a.depth - b.depth)[0];
    if (facing) {
      const { w, c } = facing, len = dist(w.a, w.b);
      const width = Math.min(1.05, len - 0.12);
      const t = limit(dist(w.a, c), width / 2 + 0.04, len - width / 2 - 0.04);
      const a = mix(w.a, w.b, (t - width / 2) / len), b = mix(w.a, w.b, (t + width / 2) / len);
      const serves = new Map<string, Portal>();
      const reached = new Set([entryRoom.id]);
      for (const id of reached) {
        for (const p of plan.portals) {
          const other = p.from === id ? p.to : p.to === id ? p.from : '';
          if (!other || reached.has(other) || other === 'outside') continue;
          const s = spaces.get(other)!;
          if (s.apartment || s.role === 'service') continue;
          reached.add(other);
          if ((s.role === 'stairs' || s.role === 'lift') && !serves.has(s.role))
            serves.set(s.role, p);
        }
      }
      let y = 1.65;
      for (const [role, portal] of serves) {
        const lateral = relative(middle(portal), right);
        const arrow = Math.abs(lateral) < 0.44 ? '↑' : lateral < 0 ? '←' : '→';
        const text = role === 'stairs' ? 'ЛЕСТНИЦА' : 'ЛИФТ';
        label(a, b, y, lateral < -0.44 ? arrow + ' ' + text : text + ' ' + arrow, source, width, 0.21);
        y -= 0.24;
      }
    }
  }
  for (const [mat, matrices] of batches) {
    const mesh = new THREE.InstancedMesh(assets.cube, mat, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    group.add(mesh);
    instances.push(mesh);
  }
  return {
    group,
    doors,
    cabins,
    down,
    above,
    fittings,
    dispose() {
      group.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of instances) m.dispose();
      group.clear();
    },
  };
}
let closeCurrent: (() => void) | undefined;

/** Opens an isolated first-person interior. Returned disposer and street exit both
 * call onClose exactly once. Keyboard events stay in the focused same-origin frame. */
export function openInterior(
  building: InteriorHouse,
  housingClass: HousingClass,
  doorIndex: number,
  seed: number,
  onClose: () => void,
  entranceNumber = doorIndex + 1,
): () => void {
  closeCurrent?.();
  const prior = document.activeElement as HTMLElement | null;
  if (document.pointerLockElement) document.exitPointerLock();
  const frame = document.createElement('iframe');
  frame.title = 'Исследование подъезда';
  frame.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647;background:#202927;color-scheme:light';
  document.body.append(frame);
  const win = frame.contentWindow!,
    doc = frame.contentDocument!;
  doc.documentElement.lang = 'ru';
  doc.title = frame.title;
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.append(style);
  doc.body.innerHTML = html;
  const el = <T extends HTMLElement>(sel: string) => doc.querySelector<T>(sel)!;
  const canvas = el<HTMLCanvasElement>('.scene'),
    map = el<HTMLCanvasElement>('#map');
  const panel = el('.mapbox'),
    commands = el('.commands'),
    shade = el('.shade'),
    message = el('.status');
  const controller = new AbortController(),
    signal = controller.signal;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(68, 1, 0.045, 400);
  const hemi = new THREE.HemisphereLight('#fffaf0', '#a4b2b4', 1.58),
    sun = new THREE.DirectionalLight('#fff5e3', 1.1);
  sun.position.set(-5, 9, 4);
  const headlamp = new THREE.PointLight('#fff8eb', 2.4, 9, 2);
  camera.add(headlamp);
  scene.add(hemi, sun, camera);
  scene.background = new THREE.Color('#d5e0dc');
  const cache = new Map<number, InteriorPlan>();
  const load = (floor: number) => {
    let value = cache.get(floor);
    if (!value) {
      value = residentialInterior(building, housingClass, rng(seed), doorIndex, floor);
      cache.set(floor, value);
    }
    return value;
  };
  let software = false,
    lastDraw = -Infinity,
    drawState = '';
  let renderer: THREE.WebGLRenderer | undefined,
    assets: Assets | undefined,
    deck: Deck | undefined,
    nextDeck: Deck | undefined;
  let plan: InteriorPlan,
    room: Space,
    pos: P = { x: 0, z: 0 },
    yaw = 0,
    pitch = 0,
    baseY = 0;
  let dead = false,
    raf = 0,
    previous = 0,
    viewSize = '',
    controlKey = '',
    focusMap = false;
  const pressed = new Set<string>(),
    pad = { x: 0, z: 0 };
  const storeys = twoStoreyHeights(building);
  const eye = Math.min(1.59, storeys.first * 0.66, storeys.upper * 0.66);
  type WalkPoint = Point3 & { door?: DoorBody };
  const cars = new Map<string, number>();
  const calls = new Map<string, { to: number; remaining: number }>();
  let walk: WalkPoint[] = [], horizontalTrip = false, destination = '';
  let ride: { kind: Core['kind']; id: string; to: InteriorPlan; cabin?: Cabin; closing: number } | undefined;
  let mapScale = 1,
    mapLeft = 0,
    mapTop = 0,
    minX = 0,
    minZ = 0,
    lastMap = '';
  function close() {
    if (dead) return;
    dead = true;
    controller.abort();
    window.cancelAnimationFrame(raf);
    deck?.dispose();
    nextDeck?.dispose();
    assets?.dispose();
    scene.clear();
    cache.clear();
    pressed.clear();
    renderer?.dispose();
    renderer?.forceContextLoss();
    frame.remove();
    if (closeCurrent === close) closeCurrent = undefined;
    if (prior?.isConnected) prior.focus({ preventScroll: true });
    onClose();
  }
  closeCurrent = close;
  const button = (container: HTMLElement, title: string, action: () => void, hot = false) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = title;
    if (hot) b.className = 'hot';
    // Nodes have the lifetime of their containing control strip.
    b.onclick = action;
    container.append(b);
    return b;
  };
  function ask(title: string, text: string, options: { text: string; run: () => void }[]) {
    pressed.clear();
    pad.x = pad.z = 0;
    shade.hidden = false;
    el('#question').textContent = title;
    el('.sheet p').textContent = text;
    const buttons = el('.sheet .buttons');
    buttons.replaceChildren();
    options.forEach((opt, i) =>
      button(
        buttons,
        opt.text,
        () => {
          shade.hidden = true;
          canvas.focus();
          opt.run();
        },
        i === 0,
      ),
    );
    buttons.querySelector('button')?.focus();
  }
  const status = (s: string) => {
    message.textContent = s;
  };
  function resize() {
    if (dead || !renderer) return;
    const w = win.innerWidth,
      h = win.innerHeight,
      d = software ? 0.72 : Math.min(win.devicePixelRatio || 1, 1.65),
      key = [w, h, d].join('/');
    if (key === viewSize) return;
    viewSize = key;
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    lastMap = '';
  }
  function drawMap() {
    if (!plan) return;
    const w = map.clientWidth,
      h = map.clientHeight,
      d = Math.min(2, win.devicePixelRatio || 1);
    const key = [
      w,
      h,
      d,
      pos.x.toFixed(2),
      pos.z.toFixed(2),
      yaw.toFixed(2),
      plan.floorNumber,
      room?.id,
      destination,
    ].join('|');
    if (key === lastMap || !w || !h) return;
    lastMap = key;
    if (map.width !== Math.round(w * d) || map.height !== Math.round(h * d)) {
      map.width = Math.round(w * d);
      map.height = Math.round(h * d);
    }
    const ctx = map.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const points = plan.section.flat();
    if (!points.length) return;
    minX = Math.min(...points.map((p) => p.x));
    minZ = Math.min(...points.map((p) => p.z));
    const dx = Math.max(...points.map((p) => p.x)) - minX,
      dz = Math.max(...points.map((p) => p.z)) - minZ;
    mapScale = Math.min((w - 22) / Math.max(dx, 1), (h - 16) / Math.max(dz, 1));
    mapLeft = (w - dx * mapScale) / 2;
    mapTop = (h - dz * mapScale) / 2;
    const px = (p: P) => mapLeft + (p.x - minX) * mapScale,
      pz = (p: P) => mapTop + (p.z - minZ) * mapScale;
    const fill = (poly: P[], color: string) => {
      ctx.beginPath();
      poly.forEach((p, i) => (i ? ctx.lineTo(px(p), pz(p)) : ctx.moveTo(px(p), pz(p))));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    const lines = (segs: Line[], col: string, width: number) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const l of segs) {
        ctx.moveTo(px(l.a), pz(l.a));
        ctx.lineTo(px(l.b), pz(l.b));
      }
      ctx.stroke();
    };
    for (const poly of plan.section) fill(poly, '#d7d4ca');
    for (const s of plan.spaces)
      fill(
        s.poly,
        s.id === destination
          ? '#dab36d'
          : s.id === room?.id
            ? '#c5d5c6'
            : s.role === 'stairs' || s.role === 'lift'
              ? '#9aaea8'
              : s.apartment
                ? s.role === 'bath'
                  ? '#d8e1de'
                  : '#f1e7d4'
                : '#e9e9df',
      );
    lines(plan.walls, '#4e5c53', focusMap ? 1.15 : 0.85);
    lines(plan.windows, '#6a9caa', 1.65);
    lines(
      plan.marks.filter((m) => m.kind === 'step' || m.kind === 'cabin'),
      '#60776d',
      0.65,
    );
    lines(
      plan.portals.filter((p) => p.kind === 'apartment'),
      '#a7804e',
      1.25,
    );
    if (horizontalTrip && walk.length) {
      ctx.beginPath();
      ctx.moveTo(px(pos), pz(pos));
      for (const q of walk) ctx.lineTo(px(q), pz(q));
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#a6743b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#283e39';
    for (const core of plan.vertical) {
      const s = plan.spaces.find((s) => s.id === core.spaceId)!;
      const p = mix(s.poly[0], s.poly[2], 0.5);
      ctx.fillText(core.kind === 'stairs' ? '↑' : 'Л', px(p), pz(p));
    }
    if (focusMap) {
      ctx.font = '600 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#4b5048';
      for (const flat of plan.apartments) {
        const p = mix(flat.poly[0], flat.poly[2], 0.5);
        if (dist(flat.poly[0], flat.poly[1]) * mapScale > 20)
          ctx.fillText(String(flat.number), px(p), pz(p));
      }
    }
    if (deck) {
      ctx.save();
      ctx.translate(px(pos), pz(pos));
      ctx.rotate(-yaw);
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(4.5, 4);
      ctx.lineTo(0, 2.4);
      ctx.lineTo(-4.5, 4);
      ctx.closePath();
      ctx.fillStyle = '#0a604e';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
  function updatePlace() {
    el('#level').textContent =
      'Подъезд ' + entranceNumber + ' · Этаж ' + plan.floorNumber + ' из ' + building.floors;
    el('#place').textContent =
      (room?.role === 'lift' ? liftName(coreHere()!) : room?.label || 'План секции') +
      (room?.apartment ? ' · кв. ' + flatNumber(room) : '');
  }
  function locate(p: P) {
    return room && inside(p, room.poly) ? room : plan.spaces.find((s) => inside(p, s.poly));
  }
  function setPos(p: P) {
    pos = p;
    const s = locate(p);
    if (s && s !== room) {
      room = s;
      updatePlace();
      controlKey = '';
    }
  }
  function doorNear() {
    let best: DoorBody | undefined,
      score = Infinity;
    for (const d of deck?.doors ?? []) {
      const p = d.portal;
      if (p.to !== room?.id && p.from !== room?.id) continue;
      const c = middle(p),
        r = dist(pos, c);
      if (r > 1.8) continue;
      const facing = (-(c.x - pos.x) * Math.sin(yaw) - (c.z - pos.z) * Math.cos(yaw)) / (r || 1);
      if ((p.kind === 'entrance' && facing < 0.35) || (facing < -0.25 && r > 0.7)) continue;
      const cost = r - 0.48 * facing;
      if (cost < score) {
        best = d;
        score = cost;
      }
    }
    return best;
  }
  const coreHere = () => plan?.vertical.find((c) => c.spaceId === room?.id);
  function callLift(d: DoorBody) {
    const id = d.portal.to;
    if (calls.has(id)) return;
    const here = plan.floorNumber, from = cars.get(id) ?? 1;
    if (from === here) {
      d.target = 1;
      return;
    }
    const route = Math.abs(plan.floorElevationM - load(from).floorElevationM);
    calls.set(id, { to: here, remaining: 0.5 + route / 3.2 });
    status('Лифт вызван на этаж ' + here);
    controlKey = '';
  }
  function showCar(d: DoorBody, cabin: Cabin, openness: number) {
    const { a, b } = d.portal, w = dist(a, b);
    d.leaf.position.x = -w * openness / 2;
    d.secondLeaf!.position.x = w * openness / 2;
    cabin.shutters.forEach((part, i) => {
      const offset = (i === 0 ? -1 : 1) * openness / 2;
      part.position.set((b.x - a.x) * offset, 0, (b.z - a.z) * offset);
    });
  }
  function toggle(d: DoorBody) {
    if (d.portal.kind === 'entrance') {
      close();
      return;
    }
    if (walk.length && !ride) {
      walk = [];
      horizontalTrip = false;
      destination = '';
    }
    if (d.target && segmentDist(pos, d.portal) < 0.24) {
      status('Отойдите от проёма, чтобы закрыть дверь.');
      return;
    }
    if (d.slider && !d.target) callLift(d);
    else {
      d.target = d.target ? 0 : 1;
      status('');
    }
    controlKey = '';
  }
  function floorChange(core: Core, to: number) {
    if (
      ride ||
      !deck ||
      !assets ||
      !Number.isInteger(to) ||
      to < 1 ||
      to > building.floors ||
      to === plan.floorNumber
    )
      return;
    if (core.kind === 'stairs' && Math.abs(to - plan.floorNumber) !== 1) return;
    const isLift = core.kind === 'lift';
    if (isLift && (cars.get(core.spaceId) ?? 1) !== plan.floorNumber) return;
    let next: InteriorPlan;
    try {
      next = load(to);
    } catch {
      status('План этажа недоступен.');
      return;
    }
    const nc = next.vertical.find((c) => c.spaceId === core.spaceId);
    const lower = to > plan.floorNumber ? plan : next;
    const points = lower.vertical.find((c) => c.spaceId === core.spaceId)?.pathUp;
    if (next.status === 'unavailable' || !nc || (!isLift && !points?.length)) {
      status('На этаже ' + to + ' нет связанной площадки.');
      return;
    }
    const arrival = next.spaces.find((s) => s.id === core.spaceId)!;
    const cabin = isLift ? deck.cabins.get(core.spaceId) : undefined;
    nextDeck = buildDeck(next);
    scene.add(nextDeck.group);
    let closing = 0;
    if (cabin) {
      nextDeck.group.visible = false;
      const door = deck.doors.find((d) => d.portal.to === core.spaceId)!;
      door.target = 0;
      closing = door.open / 3.2 + 0.14;
      // Stand inside the car before the floor moves, clear of the closing leaves.
      pos = { ...room.center };
      walk = [{ ...arrival.center, yM: next.floorElevationM }];
    } else {
      (to > plan.floorNumber ? nextDeck : deck).down.visible = false;
      (to > plan.floorNumber ? deck : nextDeck).above.visible = false;
      walk = to > plan.floorNumber ? [...points!] : [...points!].reverse();
    }
    pressed.clear();
    pad.x = pad.z = 0;
    horizontalTrip = false;
    destination = '';
    ride = { kind: core.kind, id: core.spaceId, to: next, cabin, closing };
    controlKey = '';
    status((isLift ? liftName(core) : 'Лестница') + ' · этаж ' + to);
  }
  function finishRide() {
    if (!ride || !nextDeck || !deck) return;
    const { id, to, kind } = ride;
    deck.dispose();
    deck = nextDeck;
    nextDeck = undefined;
    deck.down.visible = true;
    deck.above.visible = true;
    deck.group.visible = true;
    if (kind === 'lift') cars.set(id, to.floorNumber);
    plan = to;
    room = plan.spaces.find((s) => s.id === id)!;
    pos = { ...room.center };
    baseY = plan.floorElevationM;
    ride = undefined;
    updatePlace();
    controlKey = '';
    lastMap = '';
    const d = deck.doors.find((d) => d.portal.to === id);
    if (d) {
      d.target = 1;
      yaw = yawTo(pos, middle(d.portal));
    }
    status('');
  }
  function routeTo(goal: Space) {
    if (!deck || ride || !shade.hidden) return;
    const previous = new Map<string, Portal>(),
      seen = new Set([room.id]);
    for (const id of seen) {
      if (id === goal.id) break;
      for (const door of plan.portals) {
        const next = door.from === id ? door.to : door.to === id ? door.from : '';
        if (!next || next === 'outside' || seen.has(next)) continue;
        seen.add(next);
        previous.set(next, door);
      }
    }
    if (!seen.has(goal.id)) {
      status('К этому помещению нет прохода.');
      return;
    }
    const path: { p: Portal; id: string }[] = [];
    for (let id = goal.id; id !== room.id; ) {
      const p = previous.get(id)!;
      path.unshift({ p, id });
      id = p.to === id ? p.from : p.to;
    }
    walk = [{ ...room.center, yM: baseY }];
    for (const { p, id } of path) {
      walk.push(
        { ...middle(p), yM: baseY, door: deck.doors.find((d) => d.portal === p) },
        { ...plan.spaces.find((s) => s.id === id)!.center, yM: baseY },
      );
    }
    horizontalTrip = true;
    destination = goal.id;
    status('Идём: ' + goal.label.toLowerCase());
    controlKey = '';
    canvas.focus();
  }
  function stopWalk() {
    if (!horizontalTrip) return;
    walk = [];
    horizontalTrip = false;
    destination = '';
    status('');
    controlKey = '';
  }
  function refreshControls() {
    if (!deck || !room) return;
    const core = coreHere(),
      d = doorNear(),
      key = [room.id, plan.floorNumber, d?.portal.from, d?.portal.to, d?.target, d && calls.has(d.portal.to), !!ride, horizontalTrip].join(
        '|',
      );
    if (key === controlKey) return;
    controlKey = key;
    const selectedFloor = commands.querySelector('select')?.value;
    commands.replaceChildren();
    if (ride) return;
    if (horizontalTrip) {
      button(commands, 'Остановиться', stopWalk);
      return;
    }
    if (core?.kind === 'stairs') {
      if (plan.floorNumber < core.last)
        button(
          commands,
          'Подняться на ' + (plan.floorNumber + 1),
          () => floorChange(core, plan.floorNumber + 1),
          true,
        );
      if (plan.floorNumber > core.first)
        button(commands, 'Спуститься на ' + (plan.floorNumber - 1), () =>
          floorChange(core, plan.floorNumber - 1),
        );
    } else if (core?.kind === 'lift') {
      const sel = doc.createElement('select');
      sel.setAttribute('aria-label', 'Этаж назначения');
      for (let f = 1; f <= core.last; f++) {
        const opt = doc.createElement('option');
        opt.value = String(f);
        opt.textContent = 'Этаж ' + f;
        opt.disabled = f === plan.floorNumber;
        sel.append(opt);
      }
      sel.value = selectedFloor && Number(selectedFloor) !== plan.floorNumber && Number(selectedFloor) <= core.last
        ? selectedFloor : String(plan.floorNumber === core.last ? core.last - 1 : plan.floorNumber + 1);
      commands.append(sel);
      button(commands, 'Поехать', () => floorChange(core, Number(sel.value)), true);
    }
    if (d && d.portal.kind !== 'entrance') {
      const target = plan.spaces.find((s) => s.id === d.portal.to);
      const what =
        d.portal.kind === 'apartment'
          ? 'квартиру ' + flatNumber(target!)
          : d.slider
            ? 'лифт'
            : 'дверь';
      if (d.slider && !d.target && (cars.get(d.portal.to) ?? 1) !== plan.floorNumber) {
        const pending = calls.has(d.portal.to);
        const call = button(commands, pending ? 'Лифт едет' : 'Вызвать лифт', () => toggle(d), true);
        call.disabled = pending;
      } else button(commands, (d.target ? 'Закрыть ' : 'Открыть ') + what, () => toggle(d), !core);
    }
  }
  function blocked(p: P) {
    const s = locate(p);
    if (!s) return true;
    if (s.role === 'stairs') {
      const [a, b, , c] = s.poly,
        other = dist(a, b) > dist(a, c) ? b : c,
        len = dist(a, other);
      if (
        Math.abs(((p.x - s.center.x) * (other.x - a.x) + (p.z - s.center.z) * (other.z - a.z)) / len) > 0.56
      )
        return true;
    }
    for (const w of plan.walls) if (segmentDist(p, w) < 0.145) return true;
    if (deck!.fittings.some((f) => hitsFitting(p, f, 0.145))) return true;
    for (const d of deck!.doors) {
      if (d.portal.kind === 'entrance' || d.open < 0.85) {
        if (segmentDist(p, d.portal) < 0.15) return true;
      } else if (!d.slider) {
        const len = dist(d.portal.a, d.portal.b),
          theta = d.yaw - d.inward * d.open * Math.PI * 0.48;
        const b = { x: d.portal.a.x + Math.cos(theta) * len, z: d.portal.a.z - Math.sin(theta) * len };
        if (segmentDist(p, { a: d.portal.a, b }) < 0.12) return true;
      }
    }
    return false;
  }
  function manual(dt: number) {
    let forward =
      Number(pressed.has('KeyW') || pressed.has('ArrowUp')) -
      Number(pressed.has('KeyS') || pressed.has('ArrowDown')) -
      pad.z;
    let side = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA')) + pad.x;
    yaw += (Number(pressed.has('ArrowLeft')) - Number(pressed.has('ArrowRight'))) * dt * 1.9;
    if (!forward && !side) return;
    stopWalk();
    const norm = Math.max(1, Math.hypot(forward, side));
    forward /= norm;
    side /= norm;
    const speed = pressed.has('ShiftLeft') ? 3.4 : 2.25;
    const dx = (-Math.sin(yaw) * forward + Math.cos(yaw) * side) * speed * dt,
      dz = (-Math.cos(yaw) * forward - Math.sin(yaw) * side) * speed * dt;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.065));
    for (let i = 0; i < n; i++) {
      const p = { x: pos.x + dx / n, z: pos.z + dz / n };
      if (!blocked(p)) setPos(p);
      else {
        const [a, b] = room.poly,
          ax = (b.x - a.x) / dist(a, b),
          az = (b.z - a.z) / dist(a, b);
        for (const [x, z] of [
          [ax, az],
          [-az, ax],
        ]) {
          const f = (dx * x + dz * z) / n;
          const q = { x: pos.x + f * x, z: pos.z + f * z };
          if (!blocked(q)) setPos(q);
        }
      }
    }
  }
  function advance(dt: number) {
    const p = walk[0];
    if (!p) return;
    const delta = Math.hypot(pos.x - p.x, pos.z - p.z, baseY - p.yM);
    if (p.door && delta < 1.6) {
      if (p.door.slider) callLift(p.door);
      else p.door.target = 1;
      if (delta < 0.4 && p.door.open < 0.9) return;
    }
    const t = Math.min(1, ((ride?.kind === 'lift' ? 2.9 : ride ? 1.85 : 2.8) * dt) / (delta || 1));
    if ((horizontalTrip || ride?.kind === 'stairs') && dist(pos, p) > 0.14) {
      const angle = yawTo(pos, p) - yaw;
      yaw += Math.atan2(Math.sin(angle), Math.cos(angle)) * Math.min(1, dt * 7);
    }
    const q = mix(pos, p, t);
    if (ride) pos = q;
    else setPos(q);
    baseY += (p.yM - baseY) * t;
    if (ride?.cabin) {
      ride.cabin.group.position.y = baseY - plan.floorElevationM;
      const { first, upper } = storeys;
      const level = baseY < first ? 1 : Math.floor((baseY - first + 1e-6) / upper) + 2;
      if (ride.cabin.display) ride.cabin.display.material = assets!.plaque(String(level));
    }
    if (delta < 0.004 || t >= 1) {
      walk.shift();
      if (!walk.length) {
        if (ride) finishRide();
        else {
          const core = coreHere(),
            path = core?.pathUp.length
              ? core.pathUp
              : core && plan.floorNumber > 1
                ? load(plan.floorNumber - 1).vertical.find((c) => c.spaceId === core.spaceId)?.pathUp
                : undefined;
          const view = core?.kind === 'stairs' ? path?.[2] : plan.windows.find((w) => w.spaceId === room.id);
          if (view) {
            yaw = yawTo(pos, 'a' in view ? middle(view) : view);
            pitch = core?.kind === 'stairs' ? -0.12 : -0.06;
          }
          stopWalk();
        }
      }
    }
  }
  function animate(ms: number) {
    if (dead) return;
    if (!frame.isConnected) {
      close();
      return;
    }
    raf = window.requestAnimationFrame(animate);
    if (!renderer || !deck) return;
    const dt = previous ? Math.min(0.15, (ms - previous) / 1000) : 0;
    previous = ms;
    resize();
    if (shade.hidden) {
      if (!ride) manual(dt);
      for (const [id, call] of calls) {
        call.remaining -= dt;
        if (call.remaining > 0) continue;
        calls.delete(id);
        cars.set(id, call.to);
        if (call.to === plan.floorNumber) {
          const door = deck.doors.find((d) => d.portal.to === id);
          if (door) door.target = 1;
          if (!horizontalTrip && !ride) status('Лифт прибыл');
        }
        controlKey = '';
      }
      const closing = ride && ride.closing > 0;
      for (const d of deck.doors) {
        d.open += limit(d.target - d.open, -dt * 3.2, dt * 3.2);
        if (d.slider) {
          const id = d.portal.to, car = deck.cabins.get(id)!;
          car.group.visible = (cars.get(id) ?? 1) === plan.floorNumber || ride?.id === id;
          showCar(d, car, d.open);
          if (d.indicator) {
            const floor = cars.get(id) ?? 1;
            const call = calls.get(id);
            const text = call ? (floor < call.to ? '↑' : '↓') : String(floor);
            d.indicator.material = assets!.plaque(text);
          }
        } else d.root.rotation.y = d.yaw - d.inward * d.open * Math.PI * 0.48;
      }
      if (closing) ride!.closing -= dt;
      else if (walk.length) advance(dt);
    }
    camera.rotation.order = 'YXZ';
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    camera.position.set(pos.x, baseY + eye, pos.z);
    const signature = [
      pos.x.toFixed(3),
      pos.z.toFixed(3),
      baseY.toFixed(3),
      pitch.toFixed(4),
      yaw.toFixed(4),
      viewSize,
      plan.floorNumber,
    ].join('/');
    const moving = walk.length > 0 || !!ride || calls.size > 0 || deck.doors.some((d) => Math.abs(d.open - d.target) > 0.001);
    if (signature !== drawState || moving || ms - lastDraw > 450) {
      renderer.render(scene, camera);
      drawState = signature;
      lastDraw = ms;
    }
    refreshControls();
    drawMap();
  }
  function buildDeck(floor: InteriorPlan) {
    const n = floor.floorNumber;
    return makeDeck(floor, n > 1 ? load(n - 1) : undefined,
      n < floor.floors ? load(n + 1).storeyHeightM : undefined, assets!, entranceNumber);
  }
  function flatNumber(s: Space) {
    return plan.apartments.find((flat) => flat.id === s.apartment)?.number;
  }
  function start() {
    if (dead || renderer) return;
    try {
      const threshold = plan.portals.find((p) => p.kind === 'entrance');
      if (!threshold) throw Error('Входной проём отсутствует.');
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
      const gl = renderer.getContext(),
        info = gl.getExtension('WEBGL_debug_renderer_info');
      software =
        !!info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      assets = new Assets(doc, plan);
      deck = buildDeck(plan);
      scene.add(deck.group);
      room = plan.spaces.find((s) => s.id === threshold.to)!;
      const p = middle(threshold), n = plan.inward;
      const forward = { x: p.x + 0.36 * n.x, z: p.z + 0.36 * n.z };
      pos = inside(forward, room.poly) ? forward : mix(p, room.center, 0.36);
      yaw = yawTo(p, { x: p.x + n.x, z: p.z + n.z });
      pitch = -0.04;
      if (room.role === 'vestibule') {
        const inner = deck.doors.find(
          (d) => d.portal.kind === 'door' && (d.portal.to === room.id || d.portal.from === room.id),
        );
        if (inner) {
          const c = middle(inner.portal);
          const onward = (c.x - pos.x) * n.x + (c.z - pos.z) * n.z;
          if (onward > 0) yaw = yawTo(pos, c);
        }
      }
      baseY = plan.floorElevationM;
      updatePlace();
      canvas.focus();
      resize();
      raf = window.requestAnimationFrame(animate);
    } catch (error) {
      ask('Не удалось открыть подъезд', error instanceof Error ? error.message : 'Требуется WebGL 2.', [
        { text: 'Вернуться на улицу', run: close },
      ]);
    }
  }
  el('#leave').addEventListener('click', close, { signal });
  el('#mapSize').addEventListener(
    'click',
    () => {
      focusMap = !focusMap;
      panel.classList.toggle('large', focusMap);
      el('#mapSize').setAttribute('aria-expanded', String(focusMap));
      el('#mapSize span').textContent = focusMap ? 'Свернуть' : 'Развернуть';
      lastMap = '';
      drawMap();
    },
    { signal },
  );
  map.addEventListener(
    'pointermove',
    (e) => {
      if (!deck || e.pointerType !== 'mouse') return;
      const r = map.getBoundingClientRect();
      const p = {
        x: minX + (e.clientX - r.left - mapLeft) / mapScale,
        z: minZ + (e.clientY - r.top - mapTop) / mapScale,
      };
      const s = plan.spaces.find((s) => inside(p, s.poly));
      map.title = s ? s.label + (s.apartment ? ' · кв. ' + flatNumber(s) : '') : 'План этажа';
    },
    { signal },
  );
  map.addEventListener(
    'click',
    (e) => {
      if (!deck || ride || !shade.hidden) return;
      const rect = map.getBoundingClientRect();
      const p = {
        x: minX + (e.clientX - rect.left - mapLeft) / mapScale,
        z: minZ + (e.clientY - rect.top - mapTop) / mapScale,
      };
      const s = plan.spaces.find((s) => inside(p, s.poly));
      if (s) routeTo(s);
    },
    { signal },
  );
  let drag: { id: number; x: number; y: number; travel: number } | undefined;
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!shade.hidden || e.button !== 0 || drag) return;
      e.preventDefault();
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, travel: 0 };
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (drag?.id !== e.pointerId || !drag) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.travel += Math.hypot(dx, dy);
      yaw -= dx * 0.006;
      pitch = limit(pitch - dy * 0.005, -1.15, 1.15);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const click = drag.travel < 5;
      drag = undefined;
      if (click && deck && !ride && !horizontalTrip) {
        const d = doorNear();
        if (d && d.portal.kind !== 'entrance') toggle(d);
      }
    },
    { signal },
  );
  canvas.addEventListener(
    'lostpointercapture',
    () => {
      drag = undefined;
    },
    { signal },
  );
  const knob = el('.pad i'),
    stick = el('.pad');
  let stickId: number | undefined;
  function steer(e: PointerEvent) {
    if (stickId !== e.pointerId) return;
    const b = stick.getBoundingClientRect();
    const x = (e.clientX - b.left - b.width / 2) / 32,
      z = (e.clientY - b.top - b.height / 2) / 32,
      n = Math.max(1, Math.hypot(x, z));
    pad.x = x / n;
    pad.z = z / n;
    knob.style.transform = 'translate(' + pad.x * 27 + 'px,' + pad.z * 27 + 'px)';
  }
  function release() {
    pressed.clear();
    stickId = undefined;
    pad.x = pad.z = 0;
    knob.style.transform = '';
    drag = undefined;
  }
  stick.addEventListener(
    'pointerdown',
    (e) => {
      if (stickId !== undefined) return;
      e.preventDefault();
      stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      steer(e);
    },
    { signal },
  );
  stick.addEventListener('pointermove', steer, { signal });
  stick.addEventListener('lostpointercapture', release, { signal });
  win.addEventListener('blur', release, { signal });
  doc.addEventListener(
    'visibilitychange',
    () => {
      if (doc.hidden) release();
    },
    { signal },
  );
  const moveKeys = [
    'KeyW',
    'KeyS',
    'KeyA',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ShiftLeft',
  ];
  win.addEventListener(
    'keydown',
    (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        return;
      }
      if (e.key === 'Tab') {
        const controls = Array.from(
          (shade.hidden ? doc.body : shade).querySelectorAll<HTMLElement>(
            'button:not(:disabled),select,canvas[tabindex]',
          ),
        ).filter((e) => e.getClientRects().length);
        if (!controls.length) return;
        if (e.shiftKey && doc.activeElement === controls[0]) {
          e.preventDefault();
          controls.at(-1)?.focus();
        } else if (!e.shiftKey && doc.activeElement === controls.at(-1)) {
          e.preventDefault();
          controls[0].focus();
        }
        return;
      }
      if (!shade.hidden || !deck || (doc.activeElement?.tagName === 'SELECT' && e.code !== 'KeyE')) return;
      if (moveKeys.includes(e.code)) {
        e.preventDefault();
        pressed.add(e.code);
        return;
      }
      if (e.code === 'KeyE' && !e.repeat && !ride) {
        e.preventDefault();
        const core = coreHere(),
          d = doorNear();
        if (core?.kind === 'stairs')
          floorChange(core, plan.floorNumber < core.last ? plan.floorNumber + 1 : plan.floorNumber - 1);
        else if (core?.kind === 'lift') commands.querySelector('select')?.focus();
        else if (d) toggle(d);
      }
    },
    { signal },
  );
  win.addEventListener(
    'keyup',
    (e) => {
      pressed.delete(e.code);
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextlost',
    (e) => {
      e.preventDefault();
      if (!dead) {
        window.cancelAnimationFrame(raf);
        ask('3D-вид приостановлен', 'Графический контекст потерян.', [
          { text: 'Вернуться на улицу', run: close },
        ]);
      }
    },
    { signal },
  );
  win.addEventListener(
    'resize',
    () => {
      lastMap = '';
      drawMap();
    },
    { signal },
  );
  try {
    plan = load(1);
    el('#level').textContent = 'Подъезд ' + entranceNumber;
    el('#place').textContent = plan.finish.title;
    if (plan.status === 'unavailable') {
      drawMap();
      const options = [{ text: 'Вернуться на улицу', run: close }];
      if (plan.section.length)
        options.unshift({
          text: 'Посмотреть контур',
          run: () => {
            doc.body.classList.add('outline');
            el('#place').textContent = 'Контур секции';
            status(plan.notes.join(' '));
            lastMap = '';
            drawMap();
            el('#leave').focus();
          },
        });
      ask('Вход недоступен', plan.notes.join('\n'), options);
    } else start();
  } catch (error) {
    ask('Вход недоступен', error instanceof Error ? error.message : 'Некорректный план дома.', [
      { text: 'Вернуться на улицу', run: close },
    ]);
  }
  return close;
}
