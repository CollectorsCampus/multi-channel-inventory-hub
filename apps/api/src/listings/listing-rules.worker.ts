import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS_CONNECTION } from '../queue/redis.provider';
import { LISTING_RULES_QUEUE, type ListingRulesJob } from '../queue/listing-rules-queue.service';
import { ListingRulesRunService } from './listing-rules-run.service';

/** Runs the steps of applying listing rules. Thin, like the other workers. */
@Injectable()
export class ListingRulesWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ListingRulesWorker.name);
  private worker?: Worker<ListingRulesJob>;

  constructor(
    @Inject(REDIS_CONNECTION) private readonly connection: Redis,
    private readonly config: ConfigService,
    private readonly runs: ListingRulesRunService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get<boolean>('RUN_WORKERS_IN_PROCESS')) return;

    this.worker = new Worker<ListingRulesJob>(
      LISTING_RULES_QUEUE,
      async (job) => {
        await this.runs.step(job.data.channelInstanceId);
      },
      // A step interrupted by a restart is simply run again: applying the rules
      // twice writes nothing the second time.
      { connection: this.connection, concurrency: 1, maxStalledCount: 10 },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Listing-rule step ${job?.id ?? '?'} failed: ${error.message}`);
    });

    try {
      await this.runs.continueRunning();
    } catch (error) {
      this.logger.error(`Could not continue applying listing rules: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
