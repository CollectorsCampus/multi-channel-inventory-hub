/**
 * The daily sales summary, as pure functions: which instants "yesterday" spans
 * in the operator's time zone, and what the email says.
 *
 * Time zones are done with `Intl` alone. A day is not always 24 hours — the
 * clocks change twice a year — so midnight is found by asking the zone what
 * its offset is at that moment, twice, rather than by adding hours.
 */

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

export function zonedParts(at: Date, zone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

/** How far ahead of UTC the zone's wall clock is at this instant, in ms. */
function offsetMs(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** The instant the given calendar day starts in the zone. */
export function startOfZonedDay(year: number, month: number, day: number, zone: string): Date {
  const wall = Date.UTC(year, month - 1, day);
  const first = wall - offsetMs(wall, zone);
  // Once more at the corrected instant: the offset at UTC midnight can differ
  // from the offset at local midnight on the day the clocks change.
  return new Date(wall - offsetMs(first, zone));
}

export interface DayWindow {
  /** `YYYY-MM-DD` — the day covered, in the zone. */
  day: string;
  from: Date;
  to: Date;
}

/** Yesterday, as the zone's wall clock sees it at `now`. */
export function previousDay(now: Date, zone: string): DayWindow {
  const today = zonedParts(now, zone);
  // Date.UTC normalises day 0 to the last day of the previous month.
  const y = new Date(Date.UTC(today.year, today.month - 1, today.day - 1));
  const year = y.getUTCFullYear();
  const month = y.getUTCMonth() + 1;
  const day = y.getUTCDate();
  return {
    day: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    from: startOfZonedDay(year, month, day, zone),
    to: startOfZonedDay(today.year, today.month, today.day, zone),
  };
}

// ---------------------------------------------------------------------------

/** One sale as the summary sees it. */
export interface SoldLine {
  channel: string;
  /** What sold — the item's label, or the listing id when nothing is linked to it. */
  label: string;
  quantity: number;
  /** Units the hub did not have when this sale arrived. */
  oversoldBy: number;
  /** No inventory item is linked to the listing, so the ledger was not adjusted. */
  unlinked: boolean;
  /** The hub's on-hand now, for a linked item. */
  onHand?: number;
}

interface Grouped {
  label: string;
  quantity: number;
  sales: number;
  oversoldBy: number;
  unlinked: boolean;
  onHand?: number;
}

/**
 * The email. Plain text, grouped by channel, biggest sellers first, so the
 * figures can be read beside TCGPlayer's and Shopify's own order lists.
 *
 * @param unknown sales recorded before the summary existed, whose quantity and
 *   item were not kept — counted so the total does not silently undercount.
 */
export function formatSummary(
  displayDay: string,
  lines: readonly SoldLine[],
  unknown = 0,
): { subject: string; text: string } {
  const byChannel = new Map<string, Map<string, Grouped>>();
  for (const line of lines) {
    const channel = byChannel.get(line.channel) ?? new Map<string, Grouped>();
    byChannel.set(line.channel, channel);
    const key = `${line.unlinked ? 'u' : 'l'}:${line.label}`;
    const group = channel.get(key) ?? {
      label: line.label,
      quantity: 0,
      sales: 0,
      oversoldBy: 0,
      unlinked: line.unlinked,
      ...(line.onHand !== undefined ? { onHand: line.onHand } : {}),
    };
    group.quantity += line.quantity;
    group.sales += 1;
    group.oversoldBy += line.oversoldBy;
    channel.set(key, group);
  }

  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  const products = new Set(lines.map((l) => `${l.unlinked ? 'u' : 'l'}:${l.label}`)).size;

  const subject =
    units === 0
      ? `[Inventory Hub] No sales recorded on ${displayDay}`
      : `[Inventory Hub] Sales on ${displayDay}: ${units} unit${units === 1 ? '' : 's'} of ` +
        `${products} product${products === 1 ? '' : 's'}`;

  const out: string[] = [`Sales the hub recorded on ${displayDay}.`, ''];

  if (units === 0) out.push('No sales arrived from any channel.', '');

  for (const channel of [...byChannel.keys()].sort((a, b) => a.localeCompare(b))) {
    const groups = [...byChannel.get(channel)!.values()].sort(
      (a, b) => b.quantity - a.quantity || a.label.localeCompare(b.label),
    );
    const total = groups.reduce((sum, g) => sum + g.quantity, 0);
    out.push(`${channel} — ${total} unit${total === 1 ? '' : 's'}`);
    for (const g of groups) {
      const notes = [
        g.sales > 1 ? `${g.sales} orders` : null,
        g.unlinked ? 'not linked to an item — the hub’s stock was not changed' : null,
        g.oversoldBy > 0 ? `oversold by ${g.oversoldBy}` : null,
        !g.unlinked && g.onHand !== undefined ? `hub has ${g.onHand} now` : null,
      ].filter(Boolean);
      out.push(`  ${g.quantity} × ${g.label}${notes.length ? `  (${notes.join('; ')})` : ''}`);
    }
    out.push('');
  }

  if (unknown > 0) {
    out.push(
      `${unknown} more sale${unknown === 1 ? ' was' : 's were'} recorded before this summary ` +
        'existed, so what sold was not kept. They are on the Activity page.',
      '',
    );
  }

  out.push(
    'Only sales the hub received are here: Shopify orders as they happen, and TCGPlayer sales ' +
      'from a pull sheet uploaded that day. A TCGPlayer kiosk or in-store sale shows up in the ' +
      'TCGPlayer comparison instead, as "Probably sold".',
  );

  return { subject, text: out.join('\n') };
}
