import { formatStageLabel } from "../formatFact.js";

export default function JobProgress({ stage, progress, error, isPolling, onRetry }) {
  const safeProgress = Math.min(100, Math.max(0, Number(progress) || 0));

  return (
    <section className="card progress-card" aria-live="polite">
      <div className="progress-top">
        <div>
          <span className="progress-stage">{formatStageLabel(stage)}</span>
          {isPolling && !error && (
            <span className="progress-sub">Checking status every 1.5s...</span>
          )}
        </div>
        <span className="progress-percent">{safeProgress}%</span>
      </div>

      <div className="progress-track" role="progressbar" aria-valuenow={safeProgress} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={`progress-fill ${error ? "progress-fill-error" : ""}`}
          style={{ width: `${safeProgress}%` }}
        />
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span className="error-text">{error}</span>
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
    </section>
  );
}
