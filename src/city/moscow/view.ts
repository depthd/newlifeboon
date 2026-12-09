import { surveyFeatures, type SurveyPlacement } from './survey-paving.ts';
import { carOutline } from './parked-cars.ts';
import { courtDriveWidth } from './street-surface.ts';
import { humpFaces } from './traffic-calming.ts';
import type { District, Mode } from './district.ts';
import LayoutWorker from './layout-worker.ts?worker&inline';
import { area, center, dist, inside, mix, project, type P } from './geometry.ts';

import { isShoreWalkLink, shoreWalkAnchor } from './shore-routing.ts';
import { publicJourney, type TransitJourney } from './transit.ts';
import { exportApartmentNumbers, interiorTarget } from './interior-target.ts';
import { openInterior } from './interior-view.ts';
import { drawSign, priorityPlate } from './sign-face.ts';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('map'),
  ctx = canvas.getContext('2d')!;
const mode = el<HTMLSelectElement>('mode'),
  seed = el<HTMLInputElement>('seed');
const fabric = el<HTMLInputElement>('fabric'),
  routes = el<HTMLInputElement>('routes'),
  yards = el<HTMLInputElement>('yards');
const signs = el<HTMLInputElement>('signs');
const transitLayer = el<HTMLInputElement>('transitLayer'),
  demandLayer = el<HTMLInputElement>('demandLayer');
let route: TransitJourney | null = null,
  routeStep = 0,
  from: P | undefined;
const cycles = el<HTMLInputElement>('cycles');
const params = new URLSearchParams(location.search);
const landscape=el<HTMLSelectElement>('landscape'), placeKind=el<HTMLSelectElement>('placeKind'), placeTarget=el<HTMLSelectElement>('placeTarget');
landscape.value=['river-terrace','inland-upland'].includes(params.get('landscape')??'')?params.get('landscape')!:'auto';
const kinds={home:'Подъезды',school:'Школы',nursery:'Детские сады',retail:'Магазины, кафе и услуги',park:'Парки',court:'Дворовые площадки',waterfront:'Набережная и мосты',street:'Улицы и переулки',metro:'Входы в метро',bus:'Автобусные остановки'};
mode.value = ['center', 'micro', 'estate'].includes(params.get('mode') ?? '') ? params.get('mode')! : 'city';
if (params.has('seed') && /^\d{1,10}$/.test(params.get('seed')!))
  seed.value = String(Number(params.get('seed')) >>> 0);
let playerPosition:P|null=null;
let mapExtent: District['bounds'];
let plan: District,
  selected: District['buildings'][number] | undefined,
  zoom = 1,
  x = 600,
  z = 450,
  scale = 1,
  frame = 0;
