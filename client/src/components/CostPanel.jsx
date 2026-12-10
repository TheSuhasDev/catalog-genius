import { useEffect, useState } from "react";
import { getUsageSummary } from "../api.js";

const STORAGE_KEY = "cg_shadow_pricing_v1";

const DEFAULT_RATES = {
  listingPriceInr: 39,
  shadowInputInr: 8.5,
  shadowOutputInr: 34,
  shadowGpuInr: 35,
  shadowImageInr: 0.25,
};

function loadRates() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_RATES;
    return { ...DEFAULT_RATES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_RATES;
  }
}

export default function CostPanel({ refreshKey = 0 }) {
  const [rates, setRates] = useState(loadRates);
  const [showSettings, setShowSettings] = useState(false);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await getUsageSummary(rates);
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
  }, [refreshKey, rates]);

  function handleRateChange(field, rawVal) {
    const num = Math.max(0, Number(rawVal) || 0);
    setRates((prev) => {
      const next = { ...prev, [field]: num };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

  if (error || !usage) return null;

  const avg = usage.averages || {};
  const pricing = usage.pricing || {};
  const shadowCost = Number(pricing.shadow_cost_inr ?? 0);
  const marginInr = Number(pricing.gross_margin_inr ?? 0);
  const marginPct = Number(pricing.gross_margin_pct ?? 0);

  return (
    <section className="card cost-panel">
      <div className="cost-head">
        <div>
          <h3>Unit economics & usage</h3>
          <p className="muted-line">
            Across {usage.total_jobs || 0} completed job(s) · {usage.tracked_jobs || 0} with call logs · API cost: ₹0.00 (free tier)
          </p>
        </div>
        <div className="cost-head-actions">
          <span className="badge badge-claim claim-supported">
            Margin vs ₹{rates.listingPriceInr}: ₹{marginInr.toFixed(2)} ({marginPct.toFixed(1)}%)
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={() => setShowSettings((prev) => !prev)}
          >
            {showSettings ? "Close settings" : "Shadow rate settings"}
          </button>
        </div>
      </div>

      {showSettings && (
        <div className="cost-settings-grid">
          <label className="cost-setting-field">
            <span>Target listing price (₹)</span>
            <input
              type="number"
              className="input"
              step="1"
              min="0"
              value={rates.listingPriceInr}
              onChange={(e) => handleRateChange("listingPriceInr", e.target.value)}
            />
          </label>
          <label className="cost-setting-field">
            <span>Shadow LLM input (₹ / 1M tok)</span>
            <input
              type="number"
              className="input"
              step="0.5"
              min="0"
              value={rates.shadowInputInr}
              onChange={(e) => handleRateChange("shadowInputInr", e.target.value)}
            />
          </label>
          <label className="cost-setting-field">
            <span>Shadow LLM output (₹ / 1M tok)</span>
            <input
              type="number"
              className="input"
              step="0.5"
              min="0"
              value={rates.shadowOutputInr}
              onChange={(e) => handleRateChange("shadowOutputInr", e.target.value)}
            />
          </label>
          <label className="cost-setting-field">
            <span>Shadow GPU (₹ / hr)</span>
            <input
              type="number"
              className="input"
              step="1"
              min="0"
              value={rates.shadowGpuInr}
              onChange={(e) => handleRateChange("shadowGpuInr", e.target.value)}
            />
          </label>
          <label className="cost-setting-field">
            <span>Shadow image gen (₹ / img)</span>
            <input
              type="number"
              className="input"
              step="0.05"
              min="0"
              value={rates.shadowImageInr}
              onChange={(e) => handleRateChange("shadowImageInr", e.target.value)}
            />
          </label>
        </div>
      )}

      <div className="timing-grid">
        <div className="timing-item">
          <span className="timing-key">Median (p50) time</span>
          <span className="timing-val">{Number(avg.p50_seconds || 0).toFixed(2)}s</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">p95 job time</span>
          <span className="timing-val">{Number(avg.p95_seconds || 0).toFixed(2)}s</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">GPU seconds / job</span>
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
          <span className="timing-key">API cost (free tier)</span>
          <span className="timing-val">₹0.00</span>
        </div>
        <div className="timing-item">
          <span className="timing-key">Prod shadow cost</span>
          <span className="timing-val">₹{shadowCost.toFixed(2)}</span>
        </div>
      </div>
    </section>
  );
}
