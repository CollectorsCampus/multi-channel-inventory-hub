import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { LISTING_RULES_GAP_MS, ListingRulesQueue } from '../queue/listing-rules-queue.service';
import { ListingAttributesService } from './listing-attributes.service';

/**
 * Applying a channel's listing rules to everything on it, in the background.
 *
 * `ListingAttributesService.apply` answers inside one request and takes fifty
 * at most, which is right for a selection and no way to get through four
 * thousand listings. A run here does the same work a few at a time, keeps its
 * place in the database, and so survives a closed tab and a restart. It is
 * still the operator's own act: nothing starts one but their button.
 *
 * Two settings rows per channel, each with one writer. The **plan** (which
 * listings, paused or stopped) belongs to the operator's buttons; the
 * **progress** belongs to the step. So a step that is halfway through cannot
 * overwrite a pause.
 */

const PLAN_PREFIX = 'listings.ruleRun.plan.';
const PROGRESS_PREFIX = 'listings.ruleRun.progress.';

/** Listings per step: small enough that pause and stop answer quickly. */
export const RUN_STEP = 20;

export const MAX_RUN_LISTINGS = 20_000;

/** Failures whose message is kept for the screen. All are counted. */
const KEPT_PROBLEMS = 50;

interface RunPlan {
  id: string;
  ids: string[];
  /** A fingerprint of the channel's rules when the run started. */
  rules: string;
  startedAt: string;
  startedBy?: string;
  paused: boolean;
  /** Why the run paused itself, if it did. */
  haltReason?: string;
  stopped: boolean;
}

interface RunProgress {
  runId: string;
  /** Listings attempted, and so the index of the next one. */
  done: number;
  updated: number;
  unchanged: number;
  problems: Array<{ inventoryItemId: string; name?: string; message: string }>;
  failedIds: string[];
  /** Listings that have had the current rules applied, over all runs. */
  settledIds: string[];
  /** Time spent applying, for the estimate. Pauses do not count. */
  busyMs: number;
  finishedAt?: string;
}

export interface RuleRunStatus {
  state: 'running' | 'paused' | 'stopped' | 'finished';
  haltReason?: string;
  total: number;
  done: number;
  updated: number;
  unchanged: number;
  failed: number;
  problems: RunProgress['problems'];
  /** A rough figure, absent until one step has been timed. */
  secondsLeft?: number;
  startedAt: string;
  finishedAt?: string;
  /** Sent once the run is no longer going, for the list and the retry button. */
  failedIds?: string[];
  /** As above, and only while the rules are the ones that were applied. */
  settledIds?: string[];
}

const emptyProgress = (runId: string, settledIds: string[] = []): RunProgress => ({
  runId,
  done: 0,
  updated: 0,
  unchanged: 0,
  problems: [],
  failedIds: [],
  settledIds,
  busyMs: 0,
});

@Injectable()
export class ListingRulesRunService {
  private readonly logger = new Logger(ListingRulesRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
    private readonly attributes: ListingAttributesService,
    private readonly queue: ListingRulesQueue,
  ) {}

  /** Null when no run has ever been started on the channel. */
  async status(channelInstanceId: string): Promise<RuleRunStatus | null> {
    const plan = await this.plan(channelInstanceId);
    if (!plan) return null;
    return this.describe(channelInstanceId, plan, await this.progressFor(channelInstanceId, plan));
  }