const names = { house: 'Жилой дом', shop: 'Торговля', school: 'Школа', nursery: 'Детский сад', service: 'Хозяйственный корпус' };
function polygon(points: P[], fill: string, stroke?: string, width = 1) {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].z);
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.z);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}
function segment(a: P, b: P, width: number, color: string) {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(a.x, a.z);
  ctx.lineTo(b.x, b.z);
  ctx.stroke();
}
function disc(at: P, r: number, tint: string) {
  ctx.fillStyle = tint;
  ctx.beginPath();
  ctx.arc(at.x, at.z, r, 0, Math.PI * 2);
  ctx.fill();
}
const coverPaths = new WeakMap<object, Path2D>();
function outline(rings: P[][]) {
  const path = new Path2D();
  for (const ring of rings) {
    path.moveTo(ring[0].x, ring[0].z);
    for (let i = 1; i < ring.length; i++) path.lineTo(ring[i].x, ring[i].z);
    path.closePath();
  }
  return path;
}
function mappedSurfaces(placement: SurveyPlacement, details: boolean) {
  ctx.save();
  ctx.clip(outline([placement.clipPolygon]));
  ctx.transform(placement.a, placement.b, -placement.b, placement.a, placement.tx, placement.tz);
  const { covers, kerbs } = surveyFeatures(placement);
  for (const cover of covers) {
    let path = coverPaths.get(cover);
    if (!path) {
      path = outline(cover.rings);
      coverPaths.set(cover, path);
    }
    ctx.fillStyle = cover.code >= 2421 ? cover.use === 'park' ? '#adaea5'
      : cover.code === 2421 ? '#bcbdb3' : '#dbd1bd'
      : cover.code < 2300 ? '#99b5b4' : '#bfcea8';
    ctx.fill(path, 'evenodd');
  }
  if (details) {
    ctx.strokeStyle = '#808578';
    ctx.lineWidth = .23;
    for (const kerb of kerbs) {
      let line = coverPaths.get(kerb);
      if (!line) {
        line = new Path2D();
        line.moveTo(kerb.path[0].x, kerb.path[0].z);
        for (const p of kerb.path.slice(1)) line.lineTo(p.x, p.z);
        coverPaths.set(kerb, line);
      }
      ctx.stroke(line);
    }
  }
  ctx.restore();
}
function draw() {
  frame = 0;
  if (!plan) return;
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    ratio = Math.min(devicePixelRatio || 1, 2);
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  scale =
    Math.min(
      (w - 24) / (mapExtent.maxX - mapExtent.minX),
      (h - 24) / (mapExtent.maxZ - mapExtent.minZ),
    ) * zoom;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#e7e8dd';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-x, -z);
  if (plan.fringe) polygon(plan.fringe.boundary, '#d4dbc6');
  ctx.fillStyle = '#efeee2';
  ctx.fillRect(0, 0, plan.width, plan.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(
    mapExtent.minX - 10,
    mapExtent.minZ - 10,
    mapExtent.maxX - mapExtent.minX + 20,
    mapExtent.maxZ - mapExtent.minZ + 20,
  );
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (plan.fringe) {
    for (let i = 1; i < plan.fringe.trail.length; i++)
      segment(plan.fringe.trail[i-1], plan.fringe.trail[i], 2.7, '#c2b091');
    if (yards.checked) for (const t of plan.fringe.trees) disc(t.at, t.radius, '#879775');
  }
  if (plan.shore) {
    for (const bank of plan.shore.banks) polygon(bank.points, '#cbcbb5');
    polygon(plan.shore.water.points, '#8eafb4');
    if (yards.checked)
      for (const obj of plan.shoreFurniture)
        disc(obj.at, obj.kind === 'bench' ? 0.5 : obj.radius, obj.kind === 'bench' ? '#787365' : '#879775');
    if (plan.shore.plaza) polygon(plan.shore.plaza.points, '#d7cdb5');
    for (const road of plan.shore.roads)
      for (let i = 1; i < road.points.length; i++)
        segment(
          road.points[i - 1],
          road.points[i],
          road.widthM,
          road.kind === 'bridge' ? '#9b9e9a' : '#abafa9',
        );
    for (const path of plan.shore.paths)
      for (let i = 1; i < path.points.length; i++)
        segment(
          path.points[i - 1],
          path.points[i],
          path.widthM,
          path.kind === 'bike' ? '#a56b51' : '#ded4ba',
        );
  }
  for (const b of plan.blocks)
    polygon(
      b.poly,
      b.fabric === 'center'
        ? ['#eeecdf', '#eeecdf', '#eae8d9', '#f2efdf'][b.id % 4]
        : ['#d7e1c9', '#dce5ce', '#d3dec7', '#dbe4c8'][b.id % 4],
    );
  const floorVisible = yards.checked && scale > 0.45;
  const managed = new Set((plan.courtFloors??[]).map(f=>f.blockId));
  if (floorVisible) {
    for (const frontage of plan.frontages) for (const pad of frontage.pavements) polygon(pad.poly, '#d3cec1');
    for (const [id, plots] of plan.pavedPlots.entries())
      for (const plot of plots) {
        if (managed.has(id)) continue;
        ctx.beginPath();
        for (const ring of [plot.outline, ...plot.holes]) {
          ring.forEach((v, i) => {
            if (i) ctx.lineTo(v.x, v.z);
            else ctx.moveTo(v.x, v.z);
          });
          ctx.closePath();
        }
        ctx.fillStyle = plot.material === 'asphalt' ? '#b7b6ac' : '#d3cec1';
        ctx.fill('evenodd');
      }
    for (const f of plan.courtFloors ?? []) {
      for (const [region, fill] of [
        [f.soft, '#adc39b'],
        [f.road, '#a0a4a1'],
        [f.tarmac, '#c7c5b7'],
        [f.stone, '#d7cdb9'],
        [f.desire, '#bcac8d'],
      ] as const) {
        let path = coverPaths.get(region);
        if (!path) {
          path = outline(region);
          coverPaths.set(region, path);
        }
        ctx.fillStyle = fill;
        ctx.fill(path, 'evenodd');
      }
      if (scale > 1.65)
        for (const place of f.commons) {
          for (const footprint of place.obstacles)
            polygon(footprint, place.kind === 'bins' ? '#707b6d' : '#82775f');
        }
    }
  }
  if (yards.checked && scale > .45)
    for (const placement of plan.sourcePlacements ?? []) mappedSurfaces(placement, scale > 1.65);
  if (demandLayer.checked) {
    const peak = Math.max(1, ...plan.blocks.map((b) => b.activity.morningArrivals / area(b.poly)));
    for (const b of plan.blocks) {
      const opacity = (0.68 * b.activity.morningArrivals) / area(b.poly) / peak;
      polygon(b.poly, 'rgba(172,77,43,' + opacity + ')');
    }
  }
  if (yards.checked)
    for (const y of plan.yards) {
      polygon(
        y.poly,
        y.use==='terrace'?'#d4c6ad':y.use==='fitness'||y.use==='table-tennis'?'#9eb997':y.use==='household'?'#b8b2a1':
          { garden: '#a7bd93', pitch: '#9eb997', play: '#d8bb91' }[y.kind],
        { garden: '#8fa97f', pitch: '#759570', play: '#ba9b71' }[y.kind],
        0.6,
      );
      if (y.kind === 'pitch' && y.poly.length === 4) {
        const p = y.poly;
        segment(
          { x: (p[0].x + p[3].x) / 2, z: (p[0].z + p[3].z) / 2 },
          { x: (p[1].x + p[2].x) / 2, z: (p[1].z + p[2].z) / 2 },
          0.6,
          '#eaf0dc',
        );
      }
    }
  const detailed = scale > 1.65;
  const onScreen = (p: P, margin = 12) =>
    Math.abs(p.x - x) < w / (2 * scale) + margin && Math.abs(p.z - z) < h / (2 * scale) + margin;
  if (yards.checked && detailed) for (const frontage of plan.frontages) for (const seat of frontage.seats)
    if (onScreen(seat.at)) for (const poly of seat.footprints) polygon(poly, '#756a59');
  for (const s of plan.streets) segment(s.a, s.b, s.width + (s.width > 20 ? 6.4 : 4.8), '#cec7b6');
  for (const s of plan.streets) segment(s.a, s.b, s.width, detailed ? '#92999a' : '#d6d5ca');
  ctx.lineCap = 'butt';
  for (const s of plan.medians) segment(s.a, s.b, s.widthM, '#b3b69a');
  if (signs.checked && detailed) {
    ctx.setLineDash([2, 6]);
    for (const s of plan.laneLines) segment(s.a, s.b, s.widthM, '#fffdf4');
    ctx.setLineDash([]);
  }
  if (routes.checked) {
    for (const l of plan.links)
      if (l.kind === 'drive' && !(floorVisible && managed.has(l.blockId))) segment(l.a, l.b, l.surveyRole && floorVisible ? .52 : l.widthM ?? courtDriveWidth, detailed ? '#b8b7aa' : '#c3bdad');
    for (const l of plan.links) if (l.kind === 'foot' && !('shorePathId' in l) && !(floorVisible && managed.has(l.blockId))) segment(l.a, l.b, l.surveyRole && floorVisible ? .3 : l.widthM ?? 1.35, '#c4b397');
    if (detailed) {
      for (const curb of plan.curbs) segment(curb.a, curb.b, 0.32, '#676e66');
      for (const ramp of plan.ramps) polygon(ramp.poly, '#ddd7c3', '#aaa692', 0.12);
    }
  }
  if (signs.checked) {
    for (const h of plan.humps) if (detailed && onScreen(h.at))
      for (const square of humpFaces(h).paint) polygon(square, '#fffcf2');
    for (const marking of plan.markings) {
      if (!onScreen(marking.polygons[0]?.[0] ?? { x: 0, z: 0 }, 40)) continue;
      for (const shape of marking.polygons) polygon(shape, '#fffcf2');
    }
  }
  if (yards.checked) {
    for (const [i, park] of plan.parks.entries()) {
      polygon(park.boundary, '#aec79e', '#859f7b', 0.65);
      for (const zone of park.zones)
        polygon(
          zone.poly,
          {
            play: '#ceaa83',
            court: '#93b59e',
            meadow: '#bcd09e',
            reading: '#c8c0a3',
            fitness: '#bfa58d',
            chess: '#ccc6aa',
          }[zone.kind],
        );
      for (const entrance of plan.parkAvenues[i].entrances ?? []) for (const bay of entrance.bays) {
        polygon(bay.poly, '#c7bfad');
        if (detailed) for (const item of bay.items) polygon(item.footprint, '#71695c');
      }
      for (const bed of plan.parkAvenues[i].beds) polygon(bed.poly, '#879572');
      for (const bay of plan.parkAvenues[i].restBays) polygon(bay.poly, '#c2b9a2');
      for (const path of park.paths) segment(path.a, path.b, path.widthM, '#e1d7bc');
      for (const t of park.trees) if (onScreen(t.at)) disc(t.at, t.crownM / 2, '#809e72');
      if (detailed)
        for (const f of park.furniture)
          if (onScreen(f.at)) disc(f.at, Math.max(0.35, f.radiusM * 0.5), '#766d55');
    }
    for (const lot of plan.parking) {
      if (lot.layout !== 'parallel') {
        polygon(lot.aisle, '#c4c0af');
        polygon(lot.connection.poly, '#c4c0af');
      }
      for (const s of lot.spaces) polygon(s.poly, '#b7b5a7', detailed && lot.markings !== 'none' ? '#f8f6e8' : undefined, 0.16);
      if (lot.outerCurb) segment(lot.outerCurb.a, lot.outerCurb.b, lot.outerCurb.widthM, '#858779');
    }
    if (detailed) for (const car of plan.parkedCars) {
      if (!onScreen(car.at)) continue;
      const hull = carOutline(car);
      polygon(hull, car.paint, '#535955', 0.14);
      if (scale > 4) {
        const left = mix(hull[0], hull[1], 0.68), right = mix(hull[3], hull[2], 0.68);
        segment(mix(left, right, 0.12), mix(left, right, 0.88), 0.34, '#758996');
      }
    }
    for (const site of plan.parcelBoundaries ?? []) for (const span of site.spans)
      segment(span.a, span.b, site.kind === 'verge' ? 0.32 : 0.5, '#526252');
    for (const f of plan.fences) segment(f.a, f.b, detailed ? 0.4 : 0.55, '#586b58');
    for (const t of plan.trees)
      if (onScreen(t.at))
        disc(t.at, t.crownM / 2, ['#7a986a', '#87a578', '#829b6b'][Math.floor(t.heightM) % 3]);
    if (detailed) {
      for (const g of plan.gates) {
        disc(g.a, 0.18, '#394e40');
        disc(g.b, 0.18, '#394e40');
      }
      for (const item of plan.equipment) disc(item.at, Math.min(item.widthM, item.lengthM) / 2, '#996e47');
      for (const item of plan.estateItems) polygon(item.poly, '#8e7358', '#806958', 0.15);
    }
  }
  if (fabric.checked)
    for (const b of plan.buildings) {
      const fill =
        b.kind === 'house'
          ? plan.blocks[b.blockId].fabric === 'micro'
            ? ['#caad91', '#cdab8e', '#bf9b80', '#c2a184'][b.floors % 4]
            : ['#c6a188', '#d2b69a', '#be9278', '#cda98b'][b.floors % 4]
          : b.kind === 'shop'
            ? '#bc7760'
            : b.kind === 'service' ? '#a79b8c' : '#c4b471';
      polygon(b.poly, fill, b === selected ? '#164f44' : '#7f7060', b === selected ? 2.8 : 0.85);
      if (routes.checked && scale > 0.78)
        for (const door of b.doors) {
          ctx.beginPath();
          ctx.arc(door.x, door.z, scale > 1.5 ? 1.38 : 1.0, 0, Math.PI * 2);
          ctx.fillStyle = '#344f46';
          ctx.fill();
        }
    }
  if (signs.checked) {
    for (const signal of plan.signals) if (onScreen(signal.at)) {
      disc(signal.at, 4 / scale, '#303c3d');
      disc(signal.at, 1.8 / scale, plan.signalsEnabled ? '#ebbc60' : '#979c97');
    }
  }
  if (signs.checked && detailed) {
    for (const s of plan.destinations.signs)
      if (onScreen(s.at)) drawSign(ctx, s.code, s.at.x, s.at.z, Math.max(0.5, 5 / scale));
    const painted = new Set<string>();
    for (const sign of plan.signs) {
      if (!onScreen(sign.at)) continue;
      const k = sign.at.x.toFixed(2) + '/' + sign.at.z.toFixed(2);
      if (painted.has(k)) continue;
      painted.add(k);
      const size = Math.max(0.65, 5.4 / scale);
      if (dist(sign.pole, sign.at) > 0.5) segment(sign.pole, sign.at, 0.25, '#4e5858');
      drawSign(ctx, sign.code, sign.at.x, sign.at.z, size);
      if (sign.plate && scale > 3)
        priorityPlate(ctx, sign.plate.arms, sign.travel, sign.at.x, sign.at.z + size * 1.6, size * 0.75);
    }
  }
  for (const path of plan.cycling.paths) {
    if (path.kind !== 'track' && !cycles.checked) continue;
    ctx.setLineDash(path.kind === 'dismount' ? [2 / scale, 3 / scale] : []);
    segment(
      path.a,
      path.b,
      cycles.checked ? 2.4 / scale : path.widthM,
      path.kind === 'dismount' ? '#706450' : '#448c80',
    );
  }
  ctx.setLineDash([]);
  if (cycles.checked && detailed)
    for (const sign of plan.cycling.signs) drawSign(ctx, sign.code, sign.at.x, sign.at.z, 4.2 / scale);
  if (fabric.checked && scale>1.65) {
    ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle='#41494b';ctx.font='600 '+(11/scale)+'px sans-serif';
    for(const [i,s] of plan.streets.entries()) {
      const p=mix(s.a,s.b,.5), name=plan.addresses.names[plan.addresses.segments[i].streetId];
      if(!onScreen(p)||dist(s.a,s.b)<ctx.measureText(name).width+14) continue;
      let angle=Math.atan2(s.b.z-s.a.z,s.b.x-s.a.x);
      if(angle>Math.PI/2)angle-=Math.PI; if(angle< -Math.PI/2)angle+=Math.PI;
      ctx.save();ctx.translate(p.x,p.z);ctx.rotate(angle);
      ctx.strokeStyle='#eeeae1';ctx.lineWidth=2.8/scale;ctx.strokeText(name,0,0);ctx.fillText(name,0,0);ctx.restore();
    }
    ctx.restore();
  }
  if (transitLayer.checked) {
    for (const line of plan.transit.lines) {
      ctx.setLineDash(line.kind === 'metro' ? [5 / scale, 3 / scale] : []);
      for (let i = 1; i < line.polyline.length; i++)
        segment(
          line.polyline[i - 1],
          line.polyline[i],
          (line.kind === 'metro' ? 2.4 : 1.55) / scale,
          line.color,
        );
      ctx.setLineDash([]);
    }
    const seen = new Set<string>();
    for (const stop of plan.transit.portals) {
      if (seen.has(stop.siteId) || !onScreen(stop.at)) continue;
      seen.add(stop.siteId);
      const metro = stop.kind === 'metro-entrance',
        r = (metro ? 5 : 3.3) / scale;
      disc(stop.at, r + 0.9 / scale, '#fff');
      disc(stop.at, r, metro ? '#b63135' : '#255d83');
      if (detailed || metro) {
        ctx.fillStyle = metro ? '#fff' : '#173140';
        ctx.textAlign = metro ? 'center' : 'left';
        ctx.font = 'bold ' + (metro ? 7 : 10) / scale + 'px sans-serif';
        ctx.fillText(metro ? 'М' : stop.name, stop.at.x + (metro ? 0 : r * 1.6), stop.at.z + 2.7 / scale);
      }
    }
  }
  if (route)
    for (const leg of route.legs) {
      const color = leg.kind === 'walk' ? '#9b4b22' : leg.mode === 'metro' ? '#bc2f48' : '#1f6695';
      for (let i = 1; i < leg.polyline.length; i++)
        segment(leg.polyline[i - 1], leg.polyline[i], 3.2 / scale, color);
    }
  if (from) disc(from, 3.8 / scale, '#954b25');
  if (playerPosition) {
    disc(playerPosition,6.6/scale,'#fafbf8');
    disc(playerPosition,4.1/scale,'#236899');
  }
  ctx.restore();
  const bar = [5, 10, 20, 50, 100, 200, 500].filter((n) => n * scale < 105).pop() ?? 5;
  document.querySelector<HTMLElement>('.scale span')!.textContent = bar + ' м';
  document.querySelector<HTMLElement>('.scale i')!.style.width = bar * scale + 'px';
}
function invalidate() {
  if (!frame) frame = requestAnimationFrame(draw);
}
function fit() {
  zoom = 1;
  x = plan ? (mapExtent.maxX + mapExtent.minX) / 2 : 600;
  z = plan ? (mapExtent.maxZ + mapExtent.minZ) / 2 : 450;
  invalidate();
}
function spot(px: number, py: number) {
  return { x: x + (px - canvas.clientWidth / 2) / scale, z: z + (py - canvas.clientHeight / 2) / scale };
}
function rescale(factor: number, px = canvas.clientWidth / 2, py = canvas.clientHeight / 2) {
  const before = spot(px, py),
    old = zoom;
  zoom = Math.min(36, Math.max(1, zoom * factor));
  scale *= zoom / old;
  const after = spot(px, py);
  x += before.x - after.x;
  z += before.z - after.z;
  if (zoom === 1) fit();
  else invalidate();
}
const recent = new Map<string, District>();
let worker: Worker | undefined;
function regenerate() {
  if (!seed.value || !seed.checkValidity()) {
    seed.reportValidity();
    return;
  }
  worker?.terminate();
  playerPosition=null;
  const key = mode.value + '/' + seed.value + '/' + landscape.value;
  const cached = recent.get(key);
  if (cached) {
    present(key, cached);
    return;
  }
  el('message').textContent = 'Строится план…';
  try {
    const active = new LayoutWorker();
    worker = active;
    const finish = () => {
      active.terminate();
      if (worker === active) worker = undefined;
    };
    active.onmessage = ({ data }) => {
      if (worker !== active) return;
      finish();
      if (data.error) el('message').textContent = 'Не удалось построить район. ' + data.error;
      else present(key, data.plan);
    };
    active.onerror = (e) => {
      finish();
      el('message').textContent = 'Не удалось построить район. ' + e.message;
    };
    active.postMessage({ mode: mode.value as Mode, seed: Number(seed.value) >>> 0, landscape:landscape.value,signalsEnabled:params.get('signals')!=='0' });
  } catch (e) {
    el('message').textContent = 'Не удалось запустить генератор. ' + String(e);
  }
}
function present(key: string, result: District) {
  try {
    plan = result;
    mapExtent = { ...plan.bounds };
    for (const p of plan.fringe?.boundary ?? []) {
      mapExtent.minX = Math.min(mapExtent.minX, p.x);
      mapExtent.maxX = Math.max(mapExtent.maxX, p.x);
      mapExtent.minZ = Math.min(mapExtent.minZ, p.z);
      mapExtent.maxZ = Math.max(mapExtent.maxZ, p.z);
    }
    el('compass').style.transform = 'rotate(' + -plan.site.compassBearing + 'deg)';
    recent.set(key, plan);
    if (recent.size > 2) recent.delete(recent.keys().next().value!);
    const stats = [
      ['Территория', ((plan.width * plan.height) / 1e6).toLocaleString('ru-RU') + ' км²'],
      [
        'Под зданиями',
        (
          (100 * plan.buildings.reduce((n, b) => n + area(b.poly), 0)) /
          (plan.width * plan.height)
        ).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' %',
      ],
      ['Кварталы', plan.blocks.length],
      ['Станции метро', plan.transit.places.filter((p) => p.kind === 'metro').length],
      ['Парки и скверы', plan.parks.length],
      ['Припарковано машин', plan.parkedCars.length],
      ['Места для машин', plan.parking.reduce((n, l) => n + l.spaces.length, 0)],
      ['Здания', plan.buildings.length],
      ['Подъезды и входы', plan.buildings.reduce((n, b) => n + b.doors.length, 0)],
    ];
    el('stats').replaceChildren(
      ...stats.map(([label, value]) => {
        const row = document.createElement('div');
        row.className = 'stat';
        row.append(document.createTextNode(String(label)));
        const v = document.createElement('strong');
        v.textContent = String(value);
        row.append(v);
        return row;
      }),
    );
    route = null;
    from = undefined;
    routeStep = 0;
    el('itinerary').textContent = '';
    el('housePlan').hidden = true;
    el('visit').hidden = true;
    focusIndex = 0;
    selected = undefined;
    el('selection').parentElement?.classList.remove('chosen');
    el('selection').textContent = 'Выберите здание или знак на карте.';
    el('message').textContent = '';
    const gameURL = new URL('./index.html', location.href);
    gameURL.searchParams.set('mode', plan.mode);
    gameURL.searchParams.set('seed', String(plan.seed));
    const light = params.get('light');
    if (light === 'evening' || light === 'night') gameURL.searchParams.set('light', light);
    if(!plan.signalsEnabled)gameURL.searchParams.set('signals','0');
    if (landscape.value!=='auto') gameURL.searchParams.set('landscape',landscape.value);
    el<HTMLAnchorElement>('playCity').href = gameURL.href;
    placeKind.replaceChildren(new Option('Выберите тип места',''));
    for(const [kind,label] of Object.entries(kinds)) if(plan.places.some(p=>p.kind===kind))placeKind.add(new Option(label,kind));
    placeTarget.hidden=true; el('visitPlace').hidden=true;
    const url = new URL(location.href);
    if (landscape.value==='auto') url.searchParams.delete('landscape'); else url.searchParams.set('landscape',landscape.value);
    url.searchParams.set('mode', plan.mode);
    url.searchParams.set('seed', String(plan.seed));
    try {
      history.replaceState(null, '', url);
    } catch {
      /* Some local file viewers restrict history. */
    }
    fit();
    if (params.get('focus') === 'crossing') focusFeature('crossing');
    if (params.get('focus') === 'yard') focusFeature('yard');
  } catch (e) {
    el('message').textContent = 'Не удалось построить район. ' + String(e);
    console.error(e);
  }
}
landscape.addEventListener('change',regenerate);
placeKind.onchange=()=>{
  const options=plan.places.filter(p=>p.kind===placeKind.value).sort((a,b)=>a.label.localeCompare(b.label,'ru'));
  placeTarget.hidden=!options.length; el('visitPlace').hidden=true;
  placeTarget.replaceChildren(new Option('Выберите адрес',''),...options.map(p=>new Option(p.label,p.id)));
};
placeTarget.onchange=()=>{
  const place=plan.places.find(p=>p.id===placeTarget.value), visit=el<HTMLAnchorElement>('visitPlace');
  visit.hidden=!place;
  if (!place) return;
  x=place.at.x; z=place.at.z;
  const base=Math.min((canvas.clientWidth-24)/(mapExtent.maxX-mapExtent.minX),(canvas.clientHeight-24)/(mapExtent.maxZ-mapExtent.minZ));
  zoom=Math.min(36,Math.max(2,3/base));selected=plan.buildings.find(b=>b.id===place.buildingId);
  const url=new URL(el<HTMLAnchorElement>('playCity').href);url.searchParams.set('place',place.id);visit.href=url.href;
  if (routeStep) selectJourney(place.at);
  invalidate();
};
mode.addEventListener('change', regenerate);
seed.addEventListener('change', regenerate);
el('next').onclick = () => {
  seed.value = String((Number(seed.value) + 1) >>> 0);
  regenerate();
};
for (const input of [fabric, yards, routes, signs, transitLayer, demandLayer, cycles])
  input.onchange = invalidate;
el('fit').onclick = fit;
let focusIndex = 0;
function focusFeature(kind: 'yard' | 'crossing') {
  if (!plan) return;
  const middle = { x: plan.width / 2, z: plan.height / 2 };
  let candidates: P[] = [];
  if (kind === 'crossing') {
    signs.checked = true;
    routes.checked = true;
    candidates = plan.links
      .filter((l) => l.kind === 'crossing' && dist(l.a, l.b) > 17)
      .map((l) => mix(l.a, l.b, 0.5));
  } else {
    yards.checked = true;
    routes.checked = true;
    candidates = plan.parking.map((l) => center(l.aisle));
    if (!candidates.length) candidates = plan.yards.map((y) => center(y.poly));
  }
  candidates.sort((a, b) => dist(a, middle) - dist(b, middle));
  if (!candidates.length) return;
  const p = candidates[focusIndex++ % Math.min(8, candidates.length)];
  x = p.x;
  z = p.z;
  const base = Math.min(
    (canvas.clientWidth - 24) / (mapExtent.maxX - mapExtent.minX),
    (canvas.clientHeight - 24) / (mapExtent.maxZ - mapExtent.minZ),
  );
  zoom = Math.min(36, Math.max(2, (kind === 'yard' ? 4.1 : 5.7) / base));
  invalidate();
}
el('toYard').onclick = () => focusFeature('yard');
el('toCrossing').onclick = () => focusFeature('crossing');
el('in').onclick = () => rescale(1.6);
el('out').onclick = () => rescale(1 / 1.6);
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    rescale(Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.0025), e.offsetX, e.offsetY);
  },
  { passive: false },
);
let chosenDoor = 0;
el('housePlan').onclick = () => {
  if (!selected) return;
  const t = interiorTarget(selected, chosenDoor, plan.seed,plan.venues);
  if (t)
    openInterior(t.building, t.housingClass, t.doorIndex, t.seed, () => canvas.focus(), t.entranceNumber);
};
let drag: { x: number; y: number; cx: number; cz: number; id: number } | undefined;
canvas.onpointerdown = (e) => {
  if (drag) return;
  drag = { x: e.clientX, y: e.clientY, cx: x, cz: z, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  x = drag.cx - (e.clientX - drag.x) / scale;
  z = drag.cz - (e.clientY - drag.y) / scale;
  invalidate();
};
el('journey').onclick = () => {
  routeStep = 1;
  from = undefined;
  route = null;
  fabric.checked = true;
  el('itinerary').textContent = plan.shore
    ? 'Откуда идти? Выберите здание или дорожку набережной.' : 'Выберите здание отправления.';
  invalidate();
};
function selectJourney(at:P) {
  if (routeStep === 1) {
    from = at;
    routeStep = 2;
    el('itinerary').textContent = 'Теперь выберите место назначения на карте или в списке.';
    return;
  }
  if (!from) return;
  route = publicJourney(plan.transit, plan.links, from, at, {
    requireTransit: el<HTMLInputElement>('useTransit').checked,
  });
  routeStep = 0;
  if (!route) {
    el('itinerary').textContent = 'Такой маршрут не найден.';
    return;
  }
  const rows = route.legs
    .filter((l) => l.kind === 'walk' || l.kind === 'ride')
    .map((l) => {
      if (l.kind === 'walk') return 'Пешком ' + Math.round(l.distanceM) + ' м';
      const name = plan.transit.lines.find((x) => x.id === l.lineId)?.name ?? '';
      const place = plan.transit.places.find((x) => x.id === l.toPlaceId)?.name ?? '';
      return (l.mode === 'metro' ? 'Метро ' : 'Автобус ') + name + ' → ' + place;
    });
  el('itinerary').textContent = Math.ceil(route.seconds / 60) + ' мин · ' + rows.join(' · ');
  transitLayer.checked = true;
}
canvas.onpointerup = (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4 && plan) {
    selected = fabric.checked
      ? plan.buildings.find((b) => inside(spot(e.offsetX, e.offsetY), b.poly))
      : undefined;
    const p = spot(e.offsetX, e.offsetY);
    if (routeStep) {
      const at = selected
        ? selected.doors.slice().sort((a, b) => dist(a, p) - dist(b, p))[0]
        : shoreWalkAnchor(p, plan.links.filter(isShoreWalkLink), Math.max(2.1, Math.min(6, 3 / scale)))?.point;
      if (at) selectJourney(at);
      drag = undefined;
      invalidate();
      return;
    }
    const nearby =
      signs.checked && scale > 1.65
        ? plan.signs.filter((s) => dist(p, s.at) * scale < 9).sort((a, b) => dist(p, a.at) - dist(p, b.at))
        : [];
    const sign = nearby[0];
    const facility =
      signs.checked && scale > 1.65
        ? plan.destinations.signs.find((s) => dist(s.at, p) * scale < 9)
        : undefined;
    if (sign || facility) selected = undefined;
    chosenDoor =
      selected?.entrances
        .filter((e) => e.kind === 'stairwell' || plan.venues.some(v => v.buildingId===selected!.id && v.doorIndex===e.doorIndex))
        .sort((a, b) => dist(a.at, p) - dist(b.at, p))[0]?.doorIndex ?? 0;
    el('housePlan').hidden = !selected || !interiorTarget(selected, chosenDoor, plan.seed,plan.venues);
    const visit = el<HTMLAnchorElement>('visit'),
      walkURL = new URL(el<HTMLAnchorElement>('playCity').href);
    if (selected) {
      walkURL.searchParams.set('building', selected.id);
      walkURL.searchParams.set('door', String(chosenDoor));
      const shop = plan.venues.find(v=>v.buildingId===selected!.id && v.doorIndex===chosenDoor);
      visit.textContent = shop ? 'Подойти к входу · '+shop.name : 'Подойти в 3D';
      visit.hidden = false;
    } else {
      let at: string | undefined,
        along = 0.5,
        direction = 1,
        least = Infinity;
      function choose(id: string, points: P[], width: number) {
        let before = 0;
        const total = points.slice(1).reduce((s, v, i) => s + dist(v, points[i]), 0);
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i],
            q = project(p, a, b),
            d = dist(q, p);
          if (d < width / 2 + 2 && d < least) {
            at = id;
            least = d;
            along = (before + dist(a, q)) / total;
            direction = (b.x - a.x) * (p.z - q.z) - (b.z - a.z) * (p.x - q.x) < 0 ? -1 : 1;
          }
          before += dist(a, b);
        }
      }
      plan.streets.forEach((s, i) => choose('city-' + i, [s.a, s.b], s.width));
      plan.shore?.roads.forEach((s) => choose('water-' + s.id, s.points, s.widthM));
      visit.hidden = !at;
      visit.textContent = 'Поехать отсюда';
      if (at) {
        walkURL.searchParams.set('street', at);
        walkURL.searchParams.set('along', String(along));
        walkURL.searchParams.set('direction', String(direction));
      }
    }
    visit.href = walkURL.href;
    el('selection').parentElement?.classList.toggle(
      'chosen',
      !!selected || !!sign || !!facility || !visit.hidden,
    );
    el('selection').textContent = selected
      ? [
          ...(() => {
            const a = plan.addresses.buildings[selected!.id];
            return a ? [plan.addresses.names[a.streetId]+', '+a.number] : [];
          })(),
          names[selected.kind],
          selected.floors + ' эт.',
          selected.heightM.toLocaleString('ru-RU') + ' м до кровли',
          { flat: 'плоская', hipped: 'вальмовая', gabled: 'двускатная' }[selected.roof] + ' крыша',
          ...(selected.housingClass
            ? [
                { standard: 'Стандарт', comfort: 'Комфорт', business: 'Бизнес', premium: 'Премиум' }[
                  selected.housingClass
                ],
              ]
            : []),
          Math.round(area(selected.poly)) + ' м²',
          'входов ' + selected.doors.length,
        ].join(' · ')
      : sign
        ? [...new Set(nearby.filter((s) => s.supportId === sign.supportId).map((s) => s.code))].join(' / ') +
          ' · ' +
          {
            '2.1': 'Главная дорога',
            '2.2': 'Конец главной дороги',
            '2.4': 'Уступите дорогу',
            '3.24': 'Ограничение скорости 30 км/ч',
            '5.20': 'Искусственная неровность',
            '5.19.1': 'Пешеходный переход',
            '5.19.2': 'Пешеходный переход',
          }[sign.code] +
          (sign.plate ? ' · 8.13, направление главной дороги' : '')
        : facility
          ? facility.code + ' · ' + (facility.kind === 'parking' ? 'Парковка' : 'Место остановки автобуса')
          : 'Выберите здание или знак на карте.';
  }
  drag = undefined;
  invalidate();
};
canvas.onpointercancel = () => {
  drag = undefined;
};
canvas.onkeydown = (e) => {
  if (e.key === '+' || e.key === '=') rescale(1.5);
  else if (e.key === '-') rescale(1 / 1.5);
  else if (e.key === 'Home') fit();
  else if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
    x += ({ ArrowLeft: -70, ArrowRight: 70 }[e.key] ?? 0) / scale;
    z += ({ ArrowUp: -70, ArrowDown: 70 }[e.key] ?? 0) / scale;
    invalidate();
  } else return;
  e.preventDefault();
};
el('openData').onclick = () => {
  if (!plan) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...plan, apartmentNumbers: exportApartmentNumbers(plan) })], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'moscow-' + plan.mode + '-' + plan.seed + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
new ResizeObserver(invalidate).observe(canvas);
if (params.get('embedded')==='1' && parent!==window) {
  const parentOrigin=location.protocol==='file:'?'*':location.origin;
  const post=(type:string,extra:Record<string,unknown>={})=>parent.postMessage({type,...extra},parentOrigin);
  window.addEventListener('message',event=>{
    if(event.source!==parent||(parentOrigin!=='*'&&event.origin!==location.origin)||event.data?.type!=='city-map-plan')return;
    const city=event.data.plan as District;
    if(city.seed!==(Number(seed.value)>>>0)||city.mode!==mode.value||city.landscape!==landscape.value)return;
    playerPosition=event.data.position;
    present(mode.value+'/'+seed.value+'/'+landscape.value,city);
    if(playerPosition){x=playerPosition.x;z=playerPosition.z;zoom=2.4;invalidate();}
  });
  document.addEventListener('click',e=>{
    const a=(e.target as Element).closest?.('a');
    if(!a||!['visit','visitPlace','playCity'].includes(a.id)||e.ctrlKey||e.metaKey||e.shiftKey)return;
    e.preventDefault();post('city-map-visit',{search:new URL(a.href).search});
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();post('city-map-close');}});
  post('city-map-ready');
} else regenerate();
