import { blockPaving } from './block-paving.ts';
import { placeParkedCars } from './parked-cars.ts';
import { parcelBoundaries } from './parcel-boundaries.ts';
import { trafficCalming } from './traffic-calming.ts';
import { cityFringe } from './fringe.ts';
import { зерно } from '../plan.ts';
import type { Road } from '../../world/road.ts';
import { centerFabric } from './center.ts';
import { microFabric } from './micro.ts';
import { cityStreets, districtStreets } from './streets.ts';
import { addCrossings, blockAccess, connectApproach, anchorSidewalk } from './access.ts';
import {
  center,
  dist,
  mix,
  project,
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
export type { Fabric } from './land-use.ts';
export type Mode = Fabric | 'city';

function layout(mode: Mode, seed: number, site: Site) {
  const random = зерно(seed);
  if (mode === 'city') return cityStreets(random, site);
  const { blocks, streets } = districtStreets(mode === 'estate' ? 'micro' : mode, random);
  return { width: 1200, height: 900, streets, blocks: blocks.map((b) => ({ ...b, fabric: mode })) };
}
function districtLayout(mode: Mode, seed: number, landscape: Landform = 'auto', signalsEnabled=true) {
  const site = moscowSite(зерно(seed ^ 0x5591), mode === 'city' ? 2100 : 1200, mode === 'city' ? 1600 : 900, landscape);
  const { streets, blocks: initial, width, height } = layout(mode, seed, site);
  const zones = landUse(initial, site, mode, зерно(seed ^ 0x767f));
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
  const plannedStops = transitPlan.places.map(p => p.at);
  const parcels = blocks.map((block) => {
    const random = зерно(seed ^ Math.imul(block.id + 1, 0x45d9f3b));
    if (block.use === 'park') return { buildings: [] as Building[], yards: [] as Yard[] };
    if (block.fabric === 'estate' && block.use !== 'education') {
      const estate = estateFabric(block, random, block.housingClass);
      if (estate.buildings.length) return estate;
    }
    return block.fabric === 'center'
      ? centerFabric(block, random, { x: site.ageCenterX, z: site.ageCenterZ },
          at => historicRetailChance(at, block.poly, plannedStops))
      : microFabric(
          block,
          random,
          block.use === 'education' ? 'campus' : block.use === 'employment' ? 'market' : 'residential',
        );
  });
  const access = blocks.map((block, i) =>
    blockAccess(
      block,
      parcels[i].buildings,
      parcels[i].yards,
      block.fabric !== 'center',
      block.use === 'park' ? () => false : gateAllowed,
    ),
  );
  const crossings = addCrossings(blocks, streets, access, limits);
  const entrances = parcels.flatMap((p) => p.buildings.flatMap((b) => b.doors));
  const traffic = russianTraffic(streets, crossings, entrances);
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
        ),
  );
  let yardCount = 0,
    linkCount = 0;
  const offsets = parcels.map((p, i) => {
    const first = { yard: yardCount, link: linkCount };
    yardCount += p.yards.length;
    linkCount += access[i].length;
    return first;
  });
  const estateItems = blocks.flatMap((b, i) =>
    b.fabric !== 'estate'
      ? []
      : parcels[i].yards.flatMap((yard, j) => {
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
    version: 2,
    ...roads,
    curbs,
    ramps,
    streetLights: streetLights(streets, ramps),
    entries,
    fences: fabric.flatMap((f, i) =>
      f.fences.map((v) => ({ ...v, blockId: blocks[i].id, yardIndex: v.yardIndex + offsets[i].yard })),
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
    equipment: courts.flatMap((c, i) =>
      blocks[i].fabric === 'estate'
        ? []
        : c.equipment.map((e) => ({ ...e, blockId: i, yardIndex: e.yardIndex + offsets[i].yard })),
    ),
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
        const point = center(b.poly),
          type = blocks[i].fabric;
        return {
          ...b,
          blockId: i,
          baseM: elevation(site, point.x, point.z),
          sections: modern?.sections,
          housingType: modern
            ? ('estate' as const)
            : type === 'center'
              ? ('historic' as const)
              : ('panel' as const),
          housingClass: modern?.housingClass,
          era: modern ? ('post1991' as const) : b.era,
          roof: modern ? ('flat' as const) : b.roof,
          eavesM: modern ? modern.height - 0.55 : b.eavesM,
          heightM: modern?.height ?? b.heightM,
          entrances: b.entrances.map((e) => ({
            ...e,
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
  const { buildings, venues } = assignRetail(plan.buildings, blocks, streets, plan.links, transit.portals, traffic.junctions, seed);
  const buildingsByBlock = blocks.map(() => [] as typeof buildings);
  for (const building of buildings) buildingsByBlock[building.blockId].push(building);
  const pavedPlots = blocks.map((block, i) => blockPaving(block, buildingsByBlock[i],
    parcels[i].yards, access[i], courts[i], frontages[i], seed));
  const addresses = assignAddresses(streets, buildings, seed);
  const destinations = destinationSigns(streets, buildings, plan.parking, links, transit.portals);
  const signalPoles = control.signals.flatMap(junction => [...junction.approaches, ...junction.crossings]
    .flatMap(approach => approach.heads.map(head => head.pole)));
  const calming = trafficCalming(plan, limits, [...destinations.signs.map(s => s.at), ...signalPoles]);
  return {
    ...plan, buildings, landscape, frontages, pavedPlots, addresses, venues,
    parkedCars: placeParkedCars(plan),
    cityId: ['RU-MOW',mode,seed,site.kind].join('/'),
    places: cityPlaces(buildings,venues,parks,plan.yards,transit,plan.links,addresses,streets,shore),
    destinations, humps: calming.humps, signs: [...plan.signs, ...calming.signs],
  };
}
export type DistrictLayout = ReturnType<typeof districtLayout>;
export function generateDistrict(...args: Parameters<typeof districtLayout>) {
  const plan = districtLayout(...args);
  return { ...plan, parcelBoundaries: parcelBoundaries(plan) };
}
export type District = ReturnType<typeof generateDistrict>;

// The same centerlines and pavement widths feed the game road builder.
export function gameRoads(streets: Street[]): Road[] {
  return streets.map((s) => ({ type: streetProfile(s.width), centerline: [s.a, s.b] }));
}
