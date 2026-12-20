import { describe, expect, it } from 'vitest';
import { splitUnlinked } from './unlinked';

const L = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  externalListingId: id,
  title,
  ...extra,
});

describe('splitUnlinked hub codes', () => {
  it('flags a code kept in hubSku while the SKU holds the manufacturer code', () => {
    const result = splitUnlinked(
      [L('a', 'Alpha', { sku: 'JPCBS00101R', hubSku: 'tcgcsv:1:SEALED:NORMAL:EN' })],
      new Set(),
    );
    expect(result.unlinked[0]!.hubCode).toBe(true);
  });
});

describe('splitUnlinked', () => {
  it('returns only listings no allocation points at, and counts the rest as linked', () => {
    const result = splitUnlinked(
      [L('a', 'Alpha'), L('b', 'Beta'), L('c', 'Gamma')],
      new Set(['b']),
    );

    expect(result.scanned).toBe(3);
    expect(result.linked).toBe(1);
    expect(result.unlinked.map((l) => l.externalListingId)).toEqual(['a', 'c']);
  });

  it('reports everything as unlinked when nothing is linked yet', () => {
    const result = splitUnlinked([L('a', 'Alpha'), L('b', 'Beta')], new Set());
    expect(result).toMatchObject({ scanned: 2, linked: 0 });
    expect(result.unlinked).toHaveLength(2);
  });

  it('counts a listing returned twice once, so the totals agree with the list', () => {
    const result = splitUnlinked(
      [L('a', 'Alpha'), L('a', 'Alpha'), L('b', 'Beta')],
      new Set(['b']),
    );
    expect(result).toMatchObject({ scanned: 2, linked: 1 });
    expect(result.unlinked).toHaveLength(1);
  });

  it('is not fooled by a link to an id the channel no longer reports', () => {
    // Stale links are reconciliation's business; they must not make a listing
    // that is genuinely unlinked look linked, or disappear from the count.
    const result = splitUnlinked([L('a', 'Alpha')], new Set(['gone']));
    expect(result.linked).toBe(0);
    expect(result.unlinked).toHaveLength(1);
  });

  it('flags a seller SKU that is a code this hub wrote, and nothing else', () => {
    const result = splitUnlinked(
      [
        L('a', 'Hub code', { sku: 'tcgcsv:704143:SEALED:NORMAL:EN' }),
        L('b', 'Seller code', { sku: '10-10050-122' }),
        L('c', 'No SKU'),
        L('d', 'Bare id', { sku: '704143' }),
      ],
      new Set(),
    );

    const byId = Object.fromEntries(result.unlinked.map((l) => [l.externalListingId, l.hubCode]));
    expect(byId).toEqual({ a: true, b: false, c: false, d: false });
  });

  it('sorts by title, ignoring case, with the id as a stable tiebreak', () => {
    const result = splitUnlinked(
      [L('3', 'banana'), L('2', 'Apple'), L('1', 'Apple'), L('4', 'Cherry')],
      new Set(),
    );
    expect(result.unlinked.map((l) => l.externalListingId)).toEqual(['1', '2', '3', '4']);
  });

  it('keeps what the channel reported about each listing', () => {
    const [row] = splitUnlinked(
      [
        L('a', 'Alpha', {
          price: 499,
          currency: 'USD',
          active: false,
          barcode: '1234',
          adminUrl: 'https://shop.example/admin/products/1/variants/2',
        }),
      ],
      new Set(),
    ).unlinked;
    expect(row).toMatchObject({
      price: 499,
      currency: 'USD',
      active: false,
      barcode: '1234',
      adminUrl: 'https://shop.example/admin/products/1/variants/2',
    });
  });
});
