import {
  usePauseRuleRun,
  useResumeRuleRun,
  useStartRuleRun,
  useStopRuleRun,
  type RuleRunStatus,
} from '../api/listings';

const duration = (seconds: number) =>
  seconds < 90 ? 'about a minute' : `about ${Math.round(seconds / 60)} minutes`;

/**
 * Applying the listing rules to everything, running or last run. It belongs to
 * the server, so it shows here for whoever opens the page.
 */
export function RuleRunPanel({
  channelInstanceId,
  status,
}: {
  channelInstanceId: string;
  status: RuleRunStatus;
}) {
  const pause = usePauseRuleRun(channelInstanceId);
  const resume = useResumeRuleRun(channelInstanceId);
  const stop = useStopRuleRun(channelInstanceId);
  const retry = useStartRuleRun(channelInstanceId);

  const active = status.state === 'running' || status.state === 'paused';
  const title = {
    running: 'Applying the rules in the background',
    paused: 'Applying the rules is paused',
    stopped: 'Applying the rules was stopped',
    finished: 'The rules have been applied',
  }[status.state];
  const failed = pause.error ?? resume.error ?? stop.error ?? retry.error;

  return (
    <div className="ingest-run" role="status">
      <p>
        <strong>{title}</strong> · {status.done} of {status.total} listing(s)
      </p>
      <progress value={status.done} max={status.total} />
      <p className="muted">
        {status.updated} updated, {status.unchanged} already complete, {status.failed} failed.
      </p>
      {status.state === 'running' && (
        <p className="field-hint">
          {status.secondsLeft !== undefined && `${duration(status.secondsLeft)} left. `}
          You can close this page; it carries on.
        </p>
      )}
      {status.haltReason && <p className="error">{status.haltReason}</p>}

      <div className="inline-form">
        {status.state === 'running' && (
          <button type="button" disabled={pause.isPending} onClick={() => pause.mutate()}>
            Pause
          </button>
        )}
        {status.state === 'paused' && (
          <button type="button" disabled={resume.isPending} onClick={() => resume.mutate()}>
            Resume
          </button>
        )}
        {active && (
          <button
            type="button"
            className="ghost"
            disabled={stop.isPending}
            onClick={() => stop.mutate()}
          >
            Stop
          </button>
        )}
        {!active && status.failedIds && status.failedIds.length > 0 && (
          <button
            type="button"
            disabled={retry.isPending}
            onClick={() => retry.mutate({ inventoryItemIds: status.failedIds! })}
          >
            Try the {status.failedIds.length} failed listing(s) again
          </button>
        )}
      </div>
      {failed && <p className="error">{(failed as Error).message}</p>}

      {status.failed > 0 && (
        <details>
          <summary>{status.failed} listing(s) could not be updated</summary>
          {status.problems.map((p) => (
            <p key={p.inventoryItemId} className="error">
              {p.name ?? p.inventoryItemId}: {p.message}
            </p>
          ))}
          {status.failed > status.problems.length && (
            <p className="field-hint">…and {status.failed - status.problems.length} more.</p>
          )}
        </details>
      )}
    </div>
  );
}
