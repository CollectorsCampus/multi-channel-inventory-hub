import { describe, expect, it } from 'vitest';
import { coverSales, dimensionsFromName, draftsOf, pickSku, readLines } from './pickup-lines';

describe('dimensionsFromName', () => {
  it('reads the condition off the end of a single', () => {
    expect(
      dimensionsFromName(
        'Pokemon - ME: 30th Celebration: Gengar ex - 090/128 - #090/128 - Near Mint Holofoil',
      ),
    ).toEqual({ condition: 'NM', printing: 'HOLOFOIL', language: 'EN' });
  });

  it('reads an unopened product as sealed', () => {
    expect(
      dimensionsFromName('Weiss Schwarz - Persona 30th: Persona 30th Booster Box - Unopened'),
    ).toEqual({ condition: 'SEALED', printing: 'NORMAL', language: 'EN' });
  });

  it('keeps the language when it follows the condition', () => {
    expect(dimensionsFromName('Pokemon - Set: Card - Near Mint Holofoil - Japanese')).toEqual({
      condition: 'NM',
      printing: 'HOLOFOIL',
      language: 'JA',
    });
  });

  it('guesses nothing from a name with no condition', () => {
    expect(dimensionsFromName('Store Credit - Gift Card')).toBeNull();
    expect(dimensionsFromName('Playmat')).toBeNull();
  });
});

describe('pickSku', () => {
  const sku = (condition: string, printing = 'NORMAL', language = 'EN') => ({
    condition,
    printing,
    language,
    inventoryItemId: `${condition}-${printing}-${language}`,
  });

  it('never substitutes another condition or printing', () => {
    expect(
      pickSku([sku('LP'), sku('NM', 'HOLOFOIL')], {
        condition: 'NM',
        printing: 'NORMAL',
        language: 'EN',
      }),
    ).toBeNull();
  });

  it('takes the only language held, but will not choose between two', () => {
    const wanted = { condition: 'NM', printing: 'NORMAL', language: 'EN' };
    expect(pickSku([sku('NM', 'NORMAL', 'JA')], wanted)?.language).toBe('JA');
    expect(pickSku([sku('NM', 'NORMAL', 'JA'), sku('NM', 'NORMAL', 'DE')], wanted)).toBeNull();
  });

  it('lets an unopened line mean an item filed as not applicable', () => {
    expect(
      pickSku([sku('NA')], { condition: 'SEALED', printing: 'NORMAL', language: 'EN' })?.condition,
    ).toBe('NA');
  });
});

describe('coverSales', () => {
  const line = {
    productId: '1',
    name: 'x',
    unitPrice: 100,
    shopListingId: 'v1',
    inventoryItemId: 'item',
  };
  const sale = (externalEventId: string, externalListingId: string, quantity: number) => ({
    externalEventId,
    externalListingId,
    quantity,
  });

  it('covers only what is on the pickup, so extras still count', () => {
    const covered = coverSales(
      [sale('a', 'v1', 3), sale('b', 'sleeves', 1)],
      [{ ...line, quantity: 2 }],
    );
    expect([...covered]).toEqual([['a', 2]]);
  });

  it('spreads one line across two sales of the same variant', () => {
    const covered = coverSales(
      [sale('a', 'v1', 1), sale('b', 'v1', 1)],
      [{ ...line, quantity: 1 }],
    );
    expect([...covered]).toEqual([['a', 1]]);
  });

  it('covers nothing for a line the hub does not hold', () => {
    const custom = { ...line, inventoryItemId: undefined, quantity: 1 };
    expect(coverSales([sale('a', 'v1', 1)], [custom]).size).toBe(0);
  });
});

describe('readLines', () => {
  it('reads nothing from a column holding something else', () => {
    expect(readLines('not json')).toEqual([]);
    expect(readLines('{}')).toEqual([]);
  });
});

describe('draftsOf', () => {
  it('takes the hub’s draft and its copies, and nobody else’s', () => {
    const drafts = [
      { draftOrderId: 'mine' },
      { draftOrderId: 'copy', attributes: { tcgplayer_order: 'ABC-1' } },
      { draftOrderId: 'other', attributes: { tcgplayer_order: 'ABC-2' } },
      { draftOrderId: 'mine' },
    ];
    expect(
      draftsOf({ draftOrderId: 'mine', orderNumber: 'ABC-1' }, drafts).map((d) => d.draftOrderId),
    ).toEqual(['mine', 'copy']);
  });
});
