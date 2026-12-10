import { useState } from "react";

function formatLabelBadge(label) {
  if (label === "enhanced") return "Enhanced";
  if (label === "ai-generated") return "AI-generated";
  if (label === "original") return "Original";
  return label || "Output";
}

export default function ImagePanel({
  inputImage,
  outputImage,
  approved = false,
  refinementCount = 0,
  maxRefinements = 3,
  onRegenerateImage,
  onRerunFidelity,
  onApprove,
  onRefine,
  regenerating = false,
}) {
  const [sliderPos, setSliderPos] = useState(50);
  const [selectedStyle, setSelectedStyle] = useState(outputImage?.style || "studio_white");
  const [resolution, setResolution] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [rerunningFid, setRerunningFid] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeText, setChangeText] = useState("");
  const [refining, setRefining] = useState(false);
  const [refineMsg, setRefineMsg] = useState(null);

  if (!outputImage) {
    return (
      <section className="card">
        <h2>Image studio</h2>
        <p className="empty-state">Generating product image...</p>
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
            <h2>Generated image</h2>
            <span className={`badge image-badge label-${outputImage.label || "enhanced"}`}>
              {formatLabelBadge(outputImage.label)}
            </span>
          </div>
          {outputImage.role === "packshot" ? (
            <p className="muted-line">
              Background is AI-generated; the product pixels are unchanged
            </p>
          ) : (
            <p className="muted-line">
              Generated illustration from Product Facts (not a camera photograph)
            </p>
          )}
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
    </section>
  );
}
