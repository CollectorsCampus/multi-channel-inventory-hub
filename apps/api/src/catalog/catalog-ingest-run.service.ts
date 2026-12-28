import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CATALOG_INGEST_GAP_MS, CatalogIngestQueue } from '../queue/catalog-ingest-queue.service';
import { CatalogIngestService } from './catalog-ingest.service';

/**
 * Ingesting many sets in the background, one at a time.
 *
 * `CatalogIngestService.ingest` answers inside one request, which is right for a
 * few sets and impossible for a whole game: a proxy gives up on the request long
 * before several hundred sets are read, and a restart loses the lot. A run here
 * keeps its place in the database and survives both.
 *
 * Two settings rows, each with one writer. The **plan** (which sets, paused or
 * stopped) belongs to the operator's buttons; the **progress** belongs to the
 * step. So a step that is halfway through a set cannot overwrite a pause.
 */

const PLAN_KEY = 'catalog.ingestRun.plan';
const PROGRESS_KEY = 'catalog.ingestRun.progress';

/**
 * Failures in a row before the run pauses itself. One unreadable set is normal;
 * this many is the source being down or throttling us, and carrying on would
 * only burn through the rest of the list.
 */
export const HALT_AFTER_FAILURES = 5;

/** Enough for the largest product line several times over. */
export const MAX_RUN_SETS = 2000;

interface RunPlan {
  id: string;
  sourceKey: string;
  game?: string;
  sets: Array<{ setId: string; name: string }>;
  startedAt: string;
  paused: boolean;
  /** Why the run paused itself, if it did. */
  haltReason?: string;
  stopped: boolean;
}

interface RunProgress {
  runId: string;
  /** Sets attempted, and so the index of the next one. */
  done: number;
  products: number;
  created: number;
  refreshed: number;
  unchanged: number;
  problems: Array<{ setId: string; set: string; message: string }>;
  failuresInARow: number;
  /** Time spent reading and storing, for the estimate. Pauses do not count. */
  busyMs: number;
  finishedAt?: string;
}

export interface IngestRunStatus {
  sourceKey: string;
  game?: string;
  state: 'running' | 'paused' | 'stopped' | 'finished';
  haltReason?: string;
  total: number;
  done: number;
  products: number;
  created: number;
  refreshed: number;
  unchanged: number;
  problems: RunProgress['problems'];
  /** The set being read now, while running. */
  currentSet?: string;
  /** A rough figure, absent until one set has been timed. */
  secondsLeft?: number;
  startedAt: string;
  finishedAt?: string;
}

const emptyProgress = (runId: string): RunProgress => ({
  runId,
  done: 0,
  products: 0,
  created: 0,
  refreshed: 0,
  unchanged: 0,
  problems: [],
  failuresInARow: 0,
  busyMs: 0,
});

@Injectable()
export class CatalogIngestRunService {
  private readonly logger = new Logger(CatalogIngestRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: CatalogIngestService,
    private readonly queue: CatalogIngestQueue,
  ) {}

  /** Null when no run has ever been started. */
  async status(): Promise<IngestRunStatus | null> {
    const plan = await this.read<RunPlan>(PLAN_KEY);
    if (!plan) return null;
    return this.describe(plan, await this.progressFor(plan));
  }

  async start(request: {
    sourceKey: string;
    game?: string;
    setIds: readonly string[];
  }): Promise<IngestRunStatus> {
    const current = await this.status();
    if (current?.state === 'running' || current?.state === 'paused') {
      throw new ConflictException(
        `A background ingest is already ${current.state} (${current.done} of ${current.total} sets). ` +
          `Stop it before starting another.`,
      );
    }

    // Names come from the source, so a mistyped id is refused here rather than
    // failing hours later.
    const wanted = new Set(request.setIds);
    const sets = (await this.ingest.listSets(request.sourceKey, request.game))
      .filter((s) => wanted.has(s.setId))
      .map((s) => ({ setId: s.setId, name: s.name }));

    if (sets.length === 0) {
      throw new BadRequestException('None of those sets are offered by this source.');
    }
    if (sets.length > MAX_RUN_SETS) {
      throw new BadRequestException(
        `That is ${sets.length} sets, above the limit of ${MAX_RUN_SETS} for one run.`,
      );
    }

    const plan: RunPlan = {
      id: randomUUID(),
      sourceKey: request.sourceKey,
      ...(request.game ? { game: request.game } : {}),
      sets,
      startedAt: new Date().toISOString(),
      paused: false,
      stopped: false,
    };
    const progress = emptyProgress(plan.id);

    await this.write(PROGRESS_KEY, progress);
    await this.write(PLAN_KEY, plan);
    await this.queue.enqueue(plan.id, 0);

    this.logger.log(`Background ingest of ${sets.length} set(s) from ${plan.sourceKey} started.`);
    return this.describe(plan, progress);
  }

  async pause(): Promise<IngestRunStatus> {
    return this.change((plan) => ({ ...plan, paused: true }));
  }

