import { describe, expect, it } from 'vitest';
import { formatSummary, previousDay, startOfZonedDay, zonedParts } from './sales-summary';

describe('time zones', () => {
  it('finds local midnight, not UTC midnight', () => {
    // Chicago is UTC-6 in December.
    expect(startOfZonedDay(2026, 12, 13, 'America/Chicago').toISOString()).toBe(
      '2026-12-13T06:00:00.000Z',
    );
  });

  it('covers the 23-hour day the clocks go forward', () => {
    const window = previousDay(new Date('2026-03-09T15:00:00Z'), 'America/Chicago');
    expect(window.day).toBe('2026-03-08');
    expect(window.to.getTime() - window.from.getTime()).toBe(23 * 3600 * 1000);
  });

  it('reads yesterday from the zone’s calendar, not the server’s', () => {
    // 03:00 UTC on the 14th is still the evening of the 13th in Chicago.
    const now = new Date('2026-12-14T03:00:00Z');
    expect(zonedParts(now, 'America/Chicago')).toMatchObject({ day: 13, hour: 21 });
    expect(previousDay(now, 'America/Chicago').day).toBe('2026-12-12');
    expect(previousDay(now, 'UTC').day).toBe('2026-12-13');
  });

  it('crosses a month and a year', () => {
    expect(previousDay(new Date('2027-01-01T12:00:00Z'), 'UTC').day).toBe('2026-12-31');
  });
});

describe('formatSummary', () => {
  it('groups by channel and product, biggest first, and says what needs a look', () => {
    const { subject, text } = formatSummary('Sat, Dec 13, 2026', [
      {
        channel: 'Store (shopify)',
        label: 'Booster Pack',
        quantity: 2,
        oversoldBy: 0,
        unlinked: false,
        onHand: 5,
      },
      {
        channel: 'Store (shopify)',
        label: 'Booster Pack',
        quantity: 1,
        oversoldBy: 1,
        unlinked: false,
        onHand: 5,
      },
      {
        channel: 'Store (shopify)',
        label: 'gid://shopify/ProductVariant/9',
        quantity: 1,
        oversoldBy: 0,
        unlinked: true,
      },
      {
        channel: 'Store (tcgplayer)',
        label: 'Charizard ex · NM',
        quantity: 1,
        oversoldBy: 0,
        unlinked: false,
        onHand: 0,
      },
    ]);

    expect(subject).toBe('[Inventory Hub] Sales on Sat, Dec 13, 2026: 5 units of 3 products');
    expect(text).toContain('Store (shopify) — 4 units');
    expect(text).toContain('  3 × Booster Pack  (2 orders; oversold by 1; hub has 5 now)');
    expect(text).toContain('  1 × gid://shopify/ProductVariant/9  (not linked to an item');
    expect(text).toContain('Store (tcgplayer) — 1 unit');
    expect(text.indexOf('(shopify)')).toBeLessThan(text.indexOf('(tcgplayer)'));
  });

  it('still sends on a day with no sales, so silence is never ambiguous', () => {
    const { subject, text } = formatSummary('Sun, Dec 14, 2026', []);
    expect(subject).toBe('[Inventory Hub] No sales recorded on Sun, Dec 14, 2026');
    expect(text).toContain('No sales arrived');
  });

  it('counts sales whose details were not kept rather than dropping them', () => {
    expect(formatSummary('d', [], 3).text).toContain('3 more sales were recorded before');
  });
});
