import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS_CONNECTION } from './redis.provider';

export const CATALOG_INGEST_QUEUE = 'catalog-ingest';

/** The gap between one set and the next in a background run. */
export const CATALOG_INGEST_GAP_MS = 5_000;

/** Carries nothing: which set is next is read from the run itself. */
export type CatalogIngestJob = Record<string, never>;

/**
 * One step of a background catalogue ingest.
 *
 * A chain rather than one long job or one job per set: each step reads the set
 * and queues the next, so pausing is simply not queueing it, and a restart
 * resumes from the count in the database.
 */
@Injectable()
export class CatalogIngestQueue implements OnModuleDestroy {
  private readonly queue: Queue<CatalogIngestJob>;

  constructor(@Inject(REDIS_CONNECTION) connection: Redis) {
    this.queue = new Queue<CatalogIngestJob>(CATALOG_INGEST_QUEUE, {
      connection,
      defaultJobOptions: {
        // A set that fails is recorded by the step itself. These retries are
        // for the step not running at all, e.g. the database being away.
        attempts: 20,
        backoff: { type: 'fixed', delay: 30_000 },
        // Removed at once: a kept job would hold its id and silently swallow
        // the same step being queued again on resume.
        removeOnComplete: true,
        removeOnFail: true,
      },
    });
  }

  /**
   * Queue the step that reads set number `index`. The id makes asking twice
   * harmless, so a resume or a restart cannot start a second chain.
   */
  async enqueue(runId: string, index: number, delayMs = 0): Promise<void> {
    await this.queue.add('step', {}, { jobId: `${runId}-${index}`, delay: delayMs });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