  async resume(): Promise<IngestRunStatus> {
    const status = await this.change(({ haltReason: _cleared, ...plan }) => ({
      ...plan,
      paused: false,
    }));
    const plan = (await this.read<RunPlan>(PLAN_KEY))!;
    await this.queue.enqueue(plan.id, status.done);
    return status;
  }

  async stop(): Promise<IngestRunStatus> {
    return this.change((plan) => ({ ...plan, stopped: true }));
  }

  /** Queue the next step if a run should be going. Called at boot. */
  async continueIfRunning(): Promise<void> {
    const status = await this.status();
    if (status?.state !== 'running') return;
    const plan = (await this.read<RunPlan>(PLAN_KEY))!;
    await this.queue.enqueue(plan.id, status.done);
  }

  /** Read the next set of the run, then queue the one after it. */
  async step(): Promise<void> {
    const plan = await this.read<RunPlan>(PLAN_KEY);
    if (!plan || plan.paused || plan.stopped) return;

    const progress = await this.progressFor(plan);
    const set = plan.sets[progress.done];
    if (!set) return;

    const startedAt = Date.now();
    try {
      const counts = await this.ingest.ingestSet(plan.sourceKey, set.setId);
      progress.products += counts.products;
      progress.created += counts.created;
      progress.refreshed += counts.refreshed;
      progress.unchanged += counts.unchanged;
      progress.failuresInARow = 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Background ingest could not read ${set.name} (${set.setId}): ${message}`);
      progress.problems.push({ setId: set.setId, set: set.name, message });
      progress.failuresInARow++;
    }
    progress.done++;
    progress.busyMs += Date.now() - startedAt;

    const halt = progress.failuresInARow >= HALT_AFTER_FAILURES;
    if (halt) progress.failuresInARow = 0;
    const finished = progress.done >= plan.sets.length;
    if (finished) progress.finishedAt = new Date().toISOString();

    // Read again: the operator may have pressed something while the set loaded.
    const latest = await this.read<RunPlan>(PLAN_KEY);
    if (latest?.id !== plan.id) return;
    await this.write(PROGRESS_KEY, progress);

    if (finished) {
      this.logger.log(
        `Background ingest finished: ${progress.done} set(s), ${progress.products} products ` +
          `(${progress.created} new), ${progress.problems.length} problem(s).`,
      );
      return;
    }
    if (halt) {
      const last = progress.problems.at(-1)!;
      await this.write(PLAN_KEY, {
        ...latest,
        paused: true,
        haltReason: `${HALT_AFTER_FAILURES} sets in a row failed. Last: ${last.message}`,
      });
      return;
    }
    if (!latest.paused && !latest.stopped) {
      await this.queue.enqueue(plan.id, progress.done, CATALOG_INGEST_GAP_MS);
    }
  }

  private async change(apply: (plan: RunPlan) => RunPlan): Promise<IngestRunStatus> {
    const plan = await this.read<RunPlan>(PLAN_KEY);
    const progress = plan ? await this.progressFor(plan) : null;
    if (!plan || !progress || plan.stopped || progress.done >= plan.sets.length) {
      throw new BadRequestException('There is no background ingest to change.');
    }
    const next = apply(plan);
    await this.write(PLAN_KEY, next);
    return this.describe(next, progress);
  }

  private describe(plan: RunPlan, progress: RunProgress): IngestRunStatus {
    const total = plan.sets.length;
    const state =
      progress.done >= total
        ? 'finished'
        : plan.stopped
          ? 'stopped'
          : plan.paused
            ? 'paused'
            : 'running';
    const perSet =
      progress.done > 0 ? Math.max(CATALOG_INGEST_GAP_MS, progress.busyMs / progress.done) : 0;

    return {
      sourceKey: plan.sourceKey,
      ...(plan.game ? { game: plan.game } : {}),
      state,
      ...(state === 'paused' && plan.haltReason ? { haltReason: plan.haltReason } : {}),
      total,
      done: progress.done,
      products: progress.products,
      created: progress.created,
      refreshed: progress.refreshed,
      unchanged: progress.unchanged,
      problems: progress.problems,
      ...(state === 'running' ? { currentSet: plan.sets[progress.done]!.name } : {}),
      ...(state === 'running' && perSet > 0
        ? { secondsLeft: Math.round(((total - progress.done) * perSet) / 1000) }
        : {}),
      startedAt: plan.startedAt,
      ...(progress.finishedAt ? { finishedAt: progress.finishedAt } : {}),
    };
  }

  private async progressFor(plan: RunPlan): Promise<RunProgress> {
    const stored = await this.read<RunProgress>(PROGRESS_KEY);
    return stored?.runId === plan.id ? stored : emptyProgress(plan.id);
  }

  private async read<T>(key: string): Promise<T | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row ? (JSON.parse(row.value) as T) : null;
  }

  private async write(key: string, value: unknown): Promise<void> {
    const text = JSON.stringify(value);
    await this.prisma.setting.upsert({
      where: { key },
      create: { key, value: text },
      update: { value: text },
    });
  }
}
