import { forwardRef, useEffect, useState } from "react";
import { toPng } from "html-to-image";
import { Copy, Download, ExternalLink, ShieldCheck } from "lucide-react";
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
    QRCode.toDataURL(fullVerifyUrl, { width: 84, margin: 1 })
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

  const fidelityTitle = fidelity
    ? `Text: ${typeof fidelity.text_similarity === "number" ? fidelity.text_similarity.toFixed(2) : fidelity.text_similarity || "n/a"} | Shape: ${typeof fidelity.shape_similarity === "number" ? fidelity.shape_similarity.toFixed(2) : "n/a"} | Colour ΔE: ${typeof fidelity.colour_delta_e === "number" ? fidelity.colour_delta_e.toFixed(2) : "n/a"}`
    : undefined;

  const alignmentTitle = alignment
    ? `CLIP: ${Number(alignment.score || 0).toFixed(3)} | Margin: ${Number(alignment.margin || 0).toFixed(3)}`
    : undefined;

  return (
    <article
      ref={(node) => {
        setInternalRefEl(node);
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      className="trust-card cg-trust-horizontal"
    >
      {qrDataUrl && (
        <div className="cg-trust-qr-col">
          <img src={qrDataUrl} alt={`QR for ${publicId}`} className="trust-qr" />
          {publicId && <span className="trust-id">{publicId}</span>}
        </div>
      )}

      <div className="cg-trust-main">
        <div className="cg-trust-head">
          <span className="trust-kicker">
            <ShieldCheck size={14} aria-hidden="true" />
            Catalog Genius Trust Card
          </span>
          {!qrDataUrl && publicId && <span className="trust-id">{publicId}</span>}
        </div>

        <div className="cg-trust-chips">
          <span className={`badge image-badge ${badge.cls}`}>{badge.text}</span>

          {typeof card.signatureValid === "boolean" && (
            <span
              className={`badge ${
                card.signatureValid ? "badge-claim claim-supported" : "badge-claim claim-contradicted"
              }`}
              title="HMAC-SHA256 over image hash, label, fidelity/alignment, authenticity, and timestamp"
            >
              {card.signatureValid ? "Signature valid" : "Signature mismatch"}
            </span>
          )}

          {fidelity && (
            <span
              className={`badge ${
                fidelity.passed ? "badge-claim claim-supported" : "badge-claim claim-contradicted"
              }`}
              title={fidelityTitle}
            >
              Fidelity: {fidelity.passed ? "Passed" : "Flagged"}
              {typeof fidelity.shape_similarity === "number" ? ` (${fidelity.shape_similarity.toFixed(2)})` : ""}
            </span>
          )}

          {!fidelity && alignment && (
            <span
              className={`badge ${
                alignment.passed ? "badge-claim claim-supported" : "badge-claim claim-unsupported"
              }`}
              title={alignmentTitle}
            >
              Alignment: {alignment.passed ? "Passed" : "Flagged"}
            </span>
          )}

          {auth && authBadge && (
            <span
              className={`badge verdict-badge ${authBadge.cls}`}
              title={Array.isArray(auth.reasons) ? auth.reasons[0] : undefined}
            >
              Auth: {authBadge.text} ({Math.round(Number(auth.score ?? 0) * 100)}%)
            </span>
          )}

          {reasonCodes.length > 0 && (
            <span className="badge badge-claim claim-contradicted">
              {reasonCodes.join(", ")}
            </span>
          )}
        </div>

        <FixedNotice label={card.label} />
      </div>

      {showLink && publicId && (
        <div className="cg-trust-actions">
          <button type="button" className="btn btn-secondary btn-xs" onClick={handleCopy}>
            <Copy size={12} aria-hidden="true" />
            <span>{copied ? "Copied!" : "Copy link"}</span>
          </button>
          {showDownload && (
            <button type="button" className="btn btn-primary btn-xs" onClick={handleDownloadPng}>
              <Download size={12} aria-hidden="true" />
              <span>Download PNG</span>
            </button>
          )}
          <a
            href={`/verify/${publicId}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-ghost btn-xs"
            title={fullVerifyUrl}
          >
            <ExternalLink size={12} aria-hidden="true" />
            <span>Open</span>
          </a>
        </div>
      )}
    </article>
  );
});

export default TrustCard;
