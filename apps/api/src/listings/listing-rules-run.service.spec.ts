import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@hub/db';
import { ListingAttributesService } from './listing-attributes.service';
import { ListingRulesRunService, RUN_STEP } from './listing-rules-run.service';
import { encodeListingDefaults } from '../channels/listing-defaults';
import type { PrismaService } from '../prisma/prisma.service';
import type { ChannelContextFactory } from '../connectors/channel-context.service';
import type { ListingRulesQueue } from '../queue/listing-rules-queue.service';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

let prisma: PrismaClient;
let channelId: string;

/** The store and the queue faked; the rules and the ledger real. */
function build() {
  const state = { refuses: new Set<string>(), refusesAll: false, off: false };
  const written: string[] = [];
  const queued: number[] = [];

  const connector = {
    key: 'shopify',
    displayName: 'Shopify',
    capabilities: ['listing.attributes'],
    rateLimit: { requestsPerSecond: 1000, burst: 1000 },
    updateListingAttributes: async (
      _ctx: unknown,
      req: { externalListingId: string; addTags: readonly string[] },
    ) => {
      if (state.refusesAll || state.refuses.has(req.externalListingId)) {
        throw new Error('Shopify said no');
      }
      written.push(req.externalListingId);
      return { added: [...req.addTags], tags: [...req.addTags], metafieldsSet: [] };
    },
  };
  const channels = {
    resolve: async (_id: string, options?: { requireEnabled?: boolean }) => {
      if (state.off && options?.requireEnabled) throw new Error('This channel is switched off.');
      return { connector, ctx: {}, displayName: 'Test Store' };
    },
  } as unknown as ChannelContextFactory;
  const queue = {
    enqueue: async (_channel: string, _run: string, index: number) => {
      queued.push(index);
    },
  } as unknown as ListingRulesQueue;

  const db = prisma as unknown as PrismaService;
  const attributes = new ListingAttributesService(db, channels);
  const runs = new ListingRulesRunService(db, channels, attributes, queue);
  return { runs, state, written, queued };
}

async function seed(count: number) {
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    const catalogItem = await prisma.catalogItem.create({
      data: { name: `Card ${n}`, searchName: `card ${n}`, game: 'Pokemon' },
    });
    const sku = await prisma.sku.create({
      data: { catalogItemId: catalogItem.id, condition: 'NM', printing: 'NORMAL', language: 'EN' },
    });
    const item = await prisma.inventoryItem.create({ data: { skuId: sku.id, quantityOnHand: 1 } });
    await prisma.channelAllocation.create({
      data: {
        inventoryItemId: item.id,
        channelInstanceId: channelId,
        mode: 'pooled',
        externalListingId: `listing-${n}`,
      },
    });
    ids.push(item.id);
  }
  return ids;
}

const setTag = (tag: string) =>
  prisma.channelInstance.update({
    where: { id: channelId },
    data: {
      listingDefaults: encodeListingDefaults({
        tagRules: [{ match: 'game', value: 'Pokemon', tag }],
      }),
    },
  });

describeDb('ListingRulesRunService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.setting.deleteMany({ where: { key: { startsWith: 'listings.ruleRun.' } } });
    await prisma.channelAllocation.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.sku.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.channelInstance.deleteMany();

    const channel = await prisma.channelInstance.create({
      data: { connectorKey: 'shopify', displayName: 'Test Store', config: '{}' },
    });
    channelId = channel.id;
    await setTag('Pokémon');
  });

  it('goes through every listing a step at a time', async () => {
    await seed(RUN_STEP + 5);
    const { runs, written, queued } = build();

    const started = await runs.start(channelId);
    expect(started).toMatchObject({ state: 'running', total: RUN_STEP + 5, done: 0 });

    await runs.step(channelId);
    expect(await runs.status(channelId)).toMatchObject({ state: 'running', done: RUN_STEP });
    await runs.step(channelId);

    expect(await runs.status(channelId)).toMatchObject({
      state: 'finished',
      done: RUN_STEP + 5,
      updated: RUN_STEP + 5,
      failed: 0,
    });
    expect(new Set(written).size).toBe(RUN_STEP + 5);
    expect(queued).toEqual([0, RUN_STEP]);
  });

  it('does nothing while paused and carries on when resumed', async () => {
    await seed(RUN_STEP + 1);
    const { runs, written, queued } = build();
    await runs.start(channelId);
    await runs.step(channelId);

    await runs.pause(channelId);
    await runs.step(channelId);
    expect(written).toHaveLength(RUN_STEP);

    await runs.resume(channelId);
    expect(queued.at(-1)).toBe(RUN_STEP);
    await runs.step(channelId);
    expect((await runs.status(channelId))!.state).toBe('finished');
  });

  it('refuses a second run while one is going, and allows it after a stop', async () => {
    await seed(2);
    const { runs } = build();
    await runs.start(channelId);

    await expect(runs.start(channelId)).rejects.toThrow(/already being applied/);
    await runs.stop(channelId);
    await expect(runs.start(channelId)).resolves.toMatchObject({ state: 'running' });
  });

  it('pauses itself when a whole step is refused', async () => {
    await seed(RUN_STEP * 2);
    const { runs, state, queued } = build();
    await runs.start(channelId);
    state.refusesAll = true;

    await runs.step(channelId);

    const status = await runs.status(channelId);
    expect(status).toMatchObject({ state: 'paused', failed: RUN_STEP });
    expect(status!.haltReason).toContain('Shopify said no');
    expect(queued).toEqual([0]);
  });

  it('waits where it is when the channel is switched off', async () => {
    await seed(3);
    const { runs, state } = build();
    await runs.start(channelId);
    state.off = true;

    await runs.step(channelId);

    expect(await runs.status(channelId)).toMatchObject({
      state: 'paused',
      done: 0,
      haltReason: 'This channel is switched off.',
    });
  });

  it('reports what failed so it can be tried again', async () => {
    const ids = await seed(3);
    const { runs, state, written } = build();
    state.refuses.add('listing-1');
    await runs.start(channelId);
    await runs.step(channelId);

    const status = await runs.status(channelId);
    expect(status).toMatchObject({ state: 'finished', updated: 2, failed: 1 });
    expect(status!.failedIds).toEqual([ids[1]]);

    state.refuses.clear();
    await runs.start(channelId, status!.failedIds);
    await runs.step(channelId);

    const retried = await runs.status(channelId);
    expect(retried).toMatchObject({ total: 1, updated: 1 });
    // Both runs count, so the list has nothing left to offer.
    expect(new Set(retried!.settledIds)).toEqual(new Set(ids));
    expect(written).toHaveLength(3);
  });

  it('forgets what was applied once the rules change', async () => {
    await seed(1);
    const { runs } = build();
    await runs.start(channelId);
    await runs.step(channelId);
    expect((await runs.status(channelId))!.settledIds).toHaveLength(1);

    await setTag('Pokemon TCG');

    expect((await runs.status(channelId))!.settledIds).toBeUndefined();
  });

  it('queues the next step again after a restart', async () => {
    await seed(RUN_STEP + 1);
    const { runs, queued } = build();
    await runs.start(channelId);
    await runs.step(channelId);
    queued.length = 0;

    await runs.continueRunning();

    expect(queued).toEqual([RUN_STEP]);
  });
});
