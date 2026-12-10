# Catalog Genius — Phase 0 Audit

**Date:** 2026-12-10  
**Scope:** Live end-to-end audit across `client/` (`http://localhost:5173`), `api/` (`http://localhost:5000`), and `ai/` (`http://localhost:8000`) at `1366x768`, plus line-level inspection of the codebase prior to Phase 1 modifications.

---

## 1. Live Test Matrix (`1366x768`)

| Test Case | Input | Wall Time | Result & Key Observations |
| --- | --- | --- | --- |
| **(a) Plain photo (no text)** | `red-apple-isolated-clipping-path-19130134.jpg` | `22.48s` | `Enhanced` packshot (`2048x2048`), Fidelity `Passed` (`text: not applicable`, `shape: 0.99`, `deltaE: 0.66`). English listing poor (`"Apple Apple, red"`, bullets echo keys). Authenticity shows green `Likely Real (0.32)` with contradictory tile text (`0.69`). Verify URL `/verify/N3P8XBesz2EU` is relative. |
| **(b) Packaged goods (text/logo)** | `ai/outputs/gen_haldi_powder.png` | `27.36s` | `Enhanced` packshot, Fidelity `Passed` (`text: 1.00`, `shape: 0.99`, `deltaE: 3.21`). `Brand` still `missing`. `Visible Text` extracted `HALDI POWDER Weight 100 g` under `vision` (PaddleOCR absent -> skipped). `Specs` wrapped narrowly (`Weight: 100\ng`). |
| **(c) Apparel photo** | `ai/outputs/gen_blue_cotton_kurta.png` | `36.53s` | `Enhanced` packshot, Fidelity `Passed` (`shape: 1.00`, `deltaE: 1.18`). Thin facts (`Name`, `Category`, `Brand` missing, `Colours`); no `material`, `fit`, or `size`; filler bullet `"Clothing item"`. |
| **(d) Text-only input** | `"Organic Green Tea 200 g tin, loose leaf, packed in Japan"` | `34.47s` | Labelled `AI-generated` with green tea tin output (`CLIP: 0.321`, `margin: 0.141`, `OCR: Skipped`), yet Authenticity card claims `Likely Real (0.27)`! Description repeats `"Origin Japan."` and `Name`=`Organic Green Tea`. |
| **(e) Photo + text** | `apple.jpg` + `"Fresh Kashmir Red Apple 1 kg box"` | `23.35s` | Correctly flagged `Name` and `Colours` as `conflicted`, omitted them from copy, and produced `Fruit 1 kg box`. Claim verifier flagged `1 kg box packaging` and `packaged for retail` as `unsupported` and dropped them, leaving 2 bullets. |
| **(f) 3 photos at once** | Apple + Haldi + Kurta together | `29.40s` | Mixed products caused Gemini to mark all 3 required facts (`Name`, `Category`, `Brand`) `missing`, causing `/ai/listing` HTTP `400` (`Partial result`), no listings, disabled export buttons without tooltip explanation, and no merged multi-photo OCR. |
| **(g) Bad input** | `README.md`, 9 MB dummy file, `GaussianBlur(9)` apple | `<1s` | Wrong type & `>8 MB` file properly rejected in [ListingUploadForm.jsx](client/src/components/ListingUploadForm.jsx). **Blurry photo uploaded with zero warning or quality check.** |
| **(h) Check any image** | `apple.jpg` (real), `apple_drift_ai.png` (AI) | `0.68s` / `0.56s` | Real photo: `Likely Real (0.32)` with heatmap overlay. AI image: `Likely AI (0.67)`, but sentence contradicted score (`peak tile score 0.32`). EXIF shows binary presence only; **no C2PA check**. |
| **(i) Public verify page** | `/verify/N3P8XBesz2EU` in new tab | `<1s` | Renders standalone card with Copy & Download PNG buttons cleanly. **Missing HMAC signature check (`signatureValid`) and Report/Appeal button.** |
| **(j) Export buttons** | Download CSV, Download Shopify CSV | `<1s` | Both return `HTTP 200` UTF-8 BOM CSVs (`2071 B` and `1247 B`) when English listing exists; both disabled cleanly on partial-missing listing `(f)` with **no tooltip explanation**. **Missing WooCommerce CSV and `.zip` listing pack.** |

---

## 2. Requirement Traceability Matrix

