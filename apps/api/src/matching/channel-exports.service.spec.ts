import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import { createTcgPlayerConnector } from '@hub/connector-tcgplayer';
import type { Ctx } from '@hub/connector-sdk';
import { ChannelExportsService, EXPORTS_KEPT } from './channel-exports.service';
import { ListingComparisonService } from './listing-comparison.service';
import { InventoryService } from '../inventory/inventory.service';
import { SyncEventService } from '../sync/sync-event.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { ConnectorRegistry } from '../connectors/connector-registry.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Keeping a platform's exports: what the browser extension sends, and what the
 * channel card compares. The real TCGPlayer connector parses every file, so a
 * wrong file is refused here exactly as it would be in production.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const HEADER = [
  'TCGplayer Id',
  'Product Line',
  'Set Name',
  'Product Name',
  'Title',
  'Number',
  'Rarity',
  'Condition',
  'TCG Market Price',
  'TCG Direct Low',
  'TCG Low Price With Shipping',
  'TCG Low Price',
  'Total Quantity',
  'Add to Quantity',
  'TCG Marketplace Price',
  'Photo URL',
].join(',');

function exportWith(qty: number): Buffer {
  const cells = [
    '5550001',
    'Pokemon',
    'ME02: Phantasmal Flames',
    'Phantasmal Flames Booster Bundle',
    '',
    '',
    '',
    'Unopened',
    '',
    '',
    '',
    '',
    String(qty),
    '0',
    '29.99',
    '',
  ];
  return Buffer.from(`${HEADER}\r\n${cells.map((v) => `"${v}"`).join(',')}\r\n`);
}

let prisma: PrismaClient;
let exports: ChannelExportsService;
let inventory: InventoryService;
let channelId: string;

