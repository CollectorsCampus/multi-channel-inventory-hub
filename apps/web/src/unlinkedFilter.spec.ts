import { describe, expect, it } from 'vitest';
import type { UnlinkedListing } from './api/matching';
import { filterUnlinked } from './unlinkedFilter';

const row = (id: string, title: string, extra: Partial<UnlinkedListing> = {}): UnlinkedListing => ({
  externalListingId: id,
  title,
  hubCode: false,
  ...extra,
});

const ROWS = [
  row('1', 'Pokémon TCG: Surging Sparks Elite Trainer Box', { active: true, sku: 'PKU12345' }),
  row('2', 'Pokémon TCG: Surging Sparks Booster Bundle', { active: false }),
  row('3', 'Magic: Duskmourn Play Booster', { active: true, barcode: '0195166259999' }),
  row('4', 'Mystery item', { sku: 'tcgcsv:704143:SEALED:NORMAL:EN', hubCode: true }),
];

const all = { text: '', status: 'all', hubCodeOnly: false } as const;

describe('filterUnlinked', () => {
  it('shows everything for an empty filter', () => {
    expect(filterUnlinked(ROWS, all)).toHaveLength(4);
  });

  it('requires every word, so a longer query narrows rather than widens', () => {
    expect(filterUnlinked(ROWS, { ...all, text: 'surging' })).toHaveLength(2);
    expect(
      filterUnlinked(ROWS, { ...all, text: 'surging elite' }).map((r) => r.externalListingId),
    ).toEqual(['1']);
    expect(filterUnlinked(ROWS, { ...all, text: 'surging magic' })).toHaveLength(0);
  });

  it('ignores case and accents', () => {
    expect(filterUnlinked(ROWS, { ...all, text: 'POKEMON' })).toHaveLength(2);
  });

  it('finds a listing by seller SKU or barcode as well as title', () => {
    expect(
      filterUnlinked(ROWS, { ...all, text: 'pku12345' }).map((r) => r.externalListingId),
    ).toEqual(['1']);
    expect(
      filterUnlinked(ROWS, { ...all, text: '0195166259999' }).map((r) => r.externalListingId),
    ).toEqual(['3']);
  });

  it('separates active from not active, and leaves an unreported status to "all"', () => {
    expect(
      filterUnlinked(ROWS, { ...all, status: 'active' }).map((r) => r.externalListingId),
    ).toEqual(['1', '3']);
    expect(
      filterUnlinked(ROWS, { ...all, status: 'inactive' }).map((r) => r.externalListingId),
    ).toEqual(['2']);
    // Row 4 has no status: it is in neither bucket, only in "all".
    expect(filterUnlinked(ROWS, all).map((r) => r.externalListingId)).toContain('4');
  });

  it('can show only listings carrying a code this hub wrote', () => {
    expect(
      filterUnlinked(ROWS, { ...all, hubCodeOnly: true }).map((r) => r.externalListingId),
    ).toEqual(['4']);
  });

  it('combines the filters', () => {
    expect(
      filterUnlinked(ROWS, { text: 'booster', status: 'active', hubCodeOnly: false }).map(
        (r) => r.externalListingId,
      ),
    ).toEqual(['3']);
  });
});
