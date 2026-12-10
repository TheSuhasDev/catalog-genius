import { useState } from "react";
import { formatFactValue, formatSourceLabel } from "../formatFact.js";

const DEFAULT_CHIPS = [
  { key: "size_weight_quantity", label: "Weight / quantity", placeholder: "e.g. 200 g or 1 kg" },
  { key: "origin", label: "Origin", placeholder: "e.g. Kashmir, India" },
  { key: "variety_type", label: "Variety", placeholder: "e.g. Shimla Royal" },
  { key: "price", label: "Price", placeholder: "e.g. ₹149" },
  { key: "shelf_life", label: "Shelf life", placeholder: "e.g. 7 days" },
];

function SourceBadge({ source, confidence }) {
  const normalizedClass = source === "seller" ? "seller_text" : source;
  const pct = typeof confidence === "number" && confidence > 0 ? ` · ${Math.round(confidence * 100)}%` : "";
  return (
    <span className={`badge badge-source source-${normalizedClass}`} title={pct ? `Confidence ${pct}` : undefined}>
      {formatSourceLabel(source)}
      {pct}
    </span>
  );
}

function StatusBadge({ status }) {
  return <span className={`badge badge-status status-${status}`}>{status}</span>;
}

function FactRow({ fact, onSaveFact }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatFactValue(fact.value));
  const [missingDraft, setMissingDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [rowError, setRowError] = useState("");

  async function saveValue(nextValue) {
    const cleaned = typeof nextValue === "string" ? nextValue.trim() : nextValue;
    if (cleaned === "" || cleaned === null || cleaned === undefined) {
      setRowError("Enter a value before saving.");
      return;
    }
    setRowError("");
    setSaving(true);
    try {
      await onSaveFact(fact.key, cleaned, false);
      setEditing(false);
      setMissingDraft("");
    } catch (err) {
      setRowError(err.message || "Failed to update fact.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit() {
    setRowError("");
    setDraft(formatFactValue(fact.value));
    setEditing(true);
  }

  const formattedValue = formatFactValue(fact.value);
  const alternatives = Array.isArray(fact.alternatives) ? fact.alternatives : [];

  return (
    <tr className={`fact-row row-${fact.status}`}>
      <td className="col-key">{fact.key.replace(/_/g, " ")}</td>

      <td className="col-value">
        {editing ? (
          <div className="inline-editor stack-mobile">
            <input
              type="text"
              className="input input-wide"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={saving}
              aria-label={`Edit ${fact.key}`}
            />
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => saveValue(draft)}
                disabled={saving}
              >
                {saving ? "Saving..." : "Save"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditing(false);
                  setRowError("");
                }}
                disabled={saving}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : fact.status === "missing" ? (
          <div className="missing-editor">
            <div className="inline-editor">
              <input
                type="text"
                className="input input-wide"
                placeholder={`Enter ${fact.key.replace(/_/g, " ")}...`}
                value={missingDraft}
                onChange={(e) => setMissingDraft(e.target.value)}
                disabled={saving}
                aria-label={`Fill in ${fact.key}`}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => saveValue(missingDraft)}
                disabled={saving || !missingDraft.trim()}
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
            {fact.key === "brand" && (
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => saveValue("Unbranded / loose")}
                disabled={saving}
              >
                Unbranded / loose
              </button>
            )}
          </div>
        ) : fact.status === "conflicted" ? (
          <div className="conflict-box">
            <div className="conflict-option">
              <span className="value-text">{formattedValue || "—"}</span>
              <SourceBadge source={fact.source} confidence={fact.confidence} />
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => saveValue(fact.value)}
                disabled={saving}
              >
                Use this
              </button>
            </div>
            {alternatives.map((alt, idx) => {
              const altVal = alt && typeof alt === "object" && "value" in alt ? alt.value : alt;
              const altSrc = alt && typeof alt === "object" && alt.source ? alt.source : null;
              return (
                <div className="conflict-option conflict-alt" key={`${fact.key}-alt-${idx}`}>
                  <span className="value-text">{formatFactValue(altVal)}</span>
                  {altSrc && <SourceBadge source={altSrc} />}
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => saveValue(altVal)}
                    disabled={saving}
                  >
                    Pick
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="value-text" title={formattedValue}>
            {formattedValue || "—"}
          </span>
        )}

        {rowError && (
          <div className="row-error" role="alert">
            {rowError}
          </div>
        )}
      </td>

      <td className="col-source">
        <SourceBadge source={fact.source} confidence={fact.confidence} />
      </td>

      <td className="col-status">
        <StatusBadge status={fact.status} />
      </td>

      <td className="col-actions">
        {!editing && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={startEdit}
            disabled={saving}
          >
            Edit
          </button>
        )}
      </td>
    </tr>
  );
}

