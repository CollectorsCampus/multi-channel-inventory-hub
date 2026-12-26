import { describe, expect, it } from 'vitest';
import { isSingle, matchSingle } from './singles-match';

const card = (name: string, collectorNumber?: string) => ({
  name,
  ...(collectorNumber ? { collectorNumber } : {}),
});

describe('matchSingle', () => {
  it('separates two cards of one name by collector number', () => {
    const forests = [card('Forest', '266'), card('Forest', '267')];

    expect(matchSingle({ title: 'Forest', collectorNumber: '267' }, forests)).toEqual({
      status: 'one',
      product: forests[1],
    });
  });

  it('leaves them alone when the row has no number', () => {
    const forests = [card('Forest', '266'), card('Forest', '267')];

    expect(matchSingle({ title: 'Forest' }, forests)).toEqual({ status: 'several' });
  });

  it('will not take the same name under another number', () => {
    expect(
      matchSingle({ title: 'Forest', collectorNumber: '268' }, [card('Forest', '266')]),
    ).toEqual({ status: 'none' });
  });

  it('matches by name a product the catalogue gives no number', () => {
    const don = card('DON!! Card (Saint Gunko)');

    expect(matchSingle({ title: ' don!!  card (saint gunko)' }, [don])).toEqual({
      status: 'one',
      product: don,
    });
  });

  it('calls only a parsed card condition a single', () => {
    expect(isSingle('LP')).toBe(true);
    expect(isSingle('SEALED')).toBe(false);
    expect(isSingle(undefined)).toBe(false);
  });
});
