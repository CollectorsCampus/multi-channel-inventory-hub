import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import { createTcgPlayerConnector } from '@hub/connector-tcgplayer';
import type { CatalogCandidate, Ctx } from '@hub/connector-sdk';
import { ListingComparisonService } from './listing-comparison.service';
import { MatchingService } from './matching.service';
import { IntakeService } from '../inventory/intake.service';
import { InventoryService } from '../inventory/inventory.service';
import { AlertsService } from '../sync/alerts.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { CatalogSourceRegistry } from '../catalog/catalog-source-registry.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Comparing a real TCGPlayer pricing export against a real ledger.
 *
 * The real connector parses the file, so this proves the whole path the
 * operator takes: their export in, TCGPlayer's descriptions out of the
 * connector, matched against rows the database actually holds — and then the
 * link they click, landing as an allocation the next comparison reports as
 * linked.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

// A real Pro account's header, including the My Store columns.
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
  'My Store Reserve Quantity',
  'My Store Price',
  'Photo URL',
].join(',');

const row = (cells: {
  id: string;
  line: string;
  set: string;
  name: string;
  condition: string;
  qty: number;
  price: string;
}) =>
  [
    cells.id,
    cells.line,
    cells.set,
    cells.name,
    '',
    '',
    '',
    cells.condition,
    '',
    '',
    '',
    '',
    String(cells.qty),
    '0',
    cells.price,
    '0',
    '',
    '',
  ]
    .map((v) => `"${v.replace(/"/g, '""')}"`)
    .join(',');

const EXPORT = Buffer.from(
  [
    HEADER,
    // Held in the hub, by its exact TCGPlayer name and set.
    row({
      id: '5550001',
      line: 'Pokemon',
      set: 'ME02: Phantasmal Flames',
      name: 'Phantasmal Flames Booster Bundle',
      condition: 'Unopened',
      qty: 6,
      price: '29.99',
    }),
    // A playmat entered by hand: no catalogue reference at all.
    row({
      id: '5550002',
      line: 'Playmats',
      set: 'Ultra PRO Playmats',
      name: 'Ultra PRO Playmat - Charizard',
      condition: 'Unopened',
      qty: 2,
      price: '24.99',
    }),
    // Nothing anywhere by this name.
    row({
      id: '5550003',
      line: 'Deck Boxes',
      set: 'Dragon Shield',
      name: 'Dragon Shield Deck Shell - Jet',
      condition: 'Unopened',
      qty: 3,
      price: '9.99',
    }),
    // A single: out of scope for non-singles.
    row({
      id: '5550004',
      line: 'Pokemon',
      set: 'ME02: Phantasmal Flames',
      name: 'Mega Charizard X ex - 013/094',
      condition: 'Near Mint Holofoil',
      qty: 1,
      price: '80.00',
    }),
  ].join('\r\n') + '\r\n',
);

let prisma: PrismaClient;
let comparison: ListingComparisonService;
let matching: MatchingService;
let inventory: InventoryService;
let channelId: string;

