/**
 * Comparing a platform's own export against the ledger — pure functions, no I/O.
 *
 * ## Why this exists beside `propose`
 *
 * `propose` matches listings a connector can *enumerate* against one catalogue
 * set. A file-based channel cannot enumerate: TCGPlayer has no seller API, so the
 * only description of what it sells is the pricing export the operator
 * downloads. That export is the whole store in one file, across many sets, and
 * each row arrives already described — TCGPlayer's own product name, set and
 * product line. So the question is different: not "which of these catalogue
 * products is this listing", but "which of these rows does the hub already
 * know, and do the two agree on how many there are".
 *
 * ## Exact names only, on purpose
 *
 * The descriptions come from TCGPlayer's catalogue, which tcgcsv republishes, so
 * an item the hub took in through tcgcsv carries the *same* name and set,
 * character for character. That makes an exact comparison both possible and
 * enough. Anything looser would start inventing links for the rows where it
 * matters most — a booster pack and its booster box differ by one word — and the
 * engine's standing rule is that it proposes evidence and never resolves a tie.
 * A row with no exact match is reported as unmatched, not guessed at.
 */

/** Conditions that mean "not a single": sealed product, and goods with none. */
export const NON_SINGLE_CONDITIONS: ReadonlySet<string> = new Set(['SEALED', 'NA']);

export type CompareScope = 'non-singles' | 'all';

/** One row of the platform's export, as the connector described it. */
export interface ExportedListing {
  externalListingId: string;
  quantity: number;
  /** Cents. */
  price?: number;
  title?: string;
  setName?: string;
  productLine?: string;
  collectorNumber?: string;
  condition?: string;
  printing?: string;
  language?: string;
}

/** A catalogue product whose name matched some row's title exactly. */
export interface CatalogEntry {
  catalogItemId: string;
  name: string;
  setName: string | null;
  game: string | null;
  /** Absent where the source published none, or the item predates storing it. */
  collectorNumber?: string;
  /** The pair a link re-verifies the product by. Absent for a name-only item. */
  attribution?: { sourceKey: string; sourceId: string };
  /** Inventory held for this product, one per SKU. */
  held: HeldItem[];
}

export interface HeldItem {
  inventoryItemId: string;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  /** On hand less the reserve and other channels' fixed shares. */
  forSale: number;
  /** The listing this item is linked to on the channel being compared, if any. */
  linkedListingId: string | null;
}

/** An allocation on the channel being compared that already carries a listing id. */
export interface LinkedAllocation {
  externalListingId: string;
  inventoryItemId: string;
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  /**
   * What this channel should be listing. **This is what the file is compared
   * with**: a reserved copy is on hand and not for sale.
   */
  forSale: number;
  /** False where the channel has a fixed share or a cap, which a count cannot set. */
  settable: boolean;
  /**
   * Other channels this item drives a listing on. A count set from this file
   * is pushed to every one of them, so the operator is told before, not after.
   */
  alsoOn: string[];
}

/** A ledger item in scope, for the "held here, absent there" half. */
export interface LedgerItem {
  inventoryItemId: string;
  name: string;
  setName: string | null;
  game: string | null;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  forSale: number;
  linkedListingId: string | null;
}

export type CompareStatus = 'linked' | 'proposed' | 'ambiguous' | 'unmatched';

/**
 * How strong a name match is, in the operator's terms.
 *
 * `name-and-set` is TCGPlayer's catalogue agreeing with ours on both — as close
 * to certain as a name can be. `name` alone is offered but labelled, because a
 * product name can recur across sets (a reprinted deck, a re-released tin).
 */
export type CompareEvidence = 'name-and-set' | 'name';

export interface CompareCandidate {
  /** `inventory`: the hub holds this exact SKU. `catalog`: it knows the product but holds none. */
  kind: 'inventory' | 'catalog';
  catalogItemId: string;
  name: string;
  setName: string | null;
  game: string | null;
  collectorNumber?: string;
  evidence: CompareEvidence;
  inventoryItemId?: string;
  onHand?: number;
  forSale?: number;
  attribution?: { sourceKey: string; sourceId: string };
  /**
   * Set when the held item already drives a *different* listing on this
   * channel. One item drives at most one listing per channel, so linking would
   * be refused — said up front rather than at confirmation.
   */
  alreadyLinkedTo?: string;
}

