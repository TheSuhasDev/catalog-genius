import { useState } from "react";
import { formatFactValue, formatSourceLabel } from "../formatFact.js";

function SourceBadge({ source }) {
  return <span className={`badge badge-source source-${source}`}>{formatSourceLabel(source)}</span>;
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
      await onSaveFact(fact.key, cleaned);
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
          <div className="inline-editor">
            <input
              type="text"
              className="input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={saving}
              aria-label={`Edit ${fact.key}`}
            />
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
        ) : fact.status === "missing" ? (
          <div className="inline-editor">
            <input
              type="text"
              className="input"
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
        ) : fact.status === "conflicted" ? (
          <div className="conflict-box">
            <div className="conflict-option">
              <span className="value-text">{formattedValue || "—"}</span>
              <SourceBadge source={fact.source} />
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
          <span className="value-text">{formattedValue || "—"}</span>
        )}

        {rowError && (
          <div className="row-error" role="alert">
            {rowError}
          </div>
        )}
      </td>

      <td className="col-source">
        <SourceBadge source={fact.source} />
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

export default function FactsTable({ product, onSaveFact }) {
  const facts = product?.facts || [];

  return (
    <section className="card facts-card">
      <div className="facts-header">
        <div>
          <h2>Product Facts</h2>
          <p className="facts-sub">
            Review extracted facts, resolve conflicts, or fill in missing details.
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

      {facts.length === 0 ? (
        <p className="empty-state">No facts were returned for this product.</p>
      ) : (
        <div className="table-wrap">
          <table className="facts-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Value</th>
                <th>Source</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {facts.map((fact) => (
                <FactRow
                  key={fact.key}
                  fact={fact}
                  onSaveFact={onSaveFact}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
