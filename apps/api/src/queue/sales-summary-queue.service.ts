import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS_CONNECTION } from './redis.provider';
import {
  SALES_SUMMARY_QUEUE,
  SALES_SUMMARY_TICK_JOB,
  type SalesSummaryJob,
} from './outbound-queue.service';

/**
 * Five past every hour. The send hour and time zone are settings, read by
 * `SalesSummaryService` on each tick, so this schedule never changes — and
 * a summary that could not be sent at seven is tried again at eight.
 */
export const SALES_SUMMARY_PATTERN = '5 * * * *';

/** The daily sales summary's hourly tick, as a BullMQ job scheduler like the other sweeps. */
@Injectable()
export class SalesSummaryQueue implements OnModuleDestroy {
  private readonly logger = new Logger(SalesSummaryQueue.name);
  private readonly queue: Queue<SalesSummaryJob>;

  constructor(@Inject(REDIS_CONNECTION) connection: Redis) {
    this.queue = new Queue<SalesSummaryJob>(SALES_SUMMARY_QUEUE, {
      connection,
      defaultJobOptions: {
        // No retries: the next tick is the retry.
        attempts: 1,
        removeOnComplete: { count: 50 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
  }

  async scheduleTick(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SALES_SUMMARY_TICK_JOB,
      { pattern: SALES_SUMMARY_PATTERN },
      { name: SALES_SUMMARY_TICK_JOB, data: {} },
    );
    this.logger.log(`Sales summary tick scheduled: ${SALES_SUMMARY_PATTERN}`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
