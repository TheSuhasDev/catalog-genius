import { useEffect, useState } from "react";
import { getUsageSummary } from "../api.js";

export default function CostPanel({ refreshKey = 0 }) {
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await getUsageSummary();
        if (!cancelled) {
          setUsage(data);
          setError("");
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load usage metrics.");
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (error || !usage) return null;

  const avg = usage.averages || {};
  const pricing = usage.pricing || {};

  return (
    <section className="card cost-panel">
      <div className="cost-head">
        <div>
          <h3>Unit economics & usage</h3>
          <p className="muted-line">
            Averages across {usage.total_jobs || 0} completed listing job(s)
          </p>
        </div>
        {!pricing.prices_configured ? (
          <span className="badge badge-status status-conflicted">set prices</span>
        ) : pricing.gross_margin_inr !== null ? (
          <span className="badge badge-claim claim-supported">
            Margin: ₹{pricing.gross_margin_inr.toFixed(2)} ({pricing.gross_margin_pct.toFixed(1)}%)
          </span>
        ) : null}
      </div>

      <div className="timing-grid">
        <div className="timing-item">
          <span className="timing-key">Avg job time</span>
          <span className="timing-val">{Number(avg.total_seconds || 0).toFixed(2)}s</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">GPU seconds</span>
          <span className="timing-val">{Number(avg.gpu_seconds || 0).toFixed(2)}s</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">LLM calls / job</span>
          <span className="timing-val">{Number(avg.llm_calls || 0).toFixed(1)}</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">Tokens (in / out)</span>
          <span className="timing-val">
            {avg.input_tokens || 0} / {avg.output_tokens || 0}
          </span>
        </div>
        <div className="timing-item">
          <span className="timing-key">Image-gen calls</span>
          <span className="timing-val">{Number(avg.image_gen_calls || 0).toFixed(1)}</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">Avg cost</span>
          <span className="timing-val">
            {!pricing.prices_configured
              ? "set prices"
              : pricing.avg_cost_inr !== null
                ? `₹${pricing.avg_cost_inr.toFixed(2)}`
                : `$${Number(pricing.avg_cost_usd || 0).toFixed(4)}`}
          </span>
        </div>
      </div>
    </section>
  );
}
