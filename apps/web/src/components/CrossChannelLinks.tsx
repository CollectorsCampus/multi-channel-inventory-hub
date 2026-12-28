import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useChannels, type Channel } from '../api/channels';
import { skuLabel } from '../skuLabel';
import { formatPrice, useSetForSale } from '../api/inventory';
import {
  useCrossLink,
  useLinkItem,
  type CrossLinkListing,
  type CrossLinkReport,
  type CrossLinkRow,
} from '../api/matching';

/**
 * After linking a TCGPlayer export: find the same items on the storefront.
 *
 * Every item linked on the file channel and not yet on a storefront is looked
 * for among that storefront's unlinked listings. The search reads only; each
 * link is ticked and confirmed, exactly as on the comparison above.
 *
 * Linking a storefront listing makes the hub drive its stock, so the listing's
 * count becomes the hub's. Items linked from an export are often not counted
 * in the hub yet — 0 on hand against real stock on the storefront — so where
 * the two differ the run defaults to keeping the listing's count: the hub is
 * set to it first, and the link then changes nothing on the store. Pushing the
 * hub's count instead is a choice made in the confirmation, never a default.
 */
export function CrossChannelLinks({ fromChannelId }: { fromChannelId: string }) {
  const channels = useChannels();
  const from = channels.data?.find((channel) => channel.id === fromChannelId);
  const fromLabel = from ? labelOf(from) : 'the other channel';
  const targets = (channels.data ?? []).filter(
    (channel) =>
      channel.id !== fromChannelId &&
      channel.enabled &&
      channel.capabilities.includes('listing.enumerate'),
  );

  if (targets.length === 0) return null;

  return (
    <>
      {targets.map((channel) => (
        <CrossChannelSearch
          key={channel.id}
          channel={channel}
          fromChannelId={fromChannelId}
          fromLabel={fromLabel}
        />
      ))}
    </>
  );
}

/** Channel names repeat — a business names both its stores after itself — so say which. */
function labelOf(channel: Channel): string {
  return `${channel.displayName} (${channel.connectorKey})`;
}

function CrossChannelSearch({
  channel,
  fromChannelId,
  fromLabel,
}: {
  channel: Channel;
  fromChannelId: string;
  fromLabel: string;
}) {
  const search = useCrossLink(channel.id);
  const label = labelOf(channel);

  return (
    <details open={search.data !== undefined}>
      <summary>Find these items on {label}</summary>
      <p className="field-hint">
        Looks through every listing on {label} for the items linked here that it does not drive yet.
        Nothing changes until you link. Where a listing&apos;s stock and the hub&apos;s differ, you
        choose which to keep when you link; by default the listing&apos;s count is kept.
      </p>
      <div className="inline-form">
        <button
          type="button"
          disabled={search.isPending}
          onClick={() => search.mutate(fromChannelId)}
        >
          {search.isPending
            ? `Reading ${channel.displayName}…`
            : search.data
              ? 'Search again'
              : `Search ${channel.displayName}`}
        </button>
      </div>
      {search.isError && <p className="error">{(search.error as Error).message}</p>}
      {search.data && (
        <CrossLinkResult
          key={search.submittedAt}
          report={search.data}
          label={label}
          fromLabel={fromLabel}
        />
      )}
    </details>
  );
}

