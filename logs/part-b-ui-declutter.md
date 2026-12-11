# Part B UI Declutter Log (2026-12-11)

## Goal
Declutter `client/` views into visual-first Bento tiles with minimal prose, concise tooltips, single-tab results navigation, and full dark-glass AA contrast (zero changes to `api/`, `ai/`, `client/src/api.js`, routes, or state hooks).

## What Changed (`client/` only)
- **`ResultsWorkspace.jsx`**: Added top Hero Summary (packshot Before/After slider on left; 4 status tiles on right: Fidelity, Authenticity semicircle gauge, Claims `kept/removed`, Languages with inline Retry buttons), compact 3-tile unit economics strip (`Median time`, `Shadow cost`, `Gross margin`), compact error/fallback/flagged banners, and single-tab 5-step panel (`Facts`, `Image`, `Listing`, `Audit`, `Export`) persisted in `localStorage`. Claims details sit behind a collapsed `View claims` accordion with non-wrapping `kept`/`removed` chips.
- **`FactsTable.jsx`**: Replaced the table with a card grid sorting `missing` and `conflicted` facts first with highlighted borders, inline inputs (`Unbranded / loose` for brand), and small source icons (`Eye` / `Type` / `PenLine`) showing confidence `%` in tooltips.
- **`AuthenticityPanel.jsx`**: Added SVG semicircle gauge + verdict word, compact 3-band scale, `"Product pixels real - background AI-generated"` headline for Enhanced images with whole-image score as secondary text, heatmap overlay toggle, and collapsed `"Why this result?"` accordion for reasons and EXIF/C2PA.
- **`ListingPanel.jsx`**: Showed Title & Bullets by default with Description/Attributes/Tags inside collapsed `"More details"` accordion; compacted translation failure notice to one line (`"Hindi and Kannada unavailable"` + inline Retry buttons + collapsed raw `Details`).
- **`TrustCard.jsx`**: Redesigned as a compact horizontal card (`QR`, label/signature/fidelity/authenticity chips, Copy/Download/Open actions) while keeping the non-removable AI notice visible.
- **`CostPanel.jsx`, `GlassShell.jsx`, `App.jsx`**: Added dedicated **Cost** workspace view (`/cost`) for full unit economics, Free plan quota bar, and shadow rate settings; kept only 3 compact economics tiles on Results.
- **`ListingUploadForm.jsx`, `ImagePanel.jsx`, `CheckImagePage.jsx`, `ExportPanel.jsx`, `MyListingsPage.jsx`**: Replaced verbose helper paragraphs with `Info` (`i`) tooltip icons and added `client/src/styles/partb.css`.
- **`shell.css`, `partb.css`, `AuthenticityPanel.jsx`**: Adjusted `.cg-top` grid sizing at `<=1120px` to prevent topbar pill overlap at `1024px`, and placed `SemicircleGauge` sublabel below the arc stage so sublabel text never wraps across the semicircle.

## Verification
- `npm --prefix client run build`: passed (`6.80s`).
- Playwright browser check (`verify_part_b_browser.py`): `0` console errors, `0` page errors, `0` failed requests; `1024px` horizontal overflow `false`; E2E upload rendered Hero Summary (4 status tiles, 3 compact economics tiles, 10 fact cards, EN/HI/KN listings, Enhanced authenticity headline + heatmap toggle, `Approve` & `Request change` round 1/3, `/cost` metrics + quota bar, unauthenticated `/verify/:publicId` load).
- `npm run demo:check`: all 3 services healthy and all 3 seeded demo products opened in `< 300ms` with `0` external API calls.
