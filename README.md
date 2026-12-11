# Catalog Genius

> **Catalog Genius: one platform that creates product listings and proves they are trustworthy.**

- **Team:** AKATSUKI LABS
- **Event:** CODERED'26 Startup Track — MyStartupWave PS 01
- **Grand Finale:** 28–29 Dec 2026, BMSIT&M, Bengaluru

---

## 1. What Catalog Genius Is

Catalog Genius lets sellers turn raw phone photos and/or a short description into marketplace-ready, verified listings while cryptographically proving which parts are authentic camera pixels versus AI-generated pixels:

1. **Generate (Photo or Text-Only Mode):**
   - Extracts structured **Product Facts** (`name`, `variety_type`, `brand`, `category`, `colours`, `material`, `size_weight_quantity`, `pack_type`, `visible_text`, `shape`, `condition`, `features`, `variants`, `specs`) with source tags (`vision`, `ocr`, `seller_text`, `seller`), confidence scores, conflict flags, and one-click ask-back chips (`Unbranded / loose` + missing/conflicted chips).
   - **Photo mode:** Cuts out the real product via `rembg` (`isnet-general-use`), generates an empty studio background (`studio_white`, `wooden_table`, or `marble_counter`), matches lighting onto the background ONLY, casts a soft shadow, and pastes the untouched product pixels last (`pixel_test` asserts `0` differing interior pixels).
   - **Text-only mode:** Generates a `1024×1024` illustration from verified facts via `get_image_provider()`, permanently labelled `AI-generated` ("Generated illustration, not a camera photograph"), verified by CLIP ViT-B/32 alignment + OCR check.
   - Writes factual listings in **English**, **हिन्दी (Hindi)**, and **ಕನ್ನಡ (Kannada)** with code-side lint + Listing Quality Score (`0–100`) and per-language status/retry (`Retry Hindi` / `Retry Kannada`).

2. **Audit (`Fidelity Gate` & `Claim Verifier`):**
   - **Fidelity Gate (`/ai/fidelity`):** Checks `EasyOCR` text similarity (`>= 0.95`), `DINOv2-small` shape cosine (`>= 0.90`), and `CIEDE2000` colour ΔE (`<= 5.0`), auto-retrying up to **2 times** across alternative styles before flagging (`TEXT_DRIFT`, `SHAPE_DRIFT`, `COLOUR_DRIFT`) with a seller re-run button.
   - **Claim Verifier (`/ai/listing` & `PATCH /api/listings/:id`):** Splits EN/HI/KN listings into atomic claims, verifies units/banned terms deterministically + with an LLM judge, removes unsupported/contradicted lines, and renders a transparent **Claim check** table.
   - **Compare with Generic AI (`/api/products/:id/compare-generic`):** Side-by-side comparison showing our anchored packshot vs. an unanchored generic AI generation under the same Fidelity Gate and Authenticity detector.

3. **Authenticate & Sign Trust Cards:**
   - **Calibrated CLIP ViT-B/32 Authenticity Check (`/ai/authenticity`):** Produces a 0–1 score across three bands (`< 0.35` likely real, `0.35–0.70` inconclusive, `> 0.70` likely AI — calibrated on the validation split to achieve `2.29%` false accusations on real test photos at the trade-off of `15.85%` inconclusive verdicts; `82.01%` test accuracy / `68.00%` held-out `Midjourney` above cutoff), a toggleable **6×6 patch heatmap overlay**, EXIF consistency & C2PA header scan, and plain-language reasons (always separating real product pixels from AI background on `Enhanced` images).
   - **Signed Trust Cards (`/verify/:publicId`):** Every output image receives a **Trust Card** signed via **HMAC-SHA256** (`TRUSTCARD_SECRET`), rendered with QR code, threshold tooltips, PNG download, permanent non-removable AI notice, signature validity badge (`Signature valid`), and public **Report / appeal** submission (`POST /api/verify/:publicId/report`).

4. **Review, Refine, Export & Batch:**
   - **5-Step Progressive Workspace:** Live step progress checklist, sticky summary card, before/after comparison slider, inline fact & listing editors, **Approve & lock**, **Request change** (`max 3 rounds`, guarding against product pixel alteration in photo mode), **3-style background variant strip**, **Voice input** (Web Speech API + local `faster-whisper tiny` fallback), and non-blocking client photo pre-check.
   - **Accounts & Data Control:** Optional email login with monthly free-tier quota (`5` listings / `10` checks per month), **My listings** workspace history, and one-click **Delete my data** (`DELETE /api/auth/me`).
   - **Exports:** Generic CSV, WooCommerce CSV, Shopify Admin CSV, `.zip` full listing pack (`CSVs + JSON + images + Trust Card PNGs`), starter marketplace templates (`Amazon India`, `Flipkart`, `Meesho` with explicit verification disclaimer), **Share on WhatsApp**, and **Batch (≤10 SKUs)** upload & combined CSV export.

