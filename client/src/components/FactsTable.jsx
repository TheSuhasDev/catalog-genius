import { useState } from "react";
import { AlertTriangle, Check, Edit3, Eye, Info, PenLine, RefreshCw, Type, X } from "lucide-react";
import { formatFactValue, formatSourceLabel } from "../formatFact.js";

const DEFAULT_CHIPS = [
  { key: "size_weight_quantity", label: "Weight / quantity", placeholder: "e.g. 200 g or 1 kg" },
  { key: "origin", label: "Origin", placeholder: "e.g. Kashmir, India" },
  { key: "variety_type", label: "Variety", placeholder: "e.g. Shimla Royal" },
  { key: "price", label: "Price", placeholder: "e.g. ₹149" },
  { key: "shelf_life", label: "Shelf life", placeholder: "e.g. 7 days" },
];

function SourceIconBadge({ source, confidence }) {
  const s = String(source || "").toLowerCase();
  const label = formatSourceLabel(source);
  const pct = typeof confidence === "number" && confidence > 0 ? ` · ${Math.round(confidence * 100)}%` : "";
  const tip = `${label}${pct}`;

  let Icon = Eye;
  let cls = "source-vision";
  if (s === "ocr") {
    Icon = Type;
    cls = "source-ocr";
  } else if (s === "seller" || s === "seller_text") {
    Icon = PenLine;
    cls = "source-seller_text";
  }

  return (
    <span className={`cg-fact-source-pill ${cls}`} title={tip} aria-label={tip}>
      <Icon size={12} aria-hidden="true" />
    </span>
  );
}

function FactCard({ fact, onSaveFact }) {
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
  const isAttention = fact.status === "missing" || fact.status === "conflicted";

  return (
    <article className={`cg-fact-card state-${fact.status || "ok"}`}>
      <header className="cg-fact-card-head">
        <span className="cg-fact-label">{fact.key.replace(/_/g, " ")}</span>
        <div className="cg-fact-head-right">
          {isAttention && (
            <span className={`badge badge-status status-${fact.status}`}>
              {fact.status}
            </span>
          )}
          <SourceIconBadge source={fact.source} confidence={fact.confidence} />
          {!editing && (
            <button
              type="button"
              className="cg-fact-edit-btn"
              onClick={startEdit}
              disabled={saving}
              aria-label={`Edit ${fact.key}`}
              title={`Edit ${fact.key}`}
            >
              <Edit3 size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="cg-fact-body">
        {editing ? (
          <div className="cg-fact-inline-form">
            <input
              type="text"
              className="input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={saving}
              aria-label={`Edit ${fact.key}`}
            />
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() => saveValue(draft)}
                disabled={saving}
              >
                <Check size={12} aria-hidden="true" />
                <span>{saving ? "Saving..." : "Save"}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  setEditing(false);
                  setRowError("");
                }}
                disabled={saving}
              >
                <X size={12} aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        ) : fact.status === "missing" ? (
          <div className="cg-fact-inline-form">
            <div className="cg-fact-input-row">
              <input
                type="text"
                className="input"
                placeholder={`Add ${fact.key.replace(/_/g, " ")}...`}
                value={missingDraft}
                onChange={(e) => setMissingDraft(e.target.value)}
                disabled={saving}
                aria-label={`Fill in ${fact.key}`}
              />
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() => saveValue(missingDraft)}
                disabled={saving || !missingDraft.trim()}
              >
                {saving ? "..." : "Save"}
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
          <div className="cg-conflict-stack">
            <div className="conflict-option">
              <span className="value-text">{formattedValue || "—"}</span>
              <SourceIconBadge source={fact.source} confidence={fact.confidence} />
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
                  {altSrc && <SourceIconBadge source={altSrc} />}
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
          <div className="cg-fact-value" title={formattedValue}>
            {formattedValue || "—"}
          </div>
        )}

        {rowError && (
          <div className="row-error" role="alert">
            {rowError}
          </div>
        )}
      </div>
    </article>
  );
}

export default function FactsTable({
  product,
  onSaveFact,
  onRegenerateListing,
  regenerating = false,
}) {
  const facts = Array.isArray(product?.facts) ? product.facts : [];

  // Put missing or conflicted facts first
  const sortedFacts = [...facts].sort((a, b) => {
    const aAtt = a.status === "missing" || a.status === "conflicted" ? 0 : 1;
    const bAtt = b.status === "missing" || b.status === "conflicted" ? 0 : 1;
    return aAtt - bAtt;
  });

  const presentKeys = new Set(
    facts.filter((f) => f.status !== "missing" && f.value).map((f) => f.key)
  );
  const rawSuggestions = (
    Array.isArray(product?.missingDetailSuggestions) && product.missingDetailSuggestions.length > 0
      ? product.missingDetailSuggestions
      : DEFAULT_CHIPS
  ).filter((c) => !presentKeys.has(c.key));

  const seenChipKeys = new Set();
  const suggestions = rawSuggestions.filter((c) => {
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
    <section className="card cg-facts-panel">
      <div className="facts-header">
        <div className="cg-head-with-icon">
          <h2>Product Facts</h2>
          <span
            className="cg-info-tip"
            title="Verified facts extracted from vision, OCR, and your description. Eye = vision, T = OCR, Pen = seller. Hover icons for confidence %."
            aria-label="Product Facts help"
          >
            <Info size={14} aria-hidden="true" />
          </span>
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
          <span>
            <AlertTriangle size={14} aria-hidden="true" /> Facts updated — listing needs refresh
          </span>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={onRegenerateListing}
            disabled={regenerating}
          >
            <RefreshCw size={12} aria-hidden="true" />
            <span>{regenerating ? "Regenerating..." : "Regenerate listing"}</span>
          </button>
        </div>
      )}

      {sortedFacts.length === 0 ? (
        <p className="empty-state">No facts were returned for this product.</p>
      ) : (
        <div className="cg-facts-grid">
          {sortedFacts.map((fact) => (
            <FactCard key={fact.key} fact={fact} onSaveFact={onSaveFact} />
          ))}
        </div>
      )}

      {(product?.insufficientFacts || suggestions.length > 0) && (
        <div className="detail-chips-box">
          <div className="detail-chips-row">
            <span className="cg-chips-kicker">Add detail:</span>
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
                {chipSaving ? "Adding..." : "Save & update"}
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
