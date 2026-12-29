import { describe, expect, it } from 'vitest';
import { draftSetTagRules, type DraftSet } from './set-tag-drafts';

/** The values here are real: catalogue spellings from tcgcsv and tags from the store. */

const set = (setName: string, listingTags: string[][] = [], game = 'Pokemon'): DraftSet => ({
  setName,
  game,
  items: listingTags.length || 1,
  listingTags,
});

const draft = (sets: DraftSet[], vocabulary: string[] = [], otherTags: string[] = []) =>
  draftSetTagRules({ sets, vocabulary, otherTags, covered: new Set() });

describe('draftSetTagRules', () => {
  it('takes the tag the listings carry, even where the name differs', () => {
    const [result] = draft([
      set('SV: Scarlet & Violet 151', [
        ['Pokémon', 'Singles', 'SV035 151'],
        ['Pokémon', 'Singles', 'SV035 151'],
      ]),
    ]);

    expect(result).toMatchObject({ tag: 'SV035 151', source: 'listings', include: true });
  });

  it('takes a shared tag that does not resemble the name, given two listings', () => {
    const [result] = draft([
      set(
        'Forbidden Door',
        [
          ['Weiss Schwarz', 'AEW'],
          ['Weiss Schwarz', 'AEW'],
        ],
        'Weiss Schwarz',
      ),
    ]);

    expect(result).toMatchObject({ tag: 'AEW', source: 'listings' });
  });

  it('does not take the game tag for a game with one held set', () => {
    const [result] = draft([
      set(
        'Newtype Rising',
        [
          ['Gundam', 'Booster Box'],
          ['Gundam', 'Booster Pack'],
        ],
        'Gundam Card Game',
      ),
    ]);

    expect(result).toMatchObject({ tag: 'Newtype Rising', source: 'new' });
  });

  it('does not take a tag spread across many sets', () => {
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
    const results = draft(
      names.map((name) =>
        set(name, [
          ['Booster Pack', 'Foil'],
          ['Booster Pack', 'Foil'],
        ]),
      ),
    );

    expect(results.map((r) => r.tag)).toEqual(names);
  });

  it('leaves out tags another rule already gives', () => {
    const [result] = draft(
      [
        set('Silver Tempest', [
          ['Booster Box', 'SWSH12 Silver Tempest'],
          ['Booster Box', 'SWSH12 Silver Tempest'],
        ]),
      ],
      [],
      ['Booster Box'],
    );

    expect(result).toMatchObject({ tag: 'SWSH12 Silver Tempest', source: 'listings' });
  });

  it('drafts both tags where the listings carry two named for the set', () => {
    const tags = ['Lord of the Rings', 'Tales of Middle-Earth', 'Magic: The Gathering'];
    const results = draft([
      set('Universes Beyond: The Lord of the Rings: Tales of Middle-earth', [tags, tags], 'Magic'),
    ]);

    expect(results.map((r) => r.tag)).toEqual(['Lord of the Rings', 'Tales of Middle-Earth']);
  });

  it('uses a store tag where the set has no listings', () => {
    const results = draft(
      [set('ME02: Phantasmal Flames'), set("The Azure Sea's Seven", [], 'One Piece')],
      ['ME02 Phantasmal Flames', 'OP-14 The Azure Seas Seven', 'Pokémon'],
    );

    expect(results.map((r) => [r.tag, r.source])).toEqual([
      ['OP-14 The Azure Seas Seven', 'store'],
      ['ME02 Phantasmal Flames', 'store'],
    ]);
  });

  it('asks where the store spells a set two ways', () => {
    const [result] = draft(
      [set('SV: Prismatic Evolutions')],
      ['SV085 Prismatic Evolutions', 'SV85 Prismatic Evolutions'],
    );

    expect(result).toMatchObject({
      tag: '',
      source: 'choose',
      options: ['SV085 Prismatic Evolutions', 'SV85 Prismatic Evolutions'],
    });
  });

  it('does not borrow another set’s tag for containing the name', () => {
    const [result] = draft([set('Base Set')], ['SM Base Set']);

    expect(result).toMatchObject({ tag: 'Base Set', source: 'new' });
  });

  it('spells a new tag from the name and leaves groups that are not sets unticked', () => {
    const results = draft([set('SV10: Destined Rivals'), set('Jumbo Cards')]);

    expect(results.map((r) => [r.tag, r.include])).toEqual([
      ['Jumbo Cards', false],
      ['SV10 Destined Rivals', true],
    ]);
  });

  it('gives a Commander line the tag of its set', () => {
    const results = draft(
      [set('Commander: Edge of Eternities', [], 'Magic'), set('Commander: Lorwyn Eclipsed')],
      ['Edge of Eternities'],
    );

    expect(results.map((r) => [r.tag, r.source])).toEqual([
      ['Edge of Eternities', 'store'],
      ['Lorwyn Eclipsed', 'new'],
    ]);
  });

  it('leaves accessory lines unticked', () => {
    const [result] = draft([set('Ultra Pro Card Sleeves', [], 'Card Sleeves')]);

    expect(result).toMatchObject({ include: false });
  });

  it('skips sets that already have a rule', () => {
    const results = draftSetTagRules({
      sets: [set('Jungle'), set('Fossil')],
      vocabulary: [],
      otherTags: [],
      covered: new Set(['Jungle']),
    });

    expect(results.map((r) => r.setName)).toEqual(['Fossil']);
  });
});
