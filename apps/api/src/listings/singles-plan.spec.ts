import { describe, expect, it } from 'vitest';
import type { ChannelListing } from '@hub/connector-sdk';
import { planSingles, type SingleForSale } from './singles-plan';

const single = (id: string, extra: Partial<SingleForSale> = {}): SingleForSale => ({
  inventoryItemId: id,
  title: `Card ${id} - Set`,
  skuId: `sku-${id}`,
  condition: 'NM',
  printing: 'NORMAL',
  language: 'EN',
  refs: [{ source: 'tcgcsv', externalId: id }],
  forSale: 1,
  price: 150,
  ...extra,
});

const listing = (
  id: string,
  code?: string,
  extra: Partial<ChannelListing> = {},
): ChannelListing => ({
  externalListingId: id,
  title: `Listing ${id} - Near Mint`,
  ...(code ? { hubSku: code } : {}),
  ...extra,
});

const plan = (items: SingleForSale[], listings: ChannelListing[] = [], floor = 0) =>
  planSingles(items, listings, new Set(), floor);

describe('planSingles', () => {
  it('links the card the store already has, at the price it shows', () => {
    const found = plan(
      [single('1')],
      [listing('gid:1', 'tcgcsv:1:NM:NORMAL:EN', { price: 99, active: false })],
    );

    expect(found.entries).toEqual([
      { kind: 'existing', inventoryItemId: '1', listingId: 'gid:1', price: 99 },
    ]);
  });

  it('finds it under any id the card is known by', () => {
    const item = single('1', {
      refs: [
        { source: 'scryfall', externalId: 'abc' },
        { source: 'tcgcsv', externalId: '1' },
      ],
    });

    const found = plan([item], [listing('gid:1', 'tcgcsv:1:NM:NORMAL:EN')]);

    expect(found.entries[0]).toMatchObject({ kind: 'existing', listingId: 'gid:1' });
  });

  it('adds another condition to the product that is there', () => {
    const found = plan(
      [single('1', { condition: 'LP' })],
      [listing('gid:1', 'tcgcsv:1:NM:NORMAL:EN')],
    );

    expect(found.entries).toEqual([
      { kind: 'variant', inventoryItemId: '1', siblingId: 'gid:1', price: 150 },
    ]);
  });

  it('makes a new product, never priced below the floor', () => {
    const found = plan([single('1', { price: 10 })], [], 99);

    expect(found.entries).toEqual([{ kind: 'new', inventoryItemId: '1', price: 99 }]);
  });

  it('uses a card’s own minimum over the channel’s', () => {
    const found = plan([single('1', { price: 10, floorCents: 99 })], [], 24);

    expect(found.entries).toEqual([{ kind: 'new', inventoryItemId: '1', price: 99 }]);
  });

  it('will not make a second product beside one of the same name', () => {
    const found = plan(
      [single('1')],
      [listing('gid:1', undefined, { title: 'card 1 - set - Near Mint' })],
    );

    expect(found.entries).toEqual([]);
    expect(found.skipped).toHaveLength(1);
  });

  it('leaves out what has nothing to sell or no price', () => {
    const found = plan([single('1', { forSale: 0 }), single('2', { price: undefined })]);

    expect(found.entries).toEqual([]);
    expect(found.skipped.map((s) => s.inventoryItemId)).toEqual(['2']);
  });

  it('notes a linked draft apart from one already on sale', () => {
    const found = plan(
      [single('1', { linkedListingId: 'gid:1' }), single('2', { linkedListingId: 'gid:2' })],
      [
        listing('gid:1', undefined, { active: false }),
        listing('gid:2', undefined, { active: true }),
      ],
    );

    expect(found.entries).toEqual([{ kind: 'draft', inventoryItemId: '1', listingId: 'gid:1' }]);
    expect(found.onSale).toBe(1);
  });
});
