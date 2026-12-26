import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TCGCSV_KEY } from '@hub/catalog-tcgcsv';
import { TCGPLAYER_CONNECTOR_KEY } from '@hub/connector-tcgplayer';
import type { LiveListingState } from '@hub/connector-sdk';
// Value imports, not `import type`: Nest reads them to inject (rule 7).
import { PrismaService } from '../prisma/prisma.service';
import { ChannelContextFactory } from '../connectors/channel-context.service';
import { CatalogIngestService } from '../catalog/catalog-ingest.service';
import { IntakeService } from '../inventory/intake.service';
import { MatchingService } from './matching.service';
import { nameKey } from './compare';
import { isSingle, matchSingle } from './singles-match';

export interface SinglesPlan {
  /** The export the figures come from. Every set is taken from this one file. */
  exportId: string;
  filename: string;
  receivedAt: string;
  /** Singles in stock on TCGPlayer and not linked to anything here. */
  listings: number;
  cards: number;
  /** Singles in stock that are already linked, so need nothing. */
  linked: number;
  sets: Array<{ game: string; setName: string; listings: number; cards: number }>;
}

export interface SinglesSetResult {
  /** Items taken into stock at TCGPlayer's count. */
  added: number;
  cards: number;
  /** Already held here: linked, with the count left as it was. */
  linkedHeld: number;
  skipped: Array<{ externalListingId: string; title: string; reason: string }>;
}

interface SingleRow {
  externalListingId: string;
  quantity: number;
  price?: number;
  title: string;
  setName: string;
  game: string;
  collectorNumber?: string;
  condition: string;
  printing: string;
  language: string;
}

/**
 * Take the singles TCGPlayer says are in stock into the hub, and link them.
 *
 * Their counts are only ever used for items the hub did not hold: where it
 * already has a count, that count stands, and the comparison screen is where a
 * difference is decided. One set per request, so a whole store is many short
 * requests and can be stopped and run again — a linked row is never revisited.
 */
