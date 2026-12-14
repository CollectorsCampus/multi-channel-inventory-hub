import { describe, expect, it } from 'vitest';
import { searchStart } from './searchStart';

describe('searchStart', () => {
  it('drops the qualifiers that keep a name from matching exactly', () => {
    expect(searchStart('Sakazuki (Alternate Art)')).toBe('Sakazuki');
    expect(searchStart('CHAINSAW MAN - Sleeved Booster Pack')).toBe('CHAINSAW MAN');
    expect(searchStart('Mega Charizard X ex - 013/094')).toBe('Mega Charizard X ex');
    expect(searchStart('Lightning Bolt [Foil Etched]')).toBe('Lightning Bolt');
  });

  it('leaves a plain name alone', () => {
    expect(searchStart('U.S.S. Enterprise-A, Free Spirit')).toBe(
      'U.S.S. Enterprise-A, Free Spirit',
    );
  });

  it('keeps the whole title when stripping would leave too little', () => {
    expect(searchStart('(Promo) - Playmat')).toBe('(Promo) - Playmat');
  });
});
