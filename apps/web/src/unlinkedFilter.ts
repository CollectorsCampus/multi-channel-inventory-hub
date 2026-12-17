/**
 * Narrowing the unlinked-listings table.
 *
 * The whole list arrives at once — a scan reads the whole storefront — so the
 * filtering is the browser's job and costs nothing.
 *
 * Every word must appear (a space is AND), unlike the ingest panel's set filter
 * where a comma is OR. The two answer different questions: there the operator
 * is gathering several brands to act on together; here they are narrowing
 * towards one listing, and "elite trainer" should not also show every trainer.
 * Words are matched against the title, seller SKU and barcode, so a code pasted
 * from a supplier sheet finds its listing.
 */

import type { UnlinkedListing } from './api/matching';
import { normalise } from './setFilter';

export type StatusFilter = 'all' | 'active' | 'inactive';

export interface UnlinkedFilter {
  text: string;
  status: StatusFilter;
  /** Only listings whose SKU is a code this hub wrote. */
  hubCodeOnly: boolean;
}

export function filterUnlinked(
  listings: readonly UnlinkedListing[],
  filter: UnlinkedFilter,
): UnlinkedListing[] {
  const words = normalise(filter.text).split(' ').filter(Boolean);

  return listings.filter((listing) => {
    // `active` is absent where the channel does not say. Such a listing is
    // neither "active" nor "not active", so it is shown only under "all" —
    // claiming either would be inventing a status.
    if (filter.status === 'active' && listing.active !== true) return false;
    if (filter.status === 'inactive' && listing.active !== false) return false;
    if (filter.hubCodeOnly && !listing.hubCode) return false;

    if (words.length === 0) return true;
    const haystack = normalise(
      [listing.title, listing.sku, listing.barcode].filter(Boolean).join(' '),
    );
    return words.every((word) => haystack.includes(word));
  });
}
