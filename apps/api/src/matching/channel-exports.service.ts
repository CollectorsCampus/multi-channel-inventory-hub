import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { hasCapability } from '@hub/connector-sdk';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { ConnectorRegistry } from '../connectors/connector-registry.service';
import {
  ListingComparisonService,
  REDUCTIONS_OPERATION,
  type ComparisonReport,
} from './listing-comparison.service';
import { SyncEventService } from '../sync/sync-event.service';
import type { CompareScope } from './compare';

/** How many exports a channel keeps. Enough to look back a few days, no more. */
export const EXPORTS_KEPT = 10;

/**
 * How old an export may be and still have quantities taken off it. A sale on
 * the platform that reaches the hub after the export was read would otherwise
 * be subtracted twice.
 */
export const REDUCTION_MAX_AGE_MS = 60 * 60_000;

export type ExportSource = 'upload' | 'extension';

/** An export as the card sees it: never the file itself. */
export interface ExportSummary {
  id: string;
  filename: string;
  source: ExportSource;
  rows: number;
  receivedAt: string;
  comparedAt: string | null;
}

export interface ExportStatus {
  /** The newest export received, compared or not. */
  latest: ExportSummary | null;
  /** The newest export a comparison has been run against. */
  lastCompared: ExportSummary | null;
}

/**
 * A platform's own inventory exports, kept as received.
 *
 * Two producers — the channel card's upload and the browser extension — and
 * one consumer, the comparison. Storing the file is what lets the extension
 * hand an export over while nobody is looking at the hub, and what lets the
 * card say how stale its last comparison is. Nothing here moves stock.
 */