export default function FactsTable({
  product,
  onSaveFact,
  onRegenerateListing,
  regenerating = false,
}) {
  const facts = product?.facts || [];
  const presentKeys = new Set(
    facts.filter((f) => f.status !== "missing" && f.value).map((f) => f.key)
  );
  const askBackFacts = facts
    .filter((f) => f.status === "missing" || f.status === "conflicted")
    .map((f) => ({
      key: f.key,
      label: `${f.key.replace(/_/g, " ")} (${f.status})`,
      placeholder: `Enter ${f.key.replace(/_/g, " ")}...`,
      isConflict: f.status === "conflicted",
    }));

  const rawSuggestions = (
    Array.isArray(product?.missingDetailSuggestions) && product.missingDetailSuggestions.length > 0
      ? product.missingDetailSuggestions
      : DEFAULT_CHIPS
  ).filter((c) => !presentKeys.has(c.key));

  const seenChipKeys = new Set();
  const suggestions = [...askBackFacts, ...rawSuggestions].filter((c) => {
    if (seenChipKeys.has(c.key)) return false;
    seenChipKeys.add(c.key);
    return true;
  });

  const [activeChip, setActiveChip] = useState(null);
  const [chipVal, setChipVal] = useState("");
  const [chipSaving, setChipSaving] = useState(false);

  async function handleSaveChip(e) {
    e.preventDefault();
    if (!activeChip || !chipVal.trim()) return;
    setChipSaving(true);
    try {
      await onSaveFact(activeChip.key, chipVal.trim(), true);
      setActiveChip(null);
      setChipVal("");
    } finally {
      setChipSaving(false);
    }
  }

  return (
    <section className="card facts-card">
      <div className="facts-header">
        <div>
          <h2>Product Facts</h2>
          <p className="facts-sub">
            Review extracted facts, resolve conflicts, or add missing details.
          </p>
        </div>
        {product?.inputImages?.length > 0 && (
          <div className="saved-thumbs">
            {product.inputImages.map((url, idx) => (
              <img key={url} src={url} alt={`Product ${idx + 1}`} className="saved-thumb" />
            ))}
          </div>
        )}
      </div>

      {product?.listingOutOfDate && (
        <div className="outdated-banner" role="status">
          <span>Facts updated — listing is out of date.</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onRegenerateListing}
            disabled={regenerating}
          >
            {regenerating ? "Regenerating..." : "Regenerate listing"}
          </button>
        </div>
      )}

      {facts.length === 0 ? (
        <p className="empty-state">No facts were returned for this product.</p>
      ) : (
        <div className="table-wrap">
          <table className="facts-table facts-table-fixed">
            <thead>
              <tr>
                <th className="col-key">Key</th>
                <th className="col-value">Value</th>
                <th className="col-source">Source</th>
                <th className="col-status">Status</th>
                <th className="col-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {facts.map((fact) => (
                <FactRow key={fact.key} fact={fact} onSaveFact={onSaveFact} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(product?.insufficientFacts || suggestions.length > 0) && (
        <div className="detail-chips-box">
          <div className="detail-chips-label">
            Ask-back &amp; missing details (click to fill and update listing):
          </div>
          <div className="detail-chips-row">
            {suggestions.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className={`chip-btn ${activeChip?.key === chip.key ? "active" : ""}`}
                onClick={() => {
                  setActiveChip(chip);
                  setChipVal("");
                }}
              >
                + {chip.label}
              </button>
            ))}
          </div>
          {activeChip && (
            <form className="chip-inline-form" onSubmit={handleSaveChip}>
              <input
                type="text"
                className="input input-wide"
                placeholder={activeChip.placeholder || `Enter ${activeChip.label.toLowerCase()}...`}
                value={chipVal}
                onChange={(e) => setChipVal(e.target.value)}
                disabled={chipSaving}
                autoFocus
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={chipSaving || !chipVal.trim()}
              >
                {chipSaving ? "Adding..." : "Save & update listing"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setActiveChip(null)}
                disabled={chipSaving}
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
