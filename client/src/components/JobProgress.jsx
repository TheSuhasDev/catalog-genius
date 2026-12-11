import { AlertTriangle, Check, Circle, Loader2, RotateCcw, X } from "lucide-react";
import { formatStageLabel } from "../formatFact.js";

function StepIcon({ status }) {
  if (status === "done") {
    return (
      <span className="cg-stage-icon is-done" aria-label="Done">
        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
      </span>
    );
  }
  if (status === "partial") {
    return (
      <span className="cg-stage-icon is-partial" aria-label="Partial">
        <AlertTriangle size={12} strokeWidth={2.3} aria-hidden="true" />
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="cg-stage-icon is-failed" aria-label="Failed">
        <X size={12} strokeWidth={2.5} aria-hidden="true" />
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className="cg-stage-icon is-running" aria-label="Running">
        <Loader2 size={12} className="cg-spin-icon" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="cg-stage-icon is-pending" aria-label="Pending">
      <Circle size={10} aria-hidden="true" />
    </span>
  );
}

export default function JobProgress({ stage, progress, steps = [], error, isPolling, onRetry }) {
  const safeProgress = Math.min(100, Math.max(0, Number(progress) || 0));

  return (
    <section className="cg-panel cg-progress-panel" aria-live="polite">
      <div className="cg-progress-top">
        <div className="cg-progress-meta">
          <span className="cg-progress-title">{formatStageLabel(stage)}</span>
          {isPolling && !error && (
            <span className="cg-progress-sub">Live pipeline updates every 1.2s...</span>
          )}
        </div>
        <span className={`cg-progress-pct ${error ? "is-error" : ""}`}>{safeProgress}%</span>
      </div>

      <div
        className="cg-progress-track"
        role="progressbar"
        aria-valuenow={safeProgress}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`cg-progress-fill ${error ? "is-error" : ""}`}
          style={{ width: `${safeProgress}%` }}
        />
      </div>

      {Array.isArray(steps) && steps.length > 0 && (
        <ul className="cg-stage-pills">
          {steps.map((s) => (
            <li key={s.key} className={`cg-stage-pill state-${s.status || "pending"}`}>
              <StepIcon status={s.status} />
              <span className="cg-stage-label">{s.label}</span>
              {typeof s.seconds === "number" && (
                <span className="cg-stage-time">{s.seconds.toFixed(1)}s</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <div className="error-banner cg-progress-error" role="alert">
          <span className="error-text">{error}</span>
          {onRetry && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              <RotateCcw size={13} aria-hidden="true" />
              <span>Try again</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
