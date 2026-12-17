/**
 * Narrowing the ingest panel's list of sets by name.
 *
 * A source can offer hundreds of sets and the list is unfiltered — tcgcsv's
 * accessory categories alone are 302 — so picking "the Ultra Pro ones" meant
 * finding and ticking each by hand.
 *
 * ## Comma means OR
 *
 * `ultra pro, bcw, vault x` shows a set matching *any* of them. That is the
 * shape the real task takes: one category holds one group per brand, and the
 * operator wants a handful of brands out of dozens, so a single term would have
 * made them filter, select and ingest once per brand.
 *
 * ## Deliberately plain
 *
 * Case- and accent-insensitive substring matching, nothing cleverer. A fuzzy
 * match would show sets the operator did not ask for next to a "select all"
 * button, and what a filter shows is what that button acts on.
 */

import type { IngestableSet } from './api/catalog';

/** Lower-case, accents removed (so `pokemon` finds `Pokémon`), whitespace collapsed. */
export function normalise(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The non-empty, normalised terms in a filter string. */
export function filterTerms(query: string): string[] {
  return query
    .split(',')
    .map(normalise)
    .filter((term) => term !== '');
}

/**
 * The sets whose name contains any term. An empty or all-blank filter is "no
 * filter" and returns everything, so clearing the box restores the full list.
 */
export function filterSets<T extends Pick<IngestableSet, 'name'>>(
  sets: readonly T[],
  query: string,
): T[] {
  const terms = filterTerms(query);
  if (terms.length === 0) return [...sets];

  return sets.filter((set) => {
    const name = normalise(set.name);
    return terms.some((term) => name.includes(term));
  });
}
