/**
 * What listing every single would mean, card by card — pure, no I/O.
 *
 * A store already holds many of them: drafts made earlier, sold out and hidden.
 * Those are found by the hub's code on the listing and linked, never made
 * again, and a card whose product is there gets a variant on it.
 */
import type { ChannelListing } from '@hub/connector-sdk';
import { encodeSkuCode, hubCodeOf, HUB_SOURCE_KEY, parseSkuCode } from '../inventory/sku-code';
import { nameKey } from '../matching/compare';

export interface SingleForSale {
  inventoryItemId: string;
  /** What the product would be called: the card and its set. */
  title: string;
  skuId: string;
  condition: string;
  printing: string;
  language: string;
  refs: ReadonlyArray<{ source: string; externalId: string }>;
  /** What this channel would be offered. Nothing to list at 0. */
  forSale: number;
  /** The listing this channel already drives for it. */
  linkedListingId?: string;
  /** Cents to sell a new listing for, where the operator has set one anywhere. */
  price?: number;
  /** The channel's minimum for this card, where it differs by rarity. */
  floorCents?: number;
}

export type SinglesEntry =
  /** Linked here already, but not on sale. Only acted on when asked to publish. */
  | { kind: 'draft'; inventoryItemId: string; listingId: string }
  /** The store has this exact card and condition. */
  | { kind: 'existing'; inventoryItemId: string; listingId: string; price?: number }
  /** The store has the card, not this condition. */
  | { kind: 'variant'; inventoryItemId: string; siblingId: string; price: number }
  | { kind: 'new'; inventoryItemId: string; price: number };

export interface SinglesListingPlan {
  entries: SinglesEntry[];
  /** Linked and on sale, so there is nothing to do. */
  onSale: number;
  skipped: Array<{ inventoryItemId: string; title: string; reason: string }>;
}

export function planSingles(
  items: readonly SingleForSale[],
  listings: readonly ChannelListing[],
  /** Listings some item on this channel already drives. */
  driven: ReadonlySet<string>,
  floorCents = 0,
): SinglesListingPlan {
  const byId = new Map(listings.map((l) => [l.externalListingId, l]));
  const byCode = new Map<string, ChannelListing[]>();
  /** `source:id` → one listing of that card, whatever its condition. */
  const byCard = new Map<string, string>();
  const titles = new Set<string>();

  for (const listing of listings) {
    const code = hubCodeOf(listing);
    const parsed = parseSkuCode(code);
    if (code && parsed) {
      byCode.set(code, [...(byCode.get(code) ?? []), listing]);
      byCard.set(`${parsed.sourceKey}:${parsed.sourceId}`, listing.externalListingId);
    }
    // A platform titles a variant "<product> - <option>", so every prefix that
    // ends at a separator is a possible product name.
    const parts = listing.title.split(' - ');
    for (let end = 1; end <= parts.length; end++) {
      titles.add(nameKey(parts.slice(0, end).join(' - ')));
    }
  }

  const plan: SinglesListingPlan = { entries: [], onSale: 0, skipped: [] };
  const taken = new Set(driven);

  for (const item of items) {
    if (item.forSale <= 0) continue;
    const { inventoryItemId } = item;
    const skip = (reason: string) =>
      plan.skipped.push({ inventoryItemId, title: item.title, reason });

    if (item.linkedListingId) {
      if (byId.get(item.linkedListingId)?.active === false) {
        plan.entries.push({ kind: 'draft', inventoryItemId, listingId: item.linkedListingId });
      } else {
        plan.onSale++;
      }
      continue;
    }

    // Under every id the card is known by: a listing made when another source
    // was the card's only one carries that source's code.
    const refs = item.refs.length
      ? item.refs
      : [{ source: HUB_SOURCE_KEY, externalId: item.skuId }];
    const codes = refs.map((ref) =>
      encodeSkuCode({
        sourceKey: ref.source,
        sourceId: ref.externalId,
        condition: item.condition,
        printing: item.printing,
        language: item.language,
      }),
    );
    const exact = [...new Set(codes.flatMap((code) => byCode.get(code) ?? []))];

    if (exact.length > 1) {
      skip('Two listings on the store carry this card’s code. Remove one first.');
      continue;
    }
    if (exact[0]) {
      const listingId = exact[0].externalListingId;
      if (taken.has(listingId)) {
        skip('Its listing is already linked to another item.');
        continue;
      }
      taken.add(listingId);
      plan.entries.push({
        kind: 'existing',
        inventoryItemId,
        listingId,
        ...(exact[0].price !== undefined ? { price: exact[0].price } : {}),
      });
      continue;
    }

    if (item.price === undefined) {
      skip('No price to list it at.');
      continue;
    }
    const price = Math.max(item.price, item.floorCents ?? floorCents);

    const siblingId = refs
      .map((ref) => byCard.get(`${ref.source}:${ref.externalId}`))
      .find((id) => id !== undefined);
    if (siblingId) {
      plan.entries.push({ kind: 'variant', inventoryItemId, siblingId, price });
    } else if (titles.has(nameKey(item.title))) {
      skip('A product of this name is on the store without the hub’s code. Link it first.');
    } else {
      plan.entries.push({ kind: 'new', inventoryItemId, price });
    }
  }

  return plan;
}
