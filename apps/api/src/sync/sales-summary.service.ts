import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import { ITEM_LABEL_SELECT, labelFromRow } from './item-label';
import {
  formatSummary,
  previousDay,
  zonedParts,
  type DayWindow,
  type SoldLine,
} from './sales-summary';

/** Which day's summary was sent last, so a restart or a second replica never sends it twice. */
export const SUMMARY_LAST_SENT_KEY = 'notify.summary.lastSentFor';

/** SQLite's 999-parameter ceiling (rule 2) — chunk any `in` list. */
const CHUNK = 400;

/**
 * A daily email of what sold, for reconciling by hand against TCGPlayer's and
 * Shopify's own order lists.
 *
 * Read from the sync log rather than stock movements, because the log is the
 * one place every sale lands: an oversold sale moves no stock (the ledger
 * cannot go below zero), and a sale for a listing linked to nothing moves no
 * stock at all — and both are exactly what reconciling by hand is for.
 *
 * The schedule ticks hourly and this decides whether it is time, so changing
 * the hour or the time zone in Settings takes effect on the next tick with no
 * scheduler to rewrite.
 */
@Injectable()
export class SalesSummaryService {
  private readonly logger = new Logger(SalesSummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  /** The hourly tick. Sends yesterday's summary once, at or after the configured hour. */
  async tick(now: Date = new Date()): Promise<'disabled' | 'not-yet' | 'already-sent' | 'sent'> {
    const settings = await this.email.current();
    if (!settings.enabled || !settings.summaryEnabled) return 'disabled';
    if (zonedParts(now, settings.timeZone).hour < settings.summaryHour) return 'not-yet';

    const window = previousDay(now, settings.timeZone);
    const last = await this.prisma.setting.findUnique({ where: { key: SUMMARY_LAST_SENT_KEY } });
    if (last?.value === window.day) return 'already-sent';

    await this.send(window, settings.timeZone);
    // Recorded after sending: a failed send is retried on the next tick, and a
    // duplicate email is a smaller harm than a missing day.
    await this.prisma.setting.upsert({
      where: { key: SUMMARY_LAST_SENT_KEY },
      create: { key: SUMMARY_LAST_SENT_KEY, value: window.day },
      update: { value: window.day },
    });
    this.logger.log(`Sent the sales summary for ${window.day}.`);
    return 'sent';
  }

  /** Send yesterday's summary now, whatever the schedule says — the Settings button. */
  async sendNow(now: Date = new Date()): Promise<{ ok: boolean; detail: string }> {
    const settings = await this.email.current();
    const window = previousDay(now, settings.timeZone);
    try {
      const { units } = await this.send(window, settings.timeZone);
      return {
        ok: true,
        detail: `Sent the summary for ${window.day} (${units} unit${units === 1 ? '' : 's'}) to ${settings.to}.`,
      };
    } catch (error) {
      return { ok: false, detail: `Could not send: ${(error as Error).message}` };
    }
  }

  /** Yesterday's summary as it would be sent, without sending it — the Settings preview. */
  async preview(now: Date = new Date()): Promise<{ day: string; subject: string; text: string }> {
    const settings = await this.email.current();
    const window = previousDay(now, settings.timeZone);
    return { day: window.day, ...(await this.compose(window, settings.timeZone)) };
  }

  async linesFor(window: DayWindow): Promise<{ lines: SoldLine[]; unknown: number }> {
    const events = await this.prisma.syncEvent.findMany({
      where: {
        direction: 'inbound',
        entityType: 'order',
        operation: 'sale',
        outcome: { in: ['ok', 'conflict'] },
        ts: { gte: window.from, lt: window.to },
      },
      orderBy: { ts: 'asc' },
      select: {
        entityId: true,
        outcome: true,
        payload: true,
        channelInstanceId: true,
        channelInstance: { select: { displayName: true, connectorKey: true } },
      },
    });

    interface Parsed {
      channelInstanceId: string | null;
      channel: string;
      externalListingId: string;
      quantity: number;
      oversoldBy: number;
      unlinked: boolean;
      /** Carried by a pickup order's sale, whose channel may hold no listing id. */
      inventoryItemId?: string;
    }

    const seen = new Set<string>();
    const parsed: Parsed[] = [];
    let unknown = 0;

    for (const event of events) {
      // A redelivered sale for an unlinked listing is logged each time it
      // arrives; it is still one sale.
      const key = `${event.channelInstanceId}:${event.entityId}`;
      if (event.entityId && seen.has(key)) continue;
      seen.add(key);

      const body = decode(event.payload);
      // An unlinked sale is logged with the sale itself as the payload; a
      // linked one with the outcome, the sale under `sale`.
      const sale = isSale(body) ? body : isSale(body?.sale) ? body.sale : null;
      if (!sale) {
        unknown += 1;
        continue;
      }
      const conflicts = Array.isArray(body?.conflicts) ? body.conflicts : [];
      const oversoldBy = conflicts
        .filter(
          (c: { code?: unknown }) => typeof c?.code === 'string' && c.code.startsWith('oversell'),
        )
        .reduce((sum: number, c: { shortfall?: unknown }) => sum + (Number(c.shortfall) || 0), 0);

      parsed.push({
        channelInstanceId: event.channelInstanceId,
        channel: event.channelInstance
          ? `${event.channelInstance.displayName} (${event.channelInstance.connectorKey})`
          : 'A deleted channel',
        externalListingId: sale.externalListingId,
        quantity: sale.quantity,
        oversoldBy,
        unlinked: isSale(body),
        ...(typeof body?.inventoryItemId === 'string'
          ? { inventoryItemId: body.inventoryItemId }
          : {}),
      });
    }

    // Name every linked listing in a few reads, not one per sale.
    const ids = [...new Set(parsed.filter((p) => !p.unlinked).map((p) => p.externalListingId))];
    const items = new Map<string, { label: string; onHand: number }>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const allocations = await this.prisma.channelAllocation.findMany({
        where: { externalListingId: { in: ids.slice(i, i + CHUNK) } },
        select: {
          channelInstanceId: true,
          externalListingId: true,
          inventoryItem: { select: ITEM_LABEL_SELECT },
        },
      });
      for (const a of allocations) {
        items.set(`${a.channelInstanceId}:${a.externalListingId}`, {
          label: labelFromRow(a.inventoryItem),
          onHand: a.inventoryItem.quantityOnHand,
        });
      }
    }

    const held = await this.prisma.inventoryItem.findMany({
      where: { id: { in: parsed.flatMap((p) => (p.inventoryItemId ? [p.inventoryItemId] : [])) } },
      select: ITEM_LABEL_SELECT,
    });
    const byItem = new Map(
      held.map((row) => [row.id, { label: labelFromRow(row), onHand: row.quantityOnHand }]),
    );

    const lines: SoldLine[] = parsed.map((p) => {
      const item = p.unlinked
        ? undefined
        : (items.get(`${p.channelInstanceId}:${p.externalListingId}`) ??
          byItem.get(p.inventoryItemId ?? ''));
      return {
        channel: p.channel,
        // Linked then, unlinked since: the listing id is all there is to name.
        label: item?.label ?? `listing ${p.externalListingId}`,
        quantity: p.quantity,
        oversoldBy: p.oversoldBy,
        unlinked: p.unlinked,
        ...(item ? { onHand: item.onHand } : {}),
      };
    });

    return { lines, unknown };
  }

  private async send(window: DayWindow, zone: string): Promise<{ units: number }> {
    const { subject, text, units } = await this.compose(window, zone);
    await this.email.sendMessage(subject, text);
    return { units };
  }

  private async compose(
    window: DayWindow,
    zone: string,
  ): Promise<{ subject: string; text: string; units: number }> {
    const { lines, unknown } = await this.linesFor(window);
    const displayDay = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(window.from);
    const { subject, text } = formatSummary(displayDay, lines, unknown);
    return { subject, text, units: lines.reduce((sum, l) => sum + l.quantity, 0) };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function decode(payload: string | null): any {
  if (!payload) return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function isSale(value: unknown): value is { externalListingId: string; quantity: number } {
  const v = value as { type?: unknown; externalListingId?: unknown; quantity?: unknown } | null;
  return (
    v != null &&
    v.type === 'sale' &&
    typeof v.externalListingId === 'string' &&
    typeof v.quantity === 'number'
  );
}
