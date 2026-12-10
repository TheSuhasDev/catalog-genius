# Catalog Genius

> **Catalog Genius: one platform that creates product listings and proves they are trustworthy.**

- **Team:** AKATSUKI LABS
- **Event:** CODERED'26 Startup Track — MyStartupWave PS 01
- **Grand Finale:** 28–29 Dec 2026, BMSIT&M, Bengaluru

---

## 1. What Catalog Genius Is

Catalog Genius combines catalog creation and trust verification in one platform for small sellers, D2C brands, and marketplace trust teams:

1. **Generate:** Extracts structured Product Facts from 0–3 photos and/or a seller description, builds an **anchored packshot** (keeping real product pixels untouched behind an AI-generated background) or a **text-only AI image** (always labelled `AI-generated`), and writes marketplace listings in **English**, **हिन्दी (Hindi)**, and **ಕನ್ನಡ (Kannada)**.
2. **Audit:** Runs a 3-signal **Fidelity Gate** (`EasyOCR` printed text, `DINOv2-small` shape cosine, `CIEDE2000` colour ΔE) on packshots with automatic retry, and a **Claim Verifier** (deterministic rules + batched LLM check) on the English listing before translation.
3. **Authenticate:** Scores any image as `likely_real`, `inconclusive`, or `likely_ai` with a calibrated CLIP ViT-B/32 classifier, generates a 6×6 tile heatmap overlay, checks camera EXIF metadata, and publishes a shareable **Trust Card** (`/verify/:publicId`) with an unhideable AI disclosure notice.
4. **Export & Cost Telemetry:** Exports marketplace-ready UTF-8 BOM **CSV** and **Shopify CSV** files, and tracks LLM token counts, image-generation calls, GPU seconds, and unit economics per job.

---

## 2. Architecture

| Layer | Directory | Tech Stack | Port | Role |
| --- | --- | --- | --- | --- |
| **Frontend** | `client/` | React 19, Vite 6, `html-to-image` | `5173` | Create listing upload & results UI, Facts editor, 3-language tabs, Claim check, Trust Cards, Check any image (`/check`), public `/verify/:publicId` route, Cost panel. |
| **API & Worker** | `api/` | Node.js, Express, Mongoose (MongoDB), BullMQ (`ioredis`), Multer, Cloudinary | `5000` | Accepts product uploads/descriptions, runs async BullMQ pipeline (facts → parallel image/fidelity/authenticity & listing/claims branches → TrustCard + usage telemetry), serves CSV/Shopify exports & `/api/usage`. |
| **AI Service** | `ai/` | Python FastAPI, PyTorch CUDA (`RTX 3050` / CPU fallback), `rembg`, `EasyOCR`, `DINOv2`, `CLIP ViT-B/32`, `openai`, `google-genai`, Cloudflare Workers AI | `8000` | Stateless inference endpoints (`/ai/extract-facts`, `/ai/packshot`, `/ai/generate-image`, `/ai/listing`, `/ai/fidelity`, `/ai/authenticity`) backed by swappable providers (`ai/providers/`) and disk caching (`ai/cache/`). |

### Data & Storage

- **MongoDB** stores `products`, `jobs`, `images`, `listings`, and `trustcards`.
- **Redis + BullMQ** runs background generation asynchronously so HTTP requests stay fast.
- **Cloudinary** hosts uploaded input photos, generated packshots/images, and authenticity heatmap overlays.

---

## 3. Setup and Running

### Prerequisites

- **Node.js** (18+ / 20+ recommended) and `npm`
- **Python 3.10–3.12** (with optional NVIDIA CUDA GPU; CPU fallback supported)

### Environment Variables

Create `.env` files by copying each `.env.example` template and filling in real values locally. **Never commit `.env` files.**

```bash
cp api/.env.example api/.env
cp ai/.env.example ai/.env
cp client/.env.example client/.env
```

#### `api/.env` (see [api/.env.example](api/.env.example))
- `PORT` — Express API port (`5000`)
- `MONGO_URI` — MongoDB connection string
- `REDIS_URL` — Redis / Redis Cloud URL (`redis://` or `rediss://`)
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` — Cloudinary media upload credentials
- `AI_SERVICE_URL` — AI service base URL (`http://localhost:8000` locally or ngrok URL for remote GPU)
- `COST_GPU_PER_HOUR_USD`, `COST_LLM_INPUT_PER_1M_USD`, `COST_LLM_OUTPUT_PER_1M_USD`, `COST_IMAGE_GEN_PER_IMAGE_USD`, `USD_INR`, `LISTING_PRICE_INR` — Unit economics pricing variables (all default to `0`; UI displays `set prices` until configured)

