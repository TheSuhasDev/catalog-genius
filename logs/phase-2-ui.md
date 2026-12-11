# Phase 2 UI Redesign Log (2026-12-11)

- Redesigned Create listing pre-results workspace strictly inside `client/` using tokens from `client/src/styles/tokens.css`:
  - `ListingUploadForm.jsx`: added drag-and-drop photo zone alongside click upload for 1–3 JPG/PNG/WebP photos (max 8 MB each), dimensions, file size, quality precheck tips, Remove action, description box with char count, Force-drift demo toggle, and guarded Create pill button.
  - `JobProgress.jsx`: rendered all 7 pipeline stages as state pills with live elapsed timings plus high-contrast error and Try again alerts.
  - `CostPanel.jsx`: rendered real-data `GET /api/usage` Bento metric tiles (`"-"` fallback when zero data), preserved shadow rate settings, and added a conditional Free plan quota bar (`x / 5 listings`) visible only when account data is loaded.