@Injectable()
export class SinglesImportService {
  private readonly logger = new Logger(SinglesImportService.name);
  /** One run per channel at a time, or two could both take the same card in. */
  private readonly queue = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelContextFactory,
    private readonly ingest: CatalogIngestService,
    private readonly intake: IntakeService,
    private readonly matching: MatchingService,
  ) {}

  async plan(channelInstanceId: string): Promise<SinglesPlan> {
    const { exportRow, rows } = await this.singles(channelInstanceId);
    const linked = await this.linkedIds(channelInstanceId);
    const waiting = rows.filter((row) => !linked.has(row.externalListingId));

    const sets = new Map<string, SinglesPlan['sets'][number]>();
    for (const row of waiting) {
      const key = `${row.game}\n${row.setName}`;
      const set = sets.get(key) ?? {
        game: row.game,
        setName: row.setName,
        listings: 0,
        cards: 0,
      };
      set.listings++;
      set.cards += row.quantity;
      sets.set(key, set);
    }

    return {
      exportId: exportRow.id,
      filename: exportRow.filename,
      receivedAt: exportRow.receivedAt.toISOString(),
      listings: waiting.length,
      cards: waiting.reduce((total, row) => total + row.quantity, 0),
      linked: rows.length - waiting.length,
      sets: [...sets.values()].sort(
        (a, b) => a.game.localeCompare(b.game) || a.setName.localeCompare(b.setName),
      ),
    };
  }

  async importSet(
    channelInstanceId: string,
    request: { exportId: string; game: string; setName: string },
    actorUserId?: string,
  ): Promise<SinglesSetResult> {
    const before = this.queue.get(channelInstanceId) ?? Promise.resolve();
    const run = before
      .catch(() => undefined)
      .then(() => this.runSet(channelInstanceId, request, actorUserId));
    this.queue.set(channelInstanceId, run);
    return run;
  }

  private async runSet(
    channelInstanceId: string,
    request: { exportId: string; game: string; setName: string },
    actorUserId: string | undefined,
  ): Promise<SinglesSetResult> {
    const { rows } = await this.singles(channelInstanceId, request.exportId);
    const linked = await this.linkedIds(channelInstanceId);
    const waiting = rows.filter(
      (row) =>
        row.game === request.game &&
        row.setName === request.setName &&
        !linked.has(row.externalListingId),
    );

    const result: SinglesSetResult = { added: 0, cards: 0, linkedHeld: 0, skipped: [] };
    if (waiting.length === 0) return result;
    const skip = (row: SingleRow, reason: string) =>
      result.skipped.push({
        externalListingId: row.externalListingId,
        title: `${row.title} (${row.setName})`,
        reason,
      });

    const sets = (await this.ingest.listSets(TCGCSV_KEY, request.game)).filter(
      (set) =>
        nameKey(set.game ?? '') === nameKey(request.game) &&
        nameKey(set.name) === nameKey(request.setName),
    );
    if (sets.length !== 1) {
      for (const row of waiting) skip(row, 'The catalogue has no set of this name.');
      return result;
    }
    const products = await this.ingest.fetchSet(TCGCSV_KEY, sets[0]!.setId);

    for (const row of waiting) {
      const match = matchSingle(row, products);
      if (match.status !== 'one') {
        skip(
          row,
          match.status === 'none'
            ? 'No card in the catalogue has this name and number.'
            : 'More than one card in the catalogue has this name and number.',
        );
        continue;
      }
      try {
        await this.takeIn(channelInstanceId, row, match.product.sourceId, result, actorUserId, {
          ...match.product,
          sourceKey: TCGCSV_KEY,
        });
      } catch (error) {
        skip(row, (error as Error).message);
      }
    }

    this.logger.log(
      `Singles from ${request.setName}: ${result.added} added, ${result.linkedHeld} already ` +
        `held, ${result.skipped.length} skipped.`,
    );
    return result;
  }

  private async takeIn(
    channelInstanceId: string,
    row: SingleRow,
    sourceId: string,
    result: SinglesSetResult,
    actorUserId: string | undefined,
    candidate: Parameters<IntakeService['ensureCatalogItem']>[0],
  ): Promise<void> {
    const { catalogItemId } = await this.intake.ensureCatalogItem(candidate, { refresh: true });
    const sku = await this.prisma.sku.findUnique({
      where: {
        catalogItemId_condition_printing_language: {
          catalogItemId,
          condition: row.condition,
          printing: row.printing,
          language: row.language,
        },
      },
      select: { inventory: { select: { id: true } } },
    });

    let inventoryItemId = sku?.inventory?.id;
    const held = inventoryItemId !== undefined;
    if (!inventoryItemId) {
      const taken = await this.intake.intake({
        sourceKey: TCGCSV_KEY,
        sourceId,
        condition: row.condition,
        printing: row.printing,
        language: row.language,
        quantity: row.quantity,
        ...(actorUserId ? { actorUserId } : {}),
      });
      inventoryItemId = taken.ledger.inventoryItemId;
    }

    await this.matching.linkItem(
      channelInstanceId,
      {
        externalListingId: row.externalListingId,
        inventoryItemId,
        ...(row.price !== undefined ? { price: row.price } : {}),
      },
      actorUserId,
    );

    if (held) result.linkedHeld++;
    else {
      result.added++;
      result.cards += row.quantity;
    }
  }

  private async linkedIds(channelInstanceId: string): Promise<Set<string>> {
    const rows = await this.prisma.channelAllocation.findMany({
      where: { channelInstanceId, externalListingId: { not: null } },
      select: { externalListingId: true },
    });
    return new Set(rows.map((row) => row.externalListingId!));
  }

  /** The singles in stock in a stored export — the newest, unless one is named. */
  private async singles(channelInstanceId: string, exportId?: string) {
    const { connector, ctx } = await this.channels.resolve(channelInstanceId);
    if (connector.key !== TCGPLAYER_CONNECTOR_KEY) {
      throw new BadRequestException('Singles can only be brought in from a TCGPlayer channel.');
    }

    const exportRow = await this.prisma.channelExport.findFirst({
      where: { channelInstanceId, ...(exportId ? { id: exportId } : {}) },
      orderBy: { receivedAt: 'desc' },
    });
    if (!exportRow) {
      throw new NotFoundException(
        'No pricing export to read. Export From Live on TCGPlayer and send it first.',
      );
    }

    const parsed = await connector.importInventory!(ctx, {
      filename: exportRow.filename,
      content: Buffer.from(exportRow.content, 'utf8'),
    });
    return { exportRow, rows: parsed.records.flatMap(toSingle) };
  }
}

/** A row worth bringing in: a single, in stock, described well enough to place. */
function toSingle(record: LiveListingState): SingleRow[] {
  const d = record.description;
  if (!d || record.quantity <= 0 || !isSingle(d.condition)) return [];
  if (!d.setName || !d.productLine) return [];
  return [
    {
      externalListingId: record.externalListingId,
      quantity: record.quantity,
      ...(record.price !== undefined ? { price: record.price } : {}),
      title: d.title,
      setName: d.setName,
      game: d.productLine,
      ...(d.collectorNumber !== undefined ? { collectorNumber: d.collectorNumber } : {}),
      condition: d.condition,
      printing: d.printing ?? 'NORMAL',
      language: d.language ?? 'EN',
    },
  ];
}
