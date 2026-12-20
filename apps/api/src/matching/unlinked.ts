import type { ChannelListing } from '@hub/connector-sdk';
import { hubCodeOf } from '../inventory/sku-code';

/**
 * Which of a channel's listings nothing in the hub points at.
 *
 * Pure functions, the way `propose.ts` is. `propose` answers "what could these
 * be?" one set at a time; this answers the plainer question that has to come
 * first — "what is on the storefront that the hub knows nothing about?" — and
 * answers it for the whole channel, because a list of names to look at is the
 * point, not a review queue that has to be small enough to read.
 *
 * "Linked" means exactly what the rest of the hub means by it: some allocation
 * on this channel carries the listing's id in `externalListingId`. A listing
 * linked on *another* channel is still unlinked here, since each channel is
 * driven by its own allocations.
 */

export interface UnlinkedListing extends ChannelListing {
  /**
   * The seller SKU is a code this hub wrote (`tcgcsv:704143:SEALED:NORMAL:EN`),
   * and yet nothing here points at the listing.
   *
   * That combination means a link existed once — detached, or lost with a
   * rebuilt database — and re-matching it reaches the `certain` tier rather
   * than a guess. Worth surfacing because it is the cheap fix among the
   * expensive ones.
   */
  hubCode: boolean;
}

export interface UnlinkedSplit {
  /** Distinct listings seen, linked or not. */
  scanned: number;
  /** Of those, how many an allocation already points at. */
  linked: number;
  unlinked: UnlinkedListing[];
}

/**
 * Split what a channel reports into linked and unlinked.
 *
 * Deduplicates by id first: a cursor that shifts while a page is being read
 * (a product edited mid-scan) can return one variant twice, and counting it
 * twice would make the totals disagree with the list.
 */
export function splitUnlinked(
  listings: readonly ChannelListing[],
  linkedIds: ReadonlySet<string>,
): UnlinkedSplit {
  const seen = new Map<string, ChannelListing>();
  for (const listing of listings) {
    if (!seen.has(listing.externalListingId)) seen.set(listing.externalListingId, listing);
  }

  const unlinked: UnlinkedListing[] = [];
  let linked = 0;

  for (const listing of seen.values()) {
    if (linkedIds.has(listing.externalListingId)) {
      linked++;
      continue;
    }
    unlinked.push({ ...listing, hubCode: hubCodeOf(listing) !== undefined });
  }

  // By title, so a product's variants sit together and the list reads the way
  // the storefront's own admin does. Ids break ties so the order is stable
  // between two scans of an unchanged store.
  unlinked.sort(
    (a, b) =>
      a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) ||
      a.externalListingId.localeCompare(b.externalListingId),
  );

  return { scanned: seen.size, linked, unlinked };
}
