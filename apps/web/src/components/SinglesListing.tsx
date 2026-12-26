import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  runSinglesBatch,
  useCheckSingles,
  type SinglesBatch,
  type SinglesCheck,
} from '../api/listings';

/** Stop after this many requests fail in a row: something is down. */
const GIVE_UP_AFTER = 3;

type Totals = Omit<SinglesBatch, 'next'> & { done: number; failure?: string };

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * Every single in stock onto this channel, a few at a time.
 *
 * Checking changes nothing. Safe to stop and run again: what got listed is
 * linked, and the next check leaves it out.
 */
export function SinglesListing({ channelId }: { channelId: string }) {
  const check = useCheckSingles(channelId);
  const queryClient = useQueryClient();
  const [publish, setPublish] = useState(false);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [running, setRunning] = useState(false);
  const stop = useRef(false);
  // Leaving the page stops the run after the batch in hand.
  useEffect(() => () => void (stop.current = true), []);

  const data = check.data;
  const planned = data
    ? data.existing + data.variants + data.create + (publish ? data.drafts : 0)
    : 0;

  const lookAtStore = () => {
    setTotals(null);
    check.mutate();
  };

  const run = async (from: SinglesCheck, total: number) => {
    stop.current = false;
    setRunning(true);
    let sum: Totals = {
      done: 0,
      total,
      linked: 0,
      created: 0,
      variants: 0,
      published: 0,
      problems: [],
    };
    setTotals(sum);
    let failing = 0;
    while (!stop.current && sum.done < sum.total) {
      try {
        const batch = await runSinglesBatch(channelId, {
          planId: from.planId,
          from: sum.done,
          publish,
        });
        failing = 0;
        sum = {
          done: batch.next,
          total: batch.total,
          linked: sum.linked + batch.linked,
          created: sum.created + batch.created,
          variants: sum.variants + batch.variants,
          published: sum.published + batch.published,
          problems: [...sum.problems, ...batch.problems],
        };
      } catch (error) {
        // The same batch again: what it managed to list is linked, not remade.
        if (++failing >= GIVE_UP_AFTER) {
          sum = { ...sum, failure: (error as Error).message };
          setTotals(sum);
          break;
        }
      }
      setTotals(sum);
    }
    setRunning(false);
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['channels'] });
  };

  return (
    <details className="file-transport panel-details">
      <summary>
        <h3>List singles</h3>
      </summary>
      <p className="field-hint">
        Puts every single the hub has to sell on this channel. Cards already on the store are linked
        rather than made again, another condition of a card joins its product, and new products get
        this channel&apos;s rules for tags, vendor and fields. A new listing is priced at your
        TCGPlayer price, never below this channel&apos;s minimum price.
      </p>

      <div className="inline-form">
        <button
          type="button"
          className="ghost"
          disabled={running || check.isPending}
          onClick={lookAtStore}
        >
          {check.isPending ? 'Reading the store…' : 'Check the store'}
        </button>
      </div>
      {check.isError && <p className="error">{(check.error as Error).message}</p>}

      {data && (
        <>
          <ul>
            <li>{many(data.existing, 'card')} already on the store, to link</li>
            <li>{many(data.variants, 'new condition')} on a product already there</li>
            <li>{many(data.create, 'new product')}</li>
            <li>
              {many(data.drafts, 'card')} linked but still{' '}
              {data.drafts === 1 ? 'a draft' : 'drafts'}; {data.onSale} already on sale
            </li>
          </ul>
          {data.skipped.length > 0 && (
            <details>
              <summary>{many(data.skipped.length, 'card')} will be left out</summary>
              <ul>
                {data.skipped.slice(0, 100).map((row, i) => (
                  <li key={i}>
                    {row.title}: {row.reason}
                  </li>
                ))}
                {data.skipped.length > 100 && <li>…and {data.skipped.length - 100} more.</li>}
              </ul>
            </details>
          )}

          <label className="inline-check">
            <input
              type="checkbox"
              checked={publish}
              disabled={running}
              onChange={(e) => {
                setPublish(e.target.checked);
                setTotals(null);
              }}
            />
            Put them on sale. Otherwise they stay drafts for you to publish in Shopify.
          </label>

          {!running && !totals && planned > 0 && (
            <div className="inline-form">
              <button type="button" onClick={() => void run(data, planned)}>
                {publish ? 'List and put on sale' : 'List as drafts'}: {many(planned, 'card')}
              </button>
            </div>
          )}
        </>
      )}

      {totals && (
        <>
          {running && (
            <div className="inline-form">
              <span>
                {totals.done} of {totals.total}. Keep this page open.
              </span>
              <button type="button" className="ghost" onClick={() => (stop.current = true)}>
                Stop
              </button>
            </div>
          )}
          <p>
            {running ? 'So far' : totals.done < totals.total ? 'Stopped' : 'Done'}: {totals.linked}{' '}
            linked, {totals.variants} added to a product, {many(totals.created, 'new product')},{' '}
            {totals.published} put on sale, {many(totals.problems.length, 'problem')}.
            {!running && ' Check the store again to see what is left.'}
          </p>
          {totals.failure && <p className="error">{totals.failure}</p>}
          {totals.problems.length > 0 && (
            <ul>
              {totals.problems.slice(0, 100).map((row, i) => (
                <li key={i}>
                  {row.title}: {row.message}
                </li>
              ))}
              {totals.problems.length > 100 && <li>…and {totals.problems.length - 100} more.</li>}
            </ul>
          )}
        </>
      )}
    </details>
  );
}
