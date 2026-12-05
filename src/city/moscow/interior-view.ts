import * as THREE from 'three';
import type { Building, P } from './geometry.ts';
import { residentialInterior, type InteriorPlan, type HousingClass } from './interiors.ts';

type House = Building & { era: string; roof: string; heightM: number };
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
const publicSpace = (s: Space) => !s.apartment && s.role !== 'service';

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
  cabins: Map<string, THREE.Group>;
  down: THREE.Group;
  above: THREE.Group;
  dispose: () => void;
};
class Assets {
  readonly cube = new THREE.BoxGeometry(1, 1, 1);
  readonly mats = new Map<string, THREE.Material>();
  readonly textures: THREE.Texture[] = [];
  readonly old: boolean;
  readonly panel: boolean;
  readonly paint: string;
  readonly base: string;
  readonly wood: string;
  constructor(
    readonly doc: Document,
    plan: InteriorPlan,
  ) {
    this.old = plan.finish.title === 'Лестничный подъезд';
    this.panel = plan.finish.title === 'Секционный подъезд';
    this.paint = this.old ? '#e4d7b8' : this.panel ? '#e7e4d4' : '#e9e3d3';
    this.base = this.old ? '#8a9b87' : this.panel ? '#8eaca5' : '#bfae92';
    this.wood = this.old ? '#785039' : this.panel ? '#676054' : '#946c4f';
  }
  mat(color: string) {
    let m = this.mats.get(color);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color });
      this.mats.set(color, m);
    }
    return m;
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
      g.fillStyle = this.old ? '#bfad8c' : this.panel ? '#aaa89c' : '#c2bbab';
      g.fillRect(0, 0, 192, 192);
      for (let i = 0; i < 2000; i++) {
        g.fillStyle = pattern() < 0.45 ? '#ffffff30' : '#534f4934';
        g.fillRect(pattern() * 192, pattern() * 192, 1 + pattern() * 1.7, 1);
      }
      g.fillStyle = '#807c6e';
      g.fillRect(0, 0, 192, 2);
      g.fillRect(0, 0, 2, 192);
      if (this.old) {
        g.fillStyle = '#5e6558';
        g.beginPath();
        g.moveTo(0, 16);
        g.lineTo(16, 0);
        g.lineTo(0, 0);
        g.fill();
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
function makeDeck(plan: InteriorPlan, lower: InteriorPlan | undefined, h: number, assets: Assets): Deck {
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
    const rate = s.apartment && s.role !== 'bath' ? 1.9 : assets.old ? 0.38 : 0.66;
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
      const lamp = Math.min(assets.old ? 0.4 : 1.05, Math.max(w, depth) * 0.45);
      box(p.x, cap - 0.035, p.z, lamp, 0.055, 0.18, ang + (w < depth ? Math.PI / 2 : 0), '#6b716c');
      box(p.x, cap - 0.069, p.z, lamp * 0.92, 0.015, 0.145, ang + (w < depth ? Math.PI / 2 : 0), '#fff7dd');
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
  function wall(a: P, b: P) {
    beam(a, b, 0, cap, 0.1, assets.paint);
    beam(a, b, 0.07, Math.min(1.02, cap * 0.42), 0.108, assets.base);
    beam(a, b, 0, 0.09, 0.133, '#6e6c61');
    beam(a, b, Math.min(1.02, cap * 0.42), Math.min(1.05, cap * 0.42 + 0.03), 0.12, '#827c68');
    const len = dist(a, b);
    if (len < 0.002) return;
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
        beam(a, b, 0, 0.85, 0.11, assets.paint);
        beam(a, b, head, cap, 0.11, assets.paint);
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
    cabins = new Map<string, THREE.Group>();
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
    beam(p.a, p.b, head, cap, 0.1, assets.paint);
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
    const doorColor = lift
      ? '#8a9899'
      : outer
        ? '#78969a'
        : p.kind === 'apartment'
          ? assets.wood
          : publicSpace(target)
            ? '#7e9086'
            : '#bbab96';
    const glazed =
      !lift &&
      (outer || target.role === 'vestibule' || from?.role === 'vestibule' || target.role === 'stairs');
    if (glazed) {
      const metal = outer ? '#424e4b' : '#57645d';
      for (const x of [0.046, w - 0.046]) box(x, head / 2, 0, 0.066, head - 0.04, 0.068, 0, metal, leaf);
      for (const y of [0.13, 1.02, head - 0.06])
        box(w / 2, y, 0, w - 0.05, y === 0.13 ? 0.24 : 0.08, 0.068, 0, metal, leaf);
      box(w / 2, head / 2, 0, w - 0.15, head - 0.23, 0.016, 0, assets.glass(), leaf);
    } else box(w / 2, head / 2, 0, w - 0.045, head - 0.04, 0.042, 0, doorColor, leaf);
    if (lift) {
      box(w / 2, head / 2, 0.024, 0.016, head - 0.06, 0.011, 0, '#495657', leaf);
    } else {
      for (const side of [-1, 1]) box(w * 0.82, 0.96, 0.04 * side, 0.12, 0.026, 0.057, 0, '#cab995', leaf);
    }
    if (from && (p.kind === 'apartment' || lift || target.role === 'stairs')) {
      const text = lift
        ? 'ЛИФТ'
        : target.role === 'stairs'
          ? 'ЛЕСТНИЦА'
          : 'КВ. ' + target.apartment?.split('-').at(-1);
      label(p.a, p.b, Math.min(head + 0.16, cap - 0.105), text, from.center, Math.min(w, 0.57), 0.18);
    }
    doors.push({ portal: p, root, leaf, yaw: a, inward: sign, open: 0, target: 0, slider: lift });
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
        box(v.x, v.y - 0.44, v.z, 0.035, 0.88, 0.035, 0, '#64706a', parent);
      }
      const va = railP(0),
        vb = railP(1),
        m = new THREE.Mesh(assets.cube, assets.mat(assets.old ? '#795038' : '#57635d'));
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
        for (let i = 0; i < 4; i++)
          beam(s.poly[i], s.poly[(i + 1) % 4], h - 0.08, 2 * h - 0.06, 0.1, assets.paint, above);
        full(2 * h - 0.04, '#e5e3d8', above);
      } else full(h - 0.04, '#e5e3d8', above);
      if (low?.length) {
        stairs(low, down);
        full(-h - 0.055, '#b1b1a6', down);
        for (let i = 0; i < 4; i++) beam(s.poly[i], s.poly[(i + 1) % 4], -h, -0.06, 0.1, assets.paint, down);
      } else full(-0.061, '#aea99b', down);
    } else {
      const cabin = new THREE.Group();
      group.add(cabin);
      cabins.set(s.id, cabin);
      const [a, b, , d] = s.poly,
        w = dist(a, b),
        depth = dist(a, d),
        ang = -Math.atan2(b.z - a.z, b.x - a.x);
      box(p.x, -0.04, p.z, w, 0.08, depth, ang, '#757d77', cabin);
      box(p.x, head + 0.03, p.z, w, 0.06, depth, ang, '#e1e2d9', cabin);
      const portal = doors.find((d) => d.portal.to === s.id)?.portal;
      if (portal) {
        const shut = new THREE.Group();
        cabin.add(shut);
        shut.name = 'rideDoors';
        shut.visible = false;
        const c = middle(portal),
          n = dist(c, p) || 1,
          off = { x: ((p.x - c.x) * 0.09) / n, z: ((p.z - c.z) * 0.09) / n };
        const aa = { x: portal.a.x + off.x, z: portal.a.z + off.z },
          bb = { x: portal.b.x + off.x, z: portal.b.z + off.z };
        beam(aa, bb, 0, head, 0.045, '#97a39f', shut);
        const seam = mix(aa, bb, 0.5);
        box(seam.x, head / 2, seam.z, 0.032, head, 0.032, 0, '#63716f', shut);
      }
      const rails = plan.marks.filter((m) => m.kind === 'cabin' && inside(middle(m), s.poly));
      for (const m of rails) {
        beam(m.a, m.b, 0, head, 0.065, '#99a5a2', cabin);
        beam(m.a, m.b, 0.85, 0.9, 0.1, '#657571', cabin);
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
        label(a, b, 1.5, String(plan.floorNumber), p, 0.17, 0.1, cabin);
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
  for (const mark of plan.marks) {
    const c = middle(mark),
      a = -Math.atan2(mark.b.z - mark.a.z, mark.b.x - mark.a.x),
      w = dist(mark.a, mark.b);
    if (mark.kind === 'doormat') {
      box(c.x, 0.012, c.z, w, 0.02, 0.28, a, '#4e5249');
      continue;
    }
    if (mark.kind !== 'mailboxes' && mark.kind !== 'floorSign') continue;
    const owner = plan.spaces.find((s) => inside(c, s.poly));
    if (!owner) continue;
    // The generator marks a room, but an opening can cut the suggested wall.
    // Mount fittings on a sufficiently long solid interval of the same room.
    const host = plan.walls
      .filter(
        (line) =>
          dist(line.a, line.b) > 0.65 &&
          owner.poly.some((v, i) => {
            const edge = { a: v, b: owner.poly[(i + 1) % 4] };
            return segmentDist(line.a, edge) < 1e-4 && segmentDist(line.b, edge) < 1e-4;
          }),
      )
      .sort((a, b) => segmentDist(c, a) - segmentDist(c, b))[0];
    if (!host) continue;
    const width = Math.min(w, dist(host.a, host.b) - 0.1),
      ang = -Math.atan2(host.b.z - host.a.z, host.b.x - host.a.x);
    const centre = middle(host),
      nx = Math.sin(ang),
      nz = Math.cos(ang);
    const sign = nx * (owner.center.x - centre.x) + nz * (owner.center.z - centre.z) > 0 ? 1 : -1;
    const along = (f: number) => mix(host.a, host.b, 0.5 + ((f - 0.5) * width) / dist(host.a, host.b));
    if (mark.kind === 'mailboxes') {
      const n = Math.max(1, Math.floor(width / 0.22));
      for (let j = 0; j < n; j++)
        for (let row = 0; row < 3; row++) {
          const p = along((j + 0.5) / n),
            y = 0.88 + row * 0.19;
          box(
            p.x + sign * nx * 0.11,
            y,
            p.z + sign * nz * 0.11,
            width / n - 0.012,
            0.18,
            0.09,
            ang,
            '#b4b8aa',
          );
          box(
            p.x + sign * nx * 0.159,
            y + 0.03,
            p.z + sign * nz * 0.159,
            (width / n) * 0.62,
            0.016,
            0.009,
            ang,
            '#47554e',
          );
        }
    } else
      label(along(0), along(1), 1.57, 'ЭТАЖ ' + plan.floorNumber, owner.center, Math.min(width, 0.8), 0.28);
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
  building: House,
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
  const height = building.heightM / building.floors,
    eye = Math.min(1.59, height * 0.66);
  type WalkPoint = Point3 & { door?: DoorBody };
  let walk: WalkPoint[] = [],
    horizontalTrip = false,
    destination = '',
    stopAt = 1;
  let ride: { kind: Core['kind']; id: string; to: InteriorPlan; cabin?: THREE.Group } | undefined;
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
          ctx.fillText(flat.id.split('-').at(-1)!, px(p), pz(p));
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
      (room?.label || 'План секции') + (room?.apartment ? ' · кв. ' + room.apartment.split('-').at(-1) : '');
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
    d.target = d.target ? 0 : 1;
    controlKey = '';
    status('');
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
    stopAt = to;
    const step = plan.floorNumber + Math.sign(to - plan.floorNumber);
    let next: InteriorPlan;
    try {
      next = load(step);
    } catch {
      status('План этажа недоступен.');
      return;
    }
    const nc = next.vertical.find((c) => c.spaceId === core.spaceId);
    const lower = step > plan.floorNumber ? plan : next;
    const points = lower.vertical.find((c) => c.spaceId === core.spaceId)?.pathUp;
    if (next.status === 'unavailable' || !nc || !points?.length) {
      ask(
        'Переход недоступен',
        next.notes.join('\n') || 'На соседнем этаже отсутствует связанная площадка.',
        [
          { text: 'Остаться на этаже', run: () => {} },
          { text: 'Выйти на улицу', run: close },
        ],
      );
      return;
    }
    const route = step > plan.floorNumber ? [...points] : [...points].reverse();
    nextDeck = makeDeck(next, step > 1 ? load(step - 1) : undefined, height, assets);
    scene.add(nextDeck.group);
    (step > plan.floorNumber ? nextDeck : deck).down.visible = false;
    (step > plan.floorNumber ? deck : nextDeck).above.visible = false;
    const cabin = core.kind === 'lift' ? deck.cabins.get(core.spaceId) : undefined;
    if (cabin) {
      const front = cabin.getObjectByName('rideDoors');
      if (front) front.visible = true;
      const other = nextDeck.cabins.get(core.spaceId);
      if (other) other.visible = false;
    }
    // Doors shut before the car moves. The cab travels with the camera.
    for (const d of deck.doors)
      if (d.portal.to === core.spaceId && cabin) {
        d.open = d.target = 0;
      }
    pressed.clear();
    pad.x = pad.z = 0;
    horizontalTrip = false;
    destination = '';
    walk = route;
    ride = { kind: core.kind, id: core.spaceId, to: next, cabin };
    controlKey = '';
    status((cabin ? 'Лифт' : 'Лестница') + ' · этаж ' + step);
  }
  function finishRide() {
    if (!ride || !nextDeck || !deck) return;
    const { id, to, kind } = ride;
    deck.dispose();
    deck = nextDeck;
    nextDeck = undefined;
    deck.down.visible = true;
    deck.above.visible = true;
    const c = deck.cabins.get(id);
    if (c) c.visible = true;
    plan = to;
    room = plan.spaces.find((s) => s.id === id)!;
    pos = { ...room.center };
    baseY = plan.floorElevationM;
    ride = undefined;
    updatePlace();
    controlKey = '';
    lastMap = '';
    const d = deck.doors.find((d) => d.portal.to === id);
    if (kind === 'lift' && stopAt !== plan.floorNumber) {
      floorChange(coreHere()!, stopAt);
      return;
    }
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
      key = [room.id, plan.floorNumber, d?.portal.from, d?.portal.to, d?.target, !!ride, horizontalTrip].join(
        '|',
      );
    if (key === controlKey) return;
    controlKey = key;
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
      sel.value = String(plan.floorNumber === core.last ? core.last - 1 : plan.floorNumber + 1);
      commands.append(sel);
      button(commands, 'Поехать', () => floorChange(core, Number(sel.value)), true);
    }
    if (d && d.portal.kind !== 'entrance') {
      const target = plan.spaces.find((s) => s.id === d.portal.to);
      const what =
        d.portal.kind === 'apartment'
          ? 'квартиру ' + target?.apartment?.split('-').at(-1)
          : d.slider
            ? 'лифт'
            : 'дверь';
      button(commands, (d.target ? 'Закрыть ' : 'Открыть ') + what, () => toggle(d), !core);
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
      p.door.target = 1;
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
    if (ride?.cabin) ride.cabin.position.y = baseY - plan.floorElevationM;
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
      if (walk.length) advance(dt);
      for (const d of deck.doors) {
        d.open += limit(d.target - d.open, -dt * 3.2, dt * 3.2);
        if (d.slider) d.leaf.position.x = -dist(d.portal.a, d.portal.b) * d.open;
        else d.root.rotation.y = d.yaw - d.inward * d.open * Math.PI * 0.48;
      }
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
    const moving = walk.length > 0 || !!ride || deck.doors.some((d) => Math.abs(d.open - d.target) > 0.001);
    if (signature !== drawState || moving || ms - lastDraw > 450) {
      renderer.render(scene, camera);
      drawState = signature;
      lastDraw = ms;
    }
    refreshControls();
    drawMap();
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
      deck = makeDeck(plan, undefined, height, assets);
      scene.add(deck.group);
      room = plan.spaces.find((s) => s.id === threshold.to)!;
      const p = middle(threshold),
        len = dist(p, room.center);
      pos = mix(p, room.center, Math.min(0.28 / (len || 1), 0.7));
      yaw = yawTo(p, room.center);
      pitch = -0.07;
      if (room.role === 'vestibule') {
        const inner = deck.doors.find(
          (d) => d.portal.kind === 'door' && (d.portal.to === room.id || d.portal.from === room.id),
        );
        if (inner) {
          inner.target = 1;
          inner.open = 1;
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
      map.title = s ? s.label + (s.apartment ? ' · кв. ' + s.apartment.split('-').at(-1) : '') : 'План этажа';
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
    } else if (
      plan.status === 'partial' &&
      (plan.areas.coverage < 0.8 ||
        !plan.apartments.length ||
        plan.notes.some((n) => /лифта|отделена/.test(n)))
    ) {
      drawMap();
      ask(
        'Доступна часть секции',
        'Покрытие этажа — ' + Math.round(100 * plan.areas.coverage) + '%. ' + plan.notes.join(' '),
        [
          { text: 'Осмотреть доступную часть', run: start },
          { text: 'Вернуться на улицу', run: close },
        ],
      );
    } else start();
  } catch (error) {
    ask('Вход недоступен', error instanceof Error ? error.message : 'Некорректный план дома.', [
      { text: 'Вернуться на улицу', run: close },
    ]);
  }
  return close;
}
