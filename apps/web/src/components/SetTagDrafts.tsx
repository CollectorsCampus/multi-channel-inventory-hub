import { useState } from 'react';
import { useDraftSetTags, type SetTagDraft } from '../api/listings';
import type { TagRule } from '../api/channels';

const SOURCE_LABELS: Record<SetTagDraft['source'], string> = {
  listings: 'on your listings',
  store: 'store tag',
  new: 'new tag',
  choose: 'pick one',
};

/**
 * A reviewable list of `set` tag rules for the sets that have none.
 *
 * Adding only puts them in the editor's list; the channel's Save is what keeps
 * them.
 */
export function SetTagDrafts({
  channelId,
  rules,
  onAdd,
}: {
  channelId: string;
  rules: readonly TagRule[];
  onAdd: (rules: TagRule[]) => void;
}) {
  const draft = useDraftSetTags(channelId);
  const [rows, setRows] = useState<SetTagDraft[] | null>(null);
  const [added, setAdded] = useState(0);

  const covered = new Set(rules.filter((r) => r.match === 'set').map((r) => r.value));
  const open = (rows ?? []).filter((row) => !covered.has(row.setName));
  const chosen = open.filter((row) => row.include && row.tag.trim() !== '');

  const change = (target: SetTagDraft, patch: Partial<SetTagDraft>) =>
    setRows((current) => (current ?? []).map((r) => (r === target ? { ...r, ...patch } : r)));

  return (
    <>
      <div className="inline-form">
        <button
          type="button"
          className="ghost"
          disabled={draft.isPending}
          onClick={() => {
            setAdded(0);
            draft.mutate(undefined, { onSuccess: setRows });
          }}
        >
          {draft.isPending ? 'Reading the store…' : 'Draft rules for sets without one'}
        </button>
        <span className="muted">
          {added > 0
            ? `${added} rule${added === 1 ? '' : 's'} added above. Save to keep them.`
            : rows !== null && open.length === 0
              ? 'Every set you hold has a rule.'
              : null}
        </span>
      </div>

      {draft.isError && <p className="error">{(draft.error as Error).message}</p>}

      {open.length > 0 && (
        <>
          <p className="field-hint">
            Check each tag before adding. A <em>new tag</em> is not on the store yet, so nothing
            collects it until a collection does.
          </p>
          <table className="compact">
            <tbody>
              {open.map((row) => (
                <tr key={rows!.indexOf(row)}>
                  <td>
                    <input
                      type="checkbox"
                      checked={row.include}
                      aria-label={`Include ${row.setName}`}
                      onChange={(event) => change(row, { include: event.target.checked })}
                    />
                  </td>
                  <td>
                    <span className="cell-title">{row.setName}</span>
                    <span className="cell-sub">
                      {row.game ?? 'No game'} · {row.items} held
                    </span>
                  </td>
                  <td>
                    <input
                      list={row.options ? `draft-${channelId}-${row.setName}` : `tags-${channelId}`}
                      value={row.tag}
                      size={40}
                      aria-label={`Tag for ${row.setName}`}
                      onChange={(event) => change(row, { tag: event.target.value })}
                    />
                    {row.options && (
                      <datalist id={`draft-${channelId}-${row.setName}`}>
                        {row.options.map((option) => (
                          <option key={option} value={option} />
                        ))}
                      </datalist>
                    )}
                  </td>
                  <td className="muted">{SOURCE_LABELS[row.source]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="inline-form">
            <button
              type="button"
              disabled={chosen.length === 0}
              onClick={() => {
                onAdd(
                  chosen.map((row) => ({ match: 'set', value: row.setName, tag: row.tag.trim() })),
                );
                setAdded(chosen.length);
                setRows(null);
              }}
            >
              Add {chosen.length} rule{chosen.length === 1 ? '' : 's'}
            </button>
            <button type="button" className="ghost" onClick={() => setRows(null)}>
              Cancel
            </button>
          </div>
        </>
      )}
    </>
  );
}
