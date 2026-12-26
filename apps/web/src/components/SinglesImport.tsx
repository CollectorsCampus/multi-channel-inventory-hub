import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  importSinglesSet,
  useSinglesPlan,
  type SinglesPlan,
  type SinglesSetResult,
} from '../api/matching';
import { timeAgo } from '../timeAgo';

/** Stop after this many sets fail in a row: something is down, not one set. */
const GIVE_UP_AFTER = 3;

interface Totals extends SinglesSetResult {
  setsDone: number;
  failures: string[];
}

const EMPTY: Totals = {
  added: 0,
  cards: 0,
  linkedHeld: 0,
  skipped: [],
  setsDone: 0,
  failures: [],
};

/**
 * Bring TCGPlayer's singles into the hub, one set at a time.
 *
 * Safe to stop and run again: a card already linked is never taken in twice.
 */
export function SinglesImport({ channelId }: { channelId: string }) {
  const plan = useSinglesPlan(channelId);
  const queryClient = useQueryClient();
  const [totals, setTotals] = useState<Totals | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const stop = useRef(false);
  // Leaving the page stops the run after the set in hand.
  useEffect(() => () => void (stop.current = true), []);

  const running = current !== null;
  const data = plan.data;

  const check = () => {
    setTotals(null);
    setArmed(false);
    plan.mutate();
  };

  const run = async (from: SinglesPlan) => {
    stop.current = false;
    setArmed(false);
    let sum = EMPTY;
    let failing = 0;
    for (const set of from.sets) {
      if (stop.current) break;
      setCurrent(set.setName);
      try {
        const result = await importSinglesSet(channelId, {
          exportId: from.exportId,
          game: set.game,
          setName: set.setName,
        });
        failing = 0;
        sum = {
          ...sum,
          added: sum.added + result.added,
          cards: sum.cards + result.cards,
          linkedHeld: sum.linkedHeld + result.linkedHeld,
          skipped: [...sum.skipped, ...result.skipped],
          setsDone: sum.setsDone + 1,
        };
      } catch (error) {
        failing++;
        sum = {
          ...sum,
          setsDone: sum.setsDone + 1,
          failures: [...sum.failures, `${set.setName}: ${(error as Error).message}`],
        };
      }
      setTotals(sum);
      if (failing >= GIVE_UP_AFTER) break;
    }
    setCurrent(null);
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['channels'] });
  };

  return (
    <details>
      <summary>Bring TCGPlayer singles into the hub</summary>
      <p className="field-hint">
        Takes the singles TCGPlayer has in stock into the hub at its counts and links them, matched
        by set, name and card number. A card the hub already holds is linked and keeps the
        hub&apos;s count. Nothing is listed on your shop.
      </p>

      <div className="inline-form">
        <button
          type="button"
          className="ghost"
          disabled={running || plan.isPending}
          onClick={check}
        >
          {plan.isPending ? 'Checking…' : 'Check for singles to bring in'}
        </button>
      </div>
      {plan.isError && <p className="error">{(plan.error as Error).message}</p>}

      {data && !totals && !running && (
        <>
          <p>
            <strong>{data.listings}</strong> single{data.listings === 1 ? '' : 's'} ({data.cards}{' '}
            card{data.cards === 1 ? '' : 's'}) in {data.sets.length} set
            {data.sets.length === 1 ? '' : 's'} to bring in; {data.linked} already linked. Read from{' '}
            <code>{data.filename}</code>, received {timeAgo(data.receivedAt)}.
          </p>
          {data.listings > 0 &&
            (armed ? (
              <div className="inline-form">
                <span>
                  Add them to the hub? Export again first if you have sold cards since then.
                </span>
                <button type="button" onClick={() => void run(data)}>
                  Bring in {data.listings}
                </button>
                <button type="button" className="ghost" onClick={() => setArmed(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setArmed(true)}>
                Bring in {data.listings} single{data.listings === 1 ? '' : 's'}
              </button>
            ))}
        </>
      )}

      {running && data && (
        <div className="inline-form">
          <span>
            Set {(totals?.setsDone ?? 0) + 1} of {data.sets.length}: {current}. Keep this page open.
          </span>
          <button type="button" className="ghost" onClick={() => (stop.current = true)}>
            Stop after this set
          </button>
        </div>
      )}

      {totals && (
        <>
          <p>
            {running ? 'So far' : 'Done'}: <strong>{totals.added}</strong> added ({totals.cards}{' '}
            card{totals.cards === 1 ? '' : 's'}), {totals.linkedHeld} already held and linked,{' '}
            {totals.skipped.length} skipped.
            {!running && ' Check again to see what is left.'}
          </p>
          {totals.failures.length > 0 && (
            <ul className="error">
              {totals.failures.map((failure) => (
                <li key={failure}>{failure}</li>
              ))}
            </ul>
          )}
          {totals.skipped.length > 0 && (
            <ul>
              {totals.skipped.slice(0, 100).map((row) => (
                <li key={row.externalListingId}>
                  {row.title}: {row.reason}
                </li>
              ))}
              {totals.skipped.length > 100 && <li>…and {totals.skipped.length - 100} more.</li>}
            </ul>
          )}
        </>
      )}
    </details>
  );
}