### Generation (`G1–G9`)
| ID | Requirement | Status | Current File Paths & Gaps |
| --- | --- | --- | --- |
| **G1** | 1–3 photos, text, or both | **Implemented** | `api/src/routes/products.js`, `api/src/middleware/upload.js`, `client/src/components/ListingUploadForm.jsx` |
| **G2** | Product Facts with source tag per fact; conflicted/missing asked back | **Partial** | `ai/extractor.py`, `client/src/components/FactsTable.jsx` — missing rich apparel/produce keys, multi-photo OCR merge, `Unbranded / loose` shortcut, ask-back chips, and post-edit listing regeneration. |
| **G3** | Anchored packshot (product pixels unchanged) | **Implemented** | `ai/packshot/cutout.py`, `ai/packshot/composite.py` (with `pixel_test`). |
| **G4** | English listing (factual, no filler) | **Partial** | `ai/listing.py` — produces field-echoing titles/bullets (`"Apple Apple, red"`) and filler on thin facts; lacks `generatedBy`, `promptVersion`, code-side lint, and Listing Quality Score. |
| **G5** | Hindi + Kannada translations | **Partial** | `ai/listing.py`, `ai/providers/gemini_provider.py`, `ai/providers/openai_provider.py` — two separate calls; weak resilience on `503`/transient errors; no per-language retry UI (`POST /api/listings/:id/retry`). |
| **G6** | Background style variants (`studio_white`, `wooden_table`, `festive/marble`) | **Partial** | `ai/packshot/styles.py`, `ai/packshot/composite.py` — presets exist, only `studio_white` + `wooden_table` retry are wired; UI shows no selectable variant strip. |
| **G7** | Text-only mode labelled `AI-generated` + CLIP alignment | **Partial** | `ai/text_to_image.py`, `ai/alignment.py` — CLIP alignment + label work; OCR inside `alignment.py` depends on optional `PaddleOCR` (skipped), and UI lacks clear "generated illustration, not a photo" notice. |
| **G8** | Approve / Request change (typed, max 3 rounds) | **Missing** | No `POST /api/products/:id/refine`, no `POST /ai/interpret`, no approve lock, no round counter. |
| **G9** | Voice input (Web Speech + Whisper fallback) | **Missing** | No speech recognition UI or `POST /api/transcribe` endpoint. |

### Audit (`A1–A3`)
| ID | Requirement | Status | Current File Paths & Gaps |
| --- | --- | --- | --- |
| **A1** | Fidelity gate (text >= 0.95, shape >= 0.90, colour ΔE <= 5) | **Partial** | `ai/fidelity.py` — works (`0.99` / `0.66` ΔE on packshot vs `0.79` / `16.48` on AI drift), but shape runs on pixels identical by construction in packshot mode unless full composition or drift tested. |
| **A2** | Up to 2 automatic retries, then flag with reason code | **Partial** | `api/src/workers/extractFactsWorker.js` — only 1 retry (`wooden_table`) instead of 2 retries, no seller re-run button. |
| **A3** | Claim verifier (atomic, rules + LLM, HI/KN too) | **Partial** | `ai/claims.py`, `api/src/workers/extractFactsWorker.js` — verifies English only; does not verify Hindi/Kannada claims or expose explicit `action_taken` (`kept` / `removed` / `seller to confirm`). |

### Trust & Authentication (`T1–T7`)
| ID | Requirement | Status | Current File Paths & Gaps |
| --- | --- | --- | --- |
| **T1** | Verdict (`<0.35` likely real, `0.35–0.65` inconclusive, `>0.65` likely AI) | **Partial** | `ai/authenticity.py` — band logic exists, but misleads when showing `Likely Real` on an `AI-generated` or `Enhanced` image without separating product vs background signals and band bar. |
| **T2** | Visual heatmap overlay | **Partial** | `ai/authenticity.py`, `client/src/components/CheckImagePage.jsx` — shown on `/check`, but `ListingResults.jsx` only shows a 72×72 thumbnail in `TrustCard`. |
| **T3** | Plain-language reasons | **Partial** | `ai/authenticity.py` — `score < 0.35` incorrectly prints `"All 36 image regions appear consistent"` even when `peak_tile = 0.69` (`> 0.65`). |
| **T4** | EXIF + C2PA metadata | **Partial** | `ai/authenticity.py` reads basic PIL EXIF tags (`Make`, `Model`, `Software`, `DateTime`); no EXIF consistency check and no C2PA detection. |
| **T5** | Trust Card with permanent non-removable AI notice | **Partial** | `api/src/models/TrustCard.js`, `client/src/components/TrustCard.jsx` — no QR code, no threshold tooltips, copy button uses client origin if `PUBLIC_BASE_URL` unset. |
| **T6** | Public verify page (`/verify/:publicId`) | **Partial** | `api/src/routes/verify.js`, `client/src/components/VerifyPage.jsx` — works, lacks signature verification display. |
| **T7** | Signed Trust Card (HMAC-SHA256) + report/appeal | **Missing** | No HMAC signature over hash/metrics, no `signatureValid`, no `POST /api/verify/:publicId/report`. |

