import { describe, expect, it } from 'vitest';
import { filterSets, filterTerms } from './setFilter';

/**
 * Real group names from tcgcsv's Playmats category — the case this exists for.
 */
const SETS = [
  { name: 'Ultra Pro Playmats' },
  { name: 'Ultimate Guard Playmats' },
  { name: 'Bushiroad Playmats' },
  { name: 'Ravensburger Playmats' },
  { name: 'Hololive Production Official Playmats' },
  { name: 'Pokémon Center Exclusives' },
];

const names = (query: string) => filterSets(SETS, query).map((s) => s.name);

describe('filterSets', () => {
  it('shows everything for an empty or blank filter', () => {
    expect(names('')).toHaveLength(SETS.length);
    expect(names('   ')).toHaveLength(SETS.length);
    // Commas alone name no term, so they must not hide the whole list.
    expect(names(' , , ')).toHaveLength(SETS.length);
  });

  it('matches a substring, ignoring case', () => {
    expect(names('ultra pro')).toEqual(['Ultra Pro Playmats']);
    expect(names('ULTRA PRO')).toEqual(['Ultra Pro Playmats']);
    expect(names('playmats')).toHaveLength(5);
  });

  it('is accent-insensitive, so a typed pokemon finds Pokémon', () => {
    expect(names('pokemon')).toEqual(['Pokémon Center Exclusives']);
    expect(names('pokémon')).toEqual(['Pokémon Center Exclusives']);
  });

  /**
   * The point of the feature: several brands from one category in one step.
   */
  it('treats commas as OR', () => {
    expect(names('ultra pro, ravensburger')).toEqual([
      'Ultra Pro Playmats',
      'Ravensburger Playmats',
    ]);
    expect(names('ultra pro,ravensburger')).toEqual([
      'Ultra Pro Playmats',
      'Ravensburger Playmats',
    ]);
  });

  it('ignores stray blanks between terms', () => {
    expect(names('ultra pro, , ravensburger,')).toEqual([
      'Ultra Pro Playmats',
      'Ravensburger Playmats',
    ]);
  });

  /**
   * "ultra" must not quietly mean "ultimate": plain substring, no fuzziness.
   * What the filter shows is what Select all will act on.
   */
  it('does not match loosely', () => {
    expect(names('ultra')).toEqual(['Ultra Pro Playmats']);
    expect(names('ultr guard')).toEqual([]);
  });

  it('returns nothing, not everything, when no set matches', () => {
    expect(names('zzz')).toEqual([]);
  });

  it('keeps the original order and does not mutate its input', () => {
    const copy = [...SETS];
    expect(names('playmats')[0]).toBe('Ultra Pro Playmats');
    expect(SETS).toEqual(copy);
  });
});

describe('filterTerms', () => {
  it('splits, trims, lower-cases and drops blanks', () => {
    expect(filterTerms(' Ultra Pro , BCW,, ')).toEqual(['ultra pro', 'bcw']);
  });
});
