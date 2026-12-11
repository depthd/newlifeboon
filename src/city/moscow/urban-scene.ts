import { apronDepth, drivewayAprons, drivewayBackRun, drivewayRise } from './driveway-aprons.ts';
import { drawCourtFloor } from './court-floor-scene.ts';
import * as THREE from 'three';
import { polygon, subtract } from '../../surface/clip.ts';
import type { Material } from '../../surface/index.ts';
import type { District } from './district.ts';
import { cross, inside, dist, fits, mix, project, rect, segmentDistance, sidewalkWidth, type P } from './geometry.ts';
import { carriagewayGrades } from './carriageway-grade.ts';
import { elevation, groundFacets, TERRAIN_STEP } from './terrain.ts';
import { Instances, Surfaces } from './scene-geometry.ts';
import { fencePanels, sportsFenceMesh } from './sports-fences.ts';
import { drawSign, priorityPlate } from './sign-face.ts';
import { humpFaces, humpHeight, humpLength } from './traffic-calming.ts';
import { parkingPavementRise } from './courtyard.ts';
import type { Link } from './access.ts';
import { courtDriveWidth, driveCorners, type Curb } from './street-surface.ts';
import { oldPlaySurface } from './yard-renewal.ts';
import { plantedGround } from './planted-ground.ts';
import { footWidth, sidewalkJoins } from './sidewalk-joins.ts';
import { frontGardenGround, joinedStrips, residentialCourtGround } from './residential-court-ground.ts';
import { courtTriangles } from './court-triangles.ts';
import { surveyedGround, mintiesPorch } from './survey-ground.ts';
import { sourcePoint, surveyPavingAt } from './survey-paving.ts';

export function entranceLandings(plan: District) {
  const landings = new Map<number, { poly: P[]; bearing: number; width: number }>();
  const neighbours = plan.blocks.map(() => [] as District['buildings']);
  for (const b of plan.buildings) neighbours[b.blockId].push(b);
  for (const b of plan.buildings) {
    if (b.kind !== 'house') continue;
    const width = { historic: 1.82, panel: 2.10, estate: 2.44 }[b.housingType];
    const obstacles = neighbours[b.blockId].filter(other => other !== b).map(other => other.poly);
    for (const entry of b.entrances) {
      const { at, linkIndex, edgeIndex, outward: n } = entry;
      if (entry.kind !== 'stairwell' || linkIndex === null || edgeIndex < 0) continue;
      const link = plan.links[linkIndex];
      if (link.kind !== 'foot') continue;
      const [door, end] = dist(at, link.a) < dist(at, link.b) ? [link.a, link.b] : [link.b, link.a];
      const length = dist(door, end);
      if (dist(at, door) > 0.005 || length < 0.70 || length > 1.23 ||
        (end.x - door.x) * n.x + (end.z - door.z) * n.z < 0.99 * length) continue;
      const half = Math.min(width / 2, dist(at, b.poly[edgeIndex]) - 0.03,
        dist(at, b.poly[(edgeIndex + 1) % b.poly.length]) - 0.03);
      if (half <= footWidth / 2) continue;
      const side = (p: P, d: number) => ({ x: p.x + n.z * d, z: p.z - n.x * d });
      // The short approach flares at the door, then meets the original path
      // at its existing width and grade. No kerb is added to the walking line.
      const turn = mix(door, end, 0.45);
      const poly = [side(door, -half), side(turn, -half), side(end, -footWidth / 2),
        side(end, footWidth / 2), side(turn, half), side(door, half)];
      if (fits(poly, plan.blocks[b.blockId].poly, obstacles, 0.02))
        landings.set(linkIndex, { poly, bearing: Math.atan2(n.z, n.x), width: half * 2 });
    }
  }
  return landings;
}