### Export (`E1–E3`) & Platform (`P1–P6`)
| ID | Requirement | Status | Current File Paths & Gaps |
| --- | --- | --- | --- |
| **E1** | Generic CSV + WooCommerce CSV | **Partial** | `api/src/utils/exportCsv.js` — Generic CSV implemented; WooCommerce CSV missing. |
| **E2** | Shopify CSV | **Implemented** | `api/src/utils/exportCsv.js` (`buildShopifyCsvExport`), `api/src/routes/products.js`. |
| **E3** | Zip listing pack + marketplace templates | **Missing** | No zip pack endpoint and no `api/exports/templates/*.json`. |
| **P1** | Login + monthly quota (5 listings, 10 checks) | **Missing** | `Product.userId` defaults to `"anonymous"`; no user auth, quota enforcement, or My listings page. |
| **P2** | Live progress stage list | **Partial** | `client/src/components/JobProgress.jsx` polls single stage string/percent; no multi-step spinner/tick list or elapsed time per stage. |
| **P3** | Cost log & dashboard | **Partial** | `api/src/workers/extractFactsWorker.js`, `api/src/routes/usage.js`, `client/src/components/CostPanel.jsx` — undercounts cached LLM/image calls (`0.5/job`), lacks INR shadow pricing, p50/p95 timings, and `Rs 39` margin view. |
| **P5** | Delete my data | **Missing** | No privacy note or cascade delete endpoint. |
| **P6** | Provider interface + `LICENCES.md` | **Partial** | `ai/providers/*` & `ai/LICENCES.md` exist; `DefaultDetectorProvider` still raises `NotImplementedError` instead of wrapping `authenticity.py`, and `docs/LICENCES.md` does not exist yet. |

---

## 3. Confirmation / Refutation of Known Problems `(a)–(h)`

