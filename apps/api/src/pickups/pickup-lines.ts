import { parseCondition, toPrinting } from '@hub/connector-tcgplayer';

/**
 * Pure judgements about a pickup order's lines, the way `propose.ts` and
 * `reconcile.ts` hold theirs: no I/O, so every rule here can be tested on its own.
 */

/** Marks the hub's pickup drafts. A copy made in the admin keeps it. */
export const PICKUP_TAG = 'tcgplayer-pickup';
/** The draft attribute holding the marketplace's order number. A copy keeps it too. */
export const PICKUP_ATTRIBUTE = 'tcgplayer_order';

/**
 * The drafts that belong to one pickup: the one the hub made, and any copy of it.
 *
 * Copies matter because the counter can only load a copy — Shopify POS does not
 * show a draft an app created.
 */
export function draftsOf<T extends { draftOrderId: string; attributes?: Record<string, string> }>(
  pickup: { draftOrderId: string | null; orderNumber: string },
  drafts: readonly T[],
): T[] {
  return [...new Map(drafts.map((d) => [d.draftOrderId, d])).values()].filter(
    (d) =>
      d.draftOrderId === pickup.draftOrderId ||
      d.attributes?.[PICKUP_ATTRIBUTE] === pickup.orderNumber,
  );
}

export interface LineDimensions {
  condition: string;
  printing: string;
  language: string;
}

/**
 * The condition at the end of a line's name, as the order page writes it:
 *
 *   `Pokemon - ME: 30th Celebration: Gengar ex - 090/128 - #090/128 - Near Mint Holofoil`
 *   `… - Booster Box - Unopened`
 *   `… - Near Mint Holofoil - Japanese`
 *
 * The longer tail is tried first so a language is not mistaken for the whole of
 * it. Returns null rather than guessing: a condition is most of what a single is
 * worth.
 */
export function dimensionsFromName(name: string): LineDimensions | null {
  const parts = name.split(' - ').map((part) => part.trim());

  for (const take of [2, 1]) {
    if (parts.length <= take) continue;
    const parsed = parseCondition(parts.slice(-take).join(' - '));
    if (parsed.status === 'parsed') {
      const { condition, edition, finish, language } = parsed.value;
      return { condition, printing: toPrinting(edition, finish), language };
    }
  }
  return null;
}

export interface CandidateSku extends LineDimensions {
  inventoryItemId: string;
}

/**
 * Which held SKU a line means, among those of one catalogue product.
 *
 * Condition and printing must match. Language must too, unless exactly one SKU
 * carries that condition and printing — a Japanese-only product is often listed
 * without saying so. TCGPlayer calls every unopened thing "Unopened", while the
 * hub files a playmat or a binder as `NA`, so that pair is allowed as well.
 */
export function pickSku<T extends CandidateSku>(
  candidates: readonly T[],
  wanted: LineDimensions,
): T | null {
  const conditions = wanted.condition === 'SEALED' ? ['SEALED', 'NA'] : [wanted.condition];

  for (const condition of conditions) {
    const same = candidates.filter(
      (c) => c.condition === condition && c.printing === wanted.printing,
    );
    const exact = same.find((c) => c.language === wanted.language);
    if (exact) return exact;
    if (same.length === 1) return same[0]!;
  }
  return null;
}

/** What a stored pickup line remembers. */
export interface PickupLine {
  productId: string;
  name: string;
  quantity: number;
  /** Cents. */
  unitPrice: number;
  inventoryItemId?: string;
  /** The shop variant on the draft. Absent for a custom item. */
  shopListingId?: string;
  /** Set once the sale is in the ledger, which is when the order is checked out. */
  recorded?: boolean;
  saleKey?: string;
}

/**
 * How much of each sale on a shop order belongs to the pickup, which records it.
 *
 * Only lines the hub holds count, and only up to their quantity: if the
 * counter adds a pack of sleeves, or a second copy of something on the order,
 * that is a new sale and must still move stock.
 */
export function coverSales(
  sales: ReadonlyArray<{ externalEventId: string; externalListingId: string; quantity: number }>,
  lines: readonly PickupLine[],
): Map<string, number> {
  const remaining = new Map<string, number>();
  for (const line of lines) {
    if (!line.inventoryItemId || !line.shopListingId) continue;
    remaining.set(line.shopListingId, (remaining.get(line.shopListingId) ?? 0) + line.quantity);
  }

  const covered = new Map<string, number>();
  for (const sale of sales) {
    const left = remaining.get(sale.externalListingId) ?? 0;
    const take = Math.min(left, sale.quantity);
    if (take <= 0) continue;
    covered.set(sale.externalEventId, take);
    remaining.set(sale.externalListingId, left - take);
  }
  return covered;
}

/** Stored lines, or none if the column holds something else. */
export function readLines(json: string): PickupLine[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as PickupLine[]) : [];
  } catch {
    return [];
  }
}
