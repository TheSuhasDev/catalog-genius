import { useRef, useState } from "react";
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

  const canSubmit =
    !disabled &&
    !isSubmitting &&
    (images.length > 0 || description.trim().length > 0);

  function handleFileChange(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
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

  function handleFormSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setValidationError("");
    onSubmit();
  }

  return (
    <form className="card form-card" onSubmit={handleFormSubmit}>
      <div className="form-grid">
        <div className="field">
          <div className="field-header">
            <label className="label">Product photos (up to 3)</label>
            <span className="hint">JPG, PNG, WebP · max 8 MB each</span>
          </div>

          <div className="thumbs-row">
            {images.map((item) => (
              <div className="thumb-card" key={item.id}>
                <img
                  src={item.previewUrl}
                  alt={item.file.name}
                  className="thumb-img"
                />
                <div className="thumb-meta">
                  <span className="thumb-name" title={item.file.name}>
                    {item.file.name}
                  </span>
                  <span className="thumb-size">{formatBytes(item.file.size)}</span>
                  {item.width > 0 && (
                    <span className="thumb-size">{item.width}×{item.height} px</span>
                  )}
                </div>
                {Array.isArray(item.tips) && item.tips.length > 0 && (
                  <div className="thumb-tips" title={item.tips.join(" ")}>
                    {item.tips[0]}
                  </div>
                )}
                <button
                  type="button"
                  className="thumb-remove"
                  onClick={() => onRemoveImage(item.id)}
                  disabled={disabled || isSubmitting}
                  aria-label={`Remove ${item.file.name}`}
                >
                  Remove
                </button>
              </div>
            ))}

            {images.length < MAX_FILES && (
              <button
                type="button"
                className="upload-tile"
                onClick={() => inputRef.current?.click()}
                disabled={disabled || isSubmitting}
              >
                <span className="upload-plus">+</span>
                <span>
                  {images.length === 0
                    ? "Add photos"
                    : `Add photo (${images.length}/${MAX_FILES})`}
                </span>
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
        </div>

        <div className="field">
          <div className="field-header">
            <label htmlFor="listing-description" className="label">
              Short description
            </label>
            <span className="hint">Optional if photos are provided</span>
          </div>
          <textarea
            id="listing-description"
            className="textarea"
            rows={5}
            placeholder="e.g. Organic Green Tea 200 g tin, loose leaf, packed in Japan"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            disabled={disabled || isSubmitting}
          />
        </div>
      </div>

      {validationError && (
        <p className="inline-error" role="alert">
          {validationError}
        </p>
      )}

      <div className="form-actions form-actions-between">
        {onToggleForceDrift && (
          <label className="drift-toggle-label" title="Demonstrate fidelity gate catching shape/colour drift with 2 retries">
            <input
              type="checkbox"
              checked={forceDriftTest}
              onChange={(e) => onToggleForceDrift(e.target.checked)}
              disabled={disabled || isSubmitting}
            />
            <span>Demo: Force-drift fidelity test mode</span>
          </label>
        )}
        <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
          {isSubmitting ? "Creating listing..." : "Create"}
        </button>
      </div>
    </form>
  );
}
