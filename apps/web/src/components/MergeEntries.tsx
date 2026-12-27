import { useState } from 'react';
import { useMergeEntries, type InventoryRow } from '../api/inventory';

/**
 * Two ticked rows that are really one card.
 *
 * The operator picks which to keep; the other's history moves to it and the
 * row goes. Nothing is matched or guessed, and no quantity moves, so the row
 * being removed has to be empty and on no channel.
 */
export function MergeEntries({
  rows,
  onMerged,
}: {
  rows: [InventoryRow, InventoryRow];
  onMerged: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [keepId, setKeepId] = useState<string | null>(null);
  const merge = useMergeEntries();

  // The row on a channel is the one whose listing should survive.
  const listed = rows.find((row) => row.allocations.length > 0);
  const keep = rows.find((row) => row.inventoryItemId === keepId) ?? listed ?? rows[0];
  const remove = rows.find((row) => row !== keep)!;
  const finishDiffers = keep.printing !== remove.printing;

  if (!open) {
    return (
      <div className="staged-bar">
        <span>The same card twice?</span>
        <button type="button" onClick={() => setOpen(true)}>
          Merge these two…
        </button>
      </div>
    );
  }

  return (
    <div className="merge-entries">
      <p>
        <strong>Which one do you want to keep?</strong> The other is removed, and its stock history
        moves to the one you keep.
      </p>
      <table className="compact">
        <tbody>
          {rows.map((row) => (
            <tr key={row.inventoryItemId}>
              <td>
                <input
                  type="radio"
                  name="keep-entry"
                  checked={row === keep}
                  onChange={() => {
                    setKeepId(row.inventoryItemId);
                    merge.reset();
                  }}
                  aria-label={`Keep ${row.name}, ${row.setName ?? 'no set'}`}
                />
              </td>
              <td>
                <span className="cell-title">{row.name}</span>
                <span className="cell-sub">
                  {[row.setName, row.condition, row.printing, row.language]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </td>
              <td>{row.quantityOnHand} on hand</td>
              <td>{row.allocations.length === 0 ? 'Not listed' : 'On a channel'}</td>
              <td>{row === keep ? <strong>Keep</strong> : <span>Remove</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {finishDiffers && (
        <p className="field-hint">
          These are recorded with different finishes ({keep.printing} and {remove.printing}). Merge
          them only if they are the same physical card. The one you keep stays {keep.printing}.
        </p>
      )}
      <div className="merge-actions">
        <button
          type="button"
          disabled={merge.isPending}
          onClick={() => {
            // A promise, not mutate's callback: the refetch removes one of the
            // two rows and unmounts this panel before a callback would run.
            merge
              .mutateAsync({ keepId: keep.inventoryItemId, duplicateId: remove.inventoryItemId })
              .then(
                () => onMerged(`Merged into “${keep.name}”.`),
                () => undefined, // Shown below, from merge.error.
              );
          }}
        >
          {merge.isPending ? 'Merging…' : 'Merge'}
        </button>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setOpen(false);
            merge.reset();
          }}
        >
          Cancel
        </button>
        <span className="muted">This cannot be undone.</span>
      </div>
      {merge.isError && <p className="error">{(merge.error as Error).message}</p>}
    </div>
  );
}