---

## 2. Architecture & Free-Tier Stack

| Layer | Directory | Tech Stack | Port | Role |
| --- | --- | --- | --- | --- |
| **Frontend** | `client/` | React 19, Vite 6, `jszip`, `qrcode`, `html-to-image` | `5173` | 5-step seller workspace, Batch mode, My listings, Check any image (`/check`), public `/verify/:publicId`. |
| **API & Worker** | `api/` | Node.js, Express, MongoDB (Mongoose), Redis + BullMQ (`ioredis`), Multer, Cloudinary | `5000` | Auth/quota middleware, async queue pipeline, HMAC Trust Card signing, CSV/template/batch exports, `/api/usage` cost & timing dashboard. |
| **AI Service** | `ai/` | Python FastAPI, PyTorch (`cu130` RTX 3050 / CPU fallback), `rembg`, `EasyOCR`, `DINOv2`, `open-clip`, `faster-whisper` (`tiny`), `google-genai`, `openai`, Cloudflare Workers AI | `8000` | Stateless ML inference (`/ai/*`) routed through `ai/providers/` + `ResilientLLMClient` (retries, backoff+jitter, circuit breaker, Redis + disk cache). |

See [`docs/AUDIT.md`](docs/AUDIT.md), [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/METRICS.md`](docs/METRICS.md), and [`docs/LICENCES.md`](docs/LICENCES.md) for architecture notes, benchmark numbers, and upstream licence checks.

---

## 3. Setup and Running

### Prerequisites
- **Node.js** 18+ / 20+ and `npm`
- **Python 3.10–3.12** (NVIDIA CUDA GPU optional; automatic CPU fallback included)

### Environment Setup (Copy Templates Only — Never Commit `.env`)

```bash
cp api/.env.example api/.env
cp ai/.env.example ai/.env
cp client/.env.example client/.env
```

- **`api/.env.example`:** `PORT`, `MONGO_URI`, `REDIS_URL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `AI_SERVICE_URL`, `PUBLIC_BASE_URL`, `TRUSTCARD_SECRET`, `AUTH_SECRET`, `QUOTA_LISTINGS_PER_MONTH`, `QUOTA_CHECKS_PER_MONTH`, `FORCE_DRIFT_TEST`, plus shadow/unit pricing vars (`COST_*`, `SHADOW_*`, `USD_INR`, `LISTING_PRICE_INR`).
- **`ai/.env.example`:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_CHAIN`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_IMAGE_MODEL`, `CF_TEXT_MODEL`, `REDIS_URL`, `TEXT_VISION_PROVIDER`, `LISTING_PROVIDER`, `TRANSLATE_PROVIDER`, `IMAGE_PROVIDER`, `DETECTOR_PROVIDER`, `LLM_MAX_CONCURRENCY`, `LISTING_MOCK`, `EXTRACT_MOCK`.
- **`client/.env.example`:** `VITE_API_URL` (`http://localhost:5000`).

### Run All Three Services (Windows One-Click Launcher)

From any directory (double-click or run from terminal):

```cmd
start-all.bat
```

`start-all.bat` anchors to the repo root, verifies `ai\.env`, `api\.env`, and `client\.env` exist, checks local vs. cloud Redis/MongoDB (running `docker compose up -d redis` only if a compose file is present), opens three titled windows (`CG - AI service`, `CG - API`, `CG - Client`), waits sequentially for `http://127.0.0.1:8000/health`, `http://127.0.0.1:5000/health`, and `http://localhost:5173/`, opens `http://localhost:5173`, and prints live URLs.

To close all three service windows cleanly (and run `docker compose down` if applicable):

```cmd
stop-all.bat
```

### Run the Three Services Manually

1. **AI Service (`ai/`, port `8000`):**
   ```powershell
   cd ai
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   # Optional CUDA PyTorch (RTX 3050 / Windows):
   # pip install torch torchvision --index-url https://download.pytorch.org/whl/cu130
   pip install -r requirements.txt
   # Optional local Whisper fallback (preserves onnxruntime-gpu):
   # pip install --no-deps faster-whisper ctranslate2 av
   .\venv\Scripts\python.exe -m uvicorn main:app --app-dir ai --port 8000
   ```
   *(If `ai/models/authenticity_clf.joblib` is missing, download `TheKernel01/Tiny-GenImage` into `datasets/tiny_genimage/` and run `python ai/train_authenticity.py`.)*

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

4. **Demo Verification (from repo root):**
   ```bash
   npm run seed:demo
   npm run demo:check
   ```
   `npm run demo:check` verifies all three services (`ai/`, `api/`, `client/`) respond `200` and confirms the 3 seeded demo products load from stored results in under `3s` with zero external model calls.

---

## 4. Shopify CSV Dev-Store Import Steps

1. Generate or open any completed product in the Catalog Genius workspace (`http://localhost:5173`).
2. Go to **5. Export** and click **Shopify CSV** (`GET /api/products/:id/export?target=shopify`).
3. Log into your Shopify Partner / Development Store Admin → **Products** → **Import**.
4. Upload the downloaded `catalog-genius-<id>-shopify.csv` file (`UTF-8` with BOM). Leave **"Overwrite products with matching handles"** checked if updating an existing SKU.
5. Verify preview fields: `Handle`, `Title`, `Body (HTML)` (English description + bullet list followed by `हिन्दी` and `ಕನ್ನಡ` headings), `Vendor`, `Type`, `Tags`, `Image Src` (Cloudinary HTTPS packshot/image URL), `Published: TRUE`, `Status: active`.
6. Click **Import products** to publish directly into the dev store.

---

## 5. 4-Minute Live Demo Script

1. **[0:00–0:30] Problem & Login:** Explain how generic AI alters product packaging/logos and invents claims while marketplaces lack provenance proof. Click **Seller sign in** to show free monthly quota tracking (`5` listings / `10` checks) and privacy guarantee.
2. **[0:30–1:15] Create & Watch Live Progress:** Upload a packaged-goods photo (e.g. `testset/pkg_1_haldi_pouch.png` or `red-apple-isolated-clipping-path-19130134.jpg`). Show non-blocking photo quality metadata (`px`), click **Create**, and watch the 7-stage progress checklist finish end-to-end (`Facts` + `Image` + `Listing/HI/KN` + `Claims` + `Authenticity`).
3. **[1:15–2:00] Anchoring & Compare with Generic AI:** Open **2. Image**. Drag the **Before / After slider**, highlight `Exact match (0 differing pixels)`, then inspect **Anchored Packshot vs. Generic AI Tool** showing real Fidelity pass vs. generic AI drift (`SHAPE_DRIFT` / `COLOUR_DRIFT` / `TEXT_DRIFT`). Optionally generate/switch the **3 background variants** (`Clean studio`, `Warm wooden table`, `Marble / festive`).
4. **[2:00–2:45] Facts Ask-Back, 3-Language Copy & Review Loop:** Click **1. Facts** (show `OCR` + `Vision` tags and ask-back chips), then **3. Listing** (switch `English`, `हिन्दी`, `ಕನ್ನಡ`, edit inline, or click **Request change** via text/voice and demo refusing a product-colour edit in photo mode).
5. **[2:45–3:30] Audit, Signed Trust Card & Check Any Image:** Open **4. Audit** to inspect the 3-band AI-likelihood bar, 6×6 patch heatmap overlay, **Claim check** table, and signed Trust Card. Open `/verify/:publicId` in a new tab showing **Signature valid (HMAC-SHA256)** and **Report / appeal**; briefly check any image in **Check any image** (`< 1s`, EXIF + C2PA).
6. **[3:30–4:00] Export & Unit Economics:** Open **5. Export**, download the **Listing pack (.zip)** or Shopify/WooCommerce CSV, show **Share on WhatsApp**, and highlight the **Unit economics & usage** panel (`₹0.00` free-tier API cost, shadow production cost, median/p95 job times).

---

## 6. Known Limits & Safety Notes

- **Security:** Never commit `.env` files (`api/.env`, `ai/.env`, `client/.env`). All sensitive credentials live strictly in local `.env` files excluded by `.gitignore`.
- **Authenticity Generalization & Non-Commercial Training Data:** Calibrated CLIP detector trained on `TheKernel01/Tiny-GenImage`, which is licensed **CC BY-NC-SA 4.0 (non-commercial research data)** — see [`docs/LICENCES.md`](docs/LICENCES.md); models must be retrained on commercially licensed data before production launch. With the `> 0.70` cutoff calibrated on the validation split, test false accusations on real photos drop from `14.29%` (`> 0.65`) to `2.29%` (`82.01%` test accuracy, `68.00%` held-out `Midjourney` above `0.70`, `15.85%` inconclusive). Always read detector bands alongside Fidelity Gate and EXIF/C2PA signals.
- **Regional Translations:** Automated Hindi and Kannada checks enforce script, unit, and term hygiene, but idiomatic retail nuance should be verified by native speakers before large-scale rollout.
- **Starter Marketplace Templates:** `Amazon India`, `Flipkart`, and `Meesho` CSV exports are starter templates only ("Check against the marketplace's current upload sheet before use").
