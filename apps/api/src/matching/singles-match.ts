/**
 * Which catalogue product one single in a TCGPlayer export is — pure, no I/O.
 *
 * The export names the set, the product and the collector number, and tcgcsv
 * republishes TCGPlayer's own catalogue, so all three agree character for
 * character. Anything short of exactly one product is left alone: a wrong card
 * would take the wrong stock and, later, sell the wrong one.
 */
import type { CatalogCandidate } from '@hub/connector-sdk';
import { NON_SINGLE_CONDITIONS, nameKey } from './compare';

/** A row whose condition did not parse is not known to be a single, so is not one. */
export function isSingle(condition: string | undefined): condition is string {
  return condition !== undefined && !NON_SINGLE_CONDITIONS.has(condition);
}

export type SingleMatch<T> = { status: 'one'; product: T } | { status: 'none' | 'several' };

export function matchSingle<T extends Pick<CatalogCandidate, 'name' | 'collectorNumber'>>(
  row: { title: string; collectorNumber?: string },
  products: readonly T[],
): SingleMatch<T> {
  const named = products.filter((p) => nameKey(p.name) === nameKey(row.title));
  const number = nameKey(row.collectorNumber ?? '');

  // The number separates two cards of one name. It only rules a product out
  // where both sides give one.
  const matches =
    number === ''
      ? named
      : named.some((p) => nameKey(p.collectorNumber ?? '') === number)
        ? named.filter((p) => nameKey(p.collectorNumber ?? '') === number)
        : named.filter((p) => !p.collectorNumber);

  if (matches.length === 1) return { status: 'one', product: matches[0]! };
  return { status: matches.length === 0 ? 'none' : 'several' };
}