  /**
   * Start a run over the listings named, or over every listing the rules give
   * something to.
   */
  async start(
    channelInstanceId: string,
    inventoryItemIds?: readonly string[],
    actorUserId?: string,
  ): Promise<RuleRunStatus> {
    const current = await this.status(channelInstanceId);
    if (current?.state === 'running' || current?.state === 'paused') {
      throw new ConflictException(
        `The rules are already being applied here (${current.done} of ${current.total}). ` +
          `Stop that run before starting another.`,
      );
    }

    // Refused now rather than by the first step, where nobody is watching.
    await this.channels.resolve(channelInstanceId, { requireEnabled: true });
    const eligible = (await this.attributes.pending(channelInstanceId)).map(
      (row) => row.inventoryItemId,
    );
    const wanted = inventoryItemIds ? new Set(inventoryItemIds) : null;
    const ids = wanted ? eligible.filter((id) => wanted.has(id)) : eligible;

    if (ids.length === 0) {
      throw new BadRequestException('There is no listing here for the rules to apply to.');
    }
    if (ids.length > MAX_RUN_LISTINGS) {
      throw new BadRequestException(
        `That is ${ids.length} listings, above the limit of ${MAX_RUN_LISTINGS} for one run.`,
      );
    }

    const rules = await this.fingerprint(channelInstanceId);
    const previous = await this.plan(channelInstanceId);
    const settled =
      previous && previous.rules === rules
        ? (await this.progressFor(channelInstanceId, previous)).settledIds
        : [];

    const plan: RunPlan = {
      id: randomUUID(),
      ids,
      rules,
      startedAt: new Date().toISOString(),
      ...(actorUserId ? { startedBy: actorUserId } : {}),
      paused: false,
      stopped: false,
    };
    const progress = emptyProgress(plan.id, settled);

    await this.write(PROGRESS_PREFIX + channelInstanceId, progress);
    await this.write(PLAN_PREFIX + channelInstanceId, plan);
    await this.queue.enqueue(channelInstanceId, plan.id, 0);

    this.logger.log(`Applying listing rules to ${ids.length} listing(s) in the background.`);
    return this.describe(channelInstanceId, plan, progress);
  }

  async pause(channelInstanceId: string): Promise<RuleRunStatus> {
    return this.change(channelInstanceId, (plan) => ({ ...plan, paused: true }));
  }

  async resume(channelInstanceId: string): Promise<RuleRunStatus> {
    const status = await this.change(channelInstanceId, ({ haltReason: _cleared, ...plan }) => ({
      ...plan,
      paused: false,
    }));
    const plan = (await this.plan(channelInstanceId))!;
    await this.queue.enqueue(channelInstanceId, plan.id, status.done);
    return status;
  }

  async stop(channelInstanceId: string): Promise<RuleRunStatus> {
    return this.change(channelInstanceId, (plan) => ({ ...plan, stopped: true }));
  }

  /** Queue the next step of every run that should be going. Called at boot. */
  async continueRunning(): Promise<void> {
    const rows = await this.prisma.setting.findMany({
      where: { key: { startsWith: PLAN_PREFIX } },
      select: { key: true },
    });
    for (const { key } of rows) {
      const channelInstanceId = key.slice(PLAN_PREFIX.length);
      const status = await this.status(channelInstanceId);
      if (status?.state !== 'running') continue;
      const plan = (await this.plan(channelInstanceId))!;
      await this.queue.enqueue(channelInstanceId, plan.id, status.done);
    }
  }

  /** Apply the next few listings of a run, then queue the step after. */
  async step(channelInstanceId: string): Promise<void> {
    const plan = await this.plan(channelInstanceId);
    if (!plan || plan.paused || plan.stopped) return;

    const progress = await this.progressFor(channelInstanceId, plan);
    const batch = plan.ids.slice(progress.done, progress.done + RUN_STEP);
    if (batch.length === 0) return;

    const startedAt = Date.now();
    let result: Awaited<ReturnType<ListingAttributesService['apply']>>;
    try {
      result = await this.attributes.apply(channelInstanceId, batch, plan.startedBy);
    } catch (error) {
      // The channel is off, or its rules are gone: nothing was attempted, so
      // the run waits where it is.
      const message = error instanceof Error ? error.message : String(error);
      await this.halt(channelInstanceId, plan.id, message);
      return;
    }

    progress.done += batch.length;
    progress.busyMs += Date.now() - startedAt;
    progress.updated += result.updated.length;
    progress.unchanged += result.unchanged.length;
    progress.failedIds.push(...result.problems.map((p) => p.inventoryItemId));
    progress.problems.push(...result.problems.slice(0, KEPT_PROBLEMS - progress.problems.length));
    const settled = new Set(progress.settledIds);
    for (const row of [...result.updated, ...result.unchanged]) settled.add(row.inventoryItemId);
    progress.settledIds = [...settled];

    const finished = progress.done >= plan.ids.length;
    if (finished) progress.finishedAt = new Date().toISOString();

    // Read again: the operator may have pressed something while this ran.
    const latest = await this.plan(channelInstanceId);
    if (latest?.id !== plan.id) return;
    await this.write(PROGRESS_PREFIX + channelInstanceId, progress);

    if (finished) {
      this.logger.log(
        `Listing rules applied: ${progress.updated} updated, ${progress.unchanged} already ` +
          `complete, ${progress.failedIds.length} failed.`,
      );
      return;
    }

    // Every listing of a step failing is the store refusing us, not one bad
    // product, and carrying on would only fail the other few thousand.
    if (result.problems.length === batch.length) {
      await this.halt(
        channelInstanceId,
        plan.id,
        `${batch.length} listings in a row failed. Last: ${result.problems.at(-1)!.message}`,
      );
      return;
    }

    if (!latest.paused && !latest.stopped) {
      await this.queue.enqueue(channelInstanceId, plan.id, progress.done, LISTING_RULES_GAP_MS);
    }
  }

