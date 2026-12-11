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

- **Part A — Gemini Free-Tier Translation Fix & Repo Hygiene**
  - Gated OpenAI strictly behind `ENABLE_OPENAI=1` (off by default) in `ai/providers/factory.py` and `ai/providers/resilient_llm.py`; updated default LLM providers across `ai/listing.py`, `ai/claims.py`, and `ai/interpret.py` to `gemini` (`GEMINI_MODEL` primary + free Gemini fallback chain `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `gemini-flash-lite-latest` / `gemini-flash-latest` + `cloudflare_text` fallback), with `429`/`503` exponential backoff.
  - Sequential pacing (`800ms` delay) between Hindi and Kannada translations in `ai/listing.py` and minimal sequential change in `api/src/workers/extractFactsWorker.js` (`translateLang("hi")` → `800ms` → `translateLang("kn")`).
  - Deleted two stale `ai/cache/` entries with `"Crips"` typo (confirmed `ai/cache/` in `.gitignore`), added `hi`/`kn`/`all_3_langs` timing labels in `client/src/components/ListingResults.jsx`, added `ENABLE_OPENAI=0` to `ai/.env.example`, and created `AGENTS.md`.

- **Part B — UI Declutter (`client/` only)**
  - Redesigned Results into Hero Summary (Before/After packshot slider + 4 status tiles + 3 compact economics tiles + compact warning banners) and single-tab 5-step workspace (`localStorage` persisted) in `ResultsWorkspace.jsx` + `client/src/styles/partb.css`.
  - Converted Product Facts to a card grid sorting missing/conflicted cards first with source-icon confidence tooltips (`FactsTable.jsx`), Authenticity to a semicircle gauge with `"Product pixels real - background AI-generated"` headline & `"Why this result?"` accordion (`AuthenticityPanel.jsx`), Claims to `"X kept · Y removed"` chips + collapsed `"View claims"` accordion, Listings to Title+Bullets + collapsed `"More details"` + compact 1-line translation retry notice (`ListingPanel.jsx`), Trust Card to compact horizontal layout (`TrustCard.jsx`), moved full Unit Economics & Quota bar to `/cost` (`CostPanel.jsx`, `GlassShell.jsx`, `App.jsx`), and moved upload/page helper sentences behind `Info` tooltips (`ListingUploadForm.jsx`, `ImagePanel.jsx`, `CheckImagePage.jsx`, `ExportPanel.jsx`, `MyListingsPage.jsx`).

- **Windows Launcher Scripts (`start-all.bat` & `stop-all.bat`)**
  - Added root `start-all.bat` and `stop-all.bat` (plus usage docs in `README.md`), verifying `ai\.env` / `api\.env` / `client\.env`, checking cloud vs local Redis & MongoDB, launching `"CG - AI service"`, `"CG - API"`, and `"CG - Client"` sequentially with `/health` waits, and opening `http://localhost:5173`. Zero changes to `client/`, `api/`, or `ai/`.



