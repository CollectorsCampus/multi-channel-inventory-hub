import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { hasCapability, type DraftOrderState } from '@hub/connector-sdk';
import { parseMoneyToCents, TCGPLAYER_CONNECTOR_KEY } from '@hub/connector-tcgplayer';
import { decodeJsonObject } from '@hub/db';
import { PrismaService } from '../prisma/prisma.service';
import { MinIntervalLimiter, intervalFor } from '../catalog/rate-limiter';
import { ChannelContextFactory, type ResolvedChannel } from '../connectors/channel-context.service';
import { InventoryService } from '../inventory/inventory.service';
import { ListingCreationService, isVariedCondition } from '../listings/listing-creation.service';
// Value imports, not `import type`: Nest reads them to inject (rule 7).
import { AlertsService } from '../sync/alerts.service';
import { SyncEventService } from '../sync/sync-event.service';
import { appliedSaleWhere } from '../sync/applied-sale';
import { completePickup, type PickupDeps } from './pickup-sales';
import {
  dimensionsFromName,
  draftsOf,
  PICKUP_ATTRIBUTE,
  PICKUP_TAG,
  pickSku,
  readLines,
  type PickupLine,
} from './pickup-lines';

/**
 * A marketplace's in-store pickup order, turned into a draft order on the shop.
 *
 * Every line the hub can tie to a shop listing is that listing, and a single it
 * holds but the shop lacks gets one made. A custom item is only for what the hub
 * or the shop does not have.
 *
 * A pay-in-store order has one difference: Shopify POS does not show a draft an
 * app created, so staff duplicate it in the admin and load the copy. A copy
 * resets listing prices, so the preview says where the shop's differs, and POS
 * would not load a sold-out draft product, so a single going to the counter is
 * put on sale first. A prepaid draft is completed here.
 *
 * The order: a record first (so a second click cannot make a second draft), then
 * any missing single listings, the draft, and — for a prepaid order —
 * completing it. **No stock moves until the shop order is checked out**
 * (`completePickup`): a draft is only an intention to sell.
 */

export interface PickupLineInput {
  /** TCGPlayer's product id, from the line's link. */
  productId: string;
  name: string;
  quantity: number;
  /** As the page writes it, e.g. "$1.03". */
  unitPrice: string;
}

export interface PickupInput {
  orderNumber: string;
  lines: readonly PickupLineInput[];
}

/** What a line will become, or became. */
export type PickupLineKind = 'listed' | 'create' | 'custom';

export interface PickupPreviewLine {
  name: string;
  quantity: number;
  unitPrice: number;
  productId: string;
  kind: PickupLineKind;
  /** Why it is a custom item, or what the operator should know. */
  note?: string;
  inventoryItemId?: string;
  onHand?: number;
}

export interface PickupSummary {
  id: string;
  orderNumber: string;
  prepaid: boolean;
  status: string;
  draftOrderName: string | null;
  createdAt: Date;
  /** The draft's admin page, when the shop was asked about it. */
  adminUrl?: string;
}

export interface PickupResult {
  pickup: PickupSummary;
  /** True when this order already had a draft, and nothing was changed. */
  alreadyExisted: boolean;
  lines: PickupPreviewLine[];
  warnings: string[];
}

/** A record still "creating" after this long belongs to a request that died. */
const STALE_CREATING_MS = 2 * 60_000;

interface ResolvedLine extends PickupPreviewLine {
  shopListingId?: string;
  single?: boolean;
}

type Shop = ResolvedChannel & { id: string };

