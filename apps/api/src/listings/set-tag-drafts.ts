/**
 * Drafting a `set` tag rule for every held set that has none.
 *
 * Pure functions: what to read is the service's business, what to propose is
 * decided here. Nothing is applied. The operator reviews each draft, and only a
 * saved rule ever puts a tag on a product.
 *
 * The best evidence for a set's tag is what the set's own listings already
 * carry — a store that files `SV: Scarlet & Violet 151` under `SV035 151` cannot
 * be worked out from the name. The store's tag list comes second, and a new tag
 * spelled from the set name last, marked as new.
 */

export interface DraftSet {
  setName: string;
  game: string | null;
  /** Inventory rows held in this set. */
  items: number;
  /** The tags on each of the set's listings on this channel. */
  listingTags: ReadonlyArray<readonly string[]>;
}

export interface SetTagDraft {
  setName: string;
  game: string | null;
  items: number;
  /** Empty when the operator has to choose. */
  tag: string;
  source: 'listings' | 'store' | 'new' | 'choose';
  /** Ticked to start with. False for groups that are not really sets. */
  include: boolean;
  /** The store tags that could be meant, when `source` is `choose`. */
  options?: string[];
}

/** A tag on the listings of more sets than this describes something broader. */
const MOST_SETS_PER_TAG = 4;

const KIND_TAGS = ['singles', 'single', 'sealed', 'sealedproduct'];

const NOT_A_SET =
  /\b(promos?|promotion(al)?|miscellaneous|jumbo|pre-?release|championship|the list|deck exclusives|league|judge|media)\b/i;

/** A catalogue's "game" for things sold beside the cards, which has no sets. */
const ACCESSORIES =
  /sleeve|deck ?box|album|playmat|binder|toploader|storage|accessor|supplies|dice/i;

/** A Commander deck line shares the set it comes with. */
function ownName(setName: string): string {
  return setName.replace(/^Commander:\s*/, '');
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** `ME02: Phantasmal Flames` → `phantasmalflames`. */
function bareSet(setName: string): string {
  return normalize(
    ownName(setName).replace(/^([A-Za-z]{1,5}-?\d{0,3}[A-Za-z]?\s*:|(SM|XY) -)\s*/, ''),
  );
}

/** `OP-14 The Azure Seas Seven` → `theazureseasseven`. */
function bareTag(tag: string): string {
  return normalize(tag.replace(/^(ME|SV|SWSH|GD|ST|OP|EB|PRB|BP|TD|SD)-?\d{1,4}\s+/i, ''));
}

function sameName(tag: string, setName: string): boolean {
  return normalize(tag) === normalize(setName) || bareTag(tag) === bareSet(setName);
}

/** Looser than {@link sameName}: only for tags already on the set's listings. */
function partOfName(tag: string, setName: string): boolean {
  const a = bareTag(tag);
  const b = bareSet(setName);
  if (Math.min(a.length, b.length) < 3) return false;
  return a.includes(b) || b.includes(a);
}

function looksLikeGame(tag: string, game: string | null): boolean {
  if (game === null) return false;
  const a = normalize(tag);
  const b = normalize(game);
  return a !== '' && b !== '' && (a.includes(b) || b.includes(a));
}

export function draftSetTagRules(input: {
  sets: readonly DraftSet[];
  /** Every tag the store uses. */
  vocabulary: readonly string[];
  /** Tags other rules already give, which are therefore not set tags. */
  otherTags: readonly string[];
  /** Sets that already have a rule. */
  covered: ReadonlySet<string>;
}): SetTagDraft[] {
  const other = new Set([...input.otherTags.map(normalize), ...KIND_TAGS]);

  // Counted over every set, covered ones too: it is how broad tags are told apart.
  const setsPerTag = new Map<string, number>();
  for (const set of input.sets) {
    for (const tag of new Set(set.listingTags.flat())) {
      setsPerTag.set(tag, (setsPerTag.get(tag) ?? 0) + 1);
    }
  }

  return input.sets
    .filter((set) => !input.covered.has(set.setName))
    .sort(
      (a, b) => (a.game ?? '').localeCompare(b.game ?? '') || a.setName.localeCompare(b.setName),
    )
    .flatMap((set) => draftOne(set, input.vocabulary, other, setsPerTag));
}

function draftOne(
  set: DraftSet,
  vocabulary: readonly string[],
  other: ReadonlySet<string>,
  setsPerTag: ReadonlyMap<string, number>,
): SetTagDraft[] {
  const { setName, game, items } = set;
  const draft = (tag: string, source: SetTagDraft['source'], include = true): SetTagDraft => ({
    setName,
    game,
    items,
    tag,
    source,
    include,
  });

  const listings = set.listingTags.length;
  const counts = new Map<string, number>();
  for (const tags of set.listingTags) {
    for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }

  const candidates = [...counts].filter(
    ([tag]) => !other.has(normalize(tag)) && setsPerTag.get(tag)! <= MOST_SETS_PER_TAG,
  );

  const named = candidates.filter(
    ([tag, count]) =>
      count / listings >= 0.5 &&
      (sameName(tag, setName) || (!looksLikeGame(tag, game) && partOfName(tag, setName))),
  );
  if (named.length > 0) return named.map(([tag]) => draft(tag, 'listings'));

  // A tag that does not resemble the name needs more than one listing agreeing.
  const shared = candidates.filter(
    ([tag, count]) => listings > 1 && count / listings >= 0.8 && !looksLikeGame(tag, game),
  );
  if (shared.length === 1) return [draft(shared[0]![0], 'listings')];

  let matches = vocabulary.filter((tag) => normalize(tag) === normalize(setName));
  if (matches.length === 0) {
    matches = vocabulary.filter((tag) => sameName(tag, setName) && !looksLikeGame(tag, game));
  }
  if (matches.length === 1) return [draft(matches[0]!, 'store')];
  if (matches.length > 1) return [{ ...draft('', 'choose'), options: matches }];

  const spelled = ownName(setName).replace(/:/g, '').replace(/\s+/g, ' ').trim();
  const isSet = !NOT_A_SET.test(setName) && !ACCESSORIES.test(game ?? '');
  return [draft(spelled, 'new', isSet)];
}