export function urbanGround(plan: District, surfaces: Surfaces) {
  const base = (p: P) => elevation(plan.site, p.x, p.z);
  const residential = new Set(plan.residentialCourts.map(court => court.blockId));
  const managed = new Set(plan.courtFloors.map(f=>f.blockId));
  const mapped = new Map(plan.sourcePlacements.map(s => [s.blockId, s]));
  const openings = plan.blocks.map(b => drivewayAprons(
    managed.has(b.id) || residential.has(b.id) || mapped.has(b.id) || (plan.kirov && b.id===4)
      ? plan.ramps.filter(r => r.blockId === b.id) : [],
    mapped.has(b.id),
  ));
  const surface = (offset: number) => (p: P) => base(p) + offset;
  const grades = carriagewayGrades(plan, base);
  // Clip pavements to the survey planes. A long chord can bury the pavement
  // on a crest or leave a raised edge across a hollow.
  function gradedPolygon(poly: P[], rise: number | ((p: P) => number), color: string, material?: Material, bearing = 0, streetId?: number) {
    const grade = streetId === undefined ? undefined : grades.get(streetId);
    const datum = grade?.height ?? base;
    const height = typeof rise === 'number' ? (p: P) => datum(p) + rise : (p: P) => datum(p) + rise(p);
    for (const cell of (grade?.facets ?? groundFacets)(poly))
      surfaces.polygon(cell, height, color, material, material, bearing);
  }
  function gradedStrip(a: P, b: P, width: number, rise: number | ((p: P) => number), color: string, material?: Material, streetId?: number) {
    const length = dist(a, b);
    if (length < 0.01) return;
    const nx = (a.z - b.z) * width / (2 * length), nz = (b.x - a.x) * width / (2 * length);
    const poly = [{ x: a.x + nx, z: a.z + nz }, { x: b.x + nx, z: b.z + nz },
      { x: b.x - nx, z: b.z - nz }, { x: a.x - nx, z: a.z - nz }];
    gradedPolygon(poly, rise, color, material, Math.atan2(b.z - a.z, b.x - a.x), streetId);
  }
  // Surrounding open land gives the finite playable district a visible horizon.
  const extent = plan.bounds,
    pad = 3900,
    ground = -5.4;
  const surround = (x0: number, z0: number, x1: number, z1: number) =>
    surfaces.polygon(
      [
        { x: x0, z: z0 },
        { x: x1, z: z0 },
        { x: x1, z: z1 },
        { x: x0, z: z1 },
      ],
      () => ground,
      '#818b78',
    );
  surround(extent.minX - pad, extent.minZ - pad, extent.maxX + pad, extent.minZ);
  surround(extent.minX - pad, extent.maxZ, extent.maxX + pad, extent.maxZ + pad);
  surround(extent.minX - pad, extent.minZ, extent.minX, extent.maxZ);
  surround(extent.maxX, extent.minZ, extent.maxX + pad, extent.maxZ);
  if (plan.shore)
    for (const edge of [extent.minX, extent.maxX]) {
      const water = plan.shore.water.points
        .filter((p) => Math.abs(p.x - edge) < 0.01)
        .sort((a, b) => a.z - b.z);
      if (water.length < 2) continue;
      const a = water[0],
        b = water[water.length - 1],
        toward = edge === extent.minX ? -pad : pad;
      surfaces.polygon([a, { ...a, x: edge + toward }, { ...b, x: edge + toward }, b], () => a.y, '#728f94');
    }
  const t = TERRAIN_STEP;
  const left = plan.fringe ? 0 : -t,
    right = plan.fringe ? plan.width - 1 : plan.width + t,
    top = plan.fringe ? plan.height - 1 : plan.height + t;
  for (let ix = left; ix <= right; ix += t)
    for (let iz = 0; iz <= top; iz += t) {
      const shade = ['#879176', '#8b9478', '#889478', '#899475'][
        Math.abs((((ix / t) * 97) ^ ((iz / t) * 17)) % 4)
      ];
      // Join the new surveyed ground at the boundary, with no overlapping
      // apron from a full last city cell.
      if (plan.fringe && (ix + t > plan.width || iz + t > plan.height)) {
        const x = Math.min(ix + t, plan.width), z = Math.min(iz + t, plan.height);
        for (const cell of groundFacets([{ x: ix, z: iz }, { x, z: iz }, { x, z }, { x: ix, z }]))
          surfaces.polygon(cell, surface(-0.05), shade, 'grass');
        continue;
      }
      const points = [
        [ix, iz],
        [ix + t, iz],
        [ix + t, iz + t],
        [ix, iz + t],
      ].map(([x, z]) => ({ x, z, y: base({ x, z }) - 0.05 }));
      surfaces.triangle(points[0], points[1], points[2], shade, 'grass');
      surfaces.triangle(points[0], points[2], points[3], shade, 'grass');
    }
  const meetSidewalk = sidewalkJoins(plan, (poly, rise, tint, bearing) =>
    gradedPolygon(poly, rise, tint, 'sidewalk', bearing));
  for (const floor of plan.courtFloors) drawCourtFloor(plan,floor,surfaces,base,meetSidewalk,openings[floor.blockId]);
  for (const court of plan.residentialCourts)
    residentialCourtGround(plan,court.blockId,court.buildingId,surfaces,base);
  for (const placement of mapped.values())
    surveyedGround(placement, plan.links.filter(l => l.blockId === placement.blockId), surfaces, base, openings[placement.blockId]);
  // Cut out planted ground before drawing any paving. The native grass mask and
  // tyre/foot sampler receive the same triangulated surface as the renderer.
  for (const [blockId, plots] of plan.pavedPlots.entries()) for (const plot of plots) {
    if (managed.has(blockId) || residential.has(blockId)) continue;
    const rings = [plot.outline, ...plot.holes];
    const vertices = rings.flat();
    const [outline, ...holes] = rings.map(ring => ring.map(p => new THREE.Vector2(p.x,p.z)));
    const paving = plot.material === 'sidewalk';
    const grade = plot.grade;
    const plotHeight = grade
      ? (p:P) => base(p)+grade.y0+(grade.y1-grade.y0)*(p.x-grade.x0)/(grade.x1-grade.x0)
      : surface(paving ? 0.020 : 0.044);
    for (const face of THREE.ShapeUtils.triangulateShape(outline, holes)) {
      const corners = face.map(i => vertices[i]);
      if (paving) meetSidewalk(corners, blockId, 0.020, '#aba79d', plot.bearing);
      const cells = groundFacets(corners);
      for (const cell of cells) surfaces.polygon(cell, plotHeight,
        paving ? '#aba79d' : '#777975', plot.material, plot.material, plot.bearing);
    }
  }
  for (const house of plan.buildings) {
    if (managed.has(house.blockId) || mapped.has(house.blockId)) continue;
    for (let i = 0; i < house.poly.length; i++)
      gradedStrip(house.poly[i], house.poly[(i + 1) % house.poly.length], 1.35, 0.015, '#777a6e', 'sidewalk');
  }
  for (const [blockId,frontage] of plan.frontages.entries()) {
    for (const bed of frontage.gardens) {
      if (bed.poly.length === 4 && plan.residentialCourts.some(court => court.blockId === blockId && court.buildingId === bed.building)) {
        frontGardenGround(bed,base,surfaces);
        continue;
      }
      if(managed.has(blockId))continue;
      for (const cell of groundFacets(bed.poly))
        surfaces.polygon(cell, surface(-0.025), '#75634d', undefined, 'sidewalk');
      if (bed.fabric === 'estate') bed.poly.forEach((v, i) =>
        surfaces.ribbon(v, bed.poly[(i + 1) % bed.poly.length], 0.095, surface(0.024), '#8e8978', undefined, 2, 'sidewalk'));
    }
  }
  for (const [id, s] of plan.streets.entries()) {
    const grade = grades.get(id), shoulder = s.width > 20 ? 3.2 : 2.4;
    if (grade) {
      // Outside apron only. Asphalt under the carriageway would hide the cut.
      for (const side of [-1, 1]) {
        const offset = side * (grade.half + shoulder / 2);
        gradedStrip(grade.at(0, offset), grade.at(grade.length, offset), shoulder, 0.012, '#777970', 'asphalt');
      }
    } else gradedStrip(s.a, s.b, s.width + 2 * shoulder, 0.012, '#777970', 'asphalt');
    gradedStrip(s.a, s.b, s.width, 0.048, '#626666', 'asphalt', id);
  }
  // Coordinates use distance along the curb and distance into the block.
  // Clip each band to the surveyed triangles before lifting the pavement.
  for (const margin of plan.kirov?.soilMargins ?? []) {
    const outline = margin.map(p => new THREE.Vector2(p.x,p.z));
    for (const face of THREE.ShapeUtils.triangulateShape(outline, [])) {
      for (const cell of groundFacets(face.map(i => margin[i]))) {
        const points = cell.map(p => ({...p,y:base(p)+0.018,tint:'#6c6850'}));
        for(let i=2;i<points.length;i++)
          surfaces.earth(points[0],points[i-1],points[i]);
      }
    }
  }
  for (const bank of plan.kirov?.banks ?? []) plantedGround(bank, base, surfaces);
  const cutouts = plan.kirov?.flares ?? [];
  function pavingBand(a: P, b: P, lo: number, hi: number, material: Material,
    height: (depth: number, along: number) => number, tint: string, blockId?: number, cutFlares = false) {
    const length = dist(a, b);
    if (length < 0.001 || hi - lo < 0.001) return;
    const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
    const at = (p: P, n: number) => ({ x: p.x - uz * n, z: p.z + ux * n });
    const ring = [at(a, lo), at(b, lo), at(b, hi), at(a, hi)];
    const bearing = Math.atan2(uz, ux);
    const intersects = (p:P[]) => Math.max(...p.map(v=>v.x)) >= Math.min(...ring.map(v=>v.x))
      && Math.min(...p.map(v=>v.x)) <= Math.max(...ring.map(v=>v.x))
      && Math.max(...p.map(v=>v.z)) >= Math.min(...ring.map(v=>v.z))
      && Math.min(...p.map(v=>v.z)) <= Math.max(...ring.map(v=>v.z));
    const cuts = cutFlares ? cutouts.filter(intersects) : [];
    const strips = cuts.length ? subtract(polygon([ring]),polygon(cuts)) : [ring];
    const joins = blockId === undefined ? undefined : openings[blockId];
    const front = { a, b };
    const clear = joins ? strips.flatMap(p => joins.cut(p, true, front)) : strips;
    for (const strip of clear) for (const cell of groundFacets(strip)) surfaces.polygon(cell, p => {
      const dx = p.x - a.x, dz = p.z - a.z;
      const native = 0.048 + height(ux * dz - uz * dx, (ux * dx + uz * dz) / length);
      return base(p) + (joins ? joins.level(p, native, front) : native);
    }, tint, material, material, bearing);
  }
  function walkStrip(c: Curb) {
    const { a, b, sidewalkWidthM: full } = c;
    const top = (depth: number, t: number) => {
      const k = Math.min(1, Math.max(0, depth / c.transitionM));
      const lip = (1 - t) * c.startHeightM + t * c.endHeightM;
      const back = (1 - t) * c.startBackHeightM + t * c.endBackHeightM;
      return lip + k * (back - lip);
    };
    const band = (lo: number, hi: number, material: Material) =>
      pavingBand(a, b, lo, hi, material, top, '#949584', c.blockId, c.blockId === 4);
    // Exposed face, eased arris and top of the same stone. The tyre sampler
    // receives these faces too, including the disappearing lip at a dropped curb.
    pavingBand(a, b, 0, 0.018, 'curb', (n,t) => top(n,t) * 0.88 * n / 0.018, '#97978c', c.blockId, c.blockId === 4);
    pavingBand(a, b, 0.018, 0.04, 'curb', (n,t) => top(n,t) * (0.88 + 0.12 * (n - 0.018) / 0.022), '#a5a598', c.blockId, c.blockId === 4);
    band(0.04, 0.16, 'curb');
    if (plan.blocks[c.blockId].fabric !== 'center' && full >= 3 &&
      c.startHeightM > 0.12 && c.endHeightM > 0.12 && dist(a, b) >= 6) {
      band(0.16, 1.07, 'grass');
      band(1.07, 1.17, 'curb');
      band(1.17, full, 'sidewalk');
    } else {
      band(0.16, c.transitionM, 'sidewalk');
      band(c.transitionM, full, 'sidewalk');
    }
  }
  for (const flare of plan.kirov?.flares ?? [])
    gradedPolygon(flare, .049, '#81817a', 'asphalt');
  for (const edge of plan.kirov?.edges ?? []) {
    const half = .085, bevel = .025;
    const top = (t:number) => edge.height + ((edge.endHeight ?? edge.height)-edge.height)*t-.048;
    pavingBand(edge.a, edge.b, -half, bevel-half, 'curb', (d,t) => top(t)*(d+half)/bevel, '#9a968b');
    pavingBand(edge.a, edge.b, bevel-half, half-bevel, 'curb', (_,t) => top(t), '#b7b2a7');
    pavingBand(edge.a, edge.b, half-bevel, half, 'curb', (d,t) => top(t)*(half-d)/bevel, '#9a968b');
  }
  const drives = new Map<number, Link[]>();
  for (const l of plan.links) if (l.kind === 'drive') {
    if (!drives.has(l.blockId)) drives.set(l.blockId, []);
    drives.get(l.blockId)!.push(l);
  }
  function footpath(l: Link & { blockId: number }, local: Link[], landing?: { poly: P[]; bearing: number }) {
    const material = l.finish ?? 'sidewalk';
    const width = l.widthM ?? footWidth;
    const near = local.filter(s => segmentDistance(l.a, l.b, s.a, s.b) < 4.7);
    const length = dist(l.a, l.b);
    if (length < 0.01) return;
    const bearing = landing?.bearing ?? Math.atan2(l.b.z - l.a.z, l.b.x - l.a.x);
    if (!near.length) {
      meetSidewalk(landing?.poly ?? l, l.blockId, 0.105, '#b2aa95', bearing);
      if (landing) gradedPolygon(landing.poly, 0.105, '#b2aa95', material, landing.bearing);
      else gradedStrip(l.a, l.b, width, 0.105, '#b2aa95', material);
      return;
    }
    const height = (p: P) => {
      const d = Math.min(...near.map(s => dist(p, project(p, s.a, s.b))));
      // Allow for the width of the pedestrian path. Its surface crosses the
      // drive flush and returns to the ordinary footpath level outside the throat.
      return 0.051 + 0.054 * Math.min(1, Math.max(0, (d - 3.2) / 1.5));
    };
    // A pedestrian shares the asphalt between the drop-off and the kerb.
    // End the raised paving at the carriageway, even where an old walk and
    // the new entrance approach follow the same centreline.
    const footprint=landing?.poly ?? rect(mix(l.a,l.b,0.5),bearing,length,width);
    const verge=subtract(polygon([footprint]),joinedStrips(near,courtDriveWidth,0,true));
    courtTriangles(verge,tri=>{
      meetSidewalk(tri,l.blockId,0.051,'#b2aa95',bearing);
      gradedPolygon(tri,height,'#b2aa95',material,bearing);
    });
  }
  const landings = entranceLandings(plan);
  for (const [i, l] of plan.links.entries()) {
    if ('shorePathId' in l || managed.has(l.blockId) || residential.has(l.blockId)) continue; // waterfrontScene draws these at their surveyed height.
    const placement = mapped.get(l.blockId);
    if (placement) {
      if (l.kind !== 'drive' && l.kind !== 'foot') continue;
      const drive = l.kind === 'drive', width = l.widthM ?? (drive ? courtDriveWidth : footWidth);
      const tint = drive ? '#787872' : '#97927d', material = drive ? 'asphalt' : 'sidewalk';
      // The centre of a mapped route stays connected through sub-metre survey gaps.
      // All municipal finishes are above this backing, including paved crossings.
      const surveyStrip = (a: P, b: P, span: number, h: number) => {
        const length = dist(a, b), bearing = Math.atan2(b.z-a.z, b.x-a.x);
        if (length < 0.01) return;
        const joins = openings[l.blockId];
        for (const part of joins.cut(rect(mix(a, b, 0.5), bearing, length, span), true))
          gradedPolygon(part, p => joins.level(p, h), tint, material, bearing);
      };
      surveyStrip(l.a, l.b, Math.min(width, drive ? 2.8 : 1.15), .034);
      const count = Math.ceil(dist(l.a, l.b) / .8);
      let first = -1;
      for (let j = 0; j <= count; j++) {
        const sample = mix(l.a, l.b, (j + .5) / count);
        const mid = sourcePoint(placement, sample);
        const missing = j < count && (!inside(sample, placement.clipPolygon) || !surveyPavingAt(mid.x, mid.z, true));
        if (missing && first < 0) first = j;
        if (!missing && first >= 0) {
          const a = mix(l.a, l.b, Math.max(0, first - .5) / count);
          const b = mix(l.a, l.b, Math.min(count, j + .5) / count);
          surveyStrip(a, b, width, drive ? .045 : .039);
          first = -1;
        }
      }
      continue;
    }
    if (l.kind === 'drive') gradedStrip(l.a, l.b, l.widthM ?? courtDriveWidth, 0.048, '#81817a', 'asphalt');
    if (l.kind === 'foot') footpath(l, drives.get(l.blockId) ?? [], landings.get(i));
  }
  for (const corner of driveCorners(plan.links.filter(l => !managed.has(l.blockId) && !residential.has(l.blockId) && !mapped.has(l.blockId)))) for (const cell of groundFacets(corner))
    surfaces.polygon(cell, surface(0.048), '#81817a', 'asphalt');
  for (const l of plan.curbs) {
    walkStrip(l);
    const d = dist(l.a, l.b);
    if (d >= 18 && l.startHeightM > 0.1 && l.endHeightM > 0.1) {
      const alongX = (l.b.x - l.a.x) / d, alongZ = (l.b.z - l.a.z) / d;
      const at = (u: number, v: number) => ({ x: l.a.x + alongX * u - alongZ * v, z: l.a.z + alongZ * u + alongX * v });
      const lowAtStart = base(l.a) <= base(l.b);
      for (let fromLow = 4; fromLow < d - 1; fromLow += 43) {
        const u = lowAtStart ? fromLow : d - fromLow;
        // A monolithic hump drains down its tapered ends. Keep the inlet outside its footprint.
        if (plan.humps.some(h => dist(project(h.at, l.a, l.b), at(u,0)) < humpLength / 2 + 0.5 &&
          dist(h.at, at(u,0)) < h.width / 2 + 2)) continue;
        const panel = (u0: number, u1: number, v0: number, v1: number, h: number, tone: string) => {
          const points = [at(u0,v0), at(u1,v0), at(u1,v1), at(u0,v1)].map(p => {
            const y = base(p), road = surfaces.sample(p.x, p.z, y);
            return { ...p, y: road.material === 'asphalt' ? road.height + h - 0.048 : y + h };
          });
          surfaces.paint.quad(points[0], points[1], points[2], points[3], tone);
        };
        panel(u-0.38, u+0.38, -0.5, -0.08, 0.057, '#55544f');
        for (let slot = 0; slot < 6; slot++)
          panel(u-0.31+slot*0.11, u-0.26+slot*0.11, -0.44, -0.14, 0.062, '#343634');
      }
    }
  }
  for (const r of plan.ramps) {
    const drive = r.kind === 'drive', material = drive ? 'asphalt' : 'sidewalk';
    const slope = (depth: number) => r.riseM * Math.min(1, depth / r.runM);
    // A flush granite threshold along the road, followed by paving in the
    // direction of the footway. A raised vehicle crossover also needs a way down.
    if (drive && (managed.has(r.blockId) || residential.has(r.blockId) || mapped.has(r.blockId) || (plan.kirov && r.blockId===4))) {
      const back = r.sidewalkWidthM + (r.riseM ? drivewayBackRun : 0);
      const breaks = [0, r.runM, r.sidewalkWidthM, back, apronDepth(r, mapped.has(r.blockId))];
      for (let i = 1; i < breaks.length; i++)
        pavingBand(r.a, r.b, breaks[i - 1], breaks[i], 'asphalt', depth => drivewayRise(r, depth), '#81817a');
      continue;
    }
    pavingBand(r.a, r.b, 0, 0.16, 'curb', n => slope(n) + 0.0015, '#a5a598', r.blockId);
    pavingBand(r.a, r.b, 0.16, r.runM, drive && r.riseM ? 'curb' : material, slope, '#a6a59a', r.blockId);
    pavingBand(r.a, r.b, r.runM, r.sidewalkWidthM, material, () => r.riseM, '#a6a59a', r.blockId);
    if (drive && r.widthM > 0.30) for (const edge of [0, 1]) {
      const a = mix(r.a, r.b, edge ? 1 - 0.14 / r.widthM : 0);
      const b = mix(r.a, r.b, edge ? 1 : 0.14 / r.widthM);
      const flush = (depth: number) => slope(depth) + 0.0015;
      pavingBand(a, b, 0.16, r.runM, 'curb', flush, '#a5a598');
      pavingBand(a, b, r.runM, r.sidewalkWidthM, 'curb', flush, '#a5a598');
    }
    if (drive && r.riseM > 0) {
      const back = r.sidewalkWidthM, run = 1.8;
      pavingBand(r.a, r.b, back, back + run, 'asphalt',
        depth => r.riseM * (1 - (depth - back) / run), '#81817a');
    }
  }
  for (const [blockId, frontage] of plan.frontages.entries()) for (const p of frontage.pavements) {
    if (managed.has(blockId) || residential.has(blockId)) continue;
    const rise = p.kind === 'landing' ? 0.035 : 0.022;
    gradedPolygon(p.poly, rise, '#ada89a', 'sidewalk', p.bearing);
    meetSidewalk(p.poly, blockId, rise, '#ada89a', p.bearing);
  }
  // Street paving and court polygons use different clipping precision. Overlap
  // their rear edges at a door approach, including a sub-centimetre hairline.
  for (const house of plan.buildings) for (const arrival of house.arrivals ?? []) {
    if (!arrival.street) continue;
    const block=plan.blocks[house.blockId];
    for (const [j,u] of block.poly.entries()) {
      const v=block.poly[(j+1)%block.poly.length], w=block.widths[j];
      if(Math.abs(dist(arrival.stop,project(arrival.stop,u,v))-(w-1.6))>0.04) continue;
      const len=dist(u,v), rear=w+sidewalkWidth(w);
      for (let i=1;i<arrival.walk.length;i++) {
        const a=arrival.walk[i-1],b=arrival.walk[i];
        const da=cross(u,v,a)/len-rear, db=cross(u,v,b)/len-rear;
        if(da*db>0 || Math.abs(db-da)<0.001) continue;
        const t=-da/(db-da), pad=0.16/Math.abs(db-da);
        const from=mix(a,b,Math.max(0,t-pad)), to=mix(a,b,Math.min(1,t+pad));
        const rise=(p:P)=>surfaces.sample(p.x,p.z,base(p)).height-base(p);
        const h=Math.max(0.046,Math.min(rise(from),rise(to))-0.001);
        gradedStrip(from,to,1.45,h,'#a49d8a','sidewalk');
      }
    }
  }
  for (const l of plan.medians)
    gradedStrip(l.a, l.b, l.widthM, 0.046 + l.heightM, '#a2a38d', 'curb', l.streetId);
  const calming = new Map(plan.humps.map(h => [h.streetIndex, h]));
  for (const s of plan.laneLines) {
    const d = dist(s.a, s.b), hump = calming.get(s.streetId);
    for (let n = 0; n < d; n += 8) {
      const a = mix(s.a, s.b, n / d), b = mix(s.a, s.b, Math.min(d, n + 2) / d);
      if (hump && dist(hump.at, project(hump.at, a, b)) < humpLength / 2 + 0.1) continue;
      gradedStrip(a, b, s.widthM, 0.057, '#e3e3d6', undefined, s.streetId);
    }
  }
  for (const h of plan.humps) {
    const { faces, paint } = humpFaces(h);
    const top = (p: P) => base(p) + 0.048 + humpHeight(h, p);
    for (const face of faces) for (const cell of groundFacets(face))
      surfaces.polygon(cell, top, '#626666', 'asphalt');
    for (const square of paint) for (const cell of groundFacets(square))
      surfaces.polygon(cell, p => top(p) + 0.003, '#eeeee4');
  }
  for (const m of plan.markings)
    for (const poly of m.polygons) gradedPolygon(poly, 0.068, '#ecebdd', undefined, 0, m.streetIndex);
  for (const lot of plan.parking) {
    if (residential.has(lot.blockId) || mapped.has(lot.blockId)) continue;
    if (!managed.has(lot.blockId) && lot.layout !== 'parallel') {
      gradedPolygon(lot.aisle, parkingPavementRise, '#888981', 'asphalt');
      gradedPolygon(lot.connection.poly, parkingPavementRise, '#888981', 'asphalt');
    }
    for (const space of lot.spaces) {
      if (!managed.has(lot.blockId)) gradedPolygon(space.poly, parkingPavementRise, '#898a83', 'asphalt');
      if (lot.markings === 'none') continue;
      for (let i = 0; i < 4; i++) {
        if (lot.outerCurb && i === 2) continue;
        gradedStrip(space.poly[i], space.poly[(i + 1) % 4], 0.09, parkingPavementRise + 0.004, '#e2ddcb');
      }
    }
    if (lot.outerCurb && !managed.has(lot.blockId)) {
      const { a, b, widthM, riseM } = lot.outerCurb, half = widthM / 2;
      const bevel = 0.035;
      pavingBand(a, b, -half, bevel - half, 'curb', d => riseM * (d + half) / bevel, '#a4a599');
      pavingBand(a, b, bevel - half, half - bevel, 'curb', () => riseM, '#b6b7a9');
      pavingBand(a, b, half - bevel, half, 'curb', d => riseM * (half - d) / bevel, '#a4a599');
    }
  }
  for (const bay of plan.restBays) {
    gradedPolygon(bay.paving, 0.105, '#b7ac98', 'sidewalk');
    for (const cell of groundFacets(bay.bed)) surfaces.polygon(cell, surface(0.075), '#796953', undefined, 'grass');
  }
  const equipped = new Set(plan.equipment.map((item) => item.yardIndex));
  for (const [i, yard] of plan.yards.entries()) {
    // The path level and cover stay the same. In ordinary courts the colored
    // parts belong to equipment bays, with a neutral surface between them.
    if (plan.kirov?.fiveStorey && yard.blockId===4 && yard.kind==='play') {
      const entry=plan.links.find(l=>l.blockId===4 && l.kind==='foot' && inside(l.b,yard.poly));
      oldPlaySurface(yard.poly,entry?.b,plan.equipment.filter(e=>e.yardIndex===i),surfaces,base);
      continue;
    }
    if (managed.has(yard.blockId) && (yard.kind === 'garden' || yard.use)) continue;
    const tint = yard.kind === 'pitch' ? '#648e78' : equipped.has(i) ? '#999c8e' : '#af9476';
    for (const cell of groundFacets(yard.poly)) {
      if (yard.kind === 'garden') surfaces.polygon(cell, surface(0.014), '#789066', 'grass');
      else surfaces.polygon(cell, surface(0.09), tint, undefined, 'sidewalk');
    }
  }
  for (const path of plan.cycling.paths)
    if (path.kind === 'track') {
      surfaces.coloured(() => gradedStrip(path.a, path.b, path.widthM, 0.18, '#9d7161', 'asphalt'));
    }
  for (const placement of mapped.values()) {
    if (!placement.buildingId.endsWith('-osm:w96820258')) continue;
    const house = plan.buildings.find(b => b.id === placement.buildingId);
    const door = house?.entrances[placement.doorIndex];
    if (door) mintiesPorch(door.at,door.outward,surfaces);
  }

}

