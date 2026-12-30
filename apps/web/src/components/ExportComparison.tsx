import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { formatPrice, useInventoryList, useSetForSale } from '../api/inventory';
import { useLocalSearch, type CatalogCandidate } from '../api/catalog';
import { SKU_CONDITIONS, SKU_LANGUAGES } from '../constants';
import { SinglesImport } from './SinglesImport';
import { CrossChannelLinks } from './CrossChannelLinks';
import { LowerQuantities } from './LowerQuantities';
import { timeAgo } from '../timeAgo';
import { searchStart } from '../searchStart';
import { sameNumber, skuLabel } from '../skuLabel';
import { enlargedImageUrl } from '../cardImage';
import { externalLinks } from '../externalLinks';
import {
  useCompareExport,
  useCompareLatest,
  useConfirmMatches,
  useExportStatus,
  useLinkItem,
  type CompareCandidate,
  type CompareRow,
  type CompareScope,
  type ComparisonReport,
} from '../api/matching';

/**
 * Compare a platform's own inventory export with the ledger, and link what matches.
 *
 * For a channel with no API to enumerate — TCGPlayer — the export is the only
 * description of what it sells, so this is where its listings get linked. The
 * comparison itself writes nothing; every link is one click on one row (or one
 * deliberate bulk click over the strongest evidence), and every stock change is
 * a separate explicit click.
 */
