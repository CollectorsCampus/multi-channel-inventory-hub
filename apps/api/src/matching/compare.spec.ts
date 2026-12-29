import { describe, expect, it } from 'vitest';
import {
  compareListings,
  inScope,
  nameKey,
  type CatalogEntry,
  type ExportedListing,
  type LedgerItem,
  type LinkedAllocation,
} from './compare';

const sealed = (over: Partial<ExportedListing> = {}): ExportedListing => ({
  externalListingId: '9000001',
  quantity: 4,
  price: 2999,
  title: 'Phantasmal Flames Booster Bundle',
  setName: 'ME02: Phantasmal Flames',
  productLine: 'Pokemon',
  condition: 'SEALED',
  printing: 'NORMAL',
  language: 'EN',
  ...over,
});

const entry = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  catalogItemId: 'cat-1',
  name: 'Phantasmal Flames Booster Bundle',
  setName: 'ME02: Phantasmal Flames',
  game: 'Pokemon',
  attribution: { sourceKey: 'tcgcsv', sourceId: '654321' },
  held: [],
  ...over,
});

const held = (over: Partial<CatalogEntry['held'][number]> = {}) => ({
  inventoryItemId: 'inv-1',
  condition: 'SEALED',
  printing: 'NORMAL',
  language: 'EN',
  onHand: 4,
  forSale: 4,
  linkedListingId: null,
  ...over,
});

const run = (input: {
  listings?: ExportedListing[];
  linked?: LinkedAllocation[];
  catalog?: CatalogEntry[];
  ledger?: LedgerItem[];
  scope?: 'non-singles' | 'all';
}) =>
  compareListings({
    listings: input.listings ?? [sealed()],
    scope: input.scope ?? 'non-singles',
    linked: input.linked ?? [],
    catalog: input.catalog ?? [],
    ledger: input.ledger ?? [],
  });

