import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS_CONNECTION } from './redis.provider';

export const LISTING_RULES_QUEUE = 'listing-rules';

/** The gap between one step and the next of a run. */
export const LISTING_RULES_GAP_MS = 1_000;

/** Which channel's run to move on. What is next is read from the run itself. */
export interface ListingRulesJob {
  channelInstanceId: string;
}

/**
 * One step of applying a channel's listing rules to everything on it.
 *
 * A chain, like the background catalogue ingest: each step does a few listings
 * and queues the next, so pausing is simply not queueing it, and a restart
 * resumes from the count in the database.
 */
@Injectable()
export class ListingRulesQueue implements OnModuleDestroy {
  private readonly queue: Queue<ListingRulesJob>;

  constructor(@Inject(REDIS_CONNECTION) connection: Redis) {
    this.queue = new Queue<ListingRulesJob>(LISTING_RULES_QUEUE, {
      connection,
      defaultJobOptions: {
        // A listing that fails is recorded by the step itself. These retries
        // are for the step not running at all, e.g. the database being away.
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
   * Queue the step that starts at listing number `index`. The id makes asking
   * twice harmless, so a resume or a restart cannot start a second chain.
   */
  async enqueue(
    channelInstanceId: string,
    runId: string,
    index: number,
    delayMs = 0,
  ): Promise<void> {
    await this.queue.add(
      'step',
      { channelInstanceId },
      { jobId: `${runId}-${index}`, delay: delayMs },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
