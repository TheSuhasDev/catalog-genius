import { CircleDollarSign, FolderKanban, Info, Layers, Search, ShieldCheck, Sparkles, X } from "lucide-react";
import AccountBar from "./AccountBar.jsx";

const NAV_ITEMS = [
  { path: "/", label: "Create listing", icon: Sparkles },
  { path: "/batch", label: "Batch (≤10)", icon: Layers },
  { path: "/my-listings", label: "My listings", icon: FolderKanban },
  { path: "/check", label: "Check any image", icon: ShieldCheck },
  { path: "/cost", label: "Cost", icon: CircleDollarSign },
];

export default function GlassShell({
  pathname,
  onNavigate,
  title,
  subtitle,
  searchQuery = "",
  onSearchChange,
  showStartOver = false,
  onStartOver,
  user,
  onLogin,
  onLogout,
  onDeleteMyData,
  children,
}) {
  const activeRoute =
    pathname === "/batch" ||
    pathname === "/my-listings" ||
    pathname === "/check" ||
    pathname === "/cost"
      ? pathname
      : "/";

  function handleSearchSubmit(e) {
    e.preventDefault();
    if (activeRoute !== "/my-listings") {
      onNavigate("/my-listings");
    }
  }

  return (
    <div className="cg-app">
      <div className="cg-ambient" aria-hidden="true" />

      <div className="cg-surround">
        <header className="cg-top">
          <button
            type="button"
            className="cg-brand"
            onClick={() => onNavigate("/")}
            aria-label="Catalog Genius home"
          >
            <span className="cg-logo" aria-hidden="true">
              <svg viewBox="0 0 28 28" fill="none">
                <path
                  d="M14 4L23 9.2V18.8L14 24L5 18.8V9.2L14 4Z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                />
                <path
                  d="M10.5 14L13 16.5L18 11.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="cg-brand-text">
              <strong>CATALOG GENIUS</strong>
              <small>by AKATSUKI LABS</small>
            </span>
          </button>

          <form className="cg-search-pill" onSubmit={handleSearchSubmit} role="search">
            <span className="cg-orb" aria-hidden="true" />
            <input
              type="search"
              className="cg-search-input"
              placeholder="Filter My listings..."
              aria-label="Filter My listings"
              value={searchQuery}
              onChange={(e) => {
                onSearchChange?.(e.target.value);
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="cg-search-clear"
                aria-label="Clear search filter"
                onClick={() => onSearchChange?.("")}
              >
                <X aria-hidden="true" size={14} />
              </button>
            )}
            <button
              type="submit"
              className="cg-search-go"
              aria-label="Open My listings with filter"
              title="Open My listings"
            >
              <Search aria-hidden="true" size={15} />
            </button>
          </form>

          <div className="cg-top-actions">
            {showStartOver && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onStartOver}>
                Start over
              </button>
            )}
            <AccountBar
              user={user}
              onLogin={onLogin}
              onLogout={onLogout}
              onDeleteMyData={onDeleteMyData}
            />
          </div>
        </header>

        <div className="cg-stage-wrap">
          <nav className="cg-dock cg-dock-side" aria-label="Main navigation">
            {NAV_ITEMS.map(({ path, label, icon: Icon }) => {
              const isActive = activeRoute === path;
              return (
                <button
                  key={path}
                  type="button"
                  className={`cg-dock-item ${isActive ? "is-active" : ""}`}
                  aria-label={label}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onNavigate(path)}
                >
                  <Icon aria-hidden="true" size={18} strokeWidth={1.9} />
                  <span className="cg-dock-tip" aria-hidden="true">
                    {label}
                  </span>
                </button>
              );
            })}
          </nav>

          <main className="cg-stage">
            <div className="cg-stage-scroll">
              <div className="cg-view-head">
                <div className="cg-view-title-row">
                  <h1>{title}</h1>
                  {subtitle && (
                    <span className="cg-info-tip" title={subtitle} aria-label={subtitle}>
                      <Info size={15} aria-hidden="true" />
                    </span>
                  )}
                </div>
              </div>

              <div className="page-body cg-view-body">{children}</div>
            </div>
          </main>
        </div>

        <footer className="cg-footer">
          <span>Catalog Genius · AKATSUKI LABS</span>
          <span>Anchored Product Listings &amp; Provenance Verification</span>
        </footer>
      </div>
    </div>
  );
}
