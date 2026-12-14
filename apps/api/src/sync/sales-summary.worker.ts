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
import { SALES_SUMMARY_QUEUE, type SalesSummaryJob } from '../queue/outbound-queue.service';
import { SalesSummaryQueue } from '../queue/sales-summary-queue.service';
import { SalesSummaryService } from './sales-summary.service';

/** Runs the hourly tick. Thin, like the other sweep workers: the work is in the service. */
@Injectable()
export class SalesSummaryWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SalesSummaryWorker.name);
  private worker?: Worker<SalesSummaryJob>;

  constructor(
    @Inject(REDIS_CONNECTION) private readonly connection: Redis,
    private readonly config: ConfigService,
    private readonly queue: SalesSummaryQueue,
    private readonly summary: SalesSummaryService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get<boolean>('RUN_WORKERS_IN_PROCESS')) return;

    this.worker = new Worker<SalesSummaryJob>(
      SALES_SUMMARY_QUEUE,
      async () => {
        await this.summary.tick();
      },
      { connection: this.connection, concurrency: 1 },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Sales summary tick ${job?.id ?? '?'} failed: ${error.message}`);
    });

    try {
      await this.queue.scheduleTick();
    } catch (error) {
      this.logger.error(`Could not schedule the sales summary: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
