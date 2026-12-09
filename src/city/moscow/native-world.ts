import { center as planCenter, dist as planDistance, project as projectPoint } from './geometry.ts';
import { courtyardStart, ordinaryCourtRoute } from './courtyard-start.ts';
import type { CityPlace } from './places.ts';
import { resolvePlace } from './yard-links.ts';
import * as THREE from 'three';
import { ВИДЫ } from '../../растения/дерево.ts';
import { ВАРИАНТОВ, type Посадка } from '../../растения/деревья.ts';
import { зерно } from '../plan.ts';
import type { Material, Surface, SurfaceGroup } from '../../surface/index.ts';
import { круг, коробка, глубинаКруга, собратьТвердь, type Твердь, type Форма } from '../твердь.ts';
import type { District, Mode } from './district.ts';
import { localSeed } from './land-use.ts';
import type { KirovPorch } from './kirov-yard.ts';
import { obstacleOutlines, obstacles, selectedSpawn, spawnPoint } from './drive-space.ts';
import { addressPlates } from './address-plates.ts';
import { cityFacades } from './facades-3d.ts';
import { cityNight, courtyardLamps } from './night-light.ts';
import { facadeLights } from './facade-lights.ts';
import { dist, inside, mix, project, type P } from './geometry.ts';
import { interiorTarget } from './interior-target.ts';
import LayoutWorker from './layout-worker.ts?worker&inline';
import { commonFurniture, courtSeat, parkScene, surveyFurnitureScene } from './park-scene.ts';
import { fringeGrass, fringeScene } from './fringe.ts';
import { Instances, Surfaces, type Point3 } from './scene-geometry.ts';
import { signalScene } from './signal-scene.ts';
import { terrainSampler, type Landform } from './terrain.ts';
import { transitScene } from './transit-scene.ts';
import { parcelBoundaryScene } from './parcel-boundary-scene.ts';
import { renewalDetails } from './yard-renewal.ts';
import { bankUnderstory, earthTexture } from './planted-ground.ts';
import type { PlantSpread, CourtyardTree, CourtyardShrub } from './courtyard.ts';
import { courtUnderstory } from './court-understory.ts';
import { perennialBorders } from './perennial-borders.ts';
import { municipalUnderstory } from './surveyed-planting.ts';
import { municipalLawns } from './survey-lawn.ts';
import { urbanScene } from './urban-scene.ts';
import { waterfrontScene } from './waterfront-scene.ts';

export function loadMoscowPlan(mode: Mode, seed: number, landscape: Landform='auto',signalsEnabled=true, kirov: boolean | 'five-storey' = false): Promise<District> {
  const worker = new LayoutWorker();
  return new Promise((resolve, reject) => {
    worker.onerror = (error) => {
      worker.terminate();
      reject(new Error(error.message));
    };
    worker.onmessage = ({ data }: MessageEvent<{ plan: District } | { error: string }>) => {
      worker.terminate();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.plan);
    };
    worker.postMessage({ mode, seed, landscape, signalsEnabled, kirov });
  });
}

/** Surface submitted to the main renderer. Each triangle arrives from the same
 * call that registered its height and normal in the multi-level wheel index. */
