import { useRef, useState } from "react";
import { FileText, ImagePlus, Info, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { formatBytes } from "../formatFact.js";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_FILES = 3;
const MAX_SIZE_BYTES = 8 * 1024 * 1024;

export default function ListingUploadForm({
  images,
  description,
  forceDriftTest = false,
  isSubmitting,
  disabled,
  onAddImages,
  onRemoveImage,
  onDescriptionChange,
  onToggleForceDrift,
  onSubmit,
}) {
  const inputRef = useRef(null);
  const [validationError, setValidationError] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  const canSubmit =
    !disabled &&
    !isSubmitting &&
    (images.length > 0 || description.trim().length > 0);

  function validateAndAdd(rawFiles) {
    const selected = Array.from(rawFiles || []);
    if (selected.length === 0) return;

    const remainingSlots = MAX_FILES - images.length;
    if (remainingSlots <= 0) {
      setValidationError("You can upload up to 3 photos.");
      return;
    }

    const validFiles = [];
    const errors = [];

    for (const file of selected) {
      if (!ALLOWED_TYPES.has(file.type)) {
        errors.push(`${file.name}: only JPG, PNG, or WebP images are allowed.`);
        continue;
      }
      if (file.size > MAX_SIZE_BYTES) {
        errors.push(`${file.name}: exceeds 8 MB limit.`);
        continue;
      }
      if (validFiles.length >= remainingSlots) {
        errors.push("Maximum 3 photos allowed; extra files were skipped.");
        break;
      }
      validFiles.push(file);
    }

    setValidationError(errors.join(" "));
    if (validFiles.length > 0) {
      onAddImages(validFiles);
    }
  }

  function handleFileChange(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    validateAndAdd(selected);
  }

  function handleDragEnter(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled && !isSubmitting && images.length < MAX_FILES) {
      setIsDragging(true);
    }
  }

  function handleDragOver(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled && !isSubmitting && images.length < MAX_FILES && !isDragging) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setIsDragging(false);
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (disabled || isSubmitting) return;
    const dropped = event.dataTransfer?.files;
    if (dropped && dropped.length > 0) {
      validateAndAdd(dropped);
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setValidationError("");
    onSubmit();
  }

  return (
    <form className="cg-upload-shell" onSubmit={handleFormSubmit}>
      <div className="cg-upload-grid">
        <section
          className={`cg-panel cg-drop-panel ${isDragging ? "is-dragging" : ""}`}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <header className="cg-panel-head">
            <div className="cg-head-with-icon">
              <span className="cg-tile-icon" aria-hidden="true">
                <ImagePlus size={16} />
              </span>
              <h2>Photos</h2>
              <span
                className="cg-info-tip"
                title="Upload 1–3 JPG, PNG, or WebP photos (max 8 MB each). Your real product pixels stay untouched in studio packshots."
                aria-label="Photo upload guidelines"
              >
                <Info size={14} aria-hidden="true" />
              </span>
            </div>
            <span className="cg-pill-tag">{images.length} / {MAX_FILES}</span>
          </header>

          <div className="cg-thumbs-grid">
            {images.map((item) => (
              <div className="cg-thumb-card" key={item.id}>
                <div className="cg-thumb-frame">
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="cg-thumb-img"
                  />
                </div>
                <div className="cg-thumb-meta">
                  <span className="cg-thumb-name" title={item.file.name}>
                    {item.file.name}
                  </span>
                  <div className="cg-thumb-specs-row">
                    <span className="cg-thumb-specs">
                      {formatBytes(item.file.size)}
                      {item.width > 0 ? ` · ${item.width}×${item.height}` : ""}
                    </span>
                    {Array.isArray(item.tips) && item.tips.length > 0 && (
                      <span
                        className="cg-info-tip cg-tip-warn"
                        title={item.tips.join(" ")}
                        aria-label={`Photo tip: ${item.tips.join(" ")}`}
                      >
                        <Info size={12} aria-hidden="true" />
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="cg-thumb-remove"
                  onClick={() => onRemoveImage(item.id)}
                  disabled={disabled || isSubmitting}
                  aria-label={`Remove ${item.file.name}`}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            ))}

            {images.length < MAX_FILES && (
              <button
                type="button"
                className={`cg-dropzone-tile ${images.length === 0 ? "is-wide" : ""}`}
                onClick={() => inputRef.current?.click()}
                disabled={disabled || isSubmitting}
              >
                <span className="cg-drop-icon" aria-hidden="true">
                  <UploadCloud size={22} />
                </span>
                <strong>
                  {isDragging
                    ? "Drop photos here"
                    : images.length === 0
                    ? "Drop 1–3 photos or click to browse"
                    : `Add (${images.length}/${MAX_FILES})`}
                </strong>
                <span className="cg-drop-sub">JPG, PNG, WebP · max 8 MB</span>
              </button>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="sr-only"
            onChange={handleFileChange}
            disabled={disabled || isSubmitting}
          />
        </section>

        <section className="cg-panel cg-desc-panel">
          <header className="cg-panel-head">
            <div className="cg-head-with-icon">
              <span className="cg-tile-icon" aria-hidden="true">
                <FileText size={16} />
              </span>
              <label htmlFor="listing-description" className="cg-label-heading">
                Description
              </label>
              <span
                className="cg-info-tip"
                title="Optional when photos are uploaded. Any brand, weight, pack size, or material entered here is merged with OCR and vision facts."
                aria-label="Description guidelines"
              >
                <Info size={14} aria-hidden="true" />
              </span>
            </div>
            <span className="cg-pill-tag">{description.trim().length} chars</span>
          </header>

          <textarea
            id="listing-description"
            className="textarea cg-desc-textarea"
            rows={6}
            placeholder="e.g. Organic Green Tea 200 g tin, loose leaf, packed in Japan"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            disabled={disabled || isSubmitting}
          />
        </section>
      </div>

      {validationError && (
        <div className="error-banner cg-upload-alert" role="alert">
          <span className="error-text">{validationError}</span>
        </div>
      )}

      <div className="cg-panel cg-submit-bar">
        {onToggleForceDrift ? (
          <label
            className="drift-toggle-label cg-drift-check"
            title="Demonstrate fidelity gate catching shape/colour drift with 2 retries"
          >
            <input
              type="checkbox"
              checked={forceDriftTest}
              onChange={(e) => onToggleForceDrift(e.target.checked)}
              disabled={disabled || isSubmitting}
            />
            <span>Demo: Force-drift fidelity test mode</span>
          </label>
        ) : (
          <span />
        )}

        <button type="submit" className="btn btn-primary cg-create-btn" disabled={!canSubmit}>
          <Sparkles size={15} aria-hidden="true" />
          <span>{isSubmitting ? "Creating listing..." : "Create"}</span>
        </button>
      </div>
    </form>
  );
}
