import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { hasCapability, type ChannelListing } from '@hub/connector-sdk';
import { TCGPLAYER_CONNECTOR_KEY } from '@hub/connector-tcgplayer';
// Value imports, not `import type`: Nest reads them to inject (rule 7).
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory, type ResolvedChannel } from '../connectors/channel-context.service';
import { InventoryService } from '../inventory/inventory.service';
import { ListingCreationService, titleFor } from './listing-creation.service';
import { MinIntervalLimiter, intervalFor } from '../catalog/rate-limiter';
import { floorFor, parseRepricingPolicy } from '../pricing/repricing';
import { NON_SINGLE_CONDITIONS } from '../matching/compare';
import { QUANTITIES, saleQuantity } from '../matching/listing-comparison.service';
import { planSingles, type SingleForSale, type SinglesEntry } from './singles-plan';

/** Cards one request handles: few enough to answer well inside a proxy's timeout. */
export const SINGLES_BATCH = 10;
const PAGE_SIZE = 250;
const MAX_PAGES = 40;

export interface SinglesCheck {
  planId: string;
  /** Already on the store: only need linking. */
  existing: number;
  /** A new condition on a product already there. */
  variants: number;
  /** New products. */
  create: number;
  /** Linked but still drafts. */
  drafts: number;
  onSale: number;
  skipped: Array<{ title: string; reason: string }>;
}

export interface SinglesBatch {
  /** Where the next request starts, out of `total`. */
  next: number;
  total: number;
  linked: number;
  created: number;
  variants: number;
  published: number;
  problems: Array<{ title: string; message: string }>;
}

interface StoredPlan {
  id: string;
  entries: SinglesEntry[];
  titles: Map<string, string>;
}

/**
 * Every single in stock onto the storefront, when the operator asks for it.
 *
 * Still never automatic: a check that writes nothing, then a run the operator
 * starts. The check reads the whole store once and is kept here, so each batch
 * does not read it again; a restart loses it and the screen asks for another.
 */