- **(a) Confirmed (cause nuanced):** Apple output was indeed `"Apple Apple, red"` / `"red colour / green colour / Fruit category item / Apple name"` / `"Apple is a fruit. It is categorized as Fruit. ... The product is named Apple."` in live run `(a)`. **Refutation on cause:** it was NOT a deterministic fallback template — [listing.py](ai/listing.py#L378-L438) forced OpenAI `gpt-5-nano` to produce 4–5 bullets and 30–70 words from only 3 thin facts, causing padding; [claims.py](ai/claims.py#L140-L157) then marked all 9 padded claims `"supported"`.
- **(b) Confirmed & Partially Missing:** [gemini_client.py](ai/gemini_client.py#L77-L121) only retries **once** after a fixed `2.0s` delay with no jitter, no `GEMINI_MODEL_CHAIN`, no concurrency limiter or circuit breaker, and no Cloudflare Workers AI text fallback. [listing.py](ai/listing.py#L939-L980) logs `warnings` into [extractFactsWorker.js](api/src/workers/extractFactsWorker.js#L430-L434), which prints raw provider error text in [ListingResults.jsx](client/src/components/ListingResults.jsx#L70-L79), and there is no per-language retry endpoint (`POST /api/listings/:id/retry`).
- **(c) Confirmed:** [extractor.py](ai/extractor.py#L15-L24) extracts only 7 basic keys (no material, shape, condition, variety, features, confidence), `ocr_client.py` skips OCR when `PaddleOCR` is absent instead of using installed `EasyOCR`, and [FactsTable.jsx](client/src/components/FactsTable.jsx#L83-L101) squeezes the missing `Brand` `<input>` beside `[Save]` with no `"Unbranded / loose"` option or ask-back flow.
- **(d) Partially Confirmed / Refined:** In our `1366x768` live DOM check on [ListingResults.jsx](client/src/components/ListingResults.jsx) + [FactsTable.jsx](client/src/components/FactsTable.jsx), `.table-wrap` did not overflow on short Apple values (`529 === 529`), **but** long `Specs`/conflict values wrap awkwardly, and the left grid column in `.results-grid` (`client/src/index.css`) becomes blank empty space below `Product Facts` for the remaining ~2,000px of scroll (`01_apple_results.png`).
- **(e) Confirmed:** On Apple `(a)`, Enhanced packshot displays green `Likely Real (0.32)` with no band scale; `ai/authenticity.py#L186-L189` checks only overall `score >= 0.35`, producing `"All 36 image regions appear consistent ... (highest regional tile score 0.69)"` even when `0.69 > 0.65`! On text-only `(d)`, the AI-generated green tea tin shows green `Likely Real (0.27)`. No large heatmap toggle exists inside `ListingResults.jsx`.
- **(f) Confirmed:** [composite.py](ai/packshot/composite.py#L325-L327) pastes the untouched product pixels, and [fidelity.py](ai/fidelity.py#L181-L210) crops tightly around the cutout to compare source vs output (`Shape: 0.99`, `ΔE: 0.66`), which measures cutout edge invariance (`pixel_test` already checks interior pixel identity at `0` differing pixels).
- **(g) Confirmed:** [extractFactsWorker.js](api/src/workers/extractFactsWorker.js#L16-L23) only counts LLM tokens when `usage` is non-null (cached hits return `usage: null`), causing `CostPanel` to show `0.5 LLM calls / job` and `0.5 Image-gen calls` alongside `"set prices"` labels ([usage.js](api/src/routes/usage.js#L37-L44)).
- **(h) Confirmed (with clarification):** Verify link renders `/verify/<id>` relative text ([TrustCard.jsx](client/src/components/TrustCard.jsx#L179-L184)). `Download Shopify CSV` worked (`200 OK`) when listings existed `(a)` and was greyed out without tooltip when listings were absent `(f)`. Listings are read-only; no Approve/Request change, no Packshot PNG / Trust Card PNG download on results page, and [JobProgress.jsx](client/src/components/JobProgress.jsx) lacks a multi-stage checklist.

---

## 4. Ranked Bugs, UX & Performance Issues

1. **[P0 / Correctness] Misleading Authenticity & Contradictory Tile Explanations** (`ai/authenticity.py#L186-L189`, `ListingResults.jsx`): Green `"Likely Real"` on `Enhanced` and `AI-generated` outputs plus `"all regions consistent"` when tile score > `0.65`.
2. **[P0 / Reliability] Single-Retry LLM Stack Without Model Chain or Fallback** (`ai/gemini_client.py`, `ai/providers/gemini_provider.py`, `ai/listing.py`): Fails fast on Gemini `503`/`429`, lacks backoff/jitter, Cloudflare text fallback, Redis cache, and per-language retry.
3. **[P0 / Listing Quality] Thin-Fact Padding, Key Echoing & English-Only Claims** (`ai/listing.py`, `ai/claims.py`): Generates low-value bullets/descriptions on sparse facts and misses Hindi/Kannada claim checks.
4. **[P1 / UX] Unbalanced Two-Column Results Layout & Cramped Missing-Fact Input** (`client/src/App.jsx`, `client/src/components/FactsTable.jsx`, `client/src/index.css`): Empty left column below facts card, no 5-step workflow stepper, cramped `Brand` input, no `Approve` / `Request change`.
5. **[P1 / Accuracy] Conflicted Multi-Photo Merging & Ignored OCR** (`ai/extractor.py`, `ai/ocr_client.py`): Uploading 3 distinct photos yields all-missing required facts; PaddleOCR unavailability drops OCR instead of falling back cleanly to EasyOCR.
6. **[P1 / Cost & Telemetry] Under-Counted Usage & Zeroed Pricing** (`extractFactsWorker.js`, `usage.js`, `CostPanel.jsx`): Cached calls aren't counted, free-tier vs shadow Rs cost and p50/p95 timings are missing.
7. **[P2 / Security & Exports] Missing Trust Card Signing, Report/Appeal, WooCommerce/Zip, Auth/Quota & Voice** (`TrustCard.js`, `verify.js`, `exportCsv.js`).
8. **[P2 / Performance] Sequential OCR/DINOv2/CLIP Cold Work in Image Branch** (`extractFactsWorker.js`, `fidelity.py`, `authenticity.py`): Total job wall time measured `22.5s–36.5s` (`facts` + `packshot` + `fidelity` + `authenticity` sequential inside image branch).
