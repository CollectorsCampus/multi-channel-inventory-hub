import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@hub/db';
import { saleKey } from '@hub/connector-tcgplayer';
import type { Connector, Ctx, DraftOrderState, NormalizedEvent } from '@hub/connector-sdk';
import { InventoryService } from '../inventory/inventory.service';
import type { ListingCreationService } from '../listings/listing-creation.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { PrismaService } from '../prisma/prisma.service';
import { AlertsService } from '../sync/alerts.service';
import { InboundWorker } from '../sync/inbound.worker';
import { SalesSummaryService } from '../sync/sales-summary.service';
import { SyncEventService } from '../sync/sync-event.service';
import { PickupService } from './pickup.service';

/**
 * The point of these is the ledger: a draft takes no stock, checking it out
 * takes it once however the news arrives, and a pull sheet never takes it early.
 *
 * Real database; a shop connector held in memory.
 */

const dbUrl = process.env.TEST_DATABASE_URL;
const describeDb = dbUrl ? describe : describe.skip;

const ORDER = 'ABC123-DEF456';
const SHOP_VARIANT = 'gid://shopify/ProductVariant/1';
const TCG_SKU = '9000001';

const ctx: Ctx = {
  channelInstanceId: 'x',
  config: {},
  secrets: {},
  logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
};

