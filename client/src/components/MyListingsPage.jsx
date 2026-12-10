import { useEffect, useState } from "react";
import { listProducts } from "../api.js";

export default function MyListingsPage({ onOpenProduct }) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const data = await listProducts();
        if (!cancelled) {
          setProducts(data.products || []);
          setError("");
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to load saved listings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>My listings</h2>
          <p className="muted-line">Recent products created in this workspace</p>
        </div>
      </div>

      {loading && <p className="muted-line">Loading saved products...</p>}
      {error && <p className="row-error">{error}</p>}

      {!loading && products.length === 0 ? (
        <p className="empty-state">No saved products yet. Create a listing first.</p>
      ) : (
        <div className="table-wrap">
          <table className="facts-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Status</th>
                <th>Quality</th>
                <th>Verify</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {products.map((item) => (
                <tr key={item._id}>
                  <td>
                    <div className="history-prod-cell">
                      {item.thumbnailUrl && (
                        <img src={item.thumbnailUrl} alt={item.title} className="history-thumb" />
                      )}
                      <span>{item.title}</span>
                    </div>
                  </td>
                  <td>{item.category || "—"}</td>
                  <td>
                    <span className={`badge badge-status status-${item.status === "completed" ? "ok" : item.status === "partial" ? "conflicted" : "missing"}`}>
                      {item.status}
                    </span>
                  </td>
                  <td>{item.qualityScore !== null ? `${item.qualityScore}/100` : "—"}</td>
                  <td>
                    {item.verifyPublicId ? (
                      <a href={`/verify/${item.verifyPublicId}`} target="_blank" rel="noreferrer" className="trust-verify-link">
                        /verify/{item.verifyPublicId}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="col-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => onOpenProduct?.(item._id)}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
