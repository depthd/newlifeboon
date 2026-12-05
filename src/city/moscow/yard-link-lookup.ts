import type { District } from './district.ts';
import { center } from './geometry.ts';
import { isNumericYardAddress, yardPlaceId, type CityPlace } from './places.ts';
type Layouts = typeof import('./archive/yard-layouts.js');
type AddressBook = Map<string, Map<string, string[]>>;
const books = new WeakMap<District, AddressBook>();

function legacyAddresses(plan: District, layouts: Layouts) {
  const cached = books.get(plan);
  if (cached) return cached;
  const book: AddressBook = new Map();
  for (const [revision, layout] of Object.entries(layouts)) {
    let index = 0;
    for (const [block, yards] of layout(plan.mode, plan.seed, plan.landscape).entries()) {
      for (const yard of yards) {
        const numeric = `yard/${block}/${index++}`;
        if (yard.kind === 'garden') continue;
        const id = yardPlaceId(yard.kind, center(yard.poly));
        const alternatives = book.get(numeric) ?? new Map<string, string[]>();
        if (!book.has(numeric)) book.set(numeric, alternatives);
        const versions = alternatives.get(id) ?? [];
        versions.push(revision.slice('layout'.length));
        alternatives.set(id, versions);
      }
    }
  }
  books.set(plan, book);
  return book;
}

type Candidate = { id: string; place?: CityPlace; revisions: readonly string[] };
export function lookupYards(plan: District, address: string, layouts: Layouts): Candidate[] {
  if (!isNumericYardAddress(address)) {
    const place = plan.places.find(p => p.kind === 'court' && p.id === address);
    return place ? [{ id: place.id, place, revisions: [] }] : [];
  }
  const candidates = legacyAddresses(plan, layouts).get(address);
  return Array.from(candidates ?? [], ([id, revisions]) => ({
    id, place: plan.places.find(p => p.kind === 'court' && p.id === id), revisions,
  }));
}