describeDb('pickup orders', () => {
  let prisma: PrismaClient;
  let inventory: InventoryService;
  let syncEvents: SyncEventService;
  let pushes: string[];

  let drafts: Map<string, DraftOrderState>;
  let draftLines: unknown[];
  let failDraft: string | null;
  let live: Map<string, { quantity: number; price: number }>;
  let activated: string[];
  let refuseActivation: string | null;

  let sourceId: string;
  let shopId: string;
  let service: PickupService;

  const shopConnector = {
    key: 'shop',
    capabilities: [
      'orders.webhook',
      'orders.draft',
      'listing.quantity',
      'listing.status',
      'reconcile',
    ],
    async updateListingStatus(_c: Ctx, req: { externalListingId: string }) {
      if (refuseActivation) return { changed: false, reason: refuseActivation };
      activated.push(req.externalListingId);
      return { changed: true };
    },
    async createDraftOrder(
      _c: Ctx,
      req: { lines: unknown[]; attributes?: Record<string, string> },
    ) {
      if (failDraft) throw new Error(failDraft);
      draftLines = req.lines;
      const draft: DraftOrderState = {
        draftOrderId: `draft-${drafts.size + 1}`,
        name: `#D${drafts.size + 1}`,
        status: 'open',
        ...(req.attributes ? { attributes: req.attributes } : {}),
      };
      drafts.set(draft.draftOrderId, draft);
      return draft;
    },
    async completeDraftOrder(_c: Ctx, id: string) {
      const done = { ...drafts.get(id)!, status: 'completed' as const, orderId: `order-${id}` };
      drafts.set(id, done);
      return done;
    },
    async deleteDraftOrder(_c: Ctx, id: string) {
      drafts.delete(id);
    },
    async getDraftOrders(_c: Ctx, ids: readonly string[]) {
      return ids.map(
        (id) => drafts.get(id) ?? { draftOrderId: id, name: '', status: 'deleted' as const },
      );
    },
    async findDraftOrders() {
      return [...drafts.values()];
    },
    async fetchLiveState(_c: Ctx, ids: string[]) {
      return ids.flatMap((id) => {
        const state = live.get(id);
        return state ? [{ externalListingId: id, active: true, ...state }] : [];
      });
    },
    parseWebhook: (_c: Ctx, raw: Buffer) =>
      (JSON.parse(raw.toString()) as { events: NormalizedEvent[] }).events,
    describeOrder: (_c: Ctx, raw: Buffer) =>
      (JSON.parse(raw.toString()) as { order: unknown }).order,
  } as unknown as Connector;

  const tcgConnector = {
    key: 'tcgplayer',
    capabilities: [],
    importOrders: async (_c: Ctx, file: { content: Buffer }) => ({
      records: JSON.parse(file.content.toString()) as NormalizedEvent[],
      problems: [],
    }),
  } as unknown as Connector;

  const channels = {
    resolve: async (id: string) => ({
      connector: id === shopId ? shopConnector : tcgConnector,
      ctx,
      enabled: true,
      displayName: id === shopId ? 'Shop' : 'TCG',
    }),
  } as unknown as ChannelContextFactory;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
    const outbound = {
      enqueue: async (_key: string, job: { channelInstanceId: string }) => {
        pushes.push(job.channelInstanceId);
      },
    };
    inventory = new InventoryService(prisma as unknown as PrismaService, outbound as never);
    syncEvents = new SyncEventService(prisma as unknown as PrismaService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.pickupOrder.deleteMany();
    await prisma.webhookEvent.deleteMany();
    await prisma.syncEvent.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.stockMovement.deleteMany();
    await prisma.channelAllocation.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.channelInstance.deleteMany();
    await prisma.sku.deleteMany();
    await prisma.catalogExternalRef.deleteMany();
    await prisma.catalogItem.deleteMany();

    pushes = [];
    drafts = new Map();
    draftLines = [];
    failDraft = null;
    live = new Map();
    activated = [];
    refuseActivation = null;

    const channel = (connectorKey: string, displayName: string) =>
      prisma.channelInstance.create({ data: { connectorKey, displayName, config: '{}' } });
    sourceId = (await channel('tcgplayer', 'TCG')).id;
    shopId = (await channel('shop', 'Shop')).id;

    service = new PickupService(
      prisma as unknown as PrismaService,
      channels,
      inventory,
      {
        create: async ({ inventoryItemIds }: { inventoryItemIds: string[] }) => ({
          listings: [{ inventoryItemId: inventoryItemIds[0], externalListingId: 'new-variant' }],
          problems: [],
        }),
      } as unknown as ListingCreationService,
      syncEvents,
      new AlertsService(prisma as unknown as PrismaService),
    );
  });

  /** An item held by the hub, optionally linked on either side. */
  async function hold(
    productId: string,
    quantityOnHand: number,
    links: { shop?: string; tcg?: string; condition?: string } = {},
  ): Promise<string> {
    const catalogItem = await prisma.catalogItem.create({
      data: {
        name: `Product ${productId}`,
        searchName: `product ${productId}`,
        externalRefs: { create: [{ source: 'tcgcsv', externalId: productId }] },
        skus: { create: [{ condition: links.condition ?? 'NM' }] },
      },
      include: { skus: true },
    });
    const item = await prisma.inventoryItem.create({
      data: { skuId: catalogItem.skus[0]!.id, quantityOnHand },
    });
    for (const [channelInstanceId, externalListingId] of [
      [shopId, links.shop],
      [sourceId, links.tcg],
    ]) {
      if (!externalListingId) continue;
      await prisma.channelAllocation.create({
        data: {
          inventoryItemId: item.id,
          channelInstanceId: channelInstanceId!,
          externalListingId,
          mode: 'pooled',
        },
      });
    }
    return item.id;
  }

  const onHand = async (id: string) =>
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id } })).quantityOnHand;

  const line = (productId: string, quantity = 1) => ({
    productId,
    name: `Product ${productId} - Near Mint`,
    quantity,
    unitPrice: '$1.00',
  });

  const sealed = (productId: string, quantity = 1) => ({
    ...line(productId, quantity),
    name: `Product ${productId} - Unopened`,
  });

  /** What staff do in the admin, because POS cannot open the hub's own draft. */
  function duplicate(draftOrderId: string): string {
    const copy = `${draftOrderId}-copy`;
    drafts.set(copy, { ...drafts.get(draftOrderId)!, draftOrderId: copy, status: 'open' });
    return copy;
  }

  const order = (prepaid: boolean, ...lines: ReturnType<typeof line>[]) => ({
    orderNumber: ORDER,
    prepaid,
    lines,
  });

  /** Put a delivery through the real inbound worker. */
  async function deliver(channelInstanceId: string, topic: string, body: unknown, id: string) {
    const record = await prisma.webhookEvent.create({
      data: {
        channelInstanceId,
        topic,
        body: JSON.stringify(body),
        externalEventId: id,
        headers: '{}',
      },
    });
    const worker = new InboundWorker(
      {} as never,
      { get: () => false } as never,
      channels,
      inventory,
      prisma as unknown as PrismaService,
      syncEvents,
      new AlertsService(prisma as unknown as PrismaService),
    );
    await (worker as unknown as { process: (job: unknown) => Promise<void> }).process({
      data: { webhookEventId: record.id },
      id: record.id,
    });
  }

  /** A shop order webhook. No sales is an order of custom items alone. */
  async function shopOrder(
    sales: Array<{ variant: string; quantity: number; id: string }>,
    orderId = 'order-draft-1',
    attributes?: Record<string, string>,
  ) {
    const events = sales.map((sale) => ({
      type: 'sale',
      externalListingId: sale.variant,
      quantity: sale.quantity,
      externalEventId: sale.id,
      externalOrderId: orderId,
    }));
    await deliver(
      shopId,
      'orders/create',
      { events, order: { externalOrderId: orderId, ...(attributes ? { attributes } : {}) } },
      // Unique per delivery, as the platform's own id is.
      `${orderId}-${Math.random()}`,
    );
  }

  /** A pull sheet listing the order's card. */
  const pullSheet = (quantity: number) =>
    deliver(
      sourceId,
      'file:orders',
      [
        {
          type: 'sale',
          externalListingId: TCG_SKU,
          quantity,
          orderReference: ORDER,
          externalEventId: saleKey(ORDER, TCG_SKU),
        },
      ],
      `sheet-${Math.random()}`,
    );

  /** Ring up a draft at the counter. */
  const checkOut = (draftOrderId: string) => shopConnector.completeDraftOrder!(ctx, draftOrderId);

  it('takes stock once for a prepaid order, and completes the draft', async () => {
    const item = await hold('100', 5, { shop: SHOP_VARIANT, tcg: TCG_SKU });

    const result = await service.create(sourceId, order(true, line('100', 2)));

    expect(result.pickup.status).toBe('completed');
    expect(result.lines[0]!.kind).toBe('listed');
    expect(await onHand(item)).toBe(3);

    pushes = [];
    await shopOrder([{ variant: SHOP_VARIANT, quantity: 2, id: 'sale-1' }]);

    expect(await onHand(item)).toBe(3);
    // The shop has just taken two off its own count, so ours is pushed again.
    expect(pushes).toContain(shopId);
  });

  it('counts what was added at the counter', async () => {
    const item = await hold('100', 5, { shop: SHOP_VARIANT, condition: 'SEALED' });
    await service.create(sourceId, order(false, sealed('100', 1)));
    expect(await onHand(item)).toBe(5);
    // Checked out at the counter, which is what ties the order to the draft.
    await checkOut('draft-1');

    await shopOrder([{ variant: SHOP_VARIANT, quantity: 3, id: 'sale-1' }]);

    expect(await onHand(item)).toBe(2);
    const pickup = await prisma.pickupOrder.findFirstOrThrow();
    expect(pickup.status).toBe('completed');
  });

  it('takes no stock until the order is checked out, custom items and all', async () => {
    const item = await hold('100', 5);
    await service.create(sourceId, order(false, line('100', 2)));
    expect(await onHand(item)).toBe(5);
    expect(await service.listOpen(sourceId)).toHaveLength(1);
    expect(await onHand(item)).toBe(5);

    // A copy of the draft is rung up. Its order has no sales, only the attribute.
    await shopOrder([], 'order-copy', { tcgplayer_order: ORDER });
    expect(await onHand(item)).toBe(3);

    // Told again, by the webhook or the list: nothing more.
    await shopOrder([], 'order-copy', { tcgplayer_order: ORDER });
    expect(await service.listOpen(sourceId)).toEqual([]);
    expect(await onHand(item)).toBe(3);
  });

  it('ties a custom-item order to its draft when it carries no attribute', async () => {
    const item = await hold('100', 5);
    await service.create(sourceId, order(false, line('100')));
    await checkOut('draft-1');

    await shopOrder([]);

    expect(await onHand(item)).toBe(4);
  });

  it('leaves a pickup order on a pull sheet until it is checked out', async () => {
    const item = await hold('100', 5, { tcg: TCG_SKU });
    await service.create(sourceId, order(false, line('100', 2)));

    await pullSheet(2);
    expect(await onHand(item)).toBe(5);

    await checkOut('draft-1');
    await service.listOpen(sourceId);
    expect(await onHand(item)).toBe(3);

    await pullSheet(2);
    expect(await onHand(item)).toBe(3);
  });

  it('does not take again what a pull sheet took before the draft was made', async () => {
    const item = await hold('100', 5, { tcg: TCG_SKU });
    await pullSheet(2);
    await service.create(sourceId, order(true, line('100', 2)));

    expect(await onHand(item)).toBe(3);
  });

  it('returns the existing draft rather than making a second', async () => {
    await hold('100', 5, { shop: SHOP_VARIANT });
    await service.create(sourceId, order(false, line('100')));

    const again = await service.create(sourceId, order(false, line('100')));

    expect(again.alreadyExisted).toBe(true);
    expect(drafts.size).toBe(1);
  });

  it('cancels without touching stock, and the order can be made again', async () => {
    const item = await hold('100', 1);
    const made = await service.create(sourceId, order(false, line('100')));

    await service.cancel(sourceId, made.pickup.id);

    expect(await onHand(item)).toBe(1);
    expect(drafts.size).toBe(0);
    expect(await service.listOpen(sourceId)).toEqual([]);
    const again = await service.create(sourceId, order(false, line('100')));
    expect(again.alreadyExisted).toBe(false);
  });

  it('returns stock a pickup took under the old way when cancelled', async () => {
    const item = await hold('100', 3);
    const made = await service.create(sourceId, order(false, line('100')));
    // As 0.16.10 left it: the sale in the ledger while the draft was still open.
    await inventory.applySaleFromChannel(item, null, 1, { orderReference: ORDER });
    await syncEvents.record({
      direction: 'inbound',
      channelInstanceId: sourceId,
      entityType: 'order',
      entityId: 'old-key',
      operation: 'sale',
      outcome: 'ok',
      payload: { pickup: ORDER, taken: 1 },
    });
    const stored = await prisma.pickupOrder.findFirstOrThrow();
    const lines = JSON.parse(stored.lines) as Array<Record<string, unknown>>;
    await prisma.pickupOrder.update({
      where: { id: stored.id },
      data: { lines: JSON.stringify([{ ...lines[0], recorded: true, saleKey: 'old-key' }]) },
    });

    await service.cancel(sourceId, made.pickup.id);

    expect(await onHand(item)).toBe(3);
  });

  it('takes what there is and raises an oversell when the card sold meanwhile', async () => {
    const item = await hold('100', 2);
    await service.create(sourceId, order(false, line('100', 2)));
    await inventory.adjustQuantityOnHand(item, -1, { reason: 'manual' });

    await checkOut('draft-1');
    await service.listOpen(sourceId);

    expect(await onHand(item)).toBe(0);
    const alerts = await prisma.alert.findMany({ where: { kind: 'oversell' } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.title).toContain('Product 100');
  });

  it('will not cancel an order already checked out, and takes its stock then', async () => {
    const item = await hold('100', 5, { shop: SHOP_VARIANT });
    const made = await service.create(sourceId, order(false, line('100')));
    await checkOut('draft-1');

    await expect(service.cancel(sourceId, made.pickup.id)).rejects.toThrow('already been checked');
    expect(await onHand(item)).toBe(4);
  });

  it('creates a listing for a single the shop lacks when prepaid', async () => {
    await hold('200', 2);
    await hold('300', 2, { condition: 'SEALED' });

    const result = await service.create(
      sourceId,
      order(true, line('200'), sealed('300'), line('999')),
    );

    expect(result.lines.map((l) => l.kind)).toEqual(['create', 'custom', 'custom']);
    expect(draftLines).toEqual([
      { externalListingId: 'new-variant', quantity: 1, unitPrice: 100 },
      { title: 'Product 300 - Unopened', quantity: 1, unitPrice: 100 },
      { title: 'Product 999 - Near Mint', quantity: 1, unitPrice: 100 },
    ]);
  });

  it('uses listings when paid in store, and puts the singles on sale', async () => {
    const single = await hold('100', 3, { shop: 'single-variant' });
    const box = await hold('300', 5, { shop: SHOP_VARIANT, condition: 'SEALED' });
    await hold('200', 2);

    const made = await service.create(
      sourceId,
      order(false, line('100'), sealed('300'), line('200'), line('999')),
    );

    expect(draftLines).toEqual([
      { externalListingId: 'single-variant', quantity: 1, unitPrice: 100 },
      { externalListingId: SHOP_VARIANT, quantity: 1, unitPrice: 100 },
      { externalListingId: 'new-variant', quantity: 1, unitPrice: 100 },
      { title: 'Product 999 - Near Mint', quantity: 1, unitPrice: 100 },
    ]);
    // Sealed listings are left as the operator has them.
    expect(activated).toEqual(['single-variant', 'new-variant']);
    expect(made.warnings).toEqual([]);
    expect(await onHand(single)).toBe(3);
    expect(await onHand(box)).toBe(5);

    await checkOut('draft-1');
    await service.listOpen(sourceId);

    // Taken whatever the line looks like.
    expect(await onHand(single)).toBe(2);
    expect(await onHand(box)).toBe(4);
  });

  it('does not put a single on sale when the hub has none, or for a prepaid order', async () => {
    await hold('100', 0, { shop: 'sold-out' });

    const made = await service.create(sourceId, order(false, line('100')));
    expect(activated).toEqual([]);
    expect(made.warnings.join(' ')).toContain('none on hand');

    await hold('200', 2, { shop: 'held' });
    await service.create(sourceId, { ...order(true, line('200')), orderNumber: 'PREPAID-1' });
    expect(activated).toEqual([]);
  });

  it('keeps the listing and says so when it cannot be put on sale', async () => {
    await hold('100', 1, { shop: 'single-variant' });
    refuseActivation = 'the product is archived';

    const made = await service.create(sourceId, order(false, line('100')));

    expect(draftLines).toEqual([
      { externalListingId: 'single-variant', quantity: 1, unitPrice: 100 },
    ]);
    expect(made.warnings.join(' ')).toContain('the product is archived');
  });

  it('warns when the counter would charge or show something else', async () => {
    await hold('300', 0, { shop: SHOP_VARIANT, condition: 'SEALED' });
    live.set(SHOP_VARIANT, { quantity: 0, price: 150 });

    const preview = await service.preview(sourceId, order(false, sealed('300')));
    expect(preview.lines[0]!.note).toContain('$1.50, not $1.00');
    expect(preview.lines[0]!.note).toContain('Shopify shows 0');

    // A prepaid draft is completed by the hub, so neither matters.
    const prepaid = await service.preview(sourceId, order(true, sealed('300')));
    expect(prepaid.lines[0]!.note).toBeUndefined();
  });

  it('follows a copy that was checked out, and clears the draft it came from', async () => {
    const single = await hold('100', 3);
    await service.create(sourceId, order(false, line('100')));
    const copy = duplicate('draft-1');
    await shopConnector.completeDraftOrder!(ctx, copy);

    expect(await service.listOpen(sourceId)).toEqual([]);

    const pickup = await prisma.pickupOrder.findFirstOrThrow();
    expect(pickup.status).toBe('completed');
    expect(pickup.shopOrderId).toBe(`order-${copy}`);
    expect(drafts.has('draft-1')).toBe(false);
    expect(await onHand(single)).toBe(2);
  });

  it('takes a copy’s sealed line once, though the order carries no attribute', async () => {
    const box = await hold('300', 5, { shop: SHOP_VARIANT, condition: 'SEALED' });
    await service.create(sourceId, order(false, sealed('300')));
    const copy = duplicate('draft-1');
    await shopConnector.completeDraftOrder!(ctx, copy);
    // `shopOrder` reports the order as `order-draft-1`; make the copy that order.
    drafts.set(copy, { ...drafts.get(copy)!, orderId: 'order-draft-1' });

    await shopOrder([{ variant: SHOP_VARIANT, quantity: 1, id: 'sale-1' }]);

    expect(await onHand(box)).toBe(4);
  });

  it('will not cancel once a copy was checked out, and otherwise deletes copies too', async () => {
    await hold('100', 5);
    const first = await service.create(sourceId, order(false, line('100')));
    duplicate('draft-1');

    await service.cancel(sourceId, first.pickup.id);
    expect(drafts.size).toBe(0);

    const second = await service.create(sourceId, order(false, line('100')));
    const secondCopy = duplicate('draft-1');
    await shopConnector.completeDraftOrder!(ctx, secondCopy);

    await expect(service.cancel(sourceId, second.pickup.id)).rejects.toThrow(
      'already been checked',
    );
  });

  it('leaves nothing behind when the draft is refused', async () => {
    const item = await hold('100', 5, { shop: SHOP_VARIANT });
    failDraft = 'no customer set';

    await expect(service.create(sourceId, order(true, line('100')))).rejects.toThrow(
      'no customer set',
    );

    expect(await onHand(item)).toBe(5);
    expect(await prisma.pickupOrder.count()).toBe(0);
  });

  it('counts a pickup once in the daily summary, under the item’s name', async () => {
    await hold('100', 5, { shop: SHOP_VARIANT });
    await service.create(sourceId, order(true, line('100', 2)));
    await shopOrder([{ variant: SHOP_VARIANT, quantity: 2, id: 'sale-1' }]);

    const summary = new SalesSummaryService(prisma as unknown as PrismaService, {} as never);
    const { lines } = await summary.linesFor({
      from: new Date(0),
      to: new Date(Date.now() + 60_000),
    } as never);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: 2, unlinked: false });
    expect(lines[0]!.label).toContain('Product 100');
  });

  it('does not re-apply a sale that was oversold', async () => {
    const item = await hold('100', 0, { shop: SHOP_VARIANT });
    await shopOrder([{ variant: SHOP_VARIANT, quantity: 1, id: 'sale-9' }]);
    await inventory.adjustQuantityOnHand(item, 4, { reason: 'intake' });

    // The same sale again, delivered under a different webhook.
    await prisma.webhookEvent.deleteMany();
    await shopOrder([{ variant: SHOP_VARIANT, quantity: 1, id: 'sale-9' }]);

    expect(await onHand(item)).toBe(4);
  });
});
