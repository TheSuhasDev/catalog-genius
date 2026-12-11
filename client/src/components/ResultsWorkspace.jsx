import { useRef, useState } from "react";
import FactsTable from "./FactsTable.jsx";
import ImagePanel from "./ImagePanel.jsx";
import ListingPanel from "./ListingPanel.jsx";
import AuthenticityPanel from "./AuthenticityPanel.jsx";
import TrustCard from "./TrustCard.jsx";
import ExportPanel from "./ExportPanel.jsx";

const STEPS = [
  { key: "facts", num: 1, label: "Facts" },
  { key: "image", num: 2, label: "Image" },
  { key: "listing", num: 3, label: "Listing" },
  { key: "audit", num: 4, label: "Audit" },
  { key: "export", num: 5, label: "Export" },
];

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
  const [activeStep, setActiveStep] = useState("all");
  const trustCardRefs = useRef([]);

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
  const enDoc = listings.find((l) => l.lang === "en");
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

  const showSection = (key) => activeStep === "all" || activeStep === key;

  return (
    <div className="workspace-shell">
      <nav className="stepper-bar card" aria-label="Listing workflow steps">
        <button
          type="button"
          className={`stepper-pill ${activeStep === "all" ? "active" : ""}`}
          onClick={() => setActiveStep("all")}
        >
          All 5 steps
        </button>
        {STEPS.map((st) => (
          <button
            key={st.key}
            type="button"
            className={`stepper-pill ${activeStep === st.key ? "active" : ""} ${stepReady[st.key] ? "ready" : ""}`}
            onClick={() => setActiveStep(st.key)}
          >
            <span className="stepper-num">{stepReady[st.key] ? "✓" : st.num}</span>
            <span>{st.label}</span>
          </button>
        ))}
      </nav>

      <div className="workspace-two-col">
        <aside className="sticky-summary card">
          <div className="summary-thumb-wrap">
            {(outputImage?.url || inputImage?.url) ? (
              <img
                src={outputImage?.url || inputImage?.url}
                alt={displayName}
                className="summary-thumb"
              />
            ) : (
              <div className="summary-thumb-placeholder">Processing</div>
            )}
          </div>

          <div className="summary-title">{displayName}</div>
          <div className="summary-badges">
            <span className={`badge badge-status status-${product.status === "completed" ? "ok" : product.status === "partial" ? "conflicted" : "ok"}`}>
              {isGenerating ? "updating..." : product.status || "ready"}
            </span>
            {typeof enDoc?.qualityScore === "number" && (
              <span className="badge badge-claim claim-supported">
                Quality {enDoc.qualityScore}/100
              </span>
            )}
          </div>

          {typeof timings.total === "number" && (
            <div className="summary-meta-line">
              Total time: <strong>{timings.total.toFixed(2)}s</strong>
            </div>
          )}

          <div className="summary-meta-line">
            Refinements: <strong>{product?.refinementCount || 0} / {product?.maxRefinements || 3}</strong>
          </div>

          {product?.approved ? (
            <div className="badge badge-claim claim-supported">Approved &amp; locked</div>
          ) : (
            onApprove && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onApprove("all")}
              >
                Approve all &amp; lock
              </button>
            )
          )}

          <ul className="summary-jump-list">
            {STEPS.map((st) => (
              <li key={st.key}>
                <button
                  type="button"
                  className={`summary-jump-btn ${activeStep === st.key ? "active" : ""}`}
                  onClick={() => setActiveStep(st.key)}
                >
                  <span>{st.num}. {st.label}</span>
                  <span className={`jump-state ${stepReady[st.key] ? "done" : ""}`}>
                    {stepReady[st.key] ? "Ready" : isGenerating ? "Running" : "—"}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {Object.keys(timings).length > 0 && (
            <div className="summary-timings">
              <div className="summary-timings-title">Stage timings</div>
              {Object.entries(timings).map(([k, v]) => (
                <div key={k} className="summary-timing-row">
                  <span>{formatTimingName(k)}</span>
                  <strong>{Number(v).toFixed(2)}s</strong>
                </div>
              ))}
            </div>
          )}
        </aside>

        <div className="workspace-main-col">
          {jobError && product.status === "partial" && (
            <section className="card partial-banner" role="status">
              <strong>Partial completion:</strong>
              <details className="raw-details">
                <summary>Details</summary>
                <p className="partial-detail">{jobError}</p>
              </details>
            </section>
          )}

          {showSection("facts") && (
            <FactsTable
              product={product}
              onSaveFact={onSaveFact}
              onRegenerateListing={onRegenerateListing}
              regenerating={regeneratingListing}
            />
          )}

          {showSection("image") && (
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

          {showSection("listing") && (
            <ListingPanel
              product={product}
              onRetryLanguage={onRetryLanguage}
              onSaveListingEdit={onSaveListingEdit}
              onApprove={onApprove}
              onRefine={onRefine}
            />
          )}

          {showSection("audit") && (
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
                  <div className="card-head">
                    <div>
                      <h2>Claim check</h2>
                      <p className="muted-line">
                        Atomic claims across EN, HI &amp; KN verified against Product Facts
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
                            <td>
                              {claim.action_taken || (claim.status === "supported" ? "kept" : "removed")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          )}

          {showSection("export") && (
            <ExportPanel product={product} trustCardRefs={trustCardRefs} />
          )}
        </div>
      </div>
    </div>
  );
}
