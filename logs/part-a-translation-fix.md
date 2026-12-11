# Part A Translation Bug Fix & Gemini Free-Tier Enforcement Log (2026-12-11)

## Problem
Hindi and Kannada translations failed with `OpenAI API error (HTTP 403)` because `listing.py`, `claims.py`, and `interpret.py` defaulted to `openai` and `resilient_llm.py` unconditionally included `openai` whenever `OPENAI_API_KEY` was set, while concurrent `Promise.all` calls in `extractFactsWorker.js` collided with free-tier rate/load bursts.

## What Changed & Why
- **`ai/providers/factory.py` & `ai/providers/resilient_llm.py`**: Gated OpenAI strictly behind `ENABLE_OPENAI=1` (off by default). Updated `DEFAULT_GEMINI_CHAIN` to active free Gemini models (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-flash-lite-latest`, `gemini-flash-latest`) + `cloudflare_text` fallback, normalized non-opt-in `openai` preferences cleanly to `gemini`, and increased `429`/`503` backoff cap to `8.0s`.
- **`ai/listing.py`, `ai/claims.py`, `ai/interpret.py`, `ai/.env.example`**: Changed default provider preferences from `"openai"` to `"gemini"`, allowed full fallback chain traversal (`max_targets=None`, `max_attempts=3`), added `0.8s` pacing between sequential Hindi and Kannada retries, and documented `ENABLE_OPENAI=0` in `ai/.env.example`.
- **`api/src/workers/extractFactsWorker.js`**: Replaced concurrent `Promise.all([translateLang("hi"), translateLang("kn")])` with sequential `translateLang("hi")` → `800ms` delay → `translateLang("kn")` after concurrent execution still triggered a `503` spike on `kn`.
- **Cache & typo cleanup**: Removed the two stale cache files in `ai/cache/` containing `"Crips texture..."` and confirmed `cache/` (`ai/cache/`) is ignored by `.gitignore`.
- **`client/src/components/ListingResults.jsx`**: Added `hi`, `kn`, and `all_3_langs` labels to `formatTimingName()`.
- **`AGENTS.md`**: Created the root engineering rules file.
