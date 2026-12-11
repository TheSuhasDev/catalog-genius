import { useState } from "react";
import { ChevronDown, Eye, Info } from "lucide-react";

function verdictLabel(verdict) {
  if (verdict === "likely_real") return { text: "Likely real", cls: "verdict-real", tone: "var(--cg-teal)" };
  if (verdict === "likely_ai") return { text: "Likely AI", cls: "verdict-ai", tone: "var(--cg-coral)" };
  return { text: "Inconclusive", cls: "verdict-inconclusive", tone: "var(--cg-ochre)" };
}

export function SemicircleGauge({ pct, color, label, sublabel, compact = false }) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const radius = 56;
  const arcLen = Math.PI * radius;
  const dashOffset = arcLen * (1 - clamped / 100);

  return (
    <div className={`cg-gauge-wrap ${compact ? "is-compact" : ""}`}>
      <div className="cg-gauge-stage">
        <svg viewBox="0 0 140 82" className="cg-gauge-svg" aria-hidden="true">
          <path
            d="M 14 70 A 56 56 0 0 1 126 70"
            fill="none"
            stroke="var(--cg-track)"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path
            d="M 14 70 A 56 56 0 0 1 126 70"
            fill="none"
            stroke={color}
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={arcLen}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="cg-gauge-center">
          <strong style={{ color }}>{label}</strong>
        </div>
      </div>
      {sublabel && <span className="cg-gauge-sub">{sublabel}</span>}
    </div>
  );
}

export default function AuthenticityPanel({ imageDoc }) {
  const [showHeatmap, setShowHeatmap] = useState(false);

  if (!imageDoc?.authenticity) {
    return (
      <section className="card">
        <h2>Authenticity check</h2>
        <p className="empty-state">Authenticity check not available for this image.</p>
      </section>
    );
  }

  const auth = imageDoc.authenticity;
  const rawScore = Math.max(0, Math.min(1, Number(auth.score ?? 0)));
  const pct = Math.round(rawScore * 100);
  const aiCutoff = Number(auth.thresholds?.likely_ai_above ?? 0.7);
  const aiCutoffPct = Math.round(aiCutoff * 100);
  const incFr = Math.max(5, aiCutoffPct - 35);
  const aiFr = Math.max(5, 100 - aiCutoffPct);
  const vMeta = verdictLabel(auth.verdict);
  const isEnhanced = imageDoc.label === "enhanced";
  const isAiOnly = imageDoc.label === "ai-generated";
  const heatmapSrc =
    auth.heatmapUrl || (auth.heatmap_base64 ? `data:image/png;base64,${auth.heatmap_base64}` : "");

  return (
    <section className="card auth-panel-card">
      <div className="card-head">
        <div className="cg-head-with-icon">
          <div>
            <div className="cg-head-with-icon">
              <h2>{isEnhanced ? "Product pixels real - background AI-generated" : "Authenticity check"}</h2>
              <span
                className="cg-info-tip"
                title="Calibrated CLIP ViT-B/32 detector with 6×6 patch heatmap and EXIF/C2PA checks. Detectors are imperfect and should be read with Fidelity signals."
                aria-label="Authenticity check details"
              >
                <Info size={14} aria-hidden="true" />
              </span>
            </div>
            {isEnhanced && (
              <p className="muted-line">
                Whole-image detector score: {pct}% AI-likelihood ({vMeta.text.toLowerCase()})
              </p>
            )}
            {isAiOnly && (
              <p className="muted-line">
                Generated illustration (not a camera photograph) · Always labelled AI-generated
              </p>
            )}
          </div>
        </div>
        {heatmapSrc && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowHeatmap((prev) => !prev)}
          >
            <Eye size={14} aria-hidden="true" />
            <span>{showHeatmap ? "Hide heatmap overlay" : "Show heatmap overlay"}</span>
          </button>
        )}
      </div>

      <div className="cg-auth-visual-row">
        <SemicircleGauge
          pct={pct}
          color={vMeta.tone}
          label={vMeta.text}
          sublabel={`${pct}% AI score`}
        />

        <div className="cg-auth-band-compact">
          <div className="cg-auth-band-meta">
            <span>Detector scale ({pct}%)</span>
            <span className={`badge verdict-badge ${vMeta.cls}`}>{vMeta.text}</span>
          </div>
          <div
            className="auth-scale-bar cg-scale-sm"
            style={{ gridTemplateColumns: `35fr ${incFr}fr ${aiFr}fr` }}
            aria-label={`AI likelihood ${pct}%`}
          >
            <div className="band band-real" title="0–35%: Likely real">0–35%</div>
            <div className="band band-inconclusive" title={`35–${aiCutoffPct}%: Inconclusive`}>
              35–{aiCutoffPct}%
            </div>
            <div className="band band-ai" title={`${aiCutoffPct}–100%: Likely AI`}>
              &gt;{aiCutoffPct}% AI
            </div>
            <div className="band-marker" style={{ left: `${pct}%` }} title={`${pct}%`} />
          </div>
        </div>
      </div>

      {showHeatmap && heatmapSrc && (
        <div className="heatmap-panel-box">
          <img
            src={heatmapSrc}
            alt="6x6 patch authenticity heatmap overlay"
            className="heatmap-large-img"
            crossOrigin="anonymous"
          />
          <div className="heatmap-legend">
            <span className="legend-low">Low AI likelihood</span>
            <span className="legend-mid">Uncertain</span>
            <span className="legend-high">High AI (&gt;{aiCutoffPct}%)</span>
          </div>
        </div>
      )}

      <details className="cg-accordion">
        <summary className="cg-accordion-trigger">
          <span>Why this result?</span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="cg-accordion-body">
          {Array.isArray(auth.reasons) && auth.reasons.length > 0 && (
            <ul className="auth-reasons-list">
              {auth.reasons.map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          )}

          {auth.exif && (
            <div className="exif-box">
              <h4>EXIF &amp; C2PA provenance</h4>
              <p className="muted-line">
                {auth.exif.consistency_note || "No camera EXIF or software metadata found."} · C2PA:{" "}
                <strong>{auth.exif.c2pa_present ? "Detected" : "Not present"}</strong>
              </p>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
