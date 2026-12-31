import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { ConfigService } from '@nestjs/config';
import { RepriceQueue } from './reprice-queue.service';
import { REPRICE_QUEUE } from './outbound-queue.service';

/**
 * "Sweep now" against a real Redis: pressing twice must not run two, and a
 * finished or failed sweep must not stop the next one being asked for.
 */

const url = process.env.TEST_REDIS_URL;
const describeRedis = url ? describe : describe.skip;

let connection: Redis;
let admin: Queue;
let sweeps: RepriceQueue;

describeRedis('RepriceQueue', () => {
  beforeAll(() => {
    connection = new Redis(url!, { maxRetriesPerRequest: null });
    admin = new Queue(REPRICE_QUEUE, { connection });
    sweeps = new RepriceQueue(connection, {} as ConfigService);
  });

  beforeEach(async () => {
    await admin.obliterate({ force: true });
  });

  afterAll(async () => {
    await admin.obliterate({ force: true });
    await sweeps.onModuleDestroy();
    await admin.close();
    await connection.quit();
  });

  const run = async (handler: () => Promise<void>) => {
    const worker = new Worker(REPRICE_QUEUE, handler, { connection });
    await new Promise<void>((resolve) => {
      worker.once('completed', () => resolve());
      worker.once('failed', () => resolve());
    });
    await worker.close();
  };

  it('holds one sweep however often it is asked for', async () => {
    expect(await sweeps.isSweeping()).toBe(false);
    await sweeps.enqueueSweepNow();
    await sweeps.enqueueSweepNow();
    expect(await admin.getWaitingCount()).toBe(1);
    expect(await sweeps.isSweeping()).toBe(true);
  });

  it.each([
    ['finished', async () => {}],
    [
      'failed',
      async () => {
        throw new Error('no');
      },
    ],
  ])('can be asked again once one has %s', async (_outcome, handler) => {
    await sweeps.enqueueSweepNow();
    await run(handler);
    expect(await sweeps.isSweeping()).toBe(false);
    await sweeps.enqueueSweepNow();
    expect(await sweeps.isSweeping()).toBe(true);
  });
});
