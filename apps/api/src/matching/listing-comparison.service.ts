import { BadRequestException, Injectable } from '@nestjs/common';
import { hasCapability, type ChannelListing, type ImportProblem } from '@hub/connector-sdk';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { pickAttribution } from '../catalog/catalog.service';
import { MinIntervalLimiter, intervalFor } from '../catalog/rate-limiter';
import { computeListedQuantity, computePool, type AllocationView } from '../inventory/allocation';
import { crossLink, type CrossLinkItem } from './cross-link';
import { planReductions, type ReductionFacts, type ReductionRow } from './reductions';
import { readLines } from '../pickups/pickup-lines';
import {
  NON_SINGLE_CONDITIONS,
  compareListings,
  inScope,
  type CatalogEntry,
  type CompareResult,
  type CompareScope,
  type ExportedListing,
  type LedgerItem,
  type LinkedAllocation,
} from './compare';

/**
 * How many names go into one `IN (...)` list.
 *
 * SQLite caps a statement at 999 bound parameters, and the schema stays portable
 * (rule 2), so a whole store's export is looked up in chunks rather than in one
 * list that works on PostgreSQL and fails everywhere else.
 */
const NAME_CHUNK = 400;

/** What is needed to work out how many of an item are for sale. */
export const QUANTITIES = {
  quantityOnHand: true,
  reserveQuantity: true,
  allocations: {
    select: {
      id: true,
      channelInstanceId: true,
      mode: true,
      quantityAllocated: true,
      maxQuantity: true,
      externalListingId: true,
    },
  },
} as const;

interface Quantities {
  quantityOnHand: number;
  reserveQuantity: number;
  allocations: Array<{
    id: string;
    channelInstanceId: string;
    mode: string;
    quantityAllocated: number | null;
    maxQuantity: number | null;
    externalListingId: string | null;
  }>;
}

/**
 * How many of an item a channel should be listing: its own share where it has
 * one, else the pool a new link would list. Never simply what is on hand.
 */
export function saleQuantity(item: Quantities, channelInstanceId: string) {
  const allocations = item.allocations as Array<AllocationView & Quantities['allocations'][number]>;
  const own = allocations.find((a) => a.channelInstanceId === channelInstanceId);
  const pool = computePool({
    quantityOnHand: item.quantityOnHand,
    reserveQuantity: item.reserveQuantity,
    allocations,
  });
  const cap = own?.maxQuantity ?? null;
  return {
    onHand: item.quantityOnHand,
    forSale: own ? computeListedQuantity(own, pool) : pool,
    settable: own?.mode !== 'fixed' && (cap === null || pool <= cap),
    linkedListingId: own?.externalListingId ?? null,
  };
}

/** How far back a sale elsewhere explains a platform still listing the card. */
const SOLD_WINDOW_DAYS = 30;

/** The activity-log operation recording a file of reductions. */
export const REDUCTIONS_OPERATION = 'reductions.export';

export interface ComparisonReport extends CompareResult {
  /** Linked listings holding more than they should. Covers singles whatever the scope. */
  reductions: ReductionRow[];
  filename: string;
  scope: CompareScope;
  problems: ImportProblem[];
}