describeDb('ListingComparisonService', () => {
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
    const catalog = {
      fetchCandidate: vi.fn(async () => null as (CatalogCandidate & { sourceKey: string }) | null),
      canRefetch: vi.fn(() => true),
    } as unknown as CatalogService;
    const intake = new IntakeService(
      prisma as unknown as PrismaService,
      catalog,
      inventory,
      new AlertsService(prisma as unknown as PrismaService),
    );

    comparison = new ListingComparisonService(prisma as unknown as PrismaService, channels);
    matching = new MatchingService(
      prisma as unknown as PrismaService,
      channels,
      {} as CatalogSourceRegistry,
      catalog,
      intake,
      inventory,
    );
  });

  const seedBundle = () =>
    inventory.createInventoryItem({
      name: 'Phantasmal Flames Booster Bundle',
      game: 'Pokemon',
      setName: 'ME02: Phantasmal Flames',
      condition: 'SEALED',
      quantityOnHand: 4,
      externalSource: 'tcgcsv',
      externalId: '654321',
    });

  const seedPlaymat = () =>
    inventory.createInventoryItem({
      name: 'Ultra PRO Playmat - Charizard',
      condition: 'SEALED',
      quantityOnHand: 2,
    });

  const compare = (scope: 'non-singles' | 'all' = 'non-singles') =>
    comparison.compare(channelId, { filename: 'MyPricing.csv', content: EXPORT }, scope);

  it('sorts a real export into proposed, unmatched and out of scope', async () => {
    const bundle = await seedBundle();
    const playmat = await seedPlaymat();

    const report = await compare();
    const byId = new Map(report.rows.map((r) => [r.externalListingId, r]));

    expect(report.summary).toMatchObject({
      rows: 3,
      proposed: 2,
      unmatched: 1,
      outOfScope: 1,
      linked: 0,
    });
    expect(byId.get('5550001')!.candidates[0]).toMatchObject({
      kind: 'inventory',
      inventoryItemId: bundle.inventoryItemId,
      evidence: 'name-and-set',
      attribution: { sourceKey: 'tcgcsv', sourceId: '654321' },
    });
    // Matched by name alone — the playmat's hub row names no set.
    expect(byId.get('5550002')!.candidates[0]).toMatchObject({
      kind: 'inventory',
      inventoryItemId: playmat.inventoryItemId,
      evidence: 'name',
    });
    expect(byId.get('5550003')!.status).toBe('unmatched');
    expect(byId.has('5550004')).toBe(false);
  });

  it('leaves the reserve alone when comparing and when setting a count', async () => {
    const bundle = await seedBundle();
    const id = bundle.inventoryItemId;
    await inventory.setReserveQuantity(id, 1);
    await matching.linkItem(channelId, { externalListingId: '5550001', inventoryItemId: id });
    const row = async () => (await compare()).rows.find((r) => r.externalListingId === '5550001')!;

    const before = await row();
    expect(before.item).toMatchObject({ onHand: 4, forSale: 3, settable: true });

    // The export's own figure, asked twice: on hand is that plus the reserve.
    const count = before.platformQuantity;
    for (let i = 0; i < 2; i++) {
      await inventory.setQuantityForSale(id, count, { channelInstanceId: channelId });
    }

    const after = await row();
    expect(after.item).toMatchObject({ onHand: count + 1, forSale: count });
    expect(after.quantityDiffers).toBe(false);
    const ledger = await inventory.getLedger(id);
    expect(ledger.reserveQuantity).toBe(1);
  });

  it('will not set a count where the channel has a fixed share', async () => {
    const bundle = await seedBundle();
    const id = bundle.inventoryItemId;
    await inventory.upsertAllocation(id, {
      channelInstanceId: channelId,
      mode: 'fixed',
      quantityAllocated: 2,
      externalListingId: '5550001',
    });

    await expect(
      inventory.setQuantityForSale(id, 1, { channelInstanceId: channelId }),
    ).rejects.toThrow('fixed share');
  });

  it('writes nothing while comparing', async () => {
    await seedBundle();
    await compare();
    expect(await prisma.channelAllocation.count()).toBe(0);
    expect(await prisma.stockMovement.count({ where: { reason: { not: 'intake' } } })).toBe(0);
  });

  /**
   * The whole loop: link the playmat by inventory id — it has no catalogue
   * reference, so `confirm` could not reach it — then compare again and see it
   * reported as linked, with both quantities, and no stock credited.
   */
  it('links an item by id, and the next comparison reports it linked', async () => {
    await seedBundle();
    const playmat = await seedPlaymat();

    const first = await matching.linkItem(channelId, {
      externalListingId: '5550002',
      inventoryItemId: playmat.inventoryItemId,
      price: 2499,
    });
    expect(first).toEqual({ outcome: 'linked' });

    const again = await matching.linkItem(channelId, {
      externalListingId: '5550002',
      inventoryItemId: playmat.inventoryItemId,
      price: 2499,
    });
    expect(again).toEqual({ outcome: 'unchanged' });

    const allocation = await prisma.channelAllocation.findFirstOrThrow({
      where: { channelInstanceId: channelId },
    });
    expect(allocation).toMatchObject({ externalListingId: '5550002', price: 2499, mode: 'pooled' });

    const item = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: playmat.inventoryItemId },
    });
    expect(item.quantityOnHand).toBe(2);

    const report = await compare();
    const linked = report.rows.find((r) => r.externalListingId === '5550002')!;
    expect(linked).toMatchObject({
      status: 'linked',
      platformQuantity: 2,
      item: { inventoryItemId: playmat.inventoryItemId, onHand: 2 },
      quantityDiffers: false,
    });
  });

  /** A count set from the file reaches every other channel the item is on; say which. */
  it('names the other channels a linked item drives', async () => {
    const bundle = await seedBundle();
    const shop = await prisma.channelInstance.create({
      data: { connectorKey: 'shopify', displayName: 'Web Store', config: '{}' },
    });
    await prisma.channelAllocation.create({
      data: {
        inventoryItemId: bundle.inventoryItemId,
        channelInstanceId: shop.id,
        mode: 'pooled',
        externalListingId: 'gid://shopify/ProductVariant/1',
      },
    });
    await matching.linkItem(channelId, {
      externalListingId: '5550001',
      inventoryItemId: bundle.inventoryItemId,
    });

    const report = await compare();
    const row = report.rows.find((r) => r.externalListingId === '5550001')!;
    expect(row.item?.alsoOn).toEqual(['Web Store (shopify)']);
  });

  it('refuses to link a listing another item already drives', async () => {
    const bundle = await seedBundle();
    const playmat = await seedPlaymat();
    await matching.linkItem(channelId, {
      externalListingId: '5550001',
      inventoryItemId: bundle.inventoryItemId,
    });

    await expect(
      matching.linkItem(channelId, {
        externalListingId: '5550001',
        inventoryItemId: playmat.inventoryItemId,
      }),
    ).rejects.toThrow(/already linked to a different inventory item/);
  });

  it('refuses to give one item a second listing on the same channel', async () => {
    const bundle = await seedBundle();
    await matching.linkItem(channelId, {
      externalListingId: '5550001',
      inventoryItemId: bundle.inventoryItemId,
    });

    await expect(
      matching.linkItem(channelId, {
        externalListingId: '5550009',
        inventoryItemId: bundle.inventoryItemId,
      }),
    ).rejects.toThrow(/one item can drive one listing per channel/);
  });

  it('lists stocked hub items the export does not carry', async () => {
    await seedBundle();
    await inventory.createInventoryItem({
      name: 'Surging Sparks Elite Trainer Box',
      game: 'Pokemon',
      condition: 'SEALED',
      quantityOnHand: 3,
    });

    // The bundle is in the file — proposed for a row, not missing from it.
    const report = await compare();
    expect(report.hubOnly.map((i) => i.name)).toEqual(['Surging Sparks Elite Trainer Box']);
  });

  it('includes singles when asked for everything', async () => {
    const report = await compare('all');
    expect(report.summary).toMatchObject({ rows: 4, outOfScope: 0 });
  });

  /**
   * The storefront side: items the comparison linked on TCGPlayer, looked for
   * among a Shopify-shaped channel's listings. Reads only — the count beside
   * each listing is what linking would replace.
   */
  it('finds the storefront listing for a TCGPlayer-linked item, with its live count', async () => {
    const bundle = await seedBundle();
    const playmat = await seedPlaymat();
    await matching.linkItem(channelId, {
      externalListingId: '5550001',
      inventoryItemId: bundle.inventoryItemId,
    });
    await matching.linkItem(channelId, {
      externalListingId: '5550002',
      inventoryItemId: playmat.inventoryItemId,
    });

    const shop = await prisma.channelInstance.create({
      data: { connectorKey: 'shopify', displayName: 'Web Store', config: '{}' },
    });
    // Already linked on the storefront: counted, not offered again.
    await prisma.channelAllocation.create({
      data: {
        inventoryItemId: playmat.inventoryItemId,
        channelInstanceId: shop.id,
        mode: 'pooled',
        externalListingId: 'gid://shopify/ProductVariant/9',
      },
    });

    const storefront = {
      key: 'shopify',
      capabilities: ['listing.enumerate', 'reconcile'],
      enumerateListings: vi.fn(async (_ctx: Ctx, request: { cursor?: string }) =>
        request.cursor === undefined
          ? {
              listings: [
                {
                  externalListingId: 'gid://shopify/ProductVariant/1',
                  title: 'Pokémon TCG: Phantasmal Flames Booster Bundle - Default Title',
                  price: 3499,
                },
                { externalListingId: 'gid://shopify/ProductVariant/2', title: 'Binder' },
              ],
              nextCursor: 'page-2',
            }
          : {
              listings: [
                {
                  externalListingId: 'gid://shopify/ProductVariant/9',
                  title: 'Ultra PRO Playmat - Charizard',
                },
              ],
            },
      ),
      fetchLiveState: vi.fn(async (_ctx: Ctx, ids: string[]) =>
        ids.map((id) => ({ externalListingId: id, quantity: 11, price: 3499, active: true })),
      ),
    };
    const service = new ListingComparisonService(
      prisma as unknown as PrismaService,
      {
        resolve: vi.fn(async () => ({
          connector: storefront,
          ctx: { channelInstanceId: shop.id } as Ctx,
          displayName: 'Web Store',
          enabled: true,
        })),
      } as unknown as ChannelContextFactory,
    );

    const report = await service.crossLink(shop.id, channelId);

    expect(report).toMatchObject({
      checked: 1,
      alreadyLinked: 1,
      listingsScanned: 3,
      quantitiesKnown: true,
      notFound: 0,
    });
    expect(report.rows).toEqual([
      expect.objectContaining({
        inventoryItemId: bundle.inventoryItemId,
        onHand: 4,
        fromListingId: '5550001',
        status: 'proposed',
        listings: [
          expect.objectContaining({
            externalListingId: 'gid://shopify/ProductVariant/1',
            quantity: 11,
            price: 3499,
            confidence: 'possible',
          }),
        ],
      }),
    ]);
    // Only the offered listing is asked about, and nothing was written.
    expect(storefront.fetchLiveState).toHaveBeenCalledWith(expect.anything(), [
      'gid://shopify/ProductVariant/1',
    ]);
    expect(await prisma.channelAllocation.count({ where: { channelInstanceId: shop.id } })).toBe(1);
  });

  it('refuses to look for a channel’s items on that same channel', async () => {
    await expect(comparison.crossLink(channelId, channelId)).rejects.toThrow(/different channel/);
  });
});