#### `ai/.env` (see [ai/.env.example](ai/.env.example))
- `GEMINI_API_KEY`, `GEMINI_MODEL` — Google Gemini API credentials for `/ai/extract-facts` (and fallback)
- `OPENAI_API_KEY`, `OPENAI_MODEL` — OpenAI credentials (`gpt-5-nano` for `/ai/listing` and claim verification)
- `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_IMAGE_MODEL` — Cloudflare Workers AI (`@cf/black-forest-labs/flux-1-schnell`)
- `TEXT_VISION_PROVIDER`, `LISTING_PROVIDER`, `TRANSLATE_PROVIDER` — Text/vision provider routing
- `IMAGE_PROVIDER`, `DETECTOR_PROVIDER` — Image & detector provider selection
- `LISTING_MOCK`, `EXTRACT_MOCK` — Set to `1` for offline cached/mock responses (`0` for live calls)

#### `client/.env` (see [client/.env.example](client/.env.example))
- `VITE_API_URL` — Base URL of the Express API (`http://localhost:5000`)

---

### Install and Run the Three Services

1. **AI Service (`ai/`, port `8000`):**
   ```bash
   cd ai
   python -m venv venv
   # Windows PowerShell:
   .\venv\Scripts\Activate.ps1
   # Optional CUDA PyTorch install for NVIDIA GPUs:
   # pip install torch torchvision --index-url https://download.pytorch.org/whl/cu130
   pip install -r requirements.txt
   .\venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
   ```
   *(If `ai/models/authenticity_clf.joblib` does not exist yet, download `TheKernel01/Tiny-GenImage` shard 0 into `datasets/tiny_genimage/` and run `python train_authenticity.py` inside `ai/`.)*

2. **API + BullMQ Worker (`api/`, port `5000`):**
   ```bash
   cd api
   npm install
   npm run dev
   ```

3. **Frontend (`client/`, port `5173`):**
   ```bash
   cd client
   npm install
   npm run dev
   ```

4. **Seed Demo Products (optional, uses cached/live pipeline):**
   With `ai/` and `api/` running:
   ```bash
   cd api
   node scripts/seed-demo.js
   ```
   This processes up to 3 images from `testset/` (or 3 fallback text-only products if `testset/` is empty), waits for job completion, and prints each `productId`, `jobId`, and Trust Card `publicId`.

---

## 4. API Reference

### Express API (`http://localhost:5000`)
- `POST /api/products` — Multipart `images` (0–3 files) and/or `description`; queues full pipeline and returns `{ productId, jobId }`.
- `GET /api/jobs/:id` — Returns job `status`, `stage`, `progress`, `timings`, `failed_languages`, `warnings`, `error`.
- `GET /api/products/:id` — Returns the product with `facts`, `images`, `listings` (including `claims`), `trustCards`, `omitted_facts`, `failed_languages`, `warnings`, and `timings`.
- `PATCH /api/products/:id/facts` — Confirms or edits a product fact (`source: "seller_text"`, `status: "ok"`).
- `GET /api/products/:id/export?target=csv|shopify` — Downloads UTF-8 BOM standard CSV or Shopify import CSV (`404` if no listing).
- `POST /api/authenticate` — Multipart `image` check forwarded to `/ai/authenticity`.
- `GET /api/verify/:publicId` — Public, read-only endpoint returning a Trust Card by its 12-character `publicId`.
- `GET /api/usage` — Returns average job time, LLM call/token counts, image-gen calls, GPU seconds, cost, and gross margin.
- `GET /health` — Reports API, MongoDB, and Redis health.

