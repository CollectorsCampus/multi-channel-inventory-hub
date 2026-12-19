/**
 * Find a second channel's listings for items already linked on a first.
 *
 * The TCGPlayer comparison ends with hub items that drive a TCGPlayer listing.
 * Many of the same products are on the Shopify storefront under titles nobody
 * has linked. This runs the existing evidence ladder (`scoreCandidates`) the
 * other way round — every unlinked storefront listing against those items —
 * and reports, per *item*, the listing it most resembles.
 *
 * Pure, like `propose.ts` and `compare.ts`; the service does the I/O.
 *
 * The rule that shapes it is `propose`'s, in both directions: **a tie is never
 * resolved.** An item two listings resemble equally is `ambiguous`, and so is
 * an item whose best listing resembles another item just as well — offering it
 * as `proposed` would let a bulk run link one listing to the first item and
 * then refuse the second, or worse, link the wrong one first.
 */
import type { ChannelListing } from '@hub/connector-sdk';
import { hubCodeOf, parseSkuCode } from '../inventory/sku-code';
import { scoreCandidates, type MatchCandidate, type MatchTarget } from './propose';

const CONFIDENCE_RANK = { certain: 0, probable: 1, possible: 2 } as const;

/** One hub item to look for. `target.id` is the inventory item id. */
export interface CrossLinkItem {
  target: MatchTarget;
  /** The item's SKU dimensions, so a hub code naming another condition does not count. */
  condition: string;
  printing: string;
  language: string;
}

export interface CrossLinkMatch {
  listing: ChannelListing;
  candidate: MatchCandidate;
  /** This listing resembles another item at least as well; linking it here is a choice. */
  contested: boolean;
}

export interface CrossLinkProposal {
  itemId: string;
  /** `proposed`: one clear listing. `ambiguous`: the operator picks. */
  status: 'proposed' | 'ambiguous';
  /** Best first. One for `proposed`; every tied listing for `ambiguous`. */
  matches: CrossLinkMatch[];
}

function better(a: MatchCandidate, b: MatchCandidate): number {
  return CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] || b.overlap - a.overlap;
}

function ties(a: MatchCandidate, b: MatchCandidate): boolean {
  return a.confidence === b.confidence && Math.abs(a.overlap - b.overlap) < 1e-9;
}

export function crossLink(
  listings: readonly ChannelListing[],
  items: readonly CrossLinkItem[],
  alreadyLinked: ReadonlySet<string>,
): { proposals: CrossLinkProposal[]; notFound: string[] } {
  const byId = new Map(items.map((item) => [item.target.id, item]));
  const targets = items.map((item) => item.target);
  const edges = new Map<string, CrossLinkMatch[]>();

  for (const listing of listings) {
    if (alreadyLinked.has(listing.externalListingId)) continue;

    const code = parseSkuCode(hubCodeOf(listing));
    const candidates = scoreCandidates(listing, targets).filter((candidate) => {
      // A hub code names one SKU of a product. The product id alone would tie
      // the Near Mint and the Damaged copy; the code says which, so use it.
      if (candidate.reason !== 'hub-sku' || !code) return true;
      const item = byId.get(candidate.target.id)!;
      return (
        item.condition === code.condition &&
        item.printing === code.printing &&
        item.language === code.language
      );
    });

    const best = candidates[0];
    if (!best) continue;

    // Only the listing's best evidence counts. A storefront title that merely
    // contains a short item name ("Booster Pack") is not a candidate for that
    // item when it names another one outright.
    const top = candidates.filter((candidate) => ties(candidate, best));
    const contested = top.length > 1;
    for (const candidate of top) {
      const list = edges.get(candidate.target.id) ?? [];
      list.push({ listing, candidate, contested });
      edges.set(candidate.target.id, list);
    }
  }

  const proposals: CrossLinkProposal[] = [];
  const notFound: string[] = [];

  for (const item of items) {
    const found = edges.get(item.target.id);
    if (!found || found.length === 0) {
      notFound.push(item.target.id);
      continue;
    }

    found.sort((a, b) => better(a.candidate, b.candidate));
    const lead = found[0]!;
    const tied = found.filter((match) => ties(match.candidate, lead.candidate));

    if (tied.length === 1 && !lead.contested) {
      proposals.push({ itemId: item.target.id, status: 'proposed', matches: [lead] });
    } else {
      proposals.push({ itemId: item.target.id, status: 'ambiguous', matches: tied });
    }
  }

  return { proposals, notFound };
}
