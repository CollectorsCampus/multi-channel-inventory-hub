import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import {
  IMPORT_MAX_ITEMS,
  useCatalogCredentialStatus,
  useCatalogDuplicates,
  useCatalogSources,
  useGameMergePreview,
  useIngestRun,
  useIngestableSets,
  useLocalSearch,
  useLocalSets,
  useMergeCatalogItems,
  useMergeGames,
  useRunImport,
  useRunIngest,
  useSetCatalogCredentials,
  useStartIngestRun,
  type CatalogImportItem,
  type DuplicateGroup,
  type LocalSetSummary,
} from '../api/catalog';
import { useCurrentUser } from '../auth';
import { filterSets } from '../setFilter';
import { SecretFields } from '../components/SchemaForm';
import { IngestRunPanel } from '../components/IngestRunPanel';

/**
 * The local catalog: what has been ingested, browsable without a set name and
 * searchable with no network. Matching and match-confirmation read this first,
 * so "is the set in here?" is a question an operator needs answered before a
 * proposal run — and this page is the answer.
 *
 * Ingest lives on the same page because the two halves explain each other: the
 * sets list shows what a run covered, and a gap in it shows what the next run
 * should name.
 */
export function CatalogPage() {
  const { data: user } = useCurrentUser();
  const localSets = useLocalSets();

  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [setName, setSetName] = useState('');

  // Our own database, but no reason to query it letter by letter.
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(text), 250);
    return () => clearTimeout(handle);
  }, [text]);

  const search = useLocalSearch(debounced, undefined, setName || undefined);

  /**
   * Sets grouped under their game.
   *
   * A flat list was fine at 48 sets and stops being fine well before a full
   * game is ingested — Magic alone is 453. Grouping keeps the page a summary by
   * default, which is the question this panel usually answers ("do I hold any
   * Lorcana?") rather than the one a flat table answers ("what is set 312?").
   */
  const byGame = useMemo(() => {
    const map = new Map<string, { sets: LocalSetSummary[]; items: number }>();
    for (const set of localSets.data ?? []) {
      const key = set.game ?? '(no game)';
      const entry = map.get(key) ?? { sets: [], items: 0 };
      entry.sets.push(set);
      entry.items += set.items;
      map.set(key, entry);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [localSets.data]);

  const totalItems = byGame.reduce((sum, [, g]) => sum + g.items, 0);

  return (
    <section>
      <header className="page-head">
        <div>
          <Link to="/" className="back">
            ← Inventory
          </Link>
          <h1>Catalog</h1>
          <p className="muted">
            The local card catalogue — what has been ingested from the sources. Matching draws its
            candidates from here first, with no network involved.
          </p>
        </div>
      </header>

      {/* First, because filling the catalogue is what this page is usually opened
          for. Server enforces admin-only; the panel explains rather than hides (§8). */}
      {user?.role === 'admin' ? (
        <IngestPanel />
      ) : (
        <div className="panel">
          <h2>Ingest</h2>
          <p className="muted">Running an ingest needs the admin role.</p>
        </div>
      )}

      <div className="panel">
        <h2>Search what is held</h2>
        <div className="filters">
          <input
            type="search"
            placeholder="Search the local catalog…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Search the local catalog"
          />
          <input
            type="text"
            placeholder="Set (or pick one below)"
            value={setName}
            onChange={(e) => setSetName(e.target.value)}
            aria-label="Set"
          />
          {setName && (
            <button type="button" className="ghost" onClick={() => setSetName('')}>
              Clear set
            </button>
          )}
        </div>

        {search.isFetching && <p className="muted">Searching…</p>}
        {search.isError && <p className="error">{(search.error as Error).message}</p>}
        {search.data && search.data.candidates.length === 0 && !search.isFetching && (
          <p className="muted">Nothing in the local catalog matched.</p>
        )}

        <ul className="candidates">
          {search.data?.candidates.map((candidate) => (
            <li key={`${candidate.sourceKey}:${candidate.sourceId}`}>
              <div className="candidate">
                {candidate.imageUrl && (
                  <img src={candidate.imageUrl} alt="" width={44} height={61} loading="lazy" />
                )}
                <span className="candidate-body">
                  <span className="cell-title">{candidate.name}</span>
                  <span className="cell-sub">
                    {[candidate.setName, candidate.game].filter(Boolean).join(' · ')}
                  </span>
                  <span className="chips">
                    {Object.keys(candidate.externalIds).map((namespace) => (
                      <span key={namespace} className="chip">
                        {namespace}
                      </span>
                    ))}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="panel">
        <h2>Sets held</h2>
        {localSets.isError && <p className="error">{(localSets.error as Error).message}</p>}
        {localSets.data && localSets.data.length === 0 && (
          <p className="muted">
            The local catalog is empty. Run an ingest above to fill it from a source.
          </p>
        )}
        {localSets.data && localSets.data.length > 0 && (
          <>
            <p className="muted">
              {localSets.data.length} set(s), {totalItems} item(s), across {byGame.length} game(s).
            </p>
            {byGame.map(([game, entry]) => (
              // Expanded when it is the only game, because a disclosure hiding
              // the single thing on the page is just an extra click.
              <details key={game} className="quiet-details" open={byGame.length === 1}>
                <summary>
                  {game === '(no game)' ? 'No game' : game}
                  <span className="muted">
                    {' '}
                    · {entry.sets.length} set(s), {entry.items} item(s)
                  </span>
                </summary>
                <table className="compact fit">
                  <thead>
                    <tr>
                      <th>Set</th>
                      <th className="num">Items</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.sets.map((set) => (
                      <tr key={`${set.game ?? ''}:${set.setName}`}>
                        <td>
                          {/* Set names are case-sensitive downstream, so browsing
                              by click uses the stored spelling, never a typed one. */}
                          <button
                            type="button"
                            className="linklike"
                            onClick={() => {
                              setSetName(set.setName);
                              setText('');
                            }}
                          >
                            {set.setName}
                          </button>
                        </td>
                        <td className="num">{set.items}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ))}
          </>
        )}
      </div>

      {user?.role === 'admin' && <DuplicatesPanel />}

      {user?.role === 'admin' && (
        <GameMergePanel
          games={byGame.map(([game]) => game).filter((game) => game !== '(no game)')}
        />
      )}

      {user?.role === 'admin' && <ImportPanel />}
    </section>
  );
}

/**
 * Suspected duplicates, and the merge that resolves each one.
 *
 * The list is `useCatalogDuplicates`' judgement (ref-disjoint, same name,
 * reprints excluded); this panel adds only the human half: **the operator
 * picks the survivor**, per group, and confirms. No "merge all" exists on
 * purpose — every group is a claim about physical reality that one person can
 * check and a heuristic cannot, and the merge moves SKUs and live listing
 * links with no undo.
 *
 * The survivor defaults to the row with the most attached — SKUs, allocations
 * — because that is the row whose links and history there are most of to
 * preserve, but it is a default in a dropdown, not a decision.
 */
function DuplicatesPanel() {
  const [open, setOpen] = useState(false);
  const groups = useCatalogDuplicates(open);
  const merge = useMergeCatalogItems();
  // Keyed per group by name+game, so one confirm cannot fire another group's merge.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [winners, setWinners] = useState<Record<string, string>>({});

  const keyOf = (g: DuplicateGroup) => `${g.game ?? ''}::${g.name}`;
  const winnerFor = (g: DuplicateGroup) =>
    winners[keyOf(g)] ??
    [...g.items].sort(
      (a, b) => b.skuCount + b.allocationCount - (a.skuCount + a.allocationCount),
    )[0]!.id;

  return (
    <div className="panel">
      <h2>Duplicates</h2>
      <p className="muted">
        The same product recorded twice, usually because two sources shared no id — a Magic card
        taken in through Scryfall beside its tcgcsv row. Merging keeps one, moves everything onto
        it, and records the other&rsquo;s ids so it cannot come back. Same-named cards with
        different collector numbers are reprints and are not offered.
      </p>

      {!open ? (
        <button type="button" className="ghost" onClick={() => setOpen(true)}>
          Look for duplicates
        </button>
      ) : groups.isLoading ? (
        <p className="muted">Checking every repeated name…</p>
      ) : groups.isError ? (
        <p className="error">{(groups.error as Error).message}</p>
      ) : (groups.data ?? []).length === 0 ? (
        <p className="field-hint">No suspected duplicates. Reprint families do not count.</p>
      ) : (
        (groups.data ?? []).map((group) => {
          const key = keyOf(group);
          const winner = winnerFor(group);
          const losers = group.items.filter((i) => i.id !== winner);
          return (
            <div key={key} className="allocation">
              <div className="allocation-head">
                <strong>{group.name}</strong>
                <span className="muted">{group.game ?? 'no game'}</span>
                <span className="chip">
                  {group.confidence === 'number'
                    ? 'same collector number'
                    : group.confidence === 'image'
                      ? 'same image'
                      : 'same name only'}
                </span>
              </div>

              <table className="compact">
                <tbody>
                  {group.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <label className="inline-check">
                          <input
                            type="radio"
                            name={`winner-${key}`}
                            checked={winner === item.id}
                            onChange={() => setWinners((w) => ({ ...w, [key]: item.id }))}
                          />
                          keep
                        </label>
                      </td>
                      <td className="muted">{item.setName ?? '(no set)'}</td>
                      <td className="muted">{item.collectorNumber ?? ''}</td>
                      <td className="muted">
                        {item.refs.map((r) => r.source).join(', ') || 'no refs'}
                      </td>
                      <td className="muted">
                        {item.skuCount} SKU(s) · {item.allocationCount} listing link(s)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="inline-form">
                {confirming === key ? (
                  <>
                    <span className="muted">
                      Merge {losers.length} row(s) into the kept one? Everything moves; there is no
                      undo.
                    </span>
                    <button
                      type="button"
                      disabled={merge.isPending}
                      onClick={() => {
                        setConfirming(null);
                        // Sequential by construction: one loser per click-cycle
                        // for a 2-row group (the overwhelming case); a 3-row
                        // group merges its losers one request at a time.
                        for (const loser of losers) {
                          merge.mutate({ winnerId: winner, loserId: loser.id });
                        }
                      }}
                    >
                      Yes, merge
                    </button>
                    <button type="button" className="ghost" onClick={() => setConfirming(null)}>
                      No
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={merge.isPending}
                    onClick={() => setConfirming(key)}
                  >
                    Merge into kept row…
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}

      {merge.isError && <p className="error">{(merge.error as Error).message}</p>}
      {merge.data && (
        <p className="outcome-ok">
          Merged: {merge.data.movedSkus} SKU(s) moved, {merge.data.movedRefs.length} id(s) carried
          over.
        </p>
      )}
    </div>
  );
}

/** Past this many sets a run goes to the background rather than holding the page. */
const BACKGROUND_ABOVE = 10;

function IngestPanel() {
  const sources = useCatalogSources();
  const [sourceKey, setSourceKey] = useState('');
  const [game, setGame] = useState('');
  const [listRequested, setListRequested] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');

  // Default to the first source that can actually ingest — offering one that
  // cannot would make the panel's only possible answer an error.
  useEffect(() => {
    const first = sources.data?.find((s) => s.canIngest);
    if (!sourceKey && first) setSourceKey(first.key);
  }, [sourceKey, sources.data]);

  const available = useIngestableSets(sourceKey, game, listRequested && sourceKey !== '');
  const run = useRunIngest();
  const background = useStartIngestRun();
  const backgroundRun = useIngestRun().data;
  const backgroundBusy = backgroundRun?.state === 'running' || backgroundRun?.state === 'paused';
  const inBackground = selected.size > BACKGROUND_ABOVE;

  // A different source or game lists different sets; stale selections would
  // silently ingest the wrong thing.
  useEffect(() => {
    setSelected(new Set());
    setFilter('');
    setListRequested(false);
  }, [sourceKey, game]);

  const selectedSource = sources.data?.find((s) => s.key === sourceKey);
  const needsCredentials = (selectedSource?.secretFields.length ?? 0) > 0;

  const [credentialInputs, setCredentialInputs] = useState<Record<string, string>>({});
  // A typed-but-unsaved token for one source has no business surviving a
  // switch to another — that would look like it applied to the new one.
  useEffect(() => setCredentialInputs({}), [sourceKey]);

  const credentialStatus = useCatalogCredentialStatus(sourceKey, needsCredentials);
  const setCredentials = useSetCatalogCredentials(sourceKey);
  const configured =
    credentialStatus.data !== undefined &&
    credentialStatus.data.secretFieldsRequired.every((f) =>
      credentialStatus.data!.secretsSet.includes(f),
    );

  const toggle = (setId: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(setId)) next.delete(setId);
      else next.add(setId);
      return next;
    });
  };

  const sorted = useMemo(() => {
    // Newest first: the set an operator wants is almost always a recent one.
    return [...(available.data ?? [])].sort((a, b) =>
      (b.releasedAt ?? '').localeCompare(a.releasedAt ?? ''),
    );
  }, [available.data]);

  /**
   * What the filter lets through. Everything the list shows is what **Select
   * all** acts on, so the filter is also how an operator picks a subset in one
   * step — and why it is a plain substring match, not a fuzzy one.
   */
  const shown = useMemo(() => filterSets(sorted, filter), [sorted, filter]);
  const shownIds = useMemo(() => new Set(shown.map((s) => s.setId)), [shown]);
  const allShownSelected = shown.length > 0 && shown.every((s) => selected.has(s.setId));
  /**
   * Selected sets the current filter is hiding. Selection deliberately
   * survives a filter change — otherwise picking from two brands would mean
   * ingesting one, then the other — which makes this the number that matters:
   * a run acts on **every** selected set, visible or not, so it has to be said.
   */
  const hiddenSelected = [...selected].filter((id) => !shownIds.has(id)).length;

  return (
    <div className="panel">
      <h2>Ingest from a source</h2>
      <p className="muted">
        Reads whole sets from a source into the local catalog. Identity only — no prices are stored,
        and no stock moves. Re-running a set refreshes names and images and is safe.
      </p>

      <IngestRunPanel />

      <div className="filters">
        <select
          value={sourceKey}
          onChange={(e) => setSourceKey(e.target.value)}
          aria-label="Catalog source"
        >
          {(sources.data ?? []).map((source) => (
            <option key={source.key} value={source.key} disabled={!source.canIngest}>
              {source.displayName}
              {source.canIngest ? '' : ' — cannot be ingested'}
            </option>
          ))}
        </select>
        <input
          type="text"
          placeholder="Game (e.g. Pokemon)"
          value={game}
          onChange={(e) => setGame(e.target.value)}
          aria-label="Game"
        />
        <button
          type="button"
          disabled={available.isFetching || sourceKey === '' || (needsCredentials && !configured)}
          onClick={() => setListRequested(true)}
        >
          {available.isFetching ? 'Listing…' : 'List sets'}
        </button>
      </div>

      {/*
        A source declaring secretFields (CardTrader today) needs a token
        before it can answer anything. Shown right under the picker so setting
        it is the obvious next step rather than a buried settings screen —
        the same reasoning that put listing defaults on the channel itself.
      */}
      {needsCredentials && selectedSource && (
        <div>
          <p className="muted">
            {configured
              ? `${selectedSource.displayName} is configured.`
              : `${selectedSource.displayName} needs a token before it can be searched or ingested.`}
          </p>
          <SecretFields
            fields={selectedSource.secretFields}
            alreadySet={credentialStatus.data?.secretsSet ?? []}
            value={credentialInputs}
            onChange={setCredentialInputs}
            idPrefix={`catalog-${sourceKey}`}
          />
          <div className="inline-form">
            <button
              type="button"
              disabled={Object.keys(credentialInputs).length === 0 || setCredentials.isPending}
              onClick={() =>
                setCredentials.mutate(credentialInputs, {
                  onSuccess: () => setCredentialInputs({}),
                })
              }
            >
              {setCredentials.isPending ? 'Saving…' : 'Save credentials'}
            </button>
          </div>
          {setCredentials.isError && (
            <p className="error">{(setCredentials.error as Error).message}</p>
          )}
        </div>
      )}

      {available.isError && <p className="error">{(available.error as Error).message}</p>}

      {available.data && (
        <>
          <p className="muted">
            {available.data.length} set(s) available. Pick the ones to ingest — an unselected run is
            refused server-side rather than ingesting everything.
          </p>
          <div className="inline-form">
            <input
              type="search"
              placeholder="Filter sets by name — commas mean “or”, e.g. ultra pro, bcw"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label="Filter sets by name"
              className="set-filter"
            />
          </div>
          {filter.trim() !== '' && (
            <p className="field-hint">
              {shown.length} of {sorted.length} set(s) match.
              {shown.length === 0 && ' Nothing to select — change the filter.'}
            </p>
          )}
          <div className="inline-form">
            <button
              type="button"
              // Adds to the selection rather than replacing it, so two filters
              // in turn build one list.
              onClick={() =>
                setSelected((prev) => new Set([...prev, ...shown.map((s) => s.setId)]))
              }
              disabled={shown.length === 0 || allShownSelected}
            >
              {filter.trim() === '' ? `Select all ${shown.length}` : `Select ${shown.length} shown`}
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
            >
              Clear
            </button>
            {selected.size > 0 && <span className="muted">{selected.size} selected</span>}
          </div>
          {hiddenSelected > 0 && (
            <p className="field-hint">
              <strong>{hiddenSelected}</strong> selected set(s) are hidden by the filter. They will
              still be ingested — clear the filter to see them.
            </p>
          )}
          {inBackground && (
            <p className="field-hint">
              That is {selected.size} sets, so this runs in the background, one set every few
              seconds. You can close the page and it carries on.
              {backgroundBusy && ' Another background run is going: stop it first.'}
            </p>
          )}
          <div className="ingest-sets">
            {shown.map((set) => (
              <label key={set.setId} className="inline-check">
                <input
                  type="checkbox"
                  checked={selected.has(set.setId)}
                  onChange={() => toggle(set.setId)}
                />
                <span>
                  {set.name}
                  {set.releasedAt && (
                    <span className="muted"> · {set.releasedAt.slice(0, 10)}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={
              selected.size === 0 ||
              run.isPending ||
              background.isPending ||
              (inBackground && backgroundBusy)
            }
            onClick={() => {
              const body = { sourceKey, ...(game ? { game } : {}), setIds: [...selected] };
              if (inBackground) {
                background.mutate(body, { onSuccess: () => setSelected(new Set()) });
              } else {
                run.mutate(body);
              }
            }}
          >
            {run.isPending
              ? 'Ingesting…'
              : inBackground
                ? `Ingest ${selected.size} sets in the background`
                : `Ingest ${selected.size} set(s)`}
          </button>
          {background.isError && <p className="error">{(background.error as Error).message}</p>}
        </>
      )}

      {run.isError && <p className="error">{(run.error as Error).message}</p>}

      {run.isSuccess && run.data && (
        <div>
          <p className="muted">
            Read {run.data.sets} set(s), {run.data.products} product(s):{' '}
            <strong>{run.data.created} created</strong>, {run.data.refreshed} refreshed,{' '}
            {run.data.unchanged} unchanged, in {(run.data.durationMs / 1000).toFixed(1)}s.
          </p>
          {run.data.problems.map((problem) => (
            <p key={problem.set} className="error">
              {problem.set}: {problem.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Importing a hand-built card list — the write half of the `imported` source,
 * for games no catalogue carries yet (Neuroscape today).
 *
 * The file is JSON: either a bare array of cards or a wrapper
 * `{ game, setName, cards: [...] }` (the shape the scrape scripts emit, whose
 * game and set prefill the fields). Each card needs a `name` and an `id` —
 * `number` stands in for a missing `id`, and doubles as the collector number,
 * because for a card list the printed number *is* the natural per-set id.
 *
 * Everything is parsed client-side before anything is sent, so a malformed
 * file is refused with its reason rather than half-imported.
 */
function ImportPanel() {
  const [namespace, setNamespace] = useState('');
  const [game, setGame] = useState('');
  const [setName, setSetName] = useState('');
  const [items, setItems] = useState<CatalogImportItem[]>([]);
  const [fileError, setFileError] = useState('');
  const run = useRunImport();

  const readFile = (file: File | undefined) => {
    setFileError('');
    setItems([]);
    run.reset();
    if (!file) return;
    void file.text().then((text) => {
      try {
        const parsed: unknown = JSON.parse(text);
        const wrapper = parsed as { game?: string; setName?: string; cards?: unknown };
        const raw = Array.isArray(parsed) ? parsed : wrapper.cards;
        if (!Array.isArray(raw)) {
          setFileError('Expected a JSON array of cards, or an object with a "cards" array.');
          return;
        }
        if (!Array.isArray(parsed)) {
          if (typeof wrapper.game === 'string') setGame((g) => g || wrapper.game!);
          if (typeof wrapper.setName === 'string') setSetName((s) => s || wrapper.setName!);
        }
        const mapped: CatalogImportItem[] = [];
        for (const [index, entry] of (raw as Array<Record<string, unknown>>).entries()) {
          const name = typeof entry.name === 'string' ? entry.name : '';
          const id =
            typeof entry.id === 'string' && entry.id !== ''
              ? entry.id
              : typeof entry.number === 'string'
                ? entry.number
                : '';
          if (name === '' || id === '') {
            setFileError(`Card ${index + 1} is missing a name or an id/number.`);
            return;
          }
          const collectorNumber =
            typeof entry.collectorNumber === 'string'
              ? entry.collectorNumber
              : typeof entry.number === 'string'
                ? entry.number
                : undefined;
          mapped.push({
            id,
            name,
            ...(typeof entry.setName === 'string' ? { setName: entry.setName } : {}),
            ...(collectorNumber !== undefined ? { collectorNumber } : {}),
            ...(typeof entry.imageUrl === 'string' ? { imageUrl: entry.imageUrl } : {}),
          });
        }
        setItems(mapped);
      } catch {
        setFileError('Not valid JSON.');
      }
    });
  };

  const ready = items.length > 0 && namespace !== '' && game !== '';

  return (
    <div className="panel">
      <h2>Import a card list</h2>
      <p className="muted">
        For games no catalogue source carries. Loads a JSON card list into the local catalog under
        the <strong>Imported</strong> source, so the cards can be searched at intake and listed on a
        channel. Re-importing the same namespace is safe: it fills gaps and refreshes images, and
        never renames anything.
      </p>

      <div className="filters">
        <input
          type="file"
          accept="application/json,.json"
          aria-label="Card list file"
          onChange={(e) => readFile(e.target.files?.[0])}
        />
        <input
          type="text"
          placeholder="Namespace (e.g. neuroscape)"
          value={namespace}
          onChange={(e) => setNamespace(e.target.value.toLowerCase())}
          aria-label="Namespace"
        />
        <input
          type="text"
          placeholder="Game (e.g. Neuroscape TCG)"
          value={game}
          onChange={(e) => setGame(e.target.value)}
          aria-label="Game"
        />
        <input
          type="text"
          placeholder="Set (optional)"
          value={setName}
          onChange={(e) => setSetName(e.target.value)}
          aria-label="Set name"
        />
        <button
          type="button"
          disabled={!ready || run.isPending}
          onClick={() =>
            run.mutate({
              namespace,
              game,
              ...(setName !== '' ? { setName } : {}),
              items,
            })
          }
        >
          {run.isPending
            ? 'Importing…'
            : items.length > 0
              ? `Import ${items.length} card(s)`
              : 'Import'}
        </button>
      </div>

      {items.length > IMPORT_MAX_ITEMS && (
        <p className="error">
          {items.length} cards is over the {IMPORT_MAX_ITEMS}-card limit for one run — split the
          file.
        </p>
      )}
      {fileError && <p className="error">{fileError}</p>}
      {run.isError && <p className="error">{(run.error as Error).message}</p>}

      {run.isSuccess && run.data && (
        <div>
          <p className="muted">
            {run.data.items} card(s): <strong>{run.data.created} created</strong>,{' '}
            {run.data.refreshed} refreshed, {run.data.imagesRefreshed} image(s) refreshed, in{' '}
            {(run.data.durationMs / 1000).toFixed(1)}s.
          </p>
          {run.data.problems.map((problem) => (
            <p key={problem.id} className="error">
              {problem.id}: {problem.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Merging one game's rows into another's, matched by collector number.
 *
 * The Duplicates panel above cannot see these pairs: a stopgap source
 * (Bushiroad's Palworld database, a hand-built import) and the marketplace
 * source that later opens agree on neither the game spelling nor the card
 * name — only on the printed collector number. The operator asserts the two
 * games are one game by picking both; the server pairs by exact, unique
 * number and refuses everything ambiguous.
 *
 * Direction is fixed and the copy says so: the "into" side survives because
 * its set spellings are what repricing matches against. Confirm sits above
 * the table (the #137 lesson — a whole set of singles is a long scroll).
 */
function GameMergePanel({ games }: { games: string[] }) {
  const [fromGame, setFromGame] = useState('');
  const [intoGame, setIntoGame] = useState('');
  const [previewRequested, setPreviewRequested] = useState(false);
  const ready = fromGame !== '' && intoGame !== '' && fromGame !== intoGame;
  const preview = useGameMergePreview(fromGame, intoGame, previewRequested && ready);
  const run = useMergeGames();

  // A different pairing is a different plan; a stale preview must not look
  // like one that covers the new choice.
  useEffect(() => {
    setPreviewRequested(false);
    run.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromGame, intoGame]);

  // After a merge the from side is (usually) empty, so re-running the preview
  // would answer with a refusal that reads like an error. The report is the
  // panel's content now.
  useEffect(() => {
    if (run.isSuccess) setPreviewRequested(false);
  }, [run.isSuccess]);

  const pairs = preview.data?.pairs ?? [];
  const skipped = preview.data?.skipped ?? [];

  return (
    <div className="panel">
      <h2>Merge a game into another</h2>
      <p className="muted">
        For a game whose cards arrived through a stopgap source before a marketplace catalogue
        carried it. Items are paired by their printed collector number — exactly and uniquely, or
        not at all — and each pair is folded into the marketplace side, which keeps its name and set
        spellings. Stock, channels and history move; nothing is guessed.
      </p>

      <div className="filters">
        <select
          value={fromGame}
          onChange={(e) => setFromGame(e.target.value)}
          aria-label="Merge from game"
        >
          <option value="">Merge from…</option>
          {games.map((game) => (
            <option key={game} value={game} disabled={game === intoGame}>
              {game}
            </option>
          ))}
        </select>
        <select
          value={intoGame}
          onChange={(e) => setIntoGame(e.target.value)}
          aria-label="Merge into game"
        >
          <option value="">…into</option>
          {games.map((game) => (
            <option key={game} value={game} disabled={game === fromGame}>
              {game}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!ready || preview.isFetching}
          onClick={() => setPreviewRequested(true)}
        >
          {preview.isFetching ? 'Pairing…' : 'Preview'}
        </button>
      </div>

      {/* A completed run replaces the preview, refusal messages included —
          post-merge the from side is empty and a re-preview's "no items carry
          that game" is the migration having finished, not a problem. */}
      {preview.isError && !run.data && <p className="error">{(preview.error as Error).message}</p>}
      {run.isError && <p className="error">{(run.error as Error).message}</p>}

      {preview.data && !run.data && (
        <>
          <p className="muted">
            {pairs.length} pair(s) matched, {skipped.length} skipped.
            {pairs.length > 0 && (
              <>
                {' '}
                Merging moves{' '}
                <strong>
                  {pairs.reduce((sum, p) => sum + p.skuCount, 0)} SKU(s) and{' '}
                  {pairs.reduce((sum, p) => sum + p.allocationCount, 0)} channel link(s)
                </strong>{' '}
                onto {preview.data.intoGame}.
              </>
            )}
          </p>

          {pairs.length > 0 && (
            <p>
              <button
                type="button"
                disabled={run.isPending}
                onClick={() => run.mutate({ fromGame, intoGame })}
              >
                {run.isPending ? 'Merging…' : `Merge ${pairs.length} pair(s)`}
              </button>
            </p>
          )}

          {pairs.length > 0 && (
            <table className="compact">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>From</th>
                  <th>Into</th>
                  <th className="num">SKUs</th>
                  <th className="num">Channels</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((pair) => (
                  <tr key={pair.fromId}>
                    <td>{pair.collectorNumber}</td>
                    <td>{pair.fromName}</td>
                    <td>{pair.intoName}</td>
                    <td className="num">{pair.skuCount}</td>
                    <td className="num">{pair.allocationCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {skipped.length > 0 && (
            <details className="quiet-details">
              <summary>
                Skipped <span className="muted">· {skipped.length}</span>
              </summary>
              <ul>
                {skipped.map((skip, index) => (
                  <li key={index} className="muted">
                    {skip.name}
                    {skip.collectorNumber ? ` (${skip.collectorNumber})` : ''} — {skip.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {run.data && (
        <div>
          <p className="muted">
            <strong>{run.data.merged} pair(s) merged</strong>, {run.data.skipped.length} skipped,{' '}
            {run.data.problems.length} problem(s).
          </p>
          {run.data.problems.map((problem) => (
            <p key={problem.collectorNumber} className="error">
              {problem.collectorNumber}: {problem.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
