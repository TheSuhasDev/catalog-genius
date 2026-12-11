import { forwardRef, useEffect, useState } from "react";
import { toPng } from "html-to-image";
import QRCode from "qrcode";

function labelMeta(label) {
  if (label === "enhanced") return { text: "Enhanced", cls: "label-enhanced" };
  if (label === "ai-generated") return { text: "AI-generated", cls: "label-ai-generated" };
  return { text: "Original", cls: "label-original" };
}

function verdictMeta(verdict) {
  if (verdict === "likely_real") return { text: "Likely real", cls: "verdict-real" };
  if (verdict === "likely_ai") return { text: "Likely AI", cls: "verdict-ai" };
  return { text: "Inconclusive", cls: "verdict-inconclusive" };
}

function FixedNotice({ label }) {
  // Permanent, non-removable disclosure notice required on every Trust Card.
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

const TrustCard = forwardRef(function TrustCard({ card, showLink = true, showDownload = true }, ref) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [internalRefEl, setInternalRefEl] = useState(null);

  const publicId = card?.publicId || "";
  const fullVerifyUrl =
    card?.verifyUrl ||
    (typeof window !== "undefined" && publicId ? `${window.location.origin}/verify/${publicId}` : "");

  useEffect(() => {
    let active = true;
    if (!fullVerifyUrl) {
      setQrDataUrl("");
      return undefined;
    }
    QRCode.toDataURL(fullVerifyUrl, { width: 92, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fullVerifyUrl]);

  if (!card) return null;

  const badge = labelMeta(card.label);
  const auth = card.authenticity || null;
  const authBadge = auth ? verdictMeta(auth.verdict) : null;
  const fidelity = card.fidelity || null;
  const alignment = card.alignment || null;
  const reasonCodes =
    Array.isArray(card.reason_codes) && card.reason_codes.length > 0
      ? card.reason_codes
      : Array.isArray(fidelity?.reason_codes)
        ? fidelity.reason_codes
        : [];

  async function handleCopy() {
    if (!fullVerifyUrl) return;
    try {
      await navigator.clipboard.writeText(fullVerifyUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleDownloadPng() {
    if (!internalRefEl) return;
    try {
      const dataUrl = await toPng(internalRefEl, {
        cacheBust: true,
        backgroundColor: "#2a211d",
      });
      const link = document.createElement("a");
      link.download = `trust-card-${publicId || "preview"}.png`;
      link.href = dataUrl;
      link.click();
    } catch {
      // Ignore transient canvas taint
    }
  }

  return (
    <article
      ref={(node) => {
        setInternalRefEl(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      className="trust-card"
    >
      <div className="trust-card-top">
        <div className="trust-brand">
          <span className="trust-kicker">Catalog Genius Trust Card</span>
          {publicId && <span className="trust-id">ID: {publicId}</span>}
          {typeof card.signatureValid === "boolean" && (
            <span
              className={`badge ${
                card.signatureValid ? "badge-claim claim-supported" : "badge-claim claim-contradicted"
              }`}
              title="HMAC-SHA256 over image hash, label, fidelity/alignment, authenticity, and timestamp"
            >
              {card.signatureValid ? "Signature valid" : "Card or image has been changed"}
            </span>
          )}
        </div>
        <div className="trust-top-right">
          <span className={`badge image-badge ${badge.cls}`}>{badge.text}</span>
          {qrDataUrl && (
            <img src={qrDataUrl} alt={`QR for ${publicId}`} className="trust-qr" />
          )}
        </div>
      </div>

      <FixedNotice label={card.label} />

      <div className="trust-sections">
        {fidelity && (
          <div className="trust-block">
            <div className="trust-block-head">
              <strong>Fidelity gate</strong>
              <span
                className={`badge ${fidelity.passed ? "badge-claim claim-supported" : "badge-claim claim-contradicted"}`}
              >
                {fidelity.passed ? "Passed" : "Flagged"}
              </span>
            </div>
            <div className="trust-metrics">
              <span title="Printed label OCR match vs source (pass threshold >= 0.95)">
                Text:{" "}
                <strong>
                  {typeof fidelity.text_similarity === "number"
                    ? fidelity.text_similarity.toFixed(2)
                    : String(fidelity.text_similarity || "n/a")}
                </strong>
              </span>
              <span title="DINOv2 silhouette/shape cosine similarity (pass threshold >= 0.90)">
                Shape:{" "}
                <strong>
                  {typeof fidelity.shape_similarity === "number"
                    ? fidelity.shape_similarity.toFixed(2)
                    : "n/a"}
                </strong>
              </span>
              <span title="Mean CIEDE2000 colour delta over product pixels (pass threshold <= 5.0)">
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
              <span
                className={`badge ${alignment.passed ? "badge-claim claim-supported" : "badge-claim claim-unsupported"}`}
              >
                {alignment.passed ? "Passed" : "Flagged"}
              </span>
            </div>
            <div className="trust-metrics">
              <span title="CLIP image-text similarity">
                CLIP score: <strong>{Number(alignment.score || 0).toFixed(3)}</strong>
              </span>
              <span title="Margin above unrelated distractor items (threshold >= 0.02)">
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
                  AI-likelihood: <strong>{Math.round(Number(auth.score ?? 0) * 100)}%</strong>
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

      {showLink && publicId && (
        <div className="trust-card-footer">
          <a href={`/verify/${publicId}`} target="_blank" rel="noreferrer" className="trust-verify-link">
            {fullVerifyUrl}
          </a>
          <div className="inline-actions">
            <button type="button" className="btn btn-secondary btn-xs" onClick={handleCopy}>
              {copied ? "Copied!" : "Copy verify link"}
            </button>
            {showDownload && (
              <button type="button" className="btn btn-secondary btn-xs" onClick={handleDownloadPng}>
                Download PNG
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
});

export default TrustCard;
