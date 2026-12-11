import { useState } from "react";

function verdictLabel(verdict) {
  if (verdict === "likely_real") return { text: "Likely real", cls: "verdict-real" };
  if (verdict === "likely_ai") return { text: "Likely AI", cls: "verdict-ai" };
  return { text: "Inconclusive", cls: "verdict-inconclusive" };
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
  const heatmapSrc = auth.heatmapUrl || (auth.heatmap_base64 ? `data:image/png;base64,${auth.heatmap_base64}` : "");

  return (
    <section className="card auth-panel-card">
      <div className="card-head">
        <div>
          <h2>Authenticity check</h2>
          <p className="muted-line">
            CLIP ViT-B/32 calibrated detector with 6×6 patch heatmap and EXIF check
          </p>
        </div>
        {heatmapSrc && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setShowHeatmap((prev) => !prev)}
          >
            {showHeatmap ? "Hide heatmap overlay" : "Show heatmap overlay"}
          </button>
        )}
      </div>

      {isEnhanced && (
        <div className="enhanced-provenance-box">
          <div>
            <span className="prov-dot prov-real" />
            <strong>Product pixels:</strong> unchanged from your uploaded photo
          </div>
          <div>
            <span className="prov-dot prov-bg" />
            <strong>Background:</strong> AI-generated scene
          </div>
          <div>
            <span className="prov-dot prov-check" />
            <strong>Whole-image check:</strong> {vMeta.text.toLowerCase()} ({pct}% AI-likelihood)
          </div>
        </div>
      )}

      {isAiOnly && (
        <div className="enhanced-provenance-box">
          <div>
            <span className="prov-dot prov-ai" />
            <strong>Generated illustration:</strong> Not a camera photograph — always labelled AI-generated
          </div>
        </div>
      )}

      <div className="auth-bar-block">
        <div className="auth-bar-header">
          <span>
            AI-likelihood <strong>{pct}%</strong>
          </span>
          {!isEnhanced && (
            <span className={`badge verdict-badge ${vMeta.cls}`}>{vMeta.text}</span>
          )}
          {isEnhanced && (
            <span className="badge badge-category">Whole-image: {vMeta.text}</span>
          )}
        </div>

        <div
          className="auth-scale-bar"
          style={{ gridTemplateColumns: `35fr ${incFr}fr ${aiFr}fr` }}
          aria-label={`AI likelihood ${pct}%`}
        >
          <div className="band band-real" title="0–35%: Likely real">0–35% Real</div>
          <div
            className="band band-inconclusive"
            title={`35–${aiCutoffPct}%: Inconclusive`}
          >
            35–{aiCutoffPct}% Inconclusive
          </div>
          <div className="band band-ai" title={`${aiCutoffPct}–100%: Likely AI`}>
            {aiCutoffPct}–100% Likely AI
          </div>
          <div className="band-marker" style={{ left: `${pct}%` }} title={`${pct}%`} />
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
            <span className="legend-high">High AI likelihood (&gt;{aiCutoffPct}%)</span>
          </div>
        </div>
      )}

      {Array.isArray(auth.reasons) && auth.reasons.length > 0 && (
        <ul className="auth-reasons-list">
          {auth.reasons.map((r, idx) => (
            <li key={idx}>{r}</li>
          ))}
        </ul>
      )}

      {auth.exif && (
        <div className="exif-box">
          <h4>EXIF &amp; C2PA signals</h4>
          <p className="muted-line">
            {auth.exif.consistency_note || "No camera EXIF or software metadata found."} · C2PA:{" "}
            <strong>{auth.exif.c2pa_present ? "Detected" : "Not present"}</strong>
          </p>
        </div>
      )}
    </section>
  );
}