@Injectable()
export class ChannelExportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
    private readonly comparison: ListingComparisonService,
    private readonly registry: ConnectorRegistry,
    private readonly syncEvents: SyncEventService,
  ) {}

  /**
   * The enabled channels that take an inventory export — what the extension
   * offers to send to. Names and ids only, so any signed-in role may ask; the
   * full channel list stays admin-only because it carries configuration.
   */
  async targets(): Promise<Array<{ id: string; displayName: string; connectorKey: string }>> {
    const channels = await this.prisma.channelInstance.findMany({
      where: { enabled: true },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true, connectorKey: true },
    });
    return channels.filter(
      (channel) =>
        this.registry.has(channel.connectorKey) &&
        hasCapability(this.registry.get(channel.connectorKey).capabilities, 'inventory.import'),
    );
  }

  /**
   * Keep an export, after checking it is one.
   *
   * The connector parses it first, so a wrong file — the pull sheet, a
   * shipping export, something else entirely — is refused at the door rather
   * than discovered when someone tries to compare it. A file with no rows at
   * all is refused for the same reason.
   */
  async store(
    channelInstanceId: string,
    file: { filename: string; content: Buffer },
    source: ExportSource,
  ): Promise<ExportSummary> {
    const { connector, ctx, displayName } = await this.channels.resolve(channelInstanceId);
    if (!hasCapability(connector.capabilities, 'inventory.import')) {
      throw new BadRequestException(
        `${connector.displayName} has no inventory export, so "${displayName}" cannot take one.`,
      );
    }

    const parsed = await connector.importInventory!(ctx, file);
    if (parsed.records.length === 0) {
      const why = parsed.problems[0]?.message;
      throw new BadRequestException(
        `"${file.filename}" has no listings ${connector.displayName} recognises` +
          (why ? `: ${why}` : '.'),
      );
    }

    const row = await this.prisma.channelExport.create({
      data: {
        channelInstanceId,
        filename: file.filename,
        source,
        content: file.content.toString('utf8'),
        rows: parsed.records.length,
      },
    });

    await this.prune(channelInstanceId);
    return summarize(row);
  }

  async status(channelInstanceId: string): Promise<ExportStatus> {
    const select = {
      id: true,
      filename: true,
      source: true,
      rows: true,
      receivedAt: true,
      comparedAt: true,
    } as const;

    const [latest, lastCompared] = await Promise.all([
      this.prisma.channelExport.findFirst({
        where: { channelInstanceId },
        orderBy: { receivedAt: 'desc' },
        select,
      }),
      this.prisma.channelExport.findFirst({
        where: { channelInstanceId, comparedAt: { not: null } },
        orderBy: { comparedAt: 'desc' },
        select,
      }),
    ]);

    return {
      latest: latest ? summarize(latest) : null,
      lastCompared: lastCompared ? summarize(lastCompared) : null,
    };
  }

  /** Store an uploaded file and compare it, as the card's upload does. */
  async uploadAndCompare(
    channelInstanceId: string,
    file: { filename: string; content: Buffer },
    scope: CompareScope,
  ): Promise<ComparisonReport & { export: ExportSummary }> {
    const stored = await this.store(channelInstanceId, file, 'upload');
    return this.compareStored(channelInstanceId, stored.id, scope);
  }

  /** Compare the newest export received, however it arrived. */
  async compareLatest(
    channelInstanceId: string,
    scope: CompareScope,
  ): Promise<ComparisonReport & { export: ExportSummary }> {
    const latest = await this.prisma.channelExport.findFirst({
      where: { channelInstanceId },
      orderBy: { receivedAt: 'desc' },
      select: { id: true },
    });
    if (!latest) {
      throw new NotFoundException('No export has been received for this channel yet.');
    }
    return this.compareStored(channelInstanceId, latest.id, scope);
  }

  private async compareStored(
    channelInstanceId: string,
    exportId: string,
    scope: CompareScope,
  ): Promise<ComparisonReport & { export: ExportSummary }> {
    const row = await this.prisma.channelExport.findFirst({
      where: { id: exportId, channelInstanceId },
    });
    if (!row) throw new NotFoundException(`Export ${exportId} not found.`);

    const report = await this.comparison.compare(
      channelInstanceId,
      { filename: row.filename, content: Buffer.from(row.content, 'utf8') },
      scope,
      row.receivedAt,
    );

    // Stamped after the comparison succeeds, so a failed one is not reported
    // as a comparison that happened.
    const stamped = await this.prisma.channelExport.update({
      where: { id: row.id },
      data: { comparedAt: new Date() },
    });

    return { ...report, export: summarize(stamped) };
  }

  /**
   * The upload file that lowers the chosen listings on the platform. The
   * amounts are worked out here, never taken from the request.
   */
  async reductionFile(channelInstanceId: string, exportId: string, listingIds: string[]) {
    const { connector, ctx } = await this.channels.resolve(channelInstanceId);
    if (!hasCapability(connector.capabilities, 'inventory.reduce')) {
      throw new BadRequestException(
        `${connector.displayName} has no upload file that lowers quantities.`,
      );
    }

    const row = await this.prisma.channelExport.findFirst({
      where: { channelInstanceId },
      orderBy: { receivedAt: 'desc' },
    });
    if (!row || row.id !== exportId) {
      throw new BadRequestException('A newer export has arrived. Compare it first.');
    }
    if (Date.now() - row.receivedAt.getTime() > REDUCTION_MAX_AGE_MS) {
      throw new BadRequestException(
        `That export is over an hour old. Download a new one from ${connector.displayName} ` +
          `and compare it, so nothing is taken off twice.`,
      );
    }

    const file = { filename: row.filename, content: Buffer.from(row.content, 'utf8') };
    const report = await this.comparison.compare(channelInstanceId, file, 'all', row.receivedAt);

    const wanted = new Set(listingIds);
    const chosen = report.reductions.filter((r) => wanted.has(r.externalListingId) && !r.blocked);
    if (chosen.length !== wanted.size) {
      throw new BadRequestException(
        'Some of those listings no longer need lowering, or are already in a file. ' +
          'Compare the export again.',
      );
    }

    const reductions = chosen.map((r) => ({ externalListingId: r.externalListingId, by: r.by }));
    const made = await connector.exportReductions!(ctx, file, reductions);

    const cards = reductions.reduce((total, r) => total + r.by, 0);
    await this.syncEvents.record({
      direction: 'outbound',
      channelInstanceId,
      entityType: 'channel',
      entityId: channelInstanceId,
      operation: REDUCTIONS_OPERATION,
      outcome: 'ok',
      detail: `A file lowering ${reductions.length} listing(s) by ${cards} was made.`,
      payload: { exportId, listingIds: reductions.map((r) => r.externalListingId), reductions },
    });

    return made;
  }

  private async prune(channelInstanceId: string): Promise<void> {
    const stale = await this.prisma.channelExport.findMany({
      where: { channelInstanceId },
      orderBy: { receivedAt: 'desc' },
      skip: EXPORTS_KEPT,
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.channelExport.deleteMany({
        where: { id: { in: stale.map((s) => s.id) } },
      });
    }
  }
}

function summarize(row: {
  id: string;
  filename: string;
  source: string;
  rows: number;
  receivedAt: Date;
  comparedAt: Date | null;
}): ExportSummary {
  return {
    id: row.id,
    filename: row.filename,
    source: row.source === 'extension' ? 'extension' : 'upload',
    rows: row.rows,
    receivedAt: row.receivedAt.toISOString(),
    comparedAt: row.comparedAt?.toISOString() ?? null,
  };
}
