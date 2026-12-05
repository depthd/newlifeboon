import { center, dist, mix, project, type P, type Building, type Street } from './geometry.ts';
import { localSeed } from './land-use.ts';

const stems = [
  'Липов',
  'Рябинов',
  'Берёзов',
  'Кленов',
  'Садов',
  'Парков',
  'Кирпичн',
  'Фабричн',
  'Слободск',
  'Гончарн',
  'Мельничн',
  'Лугов',
  'Рощинск',
  'Яблонев',
  'Дубов',
  'Колодезн',
  'Монетн',
  'Литейн',
  'Печатн',
  'Прудов',
  'Школьн',
  'Мостов',
  'Кузнечн',
  'Землян',
  'Каштанов',
  'Тополин',
  'Трамвайн',
  'Вокзальн',
  'Вишнёв',
  'Песочн',
  'Тих',
  'Камышов',
  'Книжн',
  'Чугунн',
  'Соснов',
  'Горохов',
  'Ткацк',
  'Плотницк',
  'Медов',
  'Ясн',
];
type AddressBuilding = Building & { baseM: number; entrances: { at: P; outward: P; edgeIndex: number }[] };
type Marker = { at: P; normal: P; height: number };
export type CityAddress = { buildingId: string; streetId: number; number: number; plaque: Marker };
const nodeKey = (p: P) => p.x + ',' + p.z;
function streetName(stem: string, kind: Street['kind'], repeat: number) {
  const vowel = /[кх]$/.test(stem),
    ending = kind === 'street' ? 'ая' : vowel ? 'ий' : 'ый';
  const prefix = repeat > 0 ? repeat + 1 + (kind === 'street' ? '-я ' : '-й ') : '';
  return prefix + stem + ending + ' ' + { lane: 'переулок', street: 'улица', avenue: 'проспект' }[kind];
}

export function assignAddresses(streets: Street[], buildings: AddressBuilding[], seed: number) {
  const nodes = new Map<string, number[]>(),
    parent = streets.map((_, i) => i);
  function root(i: number): number {
    while (parent[i] !== i) i = parent[i];
    return i;
  }
  for (const [i, s] of streets.entries())
    for (const p of [s.a, s.b]) {
      const key = nodeKey(p);
      if (!nodes.has(key)) nodes.set(key, []);
      nodes.get(key)!.push(i);
    }
  const continuation = new Map<string, number>();
  for (const [key, ends] of nodes) {
    const outgoing = (i: number) => {
      const s = streets[i],
        flip = nodeKey(s.b) === key ? -1 : 1,
        len = dist(s.a, s.b);
      return { x: ((s.b.x - s.a.x) * flip) / len, z: ((s.b.z - s.a.z) * flip) / len };
    };
    const pairs: { i: number; j: number; score: number }[] = [];
    for (const i of ends)
      for (const j of ends)
        if (j > i && streets[i].kind === streets[j].kind && streets[i].width === streets[j].width) {
          const a = outgoing(i),
            b = outgoing(j),
            score = -a.x * b.x - a.z * b.z;
          if (score > 0.74) pairs.push({ i, j, score });
        }
    const used = new Set<number>();
    for (const p of pairs.sort((a, b) => b.score - a.score))
      if (!used.has(p.i) && !used.has(p.j)) {
        parent[root(p.i)] = root(p.j);
        used.add(p.i);
        used.add(p.j);
        continuation.set(key + '/' + p.i, p.j);
        continuation.set(key + '/' + p.j, p.i);
      }
  }
  const lines = new Map<number, number[]>();
  for (let i = 0; i < streets.length; i++) {
    const id = root(i);
    if (!lines.has(id)) lines.set(id, []);
    lines.get(id)!.push(i);
  }
  const segments: { streetId: number; start: number; forward: boolean }[] = [],
    names: string[] = [],
    used = new Map<string, number>();
  for (const group of lines.values()) {
    const ends = group
      .flatMap((i) =>
        [streets[i].a, streets[i].b]
          .map(nodeKey)
          .filter((at) => !continuation.has(at + '/' + i))
          .map((at) => ({ at, i })),
      )
      .sort((a, b) => a.at.localeCompare(b.at));
    let at = ends[0]?.at ?? nodeKey(streets[group[0]].a),
      offset = 0;
    let i: number | undefined = ends[0]?.i ?? group[0];
    const visited = new Set<number>(),
      id = names.length,
      kind = streets[group[0]].kind;
    const hash = localSeed('street/' + group[0], seed);
    let stem = stems[hash % stems.length],
      count = Infinity;
    for (let n = 0; n < stems.length; n++) {
      const candidate = stems[(hash + n) % stems.length],
        occ = used.get(kind + candidate) ?? 0;
      if (occ < count) {
        count = occ;
        stem = candidate;
      }
      if (!occ) break;
    }
    names.push(streetName(stem, kind, count));
    used.set(kind + stem, count + 1);
    while (i !== undefined && !visited.has(i)) {
      const s = streets[i],
        forward = nodeKey(s.a) === at;
      segments[i] = { streetId: id, start: offset, forward };
      visited.add(i);
      offset += dist(s.a, s.b);
      at = nodeKey(forward ? s.b : s.a);
      i = continuation.get(at + '/' + i);
    }
  }
  const frontages = buildings.flatMap((b) => {
    if (!b.entrances.length) return [];
    const c = center(b.poly);
    let score = Infinity,
      index = 0,
      station = 0,
      side = 0,
      picked = b.entrances[0];
    for (const e of b.entrances)
      for (const [i, s] of streets.entries()) {
        const q = project(e.at, s.a, s.b),
          d = dist(q, e.at);
        const facing = ((q.x - e.at.x) * e.outward.x + (q.z - e.at.z) * e.outward.z) / Math.max(d, 0.001);
        const cost = d + 12 * (1 - facing);
        if (cost >= score) continue;
        score = cost;
        index = i;
        picked = e;
        const seg = segments[i];
        const a = seg.forward ? s.a : s.b,
          b = seg.forward ? s.b : s.a;
        station = seg.start + dist(q, a);
        side = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) > 0 ? 1 : 0;
      }
    const edge = b.poly[picked.edgeIndex],
      other = b.poly[(picked.edgeIndex + 1) % b.poly.length];
    const far = dist(picked.at, edge) > dist(picked.at, other) ? edge : other;
    const pos = mix(picked.at, far, Math.min(0.78, 1.65 / Math.max(0.01, dist(picked.at, far))));
    const plaque = {
      at: { x: pos.x + picked.outward.x * 0.14, z: pos.z + picked.outward.z * 0.14 },
      normal: picked.outward,
      height: b.baseM + 2.75,
    };
    return [{ buildingId: b.id, streetId: segments[index].streetId, side, station, plaque }];
  });
  const counts = new Map<string, number>(),
    buildingsById: Record<string, CityAddress> = {};
  for (const f of frontages.sort(
    (a, b) => a.station - b.station || a.buildingId.localeCompare(b.buildingId),
  )) {
    const k = f.streetId + '/' + f.side,
      n = counts.get(k) ?? (f.side ? 1 : 2);
    buildingsById[f.buildingId] = {
      buildingId: f.buildingId,
      streetId: f.streetId,
      number: n,
      plaque: f.plaque,
    };
    counts.set(k, n + 2);
  }
  return { names, segments, buildings: buildingsById };
}
