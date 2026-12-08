# Catalog Genius

Full-stack product catalog extraction and enrichment platform with three services:

- `client/` — React + Vite frontend
- `api/` — Node.js + Express REST API, MongoDB (Mongoose), Redis/BullMQ queue & worker, and Cloudinary uploads
- `ai/` — Python FastAPI AI service

## Project Structure

```text
catalog-genius/
├── ai/                 # Python FastAPI service
├── api/                # Node.js + Express API & BullMQ worker
├── client/             # React + Vite frontend
├── .gitignore
└── README.md
```

## Environment Setup

Each service uses its own `.env` file (excluded from git). Reference templates are provided as `.env.example` in each folder:

- `api/.env.example`
- `ai/.env.example`
- `client/.env.example`

## Running Services

### API (`api/`)

```bash
cd api
npm install
npm run dev    # or: npm start
```

### AI Service (`ai/`)

```bash
cd ai
python -m venv venv
# On Windows: venv\Scripts\activate
# On macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### Client (`client/`)

```bash
cd client
npm install
npm run dev
```

## API Endpoints

- `GET /health` — Health check (including MongoDB & Redis connection status)
- `POST /api/products` — Upload 0–3 images (`jpg`, `png`, `webp`, max 8 MB each) and/or `description`, queue `extract-facts` job
- `GET /api/jobs/:id` — Get job `stage`, `progress`, and `error`
- `GET /api/products/:id` — Get product details and `facts`
- `PATCH /api/products/:id/facts` — Confirm or fill in a product fact (`source: "seller_text"`, `status: "ok"`)
