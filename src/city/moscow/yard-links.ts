import type { District } from './district.ts';
import * as layouts from './archive/yard-layouts.js';
import { lookupYards } from './yard-link-lookup.ts';

export function yardDestinations(plan: District, address: string) {
  return lookupYards(plan, address, layouts);
}

/** A reused numeric address needs a release choice before it can move a pedestrian. */
export function resolvePlace(plan: District, address: string | null) {
  if (!address?.startsWith('yard/')) return plan.places.find(p => p.id === address);
  const candidates = yardDestinations(plan, address);
  return candidates.length === 1 ? candidates[0].place : undefined;
}
