import { useEffect, useState } from "react";
import {
  Activity,
  CircleDollarSign,
  Clock3,
  Cpu,
  Gauge,
  Image as ImageIcon,
  SlidersHorizontal,
  TrendingUp,
  Zap,
} from "lucide-react";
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

export default function CostPanel({ refreshKey = 0, user = null, compact = false }) {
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
        if (!cancelled) {
          setUsage(null);
          setError(err.message || "Could not load usage metrics.");
        }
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

  const totalJobs = Number(usage?.total_jobs ?? 0);
  const trackedJobs = Number(usage?.tracked_jobs ?? 0);
  const hasJobs = Boolean(usage && totalJobs > 0);
  const hasTracked = Boolean(usage && trackedJobs > 0);

  const avg = usage?.averages || {};
  const pricing = usage?.pricing || {};
  const shadowCost = Number(pricing.shadow_cost_inr ?? 0);
  const marginInr = Number(pricing.gross_margin_inr ?? 0);
  const marginPct = Number(pricing.gross_margin_pct ?? 0);

  const p50Text = hasJobs && avg.p50_seconds != null ? `${Number(avg.p50_seconds).toFixed(2)}s` : "-";
  const p95Text = hasJobs && avg.p95_seconds != null ? `${Number(avg.p95_seconds).toFixed(2)}s` : "-";
  const gpuText = hasTracked && avg.gpu_seconds != null ? `${Number(avg.gpu_seconds).toFixed(2)}s` : "-";
  const llmCallsText = hasTracked && avg.llm_calls != null ? Number(avg.llm_calls).toFixed(1) : "-";
  const tokensText =
    hasTracked && (avg.input_tokens != null || avg.output_tokens != null)
      ? `${avg.input_tokens ?? 0} / ${avg.output_tokens ?? 0}`
      : "-";
  const imgGenText =
    hasTracked && avg.image_gen_calls != null ? Number(avg.image_gen_calls).toFixed(1) : "-";
  const apiCostText = hasJobs ? "₹0.00" : "-";
  const shadowCostText = hasTracked ? `₹${shadowCost.toFixed(2)}` : "-";
  const marginText = hasTracked ? `₹${marginInr.toFixed(2)}` : "-";
  const marginSubText = hasTracked ? `${marginPct.toFixed(1)}% vs ₹${rates.listingPriceInr}` : "No completed jobs yet";

  const hasQuota = Boolean(user && typeof user.listingsUsed === "number");
  const listingsUsed = Number(user?.listingsUsed ?? 0);
  const listingsLimit = Math.max(1, Number(user?.listingsLimit ?? 5));
  const quotaPct = Math.min(100, Math.round((listingsUsed / listingsLimit) * 100));
  const quotaTone =
    listingsUsed >= listingsLimit ? "coral" : listingsUsed >= listingsLimit - 1 ? "ochre" : "teal";

  if (compact) {
    return (
      <div className="cg-compact-econ" aria-label="Unit economics summary">
        <article className="cg-metric cg-metric-mini">
          <div className="cg-metric-head">
            <span>Median time</span>
            <span className="cg-metric-icon" aria-hidden="true"><Clock3 size={13} /></span>
          </div>
          <strong className="cg-metric-value">{p50Text}</strong>
        </article>
        <article className="cg-metric cg-metric-mini">
          <div className="cg-metric-head">
            <span>Shadow cost</span>
            <span className="cg-metric-icon" aria-hidden="true"><CircleDollarSign size={13} /></span>
          </div>
          <strong className="cg-metric-value">{shadowCostText}</strong>
        </article>
        <article className="cg-metric cg-metric-mini" data-tone="teal">
          <div className="cg-metric-head">
            <span>Gross margin</span>
            <span className="cg-metric-icon" aria-hidden="true"><TrendingUp size={13} /></span>
          </div>
          <strong className="cg-metric-value">{marginText}</strong>
        </article>
      </div>
    );
  }

  return (
    <section className="cg-panel cg-cost-panel">
      <header className="cg-panel-head cg-cost-head">
        <div>
          <h2>Unit economics &amp; usage</h2>
          <p>
            {hasJobs
              ? `Across ${totalJobs} completed job(s) · ${trackedJobs} with call logs · Free-tier live telemetry`
              : error
              ? "Usage metrics temporarily unavailable"
              : "Real pipeline telemetry appears here once jobs complete"}
          </p>
        </div>
        <div className="cg-cost-actions">
          <button
            type="button"
            className="btn btn-secondary btn-xs cg-settings-btn"
            onClick={() => setShowSettings((prev) => !prev)}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>{showSettings ? "Close settings" : "Shadow rate settings"}</span>
          </button>
        </div>
      </header>

      {hasQuota && (
        <div className="cg-quota-box" role="region" aria-label="Free plan quota">
          <div className="cg-quota-head">
            <span className="cg-quota-title">
              <Gauge size={14} aria-hidden="true" />
              Free plan quota ({user.monthKey})
            </span>
            <span className="cg-quota-counts">
              <strong>{listingsUsed} / {listingsLimit} listings</strong>
              {typeof user.checksUsed === "number" && (
                <> · {user.checksUsed} / {user.checksLimit ?? 10} checks</>
              )}
            </span>
          </div>
          <div
            className="cg-capacity-track"
            role="meter"
            aria-label="Free plan monthly listings"
            aria-valuenow={listingsUsed}
            aria-valuemin={0}
            aria-valuemax={listingsLimit}
          >
            <span
              className="cg-capacity-fill"
              data-tone={quotaTone}
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>
      )}

      {showSettings && (
        <div className="cost-settings-grid cg-cost-settings">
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

      <div className="cg-econ-grid">
        <article className="cg-metric" data-tone="teal">
          <div className="cg-metric-head">
            <span>Gross margin</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <TrendingUp size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{marginText}</strong>
          <span className="cg-metric-caption">{marginSubText}</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>Median (p50) time</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <Clock3 size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{p50Text}</strong>
          <span className="cg-metric-caption">End-to-end job</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>p95 job time</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <Activity size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{p95Text}</strong>
          <span className="cg-metric-caption">Tail latency</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>GPU seconds / job</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <Cpu size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{gpuText}</strong>
          <span className="cg-metric-caption">Cutout, fidelity &amp; CLIP</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>LLM calls / job</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <Zap size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{llmCallsText}</strong>
          <span className="cg-metric-caption">Facts, listing, claims</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>Tokens (in / out)</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <Activity size={14} />
            </span>
          </div>
          <strong className="cg-metric-value cg-metric-compact">{tokensText}</strong>
          <span className="cg-metric-caption">Average per job</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>Image-gen calls</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <ImageIcon size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{imgGenText}</strong>
          <span className="cg-metric-caption">Background &amp; text-only</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>API cost (free tier)</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <CircleDollarSign size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{apiCostText}</strong>
          <span className="cg-metric-caption">Actual billed</span>
        </article>

        <article className="cg-metric">
          <div className="cg-metric-head">
            <span>Prod shadow cost</span>
            <span className="cg-metric-icon" aria-hidden="true">
              <CircleDollarSign size={14} />
            </span>
          </div>
          <strong className="cg-metric-value">{shadowCostText}</strong>
          <span className="cg-metric-caption">At shadow rates</span>
        </article>
      </div>
    </section>
  );
}
