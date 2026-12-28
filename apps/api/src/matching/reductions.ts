/**
 * Which of a platform's quantities are too high, and by how much — pure
 * functions, no I/O.
 *
 * A file-based platform such as TCGPlayer hears nothing about a sale made
 * elsewhere. But "it lists more than the hub has for sale" is not always that:
 * stock added on the platform and not yet counted here looks the same, and
 * lowering it would wipe the intake. So a row is only *suggested* where sales
 * on other channels account for the whole difference; the operator decides the
 * rest.
 */
import type { ExportedListing, LinkedAllocation } from './compare';

export interface ReductionRow {
  externalListingId: string;
  inventoryItemId: string;
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
  /** What the platform lists now. */
  platformQuantity: number;
  /** What it should list: for sale here, less copies held for pickup orders. */
  target: number;
  by: number;
  /** Sold on other channels recently. */
  soldElsewhere: number;
  lastSoldAt?: string;
  /** Held for pickup orders: already off the platform, still on hand here. */
  awaitingPickup: number;
  /** Sales elsewhere account for all of it. */
  suggested: boolean;
  /** Why it cannot go in a file from this export. */
  blocked?: string;
}

export interface ReductionFacts {
  awaitingPickup: ReadonlyMap<string, number>;
  soldElsewhere: ReadonlyMap<string, { quantity: number; lastAt: Date }>;
  /** Items the platform itself sold, as recorded here after the export arrived. */
  soldThereSince: ReadonlySet<string>;
  /** Listings already in a file made from this export. */
  alreadyInFile: ReadonlySet<string>;
}

export function planReductions(
  listings: readonly ExportedListing[],
  linked: readonly LinkedAllocation[],
  facts: ReductionFacts,
): ReductionRow[] {
  const byListing = new Map(linked.map((a) => [a.externalListingId, a] as const));
  const rows: ReductionRow[] = [];

  for (const listing of listings) {
    const item = byListing.get(listing.externalListingId);
    if (!item) continue;

    const awaitingPickup = facts.awaitingPickup.get(item.inventoryItemId) ?? 0;
    const target = Math.max(0, item.forSale - awaitingPickup);
    const by = listing.quantity - target;
    if (by <= 0) continue;

    const sold = facts.soldElsewhere.get(item.inventoryItemId);
    const blocked = facts.alreadyInFile.has(listing.externalListingId)
      ? 'Already in a file made from this export. Download a new export to check it.'
      : facts.soldThereSince.has(item.inventoryItemId)
        ? 'A sale there was recorded after this export arrived. Download a new export.'
        : undefined;

    rows.push({
      externalListingId: listing.externalListingId,
      inventoryItemId: item.inventoryItemId,
      name: item.name,
      setName: item.setName,
      condition: item.condition,
      printing: item.printing,
      language: item.language,
      platformQuantity: listing.quantity,
      target,
      by,
      soldElsewhere: sold?.quantity ?? 0,
      ...(sold ? { lastSoldAt: sold.lastAt.toISOString() } : {}),
      awaitingPickup,
      suggested: blocked === undefined && (sold?.quantity ?? 0) >= by,
      ...(blocked ? { blocked } : {}),
    });
  }

  const rank = (row: ReductionRow) => (row.suggested ? 0 : row.soldElsewhere > 0 ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
