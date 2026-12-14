import type { ChannelListing } from '@hub/connector-sdk';
import { describe, expect, it } from 'vitest';
import { crossLink, type CrossLinkItem } from './cross-link';

function item(id: string, name: string, extra: Partial<CrossLinkItem> = {}): CrossLinkItem {
  return {
    target: { id, name, setName: 'Card Sleeves', externalIds: { tcgplayer: `${id}00` } },
    condition: 'SEALED',
    printing: 'NORMAL',
    language: 'EN',
    ...extra,
  };
}

function listing(id: string, title: string, sku?: string): ChannelListing {
  return { externalListingId: id, title, ...(sku !== undefined ? { sku } : {}) };
}

describe('crossLink', () => {
  it('proposes the one storefront listing that resembles an item', () => {
    const { proposals, notFound } = crossLink(
      [
        listing('gid:1', 'Ultra Pro: Eclipse Matte Black Sleeves (100ct) - Default Title'),
        listing('gid:2', 'Pokémon TCG: Surging Sparks Booster Pack - Default Title'),
      ],
      [item('a', 'Eclipse Matte Black Sleeves (100ct)'), item('b', 'Dragon Shield Red')],
      new Set(),
    );

    expect(proposals).toEqual([
      expect.objectContaining({
        itemId: 'a',
        status: 'proposed',
        matches: [
          expect.objectContaining({
            listing: expect.objectContaining({ externalListingId: 'gid:1' }),
          }),
        ],
      }),
    ]);
    expect(notFound).toEqual(['b']);
  });

  it('never offers a listing the channel already drives', () => {
    const { proposals, notFound } = crossLink(
      [listing('gid:1', 'Eclipse Matte Black Sleeves (100ct)')],
      [item('a', 'Eclipse Matte Black Sleeves (100ct)')],
      new Set(['gid:1']),
    );

    expect(proposals).toEqual([]);
    expect(notFound).toEqual(['a']);
  });

  it('reports two equally good listings for one item as ambiguous', () => {
    const { proposals } = crossLink(
      [listing('gid:1', 'Eclipse Sleeves'), listing('gid:2', 'Eclipse Sleeves')],
      [item('a', 'Eclipse Sleeves')],
      new Set(),
    );

    expect(proposals[0]).toMatchObject({ itemId: 'a', status: 'ambiguous' });
    expect(proposals[0]!.matches).toHaveLength(2);
  });

  /** The other direction of the same rule: one listing, two items, no winner. */
  it('does not propose a listing that resembles two items equally', () => {
    const { proposals } = crossLink(
      [listing('gid:1', 'Eclipse Sleeves')],
      [item('a', 'Eclipse Sleeves'), item('b', 'Eclipse Sleeves')],
      new Set(),
    );

    expect(proposals.map((p) => p.status)).toEqual(['ambiguous', 'ambiguous']);
    expect(proposals[0]!.matches[0]!.contested).toBe(true);
  });

  it('prefers an exact id over a name resemblance', () => {
    const { proposals } = crossLink(
      [
        listing('gid:1', 'Eclipse Sleeves - Default Title'),
        listing('gid:2', 'Something else entirely', 'tcgplayer:a00:SEALED:NORMAL:EN'),
      ],
      [item('a', 'Eclipse Sleeves')],
      new Set(),
    );

    expect(proposals[0]).toMatchObject({ status: 'proposed' });
    expect(proposals[0]!.matches[0]!.listing.externalListingId).toBe('gid:2');
    expect(proposals[0]!.matches[0]!.candidate.confidence).toBe('certain');
  });

  /** A hub code names one SKU; another condition of the same product is not it. */
  it('ignores a hub code that names a different condition of the product', () => {
    const { proposals, notFound } = crossLink(
      [listing('gid:1', 'Unrelated title', 'tcgplayer:a00:NM:NORMAL:JA')],
      [item('a', 'Eclipse Sleeves')],
      new Set(),
    );

    expect(proposals).toEqual([]);
    expect(notFound).toEqual(['a']);
  });

  it('keeps only a listing’s best evidence, so a short name is not offered everywhere', () => {
    const { proposals, notFound } = crossLink(
      [listing('gid:1', 'Eclipse Matte Black Sleeves (100ct)')],
      [item('a', 'Eclipse Matte Black Sleeves (100ct)'), item('b', 'Matte Black Sleeves')],
      new Set(),
    );

    expect(proposals.map((p) => p.itemId)).toEqual(['a']);
    expect(notFound).toEqual(['b']);
  });
});
