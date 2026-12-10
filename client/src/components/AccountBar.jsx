import { useState } from "react";

export default function AccountBar({ user, onLogin, onLogout, onDeleteMyData }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await onLogin(email);
      setOpen(false);
      setEmail("");
    } catch (e2) {
      setErr(e2.message || "Sign in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setErr("");
    try {
      await onDeleteMyData();
      setConfirmDelete(false);
      setOpen(false);
    } catch (e2) {
      setErr(e2.message || "Failed to delete account data.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="account-bar-wrap">
      {user ? (
        <div className="account-pill">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setOpen((p) => !p)}
            title="Account & monthly free quota"
          >
            {user.email} · {user.listingsRemaining}/{user.listingsLimit} listings ·{" "}
            {user.checksRemaining}/{user.checksLimit} checks
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setOpen((p) => !p)}
        >
          Seller sign in
        </button>
      )}

      {open && (
        <div className="account-popover card" role="dialog" aria-label="Seller account">
          {user ? (
            <div className="account-pop-body">
              <div className="account-pop-head">
                <strong>{user.email}</strong>
                <span className="badge badge-category">Free tier</span>
              </div>
              <p className="muted-line">
                Monthly quota ({user.monthKey}):{" "}
                <strong>
                  {user.listingsUsed}/{user.listingsLimit}
                </strong>{" "}
                listings,{" "}
                <strong>
                  {user.checksUsed}/{user.checksLimit}
                </strong>{" "}
                image checks.
              </p>
              {(user.listingsRemaining === 0 || user.checksRemaining === 0) && (
                <div className="quota-upgrade-note">
                  Quota reached — Pro plans coming soon (billing disabled on hackathon demo).
                </div>
              )}
              {err && <p className="row-error">{err}</p>}
              {!confirmDelete ? (
                <div className="inline-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => {
                      onLogout();
                      setOpen(false);
                    }}
                  >
                    Sign out
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs danger-text"
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete my data
                  </button>
                </div>
              ) : (
                <div className="delete-confirm-box">
                  <p>
                    Delete your account and all uploaded photos, listings, and Trust Cards permanently?
                  </p>
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="btn btn-danger btn-xs"
                      disabled={busy}
                      onClick={handleDelete}
                    >
                      {busy ? "Deleting..." : "Confirm delete all"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => setConfirmDelete(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form className="account-pop-body" onSubmit={handleSubmit}>
              <strong>Demo seller sign in</strong>
              <p className="muted-line privacy-note">
                Privacy: we store only your email and uploaded catalog items to enforce monthly
                free-tier quotas (5 listings, 10 checks). You can permanently delete your data
                anytime.
              </p>
              <input
                type="email"
                className="input"
                placeholder="seller@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              {err && <p className="row-error">{err}</p>}
              <div className="inline-actions">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  {busy ? "Signing in..." : "Continue"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setOpen(false)}
                >
                  Close
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
