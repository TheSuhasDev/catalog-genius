import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../src/config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const TESTSET_DIR = path.join(ROOT_DIR, "testset");
const API_BASE = (process.env.API_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/+$/, "");

const FALLBACK_TEXT_DEMOS = [
  {
    description: "Surya Spices Haldi Powder, 100 g red pouch, packaged spice, red and yellow",
    category: "packaged goods",
  },
  {
    description: "Blue cotton kurta for men, apparel",
    category: "apparel",
  },
  {
    description: "Traditional brass diya lamp, gold colour, handicraft",
    category: "handicraft",
  },
];

const MIME_MAP = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function findTestsetImages(limit = 3) {
  if (!fs.existsSync(TESTSET_DIR)) return [];
  const entries = fs.readdirSync(TESTSET_DIR, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!MIME_MAP[ext]) continue;
    files.push(path.join(TESTSET_DIR, entry.name));
    if (files.length >= limit) break;
  }
  return files;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createDemoProduct({ filePath = null, description = "", category = "" }) {
  const form = new FormData();
  if (filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_MAP[ext] || "image/jpeg";
    const buf = fs.readFileSync(filePath);
    form.append("images", new Blob([buf], { type: mime }), path.basename(filePath));
  }
  if (description) {
    form.append("description", description);
  }
  if (category) {
    form.append("category", category);
  }

  const res = await fetch(`${API_BASE}/api/products`, {
    method: "POST",
    body: form,
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`POST /api/products failed (${res.status}): ${body?.error || JSON.stringify(body)}`);
  }
  return body;
}

async function waitForJob(jobId, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(jobId)}`);
    const job = await res.json();
    if (!res.ok) {
      throw new Error(`GET /api/jobs/${jobId} failed (${res.status}): ${job?.error}`);
    }
    if (
      job.status === "completed" ||
      job.status === "partial" ||
      job.status === "failed" ||
      job.progress === 100
    ) {
      return job;
    }
    await sleep(1500);
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

async function main() {
  console.log(`Seeding demo products against ${API_BASE}...`);

  const healthRes = await fetch(`${API_BASE}/health`).catch((err) => {
    throw new Error(`Cannot reach API at ${API_BASE}/health (${err.message}). Start the API and AI services first.`);
  });
  if (!healthRes.ok) {
    throw new Error(`API health check failed (${healthRes.status})`);
  }

  const testFiles = findTestsetImages(3);
  const items =
    testFiles.length > 0
      ? testFiles.map((filePath) => ({ filePath, description: "", category: "" }))
      : FALLBACK_TEXT_DEMOS;

  console.log(
    testFiles.length > 0
      ? `Found ${testFiles.length} image(s) in testset/`
      : `No images found in testset/; seeding ${items.length} text-only demo products.`
  );

  const results = [];
  for (const item of items) {
    const label = item.filePath ? path.basename(item.filePath) : item.description.slice(0, 48);
    console.log(`\nCreating demo product: ${label}`);
    const { productId, jobId } = await createDemoProduct(item);
    const job = await waitForJob(jobId);

    const prodRes = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}`);
    const product = await prodRes.json();
    const publicIds = (product.trustCards || []).map((c) => c.publicId);

    const summary = {
      label,
      productId,
      jobId,
      status: job.status,
      totalSeconds: job.timings?.total ?? null,
      trustCardPublicIds: publicIds,
      error: job.error || null,
    };
    results.push(summary);
    console.log(
      `Done: productId=${productId} jobId=${jobId} status=${job.status} time=${summary.totalSeconds}s verify=${publicIds.join(",") || "none"}`
    );
  }

  console.log("\nSeeded demo summary:");
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("Seed demo failed:", err.message);
  process.exit(1);
});
