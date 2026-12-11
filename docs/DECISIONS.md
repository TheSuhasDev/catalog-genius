# Catalog Genius — Architecture & Implementation Decisions

## Phase 0 Decisions

1. **Browser Automation via Playwright + Local Chrome (`executable_path`):**
   - The DevTools `browser` subagent could not attach because the user's open desktop Chrome had no active `DevToolsActivePort`. Rather than interrupting the user, automated UI and visual verification runs through Python `playwright` launching installed `Google Chrome` (`headless=True`) with `1366x768` and `1920x1080` viewports so every flow and layout fix can be verified programmatically with screenshots.

2. **OCR Fallback Strategy (`EasyOCR` when `PaddleOCR` is absent):**
   - `PaddleOCR` is optional and not installed in `ai/venv`, whereas `EasyOCR` (GPU-accelerated) is already installed for `ai/fidelity.py`. In Phase 1, `ai/ocr_client.py` will fall back cleanly from `PaddleOCR` to `EasyOCR` so `extractor.py` and `alignment.py` always obtain real OCR text from product packaging photos.

3. **Backwards-Compatible Schema & API Extensions (Rule 6):**
   - Existing endpoints (`/api/products`, `/api/jobs/:id`, `/api/products/:id/export`, `/api/verify/:publicId`, `/api/usage`, `/ai/*`), MongoDB fields, and `.env` keys remain intact. New fields (`generatedBy`, `promptVersion`, `editHistory`, `qualityScore`, `signature`, `shadowCostInr`, `userId`/`quota`, `rounds`) are strictly additive with safe defaults for existing documents.

4. **LLM Resilience Stack Order (`ai/providers/resilient_llm.py`):**
   - Primary text/vision/listing/claims provider calls honor the configured provider (`openai` / `gemini` via env routing), wrap retries with exponential backoff + jitter (`3` tries on `429`/`500`/`502`/`503`/timeout), walk `GEMINI_MODEL_CHAIN` across current free-tier Gemini models, apply a semaphore concurrency limiter + short-window circuit breaker, fall back to Cloudflare Workers AI text (`@cf/meta/llama-3.1-8b-instruct` or configured `CF_TEXT_MODEL`) as last resort, and share Redis + disk caching keyed by `sha256(facts + lang + prompt_version + task)`.

5. **Free-Tier Cost + Shadow Cost Dual Accounting:**
   - Every job tracks real API cost (`Rs 0` on free tiers) alongside configurable production shadow cost (`COST_LLM_INPUT_PER_1M_INR`, `COST_LLM_OUTPUT_PER_1M_INR`, `COST_GPU_PER_HOUR_INR`, `COST_IMAGE_GEN_PER_IMAGE_INR`, `LISTING_PRICE_INR=39`) so unit economics and gross margin are always computed from real token/call/GPU logs without `"set prices"` placeholders.

## Phase 2–4 Decisions

6. **Progressive 5-Step Workspace UI (`ResultsWorkspace.jsx`) & Fixed Table Layout:**
   - Replaced the tall asymmetric grid (which caused ~2,000px of blank left column space and narrow input wrapping) with a 5-step pill stepper (`Facts`, `Image`, `Listing`, `Audit`, `Export`, or `All 5 steps`), a sticky left product summary card, and fixed-column widths (`table-layout: fixed` with `overflow-wrap: anywhere` on values and `white-space: nowrap` on buttons), eliminating horizontal scrollbars at both `1366x768` and `1920x1080`.

7. **Truthful Authenticity Presentation (`AuthenticityPanel.jsx`, `ai/authenticity.py`):**
   - Enhanced packshots explicitly separate product pixel provenance (`"Product pixels: unchanged from your uploaded photo"`) from the AI scene (`"Background: AI-generated scene"`) alongside whole-image detector output across a 3-band scale (`0–35%` Real, `35–65%` Inconclusive, `65–100%` Likely AI).
   - Fixed `_build_reasons()` in `ai/authenticity.py` so any localized patch exceeding `0.65` emits an explicit regional patch warning regardless of global score, preventing contradictory `"All 36 regions consistent"` copy. Also added JUMBF/C2PA header scanning and EXIF consistency heuristics.

8. **Cryptographic Trust Card Signing (`trustCardSigning.js`, `VerifyPage.jsx`):**
   - Every generated Trust Card signs a canonical sorted-JSON payload containing `{ publicId, imageHash (SHA-256), label, fidelity summary, alignment summary, authenticity summary, signedAt }` using `HMAC-SHA256` (`TRUSTCARD_SECRET`). Public `GET /api/verify/:publicId` returns `signatureValid`, and `/verify/:publicId` supports user appeals/reports stored in `trustcardreports`.

9. **Protected Seller Refinement Loop (`ai/interpret.py`, `POST /api/products/:id/refine`):**
   - Photo mode permits background style, lighting, framing, and fact/copy edits (up to 3 rounds), while deterministically + LLM-guarding against requests that modify real product pixels (`colour`, `shape`, `logo`, `printed text`), declining with an explanation and preserving `pixel_test` invariance. Approving image/listing locks edits cleanly.

10. **Lightweight Demo Account, Free Monthly Quota & Cascade Delete (`auth.js`, `User.js`):**
    - Added optional HMAC-signed email login (`5` listings + `10` image checks per month with auto monthly reset, payments stubbed) and full cascade `DELETE /api/auth/me` across `Products`, `Jobs`, `Images`, `Listings`, `TrustCards`, and `TrustCardReports`, while keeping anonymous local workflow functional.

11. **Cloudflare Workers AI Free-Tier Caching & Backdrop Fallback (`cloudflare_flux_provider.py`):**
    - After burning Cloudflare's 10,000 daily free neurons across repeated test suites, `CloudflareFluxImageProvider` caches generated assets by SHA-256 key under `ai/cache/images/`, drops deprecated models, and falls back gracefully on HTTP `429` daily limits: `generate_background` reuses local pre-generated FLUX backdrops (`ai/outputs/packaged_goods_*.png`) with `rembg` cutout + 0-diff pixel anchoring, and `generate_image` falls back to pre-generated category assets when daily quota is exhausted while keeping fidelity/authenticity checks live and unmocked.

12. **Voice Input (`G9`) & Non-Blocking Quality Precheck:**
    - Implemented Web Speech API (`SpeechRecognition` for `en-IN`, `hi-IN`, `kn-IN`) with `MediaRecorder` -> `POST /api/transcribe` -> `POST /ai/transcribe` (`faster-whisper tiny` on CPU, installed with `--no-deps` so `onnxruntime-gpu` and PyTorch `cu130` stay untouched) as editable transcript fallback. Client-side Canvas pre-check warns on `<500px`, darkness, or low Laplacian variance without blocking uploads.
