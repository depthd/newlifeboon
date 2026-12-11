import { visitorParking } from './visitor-parking.ts';
import { planDoorArrivals } from './door-arrivals.ts';
import { trunkDiameter, type ParkingCourt } from './courtyard.ts';
import { courtPlanting } from './court-planting.ts';
import { planCourtFloor, plantCourtFloor } from './court-floor.ts';
import { addCourtGrounds, completeCourtWalks } from './court-walks.ts';
import { courtProfile } from './court-profile.ts';
import { surveyedTrees } from './minties-trees.ts';
import { isSurveyEquipment, municipalFurniture, type SurveyFurniture } from './minties-furniture.ts';
import { mintiesBlocks, surveyParking, surveyFences } from './minties-block.ts';
import { fitResidentialCourt, finishResidentialCourt, mergeCourtFrontage } from './residential-court.ts';
import { estateRestBays } from './estate-rest.ts';
import { kirovLayout, kirovYard } from './kirov-yard.ts';
import { blockPaving } from './block-paving.ts';
import { placeParkedCars, type ParkedCar } from './parked-cars.ts';
import { obstacleOutlines } from './drive-space.ts';
import { parcelBoundaries } from './parcel-boundaries.ts';
import { trafficCalming } from './traffic-calming.ts';
import { cityFringe } from './fringe.ts';
import { зерно } from '../plan.ts';
import type { Road } from '../../world/road.ts';
import { centerFabric } from './center.ts';
import { microFabric } from './micro.ts';
import { cityStreets, districtStreets } from './streets.ts';
import { addCrossings, blockAccess, connectApproach, anchorSidewalk, UnreachableDoor } from './access.ts';
import {
  center,
  dist,
  mix,
  project,
  rect,
  streetProfile,
  type Street,
  type P,
  type Building,
  type Yard,
} from './geometry.ts';

import { blockCurbs, carriageways, drivewayEntries, junctionLimits, streetLights } from './street-surface.ts';
import { buildingDetails } from './buildings-detail.ts';
import { moscowSite, elevation, type Site, type Landform } from './terrain.ts';
import { landUse, type Fabric } from './land-use.ts';
import { buildJunctionSignals } from './junction-signals.ts';
import { russianTraffic } from './ru-traffic.ts';
import { cycleNetwork } from './cycling.ts';
import { planTransit, connectTransit } from './transit.ts';
import { destinationSigns } from './destination-signs.ts';
import { shorePlanting } from './shore-planting.ts';
import { shoreWalkLinks } from './shore-routing.ts';
import { waterfront } from './waterfront.ts';
import { estateFabric, estatePlay, type EstateBuilding } from './estate.ts';
import { parkAvenues } from './park-avenues.ts';
import { generatePark } from './park.ts';
import { cityPlaces } from './places.ts';
import { assignAddresses } from './addresses.ts';
import { assignRetail, historicRetailChance } from './retail.ts';
import { residentialLandscape } from './residential-landscape.ts';
import { courtyardDetails } from './courtyard.ts';
import { fiveStoreyBlocks, fiveStoreyFabric } from './five-storey-blocks.ts';
import { assignCourtUses, customCourtUse, sharedGardenEnds } from './court-uses.ts';
export type { Fabric } from './land-use.ts';
export type Mode = Fabric | 'city';

