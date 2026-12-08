# Catalog Genius

> **Catalog Genius: one platform that creates product listings and proves they are trustworthy.**

- **Team:** AKATSUKI LABS
- **Event:** CODERED'26 Startup Track — MyStartupWave PS 01
- **Grand Finale:** 28–29 Dec 2026, BMSIT&M, Bengaluru

---

## 1. The Problem

- Small sellers—especially in Tier 2 and Tier 3 India—often cannot afford professional photographers or copywriters, resulting in weak listings and lower conversion.
- Generic AI image tools alter logos, labels, and printed text on the actual product and hallucinate specifications, leading to customer returns and distrust.
- Marketplaces currently lack an explained, transparent way to distinguish real product photographs from AI-generated images.

---

## 2. The Solution: Four Stages in One Flow

| Stage | Status | What It Does |
| --- | --- | --- |
| **Generate** | Planned *(Facts extraction Built)* | Builds a studio packshot from the real product with an AI-generated background, plus product copy in English, Hindi, and Kannada. |
| **Audit** | Planned *(Conflict/missing fact check Built)* | Runs a fidelity gate on every generated image against the real product (printed text, shape, colour) and a claim verifier on every fact in the listing. |
| **Authenticate** | Planned | Labels any image as `likely real`, `inconclusive`, or `likely AI`, backed by a visual heatmap and plain-language reasons. |
| **Export** | Planned | Exports ready-to-import files for CSV, WooCommerce CSV, and Shopify. |

---

## 3. What Makes It Different

- **Anchor, don't regenerate *(Planned)*:** Real product pixels stay exact; only the background is AI-generated.
- **Self-auditing *(Planned)*:** Fidelity gate and claim verifier run before anything is published.
- **Create and verify in one platform *(Product Facts Built; full audit & detection Planned)*:** Listing creation and trust verification live in a single workflow.
- **Trust Card on every image *(Planned)*:** Every image carries an `Original`, `Enhanced`, or `AI-generated` label; the AI label cannot be switched off.
- **Honest uncertainty *(Planned)*:** Borderline authenticity cases return `inconclusive` instead of falsely accusing a seller.
- **Two input modes:** Phone photo(s) or short text only *(Input & Product Facts Built; text-only generated images always labelled `AI-generated` and checked for text–image alignment instead of pixel fidelity Planned)*.

---

## 4. Who It Is For

- **Small sellers:** Turn phone photos or brief notes into accurate, marketplace-ready listings without studio costs.
- **D2C brands and agencies:** Scale consistent catalog production while protecting brand packaging and specifications.
- **Marketplace trust teams:** Audit listing images and product claims with calibrated signals and plain-language explanations.

---

## 5. How It Works: The Pipeline

```text
Input (0-3 photos and/or description)                              [Built]
  │
  ▼
Product Facts (seller_text + optional OCR + Gemini vision)         [Built]
  ├─ Each fact tagged with source (seller_text | ocr | vision)     [Built]
  └─ Conflicted or missing facts asked back to seller in UI        [Built]
  │
  ├─────────────────────────┬──────────────────────────────────┐
  ▼                         ▼                                  │
Image Branch [Planned]    Text Branch [Planned]                │
  ├─ Cutout                 ├─ English listing                 │
  ├─ Background             ├─ Hindi & Kannada translations    │
  ├─ Composite & upscale    └─ Claim verifier                  │
  └─ Fidelity gate (up to 2 retries)                           │
  │                         │                                  │
  └─────────────────────────┴──────────────────────────────────┘
  │
  ▼
Authenticity Check on every output image                           [Planned]
  │
  ▼
Trust Cards                                                        [Planned]
  │
  ▼
Seller Review (approve or typed change request)                    [Planned]
  │
  ▼
Export (CSV / WooCommerce CSV / Shopify CSV)                       [Planned]
```

---

## 6. How We Are Building It

### Architecture

- **`client/`** — React + Vite frontend (`http://localhost:5173`) **[Built]**
- **`api/`** — Node.js + Express REST API and BullMQ worker (`http://localhost:5000`) **[Built]**
- **`ai/`** — Python FastAPI service (`http://localhost:8000`) **[Built]**
- **Data & Storage:** MongoDB Atlas (Mongoose models), Redis Cloud (BullMQ job queue), Cloudinary (image storage) **[Built]**

