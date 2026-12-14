import { describe, expect, it } from 'vitest';
import { itemLabel } from './item-label';

describe('itemLabel', () => {
  it('names a single by name, set and condition', () => {
    expect(
      itemLabel({
        name: 'Mega Charizard X ex',
        setName: 'ME02: Phantasmal Flames',
        condition: 'NM',
        printing: 'HOLOFOIL',
        language: 'JA',
      }),
    ).toBe('Mega Charizard X ex — ME02: Phantasmal Flames · NM HOLOFOIL JA');
  });

  it('leaves off what says nothing: sealed, the default printing, a set the name repeats', () => {
    expect(
      itemLabel({
        name: 'Phantasmal Flames Booster Bundle',
        setName: 'Phantasmal Flames',
        condition: 'SEALED',
        printing: 'NORMAL',
        language: 'EN',
      }),
    ).toBe('Phantasmal Flames Booster Bundle');
  });
});
