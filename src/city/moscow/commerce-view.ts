import * as THREE from 'three';
import { зерно } from '../plan.ts';
import { коробка, собратьТвердь, type Форма } from '../твердь.ts';
import { facadeThreshold } from './facades-3d.ts';
import { Instances } from './scene-geometry.ts';
import { venuePoint, type Venue } from './commerce.ts';

export function furnishVenue(place: Venue, surfaceHeight: (x: number, z: number) => number) {
  const { left, right, depth, height, inward, origin, kind } = place;
  const point = (x: number, z: number) => venuePoint(origin, inward, x, z);
  const floor = facadeThreshold(surfaceHeight, origin, { x: -inward.x, z: -inward.z }, 0.7).top;
  // Remove only the exterior terrain inside this ground-floor room when occupied.
  // Outside the glazing the rest of the same live street remains visible.
  const cuts = [
    [left, 0, -inward.z, inward.x],
    [right, 0, inward.z, -inward.x],
    [0, 0.16, -inward.x, -inward.z],
    [0, depth, inward.x, inward.z],
  ].map(([x, z, nx, nz]) => {
    const p = point(x, z);
    return new THREE.Plane(new THREE.Vector3(nx, 0, nz), -nx * p.x - nz * p.z);
  });
  const yaw = Math.atan2(inward.x, inward.z),
    solids: Форма[] = [];
  const room = new THREE.Group(),
    objects = new Instances(),
    r = зерно(place.seed);
  const materials: THREE.Material[] = [],
    textures: THREE.Texture[] = [],
    planes: THREE.BufferGeometry[] = [];
  const width = right - left,
    mid = (left + right) / 2;
  const cafe = kind === 'coffee' || kind === 'cafe',
    market = kind === 'market';
  const palette = {
    coffee: ['#986741', '#3e7064'],
    cafe: ['#a86546', '#81684b'],
    pickup: ['#5b628c', '#487b82'],
    grocery: ['#61754c', '#486759'],
    pharmacy: ['#41786f', '#507887'],
    books: ['#75583d', '#436768'],
    boutique: ['#79646b', '#84715c'],
    atelier: ['#89715b', '#7b5753'],
    salon: ['#785951', '#536c67'],
    market: ['#706353', '#566966'],
  };
  const accent = palette[kind][Math.floor(r() * 2)];
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tint: string,
    solid = false,
    angle = 0,
    shape: 'box' | 'trunk' | 'crown' = 'box',
  ) {
    if (Math.min(w, h, d) <= 0) return;
    const p = point(x, z);
    objects.add(shape, { ...p, y: floor + y }, { x: w, y: h, z: d }, tint, yaw + angle);
    if (solid) solids.push(коробка(p.x, p.z, -yaw - angle, w, d));
  }
  function text(
    x: number,
    y: number,
    z: number,
    label: string,
    w: number,
    h: number,
    bg: string,
    out = false,
    angle = 0,
  ) {
    const canvas = document.createElement('canvas');
    canvas.height = 96;
    canvas.width = Math.min(1536, Math.max(128, Math.round((canvas.height * w) / h)));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '600 57px sans-serif';
    ctx.fillStyle = '#fffae9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2, canvas.width * 0.94);
    const tx = new THREE.CanvasTexture(canvas);
    tx.colorSpace = THREE.SRGBColorSpace;
    textures.push(tx);
    const mat = new THREE.MeshBasicMaterial({ map: tx });
    materials.push(mat);
    const geo = new THREE.PlaneGeometry(w, h);
    planes.push(geo);
    const mesh = new THREE.Mesh(geo, mat),
      p = point(x, z);
    mesh.position.set(p.x, floor + y, p.z);
    mesh.rotation.y = yaw + angle + (out ? 0 : Math.PI);
    room.add(mesh);
  }
  const cap = depth - 0.11,
    front = 0.18;
  box(mid, -0.055, (front + depth) / 2, width, 0.11, depth - front, '#b3a799');
  box(mid, height + 0.035, (front + depth) / 2, width + 0.12, 0.07, depth - front + 0.1, '#e1dfd5');
  for (const x of [left, right]) {
    box(x, height / 2, (depth + front) / 2, 0.095, height, depth - front, '#ddd8c9', true);
    box(x + Math.sign(mid - x) * 0.065, 0.08, (depth + front) / 2, 0.035, 0.16, depth - front, '#655f53');
  }
  box(mid, height / 2, depth, width, height, 0.13, '#ddd6c9', true);
  const wall = point(mid, front);
  solids.push(коробка(wall.x, wall.z, -yaw, width, 0.09));
  const lintel = 2.4;
  box(mid, (height + lintel) / 2, front, width, height - lintel, 0.085, '#dbd6ca');
  const frontGlass = new THREE.MeshBasicMaterial({
    color: '#a7c7c9',
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const frontPane = new THREE.PlaneGeometry(width, lintel);
  const glazing = new THREE.Mesh(frontPane, frontGlass);
  glazing.position.set(wall.x, floor + lintel / 2, wall.z);
  glazing.rotation.y = yaw;
  room.add(glazing);
  planes.push(frontPane);
  materials.push(frontGlass);
  // A glazed entrance and separate fixed display lights along the street-facing wall.
  for (let x = left + 0.25; x < right - 0.15; x += 1.35) {
    box(x, 1.3, front + 0.05, 0.045, 2.38, 0.05, '#424e4d');
  }
  for (const y of [0.23, 2.34]) box(mid, y, front + 0.05, width, 0.06, 0.05, '#48534d');
  for (const x of [-0.61, 0.61]) box(x, 1.09, front + 0.105, 0.07, 2.18, 0.06, '#3f504e');
  box(0, 2.17, front + 0.105, 1.28, 0.08, 0.08, '#3f504e');
  box(0.45, 1.03, front + 0.15, 0.04, 0.45, 0.05, '#e4e6df');
  text(0, 2.4, front + 0.1, 'ВЫХОД', 0.7, 0.19, '#387651', true);
  // The door stays at x=0 even when the neighbouring stairwell shortens one wing.
  // Reserve its approach first; in an off-centre room the main aisle bends towards the middle.
  const aisle = Math.max(left + width * 0.26, Math.min(right - width * 0.26, 0));
  const wing = (Math.abs(right + left - 2 * aisle) > 0.8 ? right - aisle > aisle - left : r() > 0.5) ? 1 : -1;
  const edge = (side: number) => (side > 0 ? right : left);
  const available = (side: number) => Math.abs(edge(side) - aisle);
  const wood = ['#b3825c', '#a97c57', '#bd9067'][Math.floor(r() * 3)];
  const steel = '#596460',
    milk = '#e9e3ce',
    dark = '#39433f';
  const groceries = ['#bf5941', '#e3b65e', '#81a798', '#e5d6b1', '#8e9ba8'];
  const covers = ['#825745', '#477677', '#d2a162', '#59627a', '#b98987'];
  const glass = new THREE.MeshPhongMaterial({
    color: '#b8d8d6',
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  materials.push(glass);
  const pane = new THREE.BoxGeometry(1, 1, 1);
  planes.push(pane);

  // Local coordinates keep the customer's side (negative z), the sign face and
  // the collision footprint together when a department turns into a side bay.
  function fixture(x: number, z: number, angle = 0) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const at = (u: number, v: number) => ({ x: x + c * u + s * v, z: z - s * u + c * v });
    return {
      part(
        u: number,
        y: number,
        v: number,
        w: number,
        h: number,
        d: number,
        color: string,
        solid = false,
        shape: 'box' | 'trunk' | 'crown' = 'box',
      ) {
        const p = at(u, v);
        box(p.x, y, p.z, w, h, d, color, solid, angle, shape);
      },
      label(u: number, y: number, v: number, label: string, w: number, h: number, color = accent) {
        const p = at(u, v);
        text(p.x, y, p.z, label, w, h, color, false, angle);
      },
      glass(u: number, y: number, v: number, w: number, h: number, d: number) {
        const p = at(u, v),
          pos = point(p.x, p.z);
        const mesh = new THREE.Mesh(pane, glass);
        mesh.scale.set(w, h, d);
        mesh.rotation.y = yaw + angle;
        mesh.position.set(pos.x, floor + y, pos.z);
        room.add(mesh);
      },
    };
  }
  type Bay = ReturnType<typeof fixture>;
  const span = (w: number, step: number, draw: (u: number, i: number) => void) => {
    const n = Math.max(1, Math.floor(w / step));
    for (let i = 0; i < n; i++) draw(((i + 0.5) / n - 0.5) * w, i);
  };
  function register(b: Bay, x: number, y: number) {
    b.part(x, y + 0.075, 0, 0.13, 0.15, 0.16, dark);
    b.part(x, y + 0.23, 0, 0.34, 0.22, 0.075, dark);
    b.part(x, y + 0.23, -0.042, 0.28, 0.16, 0.012, '#a0bab3');
  }
  function worktop(b: Bay, w: number, color: string, h = 0.95) {
    b.part(0, h / 2, 0, w - 0.06, h, 0.73, color);
    b.part(0, h, 0, w, 0.065, 0.81, milk, true);
    b.part(0, 0.12, -0.37, w - 0.14, 0.14, 0.025, dark);
  }
  type Stock = 'bread' | 'milk' | 'grocery' | 'books' | 'parcels' | 'pharmacy';
  function stocked(b: Bay, w: number, stock: Stock, h = 1.86) {
    const cold = stock === 'milk',
      food = stock === 'bread',
      cargo = stock === 'parcels';
    const frame = food || stock === 'books' ? wood : steel;
    b.part(0, h / 2, 0.24, w, h, 0.08, cold ? '#c1d9d9' : cargo ? '#948976' : frame);
    b.part(0, 0.13, 0, w, 0.26, 0.62, frame, true);
    for (const end of [-1, 1]) b.part(end * (w / 2 - 0.035), h / 2, 0, 0.06, h, 0.62, frame);
    const levels = food || cargo ? 3 : 4;
    for (let i = 0; i < levels; i++) {
      const y = 0.27 + (i * (h - 0.48)) / levels;
      b.part(0, y, 0, w, 0.05, 0.62, food ? wood : '#ddd7c8');
      span(w - 0.16, cargo ? 0.52 : food ? 0.35 : stock === 'books' ? 0.16 : 0.25, (u, n) => {
        const tone = (n + 2 * i + Math.floor(r() * 2)) % groceries.length;
        if (food)
          b.part(
            u,
            y + 0.13,
            -0.06,
            0.3,
            0.21,
            0.38,
            ['#ce9454', '#ab6d3e', '#dea76b'][tone % 3],
            false,
            'crown',
          );
        else if (cargo) {
          const tall = 0.21 + r() * 0.17;
          b.part(
            u,
            y + tall / 2 + 0.03,
            -0.03,
            0.42,
            tall,
            0.44,
            ['#ad8054', '#c59e71', '#b99b78'][tone % 3],
          );
          b.part(u + 0.07, y + tall * 0.55, -0.255, 0.12, 0.073, 0.012, milk);
        } else {
          const book = stock === 'books',
            tall = (book ? 0.25 : 0.16) + r() * 0.12;
          const tint = cold
            ? ['#dfe8df', '#8db7bd', '#cdd3bd'][tone % 3]
            : stock === 'pharmacy' && tone > 0
              ? '#e5e5d8'
              : (book ? covers : groceries)[tone];
          b.part(u, y + tall / 2 + 0.03, -0.11, book ? 0.13 : 0.19, tall, 0.27, tint);
          if (!book) b.part(u, y + tall * 0.55, -0.25, 0.155, 0.048, 0.012, cold ? '#538596' : milk);
        }
      });
    }
    if (cold) {
      b.part(0, h - 0.02, -0.02, w, 0.12, 0.67, '#e1eeec');
      span(w, 0.88, (u) => b.part(u, h / 2 + 0.12, -0.3, 0.026, h - 0.25, 0.032, '#91a5a4'));
    }
  }
  function bench(b: Bay, w: number, color: string) {
    b.part(0, 0.21, 0, w - 0.12, 0.4, 0.54, wood);
    b.part(0, 0.44, 0, w, 0.13, 0.62, color, true);
    b.part(0, 0.69, 0.245, w, 0.48, 0.14, color);
    span(w, 0.57, (u) => b.part(u, 0.71, 0.172, 0.014, 0.38, 0.015, wood));
  }
  function cafeTable(x: number, z: number, seat: number) {
    const b = fixture(x, z);
    b.part(0, 0.4, 0, 0.14, 0.78, 0.14, dark);
    b.part(0, 0.78, 0, 0.72, 0.07, 0.72, wood, true, 'trunk');
    b.part(0, 0.88, 0.08, 0.11, 0.14, 0.11, milk, false, 'trunk');
    b.part(seat * 0.67, 0.23, 0, 0.16, 0.44, 0.16, dark);
    b.part(seat * 0.67, 0.46, 0, 0.45, 0.1, 0.42, wood, true);
    b.part(seat * 0.865, 0.64, 0, 0.065, 0.42, 0.42, wood);
  }
  function fitting(b: Bay, w: number) {
    b.part(0, 1.05, 0.57, w, 2.1, 0.08, milk, true);
    for (const d of [-1, 1]) b.part(d * (w / 2 - 0.04), 1.05, 0, 0.08, 2.1, 1.2, milk, true);
    b.part(0, 2.08, -0.58, w, 0.055, 0.045, steel);
    // Gather the curtain at one side, with a walkable opening and a full-height mirror beyond.
    for (let i = 0; i < 4; i++)
      b.part(
        -w / 2 + 0.12 + i * 0.07,
        1.09,
        -0.56 + (i % 2) * 0.045,
        0.09,
        1.88,
        0.08,
        i % 2 ? accent : '#927e7f',
      );
    b.part(0, 1.1, 0.512, w * 0.57, 1.61, 0.042, steel);
    b.part(0, 1.1, 0.482, w * 0.51, 1.52, 0.032, '#98b7bf');
    for (const d of [-1, 1]) b.part(d * w * 0.28, 1.1, 0.476, 0.03, 1.52, 0.025, '#f4ecd8');
    b.label(0, 2.24, -0.57, 'Примерочная', w, 0.21);
  }
  function rail(b: Bay, w: number) {
    b.part(0, 0.1, 0, w, 0.16, 0.57, wood, true);
    for (const end of [-1, 1]) b.part(end * (w / 2 - 0.05), 0.88, 0, 0.045, 1.65, 0.045, steel);
    b.part(0, 1.69, 0, w, 0.045, 0.045, steel);
    span(w - 0.24, 0.22, (u, i) => {
      b.part(u, 1.33, 0, 0.13, 0.57 + (i % 3) * 0.1, 0.43, covers[i % covers.length]);
      b.part(u, 1.61, 0, 0.045, 0.13, 0.22, wood);
    });
  }
  function pendant(b: Bay, u: number, z: number) {
    b.part(u, height - 0.18, z, 0.022, 0.34, 0.022, steel);
    b.part(u, height - 0.38, z, 0.42, 0.18, 0.42, accent, false, 'trunk');
    b.part(u, height - 0.48, z, 0.35, 0.024, 0.35, '#fff0bd', false, 'trunk');
  }
  function pastry(b: Bay, w: number) {
    const body = Math.max(0.7, w * 0.52),
      u = -w / 2 + body / 2 + 0.06;
    for (const y of [1.01, 1.23]) {
      b.part(u, y, -0.04, body, 0.035, 0.62, '#a78363');
      span(body - 0.09, 0.34, (x, i) =>
        b.part(
          u + x,
          y + 0.095,
          -0.06,
          0.28,
          0.15,
          0.29,
          ['#d9a061', '#af693f', '#dfb67e'][i % 3],
          false,
          'crown',
        ),
      );
    }
    for (const d of [-1, 1]) b.part(u + (d * body) / 2, 1.23, -0.32, 0.034, 0.53, 0.04, steel);
    b.glass(u, 1.23, -0.34, body, 0.5, 0.022);
    b.glass(u, 1.49, -0.04, body, 0.025, 0.65);
    const x = w / 2 - 0.51;
    b.part(x, 1.23, 0.08, 0.76, 0.44, 0.39, steel);
    b.part(x, 1.22, -0.14, 0.58, 0.25, 0.08, dark);
    for (const dx of [-0.15, 0.15]) b.part(x + dx, 1.09, -0.18, 0.12, 0.14, 0.12, milk, false, 'trunk');
  }
  function coffeehouse() {
    const w = Math.min(7.1, width * (kind === 'cafe' ? 0.67 : 0.58));
    const x = mid + wing * (width - w) * 0.26,
      z = depth - 2.12;
    const bar = fixture(x, z);
    worktop(bar, w, accent);
    pastry(bar, w);
    register(bar, w * 0.16, 1);
    span(w - 0.24, 0.23, (u) => bar.part(u, 0.5, -0.372, 0.037, 0.7, 0.023, wood));
    const back = fixture(x, depth - 0.46);
    if (kind === 'cafe') {
      stocked(back, w, 'bread', 2.03);
    } else {
      // The service line of a coffee bar has cups, beans and work surface behind the barista.
      back.part(0, 0.48, 0, w, 0.96, 0.68, wood, true);
      back.part(0, 0.98, 0, w, 0.065, 0.72, milk);
      back.part(0, 1.5, 0.26, w, 1.06, 0.09, '#b6c3b4');
      for (const y of [1.35, 1.77]) {
        back.part(0, y, 0.05, w - 0.28, 0.055, 0.37, wood);
        span(w - 0.48, 0.43, (u, i) => {
          const bag = i % 4 < 2;
          back.part(
            u,
            y + (bag ? 0.15 : 0.115),
            0.015,
            bag ? 0.24 : 0.16,
            bag ? 0.245 : 0.17,
            0.18,
            bag ? (i % 2 ? '#937252' : '#b98e5d') : milk,
            false,
            bag ? 'box' : 'trunk',
          );
          if (bag) back.part(u, y + 0.145, -0.08, 0.12, 0.077, 0.012, milk);
        });
      }
    }
    back.label(
      0,
      2.16,
      -0.08,
      kind === 'cafe' ? 'Хлеб из печи' : 'Эспрессо    ·    Фильтр    ·    Выпечка',
      Math.min(3.9, w),
      0.38,
      dark,
    );
    span(w, 2.2, (u) => pendant(bar, u, -0.25));
    for (const side of [-wing, wing]) {
      const space = available(side);
      if (space < 2.95) continue;
      const wall = edge(side),
        seatDepth = z - 1.65;
      if (seatDepth > 1.7) {
        const seated = side === -wing || kind === 'cafe';
        if (seated) {
          const length = seatDepth - 0.55;
          bench(fixture(wall - side * 0.47, 0.85 + length / 2, (side * Math.PI) / 2), length, accent);
          span(length, 1.65, (u) => cafeTable(wall - side * 1.31, 0.85 + length / 2 + u, -side));
        } else {
          const len = Math.min(space - 1.5, 3.8);
          const ledge = fixture(wall - side * (0.34 + len / 2), 0.58);
          ledge.part(0, 1.02, 0, len, 0.075, 0.51, wood, true);
          span(len, 0.78, (u) => {
            ledge.part(u, 0.36, 0.59, 0.1, 0.7, 0.1, steel);
            ledge.part(u, 0.68, 0.59, 0.42, 0.09, 0.42, accent, true, 'trunk');
          });
        }
      }
    }
    if (width > 9.8 && depth > 7.4) {
      const x = aisle - wing * 1.65,
        z = depth * (0.4 + r() * 0.06);
      bench(fixture(x, z + 0.68), 1.82, accent);
      cafeTable(x, z - 0.04, -wing);
    }
  }
  function pickup() {
    const backZ = depth - Math.min(2.15, depth * 0.27),
      opening = Math.min(1.16, width * 0.18);
    const gap = mid + wing * width * 0.1,
      painted = '#bbb4a7';
    for (const [a, b] of [
      [left + 0.06, gap - opening / 2],
      [gap + opening / 2, right - 0.06],
    ]) {
      box((a + b) / 2, height / 2, backZ, b - a, height, 0.1, painted, true);
      box((a + b) / 2, height * 0.68, backZ - 0.058, b - a, height * 0.59, 0.02, accent);
    }
    const doorHeight = Math.min(2.15, height - 0.25);
    box(gap, (doorHeight + height) / 2, backZ, opening, height - doorHeight, 0.1, painted);
    for (const d of [-1, 1])
      box(gap + (d * opening) / 2, doorHeight / 2, backZ - 0.06, 0.055, doorHeight, 0.045, steel);
    fixture(gap, backZ).label(0, doorHeight + 0.12, -0.072, 'Склад', 0.61, 0.17, dark);
    stocked(fixture(gap, depth - 0.43), Math.min(3.8, width * 0.44), 'parcels');
    const w = Math.min(3.2, width * 0.37),
      x = gap - wing * (opening / 2 + w / 2 + 0.16);
    const desk = fixture(x, Math.max(2.4, backZ - 1.38));
    worktop(desk, w, accent);
    register(desk, w * 0.23, 1);
    // A lower parcel shelf faces the queue at one end of the service desk.
    desk.part(-wing * w * 0.22, 0.73, -0.49, w * 0.5, 0.065, 0.25, wood, true);
    desk.part(-wing * w * 0.22, 0.5, -0.405, w * 0.46, 0.43, 0.07, wood);
    desk.part(-w * 0.24, 1.13, -0.02, 0.43, 0.29, 0.34, '#b6956d');
    desk.part(-w * 0.24, 1.28, -0.02, 0.08, 0.012, 0.34, '#ddcba2');
    fixture(x, backZ).label(0, height - 0.59, -0.077, 'Получение и возврат', Math.min(w + 0.48, 3.5), 0.43);
    if (available(-wing) > 2.5) {
      const length = Math.min(2.65, available(-wing) - 0.7);
      const x = aisle - wing * Math.min(available(-wing) - 0.57, 2.85);
      const nearDoor = Math.abs(x) < 1;
      const b = fixture(
        x,
        Math.max(nearDoor ? 1.85 + length / 2 : 2.45, backZ * 0.52),
        (-wing * Math.PI) / 2,
      );
      worktop(b, length, wood, 0.86);
      b.label(0, 0.6, -0.38, 'Проверка заказа', length * 0.86, 0.24, dark);
    }
    if (available(wing) > 2.8 && backZ > 3.55) {
      const w = Math.min(1.55, available(wing) - 1.45);
      const outer = edge(wing) - wing * (w / 2 + 0.3);
      fitting(fixture(outer, backZ - 0.82), w);
      if (available(wing) > 5.35 && depth > 6.8) fitting(fixture(outer - wing * (w + 0.06), backZ - 0.82), w);
      bench(fixture(edge(wing) - wing * 0.5, 1.75, (wing * Math.PI) / 2), 1.7, accent);
    }
  }
  function grocery() {
    const coldW = Math.min(8.7, width - 0.82);
    const cold = fixture(mid, depth - 0.41);
    const n = Math.max(1, Math.round(coldW / 2.1));
    for (let i = 0; i < n; i++) {
      const w = coldW / n,
        x = mid + (i - (n - 1) / 2) * w;
      stocked(fixture(x, depth - 0.41), w - 0.035, 'milk', 1.98);
    }
    cold.label(0, 2.24, -0.01, 'Молоко и охлаждённые продукты', Math.min(coldW, 4.7), 0.38, accent);
    const aisleZ = depth * (0.47 + r() * 0.06),
      len = Math.min(3.1, depth - 4.65);
    for (const side of [wing, -wing]) {
      const space = available(side);
      if (space < 3.2 || len < 1.45) continue;
      const x = aisle + side * Math.min(space * 0.47, 2.45),
        angle = (side * Math.PI) / 2;
      for (const face of [-1, 1])
        stocked(fixture(x + face * 0.29, aisleZ, (-face * Math.PI) / 2), len, 'grocery', 1.34);
      if (space > 4.4) stocked(fixture(edge(side) - side * 0.42, aisleZ, angle), len + 0.26, 'grocery');
    }
    const w = Math.min(2.4, Math.abs(edge(wing)) - 1.3);
    if (w >= 1.3) {
      const till = fixture(edge(wing) - wing * (w / 2 + 0.35), 1.37, Math.PI);
      worktop(till, w, accent);
      register(till, -w * 0.24, 1);
      till.part(w * 0.2, 0.994, 0, w * 0.43, 0.018, 0.61, dark);
    }
    if (Math.abs(edge(-wing)) > 2.35) {
      const w = Math.min(2.45, Math.abs(edge(-wing)) - 1.2);
      const produce = fixture(edge(-wing) + wing * (w / 2 + 0.28), 1.6);
      produce.part(0, 0.37, 0, w, 0.74, 0.88, wood, true);
      span(w - 0.08, 0.69, (u, i) => {
        produce.part(u, 0.77, 0, 0.61, 0.11, 0.77, '#7c6347');
        for (const dx of [-0.18, 0, 0.18])
          for (const dz of [-0.22, 0, 0.22])
            produce.part(
              u + dx,
              0.88,
              dz,
              0.18,
              0.17,
              0.19,
              ['#90a651', '#d88042', '#b6533c'][i % 3],
              false,
              'crown',
            );
      });
    }
  }
  function arcade() {
    // Two trading lines open onto the same uninterrupted gallery. Each bay has
    // a threshold, a display facing the gallery and a rear wall of its own.
    const half = Math.min(3, width * 0.17),
      start = Math.min(3.0, depth * 0.22);
    const count = Math.max(1, Math.floor((depth - start - 0.65) / 3.65));
    const pitch = (depth - start - 0.65) / count;
    const paintBorder = '#8d7b62';
    const tenants = [
      { name: 'Книжная лавка', stock: 'books', paint: '#486f6d' },
      { name: 'Кофейня', stock: 'coffee', paint: '#af7752' },
      { name: 'Одежда', stock: 'clothes', paint: '#7a6674' },
      { name: 'Гастроном', stock: 'grocery', paint: '#6c7953' },
      { name: 'Пункт выдачи', stock: 'parcels', paint: '#615579' },
      { name: 'Булочная', stock: 'bread', paint: '#98714d' },
    ] as const;
    const first = Math.floor(r() * tenants.length);
    for (const side of [-1, 1]) {
      const wall = edge(side),
        line = aisle + side * half,
        reach = Math.abs(wall - line);
      if (reach < 1.65) continue;
      for (let i = 0; i < count; i++) {
        const z = start + (i + 0.5) * pitch,
          a = (side * Math.PI) / 2;
        const b = fixture(line, z, a),
          { name, stock, paint } = tenants[(first + i + (side > 0 ? count : 0)) % tenants.length];
        const w = pitch - 0.18;
        b.part(0, height - 0.31, 0, w, 0.4, 0.32, paint);
        b.label(0, height - 0.31, -0.17, name, Math.min(w - 0.2, 2.4), 0.32, paint);
        for (const u of [-w / 2 + 0.08, w / 2 - 0.08])
          b.part(u, (height - 0.49) / 2, 0, 0.16, height - 0.49, 0.24, wood, true);
        b.part(w / 2 - 0.04, 1.08, reach / 2, 0.08, 2.16, reach - 0.18, '#c6b8a2', true);
        b.part(0, 0.008, reach / 2, w - 0.16, 0.012, reach - 0.22, '#bbad96');
        const back = fixture(wall - side * 0.43, z, a);
        if (stock === 'clothes') rail(back, w - 0.45);
        else if (stock === 'coffee') {
          worktop(back, w - 0.36, wood);
          pastry(back, w - 0.36);
        } else stocked(back, w - 0.36, stock);
        if (reach > 2.45) {
          // A glazed display occupies one side of the frontage. The other side
          // remains a full-height open entrance to this tenant's sales floor.
          const windowW = w * 0.37,
            u = w * 0.28;
          const window = fixture(line + side * 0.44, z - side * u, a);
          if (stock === 'clothes') rail(window, windowW);
          else stocked(window, windowW, stock === 'coffee' ? 'bread' : stock, 1.24);
          b.glass(u, 1.14, 0.08, windowW, 1.83, 0.02);
          for (const end of [-1, 1]) b.part(u + (end * windowW) / 2, 1.12, 0.06, 0.047, 2.03, 0.05, steel);
          b.part(u, 2.13, 0.06, windowW, 0.055, 0.05, steel);
        }
      }
      box(
        line - side * 0.24,
        0.009,
        (start + depth - 0.65) / 2,
        0.13,
        0.012,
        depth - start - 0.65,
        paintBorder,
      );
    }
    for (let i = 0; i <= count; i++) {
      const z = start + i * pitch;
      box(aisle, height - 0.2, z, half * 2, 0.21, 0.23, '#9d8b73');
      box(aisle, height - 0.32, z, half * 1.72, 0.035, 0.15, '#ded5bc');
      if (i < count) {
        const lamp = fixture(aisle, z + pitch / 2);
        lamp.part(0, height - 0.17, 0, 0.036, 0.29, 0.036, steel);
        lamp.part(0, height - 0.42, 0, 0.42, 0.38, 0.42, '#ede5cc', false, 'crown');
      }
    }
    const back = fixture(aisle, cap);
    back.part(0, height / 2, 0.022, half * 1.82, height - 0.16, 0.07, '#a99880');
    back.label(0, height - 0.68, -0.02, place.name, Math.min(width - 0.4, 4.4), 0.55, dark);
    if (depth > 7) bench(fixture(aisle, depth - 0.58), Math.min(3.1, width * 0.25), wood);
  }
  function specialty() {
    const salon = kind === 'salon',
      workshop = kind === 'atelier';
    const w = Math.min(3.6, width * 0.4),
      x = mid + wing * (width - w) * 0.2;
    const desk = fixture(x, depth - 1.6);
    worktop(desk, w, accent);
    register(desk, w * 0.26, 1);
    const back = fixture(mid, depth - 0.4);
    back.label(0, 2.22, -0.01, place.name, Math.min(3.65, width - 0.55), 0.4);
    if (kind === 'pharmacy') stocked(back, Math.min(width - 0.8, 6.1), 'pharmacy');
    else if (kind === 'books') stocked(back, Math.min(width - 0.8, 6.4), 'books');
    else if (workshop) {
      desk.part(-w * 0.21, 1.06, 0, 0.55, 0.08, 0.34, milk);
      desk.part(-w * 0.21 + 0.17, 1.22, 0, 0.14, 0.34, 0.27, milk);
      desk.part(-w * 0.21, 1.34, 0, 0.44, 0.12, 0.23, milk);
      back.part(0, 1.3, 0, w, 1.1, 0.08, wood);
      span(w - 0.2, 0.34, (u, i) =>
        back.part(u, 1.32, -0.09, 0.2, 0.41, 0.15, covers[i % 5], false, 'trunk'),
      );
    }
    for (const side of [-1, 1]) {
      if (available(side) < 2.45) continue;
      const wall = edge(side),
        a = (side * Math.PI) / 2,
        count = Math.max(1, Math.floor((depth - 2.85) / 2.3));
      const pitch = (depth - 2.85) / count;
      for (let i = 0; i < count; i++) {
        const z = 1.1 + (i + 0.5) * pitch,
          b = fixture(wall - side * 0.43, z, a);
        if (salon) {
          b.part(0, 1.38, 0, 1.0, 1.12, 0.1, wood);
          b.part(0, 1.38, -0.065, 0.89, 0.99, 0.03, '#bcd8d7');
          b.part(0, 0.83, -0.13, 1.24, 0.12, 0.48, wood, true);
          b.part(0, 0.3, -1.06, 0.19, 0.56, 0.19, steel);
          b.part(0, 0.58, -1.06, 0.63, 0.17, 0.55, accent, true);
          b.part(0, 0.83, -1.32, 0.63, 0.43, 0.12, accent);
        } else if (workshop || kind === 'boutique') {
          if (i === count - 1 && side === wing) fitting(fixture(wall - side * 0.84, z, a), 1.45);
          else rail(b, Math.min(2, pitch - 0.36));
        } else stocked(b, Math.min(2.3, pitch - 0.2), kind === 'books' ? 'books' : 'pharmacy');
      }
    }
    if (width > 8 && depth > 6 && kind === 'books')
      stocked(fixture(aisle - wing * 1.65, depth * 0.45), 2.0, 'books', 0.9);
    if (width > 8 && depth > 6 && kind === 'pharmacy') {
      const b = fixture(aisle - wing * 2.7, depth * 0.52);
      b.part(0, 0.86, 0, 1.55, 1.7, 0.47, milk, true);
      for (const y of [0.48, 0.89, 1.3]) b.part(0, y, -0.25, 1.32, 0.035, 0.02, accent);
      b.label(0, 1.58, -0.247, 'Самовывоз', 1.27, 0.22);
    }
  }

  if (width < 4.8 || depth < 4.6) {
    // A very shallow frontage works as a service hatch. Keep the 0.98 m spawn
    // and its return to the door clear even at the generator's minimum depth.
    const b = fixture(mid, depth - 0.37),
      w = width - 0.39;
    b.label(0, 2.12, -0.02, place.name, Math.min(w, 3.3), 0.34);
    if (depth >= 2.45) {
      if (cafe) stocked(b, w, 'bread', 1.48);
      else if (kind === 'pickup') stocked(b, w, 'parcels', 1.48);
      else if (kind === 'atelier') {
        worktop(b, Math.min(2.4, w), wood);
        b.part(0, 1.04, 0, 0.52, 0.09, 0.31, milk);
        b.part(0.17, 1.19, 0, 0.14, 0.30, 0.25, milk);
        b.part(0, 1.32, 0, 0.46, 0.12, 0.24, milk);
      } else if (kind === 'salon') {
        b.part(0, 1.38, 0, Math.min(1.3, w), 1.04, 0.06, '#aec8c7');
        b.part(0, 0.85, -0.07, Math.min(1.46, w), 0.09, 0.40, wood, true);
      } else if (kind === 'boutique') rail(b, w);
      else stocked(b, w, kind === 'books' ? 'books' : kind === 'pharmacy' ? 'pharmacy' : 'grocery', 1.52);
    } else b.part(0, 1.5, 0.18, w, 0.34, 0.08, accent);
  } else if (market) arcade();
  else if (cafe) coffeehouse();
  else if (kind === 'pickup') pickup();
  else if (kind === 'grocery') grocery();
  else specialty();

  // Light follows occupied zones and the gallery rather than one hot spot over the door axis.
  const lightTint = cafe ? '#ffdfb8' : kind === 'pickup' || kind === 'pharmacy' ? '#f0f5ff' : '#fff1dc';
  const lights: THREE.PointLight[] = [];
  const rows = depth > 5 ? 2 : 1;
  const cols = width > 7 ? 2 : 1;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = left + (width * (i + 0.5)) / cols,
        z = front + ((depth - front) * (j + 0.5)) / rows;
      const p = point(x, z);
      box(x, height - 0.07, z, Math.min((width / cols) * 0.55, cafe ? 1.05 : 2.5), 0.065, 0.16, '#f2ebcf');
      const light = new THREE.PointLight(
        lightTint,
        Math.min(22, 5 + ((width * depth) / (rows * cols)) * 0.28),
        Math.max(5, Math.hypot(width / cols, depth / rows) * 1.25),
        1.55,
      );
      light.position.set(p.x, floor + height - 0.35, p.z);
      lights.push(light);
      room.add(light);
    }
  const mesh = objects.build();
  room.add(mesh);
  return {
    room,
    cuts,
    solid: собратьТвердь(solids),
    floor,
    dispose() {
      room.removeFromParent();
      const geos = new Set<THREE.BufferGeometry>(),
        mats = new Set<THREE.Material>();
      for (const obj of mesh.children)
        if (obj instanceof THREE.InstancedMesh) {
          geos.add(obj.geometry);
          mats.add(obj.material as THREE.Material);
          obj.dispose();
        }
      for (const g of [...geos, ...planes]) g.dispose();
      for (const m of [...mats, ...materials]) m.dispose();
      for (const tx of textures) tx.dispose();
      for (const light of lights) light.dispose();
      room.clear();
    },
  };
}
