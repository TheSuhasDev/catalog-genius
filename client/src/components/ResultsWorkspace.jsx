import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  Info,
  Languages,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import FactsTable from "./FactsTable.jsx";
import ImagePanel from "./ImagePanel.jsx";
import ListingPanel from "./ListingPanel.jsx";
import AuthenticityPanel, { SemicircleGauge } from "./AuthenticityPanel.jsx";
import TrustCard from "./TrustCard.jsx";
import ExportPanel from "./ExportPanel.jsx";
import CostPanel from "./CostPanel.jsx";

const STEPS = [
  { key: "facts", num: 1, label: "Facts" },
  { key: "image", num: 2, label: "Image" },
  { key: "listing", num: 3, label: "Listing" },
  { key: "audit", num: 4, label: "Audit" },
  { key: "export", num: 5, label: "Export" },
];

const TAB_STORAGE_KEY = "cg_results_tab";

function loadSavedTab() {
  try {
    const val = localStorage.getItem(TAB_STORAGE_KEY);
    if (STEPS.some((s) => s.key === val)) return val;
  } catch {
    // Ignore storage errors
  }
  return "facts";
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

function shortClaimStatus(status) {
  const s = String(status || "unsupported").toLowerCase();
  if (s === "supported") return { text: "kept", cls: "claim-supported" };
  if (s === "contradicted") return { text: "removed", cls: "claim-contradicted" };
  return { text: "removed", cls: "claim-unsupported" };
}

export default function ResultsWorkspace({
  product,
  jobError,
  isGenerating = false,
  onSaveFact,
  onRegenerateListing,
  onRegenerateImage,
  onRerunFidelity,
  onCompareGeneric,
  onGenerateVariants,
  onSelectVariant,
  onApprove,
  onRefine,
  onRetryLanguage,
  onSaveListingEdit,
  regeneratingListing = false,
  regeneratingImage = false,
}) {
  const [activeTab, setActiveTab] = useState(loadSavedTab);
  const [sliderPos, setSliderPos] = useState(50);
  const [retryingLang, setRetryingLang] = useState("");
  const trustCardRefs = useRef([]);

  useEffect(() => {
    try {
      localStorage.setItem(TAB_STORAGE_KEY, activeTab);
    } catch {
      // Ignore storage errors
    }
  }, [activeTab]);

  const facts = Array.isArray(product?.facts) ? product.facts : [];
  const images = Array.isArray(product?.images) ? product.images : [];
  const inputImage =
    images.find((img) => img.role === "input") ||
    (Array.isArray(product?.inputImages) && product.inputImages[0]
      ? { url: product.inputImages[0], label: "original", role: "input" }
      : null);
  const outputImages = images.filter(
    (img) => img.role === "packshot" || img.role === "generated" || img.role === "packshot_variant"
  );
  const outputImage =
    images.find((img) => img.role === "packshot" || img.role === "generated") ||
    outputImages[0] ||
    null;

  const listings = Array.isArray(product?.listings) ? product.listings : [];
  const listingByLang = new Map(listings.map((item) => [item.lang, item]));
  const enDoc = listingByLang.get("en");
  const claims = Array.from(
    new Map(
      listings
        .flatMap((doc) => (Array.isArray(doc.claims) ? doc.claims : []))
        .map((c) => [`${c.lang || "en"}:${c.text}`, c])
    ).values()
  );

  const trustCards = Array.isArray(product?.trustCards) ? product.trustCards : [];
  const cardByImageId = new Map(trustCards.map((c) => [String(c.imageId), c]));
  const timings = product?.timings && typeof product.timings === "object" ? product.timings : {};

  const nameFact = facts.find((f) => f.key === "name" && f.value);
  const displayName = enDoc?.title || nameFact?.value || "Product listing";

  const stepReady = {
    facts: facts.length > 0,
    image: outputImages.length > 0,
    listing: listings.length > 0,
    audit: Boolean(outputImage?.authenticity || outputImage?.fidelity || claims.length > 0),
    export: listings.length > 0,
  };

  // Hero status tile data
  const fid = outputImage?.fidelity || null;
  const align = outputImage?.alignment || null;
  const fidHeadline = fid
    ? fid.passed
      ? "Passed"
      : "Flagged"
    : align
    ? align.passed
      ? "Aligned"
      : "Flagged"
    : outputImage
    ? "Ready"
    : "Pending";
  const fidScoreSub = fid
    ? `Shape ${typeof fid.shape_similarity === "number" ? fid.shape_similarity.toFixed(2) : "—"} · ΔE ${typeof fid.colour_delta_e === "number" ? fid.colour_delta_e.toFixed(1) : "—"}`
    : align
    ? `CLIP ${Number(align.score || 0).toFixed(3)}`
    : outputImage
    ? "Image output ready"
    : isGenerating
    ? "Building packshot..."
    : "No image";
  const fidTone = (fid && !fid.passed) || (align && !align.passed) || outputImage?.flagged ? "coral" : "teal";

  const auth = outputImage?.authenticity || null;
  const authPct = auth ? Math.round(Math.max(0, Math.min(1, Number(auth.score ?? 0))) * 100) : 0;
  const authVerdictWord = auth
    ? auth.verdict === "likely_real"
      ? "Likely real"
      : auth.verdict === "likely_ai"
      ? "Likely AI"
      : "Inconclusive"
    : "Pending";
  const authToneColor = auth
    ? auth.verdict === "likely_real"
      ? "var(--cg-teal)"
      : auth.verdict === "likely_ai"
      ? "var(--cg-coral)"
      : "var(--cg-ochre)"
    : "var(--cg-muted)";
  const isEnhanced = outputImage?.label === "enhanced";

  const keptCount = claims.filter((c) => c.status === "supported").length;
  const removedCount = claims.filter((c) => c.status === "unsupported" || c.status === "contradicted").length;

  const failedLanguages = Array.isArray(product?.failed_languages) ? product.failed_languages : [];
  const translationStatus = product?.translation_status || {};
  const readyLangs = ["en", "hi", "kn"].filter((l) => listingByLang.has(l));
  const pendingLangs = ["hi", "kn"].filter(
    (l) => translationStatus[l] === "pending" && !listingByLang.has(l)
  );
  const langSummaryText =
    readyLangs.length === 3
      ? "3 / 3 ready"
      : pendingLangs.length > 0
      ? `EN ready, ${pendingLangs.map((l) => l.toUpperCase()).join(" & ")} translating...`
      : failedLanguages.length > 0
      ? `EN ready, ${failedLanguages.map((l) => l.toUpperCase()).join(" and ")} failed`
      : `${readyLangs.length} / 3 ready`;

  async function handleTileRetry(lang) {
    if (!onRetryLanguage) return;
    setRetryingLang(lang);
    try {
      const targetDoc = listingByLang.get(lang);
      await onRetryLanguage(targetDoc?._id || product._id, lang);
    } finally {
      setRetryingLang("");
    }
  }

  return (
    <div className="workspace-shell cg-results-shell">
      {/* Compact error / partial / stored fallback banners (always visible when active) */}
      {jobError && product.status === "partial" && (
        <section className="partial-banner cg-compact-warn-line" role="status">
          <div className="partial-header">
            <AlertTriangle size={14} aria-hidden="true" />
            <strong>Partial completion</strong>
          </div>
          <details className="raw-details">
            <summary>Details</summary>
            <p className="partial-detail">{jobError}</p>
          </details>
        </section>
      )}

      {outputImage?.background_source === "stored_fallback" && (
        <div className="partial-banner cg-compact-warn-line" role="status">
          <AlertTriangle size={14} aria-hidden="true" /> Using a stored background because the image service is at its daily limit
        </div>
      )}

      {outputImage?.flagged && (
        <div className="flagged-banner cg-compact-warn-line" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            <strong>Flagged</strong>
            {Array.isArray(outputImage.reason_codes) && outputImage.reason_codes.length > 0
              ? `: ${outputImage.reason_codes.join(", ")}`
              : ""}
          </span>
        </div>
      )}

      {/* Top Hero Summary: Large Packshot/Slider (Left) + 4 Status Tiles (Right) */}
      <section className="cg-hero-grid">
        <div className="cg-panel cg-hero-media">
          <div className="cg-hero-media-head">
            <div className="cg-hero-title-group">
              <strong className="cg-hero-prod-title" title={displayName}>{displayName}</strong>
              <div className="summary-badges">
                {outputImage && (
                  <span className={`badge image-badge label-${outputImage.label || "enhanced"}`}>
                    {outputImage.label === "enhanced"
                      ? "Enhanced"
                      : outputImage.label === "ai-generated"
                      ? "AI-generated"
                      : "Original"}
                  </span>
                )}
                {outputImage?.pixel_test?.passed && (
                  <span className="badge badge-claim claim-supported" title="Real product pixels checked against cutout">
                    0 diff px
                  </span>
                )}
                {typeof enDoc?.qualityScore === "number" && (
                  <span className="badge badge-category">Quality {enDoc.qualityScore}/100</span>
                )}
              </div>
            </div>
            {product?.approved ? (
              <span className="badge badge-claim claim-supported">
                <Lock size={11} aria-hidden="true" /> Approved
              </span>
            ) : (
              onApprove && (
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => onApprove("all")}
                >
                  Approve all &amp; lock
                </button>
              )
            )}
          </div>

          {outputImage && inputImage ? (
            <div className="compare-slider-wrap cg-hero-slider">
              <div className="compare-stage">
                <img
                  src={outputImage.url}
                  alt="Output packshot"
                  className="compare-img compare-img-after"
                  crossOrigin="anonymous"
                />
                <div
                  className="compare-before-clip"
                  style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
                >
                  <img
                    src={inputImage.url}
                    alt="Original input"
                    className="compare-img compare-img-before"
                    crossOrigin="anonymous"
                  />
                </div>
                <div className="compare-divider" style={{ left: `${sliderPos}%` }} />
                <span className="compare-pill pill-before">Original</span>
                <span className="compare-pill pill-after">
                  {outputImage.label === "ai-generated" ? "AI-generated" : "Enhanced"}
                </span>
              </div>
              <label className="compare-range-row">
                <span>Before / After</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={sliderPos}
                  onChange={(e) => setSliderPos(Number(e.target.value))}
                  aria-label="Before and after packshot slider"
                />
              </label>
            </div>
          ) : outputImage ? (
            <figure className="single-output-fig cg-hero-single">
              <img
                src={outputImage.url}
                alt={displayName}
                className="output-img-large"
                crossOrigin="anonymous"
              />
            </figure>
          ) : inputImage ? (
            <figure className="single-output-fig cg-hero-single">
              <img src={inputImage.url} alt={displayName} className="output-img-large" />
            </figure>
          ) : (
            <div className="cg-hero-placeholder">
              {isGenerating ? "Generating image..." : "No image"}
            </div>
          )}
        </div>

        <div className="cg-hero-right">
          <div className="cg-status-tiles-grid">
            {/* Tile 1: Fidelity */}
            <article className={`cg-panel cg-status-tile tone-${fidTone}`}>
              <div className="cg-metric-head">
                <span>Fidelity</span>
                <span className="cg-metric-icon" aria-hidden="true">
                  <ShieldCheck size={14} />
                </span>
              </div>
              <strong className="cg-tile-big">{fidHeadline}</strong>
              <span className="cg-metric-caption">{fidScoreSub}</span>
            </article>

            {/* Tile 2: Authenticity */}
            <article className="cg-panel cg-status-tile cg-auth-tile">
              <div className="cg-metric-head">
                <span>Authenticity</span>
                <span
                  className="cg-info-tip"
                  title={
                    isEnhanced
                      ? "Product pixels remain real; background is AI-generated. Whole-image score shown below."
                      : "Calibrated CLIP ViT-B/32 authenticity score."
                  }
                  aria-label="Authenticity summary details"
                >
                  <Info size={13} aria-hidden="true" />
                </span>
              </div>
              {auth ? (
                <>
                  <SemicircleGauge
                    compact
                    pct={authPct}
                    color={authToneColor}
                    label={isEnhanced ? "Pixels real" : authVerdictWord}
                    sublabel={isEnhanced ? `Whole-image ${authPct}% (${authVerdictWord})` : `${authPct}% AI score`}
                  />
                </>
              ) : (
                <strong className="cg-tile-big">{isGenerating ? "..." : "—"}</strong>
              )}
            </article>

            {/* Tile 3: Claims */}
            <article className="cg-panel cg-status-tile">
              <div className="cg-metric-head">
                <span>Claims</span>
                <span className="cg-metric-icon" aria-hidden="true">
                  <FileCheck2 size={14} />
                </span>
              </div>
              <strong className="cg-tile-big">
                {claims.length > 0 ? `${keptCount} kept, ${removedCount} removed` : isGenerating ? "..." : "0 claims"}
              </strong>
              <span className="cg-metric-caption">
                {claims.length > 0 ? "Grounded against Product Facts" : "Claim verifier"}
              </span>
            </article>

            {/* Tile 4: Languages */}
            <article className={`cg-panel cg-status-tile ${failedLanguages.length > 0 ? "tone-coral" : ""}`}>
              <div className="cg-metric-head">
                <span>Languages</span>
                <span className="cg-metric-icon" aria-hidden="true">
                  <Languages size={14} />
                </span>
              </div>
              <strong className="cg-tile-big">{langSummaryText}</strong>
              {failedLanguages.length > 0 ? (
                <div className="cg-tile-retry-row">
                  {failedLanguages.map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      className="btn btn-secondary btn-xs"
                      disabled={retryingLang === lang}
                      onClick={() => handleTileRetry(lang)}
                    >
                      {retryingLang === lang
                        ? "..."
                        : `Retry ${lang === "hi" ? "Hindi" : lang === "kn" ? "Kannada" : lang}`}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="cg-metric-caption">
                  {pendingLangs.length > 0 ? "Translating in background" : "EN · हिन्दी · ಕನ್ನಡ"}
                </span>
              )}
            </article>
          </div>

          {/* 3 Compact Economics Tiles + Quick Meta */}
          <CostPanel compact refreshKey={product?._id || 1} />

          <div className="cg-panel cg-meta-strip-row">
            <span className="cg-pill-tag">
              <Sparkles size={12} aria-hidden="true" />
              Status: {isGenerating ? "updating" : product.status || "ready"}
            </span>
            <span className="cg-pill-tag">
              Refinements: {product?.refinementCount || 0} / {product?.maxRefinements || 3}
            </span>
            {typeof timings.total === "number" && (
              <span className="cg-pill-tag">Job: {timings.total.toFixed(2)}s</span>
            )}
            {Object.keys(timings).length > 0 && (
              <details className="cg-timings-pop">
                <summary>Timings</summary>
                <div className="cg-timings-menu">
                  {Object.entries(timings).map(([k, v]) => (
                    <div key={k} className="summary-timing-row">
                      <span>{formatTimingName(k)}</span>
                      <strong>{Number(v).toFixed(2)}s</strong>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>
      </section>

      {/* 5 Step Tabs (One tab shown at a time; remembers last selected tab) */}
      <nav className="stepper-bar card cg-tabs-nav" role="tablist" aria-label="Listing sections">
        {STEPS.map((st) => {
          const isActive = activeTab === st.key;
          return (
            <button
              key={st.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`stepper-pill ${isActive ? "active" : ""} ${stepReady[st.key] ? "ready" : ""}`}
              onClick={() => setActiveTab(st.key)}
            >
              <span className="stepper-num">
                {stepReady[st.key] ? <CheckCircle2 size={12} aria-hidden="true" /> : st.num}
              </span>
              <span>{st.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="cg-tab-panel" role="tabpanel">
        {activeTab === "facts" && (
          <FactsTable
            product={product}
            onSaveFact={onSaveFact}
            onRegenerateListing={onRegenerateListing}
            regenerating={regeneratingListing}
          />
        )}

        {activeTab === "image" && (
          <ImagePanel
            inputImage={inputImage}
            outputImage={outputImage}
            variantImages={outputImages}
            genericComparison={product?.genericComparison || null}
            approved={Boolean(product?.imageApproved || product?.approved)}
            refinementCount={Number(product?.refinementCount || 0)}
            maxRefinements={Number(product?.maxRefinements || 3)}
            onRegenerateImage={onRegenerateImage}
            onRerunFidelity={onRerunFidelity}
            onCompareGeneric={onCompareGeneric}
            onGenerateVariants={onGenerateVariants}
            onSelectVariant={onSelectVariant}
            onApprove={onApprove}
            onRefine={onRefine}
            regenerating={regeneratingImage}
            imageError={!isGenerating && !outputImage ? (jobError || "") : ""}
          />
        )}

        {activeTab === "listing" && (
          <ListingPanel
            product={product}
            onRetryLanguage={onRetryLanguage}
            onSaveListingEdit={onSaveListingEdit}
            onApprove={onApprove}
            onRefine={onRefine}
          />
        )}

        {activeTab === "audit" && (
          <div className="audit-stack">
            <AuthenticityPanel imageDoc={outputImage} />

            {outputImages.map((outImg, idx) => {
              const matched = cardByImageId.get(String(outImg._id)) || {
                imageId: outImg._id,
                label: outImg.label,
                fidelity: outImg.fidelity,
                alignment: outImg.alignment,
                authenticity: outImg.authenticity,
                flagged: outImg.flagged,
                reason_codes: outImg.reason_codes,
              };
              return (
                <TrustCard
                  key={outImg._id || idx}
                  ref={(el) => {
                    trustCardRefs.current[idx] = el;
                  }}
                  card={matched}
                />
              );
            })}

            {claims.length > 0 && (
              <section className="card">
                <div className="card-head cg-claims-summary-head">
                  <div className="cg-head-with-icon">
                    <h2>Claims</h2>
                    <span className="badge badge-claim claim-supported">{keptCount} kept</span>
                    <span className={`badge badge-claim ${removedCount > 0 ? "claim-contradicted" : "claim-supported"}`}>
                      {removedCount} removed
                    </span>
                  </div>
                </div>

                <details className="cg-accordion">
                  <summary className="cg-accordion-trigger">
                    <span>View claims ({claims.length})</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </summary>
                  <div className="cg-accordion-body">
                    <div className="table-wrap">
                      <table className="facts-table claims-table">
                        <thead>
                          <tr>
                            <th>Lang</th>
                            <th>Claim</th>
                            <th>Status</th>
                            <th>Fact</th>
                          </tr>
                        </thead>
                        <tbody>
                          {claims.map((claim, idx) => {
                            const shortSt = shortClaimStatus(claim.status);
                            return (
                              <tr key={idx}>
                                <td>
                                  <span className="badge badge-category">
                                    {(claim.lang || "en").toUpperCase()}
                                  </span>
                                </td>
                                <td>{claim.text}</td>
                                <td className="cg-claim-chip-cell">
                                  <span className={`badge badge-claim cg-claim-chip ${shortSt.cls}`}>
                                    {shortSt.text}
                                  </span>
                                </td>
                                <td>{claim.fact_key || "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>
              </section>
            )}
          </div>
        )}

        {activeTab === "export" && (
          <ExportPanel product={product} trustCardRefs={trustCardRefs} />
        )}
      </div>
    </div>
  );
}
