import { useEffect, useState } from 'react';

/**
 * "Page [3] of 172": type a number and press Enter, or click away. A number past
 * either end goes to that end; anything else puts the current page back.
 */
export function PageBox({
  page,
  pageCount,
  onGo,
}: {
  page: number;
  pageCount: number;
  onGo: (page: number) => void;
}) {
  const [draft, setDraft] = useState(String(page));
  useEffect(() => setDraft(String(page)), [page]);

  const go = () => {
    const wanted = Number(draft.trim() || Number.NaN);
    if (!Number.isInteger(wanted)) {
      setDraft(String(page));
      return;
    }
    const next = Math.min(Math.max(wanted, 1), pageCount);
    setDraft(String(next));
    if (next !== page) onGo(next);
  };

  return (
    <form
      className="page-box muted"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <label>
        Page{' '}
        <input
          inputMode="numeric"
          value={draft}
          size={Math.max(String(pageCount).length, 2)}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={go}
          aria-label="Page number"
        />
      </label>{' '}
      of {pageCount}
    </form>
  );
}
