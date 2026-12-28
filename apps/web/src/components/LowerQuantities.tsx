import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useReductionFile, type ComparisonReport, type ReductionRow } from '../api/matching';
import { timeAgo } from '../timeAgo';
import { skuLabel } from '../skuLabel';

/** The server refuses an older export; said here before the click. */
const MAX_AGE_MS = 60 * 60_000;

/**
 * Listings holding more than should be sold, and the upload file that lowers
 * them. Rows that sales elsewhere account for start ticked; the rest may be
 * stock added on the platform and not counted here, so they do not.
 */
export function LowerQuantities({
  channelId,
  report,
}: {
  channelId: string;
  report: ComparisonReport;
}) {
  const make = useReductionFile(channelId);
  const rows = report.reductions;
  const [selected, setSelected] = useState(
    () => new Set(rows.filter((r) => r.suggested).map((r) => r.externalListingId)),
  );
  const [made, setMade] = useState<{ ids: Set<string>; cards: number } | null>(null);

  const usable = rows.filter((r) => !r.blocked && !made?.ids.has(r.externalListingId));
  const chosen = usable.filter((r) => selected.has(r.externalListingId));
  const cards = chosen.reduce((total, r) => total + r.by, 0);
  const stale = Date.now() - Date.parse(report.export.receivedAt) > MAX_AGE_MS;
  const all = usable.length > 0 && chosen.length === usable.length;

  const download = () => {
    const ids = chosen.map((r) => r.externalListingId);
    make.mutate(
      { exportId: report.export.id, listingIds: ids },
      {
        onSuccess: (csv) => {
          const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = `tcgplayer-lower-quantities-${new Date().toISOString().slice(0, 10)}.csv`;
          anchor.click();
          URL.revokeObjectURL(url);
          setMade({ ids: new Set(ids), cards });
        },
      },
    );
  };

  return (
    <details open>
      <summary>
        Lower TCGPlayer: {rows.length} listing{rows.length === 1 ? '' : 's'} above what you have for
        sale
      </summary>
      <p className="field-hint">
        Ticked rows were sold elsewhere. An unticked one may be stock you added on TCGPlayer and
        have not counted here: check before lowering it. Import any new pull sheet first.
      </p>

      {stale && (
        <p className="notice">
          This export arrived <strong>{timeAgo(report.export.receivedAt)}</strong>. Download a new
          one from TCGPlayer and compare it: a file is only made from an export under an hour old.
        </p>
      )}

      <table className="compact compare-table">
        <thead>
          <tr>
            <th className="check-col">
              <input
                type="checkbox"
                aria-label="Select every listing to lower"
                checked={all}
                disabled={usable.length === 0}
                onChange={(event) =>
                  setSelected(
                    new Set(event.target.checked ? usable.map((r) => r.externalListingId) : []),
                  )
                }
              />
            </th>
            <th>Card</th>
            <th className="num">On TCGPlayer</th>
            <th className="num">Should be</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const id = row.externalListingId;
            const included = made?.ids.has(id) ?? false;
            return (
              <tr key={id}>
                <td className="check-col">
                  {!row.blocked && !included && (
                    <input
                      type="checkbox"
                      aria-label={`Lower ${row.name}`}
                      checked={selected.has(id)}
                      onChange={(event) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (event.target.checked) next.add(id);
                          else next.delete(id);
                          return next;
                        })
                      }
                    />
                  )}
                </td>
                <td>
                  <Link to="/items/$id" params={{ id: row.inventoryItemId }}>
                    <span className="cell-title">{row.name}</span>
                  </Link>
                  <span className="cell-sub">
                    {[row.setName, skuLabel(row)].filter(Boolean).join(' · ')}
                  </span>
                </td>
                <td className="num">{row.platformQuantity}</td>
                <td className="num">{row.target}</td>
                <td>{included ? 'In your file' : <Reason row={row} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="inline-form link-bar">
        <button
          type="button"
          disabled={chosen.length === 0 || stale || make.isPending}
          onClick={download}
        >
          {make.isPending
            ? 'Making the file…'
            : `Download upload file (${chosen.length} listing${chosen.length === 1 ? '' : 's'}, ${cards} card${cards === 1 ? '' : 's'})`}
        </button>
      </div>

      {make.isError && <p className="error">{make.error.message}</p>}

      {made && (
        <p className="notice">
          In TCGPlayer, use <strong>Import To Staged</strong>, check that the{' '}
          <strong>+/- Qty.</strong> column takes off {made.cards} in all, save, then{' '}
          <strong>Move to Live</strong>.{' '}
          <strong>Upload this file once: a second upload takes the cards off again.</strong>
        </p>
      )}
    </details>
  );
}

function Reason({ row }: { row: ReductionRow }) {
  if (row.blocked) return <span className="severity-warning">{row.blocked}</span>;
  return (
    <>
      {row.soldElsewhere > 0 ? (
        <span>
          {row.soldElsewhere} sold elsewhere
          {row.lastSoldAt ? `, ${timeAgo(row.lastSoldAt)}` : ''}
        </span>
      ) : (
        <span className="severity-warning">No sale recorded here</span>
      )}
      {row.soldElsewhere > 0 && row.soldElsewhere < row.by && (
        <span className="cell-sub severity-warning">
          That explains only {row.soldElsewhere} of {row.by}.
        </span>
      )}
      {row.awaitingPickup > 0 && (
        <span className="cell-sub">{row.awaitingPickup} held for a pickup order</span>
      )}
    </>
  );
}