**Why separate `ai/` and use a queue:**
- Keeping `ai/` as a standalone FastAPI service lets us move heavy inference to a GPU host (e.g., Google Colab) without changing `api/`.
- Running slow AI tasks through BullMQ + Redis keeps `api/` non-blocking and tracks per-job `stage`, `progress`, and `error`.

### Free-Only Model Stack

| Component | Purpose | Status |
| --- | --- | --- |
| **Gemini API** (free tier, `google-genai`) | Text & vision Product Facts extraction | Built |
| **PaddleOCR** (CPU) | Optional OCR text extraction from packaging | Built (optional) |
| **FLUX.2 [klein] 4B** (Google Colab + ngrok) | Packshot background & text-only image generation | Planned (stub) |
| **Cloudflare Workers AI FLUX** | Fallback image generation provider | Planned (stub) |
| **rembg / BiRefNet** | Foreground cutout / segmentation | Planned |
| **Real-ESRGAN** | Image upscaling | Planned |
| **CLIP & DINOv2** | Shape/identity checks & authenticity detection | Planned |

### Provider Interface

Model access in `ai/` is decoupled via abstract interfaces in [ai/providers/base.py](ai/providers/base.py) and selected in [ai/providers/factory.py](ai/providers/factory.py) using environment variables:

- `TEXT_VISION_PROVIDER` — currently `gemini` ([gemini_provider.py](ai/providers/gemini_provider.py) wrapping [gemini_client.py](ai/gemini_client.py))
- `IMAGE_PROVIDER` — `flux_colab` ([flux_colab_provider.py](ai/providers/flux_colab_provider.py)) or `cloudflare_flux` ([cloudflare_flux_provider.py](ai/providers/cloudflare_flux_provider.py)); currently stubs raising `NotImplementedError`
- `DETECTOR_PROVIDER` — `default` ([default_detector.py](ai/providers/default_detector.py)); currently a stub raising `NotImplementedError`

This lets models be swapped when free tiers or endpoints change without rewriting [ai/extractor.py](ai/extractor.py). Model and dataset licences are tracked in [ai/LICENCES.md](ai/LICENCES.md) (drafts, all marked **needs verification**).

### Planned Fidelity Gate Thresholds *(Starting Values, To Be Tuned)*

- **Printed text similarity:** `>= 0.95`
- **Shape / identity cosine similarity:** `>= 0.90`
- **Colour mean CIEDE2000:** `<= 5`

### Planned Authenticity Engine

- Combines a calibrated **CLIP** classifier, noise/frequency signals, and **EXIF** metadata.
- Decision bands:
  - `< 0.35` → `likely real`
  - `0.35 – 0.65` → `inconclusive`
  - `> 0.65` → `likely AI`
- Evaluated on held-out generators and reported honestly.

---

## 7. Build Plan and Status

| Day | Plan | Gate | Status |
| --- | --- | --- | --- |
| **Day 1** | Foundations, upload, and Product Facts | — | **In progress** |
| **Day 2** | Packshot generation and text-only image | — | Planned |
| **Day 3** | Listing in EN/HI/KN, end-to-end flow, CSV | **M1** | Planned |
| **Day 4** | Fidelity gate, regeneration loop, claim verifier, audit panel | **M2** | Planned |
| **Day 5** | Authenticity engine | — | Planned |
| **Day 6** | Trust Card, review & refine, Shopify CSV | **M3** | Planned |
| **Day 7** | Evaluation, cost log, freeze, rehearsal | **M4** | Planned |

### Day 1 Built vs. Not Built Yet

- **Built:**
  - `api/`: `POST /api/products`, `GET /api/jobs/:id`, `GET /api/products/:id`, `PATCH /api/products/:id/facts`, `GET /health`, BullMQ queue + worker, Cloudinary uploads.
  - `ai/`: `POST /ai/extract-facts` (Gemini vision + optional PaddleOCR + seller text, conflict & missing-key detection), `GET /health`, `ai/providers/` interface, [ai/test_extract.py](ai/test_extract.py), [ai/LICENCES.md](ai/LICENCES.md).
  - `client/`: React **"Create listing"** page with 1–3 photo uploads & previews, live 1.5s job progress bar, and editable Product Facts table.
- **Not built yet:** packshots, listings, fidelity gate, claim verifier, authenticity engine, Trust Cards, exports.

### MVP Scope

- **In scope (7-day MVP):** 2 demo categories (`packaged goods`, `apparel`), 10-product test set, typed change requests only.
- **Out of scope:** voice input, C2PA signing, direct Shopify API push, and cryptographic card signing.