describe('compareListings', () => {
  it('compares with what is for sale, not with what is on hand', () => {
    const reserved: LinkedAllocation = {
      externalListingId: '9000001',
      inventoryItemId: 'inv-1',
      name: 'Phantasmal Flames Booster Bundle',
      setName: 'ME02: Phantasmal Flames',
      condition: 'SEALED',
      onHand: 5,
      forSale: 4,
      settable: true,
      alsoOn: [],
    };

    // Four listed, five on hand with one reserved: nothing is wrong.
    expect(run({ linked: [reserved] }).rows[0]).toMatchObject({
      quantityDiffers: false,
      likelySold: false,
    });
  });

  it('does not call a reserved-only item missing from the file', () => {
    const item: LedgerItem = {
      inventoryItemId: 'inv-9',
      name: 'Held back',
      setName: null,
      game: null,
      condition: 'SEALED',
      onHand: 1,
      forSale: 0,
      linkedListingId: null,
    };

    expect(run({ listings: [], ledger: [item] }).hubOnly).toEqual([]);
  });

  it('reports a listing linked by id, and whether the quantities agree', () => {
    const linked: LinkedAllocation = {
      externalListingId: '9000001',
      inventoryItemId: 'inv-1',
      name: 'Phantasmal Flames Booster Bundle',
      setName: 'ME02: Phantasmal Flames',
      condition: 'SEALED',
      onHand: 7,
      forSale: 7,
      settable: true,
      alsoOn: ['Collector Store (shopify)'],
    };

    const result = run({ linked: [linked] });

    expect(result.rows[0]).toMatchObject({
      status: 'linked',
      platformQuantity: 4,
      // Named so the operator knows a count set here reaches that storefront.
      item: { inventoryItemId: 'inv-1', onHand: 7, alsoOn: ['Collector Store (shopify)'] },
      quantityDiffers: true,
      // TCGPlayer holds 4 against the hub's 7: sold there, not recorded here.
      likelySold: true,
    });
    expect(result.summary).toMatchObject({ linked: 1, differing: 1, likelySold: 1 });
  });

  /** More on TCGPlayer than in the hub is stock never counted here, not a sale. */
  it('does not read a higher platform count as a sale', () => {
    const result = run({
      linked: [
        {
          externalListingId: '9000001',
          inventoryItemId: 'inv-1',
          name: 'Phantasmal Flames Booster Bundle',
          setName: null,
          condition: 'SEALED',
          onHand: 1,
          forSale: 1,
          settable: true,
          alsoOn: [],
        },
      ],
    });

    expect(result.rows[0]).toMatchObject({ quantityDiffers: true, likelySold: false });
    expect(result.summary).toMatchObject({ differing: 1, likelySold: 0 });
  });

  /**
   * The id is the link. A product renamed on the platform after it was linked
   * is still the same listing, so the description must not unlink it.
   */
  it('keeps a link by id even when the description no longer matches anything', () => {
    const result = run({
      listings: [sealed({ title: 'Renamed On TCGPlayer' })],
      linked: [
        {
          externalListingId: '9000001',
          inventoryItemId: 'inv-1',
          name: 'Phantasmal Flames Booster Bundle',
          setName: null,
          condition: 'SEALED',
          onHand: 4,
          forSale: 4,
          settable: true,
          alsoOn: [],
        },
      ],
    });

    expect(result.rows[0]).toMatchObject({ status: 'linked', quantityDiffers: false });
  });

  it('proposes the held item when name, set and SKU all agree', () => {
    const result = run({ catalog: [entry({ held: [held()] })] });

    expect(result.rows[0]).toMatchObject({ status: 'proposed' });
    expect(result.rows[0]!.candidates).toEqual([
      expect.objectContaining({
        kind: 'inventory',
        inventoryItemId: 'inv-1',
        onHand: 4,
        forSale: 4,
        evidence: 'name-and-set',
      }),
    ]);
  });

  it('matches names case- and whitespace-insensitively, and nothing looser', () => {
    const result = run({
      listings: [
        sealed({ externalListingId: 'a', title: '  phantasmal   flames booster BUNDLE ' }),
        // One word apart is a different product — a bundle is not a box.
        sealed({ externalListingId: 'b', title: 'Phantasmal Flames Booster Box' }),
      ],
      catalog: [entry({ held: [held()] })],
    });

    expect(result.rows.map((r) => r.status)).toEqual(['proposed', 'unmatched']);
  });

  /**
   * An English bundle and a Japanese one are different stock. A row must not be
   * proposed onto a SKU it does not describe; the product is offered as a
   * catalogue candidate instead, so linking creates the SKU the row names.
   */
  it('offers the catalogue product, not a held SKU in another language', () => {
    const result = run({ catalog: [entry({ held: [held({ language: 'JA' })] })] });

    expect(result.rows[0]!.candidates).toEqual([
      expect.objectContaining({ kind: 'catalog', catalogItemId: 'cat-1' }),
    ]);
    expect(result.rows[0]!.candidates[0]!.inventoryItemId).toBeUndefined();
  });

  it('does not offer a catalogue product that nothing can re-verify', () => {
    const result = run({ catalog: [entry({ attribution: undefined })] });
    expect(result.rows[0]).toMatchObject({ status: 'unmatched', candidates: [] });
  });

  /**
   * A held item with no catalogue reference — a playmat entered by name — can
   * still be proposed: linking it goes by inventory id, not through a source.
   */
  it('still proposes a held item that has no catalogue reference', () => {
    const result = run({ catalog: [entry({ attribution: undefined, held: [held()] })] });
    expect(result.rows[0]).toMatchObject({ status: 'proposed' });
    expect(result.rows[0]!.candidates[0]).toMatchObject({ kind: 'inventory' });
  });

  it('reports a tie as ambiguous rather than picking one', () => {
    const result = run({
      catalog: [
        entry(),
        entry({ catalogItemId: 'cat-2', attribution: { sourceKey: 'tcgcsv', sourceId: '2' } }),
      ],
    });

    expect(result.rows[0]!.status).toBe('ambiguous');
    expect(result.rows[0]!.candidates).toHaveLength(2);
  });

  it('drops name-only candidates when a name-and-set one exists', () => {
    const result = run({
      catalog: [entry(), entry({ catalogItemId: 'cat-2', setName: 'Some Reprint Set' })],
    });

    expect(result.rows[0]!.status).toBe('proposed');
    expect(result.rows[0]!.candidates.map((c) => c.catalogItemId)).toEqual(['cat-1']);
  });

  it('offers a name-only match, labelled as such, when that is all there is', () => {
    const result = run({ catalog: [entry({ setName: 'Elsewhere' })] });
    expect(result.rows[0]!.candidates[0]).toMatchObject({ evidence: 'name' });
  });

  it("carries the hub product's card number, so two printings can be told apart", () => {
    const result = run({ catalog: [entry({ setName: 'Elsewhere', collectorNumber: '17' })] });
    expect(result.rows[0]!.candidates[0]).toMatchObject({ collectorNumber: '17' });
  });

  it('says up front when the held item already drives another listing', () => {
    const result = run({ catalog: [entry({ held: [held({ linkedListingId: '8000000' })] })] });
    expect(result.rows[0]!.candidates[0]).toMatchObject({ alreadyLinkedTo: '8000000' });
  });

  it('lists stocked ledger items the file does not account for', () => {
    const ledger: LedgerItem[] = [
      {
        inventoryItemId: 'a',
        name: 'Unlisted Box',
        setName: null,
        game: null,
        condition: 'SEALED',
        onHand: 2,
        forSale: 2,
        settable: true,
        linkedListingId: null,
      },
      // Linked to a listing that is not in this file — gone from TCGPlayer.
      {
        inventoryItemId: 'b',
        name: 'Delisted Tin',
        setName: null,
        game: null,
        condition: 'SEALED',
        onHand: 1,
        forSale: 1,
        settable: true,
        linkedListingId: '7777',
      },
      // Linked to a listing that *is* in the file: accounted for.
      {
        inventoryItemId: 'c',
        name: 'Linked Bundle',
        setName: null,
        game: null,
        condition: 'SEALED',
        onHand: 3,
        forSale: 3,
        settable: true,
        linkedListingId: '9000001',
      },
      // No stock: nothing to disagree about.
      {
        inventoryItemId: 'd',
        name: 'Empty Case',
        setName: null,
        game: null,
        condition: 'SEALED',
        onHand: 0,
        forSale: 0,
        settable: true,
        linkedListingId: null,
      },
    ];

    const result = run({ ledger });

    expect(result.hubOnly.map((i) => [i.inventoryItemId, i.linkedElsewhere])).toEqual([
      ['b', true],
      ['a', false],
    ]);
  });
  /** A product proposed for a row is in the export, so it is not "missing" from it. */
  it('does not report an item as hub-only while a row is proposed onto it', () => {
    const result = run({
      catalog: [entry({ held: [held()] })],
      ledger: [
        {
          inventoryItemId: 'inv-1',
          name: 'Phantasmal Flames Booster Bundle',
          setName: 'ME02: Phantasmal Flames',
          game: 'Pokemon',
          condition: 'SEALED',
          onHand: 4,
          forSale: 4,
          settable: true,
          linkedListingId: null,
        },
      ],
    });

    expect(result.rows[0]!.status).toBe('proposed');
    expect(result.hubOnly).toEqual([]);
  });
});

describe('inScope', () => {
  it('keeps sealed and condition-less goods, and drops singles, for non-singles', () => {
    expect(inScope(sealed(), 'non-singles')).toBe(true);
    expect(inScope(sealed({ condition: 'NA' }), 'non-singles')).toBe(true);
    expect(inScope(sealed({ condition: 'NM' }), 'non-singles')).toBe(false);
  });

  /** A condition that did not parse is unknown — not assumed sealed. */
  it('drops a row whose condition did not parse unless the scope is everything', () => {
    const { condition: _drop, ...unknown } = sealed();
    expect(inScope(unknown, 'non-singles')).toBe(false);
    expect(inScope(unknown, 'all')).toBe(true);
  });

  it('counts what the scope left out', () => {
    const result = run({
      listings: [sealed(), sealed({ externalListingId: 'x', condition: 'LP' })],
    });
    expect(result.summary).toMatchObject({ rows: 1, outOfScope: 1 });
  });
});

describe('nameKey', () => {
  it('lowercases and collapses whitespace, and does nothing else', () => {
    expect(nameKey('  Pokémon   TCG: Box ')).toBe('pokémon tcg: box');
  });
});