function layout(mode: Mode, seed: number, site: Site) {
  const random = зерно(seed);
  if (mode === 'city') return cityStreets(random, site);
  const { blocks, streets } = districtStreets(mode === 'estate' ? 'micro' : mode, random);
  return { width: 1200, height: 900, streets, blocks: blocks.map((b) => ({ ...b, fabric: mode })) };
}
function districtLayout(mode: Mode, seed: number, landscape: Landform = 'auto', signalsEnabled=true, kirov: boolean | 'five-storey' = false) {
  const site = moscowSite(зерно(seed ^ 0x5591), mode === 'city' ? 2100 : 1200, mode === 'city' ? 1600 : 900, landscape);
  const { streets, blocks: initial, width, height } = kirov ? kirovLayout() : layout(mode, seed, site);
  const zones = landUse(initial, site, mode, зерно(seed ^ 0x767f));
  const pilot = kirov ? kirovYard(initial[4], seed, kirov === 'five-storey') : null;
  if (pilot) { zones[4].use = 'residential'; zones[4].fabric = 'micro'; }
  const transitPlan = planTransit(
    zones,
    streets,
    zones.map((b) => b.demand),
    зерно(seed ^ 0x9001),
  );
  const blocks = zones.map((b, i) => {
    const catchment = transitPlan.catchments[i],
      nearStation = (catchment.metroDistanceM ?? Infinity) < 310;
    const redevelopment =
      mode === 'city' && b.fabric === 'micro' && b.use === 'employment' && nearStation && b.grade < 0.045;
    return { ...b, fabric: redevelopment ? ('estate' as const) : b.fabric, nearStation };
  });
  const shore =
    site.kind === 'river-terrace' && mode === 'city'
      ? waterfront(streets, width, height, зерно(seed ^ 0x46b1), {
          ...site,
          jobs: blocks.reduce((sum, b) => sum + b.demand.jobs, 0),
          homes: blocks.reduce((sum, b) => sum + b.demand.homes, 0),
        })
      : null;
  const fringe = mode === 'city' ? cityFringe(site, streets, shore, зерно(seed ^ 0x7d89)) : null;
  let routedShore = shore;
  const returnPoint = fringe?.trail.at(-1);
  if (shore && fringe && returnPoint) {
    const promenade = shore.paths.find(path => path.points.includes(returnPoint));
    if (promenade) {
      const n = promenade.points.indexOf(returnPoint);
      const to = n === 0 ? promenade.from : n === promenade.points.length - 1 ? promenade.to : promenade.id + '/' + n;
      // fringeScene builds this ground-following surface. Only the routing view needs another edge.
      routedShore = { ...shore, paths: [...shore.paths, { id: 'woodland-loop', kind: 'walk', twoWay: true,
        widthM: 2.7, from: 'far-walk-junction', to, points: fringe.trail, finish: 'gravel' }] };
    }
  }
  const bounds = { minX: 0, minZ: 0, maxX: width, maxZ: height };
  if (shore)
    for (const poly of [shore.water, ...shore.banks])
      for (const p of poly.points) {
        bounds.minZ = Math.min(bounds.minZ, p.z);
        bounds.minX = Math.min(bounds.minX, p.x);
        bounds.maxX = Math.max(bounds.maxX, p.x);
      }
  const limits = junctionLimits(streets);
  const gateAllowed = (p: P) =>
    streets.some(
      (s, i) =>
        dist(p, project(p, s.a, s.b)) < 0.001 &&
        dist(p, s.a) > limits[i][0] + 5.5 &&
        dist(p, s.b) > limits[i][1] + 5.5,
    );
  const surveyed = mode === 'city' && !kirov ? mintiesBlocks(blocks, seed, gateAllowed) : new Map<never,never>();
  const olderBlocks = mode === 'city' && !kirov ? fiveStoreyBlocks(blocks, new Set(surveyed.keys()), seed) : new Set<number>();
  const plannedStops = transitPlan.places.map(p => p.at);
  const protectedAccess = blocks.map((block) => {
    if (kirov) return true;
    const districtX = Math.floor(block.location.x / 460);
    const districtZ = Math.floor(block.location.z / 460);
    return (
      block.use !== 'employment' &&
      зерно(seed ^ Math.imul(districtX + 1, 0x863b) ^ Math.imul(districtZ + 1, 0xa051))() < 0.74
    );
  });
  type CityBlock=(typeof blocks)[number];
  function makeParcel(block:CityBlock, attempt=0) {
    const mapped = surveyed.get(block.id);
    if (mapped) return { buildings: mapped.buildings, yards: mapped.yards };
    if (pilot && block.id === 4) return {buildings:pilot.buildings,yards:pilot.yards};
    const random = зерно(seed ^ Math.imul(block.id + 1, 0x45d9f3b) ^ Math.imul(attempt,0x12641ab));
    if (block.use === 'park') return { buildings: [] as Building[], yards: [] as Yard[] };
    if (olderBlocks.has(block.id)) {
      const parcel = fiveStoreyFabric(block,random,seed);
      if (parcel.buildings.length) return parcel;
    }
    if (block.fabric === 'estate' && block.use !== 'education') {
      const estate = estateFabric(block, random, block.housingClass, protectedAccess[block.id]);
      if (estate.buildings.length) return estate;
    }
    return block.fabric === 'center'
      ? centerFabric(block, random, { x: site.ageCenterX, z: site.ageCenterZ },
          at => historicRetailChance(at, block.poly, plannedStops), gateAllowed)
      : microFabric(
          block,
          random,
          block.use === 'education' ? 'campus' : block.use === 'employment' ? 'market' : 'residential',
        );
  }
  const parcels = blocks.map(block=>makeParcel(block));
  function prepareGarden(block:CityBlock) {
    if (block.fabric === 'center' && block.use !== 'park' && !surveyed.has(block.id) && !kirov)
      sharedGardenEnds(parcels[block.id].yards, parcels[block.id].buildings);
  }
  blocks.forEach(prepareGarden);
  // Cluster access policies by neighbourhood. A protected estate must use the
  // gaps reserved by its footprint designer instead of a generic gate-to-gate drive.
  function estatePassages(i:number) {
    const parcel=parcels[i];
    if (protectedAccess[i] && 'passages' in parcel && Array.isArray(parcel.passages))
      return (parcel as ReturnType<typeof estateFabric>).passages;
  }
  const protectedPassages=blocks.map((_,i)=>estatePassages(i));
  function fitCourt(block:CityBlock,i:number) {
    if (surveyed.has(i) || kirov || mode !== 'city' || block.fabric !== 'micro' || block.use !== 'residential') return null;
    const parcel = parcels[i];
    return fitResidentialCourt(block, parcel.buildings, parcel.yards, seed, gateAllowed);
  }
  const residentialCourts=blocks.map(fitCourt);
  function initialAccess(block:CityBlock,i:number) {
    const mapped = surveyed.get(i);
    if (mapped) return mapped.links;
    if (pilot && i === 4) return pilot.links;
    const parcel = parcels[i], court = residentialCourts[i];
    const allowed = block.use === 'park' ? () => false : gateAllowed;
    if (court) {
      try {
        const links = blockAccess(block, parcel.buildings, court.remainingYards, true, allowed, undefined, court);
        parcel.yards = court.remainingYards;
        return links;
      } catch (error) {
        // A rare narrow passage can become the only way to an unrelated door.
        // Keep the original parcel and its access if the new pockets close it.
        if (!(error instanceof UnreachableDoor)) throw error;
        residentialCourts[i] = null;
      }
    }
    return blockAccess(block, parcel.buildings, parcel.yards, block.fabric !== 'center', allowed, protectedPassages[i]);
  }
  const access=blocks.map(initialAccess);
  const visitorLots = new Map<number, ParkingCourt[]>();
  const measuredTrees = new Map([...surveyed].map(([i,s])=>[i,surveyedTrees(s.meta)]));
  const measuredFurniture = new Map([...surveyed].map(([i,s])=>
    [i,municipalFurniture(s.meta,access[i],parcels[i].buildings,parcels[i].yards)]));
  function serveParcel(i:number,block:CityBlock) {
    const parcel=parcels[i];
    if (protectedPassages[i]) {
      const lots=visitorParking(block, parcel.buildings, parcel.yards, access[i], gateAllowed, plannedStops);
      visitorLots.set(i,lots);
      const estate=parcel as ReturnType<typeof estateFabric>;
      planDoorArrivals(block,parcel.buildings,parcel.yards,access[i],gateAllowed,estate.protectedParcels,
        lots.flatMap(l=>l.spaces.map(s=>s.poly)));
    } else {
      const bays=residentialCourts[i]?.bays ?? (pilot && i===4 ? pilot.lots : []);
      const fixed=bays.flatMap(l=>l.spaces.map(s=>s.poly));
      for (const seat of residentialCourts[i]?.frontage.seats ?? []) fixed.push(...seat.footprints);
      for (const item of measuredFurniture.get(i) ?? [])
        if (item.kind !== 'jumper') fixed.push(rect(item.at,item.angle,item.length,item.width));
      const authored=pilot && i===4 ? pilot : undefined;
      if(authored) {
        fixed.push(...authored.seats.flatMap(s=>s.footprints),...authored.planters.map(p=>rect(p,0,1.22,1.04)));
        fixed.push(...authored.rails.map(s=>[s.a,s.b]));
        for(const bed of authored.banks) {
          const w=bed.alongZ ? bed.width : bed.length, d=bed.alongZ ? bed.length : bed.width;
          fixed.push(rect({x:bed.corner.x+w/2,z:bed.corner.z+d/2},0,w,d));
        }
      }
      const stems=(measuredTrees.get(i) ?? authored?.trees ?? []).map(t=>rect(t.at,0,trunkDiameter(t),trunkDiameter(t)));
      const driveways='driveways' in parcel ? (parcel as ReturnType<typeof centerFabric>).driveways : [];
      planDoorArrivals(block,parcel.buildings,parcel.yards,access[i],gateAllowed,[],fixed,stems,driveways);
    }
  }
  for (const [i, block] of blocks.entries()) {
    if (block.use === 'park') continue;
    for (let attempt=0;;attempt++) {
      try {
        if (attempt) {
          // Replan only this procedural parcel with the same fabric and access
          // policy. Other addresses, recorded geometry and seed streams are stable.
          parcels[i]=makeParcel(block,attempt);
          prepareGarden(block);
          protectedPassages[i]=estatePassages(i);
          residentialCourts[i]=fitCourt(block,i);
          access[i]=initialAccess(block,i);
          visitorLots.delete(i);
        }
        serveParcel(i,block);
        break;
      } catch(error) {
        if(!(error instanceof UnreachableDoor) || surveyed.has(i) || (pilot && i===4) || attempt>=7) throw error;
      }
    }
    if (surveyed.has(i) || (pilot && i === 4)) continue;
    const profile = courtProfile(block.fabric, block.use);
    completeCourtWalks(
      block,
      parcels[i].buildings,
      parcels[i].yards,
      access[i],
      profile,
      seed + i,
      residentialCourts[i]?.footprint,
    );
    addCourtGrounds(block, parcels[i].buildings, parcels[i].yards, access[i], profile);
    assignCourtUses(
      parcels[i].yards,
      parcels[i].buildings,
      access[i],
      profile,
      seed + i,
      residentialCourts[i]?.meta.play,
    );
    for (const lot of visitorLots.get(i) ?? []) {
        const anchor=lot.connection.at;
        const index=access[i].findIndex(l=>l.kind==='drive' && dist(anchor,project(anchor,l.a,l.b))<0.002);
        if(index>=0) lot.connection.driveIndex=index;
    }
  }
  const crossings = addCrossings(blocks, streets, access, limits);
  const parks = blocks.flatMap((b, i) => {
    if (b.use !== 'park') return [];
    const park = generatePark(b, [...access[i], ...crossings], зерно(seed ^ Math.imul(i + 1, 0x7623)));
    for (const entry of park.entries) anchorSidewalk(entry, access[i]);
    access[i].push(...park.paths);
    return [{ ...park, blockId: i }];
  });
  const nearWater = (shore?.crossings ?? []).filter((c) => c.roadId.startsWith('city:'));
  const waterfrontCrossings = nearWater.map((c) => ({
    a: mix(c.a, c.b, -0.4),
    b: mix(c.a, c.b, 1.4),
    kind: 'crossing' as const,
    source: c.kind === 'bike' ? ('cycle-crossing' as const) : ('waterfront-walk' as const),
    width: c.widthM,
  }));
  const transit = connectTransit(transitPlan, access, crossings, {
    limits,
    ground: (p) => elevation(site, p.x, p.z),
    joiningRoads: shore?.cityJoins,
    extraCrossings: waterfrontCrossings,
  });
  const fabric = blocks.map((b, i) => {
    const details = buildingDetails(
      b,
      parcels[i].buildings,
      parcels[i].yards,
      access[i],
      b.fabric === 'center' ? 'center' : 'micro',
      зерно(seed ^ Math.imul(i + 1, 0x732f5d)),
    );
    const mapped = surveyed.get(i);
    if (mapped) { details.fences = surveyFences(mapped.meta, access[i], parcels[i].yards); details.gates = []; }
    for (const gate of details.gates) if (gate.approach) connectApproach(gate.approach, access[i]);
    return details;
  });
  const courts = blocks.map((b, i) =>
    b.use === 'park'
      ? { trees: [], shrubs: [], equipment: [], parking: [] }
      : courtyardDetails(
          b,
          parcels[i].buildings,
          parcels[i].yards,
          access[i],
          b.fabric,
          зерно(seed ^ Math.imul(i + 1, 0x2119)),
          [...fabric[i].fences, ...fabric[i].gates],
          surveyed.has(i) || (pilot && i === 4) ? undefined : courtProfile(b.fabric,b.use),
          visitorLots.get(i),
        ),
  );
  if (pilot) {
    courts[4].parking = pilot.lots;
    courts[4].trees = pilot.trees;
    courts[4].shrubs = pilot.shrubs;
  }
  const surveyFurniture: SurveyFurniture[] = [];
  for (const [i, mapped] of surveyed) {
    const items = measuredFurniture.get(i)!;
    const equipped = new Set(items.filter(v => isSurveyEquipment(v.kind)).map(v=>v.yardIndex));
    courts[i].equipment = courts[i].equipment.filter(e => !equipped.has(e.yardIndex));
    surveyFurniture.push(...items);
    courts[i].trees = measuredTrees.get(i)!; courts[i].shrubs = [];
    courts[i].parking = surveyParking(mapped.meta, access[i], parcels[i].buildings, courts[i].trees, items, fabric[i].fences);
  }
  for (const [i, court] of residentialCourts.entries()) {
    if (court) finishResidentialCourt(court, courts[i], access[i], parcels[i].buildings);
  }
  let yardCount = 0,
    linkCount = 0;
  const offsets = parcels.map((p, i) => {
    const first = { yard: yardCount, link: linkCount };
    yardCount += p.yards.length;
    linkCount += access[i].length;
    return first;
  });
  const estateItems = blocks.flatMap((b, i) =>
    b.fabric !== 'estate' || surveyed.has(i)
      ? []
      : parcels[i].yards.flatMap((yard, j) => {
          if (customCourtUse(yard.use)) return [];
          const occupied = courts[i].parking.flatMap((l) => [
            l.aisle,
            l.connection.poly,
            ...l.spaces.map((s) => s.poly),
          ]);
          const fit = estatePlay(
            yard,
            access[i],
            b.housingClass,
            зерно(seed ^ Math.imul(i + 1, 0x6513) ^ Math.imul(j + 1, 0x2535)),
            occupied,
          );
          return fit.items.map((item) => ({
            ...item,
            headingRad: item.angle,
            blockId: i,
            yardIndex: j + offsets[i].yard,
          }));
        }),
  );
  const restBays = protectedPassages.flatMap((passages, i) => {
    if (!passages) return [];
    const occupied = estateItems.filter(v => v.blockId === i).map(v => v.clearance);
    const roots = [...courts[i].trees, ...courts[i].shrubs].map(t => t.at);
    const bays = [];
    for (const service of passages.filter(p => p.kind === 'service')) {
      const other = passages.find(p => p.parcelId === service.parcelId && p.kind === 'foot');
      if (!other) continue;
      const a = service.b, b = other.b;
      for (const [k,y] of parcels[i].yards.entries()) {
        if (y.kind !== 'garden') continue;
        const axis = {a,b,kind:'foot' as const,widthM:3.2};
        const spine = access[i].filter(l => l.widthM === 3.2 &&
          dist(l.a,project(l.a,a,b)) < 0.02 && dist(l.b,project(l.b,a,b)) < 0.02);
        if (!spine.length) continue;
        const layouts = estateRestBays(y.poly, axis, access[i], occupied, roots, seed + i + service.parcelId + 1);
        for (const bay of layouts) {
          const [a,b,c,d] = bay.bed;
          const from = mix(a,d,0.5), to = mix(b,c,0.5);
          for (const t of [0.19,0.56,0.84])
            courts[i].shrubs.push({at:mix(from,to,t),heightM:0.54+t*0.23,lilac:t === 0.56});
          const yardIndex = offsets[i].yard + k;
          estateItems.push({...bay.item,headingRad:bay.item.angle,blockId:i,yardIndex});
          bays.push({paving:bay.paving,bed:bay.bed,seat:bay.item.poly,blockId:i});
        }
      }
    }
    return bays;
  });
  const extraOpenings = [
    ...nearWater.map((c) => {
      const streetId = Number(c.roadId.slice(5));
      return { streetId, stationM: dist(streets[streetId].a, mix(c.a, c.b, 0.5)), halfM: c.widthM / 2 + 0.5 };
    }),
    ...(shore?.cityJoins ?? []).map((j) => ({
      streetId: j.streetIndex,
      stationM: dist(streets[j.streetIndex].a, j.at),
      halfM: j.mouthWidthM / 2 + 0.6,
    })),
  ];
  const edges = blocks.map((b, i) => blockCurbs(b, access[i], crossings, waterfrontCrossings));
  const entries = blocks.flatMap((b, i) => drivewayEntries(b, access[i], streets));
  for (const [i, court] of residentialCourts.entries()) {
    if (!court) continue;
    const path = court.meta.drivePath;
    const entriesHere = entries.filter(entry => entry.blockId === i);
    // The node used for splitting the public road is its centreline. The
    // drivable starting point is the near-side lane, clear of median islands.
    for (const index of court.meta.accessType === 'through' ? [0, path.length - 1] : [0]) {
      const p = path[index];
      const closest = entriesHere.reduce<typeof entriesHere[number] | undefined>((best, entry) =>
        !best || dist(entry.at, p) < dist(best.at, p) ? entry : best, undefined);
      if (closest) path[index] = closest.at;
    }
  }
  for (const [i, {meta}] of surveyed) {
    const near = entries.filter(e => e.blockId === i).sort((a,b) => dist(a.at, meta.drivePath[0])-dist(b.at, meta.drivePath[0]))[0];
    if (near) meta.drivePath[0] = near.at;
  }
  const links = [
    ...access.flatMap((links, blockId) => links.map((l) => ({ ...l, blockId }))),
    ...crossings.map((l) => ({ ...l, blockId: -1 })),
  ];
  // Earlier stages split sidewalks at entrances, crossings and gates. Re-index anchors against the final network.
  for (const park of parks)
    for (const anchor of park.anchors) {
      const j = access[park.blockId].findIndex(
        (l) => l.kind === 'sidewalk' && dist(anchor.at, project(anchor.at, l.a, l.b)) < 0.001,
      );
      if (j >= 0) {
        const l = access[park.blockId][j];
        anchor.linkIndex = offsets[park.blockId].link + j;
        anchor.t = dist(l.a, anchor.at) / dist(l.a, l.b);
      }
    }
  const crossingOffset = links.length - crossings.length;
  const traffic = russianTraffic(streets, crossings, links);
  const cycling = cycleNetwork(
    blocks,
    streets,
    parks,
    links,
    shore?.bikeParkAnchor ?? null,
    зерно(seed ^ 0x68bb),
    transit.portals,
  );
  const roads = carriageways(streets, crossings, limits, extraOpenings);
  const curbs = edges.flatMap((b) => b.curbs), ramps = edges.flatMap((b) => b.ramps);
  const control = buildJunctionSignals(streets, traffic, limits, {
    curbs, ramps, medians: roads.medians, trees: courts.flatMap((c) => c.trees),
  }, signalsEnabled);
  const plan = {
    surveyFurniture: surveyFurniture.map(f => ({ ...f, yardIndex: f.yardIndex === null ? null : f.yardIndex + offsets[f.blockId].yard })),
    sourcePlacements: [...surveyed.values()].map(s => s.meta),
    restBays,
    protectedCourts: protectedPassages.flatMap((passages, blockId) => passages ? [{
      blockId, passages, parcels:(parcels[blockId] as ReturnType<typeof estateFabric>).protectedParcels,
    }] : []),
    residentialCourts: residentialCourts.flatMap(court => court ? [court.meta] : []),
    version: 2,
    ...roads,
    curbs,
    ramps,
    streetLights: streetLights(streets, ramps),
    entries,
    fences: fabric.flatMap((f, i) =>
      f.fences.map((v) => ({ ...v, blockId: blocks[i].id, yardIndex: v.yardIndex < 0 ? -1 : v.yardIndex + offsets[i].yard })),
    ),
    gates: fabric.flatMap((f, i) =>
      f.gates.map((v) => ({ ...v, blockId: blocks[i].id, yardIndex: v.yardIndex + offsets[i].yard })),
    ),
    signs: traffic.signs,
    markings: control.markings,
    signalsEnabled,
    signals: control.signals,
    junctions: traffic.junctions.map((j) => {
      const signalId = control.byJunction.get(j.id);
      return { ...j, signalId, control: signalsEnabled && signalId ? 'signal' as const : j.rule };
    }),
    groups: traffic.groups,
    crossings: traffic.crossings.map((c) => {
      const signalId = control.byCrossing.get(c.id);
      return {
        ...c, linkIndex: c.linkIndex + crossingOffset, signalId,
        control: signalsEnabled && signalId ? 'signal' as const : c.rule,
      };
    }),
    trafficIssues: traffic.issues.map((i) => ({
      ...i,
      linkIndex: i.linkIndex === undefined ? undefined : i.linkIndex + crossingOffset,
    })),
    site,
    parks,
    estateItems,
    parkAvenues: parks.map(park => parkAvenues(park, cycling.paths, streets)),
    shore,
    fringe,
    shoreFurniture: shore ? shorePlanting(shore, зерно(seed ^ 0x6749)) : [],
    bounds,
    transit,
    cycling,
    parking: courts.flatMap((c, i) =>
      c.parking.map((l) => ({
        ...l,
        blockId: i,
        connection: { ...l.connection, driveIndex: l.connection.driveIndex + offsets[i].link },
      })),
    ),
    shrubs: courts.flatMap((c, i) => c.shrubs.map(s => ({ ...s, blockId: i }))),
    trees: courts.flatMap((c, i) => c.trees.map((t) => ({ ...t, blockId: i }))),
    equipment: courts.flatMap((c, i) => c.equipment
      .filter(e=>blocks[i].fabric!=='estate'||surveyed.has(i)||customCourtUse(parcels[i].yards[e.yardIndex].use))
      .map(e=>({...e,wornPlay:!!pilot?.fiveStorey&&i===4&&pilot.yards[e.yardIndex].kind==='play',blockId:i,yardIndex:e.yardIndex+offsets[i].yard}))),
    region: 'RU-MOW',
    mode,
    seed,
    width,
    height,
    streets,
    blocks,
    buildings: fabric.flatMap((f, i) =>
      f.buildings.map((b) => {
        const actual = parcels[i].buildings.find((original) => original.id === b.id)!;
        const modern = 'sections' in actual ? (actual as EstateBuilding) : undefined;
        const paired = new Map(modern?.sections.filter(s=>s.streetEntry).map(s=>[s.streetEntry!, b.doors.indexOf(s.entry)]));
        const point = center(b.poly),
          type = blocks[i].fabric;
        return {
          ...b,
          blockId: i,
          baseM: elevation(site, point.x, point.z),
          sections: modern?.sections,
          housingType: modern || surveyed.get(i)?.meta.profile === 'estate'
            ? ('estate' as const)
            : type === 'center'
              ? ('historic' as const)
              : ('panel' as const),
          housingClass: modern?.housingClass ?? (surveyed.get(i)?.meta.profile === 'estate' ? blocks[i].housingClass : undefined),
          era: modern ? ('post1991' as const) : b.era,
          roof: modern ? ('flat' as const) : b.roof,
          eavesM: modern ? modern.height - 0.55 : b.eavesM,
          heightM: modern?.height ?? b.heightM,
          entrances: b.entrances.map((e) => ({
            ...e,
            primaryDoorIndex: paired.get(e.at),
            linkIndex: e.linkIndex === null ? null : offsets[i].link + e.linkIndex,
          })),
        };
      }),
    ),
    yards: parcels.flatMap((p, i) => p.yards.map((y) => ({ ...y, blockId: blocks[i].id }))),
    links: routedShore ? [...links, ...shoreWalkLinks(routedShore, links)] : links,
  };
  const frontages = blocks.map((block, i) => residentialLandscape(
    block, fabric[i], parcels[i].yards, access[i], courts[i],
    cycling.paths.filter(p => p.blockId === i && (p.kind === 'track' || p.kind === 'crossing')),
    transit.portals.filter(p => p.blockId === i), seed,
  ));
  for (const [i] of surveyed) frontages[i] = {gardens:[],pavements:[],seats:[]};
  if (pilot) frontages[4] = {gardens:[],pavements:[],seats:pilot.seats};
  for (const [i, court] of residentialCourts.entries()) {
    if (court) frontages[i] = mergeCourtFrontage(court, frontages[i], access[i], parcels[i].buildings);
  }
  const { buildings, venues } = assignRetail(plan.buildings, blocks, streets, plan.links, transit.portals, traffic.junctions, seed);
  const buildingsByBlock = blocks.map(() => [] as typeof buildings);
  for (const building of buildings) buildingsByBlock[building.blockId].push(building);
  const pavedPlots = blocks.map((block, i) => blockPaving(block, buildingsByBlock[i],
    parcels[i].yards, access[i], courts[i], frontages[i], seed));
  for (const [i] of surveyed) pavedPlots[i] = [];
  if (pilot) pavedPlots[4] = pilot.pavement;
  for (const [i, court] of residentialCourts.entries()) if (court?.meta.turningHead) {
    const { a, b } = court.meta.frontage;
    pavedPlots[i].push({outline: court.meta.turningHead, holes: [], bearing: Math.atan2(b.z-a.z,b.x-a.x), material: 'asphalt'});
  }
  const addresses = assignAddresses(streets, buildings, seed);
  const destinations = destinationSigns(streets, buildings, plan.parking, links, transit.portals);
  const signalPoles = control.signals.flatMap(junction => [...junction.approaches, ...junction.crossings]
    .flatMap(approach => approach.heads.map(head => head.pole)));
  const calming = trafficCalming(plan, limits, [...destinations.signs.map(s => s.at), ...signalPoles]);
  return {
    kirov:pilot ? {fiveStorey:pilot.fiveStorey,renewal:pilot.renewal,banks:pilot.banks, soilMargins:pilot.soilMargins, accessType:pilot.accessType,entrances:pilot.entrances, planters:pilot.planters, edges:pilot.curbEdges, rails:pilot.rails, flares:pilot.flares, signs:pilot.signs, views:pilot.views} : null,
    ...plan, buildings, landscape, frontages, pavedPlots, addresses, venues,
    parkedCars: [] as ParkedCar[],
    cityId: ['RU-MOW',kirov === 'five-storey' ? 'five-storey' : kirov ? 'kirov' : mode,seed,site.kind].join('/'),
    places: cityPlaces(buildings,venues,parks,plan.yards,transit,plan.links,addresses,streets,shore),
    destinations, humps: calming.humps, signs: [...plan.signs, ...calming.signs],
  };
}
export type DistrictLayout = ReturnType<typeof districtLayout>;
export function generateDistrict(...args: Parameters<typeof districtLayout>) {
  const plan = districtLayout(...args);
  const boundaries = parcelBoundaries(plan).filter(b => (!plan.kirov || b.blockId !== 4) && !plan.sourcePlacements.some(s => s.blockId === b.blockId));
  if (plan.kirov) boundaries.push({blockId:4,kind:'verge',spans:plan.kirov.rails,gates:[],bollards:[]});
  for (const {blockId, passages} of plan.protectedCourts) {
    let site = boundaries.find(b => b.blockId === blockId && b.kind === 'court');
    if (!site) {
      site = { blockId, kind: 'court', spans: [], gates: [], bollards: [] };
      boundaries.push(site);
    }
    const walking = plan.links.filter(l => l.blockId === blockId && l.kind === 'foot');
    const cycling = plan.cycling.paths.filter(c => c.blockId === blockId);
    for (const p of passages) {
      if (p.streetEdge === null) continue;
      const length = dist(p.a, p.b), nx = (p.b.z-p.a.z)/length, nz = (p.a.x-p.b.x)/length;
      // Symmetric pairs leave the centreline free for a wheelchair. Move the
      // complete pair along the passage if a branching walk meets it here.
      const pairs = Math.max(1, Math.round(p.width / 3.2));
      for (const station of [0.45,0.28,0.64,0.17,0.78]) {
        const axis = mix(p.a,p.b,station);
        const posts = Array.from({length:pairs*2},(_,i) => {
          const t = p.width*((i+0.5)/(pairs*2)-0.5);
          return {x:axis.x+t*nx,z:axis.z+t*nz};
        });
        if (posts.some(post => walking.some(l => dist(post,project(post,l.a,l.b)) < 0.75) ||
          cycling.some(c => dist(post,project(post,c.a,c.b)) < c.widthM/2+0.18))) continue;
        site.bollards.push(...posts);
        break;
      }
    }
  }
  const sourceIds = new Set(plan.sourcePlacements.map((p) => p.blockId));
  const courtFloors = plan.blocks
    .filter((b) => b.use !== 'park' && !sourceIds.has(b.id) && !(plan.kirov && b.id === 4))
    .map((b) => planCourtFloor(plan, b.id));
  for (const floor of courtFloors) plantCourtFloor(plan, floor, boundaries);
  const underplants = courtPlanting(plan, courtFloors);
  const district = { ...plan, courtFloors, underplants, parcelBoundaries: boundaries };
  district.parkedCars = placeParkedCars(district, obstacleOutlines(district).map(o => o.poly));
  return district;
}
export type District = ReturnType<typeof generateDistrict>;

// The same centerlines and pavement widths feed the game road builder.
export function gameRoads(streets: Street[]): Road[] {
  return streets.map((s) => ({ type: streetProfile(s.width), centerline: [s.a, s.b] }));
}
