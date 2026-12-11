import { useRef, useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import VoiceInputButton from "./VoiceInputButton.jsx";

const LANG_TABS = [
  { code: "en", label: "English", fontClass: "" },
  { code: "hi", label: "हिन्दी", fontClass: "font-devanagari" },
  { code: "kn", label: "ಕನ್ನಡ", fontClass: "font-kannada" },
];

function CopyBtn({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(String(text || ""));
      setDone(true);
      window.setTimeout(() => setDone(false), 1400);
    } catch {
      // Clipboard unavailable
    }
  }
  return (
    <button type="button" className="btn btn-ghost btn-xs" onClick={handleCopy} title={`Copy ${label}`}>
      {done ? "Copied" : label}
    </button>
  );
}

export default function ListingPanel({
  product,
  onRetryLanguage,
  onSaveListingEdit,
  onApprove,
  onRefine,
}) {
  const [activeLang, setActiveLang] = useState("en");
  const [retryingLang, setRetryingLang] = useState("");
  const [retryErr, setRetryErr] = useState("");
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBullets, setDraftBullets] = useState("");
  const [draftDesc, setDraftDesc] = useState("");
  const [draftTags, setDraftTags] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeText, setChangeText] = useState("");
  const [refining, setRefining] = useState(false);
  const [refineMsg, setRefineMsg] = useState(null);
  const tabRefs = useRef([]);

  const listingApproved = Boolean(product?.listingApproved || product?.approved);
  const refinementCount = Number(product?.refinementCount || 0);
  const maxRefinements = Number(product?.maxRefinements || 3);

  const listings = Array.isArray(product.listings) ? product.listings : [];
  const listingByLang = new Map(listings.map((item) => [item.lang, item]));
  const activeListing = listingByLang.get(activeLang) || null;
  const activeTabMeta = LANG_TABS.find((t) => t.code === activeLang) || LANG_TABS[0];
  const enDoc = listingByLang.get("en");

  const omittedFacts = Array.isArray(product.omitted_facts) ? product.omitted_facts : [];
  const failedLanguages = Array.isArray(product.failed_languages) ? product.failed_languages : [];
  const translationStatus = product?.translation_status || {};
  const pendingLanguages = ["hi", "kn"].filter(
    (code) => translationStatus[code] === "pending" && !listingByLang.has(code)
  );
  const warnings = Array.isArray(product.warnings) ? product.warnings : [];
  const qualityScore = typeof enDoc?.qualityScore === "number" ? enDoc.qualityScore : null;
  const qualityReasons = Array.isArray(enDoc?.qualityReasons) ? enDoc.qualityReasons : [];
  const isFallbackDraft = enDoc?.generatedBy === "fallback";

  function handleTabKeyDown(e, index) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight"
        ? (index + 1) % LANG_TABS.length
        : (index - 1 + LANG_TABS.length) % LANG_TABS.length;
    setActiveLang(LANG_TABS[nextIdx].code);
    setEditing(false);
    tabRefs.current[nextIdx]?.focus();
  }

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

  function startEdit() {
    if (!activeListing) return;
    setDraftTitle(activeListing.title || "");
    setDraftBullets((activeListing.bullets || []).join("\n"));
    setDraftDesc(activeListing.description || "");
    setDraftTags((activeListing.tags || []).join(", "));
    setEditError("");
    setEditing(true);
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    if (!activeListing?._id || !onSaveListingEdit) return;
    setSavingEdit(true);
    setEditError("");
    try {
      const nextBullets = draftBullets
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const nextTags = draftTags
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await onSaveListingEdit(activeListing._id, {
        title: draftTitle.trim(),
        bullets: nextBullets,
        description: draftDesc.trim(),
        tags: nextTags,
      });
      setEditing(false);
    } catch (err) {
      setEditError(err.message || "Failed to save listing edits.");
    } finally {
      setSavingEdit(false);
    }
  }

  const fullCopyText = activeListing
    ? `${activeListing.title}\n\n${(activeListing.bullets || []).map((b) => `- ${b}`).join("\n")}\n\n${activeListing.description}\n\nTags: ${(activeListing.tags || []).join(", ")}`
    : "";

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <div className="title-with-badges">
            <h2>Multilingual listing</h2>
            <span
              className="cg-info-tip"
              title="Inline editable catalog copy generated only from verified Product Facts across English, हिन्दी, and ಕನ್ನಡ."
              aria-label="Listing help"
            >
              <Info size={14} aria-hidden="true" />
            </span>
            {isFallbackDraft && (
              <span className="badge badge-status status-conflicted">Basic draft</span>
            )}
            {qualityScore !== null && (
              <span
                className={`badge ${qualityScore >= 75 ? "badge-claim claim-supported" : "badge-claim claim-unsupported"}`}
                title={qualityReasons.join("; ")}
              >
                Quality {qualityScore}/100
              </span>
            )}
            {Array.isArray(activeListing?.editHistory) && activeListing.editHistory.length > 0 && (
              <span className="badge badge-category">
                Edited ({activeListing.editHistory.length})
              </span>
            )}
          </div>
        </div>

        <div className="inline-actions">
          {activeListing && !editing && (
            <>
              <CopyBtn text={fullCopyText} label="Copy all" />
              {!listingApproved && (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={startEdit}>
                    Edit listing
                  </button>
                  {onApprove && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onApprove("listing")}
                      disabled={refining}
                    >
                      Approve listing
                    </button>
                  )}
                  {onRefine && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={refining || refinementCount >= maxRefinements}
                      onClick={() => {
                        setRefineMsg(null);
                        setChangeOpen((p) => !p);
                      }}
                    >
                      Request change ({refinementCount}/{maxRefinements})
                    </button>
                  )}
                </>
              )}
              {listingApproved && (
                <span className="badge badge-claim claim-supported">Listing approved (locked)</span>
              )}
            </>
          )}
        </div>
      </div>

      {changeOpen && !listingApproved && (
        <form
          className="refine-box"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!changeText.trim()) return;
            setRefining(true);
            setRefineMsg(null);
            try {
              const res = await onRefine?.({ request: changeText.trim(), target: "listing" });
              if (res?.declined) {
                setRefineMsg({ type: "declined", text: res.reason });
              } else {
                setRefineMsg({
                  type: "ok",
                  text: `Listing refined (round ${res?.refinementCount || refinementCount + 1}/${maxRefinements}).`,
                });
                setChangeText("");
                setChangeOpen(false);
              }
            } catch (err) {
              setRefineMsg({ type: "error", text: err.message || "Listing refinement failed." });
            } finally {
              setRefining(false);
            }
          }}
        >
          <div className="inline-editor">
            <input
              type="text"
              className="input input-wide"
              placeholder='e.g. "Add fact: Weight 500 g, Origin: Coorg, and mention crisp texture"'
              value={changeText}
              onChange={(e) => setChangeText(e.target.value)}
              disabled={refining}
              aria-label="Request listing change"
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
              {refining ? "Refining..." : "Apply change"}
            </button>
          </div>
        </form>
      )}

      {refineMsg && (
        <div
          className={`refine-feedback ${refineMsg.type === "declined" || refineMsg.type === "error" ? "refine-declined" : "refine-ok"}`}
          role="status"
        >
          {refineMsg.text}
        </div>
      )}

      {pendingLanguages.length > 0 && (
        <div className="partial-banner inline-partial" role="status">
          <div className="partial-header">
            <span className="spinner-xs" aria-hidden="true" />
            <span>
              {pendingLanguages
                .map((c) => (c === "hi" ? "Hindi translating..." : "Kannada translating..."))
                .join("  ")}
            </span>
          </div>
        </div>
      )}

      {(failedLanguages.length > 0 || warnings.length > 0) && (
        <div className="partial-banner inline-partial cg-compact-warn-line" role="status">
          <div className="partial-header">
            <span>
              {failedLanguages.length > 0
                ? `${failedLanguages.map((l) => (l === "hi" ? "Hindi" : l === "kn" ? "Kannada" : l)).join(" and ")} unavailable`
                : "Completed using fallback model"}
            </span>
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
          {retryErr && <p className="row-error">{retryErr}</p>}
          {warnings.length > 0 && (
            <details className="raw-details">
              <summary>Details</summary>
              <p className="partial-detail">{warnings.join(" | ")}</p>
            </details>
          )}
        </div>
      )}

      <div className="lang-tabs" role="tablist" aria-label="Listing languages">
        {LANG_TABS.map((tab, idx) => {
          const doc = listingByLang.get(tab.code);
          const available = Boolean(doc);
          const failed = failedLanguages.includes(tab.code);
          const isFallbackModel = doc?.status === "fallback-model";
          return (
            <button
              key={tab.code}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              aria-selected={activeLang === tab.code}
              tabIndex={activeLang === tab.code ? 0 : -1}
              className={`lang-tab ${tab.fontClass} ${activeLang === tab.code ? "active" : ""}`}
              onClick={() => {
                setActiveLang(tab.code);
                setEditing(false);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {tab.label}
              {available && !failed && (
                <span
                  className={`tab-status-dot ${isFallbackModel ? "dot-fallback" : "dot-ok"}`}
                  title={isFallbackModel ? `Fallback model (${doc.modelUsed || ""})` : "OK"}
                />
              )}
              {failed && !available && <span className="tab-dot-fail" title="Failed">!</span>}
              {!available && !failed && translationStatus[tab.code] === "pending" && (
                <span className="spinner-xs" title="Translating..." aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {editing && activeListing ? (
        <form className={`listing-edit-form ${activeTabMeta.fontClass}`} onSubmit={handleSaveEdit}>
          <label className="field">
            <span className="listing-label">Title</span>
            <input
              type="text"
              className="input"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              maxLength={120}
              required
            />
          </label>
          <label className="field">
            <span className="listing-label">Bullets (one per line)</span>
            <textarea
              className="textarea"
              rows={4}
              value={draftBullets}
              onChange={(e) => setDraftBullets(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="listing-label">Description</span>
            <textarea
              className="textarea"
              rows={4}
              value={draftDesc}
              onChange={(e) => setDraftDesc(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="listing-label">Tags (comma-separated)</span>
            <input
              type="text"
              className="input"
              value={draftTags}
              onChange={(e) => setDraftTags(e.target.value)}
            />
          </label>
          {editError && <div className="row-error">{editError}</div>}
          <div className="inline-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
              {savingEdit ? "Saving & verifying claims..." : "Save & re-verify claims"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditing(false)}
              disabled={savingEdit}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : activeListing ? (
        <div className={`listing-panel ${activeTabMeta.fontClass}`}>
          <div className="listing-field">
            <div className="field-head-copy">
              <span className="listing-label">Title</span>
              <CopyBtn text={activeListing.title} label="Copy" />
            </div>
            <h3 className="listing-title">{activeListing.title}</h3>
          </div>

          <div className="listing-field">
            <div className="field-head-copy">
              <span className="listing-label">Bullets</span>
              <CopyBtn text={(activeListing.bullets || []).join("\n")} label="Copy" />
            </div>
            <ul className="listing-bullets">
              {(activeListing.bullets || []).map((bullet, idx) => (
                <li key={idx}>{bullet}</li>
              ))}
            </ul>
          </div>

          <details className="cg-accordion">
            <summary className="cg-accordion-trigger">
              <span>More details</span>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <div className="cg-accordion-body cg-listing-more">
              <div className="listing-field">
                <div className="field-head-copy">
                  <span className="listing-label">Description</span>
                  <CopyBtn text={activeListing.description} label="Copy" />
                </div>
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
                  <div className="field-head-copy">
                    <span className="listing-label">Tags</span>
                    <CopyBtn text={activeListing.tags.join(", ")} label="Copy" />
                  </div>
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
          </details>
        </div>
      ) : (
        <div className="empty-state">
          {failedLanguages.includes(activeLang) ? (
            <div className="missing-lang-box">
              <span>{activeTabMeta.label} translation could not be completed.</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={retryingLang === activeLang}
                onClick={() => handleRetry(activeLang)}
              >
                {retryingLang === activeLang ? "Retrying..." : `Retry ${activeTabMeta.label}`}
              </button>
            </div>
          ) : translationStatus[activeLang] === "pending" ? (
            `${activeLang === "hi" ? "Hindi" : activeLang === "kn" ? "Kannada" : activeTabMeta.label} translating...`
          ) : (
            `Generating ${activeTabMeta.label} listing...`
          )}
        </div>
      )}

      {omittedFacts.length > 0 && (
        <div className="omitted-box">
          <strong>Omitted conflicted facts:</strong> {omittedFacts.join(", ")}
        </div>
      )}

      {qualityReasons.length > 0 && (
        <div className="quality-reasons-box">
          <strong>Listing quality notes:</strong> {qualityReasons.join(" · ")}
        </div>
      )}
    </section>
  );
}
