import type { ConnectedTransit, TransitPortal } from './transit.ts';

interface Platform {
  siteId: string;
  index: string;
  station: string;
  exit: number;
  distanceM: number;
}
export interface SiteGuide {
  exit?: number;
  services: { code: string; next?: string }[];
  platforms: Platform[];
}

/** Paired street-level indexes follow Moscow Transport's passenger navigation.
 * https://transport.mos.ru/mostrans/all_news/123667
 * The numbered exit and lettered platform share an index only if a pedestrian path joins them. */
export function transitWayfinding(t: ConnectedTransit, posted?: ReadonlySet<string>): Map<string, SiteGuide> {
  const sites = new Map<string, SiteGuide>();
  const portals = new Map(t.portals.map(p => [p.id, p]));
  const places = new Map((t.places ?? []).map(p => [p.id, p]));
  const lines = new Map(t.lines.map(l => [l.id, l]));
  const exits = new Map<string, TransitPortal[]>();
  for (const p of t.portals) {
    if (!sites.has(p.siteId)) sites.set(p.siteId, { services: [], platforms: [] });
    if (p.kind !== 'metro-entrance') continue;
    const group = exits.get(p.placeId) ?? [];
    group.push(p);
    exits.set(p.placeId, group);
  }
  for (const group of exits.values()) {
    // The generator assigns portal ids in entrance order; keep the printed numbers stable on reload.
    group.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    group.forEach((p, i) => { sites.get(p.siteId)!.exit = i + 1; });
  }
  for (const run of t.runs ?? []) {
    const line = lines.get(run.lineId);
    if (line?.kind !== 'bus') continue;
    run.calls.forEach((call, i) => {
      const next = places.get(run.calls[i + 1]?.placeId)?.name;
      for (const id of call.portalIds) {
        const portal = portals.get(id);
        if (!portal || portal.direction !== run.direction) continue;
        const guide = sites.get(portal.siteId)!;
        if (!guide.services.some(a => a.code === line.code && a.next === next)) {
          guide.services.push({ code: line.code, next });
        }
      }
    });
  }

  type Walk = { entrance: TransitPortal; bus: TransitPortal; distanceM: number };
  const shortest = new Map<string, Walk>();
  for (const transfer of t.transfers ?? []) for (const path of transfer.paths) {
    const a = portals.get(path.fromPortalId), b = portals.get(path.toPortalId);
    if (!a || !b || a.kind === b.kind || (posted && (!posted.has(a.siteId) || !posted.has(b.siteId)))) continue;
    const entrance = a.kind === 'metro-entrance' ? a : b;
    const bus = a.kind === 'bus-stop' ? a : b;
    const best = shortest.get(bus.siteId);
    if (!best || path.distanceM < best.distanceM ||
      (path.distanceM === best.distanceM && entrance.id < best.entrance.id)) {
      shortest.set(bus.siteId, { entrance, bus, distanceM: path.distanceM });
    }
  }
  // Sorting also makes shared stops independent of their route's insertion order.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const walks = [...shortest.values()].sort((a, b) =>
    a.distanceM - b.distanceM || a.bus.siteId.localeCompare(b.bus.siteId));
  for (const { entrance, bus, distanceM } of walks) {
    const guide = sites.get(entrance.siteId)!;
    const i = guide.platforms.length, exit = guide.exit!;
    let letters = '', ordinal = i + 1;
    while (ordinal > 0) {
      ordinal--;
      letters = alphabet[ordinal % alphabet.length] + letters;
      ordinal = Math.floor(ordinal / alphabet.length);
    }
    const index = String(exit) + letters;
    const platform = { siteId: bus.siteId, index, station: entrance.name, exit, distanceM };
    guide.platforms.push(platform);
    sites.get(bus.siteId)!.platforms.push(platform);
  }
  return sites;
}
