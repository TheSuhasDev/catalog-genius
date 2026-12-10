import { formatStageLabel } from "../formatFact.js";

function StepIcon({ status }) {
  if (status === "done") return <span className="step-icon done" aria-label="Done">✓</span>;
  if (status === "partial") return <span className="step-icon partial" aria-label="Partial">!</span>;
  if (status === "failed") return <span className="step-icon failed" aria-label="Failed">✕</span>;
  if (status === "running") return <span className="step-icon running" aria-label="Running" />;
  return <span className="step-icon pending" aria-label="Pending">○</span>;
}

export default function JobProgress({ stage, progress, steps = [], error, isPolling, onRetry }) {
  const safeProgress = Math.min(100, Math.max(0, Number(progress) || 0));

  return (
    <section className="card progress-card" aria-live="polite">
      <div className="progress-top">
        <div>
          <span className="progress-stage">{formatStageLabel(stage)}</span>
          {isPolling && !error && (
            <span className="progress-sub">Live pipeline updates every 1.2s...</span>
          )}
        </div>
        <span className="progress-percent">{safeProgress}%</span>
      </div>

      <div
        className="progress-track"
        role="progressbar"
        aria-valuenow={safeProgress}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`progress-fill ${error ? "progress-fill-error" : ""}`}
          style={{ width: `${safeProgress}%` }}
        />
      </div>

      {Array.isArray(steps) && steps.length > 0 && (
        <ul className="pipeline-steps-list">
          {steps.map((s) => (
            <li key={s.key} className={`pipeline-step step-${s.status || "pending"}`}>
              <div className="pipeline-step-left">
                <StepIcon status={s.status} />
                <span>{s.label}</span>
              </div>
              {typeof s.seconds === "number" && (
                <span className="pipeline-step-time">{s.seconds.toFixed(1)}s</span>
              )}
            </li>
          ))}
        </ul>
      )}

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