describeDb('ChannelExportsService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.stockMovement.deleteMany();
    await prisma.channelAllocation.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.sku.deleteMany();
    await prisma.catalogExternalRef.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.channelExport.deleteMany();
    await prisma.syncEvent.deleteMany();
    await prisma.pickupOrder.deleteMany();
    await prisma.channelInstance.deleteMany();

    const channel = await prisma.channelInstance.create({
      data: { connectorKey: 'tcgplayer', displayName: 'Collector Store', config: '{}' },
    });
    channelId = channel.id;

    const connector = createTcgPlayerConnector();
    const channels = {
      resolve: vi.fn(async () => ({
        connector,
        ctx: {
          channelInstanceId: channelId,
          config: {},
          secrets: {},
          logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        } as Ctx,
        displayName: 'Collector Store',
        enabled: true,
      })),
    } as unknown as ChannelContextFactory;

    inventory = new InventoryService(prisma as unknown as PrismaService);
    exports = new ChannelExportsService(
      prisma as unknown as PrismaService,
      channels,
      new ListingComparisonService(prisma as unknown as PrismaService, channels),
      { has: () => true, get: () => connector } as unknown as ConnectorRegistry,
      new SyncEventService(prisma as unknown as PrismaService),
    );
  });

  it('keeps a real export and reports it as received but not yet compared', async () => {
    const stored = await exports.store(
      channelId,
      { filename: 'TCGplayer__MyPricing.csv', content: exportWith(6) },
      'extension',
    );

    expect(stored).toMatchObject({ source: 'extension', rows: 1, comparedAt: null });
    const status = await exports.status(channelId);
    expect(status.latest?.id).toBe(stored.id);
    expect(status.lastCompared).toBeNull();
  });

  /** The extension sends whatever was downloaded; the wrong file must not be kept. */
  it('refuses a file that is not this platform’s inventory export', async () => {
    await expect(
      exports.store(
        channelId,
        {
          filename: 'PullSheet.csv',
          content: Buffer.from('Product Line,Product Name\r\n"a","b"\r\n'),
        },
        'extension',
      ),
    ).rejects.toThrow(/no listings/);
    expect(await prisma.channelExport.count()).toBe(0);
  });

  it('compares the newest export and stamps when it did', async () => {
    const item = await inventory.createInventoryItem({
      name: 'Phantasmal Flames Booster Bundle',
      game: 'Pokemon',
      setName: 'ME02: Phantasmal Flames',
      condition: 'SEALED',
      quantityOnHand: 4,
    });
    await prisma.channelAllocation.create({
      data: {
        inventoryItemId: item.inventoryItemId,
        channelInstanceId: channelId,
        mode: 'pooled',
        externalListingId: '5550001',
      },
    });

    await exports.store(channelId, { filename: 'old.csv', content: exportWith(9) }, 'upload');
    await exports.store(channelId, { filename: 'new.csv', content: exportWith(3) }, 'extension');

    const report = await exports.compareLatest(channelId, 'non-singles');

    // The newest file, not the first: TCGPlayer says 3, the hub 4 — a sale it missed.
    expect(report.export.filename).toBe('new.csv');
    expect(report.rows[0]).toMatchObject({
      status: 'linked',
      platformQuantity: 3,
      likelySold: true,
    });
    const status = await exports.status(channelId);
    expect(status.lastCompared?.filename).toBe('new.csv');
    expect(status.lastCompared?.comparedAt).not.toBeNull();
  });

  it('keeps only the newest few exports per channel', async () => {
    for (let i = 0; i < EXPORTS_KEPT + 2; i++) {
      await exports.store(channelId, { filename: `e${i}.csv`, content: exportWith(i) }, 'upload');
    }

    const kept = await prisma.channelExport.findMany({ orderBy: { receivedAt: 'asc' } });
    expect(kept).toHaveLength(EXPORTS_KEPT);
    expect(kept[0]!.filename).toBe('e2.csv');
  });

  it('offers the enabled channels that take an export as targets', async () => {
    await prisma.channelInstance.create({
      data: {
        connectorKey: 'tcgplayer',
        displayName: 'Switched off',
        config: '{}',
        enabled: false,
      },
    });

    expect(await exports.targets()).toEqual([
      { id: channelId, displayName: 'Collector Store', connectorKey: 'tcgplayer' },
    ]);
  });

  describe('lowering TCGPlayer', () => {
    let itemId: string;
    let shopId: string;

    beforeEach(async () => {
      const item = await inventory.createInventoryItem({
        name: 'Phantasmal Flames Booster Bundle',
        game: 'Pokemon',
        setName: 'ME02: Phantasmal Flames',
        condition: 'SEALED',
        quantityOnHand: 4,
      });
      itemId = item.inventoryItemId;
      shopId = (
        await prisma.channelInstance.create({
          data: { connectorKey: 'shopify', displayName: 'Shop', config: '{}' },
        })
      ).id;
      await prisma.channelAllocation.createMany({
        data: [
          {
            inventoryItemId: itemId,
            channelInstanceId: channelId,
            mode: 'pooled',
            externalListingId: '5550001',
          },
          {
            inventoryItemId: itemId,
            channelInstanceId: shopId,
            mode: 'pooled',
            externalListingId: 'shop-variant',
          },
        ],
      });
    });

    /** A sale as the inbound worker logs it. */
    const sold = (channel: string, listing: string, quantity: number) =>
      prisma.syncEvent.create({
        data: {
          direction: 'inbound',
          channelInstanceId: channel,
          entityType: 'order',
          entityId: `sale-${channel}-${listing}-${quantity}`,
          operation: 'sale',
          outcome: 'ok',
          payload: JSON.stringify({ sale: { externalListingId: listing, quantity } }),
        },
      });

    const receive = (qty: number) =>
      exports.store(channelId, { filename: 'p.csv', content: exportWith(qty) }, 'extension');

    const plan = async () => (await exports.compareLatest(channelId, 'non-singles')).reductions;

    it('ticks a card sold in the shop, and writes a file that takes it off once', async () => {
      await sold(shopId, 'shop-variant', 2);
      const stored = await receive(6);

      expect(await plan()).toMatchObject([
        { platformQuantity: 6, target: 4, by: 2, soldElsewhere: 2, suggested: true },
      ]);

      const file = await exports.reductionFile(channelId, stored.id, ['5550001']);
      const [header, line] = file.content.toString('utf8').split('\r\n');
      const columns = header!.split(',');
      const cells = line!.slice(1, -1).split('","');
      expect(cells[columns.indexOf('Add to Quantity')]).toBe('-2');
      // Everything else is their own row, price included.
      expect(cells[columns.indexOf('TCG Marketplace Price')]).toBe('29.99');
      expect(cells[columns.indexOf('Total Quantity')]).toBe('6');

      expect((await plan())[0]).toMatchObject({ suggested: false, blocked: /Already in a file/ });
      await expect(exports.reductionFile(channelId, stored.id, ['5550001'])).rejects.toThrow(
        /already in a file/,
      );
    });

    it('leaves a card nobody sold elsewhere unticked: it may be new stock there', async () => {
      await receive(6);

      expect(await plan()).toMatchObject([{ by: 2, soldElsewhere: 0, suggested: false }]);
    });

    it('counts copies held for a pickup order as already gone from TCGPlayer', async () => {
      await prisma.pickupOrder.create({
        data: {
          sourceChannelInstanceId: channelId,
          shopChannelInstanceId: shopId,
          orderNumber: 'ORDER-1',
          prepaid: false,
          status: 'open',
          lines: JSON.stringify([{ inventoryItemId: itemId, quantity: 1 }]),
        },
      });
      await sold(shopId, 'shop-variant', 1);
      await receive(4);

      expect(await plan()).toMatchObject([{ target: 3, by: 1, awaitingPickup: 1 }]);
    });

    it('will not lower from an export older than a sale TCGPlayer made', async () => {
      await sold(shopId, 'shop-variant', 2);
      const stored = await receive(6);
      await sold(channelId, '5550001', 1);

      expect((await plan())[0]).toMatchObject({ blocked: /sale there/ });
      await expect(exports.reductionFile(channelId, stored.id, ['5550001'])).rejects.toThrow();
    });

    it('will not make a file from an export over an hour old', async () => {
      await sold(shopId, 'shop-variant', 2);
      const stored = await receive(6);
      await prisma.channelExport.update({
        where: { id: stored.id },
        data: { receivedAt: new Date(Date.now() - 2 * 60 * 60_000) },
      });

      await expect(exports.reductionFile(channelId, stored.id, ['5550001'])).rejects.toThrow(
        /over an hour old/,
      );
    });
  });

  it('says plainly when there is nothing to compare', async () => {
    await expect(exports.compareLatest(channelId, 'non-singles')).rejects.toThrow(
      /No export has been received/,
    );
  });
});
