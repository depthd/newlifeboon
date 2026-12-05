import { yardPlaceId } from '../../src/city/moscow/places.ts';
import { dist, center, inside, project } from '../../src/city/moscow/geometry.ts';
import { publicJourney } from '../../src/city/moscow/transit.ts';
import { isShoreWalkLink, shoreWalkAnchor } from '../../src/city/moscow/shore-routing.ts';
import { walkNetwork, walkingLinks, walkKey } from './internals.mjs';
const attach = (p, l) => dist(p, project(p, l.a, l.b));
function roadContains(p, s) {
  const dx = s.b.x - s.a.x,
    dz = s.b.z - s.a.z,
    L = dist(s.a, s.b);
  const x = p.x - s.a.x,
    z = p.z - s.a.z,
    along = (x * dx + z * dz) / L;
  return along >= 0 && along <= L && Math.abs(x * dz - z * dx) / L < s.width / 2 - 1e-4;
}
export function routes(p, r) {
  const seed = p.seed,
    check = r.check,
    t = p.transit,
    c = p.cycling;
  const home = p.places.find((s) => s.kind === 'home');
  const valid = walkingLinks(t.streets, p.links),
    city = valid.filter((l) => !isShoreWalkLink(l)),
    shore = valid.filter(isShoreWalkLink);
  const { graph, nodeOf, points } = walkNetwork(t.streets, p.links, [home.at]);
  const root = nodeOf(home.at),
    seen = new Set(points.has(root) ? [root] : []);
  for (const node of seen) for (const e of graph.get(node) ?? []) seen.add(e.id);
  const onReachableCity = city.filter((l) => seen.has(walkKey(l.a)) && seen.has(walkKey(l.b)));
  // New map clicks can split a single existing segment. Classify them one by one so that
  // another test destination cannot create an interchange or bridge two components.
  function accessible(q) {
    if (q.y === undefined && points.has(walkKey(q))) return seen.has(walkKey(q));
    if (q.y === undefined && onReachableCity.some((l) => attach(q, l) <= 0.0000999)) return true;
    const hit = shoreWalkAnchor(q, shore);
    return !!hit && seen.has(walkKey(hit.link.a)) && seen.has(walkKey(hit.link.b));
  }
  const trip = (a, b, opt = { walkOnly: true }) => publicJourney(t, p.links, a, b, opt);
  r.metrics.from = home.id;
  r.metrics.landform = p.site.kind;
  r.metrics.waterfront = p.shore?.variant ?? 'absent';
  const catalog = new Map(p.places.map((s) => [s.id, s])),
    seenPlaces = new Set(),
    classRows = new Map();
  function expected(kind, id, at) {
    check('catalog_' + kind, catalog.get(id)?.kind === kind, { id, at });
  }
  for (const b of p.buildings)
    for (const e of b.entrances) {
      if (b.kind === 'house' && e.kind === 'stairwell') expected('home', b.id + '/door/' + e.doorIndex, e.at);
      if (['school', 'nursery'].includes(b.kind) && e.kind === 'public')
        expected(b.kind, b.id + '/door/' + e.doorIndex, e.at);
    }
  for (const v of p.venues) expected('retail', v.id, v.origin);
  for (const park of p.parks)
    for (const [i, a] of park.anchors.entries()) expected('park', 'park/' + park.blockId + '/' + i, a.at);
  for (const yard of p.yards) {
    if (yard.kind === 'garden') continue;
    const at = center(yard.poly);
    expected('court', yardPlaceId(yard.kind, at), at);
  }
  for (const v of t.portals) expected(v.kind === 'bus-stop' ? 'bus' : 'metro', 'transport/' + v.id, v.at);
  for (const w of new Set(shore.filter((l) => l.kind !== 'crossing').map((l) => l.shorePathId)))
    expected('waterfront', 'shore/' + w, undefined);
  for (const s of p.places) {
    const q = s.level === undefined ? s.at : { ...s.at, y: s.level },
      info = { id: s.id, at: q, from: home.id, fromAt: home.at };
    check('placeId', !seenPlaces.has(s.id), info);
    seenPlaces.add(s.id);
    const l = p.links[s.linkIndex];
    check('placeAttachment', l && attach(q, l) < 0.05, info);
    const reachable = accessible(q) || !!trip(home.at, q);
    check('walk_' + s.kind, reachable, info);
    const previous = classRows.get(s.kind);
    if (!previous || dist(q, home.at) > dist(previous, home.at)) classRows.set(s.kind, q);
  }
  for (const [kind, q] of classRows)
    check('actualWalk_' + kind, !!trip(home.at, q), { from: home.at, at: q });
  for (const park of p.parks) {
    check('parkActive', park.entries.length > 0 && park.trees.length > 0 && park.zones.length > 0, {
      block: park.blockId,
      status: park.status,
    });
    for (const z of park.zones)
      check('parkZoneWalk', accessible(z.entry) || !!trip(home.at, z.entry), {
        block: park.blockId,
        kind: z.kind,
        at: z.entry,
      });
  }
  const trees = [...p.trees, ...p.parks.flatMap((a) => a.trees)];
  check('greenCity', trees.length > 0 && p.parks.length > 0 && city.some((l) => l.kind === 'foot'), seed);
  for (const tr of trees) check('treeRoad', !p.streets.some((s) => roadContains(tr.at, s)), { at: tr.at });
  check('cycleCity', c.routes.length && c.paths.some((q) => ['track', 'shared'].includes(q.kind)), seed);
  for (const route of c.routes) {
    let at = c.destinations[route.from]?.at,
      ride = 0,
      walk = 0,
      ok = !!at;
    for (const step of route.steps) {
      const path = c.paths[step.pathIndex];
      if (!path) {
        ok = false;
        break;
      }
      const a = step.reverse ? path.b : path.a,
        b = step.reverse ? path.a : path.b;
      if (!at || dist(at, a) > 0.001) ok = false;
      if (path.kind === 'dismount') walk += dist(a, b);
      else ride += dist(a, b);
      at = b;
    }
    check(
      'cycleContinuity',
      ok &&
        at &&
        dist(at, c.destinations[route.to].at) < 0.001 &&
        Math.abs(ride + walk - route.lengthM) < 0.02 &&
        Math.abs(walk - route.walkM) < 0.02,
      { from: route.from, to: route.to, at },
    );
  }
  for (const path of c.paths)
    if (path.facility === 'zebra') check('zebraDismount', path.kind === 'dismount', { at: path.a });
  for (const park of p.parks)
    check(
      'cyclePark',
      !c.parksWithoutRoute.includes(park.blockId) &&
        c.destinations.some(
          (d, i) =>
            d.blockId === park.blockId &&
            d.kind === 'park-entry' &&
            c.routes.some((q) => q.from === i || q.to === i),
        ),
      { block: park.blockId, at: park.entries[0] },
    );
  for (const portal of t.portals.filter((q) => q.kind === 'metro-entrance'))
    check(
      'cycleMetro',
      c.destinations.some(
        (d, i) => d.portalId === portal.id && c.routes.some((q) => q.to === i || q.from === i),
      ),
      { id: portal.id, at: portal.at },
    );
  const water = !!p.shore;
  check('shoreLandform', water === (p.site.kind === 'river-terrace'), p.site);
  if (water) {
    const w = p.shore,
      H = p.blocks.reduce((v, b) => v + b.demand.homes, 0),
      J = p.blocks.reduce((v, b) => v + b.demand.jobs, 0);
    const demand = Math.min(1, p.site.crossingDemand + (0.09 * J) / (J + 3000) + (0.05 * H) / (H + 3000));
    r.metrics.crossingDemand = +demand.toFixed(5);
    check(
      'shoreDemand',
      w.variant === 'quay' ||
        (demand >= (w.variant === 'interchange' ? 0.73 : 0.39) && w.cityJoins.length > 0),
      { variant: w.variant, demand },
    );
    check(
      'shoreModel',
      w.water.points.length > 2 && w.banks.length > 0 && w.paths.some((q) => q.kind === 'walk'),
      { variant: w.variant },
    );
    for (const b of p.buildings)
      check('buildingDry', !b.poly.some((q) => inside(q, w.water.points)), { id: b.id, at: b.poly[0] });
    for (const j of w.cityJoins)
      check('shoreRoadJoin', !!p.streets[j.streetIndex] && attach(j.at, p.streets[j.streetIndex]) < 0.001, {
        id: j.roadId,
        at: j.at,
      });
    if (w.bikeParkAnchor)
      check('cycleBank', c.waterfront === 'attached' && c.waterfrontParkId !== null, {
        at: w.bikeParkAnchor,
        park: c.waterfrontParkId,
      });
  }
  check(
    'transportModes',
    ['bus', 'metro'].every((k) => t.lines.some((l) => l.kind === k)),
    seed,
  );
  let covered = 0,
    total = 0;
  for (const [i, b] of p.blocks.entries()) {
    const origin = center(b.poly),
      row = t.catchments[i];
    let ok = row?.blockId === b.id;
    for (const k of ['bus', 'metro']) {
      const sites = t.places
          .filter((q) => q.kind === k)
          .toSorted((a, b) => dist(a.at, origin) - dist(b.at, origin)),
        near = sites[0];
      ok =
        ok &&
        (near
          ? row[k + 'Id'] === near.id && Math.abs(row[k + 'DistanceM'] - dist(near.at, origin)) < 0.001
          : row[k + 'Id'] === null);
    }
    check('catchment', ok, { block: b.id, at: origin });
    const demand = b.demand.homes + b.demand.jobs + b.demand.visits;
    total += demand;
    if ((row?.busDistanceM ?? Infinity) <= 500 || (row?.metroDistanceM ?? Infinity) <= 1000)
      covered += demand;
  }
  r.metrics.coveredDemand = covered;
  r.metrics.totalDemand = total;
  const portals = new Map(t.portals.map((q) => [q.id, q]));
  for (const l of t.lines) {
    const runs = t.runs.filter((z) => z.lineId === l.id),
      detail = { id: l.id, at: l.polyline[0] };
    check(
      'lineService',
      l.placeIds.length >= 2 &&
        [1, -1].every((d) => runs.some((z) => z.direction === d && z.calls.length >= 2)),
      detail,
    );
    if (l.kind === 'bus')
      for (const [i, index] of l.streetIndices.entries()) {
        const road = p.streets[index],
          a = l.polyline[i],
          b = l.polyline[i + 1];
        check('busOnStreet', road && a && b && attach(a, road) < 0.001 && attach(b, road) < 0.001, {
          id: l.id,
          index,
          at: a,
        });
      }
    for (const siteId of l.placeIds) {
      const site = t.places.find((v) => v.id === siteId);
      if (l.kind === 'bus')
        for (const dir of [1, -1])
          check(
            'busPlannedStop',
            runs.some(
              (run) =>
                run.direction === dir &&
                run.calls.some((call) => call.placeId === siteId && call.portalIds.length),
            ),
            { siteId, dir, at: site?.at },
          );
      else
        check(
          'metroPlannedStation',
          runs.every((run) => run.calls.some((call) => call.placeId === siteId && call.portalIds.length)),
          { siteId, at: site?.at },
        );
    }
    for (const run of runs)
      for (const [i, call] of run.calls.entries()) {
        const real = call.portalIds.map((id) => portals.get(id));
        let ok =
          real.length > 0 &&
          real.every((q) => q?.lineId === l.id && q.placeId === call.placeId) &&
          (i === 0 || call.chainageM > run.calls[i - 1].chainageM);
        if (l.kind === 'bus')
          ok =
            ok &&
            real.every(
              (q) =>
                q.direction === run.direction &&
                q.heading.x * (q.at.z - call.at.z) - q.heading.z * (q.at.x - call.at.x) > 0,
            );
        check('transitCall', ok, { line: l.id, dir: run.direction, placeId: call.placeId, at: call.at });
      }
  }
  for (const k of ['bus', 'metro']) {
    const l = t.lines.find((l) => l.kind === k),
      run = l && t.runs.find((z) => z.lineId === l.id && z.calls.length >= 2);
    const a = run && portals.get(run.calls[0].portalIds[0]),
      b = run && portals.get(run.calls.at(-1).portalIds[0]);
    // Limit candidate services to the tested line, so a metro trip cannot pass by boarding a bus.
    const j =
      a &&
      b &&
      publicJourney({ ...t, runs: t.runs.filter((z) => z.lineId === l.id) }, p.links, a.at, b.at, {
        requireTransit: true,
      });
    check(
      'ride_' + k,
      j?.legs.some((s) => s.kind === 'ride' && s.mode === k),
      { line: l?.id, from: a?.at, to: b?.at },
    );
  }
}
