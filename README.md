# Catalog Genius

One platform that creates product listings and proves they are trustworthy — **generate, audit, authenticate, export**.

Built for the **CODERED'26 Startup Track** by team **AKATSUKI LABS**.

---

## Current Status

**Day 1 of the 7-day MVP plan.**

- **Done:**
  - `api/` — Express server, MongoDB (`Product` and `Job` schemas via Mongoose), Redis + BullMQ queue (`extract-facts`) and worker, Cloudinary image uploads.
  - `ai/` — FastAPI service (`POST /ai/extract-facts`) combining Gemini vision (`google-genai`), optional CPU PaddleOCR, and seller text, backed by the provider interface in `ai/providers/`.
  - `client/` — React + Vite **"Create listing"** page with photo upload previews, live job progress polling (every 1.5s), and an editable Product Facts table (conflict resolution, missing-field inputs, inline edits).
- **Not done yet:** packshots, listings, fidelity gate, claim verifier, authenticity engine, Trust Cards, exports.

---

## Architecture

- `client/` — React + Vite frontend (port `5173`)
- `api/` — Node.js + Express API & BullMQ worker (port `5000`)
- `ai/` — Python FastAPI AI service (port `8000`)

**Extraction flow:**

```text
photo / text -> API (POST /api/products) -> BullMQ job ("extract-facts") -> AI service (/ai/extract-facts) -> Product Facts (MongoDB) -> UI
```

---

## Setup and Running

### Prerequisites

- **Node.js** (with `npm`)
- **Python 3.10–3.12**

### Environment Variables

Create each `.env` file by copying its corresponding `.env.example` (never commit `.env` files):

```bash
cp api/.env.example api/.env
cp ai/.env.example ai/.env
cp client/.env.example client/.env
```

**`api/.env`** (from [api/.env.example](api/.env.example)):
- `PORT` — Port for the Express server (default `5000`).
- `MONGO_URI` — MongoDB connection string.
- `REDIS_URL` — Redis connection string for BullMQ (`redis://` or `rediss://` TLS).
- `CLOUDINARY_CLOUD_NAME` — Cloudinary cloud name for image uploads.
- `CLOUDINARY_API_KEY` — Cloudinary API key.
- `CLOUDINARY_API_SECRET` — Cloudinary API secret.
- `AI_SERVICE_URL` — Base URL of the AI service (`http://localhost:8000` for local runs, or the ngrok URL when `ai/` runs on Colab).

**`ai/.env`** (from [ai/.env.example](ai/.env.example)):
- `GEMINI_API_KEY` — Google Gemini API key.
- `GEMINI_MODEL` — Gemini model ID used for text/vision extraction.
- `CF_ACCOUNT_ID` — Cloudflare account ID (for future Workers AI image generation).
- `CF_API_TOKEN` — Cloudflare API token (for future Workers AI image generation).
- `TEXT_VISION_PROVIDER` — Active text/vision provider (`gemini`).
- `IMAGE_PROVIDER` — Active image provider (`flux_colab` or `cloudflare_flux`).
- `DETECTOR_PROVIDER` — Active authenticity detector provider (`default`).

**`client/.env`** (from [client/.env.example](client/.env.example)):
- `VITE_API_URL` — Base URL of the Express API (e.g., `http://localhost:5000`).

### Run the Three Services

1. **AI service (`ai/`, port 8000):**
   ```bash
   cd ai
   python -m venv venv
   # Windows: venv\Scripts\activate
   # macOS/Linux: source venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --reload --port 8000
   ```

2. **API & BullMQ worker (`api/`, port 5000):**
   ```bash
   cd api
   npm install
   npm run dev
   ```

3. **Client (`client/`, port 5173):**
   ```bash
   cd client
   npm install
   npm run dev
   ```

---

## API Endpoints

### Express API (`api/`)
- `GET /health` — Returns API, MongoDB, and Redis connection status.
- `POST /api/products` — Uploads 0–3 images (`images`) and/or `description`, saves Product & Job records, and queues `extract-facts`.
- `GET /api/jobs/:id` — Returns job `stage`, `progress` (0–100), and `error`.
- `GET /api/products/:id` — Returns the product record and extracted `facts`.
- `PATCH /api/products/:id/facts` — Updates or confirms facts with `source: "seller_text"` and `status: "ok"`.

### FastAPI AI Service (`ai/`)
- `GET /health` — Returns AI service status and active provider names.
- `POST /ai/extract-facts` — Downloads up to 3 `image_urls` and/or reads `description`, runs optional OCR + `TextVisionProvider`, and returns normalized `facts`.

---

## Provider Interface

`ai/providers/` decouples model implementations from [ai/extractor.py](ai/extractor.py) via [ai/providers/factory.py](ai/providers/factory.py):

- `TEXT_VISION_PROVIDER`: `gemini` (implemented via [gemini_provider.py](ai/providers/gemini_provider.py) and [gemini_client.py](ai/gemini_client.py)).
- `IMAGE_PROVIDER`: `flux_colab` or `cloudflare_flux` (stubs raising `NotImplementedError`).
- `DETECTOR_PROVIDER`: `default` (stub raising `NotImplementedError`).

Model and dataset licence notes are tracked in [ai/LICENCES.md](ai/LICENCES.md) (drafts, all marked **needs verification**).

---

## Known Notes

- **Redis Cloud free plan warning:** BullMQ logs an eviction-policy warning (`volatile-lru` instead of `noeviction`) on Redis Cloud free tier; this is safe to ignore during development.
- **PaddleOCR is optional:** If `paddleocr` is not installed or fails to initialize, the AI service logs a warning and continues using Gemini vision and seller text.
- **Gemini model selection:** `GEMINI_MODEL` must be set to a model available on your free/active Gemini API tier.

---

## Security

- **Never commit `.env` files** (`.env` is excluded in `.gitignore`, while `.env.example` remains tracked).
- **Rotate any key immediately** if an API key, token, or database credential is ever exposed in logs, terminal output, or git history.
