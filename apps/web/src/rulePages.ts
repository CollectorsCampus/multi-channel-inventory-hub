/** Paging and filtering for the rule lists, which run to hundreds of rows. */

export const RULES_PER_PAGE = 25;

/** Case and accents aside, so "pokemon" finds "Pokémon". */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * The rows on one page. Every word of the filter must appear in a row's text,
 * in any order. A page past either end is read as that end.
 */
export function pageOfRules<T>(
  rows: readonly T[],
  textOf: (row: T) => string,
  filter: string,
  page: number,
): { shown: T[]; matched: number; page: number; pageCount: number } {
  const words = plain(filter).split(/\s+/).filter(Boolean);
  const matching = rows.filter((row) => {
    const text = plain(textOf(row));
    return words.every((word) => text.includes(word));
  });
  const pageCount = Math.max(1, Math.ceil(matching.length / RULES_PER_PAGE));
  const at = Math.min(Math.max(page, 1), pageCount);
  return {
    shown: matching.slice((at - 1) * RULES_PER_PAGE, at * RULES_PER_PAGE),
    matched: matching.length,
    page: at,
    pageCount,
  };
}