function CrossLinkResult({
  report,
  label,
  fromLabel,
}: {
  report: CrossLinkReport;
  label: string;
  fromLabel: string;
}) {
  const link = useLinkItem(report.channel.id);
  const setQuantity = useSetForSale();
  const [keepListingCount, setKeepListingCount] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Record<string, string>>({});
  const [armed, setArmed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<string[]>([]);

  const choiceFor = (row: CrossLinkRow): CrossLinkListing | undefined =>
    row.status === 'proposed'
      ? row.listings[0]
      : picked[row.inventoryItemId] !== undefined
        ? row.listings[picked[row.inventoryItemId]!]
        : undefined;

  const forSaleOf = (row: CrossLinkRow) => counts[row.inventoryItemId] ?? row.forSale;
  // The listing shows no more than is on hand, so the extra is probably what
  // the hub holds back. Linking should lower the listing, not raise the count.
  const listsHeld = (row: CrossLinkRow, quantity: number) =>
    quantity > forSaleOf(row) && quantity <= forSaleOf(row) + (row.onHand - row.forSale);
  const open = report.rows.filter((row) => done[row.inventoryItemId] === undefined);
  const tickable = open.filter((row) => choiceFor(row) !== undefined);
  const queue = tickable.filter((row) => selected.has(row.inventoryItemId));
  const changes = queue.filter((row) => {
    const quantity = choiceFor(row)!.quantity;
    return quantity !== undefined && quantity !== forSaleOf(row) && !listsHeld(row, quantity);
  });
  const running = progress !== null;
  const allTicked = tickable.length > 0 && queue.length === tickable.length;

  const toggle = (id: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setArmed(false);
  };

  const run = async () => {
    setArmed(false);
    setFailures([]);
    const failed: string[] = [];
    const targets = [...queue];
    setProgress({ done: 0, total: targets.length });
    let count = 0;
    for (const row of targets) {
      const listing = choiceFor(row)!;
      try {
        const there = listing.quantity;
        if (
          keepListingCount &&
          there !== undefined &&
          there !== forSaleOf(row) &&
          !listsHeld(row, there)
        ) {
          if (there < 0) {
            // Oversold on the storefront. The hub cannot hold a negative count,
            // and linking would push its 0 there — so leave it for a person.
            throw new Error(
              `${label} shows ${there} (oversold); set its stock by hand, then link.`,
            );
          }
          // First, so the link that follows pushes the number already there.
          await setQuantity.mutateAsync({
            id: row.inventoryItemId,
            quantity: there,
            note: `Counted from ${label} listing ${listing.externalListingId} when linking`,
          });
          setCounts((prev) => ({ ...prev, [row.inventoryItemId]: there }));
        }
        await link.mutateAsync({
          externalListingId: listing.externalListingId,
          inventoryItemId: row.inventoryItemId,
          ...(listing.price !== undefined ? { price: listing.price } : {}),
        });
        setDone((prev) => ({ ...prev, [row.inventoryItemId]: listing.title }));
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(row.inventoryItemId);
          return next;
        });
      } catch (error) {
        failed.push(`${row.name}: ${(error as Error).message}`);
      }
      setProgress({ done: ++count, total: targets.length });
    }
    setFailures(failed);
    setProgress(null);
  };

  return (
    <>
      <p>
        {report.checked} item{report.checked === 1 ? '' : 's'} linked on {fromLabel} but not on{' '}
        {label}: <strong>{report.rows.length} found</strong>
        {report.notFound > 0 && <>, {report.notFound} with nothing resembling them</>}. Read{' '}
        {report.listingsScanned} listings; {report.alreadyLinked} item
        {report.alreadyLinked === 1 ? ' was' : 's were'} already linked on both.
      </p>
      {!report.quantitiesKnown && (
        <p className="field-hint">
          {report.channel.name} cannot report its current stock, so it is not shown.
        </p>
      )}

      {failures.length > 0 && (
        <ul className="error">
          {failures.map((failure) => (
            <li key={failure}>{failure}</li>
          ))}
        </ul>
      )}

      {report.rows.length > 0 && (
        <table className="compact compare-table">
          <thead>
            <tr>
              <th className="check-col">
                <input
                  type="checkbox"
                  aria-label="Select all found listings"
                  checked={allTicked}
                  ref={(el) => {
                    if (el) el.indeterminate = queue.length > 0 && !allTicked;
                  }}
                  disabled={running || tickable.length === 0}
                  onChange={(event) => {
                    setSelected(
                      event.target.checked
                        ? new Set(tickable.map((row) => row.inventoryItemId))
                        : new Set(),
                    );
                    setArmed(false);
                  }}
                />
              </th>
              <th>Hub item</th>
              <th>Listing</th>
              <th className="num">Listing shows</th>
              <th className="num">For sale in hub</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => {
              const linkedTo = done[row.inventoryItemId];
              const choice = choiceFor(row);
              const forSale = forSaleOf(row);
              const differs =
                choice?.quantity !== undefined && choice.quantity !== forSale && !linkedTo;
              return (
                <tr key={row.inventoryItemId}>
                  <td className="check-col">
                    {!linkedTo && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.name}`}
                        title={choice ? undefined : 'Pick a listing first'}
                        checked={selected.has(row.inventoryItemId)}
                        disabled={running || !choice}
                        onChange={(event) => toggle(row.inventoryItemId, event.target.checked)}
                      />
                    )}
                  </td>
                  <td>
                    <Link to="/items/$id" params={{ id: row.inventoryItemId }}>
                      <span className="cell-title">{row.name}</span>
                    </Link>
                    <span className="cell-sub">
                      {row.setName ? `${row.setName} · ` : ''}
                      {report.from.name} <code>{row.fromListingId}</code>
                    </span>
                    <span className="cell-sub sku-line">{skuLabel(row)}</span>
                  </td>
                  <td>
                    {linkedTo ? (
                      <span className="outcome-ok">Linked to {linkedTo}</span>
                    ) : row.status === 'proposed' ? (
                      <ListingLine listing={row.listings[0]!} />
                    ) : (
                      row.listings.map((listing, index) => (
                        <div key={listing.externalListingId}>
                          <label className="inline-check">
                            <input
                              type="radio"
                              name={`cross-${row.inventoryItemId}`}
                              checked={picked[row.inventoryItemId] === index}
                              disabled={running}
                              onChange={() => {
                                setPicked((prev) => ({ ...prev, [row.inventoryItemId]: index }));
                                toggle(row.inventoryItemId, true);
                              }}
                            />
                            <span className="cell-title">
                              {listing.title.replace(/ - Default Title$/, '')}
                            </span>
                          </label>
                          <ListingDetail listing={listing} />
                        </div>
                      ))
                    )}
                  </td>
                  <td className="num">{choice?.quantity ?? '—'}</td>
                  <td className="num">
                    {forSale}
                    {differs && (
                      <span className="cell-sub severity-warning">
                        {listsHeld(row, choice.quantity!)
                          ? 'includes held stock — will be lowered'
                          : 'differs'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {tickable.length > 0 && (
        <div className="inline-form link-bar">
          {running ? (
            <span>
              Linking {progress.done} of {progress.total}…
            </span>
          ) : armed ? (
            <>
              <span>
                Link {queue.length} listing{queue.length === 1 ? '' : 's'} on {label}? The hub will
                drive their stock from now on.
              </span>
              {changes.length > 0 && (
                <fieldset className="count-policy">
                  <legend>
                    {changes.length} of them show a different count from the hub&apos;s:
                  </legend>
                  <label className="inline-check">
                    <input
                      type="radio"
                      name={`count-policy-${report.channel.id}`}
                      checked={keepListingCount}
                      onChange={() => setKeepListingCount(true)}
                    />
                    Keep the listing&apos;s count — set the hub to it first, so nothing on {label}{' '}
                    changes
                  </label>
                  <label className="inline-check">
                    <input
                      type="radio"
                      name={`count-policy-${report.channel.id}`}
                      checked={!keepListingCount}
                      onChange={() => setKeepListingCount(false)}
                    />
                    <strong>
                      Use the hub&apos;s count — {changes.length} listing
                      {changes.length === 1 ? '' : 's'} on {label} change
                    </strong>
                  </label>
                </fieldset>
              )}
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
                <button type="button" className="ghost" onClick={() => setSelected(new Set())}>
                  Clear selection
                </button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

function ListingLine({ listing }: { listing: CrossLinkListing }) {
  return (
    <>
      <span className="cell-title">{listing.title.replace(/ - Default Title$/, '')}</span>
      <ListingDetail listing={listing} />
    </>
  );
}

function ListingDetail({ listing }: { listing: CrossLinkListing }) {
  return (
    <>
      <span className="cell-sub">
        {listing.confidence} · {listing.detail}
        {listing.sku ? (
          <>
            {' '}
            · SKU <code>{listing.sku}</code>
          </>
        ) : null}
        {listing.price !== undefined ? ` · ${formatPrice(listing.price)}` : ''}
        {listing.contested ? ' · also resembles another item' : ''}
      </span>
    </>
  );
}
