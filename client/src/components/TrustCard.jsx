import { forwardRef, useState } from "react";

function labelMeta(label) {
  if (label === "enhanced") {
    return { text: "Enhanced", cls: "label-enhanced" };
  }
  if (label === "ai-generated") {
    return { text: "AI-generated", cls: "label-ai-generated" };
  }
  return { text: "Original", cls: "label-original" };
}

function verdictMeta(verdict) {
  if (verdict === "likely_real") return { text: "Likely real", cls: "verdict-real" };
  if (verdict === "likely_ai") return { text: "Likely AI", cls: "verdict-ai" };
  return { text: "Inconclusive", cls: "verdict-inconclusive" };
}

function FixedNotice({ label }) {
  // This notice is permanent and cannot be disabled by any prop or setting.
  if (label === "enhanced") {
    return (
      <div className="trust-fixed-notice notice-enhanced">
        This image contains an AI-generated background
      </div>
    );
  }
  if (label === "ai-generated") {
    return (
      <div className="trust-fixed-notice notice-ai">
        This image is AI-generated
      </div>
    );
  }
  return (
    <div className="trust-fixed-notice notice-original">
      Original product image
    </div>
  );
}

const TrustCard = forwardRef(function TrustCard({ card, showLink = true }, ref) {
  const [copied, setCopied] = useState(false);

  if (!card) return null;

  const badge = labelMeta(card.label);
  const auth = card.authenticity || null;
  const authBadge = auth ? verdictMeta(auth.verdict) : null;
  const verifyPath = card.publicId ? `/verify/${card.publicId}` : "";
  const fullVerifyUrl =
    typeof window !== "undefined" && verifyPath ? `${window.location.origin}${verifyPath}` : verifyPath;

  async function handleCopy() {
    if (!fullVerifyUrl) return;
    try {
      await navigator.clipboard.writeText(fullVerifyUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard unavailable
    }
  }

  const fidelity = card.fidelity || null;
  const alignment = card.alignment || null;
  const reasonCodes = Array.isArray(card.reason_codes) && card.reason_codes.length > 0
    ? card.reason_codes
    : Array.isArray(fidelity?.reason_codes)
      ? fidelity.reason_codes
      : [];

  return (
    <article ref={ref} className="trust-card">
      <div className="trust-card-top">
        <div className="trust-brand">
          <span className="trust-kicker">Catalog Genius Trust Card</span>
          {card.publicId && <span className="trust-id">ID: {card.publicId}</span>}
        </div>
        <span className={`badge image-badge ${badge.cls}`}>{badge.text}</span>
      </div>

      <FixedNotice label={card.label} />

      <div className="trust-sections">
        {fidelity && (
          <div className="trust-block">
            <div className="trust-block-head">
              <strong>Fidelity gate</strong>
              <span className={`badge ${fidelity.passed ? "badge-claim claim-supported" : "badge-claim claim-contradicted"}`}>
                {fidelity.passed ? "Passed" : "Flagged"}
              </span>
            </div>
            <div className="trust-metrics">
              <span>
                Text:{" "}
                <strong>
                  {typeof fidelity.text_similarity === "number"
                    ? fidelity.text_similarity.toFixed(2)
                    : String(fidelity.text_similarity || "n/a")}
                </strong>
              </span>
              <span>
                Shape:{" "}
                <strong>
                  {typeof fidelity.shape_similarity === "number"
                    ? fidelity.shape_similarity.toFixed(2)
                    : "n/a"}
                </strong>
              </span>
              <span>
                Colour ΔE:{" "}
                <strong>
                  {typeof fidelity.colour_delta_e === "number"
                    ? fidelity.colour_delta_e.toFixed(2)
                    : "n/a"}
                </strong>
              </span>
            </div>
            {reasonCodes.length > 0 && (
              <div className="trust-codes">Reason codes: {reasonCodes.join(", ")}</div>
            )}
          </div>
        )}

        {!fidelity && alignment && (
          <div className="trust-block">
            <div className="trust-block-head">
              <strong>Text-image alignment</strong>
              <span className={`badge ${alignment.passed ? "badge-claim claim-supported" : "badge-claim claim-unsupported"}`}>
                {alignment.passed ? "Passed" : "Flagged"}
              </span>
            </div>
            <div className="trust-metrics">
              <span>
                CLIP score: <strong>{Number(alignment.score || 0).toFixed(3)}</strong>
              </span>
              <span>
                Margin: <strong>{Number(alignment.margin || 0).toFixed(3)}</strong>
              </span>
              <span>
                OCR checked: <strong>{alignment.ocr_checked ? "Yes" : "Skipped"}</strong>
              </span>
            </div>
            {reasonCodes.length > 0 && (
              <div className="trust-codes">Reason codes: {reasonCodes.join(", ")}</div>
            )}
          </div>
        )}

        {auth && (
          <div className="trust-block trust-auth-block">
            <div className="trust-auth-info">
              <div className="trust-block-head">
                <strong>Authenticity check</strong>
                <span className={`badge verdict-badge ${authBadge.cls}`}>{authBadge.text}</span>
              </div>
              <div className="trust-metrics">
                <span>
                  Score: <strong>{Number(auth.score ?? 0).toFixed(2)}</strong>
                </span>
              </div>
              {Array.isArray(auth.reasons) && auth.reasons.length > 0 && (
                <p className="trust-auth-note">{auth.reasons[0]}</p>
              )}
            </div>

            {auth.heatmapUrl && (
              <a
                href={auth.heatmapUrl}
                target="_blank"
                rel="noreferrer"
                className="trust-heatmap-link"
                title="Open authenticity heatmap"
              >
                <img
                  src={auth.heatmapUrl}
                  alt="Authenticity heatmap thumbnail"
                  className="trust-heatmap-thumb"
                  crossOrigin="anonymous"
                />
              </a>
            )}
          </div>
        )}
      </div>

      {showLink && card.publicId && (
        <div className="trust-card-footer">
          <a href={verifyPath} className="trust-verify-link">
            Public link: /verify/{card.publicId}
          </a>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy verify link"}
          </button>
        </div>
      )}
    </article>
  );
});

export default TrustCard;