  private async halt(channelInstanceId: string, runId: string, reason: string): Promise<void> {
    const latest = await this.plan(channelInstanceId);
    if (latest?.id !== runId || latest.stopped) return;
    this.logger.warn(`Applying listing rules paused: ${reason}`);
    await this.write(PLAN_PREFIX + channelInstanceId, {
      ...latest,
      paused: true,
      haltReason: reason,
    });
  }

  private async change(
    channelInstanceId: string,
    apply: (plan: RunPlan) => RunPlan,
  ): Promise<RuleRunStatus> {
    const plan = await this.plan(channelInstanceId);
    const progress = plan ? await this.progressFor(channelInstanceId, plan) : null;
    if (!plan || !progress || plan.stopped || progress.done >= plan.ids.length) {
      throw new BadRequestException('There is no run to change.');
    }
    const next = apply(plan);
    await this.write(PLAN_PREFIX + channelInstanceId, next);
    return this.describe(channelInstanceId, next, progress);
  }

  private async describe(
    channelInstanceId: string,
    plan: RunPlan,
    progress: RunProgress,
  ): Promise<RuleRunStatus> {
    const total = plan.ids.length;
    const state =
      progress.done >= total
        ? 'finished'
        : plan.stopped
          ? 'stopped'
          : plan.paused
            ? 'paused'
            : 'running';
    const current =
      state !== 'running' && plan.rules === (await this.fingerprint(channelInstanceId));

    return {
      state,
      ...(state === 'paused' && plan.haltReason ? { haltReason: plan.haltReason } : {}),
      total,
      done: progress.done,
      updated: progress.updated,
      unchanged: progress.unchanged,
      failed: progress.failedIds.length,
      problems: progress.problems,
      ...(state === 'running' && progress.done > 0
        ? {
            secondsLeft: Math.round(
              ((total - progress.done) * (progress.busyMs / progress.done)) / 1000,
            ),
          }
        : {}),
      startedAt: plan.startedAt,
      ...(progress.finishedAt ? { finishedAt: progress.finishedAt } : {}),
      ...(state !== 'running' ? { failedIds: progress.failedIds } : {}),
      ...(current ? { settledIds: progress.settledIds } : {}),
    };
  }

  private async fingerprint(channelInstanceId: string): Promise<string> {
    const channel = await this.prisma.channelInstance.findUnique({
      where: { id: channelInstanceId },
      select: { listingDefaults: true },
    });
    return createHash('sha256')
      .update(channel?.listingDefaults ?? '')
      .digest('hex');
  }

  private plan(channelInstanceId: string): Promise<RunPlan | null> {
    return this.read<RunPlan>(PLAN_PREFIX + channelInstanceId);
  }

  private async progressFor(channelInstanceId: string, plan: RunPlan): Promise<RunProgress> {
    const stored = await this.read<RunProgress>(PROGRESS_PREFIX + channelInstanceId);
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
