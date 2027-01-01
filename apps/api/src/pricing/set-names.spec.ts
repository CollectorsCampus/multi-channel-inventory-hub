import { describe, expect, it } from 'vitest';
import { setsNamed } from './set-names';

const sets = [
  'OP07: 500 Years in the Future',
  'OP07: 500 Years in the Future Release Event Cards',
  'PRB01: Premium Booster -The Best-',
  'PRB02: Premium Booster -The Best- Vol. 2',
  'OP14-EB04: The Azure Sea’s Seven',
  'ME02: Phantasmal Flames',
  'SV: Prismatic Evolutions',
  'SM - Team Up',
  'Duel Decks: Anthology',
  'Anthology',
].map((name, index) => ({ setId: String(index), name }));

const found = (stored: string) => setsNamed(sets, stored).map((set) => set.name);

describe('setsNamed', () => {
  it('finds a set stored without its code', () => {
    expect(found('500 Years in the Future')).toEqual(['OP07: 500 Years in the Future']);
    expect(found('Premium Booster -The Best-')).toEqual(['PRB01: Premium Booster -The Best-']);
    expect(found('The Azure Sea’s Seven')).toEqual(['OP14-EB04: The Azure Sea’s Seven']);
    expect(found('Phantasmal Flames')).toEqual(['ME02: Phantasmal Flames']);
    expect(found('Prismatic Evolutions')).toEqual(['SV: Prismatic Evolutions']);
    expect(found('Team Up')).toEqual(['SM - Team Up']);
  });

  it('takes the exact spelling when there is one', () => {
    expect(found('Anthology')).toEqual(['Anthology']);
    expect(found('ME02: Phantasmal Flames')).toEqual(['ME02: Phantasmal Flames']);
  });

  it('does not treat a word before a colon as a code', () => {
    expect(setsNamed([{ setId: '1', name: 'Duel Decks: Anthology' }], 'Anthology')).toEqual([]);
  });

  it('finds nothing for a set that is not there', () => {
    expect(found('Romance Dawn')).toEqual([]);
  });
});
