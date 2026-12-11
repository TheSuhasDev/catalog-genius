import { useEffect, useRef, useState } from "react";
import { toPng } from "html-to-image";
import { getVerifyCard, reportTrustCard } from "../api.js";
import TrustCard from "./TrustCard.jsx";

export default function VerifyPage({ publicId }) {
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Inaccurate authenticity verdict");
  const [reportDetails, setReportDetails] = useState("");
  const [reportEmail, setReportEmail] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [reporting, setReporting] = useState(false);
  const captureRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const data = await getVerifyCard(publicId);
        if (!cancelled) setCard(data);
      } catch (err) {
        if (!cancelled) setError(err.message || "Trust Card not found.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [publicId]);

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures cleanly
    }
  }

  async function handleDownloadPng() {
    if (!captureRef.current) return;
    setDownloading(true);
    try {
      const dataUrl = await toPng(captureRef.current, {
        cacheBust: true,
        backgroundColor: "#2a211d",
      });
      const link = document.createElement("a");
      link.download = `trust-card-${publicId}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      setError(err.message || "Could not export Trust Card PNG.");
    } finally {
      setDownloading(false);
    }
  }

  async function handleSubmitReport(e) {
    e.preventDefault();
    setReporting(true);
    setReportStatus("");
    try {
      const resp = await reportTrustCard(publicId, {
        reason: reportReason,
        details: reportDetails,
        reporterEmail: reportEmail,
      });
      setReportStatus(resp.message || "Report / appeal recorded for review.");
      setReportDetails("");
      setReportOpen(false);
    } catch (err) {
      setError(err.message || "Failed to submit report.");
    } finally {
      setReporting(false);
    }
  }

  if (loading) {
    return (
      <div className="cg-app cg-verify-app">
        <div className="cg-ambient" aria-hidden="true" />
        <main className="verify-standalone">
          <div className="card">Loading Trust Card...</div>
        </main>
      </div>
    );
  }

  if (error && !card) {
    return (
      <div className="cg-app cg-verify-app">
        <div className="cg-ambient" aria-hidden="true" />
        <main className="verify-standalone">
          <div className="card error-banner" role="alert">
            <span className="error-text">{error}</span>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="cg-app cg-verify-app">
      <div className="cg-ambient" aria-hidden="true" />
      <main className="verify-standalone">
        <header className="verify-brand-bar card">
          <div className="cg-brand-text">
            <strong>CATALOG GENIUS</strong>
            <small>by AKATSUKI LABS · Public Provenance Verification</small>
          </div>
          <span className="badge badge-category">Read-only Trust Card</span>
        </header>
        <div className="verify-toolbar">
        {typeof card?.signatureValid === "boolean" && (
          <span
            className={`badge ${
              card.signatureValid ? "badge-claim claim-supported" : "badge-claim claim-contradicted"
            }`}
          >
            {card.signatureValid ? "Signature valid (HMAC-SHA256)" : "Card or image has been changed"}
          </span>
        )}
        <button type="button" className="btn btn-secondary" onClick={handleCopyLink}>
          {copied ? "Verify link copied!" : "Copy verify link"}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleDownloadPng}
          disabled={downloading}
        >
          {downloading ? "Rendering PNG..." : "Download card as PNG"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setReportOpen((p) => !p)}
        >
          Report / appeal
        </button>
      </div>

      {reportStatus && (
        <div className="card partial-banner" role="status" style={{ marginBottom: "1rem" }}>
          <strong>{reportStatus}</strong>
        </div>
      )}

      {reportOpen && (
        <form className="card report-form" onSubmit={handleSubmitReport}>
          <h3>Report or appeal Trust Card</h3>
          <label className="field">
            <span className="listing-label">Reason</span>
            <select
              className="input"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
            >
              <option value="Inaccurate authenticity verdict">Inaccurate authenticity verdict</option>
              <option value="Seller photo incorrectly flagged">Seller photo incorrectly flagged</option>
              <option value="Product drift or misleading claim">Product drift or misleading claim</option>
              <option value="Other">Other</option>
            </select>
          </label>
          <label className="field">
            <span className="listing-label">Details</span>
            <textarea
              className="textarea"
              rows={2}
              placeholder="Explain why you are appealing or reporting this card..."
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="listing-label">Email (optional)</span>
            <input
              type="email"
              className="input"
              placeholder="you@example.com"
              value={reportEmail}
              onChange={(e) => setReportEmail(e.target.value)}
            />
          </label>
          <div className="inline-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={reporting}>
              {reporting ? "Submitting..." : "Submit report"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setReportOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="error-banner" role="alert" style={{ marginBottom: "1rem" }}>
          <span className="error-text">{error}</span>
        </div>
      )}

      <div ref={captureRef} className="verify-capture-box card">
        {card?.imageUrl && (
          <div className="verify-image-wrap">
            <img
              src={card.imageUrl}
              alt={`Verified ${card.label} product`}
              className="verify-main-img"
              crossOrigin="anonymous"
            />
          </div>
        )}
        <TrustCard card={card} showLink={false} />
      </div>
    </main>
    </div>
  );
}