export interface CompareRow {
  externalListingId: string;
  title: string;
  setName?: string;
  productLine?: string;
  collectorNumber?: string;
  condition?: string;
  printing?: string;
  language?: string;
  platformQuantity: number;
  platformPrice?: number;
  status: CompareStatus;
  /** For `linked`: the item the listing is linked to. */
  item?: {
    inventoryItemId: string;
    name: string;
    setName: string | null;
    onHand: number;
    forSale: number;
    settable: boolean;
    alsoOn: string[];
  };
  /** For `linked`: the platform lists a different number from what is for sale. */
  quantityDiffers?: boolean;
  /**
   * For `linked`: the platform holds fewer than are for sale — almost always a
   * sale there the hub never heard about (an in-store kiosk sale, or a pull
   * sheet not imported). Worth fixing first when the item is also on another
   * channel, which is still offering stock that has gone.
   */
  likelySold?: boolean;
  /** For `proposed` and `ambiguous`: the best-evidence candidates, best first. */
  candidates: CompareCandidate[];
}

export interface CompareResult {
  rows: CompareRow[];
  /** In scope, for sale here, not linked to any listing in this file, and not offered for one. */
  hubOnly: Array<LedgerItem & { linkedElsewhere: boolean }>;
  summary: {
    rows: number;
    linked: number;
    differing: number;
    /** Of the differing, those the platform holds fewer of — likely sales the hub missed. */
    likelySold: number;
    proposed: number;
    ambiguous: number;
    unmatched: number;
    hubOnly: number;
    /** Rows left out because the scope excluded them. */
    outOfScope: number;
  };
}

/** Lowercase and collapse whitespace: the only normalisation an exact match gets. */
export function nameKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Whether a row belongs in the comparison. A row whose condition did not parse is kept only in `all`. */
export function inScope(listing: ExportedListing, scope: CompareScope): boolean {
  if (scope === 'all') return true;
  return listing.condition !== undefined && NON_SINGLE_CONDITIONS.has(listing.condition);
}

