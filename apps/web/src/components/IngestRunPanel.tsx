import {
  useIngestRun,
  usePauseIngestRun,
  useResumeIngestRun,
  useStartIngestRun,
  useStopIngestRun,
} from '../api/catalog';

const duration = (seconds: number) =>
  seconds < 90 ? 'about a minute' : `about ${Math.round(seconds / 60)} minutes`;

/**
 * The background ingest, running or last run. It belongs to the server, so it
 * shows here for whoever opens the page, not only the tab that started it.
 */
export function IngestRunPanel() {
  const run = useIngestRun();
  const pause = usePauseIngestRun();
  const resume = useResumeIngestRun();
  const stop = useStopIngestRun();
  const retry = useStartIngestRun();

  const status = run.data;
  if (!status) return null;

  const active = status.state === 'running' || status.state === 'paused';
  const title = {
    running: 'Ingesting in the background',
    paused: 'Background ingest paused',
    stopped: 'Background ingest stopped',
    finished: 'Background ingest finished',
  }[status.state];
  const failed = pause.error ?? resume.error ?? stop.error ?? retry.error;

  return (
    <div className="ingest-run" role="status">
      <p>
        <strong>{title}</strong>
        {status.game ? ` · ${status.game}` : ''} · {status.done} of {status.total} set(s)
      </p>
      <progress value={status.done} max={status.total} />
      <p className="muted">
        {status.products} product(s) read: {status.created} new, {status.refreshed} refreshed,{' '}
        {status.unchanged} unchanged.
      </p>
      {status.state === 'running' && (
        <p className="field-hint">
          Now reading {status.currentSet}
          {status.secondsLeft !== undefined && `, ${duration(status.secondsLeft)} left`}. You can
          close this page; it carries on.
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
        {!active && status.problems.length > 0 && (
          <button
            type="button"
            disabled={retry.isPending}
            onClick={() =>
              retry.mutate({
                sourceKey: status.sourceKey,
                ...(status.game ? { game: status.game } : {}),
                setIds: status.problems.map((p) => p.setId),
              })
            }
          >
            Try the {status.problems.length} failed set(s) again
          </button>
        )}
      </div>
      {failed && <p className="error">{(failed as Error).message}</p>}

      {status.problems.length > 0 && (
        <details>
          <summary>{status.problems.length} set(s) could not be read</summary>
          {status.problems.map((p) => (
            <p key={p.setId} className="error">
              {p.set}: {p.message}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}
