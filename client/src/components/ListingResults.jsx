import { useState } from "react";
import { getExportUrl } from "../api.js";
import TrustCard from "./TrustCard.jsx";

const LANG_TABS = [
  { code: "en", label: "English", fontClass: "" },
  { code: "hi", label: "हिन्दी", fontClass: "font-devanagari" },
  { code: "kn", label: "ಕನ್ನಡ", fontClass: "font-kannada" },
];

function formatLabelBadge(label) {
  if (label === "enhanced") return "Enhanced";
  if (label === "ai-generated") return "AI-generated";
  if (label === "original") return "Original";
  return label || "Output";
}

function formatTimingName(key) {
  const map = {
    facts: "Facts extraction",
    branches: "Parallel branches",
    image_branch: "Image branch",
    text_branch: "Text branch (EN)",
    hi: "Hindi translation",
    kn: "Kannada translation",
    all_3_langs: "All 3 languages",
    saving: "Saving",
    total: "Total",
  };
  return map[key] || key.replace(/_/g, " ");
}

export default function ListingResults({ product, jobError, onRetryLanguage }) {
  const [activeLang, setActiveLang] = useState("en");
  const [retryingLang, setRetryingLang] = useState("");
  const [retryErr, setRetryErr] = useState("");

  const images = Array.isArray(product.images) ? product.images : [];
  const inputImage =
    images.find((img) => img.role === "input") ||
    (Array.isArray(product.inputImages) && product.inputImages[0]
      ? { url: product.inputImages[0], label: "original", role: "input" }
      : null);
  const outputImages = images.filter(
    (img) => img.role === "packshot" || img.role === "generated"
  );
  const outputImage = outputImages[0] || null;
  const trustCards = Array.isArray(product.trustCards) ? product.trustCards : [];
  const trustCardByImageId = new Map(
    trustCards.map((card) => [String(card.imageId), card])
  );

  const listings = Array.isArray(product.listings) ? product.listings : [];
  const listingByLang = new Map(listings.map((item) => [item.lang, item]));
  const activeListing = listingByLang.get(activeLang) || null;
  const activeTabMeta = LANG_TABS.find((t) => t.code === activeLang) || LANG_TABS[0];
  const enDoc = listingByLang.get("en");
  const claims = Array.from(
    new Map(
      listings
        .flatMap((doc) => (Array.isArray(doc.claims) ? doc.claims : []))
        .map((c) => [`${c.lang || "en"}:${c.text}`, c])
    ).values()
  );

  const omittedFacts = Array.isArray(product.omitted_facts) ? product.omitted_facts : [];
  const failedLanguages = Array.isArray(product.failed_languages) ? product.failed_languages : [];
  const warnings = Array.isArray(product.warnings) ? product.warnings : [];
  const timings = product.timings && typeof product.timings === "object" ? product.timings : {};
  const isPartial = product.status === "partial";
  const hasListings = listings.length > 0;
  const qualityScore = typeof enDoc?.qualityScore === "number" ? enDoc.qualityScore : null;
  const qualityReasons = Array.isArray(enDoc?.qualityReasons) ? enDoc.qualityReasons : [];
  const isFallbackDraft = enDoc?.generatedBy === "fallback";

  async function handleRetry(lang) {
    if (!onRetryLanguage) return;
    setRetryingLang(lang);
    setRetryErr("");
    try {
      const targetDoc = listingByLang.get(lang);
      await onRetryLanguage(targetDoc?._id || product._id, lang);
    } catch (err) {
      setRetryErr(err.message || `Retry for ${lang} failed.`);
    } finally {
      setRetryingLang("");
    }
  }

  return (
    <div className="results-column">
      {(isPartial || jobError || failedLanguages.length > 0) && (
        <section className="card partial-banner" role="status">
          <div className="partial-header">
            <span className="badge badge-status status-conflicted">
              {isPartial ? "Partial result" : "Notice"}
            </span>
            <strong>
              {failedLanguages.length > 0
                ? `${failedLanguages.map((l) => (l === "hi" ? "Hindi" : l === "kn" ? "Kannada" : l)).join(" & ")} took longer than expected. Use Retry below or view available outputs.`
                : "Some steps completed with fallback or warnings."}
            </strong>
          </div>
          {failedLanguages.length > 0 && (
            <div className="retry-row">
              {failedLanguages.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={retryingLang === lang}
                  onClick={() => handleRetry(lang)}
                >
                  {retryingLang === lang
                    ? "Retrying..."
                    : `Retry ${lang === "hi" ? "Hindi" : lang === "kn" ? "Kannada" : lang}`}
                </button>
              ))}
            </div>
          )}
          {retryErr && <p className="row-error">{retryErr}</p>}
          {(jobError || warnings.length > 0) && (
            <details className="raw-details">
              <summary>Details</summary>
              <p className="partial-detail">
                {[jobError, ...warnings].filter(Boolean).join(" | ")}
              </p>
            </details>
          )}
        </section>
      )}

      {outputImage && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>Generated image</h2>
              {outputImage.role === "packshot" && (
                <p className="muted-line">
                  Background is AI-generated; the product pixels are unchanged
                </p>
              )}
            </div>
            <span
              className={`badge image-badge label-${outputImage.label || "enhanced"}`}
            >
              {formatLabelBadge(outputImage.label)}
            </span>
          </div>

          {outputImage.flagged && (
            <div className="flagged-banner" role="alert">
              <strong>Flagged for review</strong>
              {Array.isArray(outputImage.reason_codes) && outputImage.reason_codes.length > 0 && (
                <span> — Reason codes: {outputImage.reason_codes.join(", ")}</span>
              )}
            </div>
          )}

          {outputImages.map((outImg, idx) => {
            const matchedCard =
              trustCardByImageId.get(String(outImg._id)) || {
                imageId: outImg._id,
                label: outImg.label,
                fidelity: outImg.fidelity,
                alignment: outImg.alignment,
                authenticity: outImg.authenticity,
                flagged: outImg.flagged,
                reason_codes: outImg.reason_codes,
              };
            return (
              <div key={outImg._id || idx} className="output-image-unit">
                {idx === 0 ? (
                  <div className={`image-compare ${inputImage ? "has-input" : ""}`}>
                    <figure className="output-figure">
                      <img
                        src={outImg.url}
                        alt={`Generated ${formatLabelBadge(outImg.label)} product`}
                        className="output-img-large"
                      />
                      <figcaption>
                        Output ({formatLabelBadge(outImg.label)})
                      </figcaption>
                    </figure>

                    {inputImage && (
                      <figure className="input-figure">
                        <img
                          src={inputImage.url}
                          alt="Original uploaded product"
                          className="input-img-side"
                        />
                        <figcaption>Original input</figcaption>
                      </figure>
                    )}
                  </div>
                ) : (
                  <figure className="output-figure">
                    <img
                      src={outImg.url}
                      alt={`Generated ${formatLabelBadge(outImg.label)} product`}
                      className="output-img-large"
                    />
                  </figure>
                )}

                {outImg.authenticity && (
                  <div className="honest-auth-box">
                    <div className="trust-block-head">
                      <strong>Image authenticity assessment</strong>
                      <span
                        className={`badge verdict-badge ${
                          outImg.authenticity.verdict === "likely_real"
                            ? "verdict-real"
                            : outImg.authenticity.verdict === "likely_ai"
                              ? "verdict-ai"
                              : "verdict-inconclusive"
                        }`}
                      >
                        {String(outImg.authenticity.verdict || "inconclusive").replace("_", " ")} (
                        {Number(outImg.authenticity.score ?? 0).toFixed(2)})
                      </span>
                    </div>
                    {Array.isArray(outImg.authenticity.reasons) && (
                      <ul className="auth-reasons-mini">
                        {outImg.authenticity.reasons.map((r, rIdx) => (
                          <li key={rIdx}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <TrustCard card={matchedCard} />
              </div>
            );
          })}
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <div>
            <div className="title-with-badges">
              <h2>Multilingual listing</h2>
              {isFallbackDraft && (
                <span className="badge badge-status status-conflicted" title="Generated via deterministic template after LLM fallback">
                  Basic draft
                </span>
              )}
              {qualityScore !== null && (
                <span
                  className={`badge ${qualityScore >= 75 ? "badge-claim claim-supported" : "badge-claim claim-unsupported"}`}
                  title={qualityReasons.join("; ")}
                >
                  Quality {qualityScore}/100
                </span>
              )}
            </div>
            <p className="muted-line">Verified catalog copy across English, हिन्दी & ಕನ್ನಡ</p>
          </div>
          <div className="export-actions">
            <a
              href={hasListings ? getExportUrl(product._id, "csv") : undefined}
              download={`catalog-genius-${product._id}-csv.csv`}
              className={`btn btn-secondary btn-sm ${!hasListings ? "btn-disabled" : ""}`}
              aria-disabled={!hasListings}
              onClick={(e) => {
                if (!hasListings) e.preventDefault();
              }}
            >
              Download CSV
            </a>
            <a
              href={hasListings ? getExportUrl(product._id, "shopify") : undefined}
              download={`catalog-genius-${product._id}-shopify.csv`}
              className={`btn btn-primary btn-sm ${!hasListings ? "btn-disabled" : ""}`}
              aria-disabled={!hasListings}
              onClick={(e) => {
                if (!hasListings) e.preventDefault();
              }}
            >
              Download Shopify CSV
            </a>
          </div>
        </div>

        <div className="lang-tabs" role="tablist" aria-label="Listing languages">
          {LANG_TABS.map((tab) => {
            const doc = listingByLang.get(tab.code);
            const available = Boolean(doc);
            const failed = failedLanguages.includes(tab.code);
            const isFallbackModel = doc?.status === "fallback-model";
            return (
              <button
                key={tab.code}
                type="button"
                role="tab"
                aria-selected={activeLang === tab.code}
                className={`lang-tab ${tab.fontClass} ${activeLang === tab.code ? "active" : ""}`}
                onClick={() => setActiveLang(tab.code)}
              >
                {tab.label}
                {available && !failed && (
                  <span
                    className={`tab-status-dot ${isFallbackModel ? "dot-fallback" : "dot-ok"}`}
                    title={isFallbackModel ? `Fallback model (${doc.modelUsed || ""})` : "OK"}
                  />
                )}
                {failed && !available && <span className="tab-dot-fail" title="Failed">!</span>}
              </button>
            );
          })}
        </div>

        {activeListing ? (
          <div className={`listing-panel ${activeTabMeta.fontClass}`}>
            <div className="listing-field">
              <span className="listing-label">Category</span>
              <span className="badge badge-category">{activeListing.category}</span>
            </div>

            <div className="listing-field">
              <span className="listing-label">Title</span>
              <h3 className="listing-title">{activeListing.title}</h3>
            </div>

            <div className="listing-field">
              <span className="listing-label">Bullets</span>
              <ul className="listing-bullets">
                {(activeListing.bullets || []).map((bullet, idx) => (
                  <li key={idx}>{bullet}</li>
                ))}
              </ul>
            </div>

            <div className="listing-field">
              <span className="listing-label">Description</span>
              <p className="listing-desc">{activeListing.description}</p>
            </div>

            {activeListing.attributes && Object.keys(activeListing.attributes).length > 0 && (
              <div className="listing-field">
                <span className="listing-label">Attributes</span>
                <dl className="attr-grid">
                  {Object.entries(activeListing.attributes).map(([k, v]) => (
                    <div key={k} className="attr-row">
                      <dt>{k}</dt>
                      <dd>{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {Array.isArray(activeListing.tags) && activeListing.tags.length > 0 && (
              <div className="listing-field">
                <span className="listing-label">Tags</span>
                <div className="tag-list">
                  {activeListing.tags.map((tag, idx) => (
                    <span key={idx} className="tag-chip">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="empty-state">
            {failedLanguages.includes(activeLang) ? (
              <div className="missing-lang-box">
                <span>
                  {activeTabMeta.label} translation did not complete yet.
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={retryingLang === activeLang}
                  onClick={() => handleRetry(activeLang)}
                >
                  {retryingLang === activeLang
                    ? "Retrying..."
                    : `Retry ${activeTabMeta.label}`}
                </button>
              </div>
            ) : (
              `No ${activeTabMeta.label} listing is available for this product.`
            )}
          </div>
        )}

        {qualityReasons.length > 0 && (
          <div className="quality-reasons-box">
            <strong>Listing quality notes:</strong> {qualityReasons.join(" · ")}
          </div>
        )}

        {omittedFacts.length > 0 && (
          <div className="omitted-box">
            <strong>Omitted conflicted facts:</strong> {omittedFacts.join(", ")}
          </div>
        )}
      </section>

      {claims.length > 0 && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>Claim check</h2>
              <p className="muted-line">
                Every claim in the English listing verified against Product Facts
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="facts-table claims-table">
              <thead>
                <tr>
                  <th>Lang</th>
                  <th>Claim</th>
                  <th>Status</th>
                  <th>Source fact</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((claim, idx) => (
                  <tr key={idx}>
                    <td>
                      <span className="badge badge-category">
                        {(claim.lang || "en").toUpperCase()}
                      </span>
                    </td>
                    <td>{claim.text}</td>
                    <td>
                      <span className={`badge badge-claim claim-${claim.status || "unsupported"}`}>
                        {claim.status || "unsupported"}
                      </span>
                    </td>
                    <td>{claim.fact_key || "—"}</td>
                    <td>{claim.action_taken || (claim.status === "supported" ? "kept" : "removed")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {Object.keys(timings).length > 0 && (
        <section className="card timing-card">
          <h3>Job timings</h3>
          <div className="timing-grid">
            {Object.entries(timings).map(([k, val]) => (
              <div key={k} className="timing-item">
                <span className="timing-key">{formatTimingName(k)}</span>
                <span className="timing-val">{Number(val).toFixed(2)}s</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
