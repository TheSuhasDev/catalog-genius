import { useEffect, useState } from "react";
import { createBatchProducts, getBatchExportUrl, getJob } from "../api.js";

const SAMPLE_LINES = [
  "Haldi Powder 100 g red pouch by Surya Spices, Packaged Goods",
  "Blue cotton regular fit men kurta size L, Apparel",
  "Handcrafted brass diya oil lamp 150 g, Handicraft",
].join("\n");

export default function BatchPage({ onOpenProduct }) {
  const [textInput, setTextInput] = useState(SAMPLE_LINES);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [items, setItems] = useState([]);
  const [jobStates, setJobStates] = useState({});

  const parsedRows = textInput
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 10)
    .map((line) => ({ description: line, category: "" }));

  async function handleStartBatch(e) {
    e.preventDefault();
    if (parsedRows.length === 0) {
      setError("Enter 1 to 10 SKU descriptions (one per line).");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const resp = await createBatchProducts(parsedRows);
      setItems(resp.items || []);
      const init = {};
      for (const it of resp.items || []) {
        init[it.jobId] = { stage: "queued", progress: 0, status: "queued" };
      }
      setJobStates(init);
    } catch (err) {
      setError(err.message || "Failed to queue batch.");
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (items.length === 0) return undefined;
    let cancelled = false;
    let timer = null;

    async function pollAll() {
      const pending = items.filter((it) => {
        const st = jobStates[it.jobId]?.status;
        return st !== "completed" && st !== "partial" && st !== "failed";
      });
      if (pending.length === 0) return;

      const updates = {};
      await Promise.all(
        pending.map(async (it) => {
          try {
            const j = await getJob(it.jobId);
            updates[it.jobId] = {
              stage: j.stage || "queued",
              progress: j.progress ?? 0,
              status: j.status || "queued",
              seconds: j.timings?.total ?? null,
              error: j.error || null,
            };
          } catch {
            // Keep existing status on transient poll hiccup
          }
        })
      );

      if (!cancelled && Object.keys(updates).length > 0) {
        setJobStates((prev) => ({ ...prev, ...updates }));
      }
      if (!cancelled) {
        timer = window.setTimeout(pollAll, 1500);
      }
    }

    timer = window.setTimeout(pollAll, 1200);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [items, jobStates]);

  const doneIds = items
    .filter((it) => {
      const st = jobStates[it.jobId]?.status;
      return st === "completed" || st === "partial";
    })
    .map((it) => it.productId);

  return (
    <div className="batch-stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Batch create (up to 10 SKUs)</h2>
            <p className="muted-line">
              Queue up to 10 product descriptions in parallel through BullMQ and download one combined CSV
            </p>
          </div>
        </div>

        <form onSubmit={handleStartBatch} className="batch-form">
          <label className="field">
            <span className="listing-label">
              SKU descriptions (1 per line, {parsedRows.length}/10 SKUs ready)
            </span>
            <textarea
              className="textarea"
              rows={5}
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              disabled={submitting}
              placeholder="One product description per line (max 10 lines)"
            />
          </label>
          {error && <p className="row-error">{error}</p>}
          <div className="inline-actions">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={submitting || parsedRows.length === 0}
            >
              {submitting ? "Queueing batch..." : `Queue ${parsedRows.length} SKU(s)`}
            </button>
            {doneIds.length > 0 && (
              <a
                href={getBatchExportUrl(doneIds)}
                download="catalog-genius-batch.csv"
                className="btn btn-secondary btn-sm"
              >
                Download combined CSV ({doneIds.length} ready)
              </a>
            )}
          </div>
        </form>
      </section>

      {items.length > 0 && (
        <section className="card">
          <h2>Batch queue progress</h2>
          <div className="table-wrap">
            <table className="facts-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Description</th>
                  <th>Stage</th>
                  <th>Progress</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const js = jobStates[it.jobId] || {};
                  const st = js.status || "queued";
                  return (
                    <tr key={it.productId}>
                      <td>{it.index}</td>
                      <td>{it.description}</td>
                      <td>{js.stage || "queued"}</td>
                      <td>
                        {js.progress ?? 0}%
                        {typeof js.seconds === "number" ? ` (${js.seconds.toFixed(1)}s)` : ""}
                      </td>
                      <td>
                        <span
                          className={`badge badge-status status-${
                            st === "completed" ? "ok" : st === "partial" ? "conflicted" : st === "failed" ? "missing" : "conflicted"
                          }`}
                        >
                          {st}
                        </span>
                      </td>
                      <td className="col-actions">
                        {(st === "completed" || st === "partial") && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => onOpenProduct?.(it.productId)}
                          >
                            Open
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