### FastAPI AI Service (`http://localhost:8000`)
- `POST /ai/extract-facts` — Extracts structured Product Facts (`seller_text` + optional `ocr` + `vision`) with conflict and missing detection.
- `POST /ai/packshot` — Generates clean empty background, composites untouched cutout + shadow, and verifies pixel invariance (`pixel_test`).
- `POST /ai/generate-image` — Generates a text-only product image (`label: "ai-generated"`) verified with CLIP alignment & optional OCR check.
- `POST /ai/listing` — Generates verified English listing + **Claim Check** + parallel Hindi/Kannada translations (supports partial HTTP 200 if one translation fails).
- `POST /ai/fidelity` — Runs `EasyOCR` text similarity, `DINOv2-small` shape cosine similarity, and `CIEDE2000` colour ΔE checks.
- `POST /ai/authenticity` — Scores image authenticity via calibrated CLIP ViT-B/32, builds a 6×6 tile heatmap overlay, inspects EXIF, and explains in 4 sentences.
- `GET /health` — Reports configured providers.

---

## 5. 8-Step Demo Script

1. **The Problem:** Small sellers in Tier 2/3 India lack affordable studio photography and accurate multilingual copy; generic AI tools warp brand labels/logos and hallucinate specs while marketplaces have no transparent AI provenance check.
2. **Upload & Live Progress (`http://localhost:5173`):** Upload the apple photo (`red-apple-isolated-clipping-path-19130134.jpg`) or enter a short description (`Surya Spices Haldi Powder, 100 g red pouch`) and click Create; watch BullMQ progress update every 1.5s across `facts` → `branches` → `saving`.
3. **Anchored Packshot & Fidelity Scores:** View the large `Enhanced` output beside the original photo with the notice `"Background is AI-generated; the product pixels are unchanged"`, plus zero-pixel-drift `pixel_test` and Fidelity Gate metrics (`text_similarity`, `shape_similarity`, `colour_delta_e`; auto-retries once on `wooden_table` if needed).
4. **3-Language Listing & Claim Check:** Switch across `English`, `हिन्दी`, and `ಕನ್ನಡ` tabs (rendered with Noto Sans Devanagari and Noto Sans Kannada), inspect omitted conflicted facts, and review the **Claim check** table mapping every English claim back to its `fact_key` or flag status.
5. **Trust Cards & Public Verification Link:** Inspect the permanent Trust Card below the output image (whose AI disclosure notice cannot be hidden), click `/verify/:publicId` to open the standalone read-only card, click **Copy verify link**, and click **Download card as PNG**.
6. **Check Any Image (`/check`):** Switch to **Check any image**, upload any photo (`apple_packshot` or `apple_drift_ai`), view the verdict badge (`Likely real` / `Inconclusive` / `Likely AI`), toggle the 6×6 tile heatmap overlay, and read the EXIF and plain-language reasons.
7. **CSV & Shopify CSV Export:** Click **Download CSV** (multi-language tabular export) and **Download Shopify CSV** (Shopify product import format with English body/bullets plus Hindi and Kannada sections).
8. **Unit Economics & Cost Panel:** Scroll to the **Unit economics & usage** panel displaying average job duration, GPU seconds, LLM calls/tokens, image-gen calls, and configurable per-listing cost & gross margin.

---

## 6. Known Limits & Measured Metrics

- **Basic Authenticity Detector Scope:** Trained on a small public subset (`TheKernel01/Tiny-GenImage` validation shard 0: `1,636` train/val/test images + `11` local AI outputs) plus `125` completely held-out `Midjourney` images (`CC BY-NC-SA 4.0`, needs licence verification). Measured test accuracy on seen sources is `84.8%` with `14.3%` false-accusation rate (`> 0.65`) on seen real photos; held-out `Midjourney` accuracy is `85.6%`. Accuracy on other unseen generators is unknown beyond that held-out report, so compressed or edited real photos may fall into `inconclusive` (`0.35–0.65`) or trigger false positives.
- **Translations Need Native-Speaker Review:** Automated Hindi and Kannada translations enforce target-script and unit checks, but idiomatic phrasing and terminology should be reviewed by native speakers before large-scale production use.
- **Hardware & Environment Notes:** `Real-ESRGAN` is incompatible with `torchvision>=0.29` (`functional_tensor` removed), so packshot upscaling automatically uses the Lanczos fallback (`upscaler: "lanczos"`). PaddleOCR is optional (`EasyOCR` runs printed-text verification in `fidelity.py`). Redis Cloud free-tier eviction warnings are safe to ignore for MVP queues. See [ai/LICENCES.md](ai/LICENCES.md) for upstream model/dataset licence status (marked *needs verification*).