export function ExportComparison({ channelId }: { channelId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [scope, setScope] = useState<CompareScope>('non-singles');
  const compare = useCompareExport(channelId);
  const compareLatest = useCompareLatest(channelId);
  const status = useExportStatus(channelId);
  const [report, setReport] = useState<ComparisonReport | null>(null);
  const comparing = compare.isPending || compareLatest.isPending;
  const failed = compare.isError
    ? compare.error
    : compareLatest.isError
      ? compareLatest.error
      : null;

  const show = (data: ComparisonReport) => {
    setReport(data);
    setLinkedNow({});
    setAdopted({});
  };

  const latest = status.data?.latest ?? null;
  const lastCompared = status.data?.lastCompared ?? null;
  // A file received after the last comparison — usually one the extension sent.
  const fresh = latest && latest.comparedAt === null ? latest : null;
  // Links made since the report was read, so the table updates without a
  // re-upload. Keyed on the listing id.
  const [linkedNow, setLinkedNow] = useState<Record<string, string>>({});
  const [adopted, setAdopted] = useState<Record<string, number>>({});

  return (
    <div className="import-result">
      <p className="field-hint">
        Upload TCGPlayer&apos;s pricing export (<code>MyPricing</code>) to see which of its listings
        the hub already drives, where the quantities disagree, and which could be linked to items
        the hub knows by the exact same name. <strong>Nothing changes until you click Link.</strong>
      </p>

      <p className="field-hint">
        {lastCompared?.comparedAt ? (
          <span title={new Date(lastCompared.comparedAt).toLocaleString()}>
            Last compared <strong>{timeAgo(lastCompared.comparedAt)}</strong> (
            <code>{lastCompared.filename}</code>
            {lastCompared.source === 'extension' ? ', sent by the browser extension' : ''}).
          </span>
        ) : (
          <span>Never compared.</span>
        )}{' '}
        In-store sales only reach the hub through a comparison, so until then any item also on
        another channel is still offered there at its old count.
      </p>

      {fresh && (
        <p className="notice">
          A new export arrived <strong>{timeAgo(fresh.receivedAt)}</strong> (
          <code>{fresh.filename}</code>, {fresh.rows} listings
          {fresh.source === 'extension' ? ', from the browser extension' : ''}).{' '}
          <button
            type="button"
            disabled={comparing}
            onClick={() => compareLatest.mutate({ scope }, { onSuccess: show })}
          >
            {compareLatest.isPending ? 'Comparing…' : 'Compare it'}
          </button>
        </p>
      )}

      <div className="inline-form">
        <label className="inline-check">
          <input
            type="radio"
            name={`compare-scope-${channelId}`}
            checked={scope === 'non-singles'}
            onChange={() => setScope('non-singles')}
          />
          Sealed &amp; accessories only
        </label>
        <label className="inline-check">
          <input
            type="radio"
            name={`compare-scope-${channelId}`}
            checked={scope === 'all'}
            onChange={() => setScope('all')}
          />
          Everything, singles included
        </label>
        <button
          type="button"
          className="ghost"
          onClick={() => input.current?.click()}
          disabled={comparing}
        >
          {compare.isPending ? 'Comparing…' : 'Upload & compare'}
        </button>
        {latest && !fresh && (
          <button
            type="button"
            className="ghost"
            disabled={comparing}
            onClick={() => compareLatest.mutate({ scope }, { onSuccess: show })}
            title={`${latest.filename}, received ${timeAgo(latest.receivedAt)}`}
          >
            {compareLatest.isPending ? 'Comparing…' : 'Compare last export again'}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            compare.mutate({ file, scope }, { onSuccess: show });
          }}
        />
      </div>

      {failed && <p className="error">{(failed as Error).message}</p>}

      {latest && <SinglesImport channelId={channelId} />}

      {report && (
        <ComparisonResult
          channelId={channelId}
          report={report}
          linkedNow={linkedNow}
          onLinked={(id, label) => setLinkedNow((prev) => ({ ...prev, [id]: label }))}
          adopted={adopted}
          onAdopted={(id, quantity) => setAdopted((prev) => ({ ...prev, [id]: quantity }))}
        />
      )}
    </div>
  );
}

function ComparisonResult({
  channelId,
  report,
  linkedNow,
  onLinked,
  adopted,
  onAdopted,
}: {
  channelId: string;
  report: ComparisonReport;
  linkedNow: Record<string, string>;
  onLinked: (externalListingId: string, label: string) => void;
  adopted: Record<string, number>;
  onAdopted: (inventoryItemId: string, quantity: number) => void;
}) {
  const { summary } = report;
  const byStatus = (status: CompareRow['status']) =>
    report.rows.filter((row) => row.status === status);

  const differing = report.rows.filter((row) => row.quantityDiffers);
  const agreeing = report.rows.filter((row) => row.status === 'linked' && !row.quantityDiffers);
  const proposed = byStatus('proposed');
  const ambiguous = byStatus('ambiguous');
  const unmatched = byStatus('unmatched');

  return (
    <>
      <p className="field-hint">
        Read <strong>{summary.rows}</strong> listing{summary.rows === 1 ? '' : 's'} from{' '}
        <code>{report.filename}</code>
        {summary.outOfScope > 0 && <> ({summary.outOfScope} singles left out)</>}: {summary.linked}{' '}
        linked ({summary.differing} with a different quantity), {summary.proposed} with one exact
        match, {summary.ambiguous} with several, {summary.unmatched} with none. {summary.hubOnly}{' '}
        item{summary.hubOnly === 1 ? '' : 's'} for sale here {summary.hubOnly === 1 ? 'is' : 'are'}{' '}
        not in the file.
      </p>

      {report.reductions.length > 0 && (
        <LowerQuantities key={report.export.comparedAt} channelId={channelId} report={report} />
      )}

      {differing.length > 0 && (
        <CountPicker
          channelId={channelId}
          rows={differing}
          soldHere={
            new Set(
              report.reductions.filter((r) => r.soldElsewhere > 0).map((r) => r.externalListingId),
            )
          }
          adopted={adopted}
          onAdopted={onAdopted}
        />
      )}

      {(proposed.length > 0 || ambiguous.length > 0) && (
        <LinkPicker
          channelId={channelId}
          proposed={proposed}
          ambiguous={ambiguous}
          linkedNow={linkedNow}
          onLinked={onLinked}
        />
      )}

      <CrossChannelLinks fromChannelId={channelId} />

      {unmatched.length > 0 && (
        <UnknownListings
          channelId={channelId}
          rows={unmatched}
          linkedNow={linkedNow}
          onLinked={onLinked}
        />
      )}

      {report.hubOnly.length > 0 && (
        <details>
          <summary>
            {report.hubOnly.length} item{report.hubOnly.length === 1 ? '' : 's'} for sale here but
            not in this export
          </summary>
          <table className="compact compare-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Game</th>
                <th className="num">For sale</th>
                <th>On TCGPlayer</th>
              </tr>
            </thead>
            <tbody>
              {report.hubOnly.map((item) => (
                <tr key={item.inventoryItemId}>
                  <td>
                    <Link to="/items/$id" params={{ id: item.inventoryItemId }}>
                      <span className="cell-title">{item.name}</span>
                    </Link>
                    {item.setName && <span className="cell-sub">{item.setName}</span>}
                    <SkuLine sku={item} />
                  </td>
                  <td>{item.game ?? '—'}</td>
                  <td className="num">{item.forSale}</td>
                  <td>
                    {item.linkedElsewhere ? (
                      <>
                        linked to <code>{item.linkedListingId}</code>, which this file does not list
                      </>
                    ) : (
                      'not listed'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {agreeing.length > 0 && (
        <details>
          <summary>
            {agreeing.length} linked listing{agreeing.length === 1 ? '' : 's'} that agree
          </summary>
          <table className="compact compare-table">
            <tbody>
              {agreeing.map((row) => (
                <tr key={row.externalListingId}>
                  <td>
                    <ListingCell row={row} />
                  </td>
                  <td className="num">{row.platformQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {report.problems.length > 0 && (
        <details>
          <summary>
            {report.problems.length} problem{report.problems.length === 1 ? '' : 's'} in this file
          </summary>
          <ul className="error">
            {report.problems.slice(0, 50).map((problem, index) => (
              <li key={`${problem.line ?? 'file'}-${index}`}>
                {problem.line ? `Line ${problem.line}: ` : ''}
                {problem.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/**
 * Listings nothing in the hub has the exact name of — usually a name spelled
 * differently, or a product whose set was never ingested.
 *
 * Each row can be searched by hand: items the hub holds, then the local
 * catalogue. Nothing is proposed for the operator here — the comparison already
 * found no exact name, so any match is the operator's judgement, made one row
 * at a time. A held item links by id; a catalogue product goes through the same
 * confirmation as everywhere else, adding the item at 0.
 */
function UnknownListings({
  channelId,
  rows,
  linkedNow,
  onLinked,
}: {
  channelId: string;
  rows: CompareRow[];
  linkedNow: Record<string, string>;
  onLinked: (externalListingId: string, label: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const remaining = rows.filter((row) => !linkedNow[row.externalListingId]).length;

  return (
    <details>
      <summary>
        {rows.length} listing{rows.length === 1 ? '' : 's'} the hub does not know
        {remaining < rows.length && <> — {rows.length - remaining} linked now</>}
      </summary>
      <p className="field-hint">
        No item or catalogue product has this exact name. <strong>Find a match</strong> searches
        what the hub holds and the local catalogue, so you can link it yourself. If nothing turns
        up, take it in on the Intake screen (or ingest its set on Catalog) and compare again.
      </p>
      <table className="compact compare-table">
        <thead>
          <tr>
            <th>TCGPlayer product</th>
            <th>Product line</th>
            <th className="num">Qty</th>
            <th className="num">Price</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.flatMap((row) => {
            const id = row.externalListingId;
            const linked = linkedNow[id];
            const out = [
              <tr key={id}>
                <td>
                  <ListingCell row={row} />
                </td>
                <td>{row.productLine ?? '—'}</td>
                <td className="num">{row.platformQuantity}</td>
                <td className="num">{formatPrice(row.platformPrice ?? null)}</td>
                <td className="nowrap">
                  {linked ? (
                    <span className="chip">Linked to {linked}</span>
                  ) : (
                    <button
                      type="button"
                      className="ghost"
                      aria-expanded={open === id}
                      onClick={() => setOpen(open === id ? null : id)}
                    >
                      {open === id ? 'Close' : 'Find a match'}
                    </button>
                  )}
                </td>
              </tr>,
            ];
            if (open === id && !linked) {
              out.push(
                <tr key={`${id}-find`} className="find-row">
                  <td colSpan={5}>
                    <FindMatch
                      channelId={channelId}
                      row={row}
                      onLinked={(label) => {
                        onLinked(id, label);
                        setOpen(null);
                      }}
                    />
                  </td>
                </tr>,
              );
            }
            return out;
          })}
        </tbody>
      </table>
    </details>
  );
}

/**
 * The search for one unknown listing. Starts from its name without the
 * parenthesised and dashed qualifiers TCGPlayer adds, since those are what most
 * often stop an exact match — and stays editable, because the right words are
 * the operator's to find.
 */
function FindMatch({
  channelId,
  row,
  onLinked,
}: {
  channelId: string;
  row: CompareRow;
  onLinked: (label: string) => void;
}) {
  const [text, setText] = useState(() => searchStart(row.title));
  const held = useInventoryList({ search: text.trim(), pageSize: 25 });
  const catalog = useLocalSearch(text);
  const linkItem = useLinkItem(channelId);
  const confirm = useConfirmMatches(channelId);

  const [picked, setPicked] = useState<CatalogCandidate | null>(null);
  const [condition, setCondition] = useState(row.condition ?? 'NM');
  const [printing, setPrinting] = useState(row.printing ?? 'NORMAL');
  const [language, setLanguage] = useState(row.language ?? 'EN');
  const [error, setError] = useState<string | null>(null);

  const searching = text.trim().length >= 2;
  // What a result shares with the listing, which is also what puts it first.
  const shared = (card: { setName?: string | null; collectorNumber?: string | null }) => {
    const set =
      !!row.setName && !!card.setName && card.setName.toLowerCase() === row.setName.toLowerCase();
    return { set, number: set && sameNumber(card.collectorNumber, row.collectorNumber) };
  };
  const sameSku = (item: { condition: string; printing: string; language: string }) =>
    item.condition === row.condition &&
    item.printing === (row.printing ?? 'NORMAL') &&
    item.language === (row.language ?? 'EN');
  const rank = (card: Parameters<typeof shared>[0]) => {
    const { set, number } = shared(card);
    return Number(set) * 2 + Number(number) * 4;
  };
  const items = searching
    ? [...(held.data?.items ?? [])].sort(
        (a, b) => rank(b) + Number(sameSku(b)) - (rank(a) + Number(sameSku(a))),
      )
    : [];
  const products = searching
    ? [...(catalog.data?.candidates ?? [])].sort((a, b) => rank(b) - rank(a))
    : [];
  const price = row.platformPrice !== undefined ? { price: row.platformPrice } : {};
  const busy = linkItem.isPending || confirm.isPending;

  const linkHeld = async (inventoryItemId: string, label: string) => {
    setError(null);
    try {
      await linkItem.mutateAsync({
        externalListingId: row.externalListingId,
        inventoryItemId,
        ...price,
      });
      onLinked(label);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const linkProduct = async () => {
    if (!picked) return;
    setError(null);
    try {
      const result = await confirm.mutateAsync({
        links: [
          {
            externalListingId: row.externalListingId,
            sourceKey: picked.sourceKey,
            sourceId: picked.sourceId,
            condition,
            printing,
            language,
            ...price,
          },
        ],
      });
      if (result.problems.length > 0) setError(result.problems.map((p) => p.message).join('; '));
      else onLinked(picked.name);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const printings = [
    ...new Set([printing, ...(picked?.printings?.length ? picked.printings : ['NORMAL', 'FOIL'])]),
  ];

  return (
    <div className="find-match">
      <p className="find-listing">
        Looking for:{' '}
        <strong>
          {[row.title, row.setName, row.collectorNumber && `#${row.collectorNumber}`, skuLabel(row)]
            .filter(Boolean)
            .join(' · ')}
        </strong>
      </p>
      <div className="inline-form">
        <input
          type="search"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(null);
          }}
          aria-label={`Search for ${row.title}`}
          autoFocus
        />
        {(held.isFetching || catalog.isFetching) && <span className="muted">Searching…</span>}
      </div>

      <h4>Held in the hub</h4>
      {items.length === 0 ? (
        <p className="muted">
          {searching ? 'No held item matches.' : 'Type at least two letters.'}
        </p>
      ) : (
        <ul className="candidates">
          {items.map((item) => {
            const elsewhere = item.allocations.find(
              (a) =>
                a.channelInstanceId === channelId &&
                a.externalListingId !== null &&
                a.externalListingId !== row.externalListingId,
            );
            return (
              <li key={item.inventoryItemId}>
                <FindArt url={item.imageUrl} />
                <span className="candidate-body">
                  <Link to="/items/$id" params={{ id: item.inventoryItemId }} target="_blank">
                    <span className="cell-title">{item.name}</span>
                  </Link>
                  <span className="cell-sub">
                    {[
                      item.setName,
                      item.collectorNumber && `#${item.collectorNumber}`,
                      item.game,
                      `${item.quantityOnHand} on hand`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <SkuLine sku={item} />
                  <SharedChips {...shared(item)} sku={sameSku(item)} />
                </span>
                {elsewhere ? (
                  <span className="muted">
                    already linked to <code>{elsewhere.externalListingId}</code>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void linkHeld(item.inventoryItemId, item.name)}
                  >
                    Link
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <h4>In the catalogue, not held yet</h4>
      {products.length === 0 ? (
        <p className="muted">
          {searching
            ? 'Nothing in the local catalogue matches. If its set was never ingested, ingest it on Catalog first.'
            : 'Type at least two letters.'}
        </p>
      ) : (
        <>
          <ul className="candidates">
            {products.slice(0, 8).map((candidate) => (
              <li key={`${candidate.sourceKey}:${candidate.sourceId}`}>
                <FindArt url={candidate.imageUrl} />
                <label className="inline-check find-pick">
                  <input
                    type="radio"
                    name={`find-${row.externalListingId}`}
                    checked={
                      picked?.sourceKey === candidate.sourceKey &&
                      picked?.sourceId === candidate.sourceId
                    }
                    onChange={() => setPicked(candidate)}
                  />
                  <span className="candidate-body">
                    <span className="cell-title">{candidate.name}</span>
                    <span className="cell-sub">
                      {[
                        candidate.setName,
                        candidate.collectorNumber && `#${candidate.collectorNumber}`,
                        candidate.game,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <SharedChips {...shared(candidate)} />
                  </span>
                </label>
                <span className="nowrap">
                  {externalLinks(candidate.externalIds)
                    .filter((link) => link.label !== 'TCGplayer seller')
                    .map((link) => (
                      <a
                        key={link.url}
                        className="find-link"
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {link.label}
                      </a>
                    ))}
                </span>
              </li>
            ))}
          </ul>
          {products.length > 8 && (
            <p className="field-hint">Showing 8 of {products.length} — narrow the search.</p>
          )}
          <div className="inline-form">
            <label htmlFor={`find-cond-${row.externalListingId}`}>Condition</label>
            <select
              id={`find-cond-${row.externalListingId}`}
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
            >
              {SKU_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <label htmlFor={`find-print-${row.externalListingId}`}>Printing</label>
            <select
              id={`find-print-${row.externalListingId}`}
              value={printing}
              onChange={(e) => setPrinting(e.target.value)}
            >
              {printings.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <label htmlFor={`find-lang-${row.externalListingId}`}>Language</label>
            <select
              id={`find-lang-${row.externalListingId}`}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {SKU_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button type="button" disabled={!picked || busy} onClick={() => void linkProduct()}>
              {confirm.isPending ? 'Linking…' : 'Link to this product'}
            </button>
          </div>
          <p className="field-hint">
            Adds the item to the hub at 0 and links it — no stock is counted. Condition, printing
            and language start from what TCGPlayer says about this listing.
          </p>
        </>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** The card's picture, which opens full size in a new tab. */
function FindArt({ url }: { url?: string | null }) {
  if (!url) return <span className="find-art" />;
  return (
    <a href={enlargedImageUrl(url) ?? url} target="_blank" rel="noreferrer">
      <img className="find-art" src={url} alt="Open picture" loading="lazy" />
    </a>
  );
}

function SharedChips({ set, number, sku }: { set: boolean; number: boolean; sku?: boolean }) {
  if (!set && !sku) return null;
  return (
    <span className="cell-sub">
      {set && <span className="chip">same set</span>}
      {number && <span className="chip">same number</span>}
      {sku && <span className="chip">same condition &amp; printing</span>}
    </span>
  );
}

function SkuLine({ sku }: { sku: Parameters<typeof skuLabel>[0] }) {
  const label = skuLabel(sku);
  return label ? <span className="cell-sub sku-line">{label}</span> : null;
}

function ListingCell({ row }: { row: CompareRow }) {
  return (
    <>
      <span className="cell-title">{row.title}</span>
      <span className="cell-sub">
        {[row.setName, row.productLine, row.collectorNumber && `#${row.collectorNumber}`]
          .filter(Boolean)
          .join(' · ')}{' '}
        · <code>{row.externalListingId}</code>
      </span>
      <SkuLine sku={row} />
    </>
  );
}

/**
 * Linked listings whose counts disagree: tick the ones where TCGPlayer is right
 * and set the hub to match, one at a time or all at once.
 *
 * Each count is recorded as a stock correction naming the listing it came from.
 * A count is pushed to every other channel the item is on — usually the point,
 * since the shop and the storefront should agree — so the confirmation says how
 * many of the ticked items that touches, and names the channels on each row.
 */
function CountPicker({
  channelId,
  rows,
  soldHere,
  adopted,
  onAdopted,
}: {
  channelId: string;
  rows: CompareRow[];
  /** Listings above the hub's count because of sales elsewhere: lower those there. */
  soldHere: Set<string>;
  adopted: Record<string, number>;
  onAdopted: (inventoryItemId: string, quantity: number) => void;
}) {
  const setQuantity = useSetForSale();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [armed, setArmed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<string[]>([]);

  const forSaleOf = (row: CompareRow) => adopted[row.item!.inventoryItemId] ?? row.item!.forSale;
  // Reserved, or given to another channel alone: on hand, but not for sale.
  const heldBack = (row: CompareRow) => row.item!.onHand - row.item!.forSale;
  // TCGPlayer lists no more than is on hand, so the extra is probably the held
  // copies still listed there. Setting that count would add stock, so it is
  // never ticked in bulk.
  const listsHeld = (row: CompareRow) =>
    row.platformQuantity > row.item!.forSale && row.platformQuantity <= row.item!.onHand;
  // A probable sale on another channel's stock first: that listing is still
  // offering what has gone. Then other probable sales, then the rest. Stable
  // within each, so the order the file gave is kept.
  const rank = (row: CompareRow) => (row.likelySold ? (row.item!.alsoOn.length > 0 ? 0 : 1) : 2);
  const ordered = [...rows].sort((a, b) => rank(a) - rank(b));
  const pending = ordered.filter(
    (row) =>
      forSaleOf(row) !== row.platformQuantity &&
      row.item!.settable &&
      !listsHeld(row) &&
      !soldHere.has(row.externalListingId),
  );
  const sold = pending.filter((row) => row.likelySold);
  const soldElsewhere = sold.filter((row) => row.item!.alsoOn.length > 0);
  const queue = pending.filter((row) => selected.has(row.externalListingId));
  const reachesOthers = queue.filter((row) => row.item!.alsoOn.length > 0).length;
  const running = progress !== null;

  const toggle = (id: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setArmed(false);
  };

  const allTicked = pending.length > 0 && queue.length === pending.length;

  const apply = async (targets: CompareRow[]) => {
    setArmed(false);
    setFailures([]);
    const failed: string[] = [];
    setProgress({ done: 0, total: targets.length });
    let done = 0;
    for (const row of targets) {
      const item = row.item!;
      try {
        await setQuantity.mutateAsync({
          id: item.inventoryItemId,
          quantity: row.platformQuantity,
          channelInstanceId: channelId,
          note: `Counted from TCGPlayer export, listing ${row.externalListingId}`,
        });
        onAdopted(item.inventoryItemId, row.platformQuantity);
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(row.externalListingId);
          return next;
        });
      } catch (error) {
        failed.push(`${item.name}: ${(error as Error).message}`);
      }
      setProgress({ done: ++done, total: targets.length });
    }
    setFailures(failed);
    setProgress(null);
  };

  return (
    <details open>
      <summary>
        {rows.length} linked listing{rows.length === 1 ? '' : 's'} where TCGPlayer and the hub
        disagree
      </summary>
      <p className="field-hint">
        TCGPlayer is compared with what is for sale: on hand less anything reserved. Setting the
        hub&apos;s count records a stock correction and leaves the reserve alone. An item that is
        also on another channel has that channel updated to match — check the figure first.
      </p>

      {sold.length > 0 && (
        <p className="notice">
          <strong>
            {sold.length} look{sold.length === 1 ? 's' : ''} sold on TCGPlayer
          </strong>{' '}
          — in store or online — without the hub hearing about it, because TCGPlayer holds fewer
          than the hub has for sale.
          {soldElsewhere.length > 0 && (
            <>
              {' '}
              <strong>
                {soldElsewhere.length} of them {soldElsewhere.length === 1 ? 'is' : 'are'} still
                offered on another channel at the old count
              </strong>
              , and are listed first.
            </>
          )}{' '}
          <button
            type="button"
            className="ghost"
            disabled={running}
            onClick={() => {
              setSelected(new Set(sold.map((r) => r.externalListingId)));
              setArmed(false);
            }}
          >
            Select these {sold.length}
          </button>
        </p>
      )}

      {failures.length > 0 && (
        <ul className="error">
          {failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}

      <table className="compact compare-table">
        <thead>
          <tr>
            <th className="check-col">
              <input
                type="checkbox"
                aria-label="Select all disagreeing listings"
                checked={allTicked}
                ref={(el) => {
                  if (el) el.indeterminate = queue.length > 0 && !allTicked;
                }}
                disabled={running || pending.length === 0}
                onChange={(event) => {
                  setSelected(
                    event.target.checked
                      ? new Set(pending.map((r) => r.externalListingId))
                      : new Set(),
                  );
                  setArmed(false);
                }}
              />
            </th>
            <th>Product</th>
            <th className="num">TCGPlayer</th>
            <th className="num">For sale in hub</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => {
            const item = row.item!;
            const forSale = forSaleOf(row);
            const held = heldBack(row);
            const agreed = forSale === row.platformQuantity;
            const sold = soldHere.has(row.externalListingId);
            const tickable = !agreed && item.settable && !listsHeld(row) && !sold;
            return (
              <tr key={row.externalListingId}>
                <td className="check-col">
                  {tickable && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.name}`}
                      checked={selected.has(row.externalListingId)}
                      disabled={running}
                      onChange={(event) => toggle(row.externalListingId, event.target.checked)}
                    />
                  )}
                </td>
                <td>
                  <Link to="/items/$id" params={{ id: item.inventoryItemId }}>
                    <span className="cell-title">{item.name}</span>
                  </Link>
                  <span className="cell-sub">
                    TCGPlayer: {row.title}
                    {row.setName ? ` · ${row.setName}` : ''}
                    {row.collectorNumber ? ` · #${row.collectorNumber}` : ''} ·{' '}
                    <code>{row.externalListingId}</code>
                  </span>
                  <SkuLine sku={row} />
                  {row.likelySold && !agreed && (
                    <span className="cell-sub">
                      <span className="chip severity-warning">Probably sold</span>
                    </span>
                  )}
                  {!agreed && sold && (
                    <span className="cell-sub severity-warning">
                      Sold elsewhere — lower it on TCGPlayer, above. Setting the hub to TCGPlayer
                      would put the sold copy back.
                    </span>
                  )}
                  {!agreed && !sold && listsHeld(row) && (
                    <span className="cell-sub severity-warning">
                      TCGPlayer is still listing what you hold back — lower it there. If you really
                      have more, setting it here raises on hand to {row.platformQuantity + held}.
                    </span>
                  )}
                  {!agreed && !item.settable && (
                    <span className="cell-sub severity-warning">
                      TCGPlayer has a fixed share or cap for this item — change it on the item page.
                    </span>
                  )}
                  {item.alsoOn.length > 0 && (
                    <span className="cell-sub severity-warning">
                      Also on {item.alsoOn.join(', ')} — that listing changes too.
                    </span>
                  )}
                </td>
                <td className="num">{row.platformQuantity}</td>
                <td className="num">
                  {forSale}
                  {held > 0 && (
                    <span className="cell-sub">
                      {forSale + held} on hand, {held} held
                    </span>
                  )}
                </td>
                <td>
                  {agreed ? (
                    <span className="outcome-ok">Updated</span>
                  ) : !item.settable || sold ? null : (
                    <button
                      type="button"
                      className="ghost"
                      disabled={running}
                      onClick={() => void apply([row])}
                    >
                      Set hub to {row.platformQuantity}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="inline-form link-bar">
        {running ? (
          <span>
            Updating {progress.done} of {progress.total}…
          </span>
        ) : armed ? (
          <>
            <span>
              Set {queue.length} hub count{queue.length === 1 ? '' : 's'} to TCGPlayer&apos;s?
              {reachesOthers > 0 && (
                <>
                  {' '}
                  <strong>
                    {reachesOthers} {reachesOthers === 1 ? 'is' : 'are'} also on another channel,
                    which will be updated too.
                  </strong>
                </>
              )}
            </span>
            <button type="button" onClick={() => void apply(queue)}>
              Set {queue.length}
            </button>
            <button type="button" className="ghost" onClick={() => setArmed(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={queue.length === 0} onClick={() => setArmed(true)}>
              Set selected to TCGPlayer ({queue.length})
            </button>
            {queue.length > 0 && (
              <button type="button" className="ghost" onClick={() => setSelected(new Set())}>
                Clear selection
              </button>
            )}
          </>
        )}
      </div>
    </details>
  );
}

function describeCandidate(candidate: CompareCandidate): string {
  const number = candidate.collectorNumber && `#${candidate.collectorNumber}`;
  const where = [candidate.setName, candidate.game, number].filter(Boolean).join(' · ');
  const evidence = candidate.evidence === 'name-and-set' ? 'same name and set' : 'same name only';
  const held =
    candidate.kind === 'inventory'
      ? `${candidate.forSale ?? 0} for sale`
      : 'not held yet — linking adds it at 0';
  return [where, evidence, held].filter(Boolean).join(' · ');
}

/** Whether a candidate can be linked at all from this row. */
function linkable(row: CompareRow, candidate: CompareCandidate): boolean {
  if (candidate.alreadyLinkedTo) return false;
  if (candidate.kind === 'inventory') return candidate.inventoryItemId !== undefined;
  return candidate.attribution !== undefined && row.condition !== undefined;
}

/**
 * Whether the box at the top of a table may tick a row. A match on the name
 * alone can be another set's printing, so it is ticked by hand or not at all.
 * A row the operator picked a product for has had that look already.
 */
function bulkTickable(row: CompareRow): boolean {
  return row.status !== 'proposed' || row.candidates[0]?.evidence === 'name-and-set';
}

/** Confirmation re-verifies each product with its source; batches keep each request short. */
const CONFIRM_BATCH = 25;

/**
 * Tick the rows to link, then link them in one go.
 *
 * One selection spans both tables. A row with one match is ticked as-is; a row
 * with several needs its product chosen first, and ticking one before choosing
 * does nothing — picking for the operator is exactly what a tie must not do.
 * Nothing is linked until the confirmation is clicked, and the run reports each
 * refusal by name while the rest still land.
 */
function LinkPicker({
  channelId,
  proposed,
  ambiguous,
  linkedNow,
  onLinked,
}: {
  channelId: string;
  proposed: CompareRow[];
  ambiguous: CompareRow[];
  linkedNow: Record<string, string>;
  onLinked: (externalListingId: string, label: string) => void;
}) {
  const linkItem = useLinkItem(channelId);
  const confirm = useConfirmMatches(channelId);

  // Listing id → chosen candidate index. Present means ticked.
  const [selected, setSelected] = useState<Record<string, number>>({});
  // For ambiguous rows: the candidate picked, whether or not the row is ticked.
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [armed, setArmed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<string[]>([]);

  const open = (row: CompareRow) => !linkedNow[row.externalListingId];

  /** The candidate a row would link to if ticked, or undefined if none can be. */
  const choiceFor = (row: CompareRow): number | undefined => {
    const index = row.status === 'proposed' ? 0 : picked[row.externalListingId];
    if (index === undefined) return undefined;
    const candidate = row.candidates[index];
    return candidate && linkable(row, candidate) ? index : undefined;
  };

  const selectable = (rows: CompareRow[]) =>
    rows.filter((row) => open(row) && choiceFor(row) !== undefined);

  const toggle = (row: CompareRow, on: boolean) => {
    const choice = choiceFor(row);
    setSelected((prev) => {
      const next = { ...prev };
      if (on && choice !== undefined) next[row.externalListingId] = choice;
      else delete next[row.externalListingId];
      return next;
    });
    setArmed(false);
  };

  const setAll = (rows: CompareRow[], on: boolean) => {
    setSelected((prev) => {
      const next = { ...prev };
      // Unticking clears the lot; ticking passes over the weaker matches.
      for (const row of on ? selectable(rows).filter(bulkTickable) : selectable(rows)) {
        if (on) next[row.externalListingId] = choiceFor(row)!;
        else delete next[row.externalListingId];
      }
      return next;
    });
    setArmed(false);
  };

  const pick = (row: CompareRow, index: number) => {
    setPicked((prev) => ({ ...prev, [row.externalListingId]: index }));
    // Picking a product is the decision; tick the row with it.
    setSelected((prev) => ({ ...prev, [row.externalListingId]: index }));
    setArmed(false);
  };

  const rowsById = new Map([...proposed, ...ambiguous].map((r) => [r.externalListingId, r]));
  const queue = Object.entries(selected)
    .map(([id, index]) => ({ row: rowsById.get(id)!, index }))
    .filter(({ row }) => row && open(row));

  const run = async () => {
    setArmed(false);
    setFailures([]);
    const failed: string[] = [];
    let done = 0;
    setProgress({ done, total: queue.length });

    const priceOf = (row: CompareRow) =>
      row.platformPrice !== undefined ? { price: row.platformPrice } : {};
    const finish = (row: CompareRow, label: string) => {
      onLinked(row.externalListingId, label);
      setSelected((prev) => {
        const next = { ...prev };
        delete next[row.externalListingId];
        return next;
      });
    };

    // Held items link by id, one request each.
    for (const { row, index } of queue) {
      const candidate = row.candidates[index]!;
      if (candidate.kind !== 'inventory') continue;
      try {
        await linkItem.mutateAsync({
          externalListingId: row.externalListingId,
          inventoryItemId: candidate.inventoryItemId!,
          ...priceOf(row),
        });
        finish(row, candidate.name);
      } catch (error) {
        failed.push(`${row.title}: ${(error as Error).message}`);
      }
      setProgress({ done: ++done, total: queue.length });
    }

    // Catalogue products go through confirmation, in batches.
    const catalog = queue.filter(({ row, index }) => row.candidates[index]!.kind === 'catalog');
    for (let i = 0; i < catalog.length; i += CONFIRM_BATCH) {
      const batch = catalog.slice(i, i + CONFIRM_BATCH);
      try {
        const result = await confirm.mutateAsync({
          links: batch.map(({ row, index }) => {
            const candidate = row.candidates[index]!;
            return {
              externalListingId: row.externalListingId,
              sourceKey: candidate.attribution!.sourceKey,
              sourceId: candidate.attribution!.sourceId,
              condition: row.condition!,
              ...(row.printing ? { printing: row.printing } : {}),
              ...(row.language ? { language: row.language } : {}),
              ...priceOf(row),
            };
          }),
        });
        const refused = new Map(result.problems.map((p) => [p.externalListingId, p.message]));
        for (const { row, index } of batch) {
          const problem = refused.get(row.externalListingId);
          if (problem) failed.push(`${row.title}: ${problem}`);
          else finish(row, row.candidates[index]!.name);
        }
      } catch (error) {
        for (const { row } of batch) failed.push(`${row.title}: ${(error as Error).message}`);
      }
      done += batch.length;
      setProgress({ done, total: queue.length });
    }

    setFailures(failed);
    setProgress(null);
  };

  const running = progress !== null;

  return (
    <>
      {failures.length > 0 && (
        <details open>
          <summary className="error">{failures.length} not linked — the rest were</summary>
          <ul className="error">
            {failures.map((failure) => (
              <li key={failure}>{failure}</li>
            ))}
          </ul>
        </details>
      )}

      {proposed.length > 0 && (
        <details open>
          <summary>
            {proposed.length} listing{proposed.length === 1 ? '' : 's'} with one exact match in the
            hub
          </summary>
          <PickTable
            rows={proposed}
            linkedNow={linkedNow}
            selected={selected}
            picked={picked}
            selectable={selectable(proposed)}
            disabled={running}
            onToggle={toggle}
            onAll={(on) => setAll(proposed, on)}
            onPick={pick}
          />
        </details>
      )}

      {ambiguous.length > 0 && (
        <details open>
          <summary>
            {ambiguous.length} listing{ambiguous.length === 1 ? '' : 's'} matching more than one
            product — pick the right one
          </summary>
          <PickTable
            rows={ambiguous}
            linkedNow={linkedNow}
            selected={selected}
            picked={picked}
            selectable={selectable(ambiguous)}
            disabled={running}
            onToggle={toggle}
            onAll={(on) => setAll(ambiguous, on)}
            onPick={pick}
          />
        </details>
      )}

      <div className="inline-form link-bar">
        {running ? (
          <span>
            Linking {progress.done} of {progress.total}…
          </span>
        ) : armed ? (
          <>
            <span>
              Link {queue.length} listing{queue.length === 1 ? '' : 's'} to the products shown? No
              stock is added.
            </span>
            <button type="button" onClick={() => void run()}>
              Link {queue.length}
            </button>
            <button type="button" className="ghost" onClick={() => setArmed(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={queue.length === 0} onClick={() => setArmed(true)}>
              Link selected ({queue.length})
            </button>
            {queue.length > 0 && (
              <button type="button" className="ghost" onClick={() => setSelected({})}>
                Clear selection
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}

function PickTable({
  rows,
  linkedNow,
  selected,
  picked,
  selectable,
  disabled,
  onToggle,
  onAll,
  onPick,
}: {
  rows: CompareRow[];
  linkedNow: Record<string, string>;
  selected: Record<string, number>;
  picked: Record<string, number>;
  selectable: CompareRow[];
  disabled: boolean;
  onToggle: (row: CompareRow, on: boolean) => void;
  onAll: (on: boolean) => void;
  onPick: (row: CompareRow, index: number) => void;
}) {
  const ticked = selectable.filter((row) => selected[row.externalListingId] !== undefined).length;
  const bulk = selectable.filter(bulkTickable);
  const all = bulk.length > 0 && bulk.every((row) => selected[row.externalListingId] !== undefined);
  const byHand = selectable.length - bulk.length;

  return (
    <table className="compact compare-table">
      <thead>
        <tr>
          <th className="check-col">
            <input
              type="checkbox"
              aria-label="Select all in this table"
              title={
                byHand > 0
                  ? `Leaves out ${byHand} matched on name only; tick those one at a time.`
                  : undefined
              }
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = ticked > 0 && !all;
              }}
              disabled={disabled || (bulk.length === 0 && ticked === 0)}
              onChange={(event) => onAll(event.target.checked)}
            />
          </th>
          <th>TCGPlayer product</th>
          <th className="num">Qty</th>
          <th>In the hub</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const id = row.externalListingId;
          const done = linkedNow[id];
          const canTick = selectable.includes(row);
          const ambiguous = row.status === 'ambiguous';

          return (
            <tr key={id}>
              <td className="check-col">
                {!done && (
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.title}`}
                    checked={selected[id] !== undefined}
                    disabled={disabled || !canTick}
                    title={
                      canTick
                        ? undefined
                        : ambiguous
                          ? 'Pick a product first'
                          : 'This item already drives another listing'
                    }
                    onChange={(event) => onToggle(row, event.target.checked)}
                  />
                )}
              </td>
              <td>
                <ListingCell row={row} />
              </td>
              <td className="num">{row.platformQuantity}</td>
              <td>
                {done ? (
                  <span className="outcome-ok">Linked to {done}</span>
                ) : (
                  row.candidates.map((candidate, index) => (
                    <div key={`${candidate.catalogItemId}-${candidate.inventoryItemId ?? ''}`}>
                      {ambiguous ? (
                        <label className="inline-check">
                          <input
                            type="radio"
                            name={`pick-${id}`}
                            checked={picked[id] === index}
                            disabled={disabled || !linkable(row, candidate)}
                            onChange={() => onPick(row, index)}
                          />
                          <span className="cell-title">{candidate.name}</span>
                        </label>
                      ) : (
                        <span className="cell-title">{candidate.name}</span>
                      )}
                      <span className="cell-sub">{describeCandidate(candidate)}</span>
                      {/* A held match is this exact SKU; linking an unheld one creates it. */}
                      <SkuLine sku={row} />
                      {candidate.alreadyLinkedTo && (
                        <span className="cell-sub severity-warning">
                          Already linked to listing <code>{candidate.alreadyLinkedTo}</code> — one
                          item can drive one TCGPlayer listing.
                        </span>
                      )}
                    </div>
                  ))
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
