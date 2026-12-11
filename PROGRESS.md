# Catalog Genius — UI Redesign Progress

## Changes

- **Phase 1 — Dark Glass Shell & Navigation (`client/`)**
  - Added dark espresso-glass design tokens (`client/src/styles/tokens.css`), Manrope font bundle, Lucide icons, and no-`backdrop-filter` / reduced-motion fallbacks.
  - Added `GlassShell.jsx` with `CATALOG GENIUS by AKATSUKI LABS` top capsule, simple `Filter My listings...` search pill, CSS-only left dock rail indicator, standalone dark `/verify/:publicId` shell, and WCAG AA error/retry warning contrast rules.

- **Phase 2 — Create Listing Pre-Results Page (`client/`)**
  - Updated `ListingUploadForm.jsx` with drag-and-drop 1–3 photo upload, dimensions/size/precheck tips, description box, Force-drift toggle, and `max 8 MB, JPG/PNG/WebP` validation.
  - Updated `JobProgress.jsx` to render live stage pills with elapsed times while preserving error/timeout/Retry banners and partial results visibility.
  - Updated `CostPanel.jsx` (+ passed `user` prop from `App.jsx`) to render real `GET /api/usage` unit economics tiles (`"-"` when unavailable), editable shadow rate settings, and conditional Free plan quota meter (`x / 5 listings`).

- **Phase 3 — Result Tiles & Remaining Pages (`client/`)**
  - Added `client/src/styles/phase3.css` and refined `ResultsWorkspace.jsx`, `ExportPanel.jsx`, `TrustCard.jsx`, and `CheckImagePage.jsx` using dark glass Bento styling from `tokens.css` (zero API, route, or state logic changes).
  - Styled 5-step pill bar, sticky summary tile, fixed-width Facts table, Image Before/After slider & generic comparison, EN/HI/KN tabs with translating/Retry indicators, 3-band Authenticity bar + toggleable heatmap, dark-themed TrustCard + PNG export (`#2a211d`), Claim check table, Exports, Batch, My listings, Check any image, and Verify page.