function decodePayload(payload: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(payload ?? '{}');
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * A platform's own export, compared against the ledger. Reads only.
 *
 * For a channel that cannot be enumerated — TCGPlayer, where the export is the
 * only description of the store — this is what `propose` is for Shopify: the
 * screen that finds listings the hub does not drive yet and offers a link for
 * each. Linking is a separate, explicit request (`confirm` or `linkItem`), and
 * nothing here writes: a comparison the operator only meant to read must never
 * have moved anything.
 */
/** Storefront listings read per page, and the most pages a run will read. */
const CROSS_PAGE_SIZE = 250;
const CROSS_MAX_PAGES = 40;
/** Live quantities are asked for in batches this size, as reconciliation does. */
const LIVE_BATCH = 100;

export interface CrossLinkListing {
  externalListingId: string;
  title: string;
  sku?: string;
  /** What the channel shows now, where it can say. Linking replaces it with the hub's count. */
  quantity?: number;
  price?: number;
  confidence: 'certain' | 'probable' | 'possible';
  reason: string;
  detail: string;
  /** Resembles another item at least as well. */
  contested: boolean;
}

export interface CrossLinkRow {
  inventoryItemId: string;
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  /** What linking would list: on hand less the reserve and fixed shares. */
  forSale: number;
  /** The listing that brought the item here, on the channel it was linked from. */
  fromListingId: string;
  status: 'proposed' | 'ambiguous';
  listings: CrossLinkListing[];
}

export interface CrossLinkReport {
  channel: { id: string; name: string };
  from: { id: string; name: string };
  /** Items linked on the first channel and not yet on this one. */
  checked: number;
  /** Items linked on both already — nothing to do. */
  alreadyLinked: number;
  listingsScanned: number;
  /** Whether `quantity` was available at all; a channel that cannot report it leaves it absent. */
  quantitiesKnown: boolean;
  rows: CrossLinkRow[];
  notFound: number;
}

@Injectable()
export class ListingComparisonService {
  private readonly limiter = new MinIntervalLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
  ) {}

  async compare(
    channelInstanceId: string,
    file: { filename: string; content: Buffer },
    scope: CompareScope,
    receivedAt: Date = new Date(),
  ): Promise<ComparisonReport> {
    const { connector, ctx, displayName } = await this.channels.resolve(channelInstanceId);

    if (!hasCapability(connector.capabilities, 'inventory.import')) {
      throw new BadRequestException(
        `${connector.displayName} has no inventory export to compare, so "${displayName}" ` +
          `cannot be compared this way. Use matching instead.`,
      );
    }

    // The connector parses its own file format; the core never learns it.
    const parsed = await connector.importInventory!(ctx, file);

    const listings: ExportedListing[] = parsed.records.map((record) => ({
      externalListingId: record.externalListingId,
      quantity: record.quantity,
      ...(record.price !== undefined ? { price: record.price } : {}),
      ...(record.description
        ? {
            title: record.description.title,
            ...(record.description.setName !== undefined
              ? { setName: record.description.setName }
              : {}),
            ...(record.description.productLine !== undefined
              ? { productLine: record.description.productLine }
              : {}),
            ...(record.description.collectorNumber !== undefined
              ? { collectorNumber: record.description.collectorNumber }
              : {}),
            ...(record.description.condition !== undefined
              ? { condition: record.description.condition }
              : {}),
            ...(record.description.printing !== undefined
              ? { printing: record.description.printing }
              : {}),
            ...(record.description.language !== undefined
              ? { language: record.description.language }
              : {}),
          }
        : {}),
    }));

    const scoped = listings.filter((l) => inScope(l, scope));

    const [linked, catalog, ledger] = await Promise.all([
      this.linkedAllocations(channelInstanceId),
      this.catalogByTitle(channelInstanceId, scoped),
      this.ledgerInScope(channelInstanceId, scope),
    ]);

    return {
      filename: file.filename,
      scope,
      problems: parsed.problems,
      ...compareListings({ listings, scope, linked, catalog, ledger }),
      reductions: planReductions(
        listings,
        linked,
        await this.reductionFacts(channelInstanceId, receivedAt),
      ),
    };
  }

  private async reductionFacts(
    channelInstanceId: string,
    receivedAt: Date,
  ): Promise<ReductionFacts> {
    const since = new Date(Date.now() - SOLD_WINDOW_DAYS * 86_400_000);
    const [allocations, sales, pickups, files] = await Promise.all([
      this.prisma.channelAllocation.findMany({
        where: { externalListingId: { not: null } },
        select: { inventoryItemId: true, channelInstanceId: true, externalListingId: true },
      }),
      this.prisma.syncEvent.findMany({
        where: {
          direction: 'inbound',
          entityType: 'order',
          operation: 'sale',
          ts: { gte: receivedAt < since ? receivedAt : since },
          // An oversold sale was applied; an unlinked one carries a detail.
          OR: [{ outcome: 'ok' }, { outcome: 'conflict', detail: null }],
        },
        select: { channelInstanceId: true, payload: true, ts: true },
      }),
      this.prisma.pickupOrder.findMany({
        where: {
          sourceChannelInstanceId: channelInstanceId,
          status: { in: ['creating', 'open', 'completing'] },
        },
        select: { lines: true },
      }),
      this.prisma.syncEvent.findMany({
        where: {
          channelInstanceId,
          operation: REDUCTIONS_OPERATION,
          ts: { gte: receivedAt },
        },
        select: { payload: true },
      }),
    ]);

    const itemOf = new Map(
      allocations.map((a) => [`${a.channelInstanceId}\n${a.externalListingId}`, a.inventoryItemId]),
    );
    const soldElsewhere = new Map<string, { quantity: number; lastAt: Date }>();
    const soldThereSince = new Set<string>();

    for (const event of sales) {
      const body = decodePayload(event.payload);
      const sale = body.sale as { externalListingId?: string; quantity?: number } | undefined;
      const itemId =
        (body.inventoryItemId as string | undefined) ??
        itemOf.get(`${event.channelInstanceId}\n${sale?.externalListingId}`);
      if (!itemId || !sale?.quantity) continue;

      if (event.channelInstanceId === channelInstanceId) {
        if (event.ts > receivedAt) soldThereSince.add(itemId);
        continue;
      }
      if (event.ts < since) continue;
      const seen = soldElsewhere.get(itemId);
      soldElsewhere.set(itemId, {
        quantity: (seen?.quantity ?? 0) + sale.quantity,
        lastAt: seen && seen.lastAt > event.ts ? seen.lastAt : event.ts,
      });
    }

    const awaitingPickup = new Map<string, number>();
    for (const line of pickups.flatMap((p) => readLines(p.lines))) {
      if (!line.inventoryItemId || line.recorded) continue;
      awaitingPickup.set(
        line.inventoryItemId,
        (awaitingPickup.get(line.inventoryItemId) ?? 0) + line.quantity,
      );
    }

    const alreadyInFile = new Set(
      files.flatMap((f) => (decodePayload(f.payload).listingIds as string[] | undefined) ?? []),
    );

    return { awaitingPickup, soldElsewhere, soldThereSince, alreadyInFile };
  }

  /** Every allocation on this channel that already carries a listing id. */
  private async linkedAllocations(channelInstanceId: string): Promise<LinkedAllocation[]> {
    const rows = await this.prisma.channelAllocation.findMany({
      where: { channelInstanceId, externalListingId: { not: null } },
      select: {
        externalListingId: true,
        inventoryItem: {
          select: {
            id: true,
            quantityOnHand: true,
            reserveQuantity: true,
            sku: {
              select: {
                condition: true,
                printing: true,
                language: true,
                catalogItem: { select: { name: true, setName: true } },
              },
            },
            allocations: {
              select: {
                ...QUANTITIES.allocations.select,
                channelInstance: { select: { displayName: true, connectorKey: true } },
              },
            },
          },
        },
      },
    });

    return rows.map((row) => {
      const { onHand, forSale, settable } = saleQuantity(row.inventoryItem, channelInstanceId);
      return {
        externalListingId: row.externalListingId!,
        inventoryItemId: row.inventoryItem.id,
        name: row.inventoryItem.sku.catalogItem.name,
        setName: row.inventoryItem.sku.catalogItem.setName,
        condition: row.inventoryItem.sku.condition,
        printing: row.inventoryItem.sku.printing,
        language: row.inventoryItem.sku.language,
        onHand,
        forSale,
        settable,
        alsoOn: row.inventoryItem.allocations
          .filter((a) => a.channelInstanceId !== channelInstanceId && a.externalListingId !== null)
          .map((a) => `${a.channelInstance.displayName} (${a.channelInstance.connectorKey})`),
      };
    });
  }

  /**
   * Catalogue products named exactly as some row is, with what the hub holds of each.
   *
   * Looked up on `searchName`, the lowercased name every writer stores, so the
   * index does the work. Both the lowercased title and its whitespace-collapsed
   * form are asked for; `compareListings` then decides which of them truly match.
   */
  private async catalogByTitle(
    channelInstanceId: string,
    listings: readonly ExportedListing[],
  ): Promise<CatalogEntry[]> {
    const names = new Set<string>();
    for (const listing of listings) {
      if (!listing.title) continue;
      const lower = listing.title.trim().toLowerCase();
      names.add(lower);
      names.add(lower.replace(/\s+/g, ' '));
    }

    const all = [...names];
    const entries: CatalogEntry[] = [];

    for (let i = 0; i < all.length; i += NAME_CHUNK) {
      const rows = await this.prisma.catalogItem.findMany({
        where: { searchName: { in: all.slice(i, i + NAME_CHUNK) } },
        select: {
          id: true,
          name: true,
          setName: true,
          game: true,
          collectorNumber: true,
          externalRefs: { select: { source: true, externalId: true } },
          skus: {
            select: {
              condition: true,
              printing: true,
              language: true,
              inventory: { select: { id: true, ...QUANTITIES } },
            },
          },
        },
      });

      for (const row of rows) {
        const attribution = pickAttribution(row.externalRefs);
        entries.push({
          catalogItemId: row.id,
          name: row.name,
          setName: row.setName,
          game: row.game,
          ...(row.collectorNumber ? { collectorNumber: row.collectorNumber } : {}),
          ...(attribution
            ? { attribution: { sourceKey: attribution.source, sourceId: attribution.externalId } }
            : {}),
          held: row.skus.flatMap((sku) =>
            sku.inventory
              ? [
                  {
                    inventoryItemId: sku.inventory.id,
                    condition: sku.condition,
                    printing: sku.printing,
                    language: sku.language,
                    ...saleQuantity(sku.inventory, channelInstanceId),
                  },
                ]
              : [],
          ),
        });
      }
    }

    return entries;
  }

  /** Ledger items in scope that hold stock, for "held here, not on the platform". */
  private async ledgerInScope(
    channelInstanceId: string,
    scope: CompareScope,
  ): Promise<LedgerItem[]> {
    const rows = await this.prisma.inventoryItem.findMany({
      where: {
        quantityOnHand: { gt: 0 },
        ...(scope === 'non-singles'
          ? { sku: { condition: { in: [...NON_SINGLE_CONDITIONS] } } }
          : {}),
      },
      select: {
        id: true,
        ...QUANTITIES,
        sku: {
          select: {
            condition: true,
            printing: true,
            language: true,
            catalogItem: { select: { name: true, setName: true, game: true } },
          },
        },
      },
    });

    return rows.map((row) => ({
      inventoryItemId: row.id,
      name: row.sku.catalogItem.name,
      setName: row.sku.catalogItem.setName,
      game: row.sku.catalogItem.game,
      condition: row.sku.condition,
      printing: row.sku.printing,
      language: row.sku.language,
      ...saleQuantity(row, channelInstanceId),
    }));
  }

  /**
   * Find this channel's listings for items already linked on another channel.
   *
   * Reads only. The other channel is the one a comparison has just linked —
   * TCGPlayer — and this one is a storefront that can list what it sells.
   * Linking a proposal goes through `/match/link-item` like any other link.
   */
  async crossLink(channelInstanceId: string, fromChannelId: string): Promise<CrossLinkReport> {
    if (fromChannelId === channelInstanceId) {
      throw new BadRequestException('Pick a different channel to find these items on.');
    }

    const from = await this.prisma.channelInstance.findUnique({
      where: { id: fromChannelId },
      select: { id: true, displayName: true },
    });
    if (!from) throw new BadRequestException(`Channel ${fromChannelId} not found.`);

    const { connector, ctx, displayName } = await this.channels.resolve(channelInstanceId);
    if (!hasCapability(connector.capabilities, 'listing.enumerate')) {
      throw new BadRequestException(
        `"${displayName}" cannot list what it already sells, so there is nothing to search.`,
      );
    }

    const linkedThere = await this.prisma.channelAllocation.findMany({
      where: { channelInstanceId: fromChannelId, externalListingId: { not: null } },
      select: {
        externalListingId: true,
        inventoryItem: {
          select: {
            id: true,
            ...QUANTITIES,
            sku: {
              select: {
                id: true,
                condition: true,
                printing: true,
                language: true,
                catalogItem: {
                  select: {
                    name: true,
                    setName: true,
                    game: true,
                    externalRefs: { select: { source: true, externalId: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    const pending = linkedThere.filter(
      (row) =>
        !row.inventoryItem.allocations.some(
          (a) => a.channelInstanceId === channelInstanceId && a.externalListingId !== null,
        ),
    );
    const alreadyLinked = linkedThere.length - pending.length;

    const listings: ChannelListing[] = [];
    if (pending.length > 0) {
      const gap = intervalFor(connector.rateLimit);
      let cursor: string | undefined;
      let pages = 0;
      do {
        if (++pages > CROSS_MAX_PAGES) {
          // Refused, not truncated: a partial scan would report items as missing
          // from the storefront that are simply on a page never read.
          throw new BadRequestException(
            `"${displayName}" has more than ${CROSS_MAX_PAGES * CROSS_PAGE_SIZE} listings, ` +
              `more than one run will read.`,
          );
        }
        const page = await this.limiter.run(connector.key, gap, () =>
          connector.enumerateListings!(ctx, {
            limit: CROSS_PAGE_SIZE,
            ...(cursor !== undefined ? { cursor } : {}),
          }),
        );
        listings.push(...page.listings);
        cursor = page.nextCursor;
      } while (cursor !== undefined);
    }

    const channelLinked = await this.prisma.channelAllocation.findMany({
      where: { channelInstanceId, externalListingId: { not: null } },
      select: { externalListingId: true },
    });
    const taken = new Set(channelLinked.map((row) => row.externalListingId!));

    const items: CrossLinkItem[] = pending.map(({ inventoryItem: item }) => {
      const catalog = item.sku.catalogItem;
      const externalIds: Record<string, string> = { hub: item.sku.id };
      for (const ref of catalog.externalRefs) externalIds[ref.source] = ref.externalId;
      return {
        target: {
          id: item.id,
          name: catalog.name,
          ...(catalog.setName ? { setName: catalog.setName } : {}),
          ...(catalog.game ? { game: catalog.game } : {}),
          externalIds,
          skuId: item.sku.id,
        },
        condition: item.sku.condition,
        printing: item.sku.printing,
        language: item.sku.language,
      };
    });

    const { proposals, notFound } = crossLink(listings, items, taken);

    // What the storefront shows now, for every listing offered — linking sets it
    // to the hub's count, and the operator should see both before choosing.
    const live = new Map<string, { quantity: number; price?: number }>();
    const quantitiesKnown = hasCapability(connector.capabilities, 'reconcile');
    if (quantitiesKnown) {
      const ids = [
        ...new Set(proposals.flatMap((p) => p.matches.map((m) => m.listing.externalListingId))),
      ];
      const gap = intervalFor(connector.rateLimit);
      for (let i = 0; i < ids.length; i += LIVE_BATCH) {
        const batch = ids.slice(i, i + LIVE_BATCH);
        const states = await this.limiter.run(connector.key, gap, () =>
          connector.fetchLiveState!(ctx, batch),
        );
        for (const state of states) {
          live.set(state.externalListingId, {
            quantity: state.quantity,
            ...(state.price !== undefined ? { price: state.price } : {}),
          });
        }
      }
    }

    const pendingById = new Map(pending.map((row) => [row.inventoryItem.id, row]));
    const rows: CrossLinkRow[] = proposals.map((proposal) => {
      const row = pendingById.get(proposal.itemId)!;
      const item = row.inventoryItem;
      return {
        inventoryItemId: item.id,
        name: item.sku.catalogItem.name,
        setName: item.sku.catalogItem.setName,
        condition: item.sku.condition,
        printing: item.sku.printing,
        language: item.sku.language,
        onHand: item.quantityOnHand,
        forSale: saleQuantity(item, channelInstanceId).forSale,
        fromListingId: row.externalListingId!,
        status: proposal.status,
        listings: proposal.matches.map(({ listing, candidate, contested }) => {
          const state = live.get(listing.externalListingId);
          const price = state?.price ?? listing.price;
          return {
            externalListingId: listing.externalListingId,
            title: listing.title,
            ...(listing.sku ? { sku: listing.sku } : {}),
            ...(state ? { quantity: state.quantity } : {}),
            ...(price !== undefined ? { price } : {}),
            confidence: candidate.confidence,
            reason: candidate.reason,
            detail: candidate.detail,
            contested,
          };
        }),
      };
    });

    rows.sort((a, b) => a.name.localeCompare(b.name));

    return {
      channel: { id: channelInstanceId, name: displayName },
      from: { id: from.id, name: from.displayName },
      checked: pending.length,
      alreadyLinked,
      listingsScanned: listings.length,
      quantitiesKnown,
      rows,
      notFound: notFound.length,
    };
  }
}