export function streetLamps(plan: District, props: Instances) {
  const base = (p: P) => elevation(plan.site, p.x, p.z);
  // Lampposts follow the public street; brackets reach out over the nearest lane.
  for (const { x, z, nx, nz, side, height } of plan.streetLights) {
    const h = base({x,z});
    props.add('trunk', { x, y: h + height / 2, z }, { x: 0.17, y: height, z: 0.17 }, '#646c6a');
    props.add(
      'box',
      { x: x - nx * 0.56 * side, y: h + height, z: z - nz * 0.56 * side },
      { x: 1.35, y: 0.075, z: 0.09 },
      '#64706e',
      -Math.atan2(nz, nx),
    );
    props.lamps.push({ x: x - nx * 1.1 * side, z: z - nz * 1.1 * side, y: h + height - 0.1,
      dx: nz, dz: -nx, kind: height > 7 ? 'avenue' : 'street' });
    props.add(
      'box',
      { x: x - nx * 1.1 * side, y: h + height - 0.03, z: z - nz * 1.1 * side },
      { x: 0.66, y: 0.11, z: 0.26 },
      '#d1c9a6',
      -Math.atan2(nz, nx),
    );
  }
}

export function urbanScene(plan: District, surfaces: Surfaces, props: Instances) {
  urbanGround(plan, surfaces);
  const base = (p: P) => elevation(plan.site, p.x, p.z);
  const finishedGround = surfaces.compileSampler();
  const support = (p: P) => finishedGround(p.x, p.z, base(p)).height;
  for (const frontage of plan.frontages) {
    for (const bed of frontage.gardens) {
      if (!bed.rail) continue;
      const residential = plan.residentialCourts.some(court => court.buildingId === bed.building);
      const {a,b} = bed.rail, length = dist(a,b), bays = Math.ceil(length / 1.85);
      const yaw = -Math.atan2(b.z-a.z, b.x-a.x);
      for (let j = 0; j <= bays; j++) {
        const post = mix(a,b,j/bays);
        props.add('box', {...post, y: support(post) + (residential ? 0.323 : 0.245)}, {x: 0.05, y: residential ? 0.65 : 0.49, z: 0.05}, residential ? '#466858' : '#49564e', yaw);
        if (j === bays) break;
        const mid = mix(a,b,(j+0.5)/bays);
        const rise = support(mix(a,b,(j+1)/bays)) - support(post);
        const midHeight = support(post) + rise / 2;
        for (const h of (residential ? [0.14,0.61] : [0.19,0.42])) {
          const rail = props.add('box', {...mid, y: midHeight+h}, {x: length/bays, y: 0.036, z: 0.035}, residential ? '#496c58' : '#53665a', yaw);
          rail.elements[1] = rise;
        }
        if (residential) {
          const offset = (j%2 ? 0.64 : 0.36);
          const point=mix(a,b,(j+offset)/bays);
          props.add('box',{...point,y:support(post)+rise*offset+0.375},{x:0.026,y:0.47,z:0.026},'#496c58',yaw);
          const centre=mix(a,b,(j+0.5)/bays);
          const bar=props.add('box',{...centre,y:midHeight+0.366},{x:length/bays,y:0.027,z:0.027},'#53725f',yaw);
          bar.elements[1]=rise;
        }
      }
    }
  }
  const posts = new Set<string>();
  const sections=new Map(plan.fences.map(f=>[f,fencePanels(f,support)]));
  for (const [f,panels] of sections) {
    const yaw = -Math.atan2(f.b.z - f.a.z, f.b.x - f.a.x);
    for (const {a,b,ay:low,by,postA,postB} of panels) {
      const m = mix(a, b, 0.5), rise = by - low, h = low + rise / 2;
      for (const p of [postA && a,postB && b]) {
        if (!p) continue;
        const key = Math.round(p.x * 100) + '/' + Math.round(p.z * 100) + '/' + f.heightM;
        if (posts.has(key)) continue;
        posts.add(key);
        props.add('box', { ...p, y: support(p) + f.heightM / 2 }, { x: 0.09, y: f.heightM, z: 0.09 }, '#5d675d');
      }
      for (const ratio of [0.2, 0.82])
        props.add(
          'box',
          { ...m, y: h + f.heightM * ratio },
          { x: dist(a, b), y: 0.045, z: 0.04 },
          '#687168',
          yaw,
        ).elements[1] = rise;
      if (f.kind !== 'mesh')
        for (const q of [0.25, 0.5, 0.75]) {
          const p = mix(a, b, q);
          props.add(
            'box',
            { ...p, y: low + q * rise + f.heightM * 0.45 },
            { x: 0.032, y: f.heightM * 0.85, z: 0.032 },
            '#6b766b',
          );
        }
    }
  }
  streetLamps(plan, props);
  type Panel = {
    at: P;
    pole: P;
    code: string;
    supportId: string;
    bottomHeight: number;
    facing: P;
    travel: P;
    plate?: District['signs'][number]['plate'];
  };
  const panels: Panel[] = [...plan.signs];
  for (const [i,at] of (plan.kirov?.signs ?? []).entries())
    panels.push({at,pole:at,code:'5.21',supportId:'kirov-entry-'+i,bottomHeight:1.85,facing:at.facing,travel:{x:-at.facing.x,z:-at.facing.z}});
  for (const s of plan.destinations.signs)
    for (const dir of s.twoSided ? [1, -1] : [1]) {
      const facing = { x: s.facing.x * dir, z: s.facing.z * dir };
      panels.push({
        at: s.at,
        pole: s.at,
        code: s.code,
        supportId: s.targetId,
        bottomHeight: s.heightM,
        travel: { x: -facing.x, z: -facing.z },
        facing,
      });
    }
  for (const [i, s] of plan.cycling.signs.entries()) {
    const travel = { x: Math.cos(s.travelHeadingRad), z: Math.sin(s.travelHeadingRad) };
    panels.push({
      at: s.at,
      pole: s.at,
      code: s.code,
      supportId: 'cycle-' + i,
      bottomHeight: 1.75,
      travel,
      facing: { x: -travel.x, z: -travel.z },
    });
  }
  const group = new THREE.Group(),
    signTypes = new Map<string, Panel[]>();
  for (const s of panels) {
    if (!signTypes.has(s.code)) signTypes.set(s.code, []);
    signTypes.get(s.code)!.push(s);
  }
  const supports = new Set<string>();
  const atlas = signAtlas();
  for (const [code, signs] of signTypes) {
    const tile = atlas.add((ctx) => drawSign(ctx, code, 64, 64, 58));
    signs.forEach((s) => {
      const h = base(s.pole) + s.bottomHeight + 0.35;
      const size = code === '6.4' || code === '5.16' ? 0.7 : 0.82;
      atlas.face(tile, s.at, s.facing, h, size);
      if (!supports.has(s.supportId)) {
        supports.add(s.supportId);
        props.add(
          'trunk',
          { ...s.pole, y: base(s.pole) + (s.bottomHeight + 0.5) / 2 },
          { x: 0.095, y: s.bottomHeight + 0.5, z: 0.095 },
          '#828a88',
        );
      }
      const span = dist(s.pole, s.at);
      if (span > 0.48) {
        const p = mix(s.pole, s.at, 0.5);
        props.add(
          'box',
          { ...p, y: h },
          { x: span, y: 0.17, z: 0.14 },
          '#808883',
          -Math.atan2(s.at.z - s.pole.z, s.at.x - s.pole.x),
        );
      }
    });

  }
  const plates = new Map<string, number>();
  for (const s of plan.signs) {
    if (!s.plate) continue;
    const k = s.plate.arms
      .map((a) => [
        a.main,
        Math.round((a.outward.x * s.travel.x + a.outward.z * s.travel.z) * 20),
        Math.round((-a.outward.x * s.travel.z + a.outward.z * s.travel.x) * 20),
      ])
      .sort()
      .join('/');
    let tile = plates.get(k);
    if (tile === undefined) {
      const arms = s.plate.arms;
      tile = atlas.add(ctx => priorityPlate(ctx, arms, s.travel, 64, 64, 47 * 128 / 96));
      plates.set(k, tile);
    }
    atlas.face(tile, s.at, s.facing, base(s.pole) + s.bottomHeight - 0.32, 0.68);
  }
  group.add(...atlas.build(), sportsFenceMesh(plan.fences,support,sections));
  return group;
}

