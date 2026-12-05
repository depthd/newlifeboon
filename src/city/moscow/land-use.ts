import { area, center, dist, type Block, type Building, type P, type Random } from './geometry.ts';
import { localGrade, valleyAxis, type Site } from './terrain.ts';

export type Fabric = 'center' | 'micro' | 'estate';
export type HousingClass = 'standard' | 'comfort' | 'business' | 'premium';
export type Quarter = Block & { fabric: Fabric };
export type LandUse = 'historic' | 'residential' | 'employment' | 'education' | 'park' | 'redevelopment';
export function landUse(blocks: Quarter[], site: Site, mode: 'city' | Fabric, random: Random) {
  const historical = { x: site.ageCenterX, z: site.ageCenterZ };
  const analysis = blocks.map((b) => {
    const location = center(b.poly),
      ha = area(b.poly) / 10000;
    const centrality = Math.exp(-dist(location, historical) / (site.width * 0.35));
    const arterial = b.widths.filter((w) => w > 7).length;
    const grade = localGrade(site, location);
    const hollow = Math.exp(-Math.abs(location.x - valleyAxis(site, location.z)) / (site.width * 0.18));
    return { location, ha, centrality, arterial, grade, hollow, noise: random() };
  });
  const chosen = new Set<number>();
  const ranked = (score: (q: (typeof analysis)[number]) => number) =>
    analysis.map((p, id) => ({ id, p, score: score(p) })).sort((a, b) => b.score - a.score);
  const parks = new Set<number>();
  for (const { id, p } of ranked(
    (q) => 1.5 * q.hollow + q.grade * 10 + 0.22 * Math.min(9, q.ha) + q.noise * 0.3,
  )) {
    if (p.ha > 19 || [...parks].some((i) => dist(analysis[i].location, p.location) < site.width * 0.37))
      continue;
    parks.add(id);
    chosen.add(id);
    if (parks.size >= (mode === 'city' ? 2 : 1)) break;
  }
  const employment = new Set<number>();
  const schools = new Set<number>();
  for (const { id, p } of ranked((q) => q.arterial + q.centrality * 1.1 + q.noise * 0.36)) {
    if (
      chosen.has(id) ||
      [...employment].some((i) => dist(analysis[i].location, p.location) < site.width * 0.32)
    )
      continue;
    employment.add(id);
    chosen.add(id);
    if (employment.size >= Math.max(1, Math.round(blocks.length / 10))) break;
  }
  for (const { id, p } of ranked((q) => q.ha * 0.17 - q.arterial * 0.35 + q.noise)) {
    if (
      chosen.has(id) ||
      blocks[id].fabric === 'center' ||
      [...schools].some((i) => dist(analysis[i].location, p.location) < 460)
    )
      continue;
    schools.add(id);
    chosen.add(id);
    if (schools.size >= Math.max(1, Math.round(blocks.length / 13))) break;
  }
  const growth = ranked((q) => q.arterial * 0.8 + q.noise - 0.35 * q.grade)[0].p.location;
  return blocks.map((b, i) => {
    const q = analysis[i],
      renew = Math.exp(-dist(q.location, growth) / (site.width * 0.27));
    const urbanFabric: Fabric =
      mode === 'city' && b.fabric === 'micro' && !schools.has(i) && renew + q.noise * 0.55 > 0.78
        ? 'estate'
        : b.fabric;
    const use: LandUse = parks.has(i)
      ? 'park'
      : schools.has(i)
        ? 'education'
        : employment.has(i)
          ? 'employment'
          : urbanFabric === 'estate'
            ? 'redevelopment'
            : urbanFabric === 'center'
              ? 'historic'
              : 'residential';
    const value = q.centrality * 0.42 + renew * 0.2 + q.hollow * 0.14 + q.noise * 0.36;
    const housingClass: HousingClass =
      value > 0.77 ? 'premium' : value > 0.6 ? 'business' : value > 0.39 ? 'comfort' : 'standard';
    const homes = Math.round(
      q.ha * (use === 'park' ? 0 : use === 'employment' ? 36 : urbanFabric === 'estate' ? 245 : 155),
    );
    const jobs = Math.round(
      q.ha * (use === 'employment' ? 280 : use === 'historic' ? 95 : use === 'park' ? 3 : 31),
    );
    const visits = Math.round(
      q.ha * (use === 'education' ? 125 : use === 'park' ? 65 : use === 'employment' ? 95 : 21),
    );
    return {
      ...b,
      fabric: urbanFabric,
      use,
      housingClass,
      location: q.location,
      grade: q.grade,
      demand: { homes, jobs, visits },
      activity: {
        morningDepartures: Math.round(homes * 0.32),
        morningArrivals: Math.round(jobs * 0.62 + visits * 0.18),
        eveningArrivals: Math.round(homes * 0.36 + visits * 0.25),
      },
    };
  });
}
const shops = [
  ['cafe', 'Тёплый хлеб'],
  ['grocery', 'Продукты'],
  ['pharmacy', 'Аптека'],
  ['boutique', 'Ателье'],
  ['coffee', 'Кофейня'],
  ['books', 'Книжный'],
  ['market', 'Городской пассаж'],
] as const;
export function storefront(b: Building, use: LandUse, random: Random, nearStation: boolean) {
  if (
    b.kind !== 'shop' &&
    (b.kind !== 'house' ||
      b.doors.length < 2 ||
      random() > (nearStation ? 0.35 : use === 'employment' ? 0.3 : 0.045))
  )
    return;
  const large = b.kind === 'shop' && area(b.poly) > 590;
  return streetBusiness(b.doors[b.kind === 'house' ? b.doors.length - 1 : 0], random, large);
}
export function streetBusiness(entrance: P, random: Random, large = false, service = false) {
  const options = service
    ? ([
        ['pickup', 'Пункт выдачи'],
        ['atelier', 'Мастерская'],
        ['salon', 'Парикмахерская'],
      ] as const)
    : shops;
  const [kind, name] = large ? shops[6] : options[Math.floor(random() * (service ? options.length : 6))];
  return { kind, name, entrance, lit: true };
}
export function localSeed(id: string, seed: number) {
  let h = seed >>> 0;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}