@Injectable()
export class SinglesListingService {
  private readonly logger = new Logger(SinglesListingService.name);
  private readonly limiter = new MinIntervalLimiter();
  private readonly plans = new Map<string, StoredPlan>();
  /** One batch per channel at a time, or two could make the same product twice. */
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
    private readonly inventory: InventoryService,
    private readonly creation: ListingCreationService,
  ) {}

  async check(channelInstanceId: string): Promise<SinglesCheck> {
    const channel = await this.resolve(channelInstanceId);
    const listings = await this.enumerate(channel);
    const items = await this.singles(channelInstanceId);

    const driven = await this.prisma.channelAllocation.findMany({
      where: { channelInstanceId, externalListingId: { not: null } },
      select: { externalListingId: true },
    });

    const plan = planSingles(items, listings, new Set(driven.map((row) => row.externalListingId!)));

    // Linking first: it is quick, and each card linked is one more the grouping
    // can put a condition beside.
    const order = { draft: 0, existing: 1, variant: 2, new: 3 };
    plan.entries.sort((a, b) => order[a.kind] - order[b.kind]);

    const id = randomUUID();
    this.plans.set(channelInstanceId, {
      id,
      entries: plan.entries,
      titles: new Map(items.map((item) => [item.inventoryItemId, item.title])),
    });

    const count = (kind: SinglesEntry['kind']) =>
      plan.entries.filter((e) => e.kind === kind).length;
    return {
      planId: id,
      existing: count('existing'),
      variants: count('variant'),
      create: count('new'),
      drafts: count('draft'),
      onSale: plan.onSale,
      skipped: plan.skipped.map(({ title, reason }) => ({ title, reason })),
    };
  }

  async run(
    channelInstanceId: string,
    request: { planId: string; from: number; publish: boolean },
    actorUserId?: string,
  ): Promise<SinglesBatch> {
    const before = this.queue.get(channelInstanceId) ?? Promise.resolve();
    const batch = before
      .catch(() => undefined)
      .then(() => this.runBatch(channelInstanceId, request, actorUserId));
    this.queue.set(channelInstanceId, batch);
    return batch;
  }

  private async runBatch(
    channelInstanceId: string,
    request: { planId: string; from: number; publish: boolean },
    actorUserId: string | undefined,
  ): Promise<SinglesBatch> {
    const plan = this.plans.get(channelInstanceId);
    if (!plan || plan.id !== request.planId) {
      throw new BadRequestException('That check is out of date. Check the store again.');
    }
    const channel = await this.resolve(channelInstanceId);
    if (request.publish && !hasCapability(channel.connector.capabilities, 'listing.status')) {
      throw new BadRequestException(`"${channel.displayName}" cannot put a draft on sale.`);
    }

    const entries = request.publish
      ? plan.entries
      : plan.entries.filter((entry) => entry.kind !== 'draft');
    const slice = entries.slice(request.from, request.from + SINGLES_BATCH);

    const batch: SinglesBatch = {
      next: request.from + slice.length,
      total: entries.length,
      linked: 0,
      created: 0,
      variants: 0,
      published: 0,
      problems: [],
    };
    const problem = (inventoryItemId: string, error: unknown) =>
      batch.problems.push({
        title: plan.titles.get(inventoryItemId) ?? inventoryItemId,
        message: error instanceof Error ? error.message : String(error),
      });
    /** Listings this batch should put on sale. */
    const toPublish: Array<{ inventoryItemId: string; listingId: string }> = [];

    for (const entry of slice) {
      if (entry.kind === 'draft') {
        toPublish.push(entry);
      } else if (entry.kind === 'existing') {
        try {
          await this.link(channelInstanceId, entry);
          batch.linked++;
          toPublish.push(entry);
        } catch (error) {
          problem(entry.inventoryItemId, error);
        }
      }
    }

    const making = slice.filter((entry) => entry.kind === 'variant' || entry.kind === 'new');
    if (making.length > 0) {
      const result = await this.creation.create({
        channelInstanceId,
        inventoryItemIds: making.map((entry) => entry.inventoryItemId),
        priceFor: new Map(making.map((entry) => [entry.inventoryItemId, entry.price])),
        siblingFor: new Map(
          making.flatMap((entry) =>
            entry.kind === 'variant' ? [[entry.inventoryItemId, entry.siblingId] as const] : [],
          ),
        ),
        ...(actorUserId ? { actorUserId } : {}),
      });
      for (const listing of result.listings) {
        if (listing.outcome === 'created-product') batch.created++;
        else if (listing.outcome === 'added-variant') batch.variants++;
        else batch.linked++;
        toPublish.push({
          inventoryItemId: listing.inventoryItemId,
          listingId: listing.externalListingId,
        });
      }
      for (const failed of result.problems) problem(failed.inventoryItemId, failed.message);
    }

    if (request.publish) {
      const { connector, ctx } = channel;
      for (const { inventoryItemId, listingId } of toPublish) {
        try {
          const done = await this.limiter.run(connector.key, intervalFor(connector.rateLimit), () =>
            connector.updateListingStatus!(ctx, {
              externalListingId: listingId,
              status: 'active',
            }),
          );
          if (done.changed) batch.published++;
          else if (!done.reason?.startsWith('already')) problem(inventoryItemId, done.reason);
        } catch (error) {
          problem(inventoryItemId, error);
        }
      }
    }

    if (batch.next >= batch.total) {
      this.logger.log(`Listing singles on "${channel.displayName}" finished.`);
    }
    return batch;
  }

  /** Attach a listing the store already has. The quantity push follows by itself. */
  private async link(
    channelInstanceId: string,
    entry: Extract<SinglesEntry, { kind: 'existing' }>,
  ): Promise<void> {
    const [claimed, own] = await Promise.all([
      this.prisma.channelAllocation.findFirst({
        where: { channelInstanceId, externalListingId: entry.listingId },
        select: { inventoryItemId: true },
      }),
      this.prisma.channelAllocation.findFirst({
        where: { channelInstanceId, inventoryItemId: entry.inventoryItemId },
        select: { mode: true, externalListingId: true },
      }),
    ]);
    if (claimed && claimed.inventoryItemId !== entry.inventoryItemId) {
      throw new Error('Its listing is already linked to another item.');
    }
    if (own?.externalListingId && own.externalListingId !== entry.listingId) {
      throw new Error('It was linked to another listing since the check.');
    }

    await this.inventory.upsertAllocation(entry.inventoryItemId, {
      channelInstanceId,
      mode: own?.mode === 'fixed' ? 'fixed' : 'pooled',
      externalListingId: entry.listingId,
      // The price the store shows, so the hub agrees with it rather than changing it.
      ...(entry.price !== undefined ? { price: entry.price } : {}),
    });
  }

  private async resolve(channelInstanceId: string): Promise<ResolvedChannel> {
    const channel = await this.channels.resolve(channelInstanceId, { requireEnabled: true });
    const { capabilities } = channel.connector;
    if (
      !hasCapability(capabilities, 'listing.create') ||
      !hasCapability(capabilities, 'listing.enumerate')
    ) {
      throw new BadRequestException(
        `"${channel.displayName}" cannot both list what it sells and create listings.`,
      );
    }
    return channel;
  }

  private async enumerate({ connector, ctx }: ResolvedChannel): Promise<ChannelListing[]> {
    const listings: ChannelListing[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      // Refused, not truncated: a card on a page never read would be made twice.
      if (++pages > MAX_PAGES) {
        throw new BadRequestException(
          `The store has more than ${MAX_PAGES * PAGE_SIZE} listings, more than one check reads.`,
        );
      }
      const page = await this.limiter.run(connector.key, intervalFor(connector.rateLimit), () =>
        connector.enumerateListings!(ctx, {
          limit: PAGE_SIZE,
          ...(cursor !== undefined ? { cursor } : {}),
        }),
      );
      listings.push(...page.listings);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    return listings;
  }

  private async singles(channelInstanceId: string): Promise<SingleForSale[]> {
    const channel = await this.prisma.channelInstance.findUnique({
      where: { id: channelInstanceId },
      select: { repricingPolicy: true },
    });
    const policy = parseRepricingPolicy(channel?.repricingPolicy);
    const rows = await this.prisma.inventoryItem.findMany({
      where: {
        quantityOnHand: { gt: 0 },
        sku: { condition: { notIn: [...NON_SINGLE_CONDITIONS] } },
      },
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
                id: true,
                name: true,
                setName: true,
                rarity: true,
                externalRefs: { select: { source: true, externalId: true } },
              },
            },
          },
        },
      },
    });
    const prices = await this.prisma.channelAllocation.findMany({
      where: {
        price: { not: null },
        OR: [{ channelInstanceId }, { channelInstance: { connectorKey: TCGPLAYER_CONNECTOR_KEY } }],
      },
      select: { inventoryItemId: true, channelInstanceId: true, price: true },
    });
    const own = new Map<string, number>();
    const asked = new Map<string, number>();
    for (const row of prices) {
      (row.channelInstanceId === channelInstanceId ? own : asked).set(
        row.inventoryItemId,
        row.price!,
      );
    }

    return rows
      .map((row): SingleForSale & { card: string } => {
        const linked = row.allocations.find(
          (a) => a.channelInstanceId === channelInstanceId,
        )?.externalListingId;
        const price = own.get(row.id) ?? asked.get(row.id);
        const floorCents = floorFor(policy, row.sku.catalogItem.rarity);
        return {
          ...(floorCents !== undefined ? { floorCents } : {}),
          card: row.sku.catalogItem.id,
          inventoryItemId: row.id,
          title: titleFor(row.sku.catalogItem, true),
          skuId: row.sku.id,
          condition: row.sku.condition,
          printing: row.sku.printing,
          language: row.sku.language,
          refs: row.sku.catalogItem.externalRefs,
          forSale: saleQuantity(row, channelInstanceId).forSale,
          ...(linked ? { linkedListingId: linked } : {}),
          ...(price !== undefined ? { price } : {}),
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title) || a.card.localeCompare(b.card));
  }
}
