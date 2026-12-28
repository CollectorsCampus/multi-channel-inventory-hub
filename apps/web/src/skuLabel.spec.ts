import { describe, expect, it } from 'vitest';
import { sameNumber, skuLabel } from './skuLabel';

describe('skuLabel', () => {
  it('spells out condition, printing and language', () => {
    expect(skuLabel({ condition: 'LP', printing: 'FOIL', language: 'EN' })).toBe(
      'Lightly Played · Foil · English',
    );
    expect(skuLabel({ condition: 'NM', printing: '1ST_EDITION_HOLOFOIL', language: 'JA' })).toBe(
      'Near Mint · 1st Edition Holofoil · Japanese',
    );
  });

  it('leaves "Normal" off things that are not cards', () => {
    expect(skuLabel({ condition: 'SEALED', printing: 'NORMAL', language: 'EN' })).toBe(
      'Sealed · English',
    );
    expect(skuLabel({ condition: 'NM', printing: 'NORMAL' })).toBe('Near Mint · Normal');
  });

  it('says nothing it was not told, and keeps a code it does not know', () => {
    expect(skuLabel({})).toBe('');
    expect(skuLabel({ condition: 'PO', language: 'xx' })).toBe('PO · xx');
  });
});

describe('sameNumber', () => {
  it('ignores leading zeros and the set size', () => {
    expect(sameNumber('056', '56')).toBe(true);
    expect(sameNumber('131/128', '131')).toBe(true);
    expect(sameNumber('13', '130')).toBe(false);
  });

  it('never matches a missing number', () => {
    expect(sameNumber(undefined, undefined)).toBe(false);
    expect(sameNumber(null, '1')).toBe(false);
  });
});
