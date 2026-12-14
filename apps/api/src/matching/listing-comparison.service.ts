import { BadRequestException, Injectable } from '@nestjs/common';
import { hasCapability, type ImportProblem } from '@hub/connector-sdk';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { pickAttribution } from '../catalog/catalog.service';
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

export interface ComparisonReport extends CompareResult {
  filename: string;
  scope: CompareScope;
  problems: ImportProblem[];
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
@Injectable()
export class ListingComparisonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
  ) {}

  async compare(
    channelInstanceId: string,
    file: { filename: string; content: Buffer },
    scope: CompareScope,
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
    };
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
            sku: {
              select: { condition: true, catalogItem: { select: { name: true, setName: true } } },
            },
            allocations: {
              where: {
                channelInstanceId: { not: channelInstanceId },
                externalListingId: { not: null },
              },
              select: { channelInstance: { select: { displayName: true, connectorKey: true } } },
            },
          },
        },
      },
    });

    return rows.map((row) => ({
      externalListingId: row.externalListingId!,
      inventoryItemId: row.inventoryItem.id,
      name: row.inventoryItem.sku.catalogItem.name,
      setName: row.inventoryItem.sku.catalogItem.setName,
      condition: row.inventoryItem.sku.condition,
      onHand: row.inventoryItem.quantityOnHand,
      alsoOn: row.inventoryItem.allocations.map(
        (a) => `${a.channelInstance.displayName} (${a.channelInstance.connectorKey})`,
      ),
    }));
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
          externalRefs: { select: { source: true, externalId: true } },
          skus: {
            select: {
              condition: true,
              printing: true,
              language: true,
              inventory: {
                select: {
                  id: true,
                  quantityOnHand: true,
                  allocations: {
                    where: { channelInstanceId },
                    select: { externalListingId: true },
                  },
                },
              },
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
                    onHand: sku.inventory.quantityOnHand,
                    linkedListingId: sku.inventory.allocations[0]?.externalListingId ?? null,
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
        quantityOnHand: true,
        sku: {
          select: {
            condition: true,
            catalogItem: { select: { name: true, setName: true, game: true } },
          },
        },
        allocations: { where: { channelInstanceId }, select: { externalListingId: true } },
      },
    });

    return rows.map((row) => ({
      inventoryItemId: row.id,
      name: row.sku.catalogItem.name,
      setName: row.sku.catalogItem.setName,
      game: row.sku.catalogItem.game,
      condition: row.sku.condition,
      onHand: row.quantityOnHand,
      linkedListingId: row.allocations[0]?.externalListingId ?? null,
    }));
  }
}
