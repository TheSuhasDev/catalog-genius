import { useEffect, useState } from "react";
import { Eye, Info, ShieldAlert, ShieldCheck, ShieldQuestion, UploadCloud } from "lucide-react";
import { authenticateImage } from "../api.js";

function verdictBadgeMeta(verdict) {
  if (verdict === "likely_real") {
    return { label: "Likely real", cls: "verdict-real" };
  }
  if (verdict === "likely_ai") {
    return { label: "Likely AI", cls: "verdict-ai" };
  }
  return { label: "Inconclusive", cls: "verdict-inconclusive" };
}

export default function CheckImagePage() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [showHeatmap, setShowHeatmap] = useState(true);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function handleFileChange(e) {
    const selected = e.target.files?.[0];
    if (!selected) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    setError("");
    setResult(null);

    setLoading(true);
    try {
      const data = await authenticateImage(selected);
      setResult(data);
      setShowHeatmap(true);
    } catch (err) {
      setError(err.message || "Failed to analyze image.");
    } finally {
      setLoading(false);
    }
  }

  const badge = result ? verdictBadgeMeta(result.verdict) : null;
  const aiCutoffPct = Math.round(Number(result?.thresholds?.likely_ai_above ?? 0.7) * 100);
  const heatmapSrc =
    result?.heatmap_base64 ? `data:image/png;base64,${result.heatmap_base64}` : "";

  return (
    <div className="check-page cg-check-page">
      <section className="card cg-check-upload-card">
        <div className="card-head">
          <div className="cg-head-with-icon">
            <h2>Check any image</h2>
            <span
              className="cg-info-tip"
              title="Upload any product photo or web image (JPG/PNG/WebP, max 8 MB) to inspect AI authenticity likelihood, 6×6 patch heatmap, and EXIF/C2PA signals."
              aria-label="Check any image help"
            >
              <Info size={14} aria-hidden="true" />
            </span>
          </div>
        </div>

        <label className="upload-drop cg-check-drop">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            disabled={loading}
          />
          <UploadCloud size={20} aria-hidden="true" />
          <span>{loading ? "Analyzing image..." : file ? `Selected: ${file.name}` : "Choose an image to analyze"}</span>
        </label>

        {error && (
          <div className="error-banner" role="alert" style={{ marginTop: "1rem" }}>
            <span className="error-text">{error}</span>
          </div>
        )}
      </section>

      {result && (
        <section className="card auth-result-card">
          <div className="cg-check-hero-row">
            <div
              className="cg-metric cg-check-verdict-tile"
              data-tone={result.verdict === "likely_real" ? "teal" : undefined}
            >
              <div className="cg-metric-head">
                <span>Authenticity verdict</span>
                <span className="cg-metric-icon" aria-hidden="true">
                  {result.verdict === "likely_real" ? (
                    <ShieldCheck size={15} />
                  ) : result.verdict === "likely_ai" ? (
                    <ShieldAlert size={15} />
                  ) : (
                    <ShieldQuestion size={15} />
                  )}
                </span>
              </div>
              <strong className="cg-metric-value">{badge.label}</strong>
              <span className="cg-metric-caption">
                AI likelihood {Math.round(Number(result.score || 0) * 100)}% (score{" "}
                {Number(result.score).toFixed(2)})
                {typeof result.seconds === "number" ? ` · ${result.seconds.toFixed(2)}s` : ""}
              </span>
            </div>

            <div className="cg-check-meta-actions">
              <div className="auth-verdict-row">
                <span className={`badge verdict-badge ${badge.cls}`}>{badge.label}</span>
                <span className="muted-line">
                  Bands: 0–35% Real · 35–{aiCutoffPct}% Inconclusive · &gt;{aiCutoffPct}% Likely AI
                </span>
              </div>
              {heatmapSrc && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowHeatmap((prev) => !prev)}
                >
                  <Eye size={14} aria-hidden="true" />
                  <span>{showHeatmap ? "Show original image" : "Show heatmap overlay"}</span>
                </button>
              )}
            </div>
          </div>

          <div className="auth-result-grid">
            <figure className="auth-preview-fig">
              <img
                src={showHeatmap && heatmapSrc ? heatmapSrc : previewUrl}
                alt={showHeatmap ? "Authenticity heatmap overlay" : "Uploaded image"}
                className="output-img-large"
              />
              <figcaption>
                {showHeatmap && heatmapSrc
                  ? `6×6 tile authenticity heatmap overlay (red >${aiCutoffPct}% AI likelihood)`
                  : "Original uploaded image"}
              </figcaption>
            </figure>

            <div className="auth-details-col">
              <h3>Reasons</h3>
              <ul className="auth-reasons-list">
                {(result.reasons || []).map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>

              {result.exif && (
                <div className="exif-box">
                  <h4>EXIF &amp; C2PA provenance signals</h4>
                  {result.exif.has_camera_exif ? (
                    <p>
                      Camera Make/Model:{" "}
                      {[result.exif.make, result.exif.model].filter(Boolean).join(" ")}
                      {result.exif.software ? ` · Software: ${result.exif.software}` : ""}
                    </p>
                  ) : (
                    <p>No camera Make/Model EXIF metadata detected.</p>
                  )}
                  {result.exif.consistency_note && (
                    <p className="muted-line">EXIF check: {result.exif.consistency_note}</p>
                  )}
                  <p className="muted-line">
                    C2PA Content Credentials:{" "}
                    <strong>{result.exif.c2pa_present ? "Present" : "Not present"}</strong>
                    {result.exif.c2pa_note ? ` — ${result.exif.c2pa_note}` : ""}
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
