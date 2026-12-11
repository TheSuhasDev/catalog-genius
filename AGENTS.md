# Catalog Genius — Engineering Rules (AKATSUKI LABS)

These rules govern all changes across `client/`, `api/`, and `ai/` in Catalog Genius (`CODERED'26 Startup Track`).

1. **Specification is the source of truth:** Follow the product architecture and audit requirements faithfully; report measured numbers honestly without fabricated or hardcoded sample data.
2. **Strict service boundary:** Node (`api/`) never calls any LLM, vision, or image-generation model directly. Every model invocation routes through `ai/` and the provider interfaces in `ai/providers/`.
3. **Free tier only:** Use Gemini API free tier (`GEMINI_MODEL` + free Gemini fallback chain) and Cloudflare Workers AI free tier / Colab FLUX. No paid APIs or billing-enabled accounts. OpenAI is disabled by default (`ENABLE_OPENAI=0`) and may not run unless explicitly enabled via `ENABLE_OPENAI=1`.
4. **Anchor, never regenerate product pixels:** In photo mode, the seller's real product pixels remain exact; only the background scene is generated and audited via the Fidelity Gate (`text >= 0.95`, `shape >= 0.90`, `colour ΔE <= 5.0`) and `0`-diff pixel check.
5. **Grounded listing claims & non-removable Trust Cards:** Listings may state only verified Product Facts. `AI-generated` and `Enhanced` disclosure notices on Trust Cards can never be hidden or switched off. Uncertain authenticity defaults to `"inconclusive"`.
6. **Zero secrets in git:** Never read, print, log, modify, or commit `.env` files (`api/.env`, `ai/.env`, `client/.env`) or hard-code secret keys/tokens in source or commit history. Keep `cache/`, `outputs/`, `datasets/`, `testset/`, and `ai/models/` gitignored.
7. **Session tracking:** Update `PROGRESS.md` (`Changes`) and add a session note in `logs/` at the end of every work session.
