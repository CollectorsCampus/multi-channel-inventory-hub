import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import { createTcgPlayerConnector } from '@hub/connector-tcgplayer';
import type { CatalogCandidate, Ctx } from '@hub/connector-sdk';
import { SinglesImportService } from './singles-import.service';
import { MatchingService } from './matching.service';
import { IntakeService } from '../inventory/intake.service';
import { InventoryService } from '../inventory/inventory.service';
import { AlertsService } from '../sync/alerts.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { CatalogIngestService } from '../catalog/catalog-ingest.service';
import type { CatalogSourceRegistry } from '../catalog/catalog-source-registry.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * A real pricing export into a real ledger. The point is the counts: taken once,
 * never doubled by running again, and never written over one the hub holds.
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

const row = (id: string, name: string, number: string, condition: string, qty: number) =>
  [id, 'Magic', 'Ixalan', name, '', number, 'R', condition, '', '', '', '', qty, 0, '1.50', '']
    .map((v) => `"${v}"`)
    .join(',');

const EXPORT = [
  HEADER,
  row('700001', 'Hostage Taker', '223', 'Lightly Played', 2),
  row('700002', 'Hostage Taker', '223', 'Near Mint Foil', 1),
  row('700003', 'Forest', '267', 'Near Mint', 4),
  row('700004', 'Not In The Set', '1', 'Near Mint', 1),
  row('700005', 'Sold Out', '2', 'Near Mint', 0),
  row('700006', 'Ixalan Booster Box', '', 'Unopened', 3),
].join('\r\n');

const card = (sourceId: string, name: string, collectorNumber: string) =>
  ({
    sourceKey: 'tcgcsv',
    sourceId,
    name,
    collectorNumber,
    game: 'Magic',
    setName: 'Ixalan',
    externalIds: { tcgcsv: sourceId, tcgplayer: sourceId },
  }) as CatalogCandidate & { sourceKey: string };

const PRODUCTS = [
  card('1001', 'Hostage Taker', '223'),
  card('1002', 'Forest', '266'),
  card('1003', 'Forest', '267'),
  card('1004', 'Sold Out', '2'),
];

let prisma: PrismaClient;
let singles: SinglesImportService;
let inventory: InventoryService;
let channelId: string;

describeDb('SinglesImportService', () => {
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
    await prisma.channelExport.create({
      data: {
        channelInstanceId: channelId,
        filename: 'MyPricing.csv',
        source: 'upload',
        content: EXPORT,
        rows: 6,
      },
    });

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

    const catalog = {
      fetchCandidate: vi.fn(async (_source: string, id: string) =>
        PRODUCTS.find((p) => p.sourceId === id),
      ),
      canRefetch: vi.fn(() => true),
    } as unknown as CatalogService;
    const ingest = {
      listSets: vi.fn(async () => [{ setId: '1:2', name: 'Ixalan', game: 'Magic' }]),
      fetchSet: vi.fn(async () => PRODUCTS),
    } as unknown as CatalogIngestService;

    inventory = new InventoryService(prisma as unknown as PrismaService);
    const intake = new IntakeService(
      prisma as unknown as PrismaService,
      catalog,
      inventory,
      new AlertsService(prisma as unknown as PrismaService),
    );
    const matching = new MatchingService(
      prisma as unknown as PrismaService,
      channels,
      {} as CatalogSourceRegistry,
      catalog,
      intake,
      inventory,
    );
    singles = new SinglesImportService(
      prisma as unknown as PrismaService,
      channels,
      ingest,
      intake,
      matching,
    );
  });

  const run = async () => {
    const plan = await singles.plan(channelId);
    return singles.importSet(channelId, {
      exportId: plan.exportId,
      game: 'Magic',
      setName: 'Ixalan',
    });
  };

  const held = () =>
    prisma.inventoryItem.findMany({
      select: {
        quantityOnHand: true,
        sku: {
          select: {
            condition: true,
            printing: true,
            catalogItem: { select: { name: true, collectorNumber: true } },
          },
        },
        allocations: { select: { externalListingId: true, price: true } },
      },
      orderBy: { sku: { catalogItem: { name: 'asc' } } },
    });

  it('plans the singles in stock, leaving sealed and sold-out rows alone', async () => {
    expect(await singles.plan(channelId)).toMatchObject({
      listings: 4,
      cards: 8,
      linked: 0,
      sets: [{ game: 'Magic', setName: 'Ixalan', listings: 4, cards: 8 }],
    });
  });

  it('takes each card in at TCGPlayer’s count, linked at its price', async () => {
    const result = await run();

    expect(result).toMatchObject({ added: 3, cards: 7, linkedHeld: 0 });
    expect(result.skipped).toEqual([expect.objectContaining({ externalListingId: '700004' })]);
    const items = await held();
    expect(items).toHaveLength(3);
    const forest = items.find((i) => i.sku.catalogItem.name === 'Forest')!;
    expect(forest).toMatchObject({
      quantityOnHand: 4,
      sku: { condition: 'NM', catalogItem: { collectorNumber: '267' } },
      allocations: [{ externalListingId: '700003', price: 150 }],
    });
  });

  it('adds nothing the second time, even asked twice at once', async () => {
    const plan = await singles.plan(channelId);
    const ask = () =>
      singles.importSet(channelId, { exportId: plan.exportId, game: 'Magic', setName: 'Ixalan' });

    const [first, second] = await Promise.all([ask(), ask()]);
    await run();

    expect(first.added).toBe(3);
    expect(second.added).toBe(0);
    const items = await held();
    expect(items.reduce((total, i) => total + i.quantityOnHand, 0)).toBe(7);
    expect((await singles.plan(channelId)).listings).toBe(1);
  });

  it('links a card already held and keeps the hub’s count', async () => {
    await inventory.createInventoryItem({
      name: 'Forest',
      game: 'Magic',
      setName: 'Ixalan',
      condition: 'NM',
      quantityOnHand: 1,
      externalSource: 'tcgplayer',
      externalId: '1003',
    });

    const result = await run();

    expect(result).toMatchObject({ added: 2, linkedHeld: 1 });
    const forest = (await held()).find((i) => i.sku.catalogItem.name === 'Forest')!;
    expect(forest.quantityOnHand).toBe(1);
    expect(forest.allocations).toEqual([expect.objectContaining({ externalListingId: '700003' })]);
  });
});
