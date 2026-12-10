import { useEffect, useRef, useState } from "react";
import { toPng } from "html-to-image";
import { getVerifyCard } from "../api.js";
import TrustCard from "./TrustCard.jsx";

export default function VerifyPage({ publicId }) {
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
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
        backgroundColor: "#ffffff",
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

  if (loading) {
    return (
      <main className="verify-standalone">
        <div className="card">Loading Trust Card...</div>
      </main>
    );
  }

  if (error && !card) {
    return (
      <main className="verify-standalone">
        <div className="card error-banner" role="alert">
          <span className="error-text">{error}</span>
        </div>
      </main>
    );
  }

  return (
    <main className="verify-standalone">
      <div className="verify-toolbar">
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
      </div>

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
  );
}
