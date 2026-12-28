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
import { CATALOG_INGEST_QUEUE, type CatalogIngestJob } from '../queue/catalog-ingest-queue.service';
import { CatalogIngestRunService } from './catalog-ingest-run.service';

/** Runs the background ingest's steps. Thin, like the other workers. */
@Injectable()
export class CatalogIngestWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CatalogIngestWorker.name);
  private worker?: Worker<CatalogIngestJob>;

  constructor(
    @Inject(REDIS_CONNECTION) private readonly connection: Redis,
    private readonly config: ConfigService,
    private readonly runs: CatalogIngestRunService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get<boolean>('RUN_WORKERS_IN_PROCESS')) return;

    this.worker = new Worker<CatalogIngestJob>(
      CATALOG_INGEST_QUEUE,
      async () => {
        await this.runs.step();
      },
      // A step interrupted by a restart is simply run again. The default gives up
      // after the second time, which would leave the run waiting on nothing.
      { connection: this.connection, concurrency: 1, maxStalledCount: 10 },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Catalogue ingest step ${job?.id ?? '?'} failed: ${error.message}`);
    });

    try {
      await this.runs.continueIfRunning();
    } catch (error) {
      this.logger.error(`Could not continue the catalogue ingest: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