export function compareListings(input: {
  listings: readonly ExportedListing[];
  scope: CompareScope;
  linked: readonly LinkedAllocation[];
  catalog: readonly CatalogEntry[];
  ledger: readonly LedgerItem[];
}): CompareResult {
  const linkedById = new Map(input.linked.map((a) => [a.externalListingId, a] as const));

  const catalogByName = new Map<string, CatalogEntry[]>();
  for (const entry of input.catalog) {
    const key = nameKey(entry.name);
    catalogByName.set(key, [...(catalogByName.get(key) ?? []), entry]);
  }

  const rows: CompareRow[] = [];
  const listedIds = new Set<string>();
  let outOfScope = 0;

  for (const listing of input.listings) {
    if (!inScope(listing, input.scope)) {
      outOfScope++;
      continue;
    }
    listedIds.add(listing.externalListingId);

    const base = {
      externalListingId: listing.externalListingId,
      title: listing.title ?? listing.externalListingId,
      ...(listing.setName !== undefined ? { setName: listing.setName } : {}),
      ...(listing.productLine !== undefined ? { productLine: listing.productLine } : {}),
      ...(listing.collectorNumber !== undefined
        ? { collectorNumber: listing.collectorNumber }
        : {}),
      ...(listing.condition !== undefined ? { condition: listing.condition } : {}),
      ...(listing.printing !== undefined ? { printing: listing.printing } : {}),
      ...(listing.language !== undefined ? { language: listing.language } : {}),
      platformQuantity: listing.quantity,
      ...(listing.price !== undefined ? { platformPrice: listing.price } : {}),
    };

    // The id is the link. A description that has since drifted — a product
    // renamed on TCGPlayer — does not unlink anything.
    const link = linkedById.get(listing.externalListingId);
    if (link) {
      rows.push({
        ...base,
        status: 'linked',
        item: {
          inventoryItemId: link.inventoryItemId,
          name: link.name,
          setName: link.setName,
          onHand: link.onHand,
          forSale: link.forSale,
          settable: link.settable,
          alsoOn: link.alsoOn,
        },
        quantityDiffers: link.forSale !== listing.quantity,
        likelySold: listing.quantity < link.forSale,
        candidates: [],
      });
      continue;
    }

    const candidates = candidatesFor(
      listing,
      catalogByName.get(nameKey(listing.title ?? '')) ?? [],
    );
    rows.push({ ...base, ...classify(candidates), candidates });
  }

  // An item a row is proposed onto *is* in the file, just not linked yet —
  // listing it here too would report the same product as both present and
  // missing.
  const offered = new Set(
    rows.flatMap((row) =>
      row.candidates.flatMap((c) => (c.inventoryItemId ? [c.inventoryItemId] : [])),
    ),
  );

  const hubOnly = input.ledger
    .filter((item) => item.forSale > 0)
    .filter((item) => !offered.has(item.inventoryItemId))
    .filter((item) => item.linkedListingId === null || !listedIds.has(item.linkedListingId))
    .map((item) => ({ ...item, linkedElsewhere: item.linkedListingId !== null }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const count = (status: CompareStatus) => rows.filter((r) => r.status === status).length;

  return {
    rows,
    hubOnly,
    summary: {
      rows: rows.length,
      linked: count('linked'),
      differing: rows.filter((r) => r.quantityDiffers === true).length,
      likelySold: rows.filter((r) => r.likelySold === true).length,
      proposed: count('proposed'),
      ambiguous: count('ambiguous'),
      unmatched: count('unmatched'),
      hubOnly: hubOnly.length,
      outOfScope,
    },
  };
}

/**
 * Every catalogue product with this exact name, as a candidate, at its evidence.
 *
 * A product the hub holds in the row's exact SKU becomes an `inventory`
 * candidate; one it knows but does not hold in that SKU becomes `catalog`, and
 * only when it can be re-verified — a link to a product nothing can re-fetch
 * would fail at confirmation, after the operator had already decided.
 */
function candidatesFor(
  listing: ExportedListing,
  sameName: readonly CatalogEntry[],
): CompareCandidate[] {
  const out: CompareCandidate[] = [];

  for (const entry of sameName) {
    const evidence: CompareEvidence =
      listing.setName !== undefined &&
      entry.setName !== null &&
      nameKey(entry.setName) === nameKey(listing.setName)
        ? 'name-and-set'
        : 'name';

    const describe = {
      catalogItemId: entry.catalogItemId,
      name: entry.name,
      setName: entry.setName,
      game: entry.game,
      ...(entry.collectorNumber ? { collectorNumber: entry.collectorNumber } : {}),
      evidence,
      ...(entry.attribution ? { attribution: entry.attribution } : {}),
    };

    const held = matchingSku(listing, entry.held);
    if (held) {
      out.push({
        ...describe,
        kind: 'inventory',
        inventoryItemId: held.inventoryItemId,
        onHand: held.onHand,
        forSale: held.forSale,
        ...(held.linkedListingId !== null ? { alreadyLinkedTo: held.linkedListingId } : {}),
      });
    } else if (entry.attribution && listing.condition !== undefined) {
      // Creating a SKU needs a condition, and the hub will not guess one.
      out.push({ ...describe, kind: 'catalog' });
    }
  }

  // Only the best evidence is worth showing. A name-only match beside a
  // name-and-set one is noise, not an alternative.
  const best = out.some((c) => c.evidence === 'name-and-set') ? 'name-and-set' : 'name';
  return out
    .filter((c) => c.evidence === best)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'inventory' ? -1 : 1));
}

/**
 * The held SKU this row describes, if any.
 *
 * All three dimensions must agree: an English booster box and a Japanese one are
 * different stock, and a row whose condition did not parse matches nothing
 * rather than whichever SKU happens to exist.
 */
function matchingSku(listing: ExportedListing, held: readonly HeldItem[]): HeldItem | undefined {
  if (listing.condition === undefined) return undefined;
  return held.find(
    (h) =>
      h.condition === listing.condition &&
      h.printing === (listing.printing ?? 'NORMAL') &&
      h.language === (listing.language ?? 'EN'),
  );
}

function classify(candidates: readonly CompareCandidate[]): { status: CompareStatus } {
  if (candidates.length === 0) return { status: 'unmatched' };
  // Two products with one name and one set are a real tie — reported, never
  // resolved by taking the first, for the reason `propose` gives.
  return { status: candidates.length === 1 ? 'proposed' : 'ambiguous' };
}
