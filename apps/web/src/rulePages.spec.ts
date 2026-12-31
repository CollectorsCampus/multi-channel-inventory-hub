import { describe, expect, it } from 'vitest';
import { RULES_PER_PAGE, pageOfRules } from './rulePages';

const rows = Array.from({ length: 60 }, (_, i) => `Set is Set ${i} → tag ${i}`);
const text = (row: string) => row;

describe('pageOfRules', () => {
  it('splits a long list and reads a page past the end as the last', () => {
    const last = pageOfRules(rows, text, '', 99);
    expect(last).toMatchObject({ page: 3, pageCount: 3, matched: 60 });
    expect(last.shown).toHaveLength(60 - 2 * RULES_PER_PAGE);
    expect(pageOfRules(rows, text, '', 0).page).toBe(1);
  });

  it('finds a rule by any words, ignoring case and accents', () => {
    const found = pageOfRules(
      ['Game is Pokemon → Pokémon TCG', 'Game is YuGiOh'],
      text,
      'tcg POKÉ',
      1,
    );
    expect(found.shown).toEqual(['Game is Pokemon → Pokémon TCG']);
  });

  it('has one empty page when nothing matches', () => {
    expect(pageOfRules(rows, text, 'nothing', 3)).toMatchObject({
      shown: [],
      matched: 0,
      page: 1,
      pageCount: 1,
    });
  });
});
