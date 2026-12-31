import { useEffect, useRef, useState, type ReactNode } from 'react';
import { pageOfRules, RULES_PER_PAGE } from '../rulePages';
import { PageBox } from './PageBox';

/**
 * A list of rules, a page at a time, with a filter once it is long.
 *
 * Only what is shown changes: the caller keeps the whole list, so saving is
 * unaffected by the page or the filter.
 */
export function RuleTable<T>({
  rows,
  textOf,
  keyOf,
  cells,
  onRemove,
}: {
  rows: readonly T[];
  /** What the filter searches. */
  textOf: (row: T) => string;
  keyOf: (row: T) => string;
  cells: (row: T) => ReactNode;
  onRemove: (row: T) => void;
}) {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);

  // A rule just added goes on the end, so show the end: otherwise adding one to
  // a long list looks as though nothing happened.
  const count = useRef(rows.length);
  useEffect(() => {
    if (rows.length > count.current) {
      setFilter('');
      setPage(Number.MAX_SAFE_INTEGER);
    }
    count.current = rows.length;
  }, [rows.length]);

  if (rows.length === 0) return null;

  const view = pageOfRules(rows, textOf, filter, page);

  return (
    <>
      {(rows.length > RULES_PER_PAGE || filter !== '') && (
        <div className="inline-form">
          <input
            type="search"
            value={filter}
            placeholder="Filter rules…"
            aria-label="Filter rules"
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(1);
            }}
          />
          <span className="muted">
            {view.matched === rows.length
              ? `${rows.length} rules`
              : `${view.matched} of ${rows.length} rules`}
          </span>
        </div>
      )}
      <table className="compact rules">
        <tbody>
          {view.shown.map((row) => (
            <tr key={keyOf(row)}>
              {cells(row)}
              <td className="rule-remove">
                <button type="button" className="ghost" onClick={() => onRemove(row)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {view.pageCount > 1 && (
        <nav className="pager" aria-label="Rule pages">
          <button type="button" disabled={view.page <= 1} onClick={() => setPage(view.page - 1)}>
            Previous
          </button>
          <PageBox page={view.page} pageCount={view.pageCount} onGo={setPage} />
          <button
            type="button"
            disabled={view.page >= view.pageCount}
            onClick={() => setPage(view.page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </>
  );
}
