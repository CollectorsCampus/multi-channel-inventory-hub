import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useChannels } from '../api/channels';
import { formatPrice } from '../api/inventory';
import { useScanUnlinked } from '../api/matching';
import { filterUnlinked, type StatusFilter } from '../unlinkedFilter';

const PAGE_SIZE = 50;

/**
 * Everything a channel is selling that the hub knows nothing about.
 *
 * `/match` answers "what could these be?" one set at a time. This is the
 * question underneath it — "what is on the storefront that nothing here points
 * at?" — for the whole channel at once, because a list to look at is the point,
 * not a queue small enough to review.
 *
 * Reads only. Linking a row sends the operator to the match screen's manual
 * link with the listing already filled in, so every guard that screen has still
 * applies and nothing is accepted from here.
 */
export function UnlinkedPage() {
  const channels = useChannels();
  const scan = useScanUnlinked();

  const [channelId, setChannelId] = useState('');
  const [text, setText] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [hubCodeOnly, setHubCodeOnly] = useState(false);
  const [page, setPage] = useState(1);

  // Only channels that can say what they are already selling; a file-based one
  // is compared through its export instead.
  const scannable = (channels.data ?? []).filter((c) =>
    c.capabilities.includes('listing.enumerate'),
  );

  // Scans once when the channel first resolves, so the page shows an answer
  // rather than a button. After that it is manual: a scan spends the channel's
  // rate limit, and re-running it on every channel switch would be a surprise.
  useEffect(() => {
    if (!channelId && scannable[0]) {
      setChannelId(scannable[0].id);
      scan.mutate(scannable[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, scannable.length]);

  const report = scan.data;
  const shown = useMemo(
    () => (report ? filterUnlinked(report.unlinked, { text, status, hubCodeOnly }) : []),
    [report, text, status, hubCodeOnly],
  );

  const pageCount = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const hubCodes = report?.unlinked.filter((l) => l.hubCode).length ?? 0;
  const inactive = report?.unlinked.filter((l) => l.active === false).length ?? 0;

  return (
    <section>
      <header className="page-head">
        <div>
          <Link to="/channels" className="back">
            ← Channels
          </Link>
          <h1>Unlinked listings</h1>
          <p className="muted">
            Everything the store is selling that nothing in the hub is linked to. Reads only — a
            link is made from the match screen.
          </p>
        </div>
      </header>

      <div className="panel">
        {channels.isSuccess && scannable.length === 0 && (
          <p className="muted">
            No channel here can list what it is already selling. A file-based channel is compared
            through its inventory export on the <Link to="/channels">channels page</Link>.
          </p>
        )}

        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            if (channelId) scan.mutate(channelId);
          }}
        >
          <select
            value={channelId}
            onChange={(e) => {
              setChannelId(e.target.value);
              setPage(1);
              scan.reset();
            }}
            aria-label="Channel"
          >
            {scannable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!channelId || scan.isPending}>
            {scan.isPending ? 'Scanning…' : report ? 'Scan again' : 'Scan store'}
          </button>
        </form>

        {scan.isPending && (
          <p className="field-hint">
            Reading every listing on the channel. This takes a few seconds.
          </p>
        )}
        {scan.isError && <p className="error">{(scan.error as Error).message}</p>}
      </div>

      {report && (
        <>
          <div className="stat-row">
            <Stat label="Not linked" value={report.unlinked.length} />
            <Stat label="Linked" value={report.linked} />
            <Stat label="On the store" value={report.scanned} />
            <Stat label="Not active" value={inactive} hint="draft or archived" />
            <Stat
              label="Carry a hub code"
              value={hubCodes}
              hint="a link that was lost — re-matching is certain"
            />
          </div>

          <form className="filters" onSubmit={(e) => e.preventDefault()}>
            <input
              type="search"
              className="list-filter"
              placeholder="Filter by title, SKU or barcode"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setPage(1);
              }}
              aria-label="Filter listings"
            />
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusFilter);
                setPage(1);
              }}
              aria-label="Status"
            >
              <option value="all">Any status</option>
              <option value="active">Active</option>
              <option value="inactive">Not active</option>
            </select>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={hubCodeOnly}
                onChange={(e) => {
                  setHubCodeOnly(e.target.checked);
                  setPage(1);
                }}
              />{' '}
              Carries a hub code
            </label>
            <span className="muted">
              {shown.length === report.unlinked.length
                ? `${shown.length} listings`
                : `${shown.length} of ${report.unlinked.length} listings`}
            </span>
          </form>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Listing</th>
                  <th>SKU</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.externalListingId}>
                    <td>
                      {/* Straight to the item in the platform's own admin, in a new tab,
                          so the review list is still here when you come back. Plain
                          text where the channel cannot say where that is. */}
                      {l.adminUrl ? (
                        <a
                          className="cell-title"
                          href={l.adminUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open in the channel's admin (new tab)"
                        >
                          {l.title} <span aria-hidden="true">↗</span>
                        </a>
                      ) : (
                        <span className="cell-title">{l.title}</span>
                      )}
                      <span className="cell-sub">
                        <code>{l.externalListingId}</code>
                        {l.barcode && ` · barcode ${l.barcode}`}
                      </span>
                    </td>
                    <td>
                      {l.sku ? <code>{l.sku}</code> : <span className="muted">—</span>}
                      {l.hubCode && <span className="chip chip-pooled">hub code</span>}
                    </td>
                    <td>{l.price !== undefined ? formatPrice(l.price) : '—'}</td>
                    <td>
                      {l.active === undefined ? (
                        <span className="muted">—</span>
                      ) : l.active ? (
                        'Active'
                      ) : (
                        <span className="chip">not active</span>
                      )}
                    </td>
                    <td>
                      {/* A new tab: the next row is the next job, and the scan that
                          produced this list is not cheap to run again. */}
                      <Link
                        to="/match"
                        search={{ listing: l.externalListingId }}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Link →
                      </Link>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      {report.unlinked.length === 0
                        ? 'Every listing on this channel is linked.'
                        : 'No listing matches this filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {pageCount > 1 && (
            <nav className="pager" aria-label="Pagination">
              <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                Previous
              </button>
              <span className="muted">
                Page {current} of {pageCount}
              </span>
              <button
                type="button"
                disabled={current >= pageCount}
                onClick={() => setPage(current + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}
