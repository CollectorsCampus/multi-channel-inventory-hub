import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { formatPrice, useSetLedgerQuantity } from '../api/inventory';
import {
  useCompareExport,
  useConfirmMatches,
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
  const [report, setReport] = useState<ComparisonReport | null>(null);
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
          disabled={compare.isPending}
        >
          {compare.isPending ? 'Comparing…' : 'Compare export'}
        </button>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            compare.mutate(
              { file, scope },
              {
                onSuccess: (data) => {
                  setReport(data);
                  setLinkedNow({});
                  setAdopted({});
                },
              },
            );
          }}
        />
      </div>

      {compare.isError && <p className="error">{(compare.error as Error).message}</p>}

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
        item{summary.hubOnly === 1 ? '' : 's'} in stock here {summary.hubOnly === 1 ? 'is' : 'are'}{' '}
        not in the file.
      </p>

      {differing.length > 0 && (
        <details open>
          <summary>
            {differing.length} linked listing{differing.length === 1 ? '' : 's'} where TCGPlayer and
            the hub disagree
          </summary>
          <p className="field-hint">
            Setting the hub&apos;s count records a stock correction. If the item is also pooled on
            another channel (Shopify), that channel is updated to match — which is usually the
            point, but check the figure first.
          </p>
          <table className="compact">
            <thead>
              <tr>
                <th>Product</th>
                <th className="num">TCGPlayer</th>
                <th className="num">Hub on hand</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {differing.map((row) => (
                <DifferenceRow
                  key={row.externalListingId}
                  row={row}
                  adopted={row.item ? adopted[row.item.inventoryItemId] : undefined}
                  onAdopted={onAdopted}
                />
              ))}
            </tbody>
          </table>
        </details>
      )}

      {proposed.length > 0 && (
        <details open>
          <summary>
            {proposed.length} listing{proposed.length === 1 ? '' : 's'} with one exact match in the
            hub
          </summary>
          <BulkLink
            channelId={channelId}
            rows={proposed}
            linkedNow={linkedNow}
            onLinked={onLinked}
          />
          <ProposalTable
            channelId={channelId}
            rows={proposed}
            linkedNow={linkedNow}
            onLinked={onLinked}
          />
        </details>
      )}

      {ambiguous.length > 0 && (
        <details open>
          <summary>
            {ambiguous.length} listing{ambiguous.length === 1 ? '' : 's'} matching more than one
            product — pick the right one
          </summary>
          <ProposalTable
            channelId={channelId}
            rows={ambiguous}
            linkedNow={linkedNow}
            onLinked={onLinked}
          />
        </details>
      )}

      {unmatched.length > 0 && (
        <details>
          <summary>
            {unmatched.length} listing{unmatched.length === 1 ? '' : 's'} the hub does not know
          </summary>
          <p className="field-hint">
            No item or catalogue product has this exact name. Take the item in on the Intake screen
            (or ingest its set on Catalog), then compare again.
          </p>
          <table className="compact">
            <thead>
              <tr>
                <th>TCGPlayer product</th>
                <th>Product line</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
              </tr>
            </thead>
            <tbody>
              {unmatched.map((row) => (
                <tr key={row.externalListingId}>
                  <td>
                    <ListingCell row={row} />
                  </td>
                  <td>{row.productLine ?? '—'}</td>
                  <td className="num">{row.platformQuantity}</td>
                  <td className="num">{formatPrice(row.platformPrice ?? null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {report.hubOnly.length > 0 && (
        <details>
          <summary>
            {report.hubOnly.length} item{report.hubOnly.length === 1 ? '' : 's'} in stock here but
            not in this export
          </summary>
          <table className="compact">
            <thead>
              <tr>
                <th>Item</th>
                <th>Game</th>
                <th className="num">On hand</th>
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
                  </td>
                  <td>{item.game ?? '—'}</td>
                  <td className="num">{item.onHand}</td>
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
          <table className="compact">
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

function ListingCell({ row }: { row: CompareRow }) {
  return (
    <>
      <span className="cell-title">{row.title}</span>
      <span className="cell-sub">
        {[row.setName, row.productLine].filter(Boolean).join(' · ')} ·{' '}
        <code>{row.externalListingId}</code>
      </span>
    </>
  );
}

function DifferenceRow({
  row,
  adopted,
  onAdopted,
}: {
  row: CompareRow;
  adopted: number | undefined;
  onAdopted: (inventoryItemId: string, quantity: number) => void;
}) {
  const setQuantity = useSetLedgerQuantity();
  const item = row.item!;
  const onHand = adopted ?? item.onHand;

  return (
    <tr>
      <td>
        <Link to="/items/$id" params={{ id: item.inventoryItemId }}>
          <span className="cell-title">{item.name}</span>
        </Link>
        <span className="cell-sub">
          TCGPlayer: {row.title} · <code>{row.externalListingId}</code>
        </span>
      </td>
      <td className="num">{row.platformQuantity}</td>
      <td className="num">{onHand}</td>
      <td>
        {onHand === row.platformQuantity ? (
          <span className="outcome-ok">Updated</span>
        ) : (
          <button
            type="button"
            className="ghost"
            disabled={setQuantity.isPending}
            onClick={() =>
              setQuantity.mutate(
                {
                  id: item.inventoryItemId,
                  quantityOnHand: row.platformQuantity,
                  note: `Counted from TCGPlayer export, listing ${row.externalListingId}`,
                },
                { onSuccess: () => onAdopted(item.inventoryItemId, row.platformQuantity) },
              )
            }
          >
            Set hub to {row.platformQuantity}
          </button>
        )}
        {setQuantity.isError && <p className="error">{(setQuantity.error as Error).message}</p>}
      </td>
    </tr>
  );
}

function ProposalTable({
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
  return (
    <table className="compact">
      <thead>
        <tr>
          <th>TCGPlayer product</th>
          <th className="num">Qty</th>
          <th>In the hub</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.externalListingId}>
            <td>
              <ListingCell row={row} />
            </td>
            <td className="num">{row.platformQuantity}</td>
            <td colSpan={2}>
              {linkedNow[row.externalListingId] ? (
                <span className="outcome-ok">Linked to {linkedNow[row.externalListingId]}</span>
              ) : (
                row.candidates.map((candidate) => (
                  <CandidateLine
                    key={`${candidate.catalogItemId}-${candidate.inventoryItemId ?? ''}`}
                    channelId={channelId}
                    row={row}
                    candidate={candidate}
                    onLinked={onLinked}
                  />
                ))
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function describeCandidate(candidate: CompareCandidate): string {
  const where = [candidate.setName, candidate.game].filter(Boolean).join(' · ');
  const evidence = candidate.evidence === 'name-and-set' ? 'same name and set' : 'same name only';
  const held =
    candidate.kind === 'inventory'
      ? `${candidate.onHand ?? 0} on hand`
      : 'not held yet — linking adds it at 0';
  return [where, evidence, held].filter(Boolean).join(' · ');
}

function CandidateLine({
  channelId,
  row,
  candidate,
  onLinked,
}: {
  channelId: string;
  row: CompareRow;
  candidate: CompareCandidate;
  onLinked: (externalListingId: string, label: string) => void;
}) {
  const link = useLinkOne(channelId);

  return (
    <div className="inline-form" style={{ justifyContent: 'space-between' }}>
      <span>
        <span className="cell-title">{candidate.name}</span>
        <span className="cell-sub">{describeCandidate(candidate)}</span>
        {candidate.alreadyLinkedTo && (
          <span className="cell-sub severity-warning">
            Already linked to listing <code>{candidate.alreadyLinkedTo}</code> — one item can drive
            one TCGPlayer listing.
          </span>
        )}
      </span>
      {!candidate.alreadyLinkedTo && (
        <button
          type="button"
          className="ghost"
          disabled={link.isPending}
          onClick={() =>
            link.mutate(
              { row, candidate },
              { onSuccess: () => onLinked(row.externalListingId, candidate.name) },
            )
          }
        >
          {link.isPending ? 'Linking…' : 'Link'}
        </button>
      )}
      {link.isError && <p className="error">{(link.error as Error).message}</p>}
    </div>
  );
}

/**
 * Link one row to one candidate, through whichever path fits it.
 *
 * A held item links by its id. A catalogue product the hub does not hold yet
 * goes through `confirm`, which re-verifies the product with its source and
 * creates the SKU the row describes — at zero stock, since linking credits none.
 * Either way the allocation takes TCGPlayer's current price, so the next price
 * download changes nothing until a price is deliberately changed here.
 */
function useLinkOne(channelId: string) {
  const linkItem = useLinkItem(channelId);
  const confirm = useConfirmMatches(channelId);

  const mutate = (
    { row, candidate }: { row: CompareRow; candidate: CompareCandidate },
    options: { onSuccess: () => void },
  ) => {
    const price = row.platformPrice !== undefined ? { price: row.platformPrice } : {};

    if (candidate.kind === 'inventory' && candidate.inventoryItemId) {
      linkItem.mutate(
        {
          externalListingId: row.externalListingId,
          inventoryItemId: candidate.inventoryItemId,
          ...price,
        },
        options,
      );
      return;
    }

    if (!candidate.attribution || !row.condition) return;
    confirm.mutate(
      {
        links: [
          {
            externalListingId: row.externalListingId,
            sourceKey: candidate.attribution.sourceKey,
            sourceId: candidate.attribution.sourceId,
            condition: row.condition,
            ...(row.printing ? { printing: row.printing } : {}),
            ...(row.language ? { language: row.language } : {}),
            ...price,
          },
        ],
      },
      {
        onSuccess: (result) => {
          // `confirm` reports a refused link as a problem, not an error.
          if (result.problems.length === 0) options.onSuccess();
        },
      },
    );
  };

  const problem = confirm.data?.problems[0]?.message;
  return {
    mutate,
    isPending: linkItem.isPending || confirm.isPending,
    isError: linkItem.isError || confirm.isError || problem !== undefined,
    error: (linkItem.error ??
      confirm.error ??
      (problem ? new Error(problem) : null)) as Error | null,
  };
}

/**
 * Link every single-candidate row whose name *and* set agree, in one go.
 *
 * Offered only for the strongest evidence this comparison has: TCGPlayer's own
 * catalogue name and set, character for character, against ours. A name-only
 * match or a tie is never bulk-linked — those wait for a person. Run one at a
 * time, so a refusal on one row leaves the rest standing and is reported.
 */
function BulkLink({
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
  const linkItem = useLinkItem(channelId);
  const confirm = useConfirmMatches(channelId);
  const [armed, setArmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);

  const eligible = rows.filter((row) => {
    const candidate = row.candidates[0];
    return (
      !linkedNow[row.externalListingId] &&
      row.candidates.length === 1 &&
      candidate !== undefined &&
      candidate.evidence === 'name-and-set' &&
      !candidate.alreadyLinkedTo
    );
  });

  if (eligible.length === 0 && failures.length === 0) return null;

  const run = async () => {
    setRunning(true);
    const failed: string[] = [];
    for (const row of eligible) {
      const candidate = row.candidates[0]!;
      const price = row.platformPrice !== undefined ? { price: row.platformPrice } : {};
      try {
        if (candidate.kind === 'inventory' && candidate.inventoryItemId) {
          await linkItem.mutateAsync({
            externalListingId: row.externalListingId,
            inventoryItemId: candidate.inventoryItemId,
            ...price,
          });
        } else if (candidate.attribution && row.condition) {
          const result = await confirm.mutateAsync({
            links: [
              {
                externalListingId: row.externalListingId,
                sourceKey: candidate.attribution.sourceKey,
                sourceId: candidate.attribution.sourceId,
                condition: row.condition,
                ...(row.printing ? { printing: row.printing } : {}),
                ...(row.language ? { language: row.language } : {}),
                ...price,
              },
            ],
          });
          if (result.problems.length > 0) throw new Error(result.problems[0]!.message);
        } else {
          continue;
        }
        onLinked(row.externalListingId, candidate.name);
      } catch (error) {
        failed.push(`${row.title}: ${(error as Error).message}`);
      }
    }
    setFailures(failed);
    setRunning(false);
    setArmed(false);
  };

  return (
    <div className="inline-form">
      {eligible.length > 0 &&
        (armed ? (
          <>
            <span>
              Link {eligible.length} listing{eligible.length === 1 ? '' : 's'} whose name and set
              both match exactly?
            </span>
            <button type="button" onClick={() => void run()} disabled={running}>
              {running ? 'Linking…' : `Link ${eligible.length}`}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setArmed(false)}
              disabled={running}
            >
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="ghost" onClick={() => setArmed(true)}>
            Link all {eligible.length} with the same name and set…
          </button>
        ))}
      {failures.length > 0 && (
        <ul className="error">
          {failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
