import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import type { ChannelListing, CreateListingRequest, Ctx } from '@hub/connector-sdk';
import { SinglesListingService } from './singles-listing.service';
import { ListingCreationService } from './listing-creation.service';
import { InventoryService } from '../inventory/inventory.service';
import type { IntakeService } from '../inventory/intake.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * A store holding one of three cards already, as a draft. What matters: it is
 * linked and not made again, its other condition joins it, and nothing goes on
 * sale unless asked.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

let prisma: PrismaClient;
let inventory: InventoryService;
let singles: SinglesListingService;
let channelId: string;
let store: ChannelListing[];
const createListing = vi.fn(async (_ctx: Ctx, req: CreateListingRequest) => ({
  externalListingId: `made:${req.sku}`,
  createdProduct: !req.siblingListingId,
  alreadyExisted: false,
}));
const updateListingStatus = vi.fn(async () => ({ changed: true }));

describeDb('SinglesListingService', () => {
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
    createListing.mockClear();
    updateListingStatus.mockClear();
    store = [
      {
        externalListingId: 'gid:held',
        title: 'Forest - Ixalan - Near Mint',
        hubSku: 'tcgplayer:100:NM:NORMAL:EN',
        price: 25,
        active: false,
      },
    ];

    const shop = await prisma.channelInstance.create({
      data: { connectorKey: 'shopify', displayName: 'Shop', config: '{}' },
    });
    channelId = shop.id;
    const marketplace = await prisma.channelInstance.create({
      data: { connectorKey: 'tcgplayer', displayName: 'Marketplace', config: '{}' },
    });

    const channels = {
      resolve: vi.fn(async () => ({
        connector: {
          key: 'shopify',
          displayName: 'Shopify',
          capabilities: ['listing.create', 'listing.enumerate', 'listing.status'],
          rateLimit: { requests: 1000, perSeconds: 1 },
          enumerateListings: vi.fn(async () => ({ listings: store })),
          createListing,
          updateListingStatus,
        },
        ctx: {} as Ctx,
        displayName: 'Shop',
        enabled: true,
      })),
    } as unknown as ChannelContextFactory;

    inventory = new InventoryService(prisma as unknown as PrismaService);
    const creation = new ListingCreationService(
      prisma as unknown as PrismaService,
      channels,
      inventory,
      {} as IntakeService,
    );
    singles = new SinglesListingService(
      prisma as unknown as PrismaService,
      channels,
      inventory,
      creation,
    );

    for (const [name, externalId, conditions] of [
      ['Forest', '100', ['NM', 'LP']],
      ['Island', '200', ['NM']],
    ] as const) {
      const card = await prisma.catalogItem.create({
        data: {
          name,
          searchName: name.toLowerCase(),
          game: 'Magic',
          setName: 'Ixalan',
          externalRefs: { create: [{ source: 'tcgplayer', externalId }] },
        },
      });
      for (const condition of conditions) {
        const sku = await prisma.sku.create({ data: { catalogItemId: card.id, condition } });
        const held = await prisma.inventoryItem.create({
          data: { skuId: sku.id, quantityOnHand: 2 },
        });
        await inventory.upsertAllocation(held.id, {
          channelInstanceId: marketplace.id,
          mode: 'pooled',
          price: 40,
        });
      }
    }
  });

  const run = async (publish: boolean) => {
    const check = await singles.check(channelId);
    const batch = await singles.run(channelId, { planId: check.planId, from: 0, publish });
    return { check, batch };
  };

  const shopLinks = () =>
    prisma.channelAllocation.findMany({
      where: { channelInstanceId: channelId },
      select: { externalListingId: true, price: true },
    });

  it('links what is there, adds its condition beside it and makes the rest', async () => {
    const { check, batch } = await run(false);

    expect(check).toMatchObject({ existing: 1, variants: 1, create: 1, skipped: [] });
    expect(batch).toMatchObject({ linked: 1, variants: 1, created: 1, published: 0, total: 3 });
    expect(updateListingStatus).not.toHaveBeenCalled();
    expect(createListing).toHaveBeenCalledTimes(2);
    expect(createListing.mock.calls[0]![1]).toMatchObject({
      siblingListingId: 'gid:held',
      price: 40,
    });
    const links = await shopLinks();
    expect(links).toHaveLength(3);
    expect(links).toContainEqual({ externalListingId: 'gid:held', price: 25 });
  });

  it('puts them on sale only when asked', async () => {
    const { batch } = await run(true);

    expect(batch.published).toBe(3);
  });

  it('has nothing left to do the second time', async () => {
    await run(false);
    store = (await shopLinks()).map((row) => ({
      externalListingId: row.externalListingId!,
      title: 'x',
      active: false,
    }));

    const again = await singles.check(channelId);

    expect(again).toMatchObject({ existing: 0, variants: 0, create: 0, drafts: 3 });
  });

  it('refuses a run from a check it no longer holds', async () => {
    await expect(
      singles.run(channelId, { planId: 'gone', from: 0, publish: false }),
    ).rejects.toThrow(/Check the store again/);
  });
});