function surfaceMesh(textured = false) {
  const texcoords = new Map<Material, number[]>();
  const byMaterial = new Map<Material, number[]>();
  function triangle(a: Point3, b: Point3, c: Point3, material: Material, bearing = 0) {
    if (textured) {
      let uv = texcoords.get(material);
      if (!uv) texcoords.set(material, uv = []);
      const u = Math.cos(bearing), v = Math.sin(bearing);
      for (const p of [a, b, c]) uv.push(p.x * u + p.z * v, p.z * u - p.x * v);
    }
    let positions = byMaterial.get(material);
    if (!positions) byMaterial.set(material, (positions = []));
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  function finish(): Surface {
    const length = Array.from(byMaterial.values()).reduce((sum, p) => sum + p.length, 0);
    const positions = new Float32Array(length),
      indices = new Uint32Array(length / 3);
    const groups: SurfaceGroup[] = [];
    const uv = textured ? new Float32Array(indices.length * 2) : undefined;
    let offset = 0;
    for (const [material, data] of byMaterial) {
      positions.set(data, offset);
      uv?.set(texcoords.get(material)!, offset / 3 * 2);
      groups.push({ material, start: offset / 3, count: data.length / 3 });
      offset += data.length;
    }
    for (let i = 0; i < indices.length; i++) indices[i] = i;
    byMaterial.clear();
    texcoords.clear();
    return { positions, uv, indices, groups, stats: { vertices: indices.length, triangles: indices.length / 3 } };
  }
  return { triangle, finish };
}

function staticCollisions(plan: District, rails: ReturnType<typeof waterfrontScene>, courtPoles: Point3[]) {
  const shapes: Форма[] = [],
    levels: (number | undefined)[] = [];
  function add(shape: Форма, level?: number) {
    shapes.push(shape);
    levels.push(level);
  }
  function barrier(a: P, b: P, level?: number, width = 0.12) {
    const length = dist(a, b);
    if (length < 0.001) return;
    const steps = Math.ceil(length / 18),
      yaw = Math.atan2(b.z - a.z, b.x - a.x);
    for (let i = 0; i < steps; i++) {
      const p = mix(a, b, (i + 0.5) / steps);
      add(коробка(p.x, p.z, yaw, length / steps, width), level);
    }
  }
  for (const p of courtPoles) add(круг(p.x, p.z, 0.058), p.y);
  for (const { poly, closed, level } of obstacleOutlines(plan, rails)) {
    if (closed && poly.length === 4) {
      const [a, b, c, d] = poly,
        x = b.x - a.x,
        z = b.z - a.z;
      // Use a single native solid for rectangles. For skewed or concave
      // footprints the walls follow every actual edge, including courtyard gaps.
      if (
        Math.abs(x * (d.x - a.x) + z * (d.z - a.z)) < 0.0001 &&
        Math.hypot(a.x + c.x - b.x - d.x, a.z + c.z - b.z - d.z) < 0.001
      ) {
        const p = mix(a, c, 0.5);
        add(коробка(p.x, p.z, Math.atan2(z, x), dist(a, b), dist(a, d)), level);
        continue;
      }
    }
    for (let i = 0; i < (closed ? poly.length : poly.length - 1); i++)
      barrier(poly[i], poly[(i + 1) % poly.length], level);
  }
  // The outermost roads use both sides of their centreline. End the playable
  // district beyond the outside sidewalk, including roads along the city edge.
  const pad = Math.max(...plan.streets.map((s) => s.width / 2)) + 5;
  const { minX, minZ, maxX, maxZ } = plan.bounds;
  const edges = plan.fringe?.boundary ?? [
    { x: minX - pad, z: minZ - pad },
    { x: maxX + pad, z: minZ - pad },
    { x: maxX + pad, z: maxZ + pad },
    { x: minX - pad, z: maxZ + pad },
  ];
  for (let i = 0; i < edges.length; i++) barrier(edges[i], edges[(i + 1) % edges.length]);
  if (plan.shore) {
    const shore = plan.shore,
      water = shore.water.points;
    const crossings = [...shore.roads, ...shore.paths].filter((s) => s.deckDepthM);
    const onBridge = (p: P) =>
      crossings.some((s) =>
        s.points.slice(1).some((b, i) => dist(p, project(p, s.points[i], b)) <= s.widthM / 2 + 0.8),
      );
    // Stop at the river wall; leave the full lane or path opening at each bridge.
    for (let i = 0; i < water.length; i++) {
      const a = water[i],
        b = water[(i + 1) % water.length],
        steps = Math.ceil(dist(a, b) / 2);
      for (let j = 0; j < steps; j++)
        if (!onBridge(mix(a, b, (j + 0.5) / steps)))
          barrier(mix(a, b, j / steps), mix(a, b, (j + 1) / steps));
    }
    // The river continues past the surveyed ends of both banks.
    if (plan.fringe) for (const [x, sign] of [[minX, -1], [maxX, 1]])
      for (const p of water.filter(p => Math.abs(p.x - x) < 0.01))
        barrier(p, { x: x + sign * pad, z: p.z });
  }
  const solid = собратьТвердь(shapes);
  function solidAt(height: number): Твердь {
    return { ...solid, наУровне: (i) => levels[i] === undefined || Math.abs(height - levels[i]!) <= 1.65 };
  }
  return { solid, solidAt };
}

function publicSpaces(plan: District, surfaces: Surfaces, props: Instances, height: (p: P) => number) {
  surfaces.coloured(() => parkScene(plan.parks, plan.equipment, plan.estateItems, surfaces, props, height, plan.parkAvenues));
  surveyFurnitureScene(plan.surveyFurniture, props, p => surfaces.sample(p.x,p.z,height(p)).height);
  const rails = plan.shore ? waterfrontScene(plan.shore, surfaces, props, plan.shoreFurniture) : [];
  if (plan.fringe) fringeScene(plan.fringe, surfaces);
  const occupied = obstacles(plan, rails);
  const transit = transitScene(plan.transit, props, height, occupied, { plan, surfaces });
  return { rails, occupied, transit };
}

/** Standalone consumers can pass either historical or current place URLs. */
export function buildMoscowWorld(plan: District, params: URLSearchParams) {
  return buildResolvedMoscowWorld(plan, params, id => resolvePlace(plan, id));
}

/** A Moscow map supplies geometry, support and locations. It creates no player,
 * camera, renderer, controls or update loop. Coordinates stay in survey metres. */
export function buildResolvedMoscowWorld(plan: District, params: URLSearchParams,
  findPlace: (id: string | null) => CityPlace | undefined = id => plan.places.find(p => p.id === id)) {
  const group = new THREE.Group();
  group.name = 'Москва';
  const base = terrainSampler(plan.site);
  const water = plan.shore?.water.points;
  const riverbed = (water?.[0]?.y ?? 0) - 2.8;
  const ground = (x: number, z: number) =>
    water && z < 0 && inside({ x, z }, water) ? riverbed : base(x, z);
  const native = surfaceMesh(true),
    extraCover = surfaceMesh(),
    surfaces = new Surfaces(ground, native.triangle, extraCover.triangle),
    props = new Instances();
  let sampleSurface = surfaces.sample.bind(surfaces);
  const sample = (x: number, z: number, referenceY?: number) => {
    const b = plan.bounds;
    const outside = plan.fringe && (x < b.minX || z < b.minZ || x > b.maxX || z > b.maxZ);
    return sampleSurface(x, z, referenceY ?? (outside ? Infinity : base(x, z)));
  };
  group.add(urbanScene(plan, surfaces, props));
  const courtHouses = new Set(plan.residentialCourts.map(court => court.buildingId));
  const facades = plan.buildings.flatMap((house) => {
    let yardPorches = plan.kirov?.entrances[house.id];
    const residentialPanel = courtHouses.has(house.id) || (house.surveyHeight?.wallMaterial === 'panel' && house.kind === 'house' && house.floors >= 4);
    const renovatedEntrances = house.kind === 'house' && !house.surveyHeight && !house.sections
      && (house.era === '1956-1970' || house.era === '1971-1991');
    if (residentialPanel || (renovatedEntrances && !yardPorches)) {
      const repairs=localSeed(house.id,plan.seed);
      const canopies: KirovPorch['canopy'][]=['concrete','folded','concrete','glazed'];
      const enamels=['#455d54','#575d5d','#695951','#555d63'];
      yardPorches=house.doors.map((_,i)=>({canopy:canopies[(repairs+i)%4],enamel:enamels[(repairs+i*3)%4]}));
    }
    const b = { ...house, oldBrick: house.series === 'five-storey-brick', yardPorches, residentialPanel, streetBlock: plan.blocks[house.blockId], addressPlaque: plan.addresses.buildings[house.id]?.plaque };
    return b.sections?.length
      ? b.sections.map((s, i) => ({
          ...b,
          id: b.id + '-' + i,
          parentId: b.id,
          poly: s.poly,
          doors: [s.entry, ...(s.frontage.door ? [s.frontage.door] : [])],
          floors: s.floors,
          heightM: s.height,
          eavesM: s.height - 0.55,
          storefront: s.storefront,
          finish: s.material,
        }))
      : [b];
  });
  // Exclude the exact exterior footprints from the grass field. Use the roof
  // elevation so the footprint also covers a sloping site beneath a level house.
  for (const b of facades) {
    const roof = b.poly.map(p => ({ ...p, y: Math.max(b.baseM, base(p.x, p.z)) + b.heightM }));
    const outline = roof.map(p => new THREE.Vector2(p.x, p.z));
    for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(outline, []))
      extraCover.triangle(roof[a], roof[c], roof[d], 'sidewalk');
  }
  for (const {bed} of plan.restBays) {
    const corners = bed.map(p => ({...p,y:base(p.x,p.z)+0.075}));
    extraCover.triangle(corners[0],corners[1],corners[2],'sidewalk');
    extraCover.triangle(corners[0],corners[2],corners[3],'sidewalk');
  }
  const thresholdGround = (x:number,z:number) => sample(x,z).height;
  for(const floor of plan.courtFloors) for(const place of floor.commons)
    commonFurniture(place,props,p=>thresholdGround(p.x,p.z));
  group.add(perennialBorders(plan, base,thresholdGround));
  for (const frontage of plan.frontages) for (const seat of frontage.seats)
    courtSeat(seat, props, p => thresholdGround(p.x,p.z),courtHouses.has(seat.building));
  for (const at of plan.kirov?.planters ?? []) {
    const y=thresholdGround(at.x,at.z);
    props.add('planter',{...at,y:y+.22},{x:1.22,y:.39,z:1.04},'#c5c1b6');
    props.add('trunk',{...at,y:y+.403},{x:1.20,y:.038,z:1.02},'#514d39');
    for(let i=0;i<27;i++) {
      const t=i*2.399963, r=Math.sqrt((i+.5)/27);
      const x=at.x+.43*r*Math.cos(t), z=at.z+.35*r*Math.sin(t);
      props.add('crown',{x,y:y+.446,z},{x:.17,y:.12,z:.15},'#4b673c');
      props.add('crown',{x:x+.02,y:y+.504+.014*Math.sin(t),z},{x:.09,y:.066,z:.08},
        ['#bf705d','#dfad54','#b5b28a','#8e5c72'][i%4]);
    }
  }
  const buildings = cityFacades(facades, plan.seed,thresholdGround);
  buildings.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  group.add(buildings, addressPlates(plan.addresses, thresholdGround));
  const height = (p: P) => base(p.x, p.z);
  const { rails, occupied, transit } = publicSpaces(plan, surfaces, props, height);
  group.add(transit);
  group.add(municipalUnderstory(plan.trees, plan.sourcePlacements, surfaces));
  group.add(municipalLawns(plan.sourcePlacements,surfaces,plan.courtFloors));
  const roads = surfaces.compileSampler();
  sampleSurface = roads;
  group.add(courtUnderstory(plan.underplants ?? [], sample));
  if (plan.kirov?.renewal) renewalDetails(plan.kirov.renewal,sample,props,surfaces.paint);
  for (const bank of plan.kirov?.banks ?? []) bankUnderstory(bank,thresholdGround,surfaces.paint);
  group.add(parcelBoundaryScene(plan.parcelBoundaries ?? [], props, p => sample(p.x, p.z).height));
  const species = { linden: 'липа', maple: 'клён', birch: 'берёза', rowan: 'рябина' } as const;
  const plantings: Посадка[] = [];
  const random = зерно(plan.seed);
  function plant(at: P, kind: keyof typeof species, height: number, heading?: number) {
    nativePlant(at, species[kind], height, undefined, heading);
  }
  function courtTree(t: CourtyardTree) {
    nativePlant(t.at, species[t.species], t.heightM, undefined, t.crownHeading, t.spread);
  }
  function bush(s: CourtyardShrub) {
    nativePlant(s.at, s.lilac ? 'сирень' : 'изгородь', s.heightM, undefined, undefined, s.spread);
  }
  function nativePlant(at: P, вид: Посадка['вид'], height: number, groundY = sample(at.x, at.z).height, heading?: number, spread?: PlantSpread) {
    plantings.push({ ...at, низ: groundY, вид,
      вариант: Math.floor(random() * ВАРИАНТОВ), курс: spread?.heading ?? heading ?? random() * Math.PI * 2, кПроезду: heading !== undefined, spread,
      масштаб: height / ВИДЫ[вид].высота });
  }
  for (const t of plan.trees) if (!t.streetRow) {
    if (!t.survey) { courtTree(t); continue; }
    const s = t.survey;
    if (s.trunkOnly || s.model === 'ель' || s.model === 'сосна') continue;
    plantings.push({ ...t.at, низ: sample(t.at.x,t.at.z).height, вид: s.model, вариант: s.stemId % ВАРИАНТОВ,
      курс: s.yaw, масштаб: t.heightM / ВИДЫ[s.model].высота,
      обмер: { высота: t.heightM, длина: s.length, ширина: s.width, смещениеX: s.dx, смещениеZ: s.dz } });
  }
  const heightPerDiameter = { linden: 1.43, birch: 1.83, maple: 1.23, rowan: 1.28 };
  for (const park of plan.parks) for (const t of park.trees)
    plant(t.at, t.species, t.crownM * (heightPerDiameter[t.species] + random() * 0.19) + 0.65);
  for (const t of plan.shoreFurniture) if (t.kind === 'linden') plant(t.at, t.kind, t.height);
  for (const t of plan.trees) if (t.streetRow) courtTree(t);
  for (const s of plan.shrubs) bush(s);
  for (const avenue of plan.parkAvenues) for (const s of avenue.shrubs)
    nativePlant(s.at, s.lilac ? 'сирень' : 'изгородь', s.heightM);
  for (const t of plan.shoreFurniture) if (t.kind === 'native') nativePlant(t.at, t.species, t.height, t.groundY);
  for (const t of plan.fringe?.trees ?? []) nativePlant(t.at, t.species, t.height, t.at.y);
  for (const frontage of plan.frontages) for (const garden of frontage.gardens)
    for (const s of garden.shrubs) bush(s);
  // The cut edge of the turf and the exposed earth belong to the same planting.
  // Limit mulch to maintained rows; older garden trees keep their established turf.
  for (const t of plan.trees) {
    if (!t.streetRow || t.spread) continue;
    const root = t.at;
    if (sample(root.x, root.z).material !== 'grass') continue;
    const vertices = Array.from({ length: 10 }, (_, i) => {
      const angle = 2 * Math.PI * i / 10;
      const r = 0.53 + 0.09 * Math.sin(root.x + 3 * angle) + 0.055 * Math.cos(root.z + 5 * angle);
      return { x: root.x + r * Math.cos(angle), z: root.z + r * Math.sin(angle) };
    });
    const earth = (p: P) => ({...p, y: sample(p.x, p.z).height + 0.012});
    for (let i=0; i<vertices.length; i++)
      surfaces.triangle(earth(root), earth(vertices[i]), earth(vertices[(i+1)%vertices.length]),
        i % 3 === 1 ? '#76634a' : '#726048', undefined, 'sidewalk');
  }
  const courtPoles = courtyardLamps(plan, props, sample, occupied);
  const { solid, solidAt } = staticCollisions(plan, rails, courtPoles);
  const blocked = (p: P, radius: number, referenceY = base(p.x, p.z)) =>
    глубинаКруга(solidAt(referenceY), p.x, p.z, radius) > 0;
  const lights = facadeLights(plan,thresholdGround);
  lights.visible = false;
  const signals = signalScene(plan.signals, plan.signalsEnabled, props, (pole) => sample(pole.x, pole.z).height);
  const furniture = props.build(),
    painted = surfaces.paint.build();
  if (surfaces.soil.positions.length) painted.add(...surfaces.soil.build(earthTexture()).children.slice());
  const night = cityNight(plan, props.lamps, base);
  for (const mesh of painted.children) if (mesh instanceof THREE.Mesh) night.receive(mesh.material);
  // Wall piers, door joinery and display glazing meet the same pavement pool at their sill.
  for (const mesh of buildings.children) if (mesh instanceof THREE.Mesh &&
    mesh.material instanceof THREE.MeshLambertMaterial && mesh.material.name !== 'city-roof') {
    night.receive(mesh.material, true);
  }
  group.add(night.group);
  painted.name = 'city-paint';
  for (const mesh of painted.children) mesh.receiveShadow = true;
  for (const mesh of furniture.children) {
    mesh.receiveShadow = true;
    mesh.castShadow = true;
  }
  group.add(painted, furniture, lights, signals.group);
  const picked = selectedSpawn(
    plan,
    params.get('street'),
    Number(params.get('along') ?? 0.5),
    Number(params.get('direction') ?? 1),
  );
  const views = plan.kirov?.views;
  const shot = params.get('yardView') ?? 'gate';
  const nearCourt = plan.protectedCourts.find(c => c.blockId === 5) ?? plan.protectedCourts[0];
  const opening = nearCourt?.passages.find(p => p.kind === 'foot' && p.streetEdge !== null);
  const estateSide = opening && nearCourt && opening.streetEdge !== null ? (() => {
    const b = plan.blocks[nearCourt.blockId], i = opening.streetEdge;
    const a = b.poly[i], end = b.poly[(i + 1) % b.poly.length], length = Math.hypot(end.x-a.x,end.z-a.z);
    const dx = (end.x-a.x)/length, dz = (end.z-a.z)/length;
    const s = (opening.a.x-a.x)*dx+(opening.a.z-a.z)*dz;
    return {x:a.x+(s-19)*dx-(b.widths[i]-1.7)*dz,z:a.z+(s-19)*dz+(b.widths[i]-1.7)*dx,yaw:Math.atan2(dz,dx)+0.15};
  })() : undefined;
  const carView = shot.startsWith('estate') && estateSide ? estateSide : views && (shot === 'street' ? views.street : shot === 'gate' ? views.gate : shot === 'junction' ? views.junction : views.drive);
  const courtRoutes:Parameters<typeof courtyardStart>[0] = [...plan.sourcePlacements, ...plan.residentialCourts];
  const requestedCourt = params.get('courtyard');
  if (
    requestedCourt &&
    /^\d+$/.test(requestedCourt) &&
    !courtRoutes.some((c) => c.blockId === Number(requestedCourt))
  ) {
    const ordinary = ordinaryCourtRoute(plan, Number(requestedCourt));
    if (ordinary) courtRoutes.push(ordinary);
  }
  const courtStart = courtyardStart(courtRoutes, params);
  const courtCar = courtStart?.walking
    ? courtyardStart(courtRoutes, new URLSearchParams({courtyard: params.get('courtyard')!, yardView: 'drive'}))
    : courtStart;
  const origin = picked ?? courtCar ?? carView ?? spawnPoint(plan);
  const spawn = { ...origin, y: sample(origin.x, origin.z, picked?.y).height };
  function pedestrianStart(params:URLSearchParams) {
    const start = courtyardStart(courtRoutes, params);
    if (start?.walking) return { ...start, y: sample(start.x, start.z).height };
    const walkView = params.get('yardView');
    if (views && walkView === 'estateWalk' && opening && nearCourt) {
      const cover = plan.estateItems.find(v => v.blockId === nearCourt.blockId && v.kind === 'pergola-seat');
      const other = nearCourt.passages.find(p => p.parcelId === opening.parcelId && p.kind === 'service');
      const play = plan.yards.find(y => y.blockId === nearCourt.blockId && y.kind === 'play');
      let p = opening.b, target = play ? planCenter(play.poly) : opening.a;
      if (cover && other) {
        const onWalk = projectPoint(cover.at,opening.b,other.b), length = planDistance(opening.b,other.b);
        const t = Math.max(0,planDistance(opening.b,onWalk)-8.5)/length;
        const candidate = {x:opening.b.x+(other.b.x-opening.b.x)*t,z:opening.b.z+(other.b.z-opening.b.z)*t};
        if (!blocked(candidate,0.4)) { p = candidate; target = cover.at; }
      }
      return {...p,y:sample(p.x,p.z).height,yaw:Math.atan2(target.z-p.z,target.x-p.x)};
    }
    if (views && !params.has('place') && !params.has('building') && (walkView === 'walk' || walkView === 'play' || walkView === 'court' || walkView === 'alley' || walkView === 'playGate')) {
      const view = walkView === 'walk' ? views.walkEntries[Number(params.get('door'))] ?? views.walk : views[walkView];
      return { ...view, y: sample(view.x, view.z).height };
    }
  const place = findPlace(params.get('place'));
  const house = plan.buildings.find((b) => b.id === (place ? place.buildingId : params.get('building')));
  const entry = house?.entrances[place?.doorIndex ?? (Number(params.get('door')) || 0)] ?? house?.entrances[0];
  return entry
    ? (() => {
        const x = entry.at.x + entry.outward.x * 1.35,
          z = entry.at.z + entry.outward.z * 1.35;
        const sign = params.get('look') === 'out' ? 1 : -1;
        return { x, z, y: sample(x, z).height, yaw: Math.atan2(sign * entry.outward.z, sign * entry.outward.x) };
      })()
    : place ? (() => {
        const link=plan.links[place.linkIndex], yaw=Math.atan2(place.facing.z,place.facing.x);
        const candidates=[place.approach??place.at, place.at, ...(link ? [.25,.5,.75].map(t=>mix(link.a,link.b,t)).sort((a,b)=>dist(a,place.at)-dist(b,place.at)) : [])];
        const p=candidates.find(p=>!blocked(p,.36,place.level));
        return p ? {...p,y:sample(p.x,p.z,place.level).height,yaw} : undefined;
      })() : undefined;
  }
  const walkSpawn = pedestrianStart(params);
  const shops = new Map(plan.venues.map(v => [v.id,v]));
  type Door = { b: District['buildings'][number]; index: number; venue?: District['venues'][number] };
  const doorCells = new Map<string, Door[]>();
  for (const b of plan.buildings) for (const [index, e] of b.entrances.entries()) {
    const venue = shops.get(b.id+'/shop/'+index);
    if (!venue && (b.kind !== 'house' || e.kind !== 'stairwell')) continue;
    const key = Math.floor(e.at.x/8)+','+Math.floor(e.at.z/8);
    const cell = doorCells.get(key) ?? [];
    cell.push({b,index,venue}); doorCells.set(key,cell);
  }
  function nearestDoor(p: P) {
    let best: Door | undefined, nearest = 3;
    for (let x=Math.floor((p.x-3)/8); x<=Math.floor((p.x+3)/8); x++)
      for (let z=Math.floor((p.z-3)/8); z<=Math.floor((p.z+3)/8); z++)
        for (const door of doorCells.get(x+','+z) ?? []) {
          const e = door.b.entrances[door.index], d=dist(e.at,p);
          if (d>=nearest || (p.x-e.at.x)*e.outward.x+(p.z-e.at.z)*e.outward.z < -.15) continue;
          nearest=d; best=door;
        }
    if (!best) return;
    if (best.venue) return {kind:'shop' as const,venue:best.venue};
    const home=interiorTarget(best.b,best.index,plan.seed,plan.venues);
    if (home) return {kind:'home' as const,...home};
  }
  return {
    plan,
    group,
    surface: native.finish(),
    grassCover: extraCover.finish(),
    grassGrowsAt: plan.fringe ? fringeGrass(plan.site, plan.shore) : undefined,
    plantings,
    lights,
    night,
    setNightFacades: (on: boolean) => buildings.userData.setNight(on),
    spawn,
    walkSpawn,
    pedestrianStart,
    sample,
    singlePlane: roads.singlePlane,
    blocked,
    solid,
    solidAt,
    nearestDoor,
    updateSignals: signals.update,
  };
}
