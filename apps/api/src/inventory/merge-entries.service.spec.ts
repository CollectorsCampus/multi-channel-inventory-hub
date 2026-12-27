import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@hub/db';
import { MergeEntriesService } from './merge-entries.service';
import type { PrismaService } from '../prisma/prisma.service';

/** Folding two inventory entries together, against a real database. */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

let prisma: PrismaClient;
let service: MergeEntriesService;

async function entry(
  name: string,
  refs: Array<[string, string]>,
  options: { printing?: string; condition?: string; onHand?: number; history?: string[] } = {},
) {
  const item = await prisma.catalogItem.create({
    data: {
      name,
      searchName: name.toLowerCase(),
      game: 'Test',
      externalRefs: { create: refs.map(([source, externalId]) => ({ source, externalId })) },
      skus: {
        create: {
          condition: options.condition ?? 'NM',
          printing: options.printing ?? 'NORMAL',
          language: 'EN',
        },
      },
    },
    include: { skus: true },
  });
  const inventory = await prisma.inventoryItem.create({
    data: {
      skuId: item.skus[0]!.id,
      quantityOnHand: options.onHand ?? 0,
      movements: {
        create: (options.history ?? []).map((note) => ({
          delta: 1,
          resultingOnHand: 1,
          reason: 'intake',
          note,
        })),
      },
    },
  });
  return { id: inventory.id, catalogItemId: item.id };
}

async function channel() {
  return prisma.channelInstance.create({
    data: { connectorKey: 'shopify', displayName: 'Shop', config: '{}' },
  });
}

describeDb('MergeEntriesService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
    service = new MergeEntriesService(prisma as unknown as PrismaService);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.pickupOrder.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.channelInstance.deleteMany();
  });

  it('keeps the history, moves the other ids and removes the duplicate', async () => {
    const keep = await entry('Katress (OSR)', [['tcgcsv', '714002']], { printing: 'FOIL' });
    const old = await entry('Katress - 075OSR', [['palworld', 'EBP01-075OSR']], {
      history: ['first intake'],
    });

    const report = await service.merge(keep.id, old.id);

    expect(report).toMatchObject({ movedMovements: 1, removedCatalogItem: true });
    const kept = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: keep.id },
      include: {
        movements: true,
        sku: { include: { catalogItem: { include: { externalRefs: true } } } },
      },
    });
    expect(kept.quantityOnHand).toBe(0);
    expect(kept.movements.map((m) => m.note)).toEqual([
      'first intake · from merged entry "Katress - 075OSR"',
    ]);
    expect(kept.sku.catalogItem.externalRefs.map((r) => r.source).sort()).toEqual([
      'palworld',
      'tcgcsv',
    ]);
    expect(await prisma.inventoryItem.count()).toBe(1);
    expect(await prisma.catalogItem.count()).toBe(1);
  });

  it('refuses a duplicate that holds stock', async () => {
    const keep = await entry('A', [['tcgcsv', '1']]);
    const old = await entry('A old', [['palworld', 'a']], { onHand: 2 });

    await expect(service.merge(keep.id, old.id)).rejects.toThrow(/still holds stock/);
    expect(await prisma.inventoryItem.count()).toBe(2);
  });

  it('refuses a duplicate that is still on a channel', async () => {
    const keep = await entry('A', [['tcgcsv', '1']]);
    const old = await entry('A old', [['palworld', 'a']]);
    const shop = await channel();
    await prisma.channelAllocation.create({
      data: { inventoryItemId: old.id, channelInstanceId: shop.id },
    });

    await expect(service.merge(keep.id, old.id)).rejects.toThrow(/still on a channel/);
  });

  it('refuses two products one catalogue keeps apart', async () => {
    const first = await entry('A', [['tcgcsv', '1']]);
    const second = await entry('A (2nd Edition)', [['tcgcsv', '2']]);

    await expect(service.merge(first.id, second.id)).rejects.toThrow(/two products/);
  });

  it('refuses a different condition', async () => {
    const keep = await entry('A', [['tcgcsv', '1']]);
    const old = await entry('A old', [['palworld', 'a']], { condition: 'LP' });

    await expect(service.merge(keep.id, old.id)).rejects.toThrow(/condition or language/);
  });

  it('refuses a duplicate waiting on a pickup order', async () => {
    const keep = await entry('A', [['tcgcsv', '1']]);
    const old = await entry('A old', [['palworld', 'a']]);
    const shop = await channel();
    await prisma.pickupOrder.create({
      data: {
        sourceChannelInstanceId: shop.id,
        shopChannelInstanceId: shop.id,
        orderNumber: 'AAAA-1111',
        prepaid: true,
        status: 'open',
        lines: JSON.stringify([{ inventoryItemId: old.id }]),
      },
    });

    await expect(service.merge(keep.id, old.id)).rejects.toThrow(/AAAA-1111/);
  });

  it('removes only the one SKU when its catalogue item has others', async () => {
    const keep = await entry('A', [['tcgcsv', '1']], { printing: 'FOIL' });
    const sku = await prisma.sku.create({
      data: { catalogItemId: keep.catalogItemId, condition: 'NM', printing: 'NORMAL' },
    });
    const stray = await prisma.inventoryItem.create({ data: { skuId: sku.id } });

    const report = await service.merge(keep.id, stray.id);

    expect(report.removedCatalogItem).toBe(false);
    expect(await prisma.sku.count()).toBe(1);
    expect(await prisma.catalogItem.count()).toBe(1);
  });
});
