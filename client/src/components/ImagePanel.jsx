import { useState } from "react";
import { Info } from "lucide-react";
import VoiceInputButton from "./VoiceInputButton.jsx";

function formatLabelBadge(label) {
  if (label === "enhanced") return "Enhanced";
  if (label === "ai-generated") return "AI-generated";
  if (label === "original") return "Original";
  return label || "Output";
}

function styleLabel(style) {
  if (style === "wooden_table") return "Warm wooden table";
  if (style === "marble_counter") return "Marble / festive";
  return "Clean studio";
}

export default function ImagePanel({
  inputImage,
  outputImage,
  variantImages = [],
  genericComparison = null,
  approved = false,
  refinementCount = 0,
  maxRefinements = 3,
  onRegenerateImage,
  onRerunFidelity,
  onCompareGeneric,
  onGenerateVariants,
  onSelectVariant,
  onApprove,
  onRefine,
  regenerating = false,
  imageError = "",
}) {
  const [sliderPos, setSliderPos] = useState(50);
  const [selectedStyle, setSelectedStyle] = useState(outputImage?.style || "studio_white");
  const [resolution, setResolution] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [rerunningFid, setRerunningFid] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [compareErr, setCompareErr] = useState("");
  const [loadingVariants, setLoadingVariants] = useState(false);
  const [selectingId, setSelectingId] = useState("");
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeText, setChangeText] = useState("");
  const [refining, setRefining] = useState(false);
  const [refineMsg, setRefineMsg] = useState(null);

  if (!outputImage) {
    return (
      <section className="card">
        <h2>Image studio</h2>
        {imageError ? (
          <div className="flagged-banner" role="alert">
            <strong>Image unavailable:</strong> {imageError}
          </div>
        ) : (
          <p className="empty-state">Generating product image...</p>
        )}
      </section>
    );
  }

  async function handleDownloadPng() {
    setDownloading(true);
    try {
      const resp = await fetch(outputImage.url);
      const blob = await resp.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `catalog-genius-${outputImage.label || "output"}.png`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch {
      window.open(outputImage.url, "_blank", "noopener,noreferrer");
    } finally {
      setDownloading(false);
    }
  }

  const pixelTest = outputImage.pixel_test;

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <div className="title-with-badges">
            <h2>Image studio</h2>
            <span className={`badge image-badge label-${outputImage.label || "enhanced"}`}>
              {formatLabelBadge(outputImage.label)}
            </span>
            <span
              className="cg-info-tip"
              title={
                outputImage.role === "packshot"
                  ? "Background is AI-generated; the product pixels remain unchanged (verified via 0-diff pixel check & Fidelity Gate)."
                  : "Generated illustration from Product Facts (not a camera photograph); always labelled AI-generated."
              }
              aria-label="Image provenance details"
            >
              <Info size={14} aria-hidden="true" />
            </span>
          </div>
        </div>

        <div className="export-actions">
          <select
            className="input input-style-select"
            aria-label="Background style"
            value={selectedStyle}
            onChange={(e) => setSelectedStyle(e.target.value)}
            disabled={regenerating}
          >
            <option value="studio_white">Clean studio</option>
            <option value="wooden_table">Warm wooden table</option>
            <option value="marble_counter">Marble / festive</option>
          </select>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onRegenerateImage?.(selectedStyle)}
            disabled={regenerating}
          >
            {regenerating ? "Regenerating..." : "Regenerate"}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleDownloadPng}
            disabled={downloading}
          >
            {downloading ? "Downloading..." : "Download PNG"}
          </button>
          {approved ? (
            <span className="badge badge-claim claim-supported">Image approved (locked)</span>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onApprove?.("image")}
                disabled={refining || regenerating}
              >
                Approve image
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setRefineMsg(null);
                  setChangeOpen((p) => !p);
                }}
                disabled={refining || refinementCount >= maxRefinements}
              >
                Request change ({refinementCount}/{maxRefinements})
              </button>
            </>
          )}
        </div>
      </div>

      {outputImage.background_source === "stored_fallback" && (
        <div className="partial-banner inline-partial" role="status">
          Using a stored background because the image service is at its daily limit
        </div>
      )}

      {outputImage.flagged && (
        <div className="flagged-banner" role="alert">
          <div className="flagged-row">
            <div>
              <strong>Flagged for review</strong>
              {Array.isArray(outputImage.reason_codes) && outputImage.reason_codes.length > 0 && (
                <span> — Reason codes: {outputImage.reason_codes.join(", ")}</span>
              )}
            </div>
            {outputImage.role === "packshot" && onRerunFidelity && (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                disabled={rerunningFid}
                onClick={async () => {
                  setRerunningFid(true);
                  try {
                    await onRerunFidelity();
                  } finally {
                    setRerunningFid(false);
                  }
                }}
              >
                {rerunningFid ? "Checking..." : "Re-run fidelity"}
              </button>
            )}
          </div>
        </div>
      )}

      {changeOpen && !approved && (
        <form
          className="refine-box"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!changeText.trim()) return;
            setRefining(true);
            setRefineMsg(null);
            try {
              const res = await onRefine?.({ request: changeText.trim(), target: "image" });
              if (res?.declined) {
                setRefineMsg({ type: "declined", text: res.reason });
              } else {
                setRefineMsg({
                  type: "ok",
                  text: `Applied revision (round ${res?.refinementCount || refinementCount + 1}/${maxRefinements}).`,
                });
                setChangeText("");
                setChangeOpen(false);
              }
            } catch (err) {
              setRefineMsg({ type: "error", text: err.message || "Refinement failed." });
            } finally {
              setRefining(false);
            }
          }}
        >
          <div className="inline-editor">
            <input
              type="text"
              className="input input-wide"
              placeholder={
                outputImage.role === "packshot"
                  ? 'e.g. "Switch background to warm wooden table" (product pixels cannot be altered)'
                  : 'e.g. "Show brass diya on a clean white studio backdrop"'
              }
              value={changeText}
              onChange={(e) => setChangeText(e.target.value)}
              disabled={refining}
              aria-label="Request image change"
            />
            <VoiceInputButton
              onTranscript={(spoken) =>
                setChangeText((prev) => (prev ? `${prev} ${spoken}` : spoken))
              }
              disabled={refining}
            />
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={refining || !changeText.trim()}
            >
              {refining ? "Applying..." : "Apply change"}
            </button>
          </div>
        </form>
      )}

      {refineMsg && (
        <div
          className={`refine-feedback ${refineMsg.type === "declined" || refineMsg.type === "error" ? "refine-declined" : "refine-ok"}`}
          role="status"
        >
          {refineMsg.type === "declined" && <strong>Request declined: </strong>}
          {refineMsg.text}
        </div>
      )}

      {inputImage ? (
        <div className="compare-slider-wrap">
          <div className="compare-stage">
            <img
              src={outputImage.url}
              alt="Output packshot"
              className="compare-img compare-img-after"
              crossOrigin="anonymous"
              onLoad={(e) =>
                setResolution(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)
              }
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
            <span className="compare-pill pill-after">{formatLabelBadge(outputImage.label)}</span>
          </div>
          <label className="compare-range-row">
            <span>Before / After slider</span>
            <input
              type="range"
              min="0"
              max="100"
              value={sliderPos}
              onChange={(e) => setSliderPos(Number(e.target.value))}
              aria-label="Before and after comparison slider"
            />
          </label>
        </div>
      ) : (
        <figure className="output-figure single-output-fig">
          <img
            src={outputImage.url}
            alt="AI generated product"
            className="output-img-large"
            crossOrigin="anonymous"
            onLoad={(e) =>
              setResolution(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)
            }
          />
        </figure>
      )}

      <div className="image-meta-strip">
        <span>
          Resolution: <strong>{resolution || "Loading..."}</strong>
        </span>
        {pixelTest && (
          <span>
            Product pixel identity:{" "}
            <strong>
              {pixelTest.passed
                ? `Exact match (0 / ${pixelTest.total_pixels} differing pixels)`
                : `${pixelTest.differing_pixels} differing pixels`}
            </strong>
          </span>
        )}
      </div>

      <div className="image-demo-actions">
        {inputImage && onCompareGeneric && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={comparing}
            onClick={async () => {
              setComparing(true);
              setCompareErr("");
              try {
                await onCompareGeneric();
              } catch (err) {
                setCompareErr(err.message || "Comparison failed.");
              } finally {
                setComparing(false);
              }
            }}
          >
            {comparing
              ? "Running generic AI tool..."
              : genericComparison?.genericUrl
                ? "Refresh generic AI comparison"
                : "Compare with a generic AI tool"}
          </button>
        )}

        {onGenerateVariants && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loadingVariants}
            onClick={async () => {
              setLoadingVariants(true);
              try {
                await onGenerateVariants();
              } finally {
                setLoadingVariants(false);
              }
            }}
          >
            {loadingVariants ? "Building 3 styles..." : "Generate 3 background variants"}
          </button>
        )}
      </div>

      {compareErr && <p className="row-error">{compareErr}</p>}

      {genericComparison?.genericUrl && (
        <div className="generic-compare-box">
          <div className="card-head">
            <div className="cg-head-with-icon">
              <h3>Anchored Packshot vs. Generic AI</h3>
              <span
                className="cg-info-tip"
                title="Both outputs run through the exact same Fidelity Gate and Authenticity detector."
                aria-label="Comparison info"
              >
                <Info size={14} aria-hidden="true" />
              </span>
            </div>
          </div>
          <div className="compare-cards-grid">
            <div className="compare-unit-card">
              <div className="compare-unit-head">
                <strong>Catalog Genius (Anchored)</strong>
                <span className={`badge ${outputImage.flagged ? "badge-claim claim-contradicted" : "badge-claim claim-supported"}`}>
                  {outputImage.fidelity ? (outputImage.fidelity.passed ? "Fidelity Passed" : "Fidelity Flagged") : "Enhanced"}
                </span>
              </div>
              <img src={outputImage.url} alt="Anchored packshot" className="compare-unit-img" />
              <div className="compare-unit-stats">
                {outputImage.fidelity && (
                  <>
                    <span>Shape: <strong>{Number(outputImage.fidelity.shape_similarity || 0).toFixed(2)}</strong></span>
                    <span>Colour ΔE: <strong>{Number(outputImage.fidelity.colour_delta_e || 0).toFixed(2)}</strong></span>
                  </>
                )}
                {outputImage.authenticity && (
                  <span>
                    Auth: <strong>{Math.round(Number(outputImage.authenticity.score || 0) * 100)}%</strong> ({outputImage.authenticity.verdict})
                  </span>
                )}
              </div>
            </div>

            <div className="compare-unit-card">
              <div className="compare-unit-head">
                <strong>Generic AI Generation</strong>
                <span
                  className={`badge ${
                    genericComparison.fidelity?.passed
                      ? "badge-claim claim-supported"
                      : "badge-claim claim-contradicted"
                  }`}
                >
                  {genericComparison.fidelity?.passed ? "Fidelity Passed" : "Fidelity Failed"}
                </span>
              </div>
              <img src={genericComparison.genericUrl} alt="Generic AI generation" className="compare-unit-img" />
              <div className="compare-unit-stats">
                {genericComparison.fidelity && (
                  <>
                    <span>Shape: <strong>{Number(genericComparison.fidelity.shape_similarity || 0).toFixed(2)}</strong></span>
                    <span>Colour ΔE: <strong>{Number(genericComparison.fidelity.colour_delta_e || 0).toFixed(2)}</strong></span>
                    {Array.isArray(genericComparison.fidelity.reason_codes) &&
                      genericComparison.fidelity.reason_codes.length > 0 && (
                        <span className="reason-pill">
                          Codes: {genericComparison.fidelity.reason_codes.join(", ")}
                        </span>
                      )}
                  </>
                )}
                {genericComparison.authenticity && (
                  <span>
                    Auth: <strong>{Math.round(Number(genericComparison.authenticity.score || 0) * 100)}%</strong> ({genericComparison.authenticity.verdict})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {Array.isArray(variantImages) && variantImages.length > 1 && (
        <div className="variants-strip-box">
          <h3>Background style variants</h3>
          <div className="variants-grid">
            {variantImages.map((vImg) => {
              const isActive = vImg._id === outputImage._id;
              return (
                <div key={vImg._id} className={`variant-card ${isActive ? "variant-active" : ""}`}>
                  <img src={vImg.url} alt={styleLabel(vImg.style)} className="variant-thumb" />
                  <div className="variant-meta">
                    <strong>{styleLabel(vImg.style)}</strong>
                    {vImg.fidelity && (
                      <span
                        className={`badge ${
                          vImg.fidelity.passed ? "badge-claim claim-supported" : "badge-claim claim-contradicted"
                        }`}
                      >
                        {vImg.fidelity.passed ? "Fidelity OK" : "Flagged"}
                      </span>
                    )}
                    {vImg.authenticity && (
                      <span className="muted-line">
                        AI {Math.round(Number(vImg.authenticity.score || 0) * 100)}%
                      </span>
                    )}
                  </div>
                  {isActive ? (
                    <span className="badge badge-category">Active packshot</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      disabled={selectingId === vImg._id}
                      onClick={async () => {
                        setSelectingId(vImg._id);
                        try {
                          await onSelectVariant?.(vImg._id);
                        } finally {
                          setSelectingId("");
                        }
                      }}
                    >
                      {selectingId === vImg._id ? "Switching..." : "Use this packshot"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