---

## 8. Setup and Running

### Prerequisites

- **Node.js** (with `npm`)
- **Python 3.10–3.12**

### Environment Variables

Copy each `.env.example` to `.env` before running:

```bash
cp api/.env.example api/.env
cp ai/.env.example ai/.env
cp client/.env.example client/.env
```

**`api/.env`** (template: [api/.env.example](api/.env.example)):
- `PORT` — Express HTTP server port (`5000`).
- `MONGO_URI` — MongoDB Atlas / MongoDB connection string.
- `REDIS_URL` — Redis Cloud / Redis URL for BullMQ (`redis://` or `rediss://`).
- `CLOUDINARY_CLOUD_NAME` — Cloudinary cloud name.
- `CLOUDINARY_API_KEY` — Cloudinary API key.
- `CLOUDINARY_API_SECRET` — Cloudinary API secret.
- `AI_SERVICE_URL` — Base URL of the AI service (`http://localhost:8000` for local runs, or the `ngrok` URL when `ai/` runs on Google Colab).

**`ai/.env`** (template: [ai/.env.example](ai/.env.example)):
- `GEMINI_API_KEY` — Google Gemini API key.
- `GEMINI_MODEL` — Gemini model name available on your tier.
- `CF_ACCOUNT_ID` — Cloudflare account ID (for planned Cloudflare Workers AI fallback).
- `CF_API_TOKEN` — Cloudflare API token (for planned Cloudflare Workers AI fallback).
- `TEXT_VISION_PROVIDER` — Text/vision provider (`gemini`).
- `IMAGE_PROVIDER` — Image provider (`flux_colab` or `cloudflare_flux`).
- `DETECTOR_PROVIDER` — Authenticity detector provider (`default`).

**`client/.env`** (template: [client/.env.example](client/.env.example)):
- `VITE_API_URL` — Base URL of the Express API (e.g., `http://localhost:5000`).

### Run the Services

1. **AI service (`ai/`, port `8000`):**
   ```bash
   cd ai
   python -m venv venv
   # Windows: venv\Scripts\activate
   # macOS/Linux: source venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --reload --port 8000
   ```

2. **API + BullMQ worker (`api/`, port `5000`):**
   ```bash
   cd api
   npm install
   npm run dev
   ```

3. **Client (`client/`, port `5173`):**
   ```bash
   cd client
   npm install
   npm run dev
   ```

---

## 9. API Reference

### Express API (`api/`, port `5000`)

- `POST /api/products` — Accepts multipart `images` (0–3 `jpg`/`png`/`webp`, max 8 MB each) and/or `description`, uploads images to Cloudinary, creates Product/Job records, queues `extract-facts`, and returns `{ productId, jobId }`.
- `GET /api/jobs/:id` — Returns `{ jobId, productId, stage, progress, error }` for polling job progress.
- `GET /api/products/:id` — Returns the product document including its `facts[]` array.
- `PATCH /api/products/:id/facts` — Updates or confirms a fact (`{ key, value }`), setting `source` to `"seller_text"` and `status` to `"ok"`.
- `GET /health` — Returns `{ status, mongodb, redis }` connection status.

### FastAPI AI Service (`ai/`, port `8000`)

- `POST /ai/extract-facts` — Accepts `{ image_urls: [0-3 strings], description?: string }`, downloads images, runs optional OCR + `TextVisionProvider`, and returns `{ facts: [{ key, value, source: "seller_text"|"ocr"|"vision", status: "ok"|"conflicted"|"missing", alternatives: [{ value, source }] }] }`.
- `GET /health` — Returns `{ status, service, providers }` showing configured provider names.

---

## 10. Known Notes

- **Redis Cloud free plan warning:** BullMQ prints an eviction-policy warning (`volatile-lru` instead of `noeviction`) on Redis Cloud free tier; safe to ignore for now.
- **PaddleOCR is optional:** If `paddleocr` is not installed or fails to initialize, `ai/` logs a warning and continues running with Gemini vision and seller text.
- **Gemini free tier model:** `GEMINI_MODEL` must be a model currently available on the Gemini free tier.

---

## 11. Security

- **Never commit `.env` files** (excluded in [.gitignore](.gitignore); only `.env.example` templates are tracked).
- **Rotate any key immediately** if a secret, token, or database URI is ever exposed.
- **`client/` holds no secrets:** `client/.env` only stores `VITE_API_URL`.