// All panel faces share a shader. Preserve each original sign drawing and its
// surveyed orientation, including the separately oriented priority plates.
function signAtlas() {
  const size = 128, pad = 2, stride = size + pad * 2, side = 8, capacity = side * side;
  const pages: { canvas: HTMLCanvasElement; positions: number[]; uv: number[]; indices: number[] }[] = [];
  let tiles = 0;
  function add(draw: (ctx: CanvasRenderingContext2D) => void) {
    const tile = tiles++, slot = tile % capacity;
    if (slot === 0) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = side * stride;
      pages.push({ canvas, positions: [], uv: [], indices: [] });
    }
    const ctx = pages[pages.length - 1].canvas.getContext('2d')!;
    ctx.save();
    ctx.translate(slot % side * stride + pad, Math.floor(slot / side) * stride + pad);
    ctx.beginPath(); ctx.rect(0, 0, size, size); ctx.clip();
    draw(ctx);
    ctx.restore();
    return tile;
  }
  function face(tile: number, at: P, facing: P, height: number, width: number) {
    const page = pages[Math.floor(tile / capacity)], slot = tile % capacity;
    const yaw = Math.atan2(facing.x, facing.z);
    const x = at.x + facing.x * 0.045, z = at.z + facing.z * 0.045;
    const rx = Math.cos(yaw) * width / 2, rz = -Math.sin(yaw) * width / 2;
    const bottom = height - width / 2, top = height + width / 2;
    const i = page.positions.length / 3;
    page.positions.push(x-rx, top, z-rz, x+rx, top, z+rz, x-rx, bottom, z-rz, x+rx, bottom, z+rz);
    page.indices.push(i, i+2, i+1, i+2, i+3, i+1);
    const u = (slot % side * stride + pad) / page.canvas.width;
    const v = 1 - (Math.floor(slot / side) * stride + pad) / page.canvas.height;
    const span = size / page.canvas.width;
    page.uv.push(u, v, u+span, v, u, v-span, u+span, v-span);
  }
  function build() {
    return pages.map(({ canvas, positions, uv, indices }) => {
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(indices); geo.computeBoundingSphere();
      return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, alphaTest: 0.5 }));
    });
  }
  return { add, face, build };
}
