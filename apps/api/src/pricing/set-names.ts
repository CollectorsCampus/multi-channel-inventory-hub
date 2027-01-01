import type { CatalogSetRef } from '@hub/connector-sdk';
import { nameKey } from '../matching/compare';

/**
 * TCGPlayer puts a set code in front of many set names — `OP07: 500 Years in the
 * Future`, `ME02: Phantasmal Flames`, `SM - Team Up`. Other catalogues leave it
 * off, and an item keeps the spelling of whichever source created it.
 *
 * A code is short capitals (`SV:`) or anything with a digit in it (`OP14-EB04:`),
 * so that a title like `Duel Decks: ...` is not mistaken for one.
 */
const SET_CODE = /^(?:(?:[A-Z]{2,5}|[A-Za-z0-9.+-]*\d[A-Za-z0-9.+-]*):|(?:SM|XY) -)\s+/;

/**
 * The sets whose files should be read for a stored set name: the ones spelled
 * exactly that way, otherwise those that match once case and the code are set
 * aside.
 *
 * Returning more than one is safe. A set file only says which products to look
 * in; a price is still taken from the item's own product id.
 */
export function setsNamed(sets: readonly CatalogSetRef[], stored: string): CatalogSetRef[] {
  const exact = sets.filter((set) => set.name === stored);
  if (exact.length > 0) return exact;

  const wanted = nameKey(stored);
  return sets.filter(
    (set) => nameKey(set.name) === wanted || nameKey(set.name.replace(SET_CODE, '')) === wanted,
  );
}
