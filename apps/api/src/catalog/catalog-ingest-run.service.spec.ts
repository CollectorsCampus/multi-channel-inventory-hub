import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import { CatalogIngestRunService, HALT_AFTER_FAILURES } from './catalog-ingest-run.service';
import type { CatalogIngestService } from './catalog-ingest.service';
import type { CatalogIngestQueue } from '../queue/catalog-ingest-queue.service';
import type { PrismaService } from '../prisma/prisma.service';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const sets = Array.from({ length: 8 }, (_, i) => ({ setId: `3:${i}`, name: `Set ${i}` }));
const counts = { products: 10, created: 4, refreshed: 1, unchanged: 5 };

let prisma: PrismaClient;
let runs: CatalogIngestRunService;
let ingestSet: ReturnType<typeof vi.fn>;
let enqueue: ReturnType<typeof vi.fn>;

const start = (n = 3) =>
  runs.start({
    sourceKey: 'tcgcsv',
    game: 'Pokemon',
    setIds: sets.slice(0, n).map((s) => s.setId),
  });

describeDb('CatalogIngestRunService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.setting.deleteMany({ where: { key: { startsWith: 'catalog.ingestRun.' } } });
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.setting.deleteMany({ where: { key: { startsWith: 'catalog.ingestRun.' } } });
    ingestSet = vi.fn(async () => counts);
    enqueue = vi.fn(async () => {});
    runs = new CatalogIngestRunService(
      prisma as unknown as PrismaService,
      { listSets: vi.fn(async () => sets), ingestSet } as unknown as CatalogIngestService,
      { enqueue } as unknown as CatalogIngestQueue,
    );
  });

  it('has no status before anything has run', async () => {
    expect(await runs.status()).toBeNull();
  });

  it('reads one set per step and queues the next, until it finishes', async () => {
    await start();
    expect(enqueue).toHaveBeenCalledTimes(1);

    await runs.step();
    expect(ingestSet).toHaveBeenCalledWith('tcgcsv', '3:0');
    expect(await runs.status()).toMatchObject({
      state: 'running',
      done: 1,
      total: 3,
      currentSet: 'Set 1',
    });
    expect(enqueue).toHaveBeenLastCalledWith(expect.any(String), 1, expect.any(Number));

    await runs.step();
    await runs.step();
    expect(await runs.status()).toMatchObject({
      state: 'finished',
      done: 3,
      products: 30,
      created: 12,
    });
    // Start, and one for each of the two sets that had a successor.
    expect(enqueue).toHaveBeenCalledTimes(3);
  });

  it('records an unreadable set and carries on', async () => {
    ingestSet.mockRejectedValueOnce(new Error('tcgcsv responded 404'));
    await start();
    await runs.step();
    await runs.step();

    expect(await runs.status()).toMatchObject({
      state: 'running',
      done: 2,
      products: 10,
      problems: [{ setId: '3:0', set: 'Set 0', message: 'tcgcsv responded 404' }],
    });
  });

  it('pauses itself when set after set fails', async () => {
    ingestSet.mockRejectedValue(new Error('tcgcsv responded 429'));
    await start(8);
    for (let i = 0; i < HALT_AFTER_FAILURES; i++) await runs.step();

    const status = await runs.status();
    expect(status).toMatchObject({ state: 'paused', done: HALT_AFTER_FAILURES });
    expect(status!.haltReason).toContain('429');

    // A step already queued does nothing while paused.
    await runs.step();
    expect(ingestSet).toHaveBeenCalledTimes(HALT_AFTER_FAILURES);

    ingestSet.mockResolvedValue(counts);
    await runs.resume();
    await runs.step();
    expect(await runs.status()).toMatchObject({ state: 'running', done: HALT_AFTER_FAILURES + 1 });
  });

  it('keeps a pause pressed while a set is loading', async () => {
    await start();
    ingestSet.mockImplementationOnce(async () => {
      await runs.pause();
      return counts;
    });
    enqueue.mockClear();
    await runs.step();

    expect(await runs.status()).toMatchObject({ state: 'paused', done: 1 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('refuses a second run until the first is stopped', async () => {
    await start();
    await expect(start()).rejects.toThrow('already running');

    await runs.stop();
    await expect(runs.resume()).rejects.toThrow('no background ingest');
    expect(await start(2)).toMatchObject({ state: 'running', done: 0, total: 2 });
  });

  it('refuses set ids the source does not offer', async () => {
    await expect(runs.start({ sourceKey: 'tcgcsv', setIds: ['9:9'] })).rejects.toThrow(
      'None of those sets',
    );
  });

  it('queues the next step again after a restart, only while running', async () => {
    await start();
    enqueue.mockClear();
    await runs.continueIfRunning();
    expect(enqueue).toHaveBeenCalledWith(expect.any(String), 0);

    await runs.pause();
    enqueue.mockClear();
    await runs.continueIfRunning();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
