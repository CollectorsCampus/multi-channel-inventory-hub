import { SKU_LANGUAGES } from './constants';

/**
 * A SKU's codes in words, for telling rows apart: several listings of one card
 * differ in nothing but these.
 */

const CONDITIONS: Record<string, string> = {
  NM: 'Near Mint',
  LP: 'Lightly Played',
  MP: 'Moderately Played',
  HP: 'Heavily Played',
  DMG: 'Damaged',
  SEALED: 'Sealed',
  NA: '',
};

/** `1ST_EDITION_HOLOFOIL` → `1st Edition Holofoil`. */
export function printingLabel(printing: string): string {
  return printing
    .split('_')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

export function skuLabel(sku: {
  condition?: string;
  printing?: string;
  language?: string;
}): string {
  const { condition, printing, language } = sku;
  // "Normal" says something about a card and nothing about a box or a playmat.
  const unprinted = (condition === 'SEALED' || condition === 'NA') && printing === 'NORMAL';

  return [
    condition === undefined ? '' : (CONDITIONS[condition] ?? condition),
    printing === undefined || unprinted ? '' : printingLabel(printing),
    language === undefined
      ? ''
      : (SKU_LANGUAGES.find((l) => l.code === language)?.label ?? language),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Card numbers as two places write them: `056` and `56` are one card. */
export function sameNumber(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const plain = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .split('/')[0]!
      .replace(/^0+(?=.)/, '');
  return plain(a) === plain(b);
}
