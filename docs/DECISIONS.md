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