@Injectable()
export class PickupService {
  private readonly logger = new Logger(PickupService.name);
  private readonly limiter = new MinIntervalLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
    private readonly inventory: InventoryService,
    private readonly listings: ListingCreationService,
    private readonly syncEvents: SyncEventService,
    private readonly alerts: AlertsService,
  ) {}

  private get deps(): PickupDeps {
    return {
      prisma: this.prisma,
      inventory: this.inventory,
      syncEvents: this.syncEvents,
      alerts: this.alerts,
    };
  }

  /** What each line would become. Reads only. */
  async preview(sourceChannelId: string, input: PickupInput & { prepaid?: boolean }) {
    await this.requireSource(sourceChannelId);
    const shop = await this.shopChannel();
    const lines = await this.resolveLines(shop, input.lines, input.prepaid ?? false);
    const existing = await this.prisma.pickupOrder.findUnique({
      where: {
        sourceChannelInstanceId_orderNumber: {
          sourceChannelInstanceId: sourceChannelId,
          orderNumber: input.orderNumber,
        },
      },
    });

    return {
      orderNumber: input.orderNumber,
      shop: shop.displayName,
      existing: existing && existing.status !== 'cancelled' ? summarise(existing) : null,
      lines: lines.map(present),
    };
  }

  async create(
    sourceChannelId: string,
    input: PickupInput & { prepaid: boolean },
    actorUserId?: string,
  ): Promise<PickupResult> {
    await this.requireSource(sourceChannelId);
    const shop = await this.shopChannel();
    const { orderNumber, prepaid } = input;
    const lines = await this.resolveLines(shop, input.lines, prepaid);

    const claimed = await this.claim(sourceChannelId, shop.id, orderNumber, prepaid);
    if (!claimed.fresh) {
      return {
        pickup: summarise(claimed.pickup),
        alreadyExisted: true,
        lines: lines.map(present),
        warnings: [],
      };
    }
    const id = claimed.pickup.id;
    // What the counter has to watch for, said again once the draft exists.
    const warnings = lines.flatMap((line) =>
      !prepaid && line.kind === 'listed' && line.note ? [`${line.name}: ${line.note}`] : [],
    );
    let draft: DraftOrderState;

    try {
      await this.createMissing(shop, lines, warnings, actorUserId);
      if (!prepaid) await this.putOnSale(shop, lines, warnings);
      draft = await shop.connector.createDraftOrder!(shop.ctx, {
        lines: lines.map((line) => ({
          ...(line.shopListingId
            ? { externalListingId: line.shopListingId }
            : { title: line.name }),
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        })),
        currency: 'USD',
        prepaid,
        note: `TCGPlayer Order ${orderNumber}`,
        tags: [PICKUP_TAG],
        attributes: { [PICKUP_ATTRIBUTE]: orderNumber },
      });
    } catch (error) {
      // No draft, so nothing was sold here. Release the order to be tried again.
      await this.prisma.pickupOrder.delete({ where: { id } });
      throw new BadRequestException((error as Error).message);
    }

    const stored: PickupLine[] = lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      ...(line.inventoryItemId ? { inventoryItemId: line.inventoryItemId } : {}),
      ...(line.shopListingId ? { shopListingId: line.shopListingId } : {}),
    }));

    await this.prisma.pickupOrder.update({
      where: { id },
      data: {
        status: 'open',
        draftOrderId: draft.draftOrderId,
        draftOrderName: draft.name,
        lines: JSON.stringify(stored),
      },
    });

    let status = 'open';
    if (prepaid) {
      try {
        const done = await shop.connector.completeDraftOrder!(shop.ctx, draft.draftOrderId);
        // Paid and on the shop's books, which is when the stock comes off.
        warnings.push(...(await completePickup(this.deps, id, done.orderId)));
        status = 'completed';
      } catch (error) {
        warnings.push(
          `Draft ${draft.name} was created but not completed: ${(error as Error).message}`,
        );
      }
    }
    const pickup = await this.prisma.pickupOrder.findUniqueOrThrow({ where: { id } });

    this.logger.log(
      `Pickup ${orderNumber}: draft ${draft.name}, ${lines.length} line(s), ` +
        `${prepaid ? 'prepaid' : 'pay in store'}, by ${actorUserId ?? 'unknown'}.`,
    );

    return {
      pickup: {
        ...summarise(pickup),
        // The order webhook may still be taking the stock; it is checked out.
        status,
        ...(draft.adminUrl ? { adminUrl: draft.adminUrl } : {}),
      },
      alreadyExisted: false,
      lines: lines.map(present),
      warnings,
    };
  }

  /** Orders still waiting at the counter, refreshed against the shop. */
  async listOpen(sourceChannelId: string): Promise<PickupSummary[]> {
    await this.requireSource(sourceChannelId);
    const open = await this.prisma.pickupOrder.findMany({
      where: {
        sourceChannelInstanceId: sourceChannelId,
        status: { in: ['open', 'completing'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    if (open.length === 0) return [];

    const shop = await this.shopChannel();
    const drafts = await this.draftsFor(shop, open);

    const stillOpen: PickupSummary[] = [];
    for (const pickup of open) {
      const mine = draftsOf(pickup, drafts);
      const original = mine.find((d) => d.draftOrderId === pickup.draftOrderId);
      const done = mine.find((d) => d.status === 'completed');
      if (done) {
        await completePickup(this.deps, pickup.id, done.orderId);
        // A copy was rung up, so the one the hub made is left over.
        if (original?.status === 'open') await this.deleteQuietly(shop, original);
        continue;
      }
      // A deleted draft stays listed until cancelled, so it is not forgotten.
      stillOpen.push({
        ...summarise(pickup),
        ...(original?.adminUrl ? { adminUrl: original.adminUrl } : {}),
      });
    }
    return stillOpen;
  }

  /**
   * The customer never came: delete the draft. Stock is only returned for a
   * pickup made when drafting still took it.
   */
  async cancel(
    sourceChannelId: string,
    pickupId: string,
    actorUserId?: string,
  ): Promise<{ pickup: PickupSummary; warnings: string[] }> {
    const pickup = await this.prisma.pickupOrder.findFirst({
      where: { id: pickupId, sourceChannelInstanceId: sourceChannelId },
    });
    if (!pickup) throw new NotFoundException('No such pickup order.');
    if (pickup.status !== 'open') {
      throw new BadRequestException(`This pickup is ${pickup.status} and cannot be cancelled.`);
    }

    const shop = await this.shopChannel();
    const drafts = draftsOf(pickup, await this.draftsFor(shop, [pickup]));
    const done = drafts.find((d) => d.status === 'completed');
    if (done) {
      await completePickup(this.deps, pickup.id, done.orderId);
      throw new BadRequestException(
        'This order has already been checked out, so there is nothing to cancel here.',
      );
    }
    // Copies too: one left behind could still be rung up.
    for (const draft of drafts.filter((d) => d.status === 'open')) {
      await shop.connector.deleteDraftOrder!(shop.ctx, draft.draftOrderId);
    }

    const warnings: string[] = [];
    const taken = new Map(
      readLines(pickup.lines).flatMap((line) =>
        line.recorded && line.saleKey ? [[line.saleKey, line] as const] : [],
      ),
    );
    for (const line of taken.values()) {
      try {
        const restored = await this.reverseSale(pickup.orderNumber, line, actorUserId);
        if (!restored) {
          warnings.push(`${line.name}: a pull sheet recorded this sale, so stock was left alone.`);
        }
      } catch (error) {
        warnings.push(`${line.name}: stock was not returned (${(error as Error).message}).`);
      }
    }

    const cancelled = await this.prisma.pickupOrder.update({
      where: { id: pickup.id },
      data: { status: 'cancelled' },
    });
    this.logger.log(`Pickup ${pickup.orderNumber} cancelled by ${actorUserId ?? 'unknown'}.`);
    return { pickup: summarise(cancelled), warnings };
  }

  // -------------------------------------------------------------------------

  /** The hub's own drafts for these pickups, and whatever else carries the tag. */
  private async draftsFor(
    shop: Shop,
    pickups: ReadonlyArray<{ draftOrderId: string | null }>,
  ): Promise<DraftOrderState[]> {
    const originals = await shop.connector.getDraftOrders!(
      shop.ctx,
      pickups.flatMap((p) => (p.draftOrderId ? [p.draftOrderId] : [])),
    );
    const tagged = await shop.connector.findDraftOrders!(shop.ctx, { tag: PICKUP_TAG });
    return [...originals, ...tagged];
  }

  /** Tidying up: a failure leaves a stray draft, which costs nothing. */
  private async deleteQuietly(shop: Shop, draft: DraftOrderState): Promise<void> {
    try {
      await shop.connector.deleteDraftOrder!(shop.ctx, draft.draftOrderId);
    } catch (error) {
      this.logger.warn(`Could not delete draft ${draft.name}: ${(error as Error).message}`);
    }
  }

  private async requireSource(channelInstanceId: string): Promise<void> {
    const channel = await this.prisma.channelInstance.findUnique({
      where: { id: channelInstanceId },
      select: { connectorKey: true },
    });
    if (!channel) throw new NotFoundException('No such channel.');
    // The line names are read in TCGPlayer's grammar.
    if (channel.connectorKey !== TCGPLAYER_CONNECTOR_KEY) {
      throw new BadRequestException('Pickup orders are read from a TCGPlayer channel.');
    }
  }

  /** The one enabled channel that can take draft orders. */
  private async shopChannel(): Promise<Shop> {
    const instances = await this.prisma.channelInstance.findMany({
      where: { enabled: true },
      select: { id: true },
    });

    const able: Shop[] = [];
    for (const { id } of instances) {
      try {
        const resolved = await this.channels.resolve(id);
        if (hasCapability(resolved.connector.capabilities, 'orders.draft')) {
          able.push({ ...resolved, id });
        }
      } catch (error) {
        this.logger.warn(`Skipping channel ${id}: ${(error as Error).message}`);
      }
    }

    if (able.length === 0) {
      throw new BadRequestException('No enabled channel can create draft orders.');
    }
    if (able.length > 1) {
      throw new BadRequestException(
        'More than one enabled channel can create draft orders, and nothing says which to use.',
      );
    }
    return able[0]!;
  }

  private async resolveLines(
    shop: Shop,
    input: readonly PickupLineInput[],
    prepaid: boolean,
  ): Promise<ResolvedLine[]> {
    const shopId = shop.id;
    // The same product in the same condition on two rows is one sale: a pull
    // sheet adds them up under one key, so this must too.
    const merged = new Map<string, PickupLineInput & { cents: number }>();
    for (const line of input) {
      const cents = parseMoneyToCents(line.unitPrice);
      if (cents === undefined) {
        throw new BadRequestException(`"${line.unitPrice}" is not a price (${line.name}).`);
      }
      const key = `${line.productId} ${line.name} ${cents}`;
      const seen = merged.get(key);
      if (seen) seen.quantity += line.quantity;
      else merged.set(key, { ...line, cents });
    }

    const refs = await this.prisma.catalogExternalRef.findMany({
      where: {
        source: { in: ['tcgplayer', 'tcgcsv'] },
        externalId: { in: [...new Set(input.map((l) => l.productId))] },
      },
      select: { externalId: true, catalogItemId: true },
    });
    const skus = await this.prisma.sku.findMany({
      where: {
        catalogItemId: { in: [...new Set(refs.map((r) => r.catalogItemId))] },
        inventory: { isNot: null },
      },
      select: {
        catalogItemId: true,
        condition: true,
        printing: true,
        language: true,
        inventory: {
          select: {
            id: true,
            quantityOnHand: true,
            allocations: {
              where: { channelInstanceId: shopId },
              select: { channelInstanceId: true, externalListingId: true },
            },
          },
        },
      },
    });

    const resolved = [...merged.values()].map((line): ResolvedLine => {
      const base = {
        productId: line.productId,
        name: line.name,
        quantity: line.quantity,
        unitPrice: line.cents,
      };
      const custom = (note: string): ResolvedLine => ({ ...base, kind: 'custom', note });

      const wanted = dimensionsFromName(line.name);
      if (!wanted) return custom('The condition at the end of the name was not recognised.');

      const items = new Set(
        refs.filter((r) => r.externalId === line.productId).map((r) => r.catalogItemId),
      );
      const sku = pickSku(
        skus
          .filter((s) => items.has(s.catalogItemId))
          .map((s) => ({ ...s, inventoryItemId: s.inventory!.id })),
        wanted,
      );
      if (!sku) return custom('Not in the hub.');

      const allocations = sku.inventory!.allocations;
      const listed = allocations.find((a) => a.externalListingId);
      const single = isVariedCondition(sku.condition);
      const held: ResolvedLine = {
        ...base,
        kind: 'listed',
        inventoryItemId: sku.inventoryItemId,
        onHand: sku.inventory!.quantityOnHand,
        single,
      };

      if (listed) return { ...held, shopListingId: listed.externalListingId! };
      if (single) {
        const onSale = !prepaid && sku.inventory!.quantityOnHand > 0;
        return {
          ...held,
          kind: 'create',
          note: onSale
            ? 'A listing will be created and put on sale.'
            : 'A draft listing will be created.',
        };
      }
      return {
        ...held,
        kind: 'custom',
        note: 'In the hub but not linked to a listing here. Link it first to use the listing.',
      };
    });

    if (!prepaid) await this.noteCounterRisks(shop, resolved);
    return resolved;
  }

  /**
   * What the counter could trip over on a line that is a listing: the copy it
   * loads charges the shop's price, and POS may not add what the shop shows as
   * sold out.
   */
  private async noteCounterRisks(shop: Shop, lines: ResolvedLine[]): Promise<void> {
    const listed = lines.filter((line) => line.shopListingId);
    if (listed.length === 0 || !hasCapability(shop.connector.capabilities, 'reconcile')) return;

    let states;
    try {
      states = await shop.connector.fetchLiveState!(
        shop.ctx,
        listed.map((line) => line.shopListingId!),
      );
    } catch (error) {
      this.logger.warn(`Could not check shop listings: ${(error as Error).message}`);
      return;
    }

    const byId = new Map(states.map((state) => [state.externalListingId, state]));
    for (const line of listed) {
      const state = byId.get(line.shopListingId!);
      if (!state) continue;
      const notes: string[] = [];
      if (state.price !== undefined && state.price !== line.unitPrice) {
        notes.push(
          `The copy will charge the shop’s ${dollars(state.price)}, not ` +
            `${dollars(line.unitPrice)}. Change it at the counter.`,
        );
      }
      if (state.quantity < line.quantity) {
        notes.push(
          `Shopify shows ${Math.max(state.quantity, 0)}, so POS may not add it. Check the cart.`,
        );
      }
      if (notes.length > 0) line.note = notes.join(' ');
    }
  }

  /** Reserve the order number, or return the pickup that already holds it. */
  private async claim(sourceId: string, shopId: string, orderNumber: string, prepaid: boolean) {
    const where = {
      sourceChannelInstanceId_orderNumber: { sourceChannelInstanceId: sourceId, orderNumber },
    };
    const existing = await this.prisma.pickupOrder.findUnique({ where });
    if (existing) {
      const abandoned =
        existing.status === 'cancelled' ||
        (existing.status === 'creating' &&
          Date.now() - existing.createdAt.getTime() > STALE_CREATING_MS);
      if (!abandoned) {
        if (existing.status === 'creating') {
          throw new BadRequestException('This order is already being created. Try again shortly.');
        }
        return { pickup: existing, fresh: false as const };
      }
      await this.prisma.pickupOrder.delete({ where: { id: existing.id } });
    }

    try {
      const pickup = await this.prisma.pickupOrder.create({
        data: {
          sourceChannelInstanceId: sourceId,
          shopChannelInstanceId: shopId,
          orderNumber,
          prepaid,
        },
      });
      return { pickup, fresh: true as const };
    } catch {
      // The unique constraint: two clicks arrived together.
      throw new BadRequestException('This order is already being created. Try again shortly.');
    }
  }

  /** Make listings for singles the shop does not carry. A failure leaves a custom item. */
  private async createMissing(
    shop: Shop,
    lines: ResolvedLine[],
    warnings: string[],
    actorUserId?: string,
  ): Promise<void> {
    for (const line of lines) {
      if (line.kind !== 'create') continue;
      try {
        const result = await this.listings.create({
          channelInstanceId: shop.id,
          inventoryItemIds: [line.inventoryItemId!],
          price: line.unitPrice,
          ...(actorUserId ? { actorUserId } : {}),
        });
        const listing = result.listings[0];
        if (!listing) throw new Error(result.problems[0]?.message ?? 'No listing was created.');
        line.shopListingId = listing.externalListingId;
      } catch (error) {
        line.kind = 'custom';
        warnings.push(
          `${line.name}: could not create a listing (${(error as Error).message}), ` +
            'so it is a custom item.',
        );
      }
    }
  }

  /**
   * POS does not add a draft product, so a single going to the counter has to be
   * on sale. Only where the hub holds it: nothing sold out is put up.
   */
  private async putOnSale(shop: Shop, lines: ResolvedLine[], warnings: string[]): Promise<void> {
    const { connector, ctx } = shop;
    if (!hasCapability(connector.capabilities, 'listing.status')) return;

    for (const line of lines) {
      const listingId = line.shopListingId;
      if (!line.single || !listingId) continue;
      const warn = (why: string) => warnings.push(`${line.name}: ${why}, so POS may not add it.`);
      if (!line.onHand) {
        warn('the hub shows none on hand and it was not put on sale');
        continue;
      }
      try {
        const done = await this.limiter.run(connector.key, intervalFor(connector.rateLimit), () =>
          connector.updateListingStatus!(ctx, { externalListingId: listingId, status: 'active' }),
        );
        if (!done.changed && done.reason && !done.reason.startsWith('already')) {
          warn(`it could not be put on sale (${done.reason})`);
        }
      } catch (error) {
        warn(`it could not be put on sale (${(error as Error).message})`);
      }
    }
  }

  /** Undo a sale this pickup recorded. False when something else recorded it. */
  private async reverseSale(
    orderNumber: string,
    line: PickupLine,
    actorUserId?: string,
  ): Promise<boolean> {
    const event = await this.prisma.syncEvent.findFirst({
      where: appliedSaleWhere(line.saleKey!),
      select: { id: true, payload: true },
    });
    const payload = decodeJsonObject(event?.payload);
    if (!event || payload.pickup !== orderNumber) return false;

    const taken = Number(payload.taken) || 0;
    if (taken > 0) {
      await this.inventory.adjustQuantityOnHand(line.inventoryItemId!, taken, {
        reason: 'return',
        note: `TCGPlayer pickup ${orderNumber} cancelled`,
        ...(actorUserId ? { actorUserId } : {}),
      });
    }
    // Renamed so it no longer counts as applied, or as sold in the daily summary.
    await this.prisma.syncEvent.update({
      where: { id: event.id },
      data: { operation: 'sale-reversed' },
    });
    return true;
  }
}

function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function present(line: ResolvedLine): PickupPreviewLine {
  return {
    productId: line.productId,
    name: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    kind: line.kind,
    ...(line.note ? { note: line.note } : {}),
    ...(line.inventoryItemId ? { inventoryItemId: line.inventoryItemId } : {}),
    ...(line.onHand !== undefined ? { onHand: line.onHand } : {}),
  };
}

function summarise(pickup: {
  id: string;
  orderNumber: string;
  prepaid: boolean;
  status: string;
  draftOrderName: string | null;
  createdAt: Date;
}): PickupSummary {
  return {
    id: pickup.id,
    orderNumber: pickup.orderNumber,
    prepaid: pickup.prepaid,
    status: pickup.status,
    draftOrderName: pickup.draftOrderName,
    createdAt: pickup.createdAt,
  };
}
