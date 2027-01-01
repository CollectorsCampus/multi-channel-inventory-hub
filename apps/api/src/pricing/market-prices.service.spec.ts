import { describe, expect, it } from 'vitest';
import type { CatalogSourceRegistry } from '../catalog/catalog-source-registry.service';
import type { CatalogCredentialsService } from '../catalog/catalog-credentials.service';
import { MarketPriceService } from './market-prices.service';

const GAME = 'One Piece Card Game';

function service(read: string[]) {
  const source = {
    key: 'tcgcsv',
    listSets: async () => [{ setId: '23387', name: 'OP07: 500 Years in the Future' }],
    fetchSet: async (_ctx: unknown, setId: string) => {
      read.push(setId);
      return [
        {
          sourceId: '100',
          externalIds: { tcgcsv: '100' },
          marketPrice: 250,
          rarity: 'Super Rare',
        },
      ];
    },
  };
  return new MarketPriceService(
    {
      has: (key: string) => key === 'tcgcsv',
      get: () => source,
    } as unknown as CatalogSourceRegistry,
    { loadSecrets: async () => ({}) } as unknown as CatalogCredentialsService,
  );
}

const item = (setName: string) => ({
  game: GAME,
  setName,
  refs: new Map([['tcgplayer', '100']]),
});

describe('MarketPriceService', () => {
  it('prices an item whose set name lacks the code, reading each set once', async () => {
    const read: string[] = [];
    const result = await service(read).fetchPrices(
      new Map([
        ['a', item('500 Years in the Future')],
        ['b', item('OP07: 500 Years in the Future')],
      ]),
    );

    expect(result.problems).toEqual([]);
    expect(result.prices.get('a')?.get('NORMAL')).toEqual({ source: 'tcgcsv', cents: 250 });
    expect(result.rarities.get('a')).toBe('Super Rare');
    expect(read).toEqual(['23387']);
  });

  it('still reports a set the source does not have', async () => {
    const result = await service([]).fetchPrices(new Map([['a', item('Romance Dawn')]]));

    expect(result.problems).toEqual([
      '1 item(s) could not be priced by any source: ' +
        'tcgcsv has no set named "Romance Dawn" for "One Piece Card Game".',
    ]);
  });
});
