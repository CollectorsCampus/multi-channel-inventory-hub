import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import { createTcgPlayerConnector } from '@hub/connector-tcgplayer';
import type { Ctx } from '@hub/connector-sdk';
import { ChannelExportsService, EXPORTS_KEPT } from './channel-exports.service';
import { ListingComparisonService } from './listing-comparison.service';
import { InventoryService } from '../inventory/inventory.service';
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

  it('says plainly when there is nothing to compare', async () => {
    await expect(exports.compareLatest(channelId, 'non-singles')).rejects.toThrow(
      /No export has been received/,
    );
  });
});
