import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../src/config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const TESTSET_DIR = path.join(ROOT_DIR, "testset");
const DEMO_IDS_PATH = path.join(__dirname, "demo-ids.json");
const API_BASE = (process.env.API_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/+$/, "");

const MIME_MAP = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loginDemoUser() {
  const email = `demo-seed-${Date.now()}@cataloggenius.local`;
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) return "";
  const data = await res.json().catch(() => ({}));
  return data?.token ? String(data.token) : "";
}

async function createDemoProduct({ filePath = null, description = "", category = "" }, token = "") {
  const form = new FormData();
  if (filePath && fs.existsSync(filePath)) {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_MAP[ext] || "image/png";
    const buf = fs.readFileSync(filePath);
    form.append("images", new Blob([buf], { type: mime }), path.basename(filePath));
  }
  if (description) form.append("description", description);
  if (category) form.append("category", category);

  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${API_BASE}/api/products`, {
    method: "POST",
    headers,
    body: form,
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`POST /api/products failed (${res.status}): ${body?.error || JSON.stringify(body)}`);
  }
  return body;
}

async function waitForJobAndTranslations(jobId, productId, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  let job = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(jobId)}`);
    job = await res.json();
    if (!res.ok) {
      throw new Error(`GET /api/jobs/${jobId} failed (${res.status}): ${job?.error}`);
    }
    if (
      job.status === "completed" ||
      job.status === "partial" ||
      job.status === "failed" ||
      job.progress === 100
    ) {
      break;
    }
    await sleep(1000);
  }

  // Wait up to 50s for non-blocking Hindi & Kannada translations to settle
  const transDeadline = Date.now() + 50_000;
  let product = null;
  while (Date.now() < transDeadline) {
    const prodRes = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}`);
    product = await prodRes.json();
    const ts = product?.translation_status || {};
    if (ts.hi !== "pending" && ts.kn !== "pending") {
      break;
    }
    await sleep(1000);
  }
  if (!product) {
    const prodRes = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}`);
    product = await prodRes.json();
  }
  return { job, product };
}

async function main() {
  console.log(`Seeding 3 demo products against ${API_BASE}...`);

  const healthRes = await fetch(`${API_BASE}/health`).catch((err) => {
    throw new Error(`Cannot reach API at ${API_BASE}/health (${err.message}). Start all services first.`);
  });
  if (!healthRes.ok) {
    throw new Error(`API health check failed (${healthRes.status})`);
  }

  const demoItems = [
    {
      mode: "packaged_printed_text",
      label: "Packaged good (Haldi Powder)",
      filePath: path.join(TESTSET_DIR, "pkg_1_haldi_pouch.png"),
      description: "Surya Spices Haldi Powder 100 g red stand-up pouch",
      category: "Packaged Goods",
    },
    {
      mode: "apparel",
      label: "Apparel (Deccan Loom Linen Shirt)",
      filePath: path.join(TESTSET_DIR, "app_2_maroon_shirt.png"),
      description: "Deccan Loom Maroon Linen Casual Shirt size L",
      category: "Apparel",
    },
    {
      mode: "text_only",
      label: "Text-only (Brass Diya Oil Lamp)",
      filePath: null,
      description: "Brass Diya Oil Lamp 150 g yellow metal handicraft",
      category: "Handicraft",
    },
  ];

  const token = await loginDemoUser();
  const results = [];

  for (const item of demoItems) {
    console.log(`\nCreating [${item.mode}]: ${item.label}`);
    const { productId, jobId } = await createDemoProduct(item, token);
    const { job, product } = await waitForJobAndTranslations(jobId, productId);
    const publicIds = (product.trustCards || []).map((c) => c.publicId);
    const langs = (product.listings || []).map((l) => l.lang).sort();

    const summary = {
      mode: item.mode,
      label: item.label,
      productId,
      jobId,
      status: product.status || job?.status || "unknown",
      langs,
      translation_status: product.translation_status || {},
      trustCardPublicIds: publicIds,
      totalSeconds: product.timings?.total ?? job?.timings?.total ?? null,
      error: job?.error || null,
    };
    results.push(summary);
    console.log(
      `Done: productId=${productId} status=${summary.status} langs=${langs.join(",")} time=${summary.totalSeconds}s verify=${publicIds.join(",") || "none"}`
    );
  }

  const manifest = {
    seededAt: new Date().toISOString(),
    apiUrl: API_BASE,
    products: results,
  };
  fs.writeFileSync(DEMO_IDS_PATH, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`\nSaved demo IDs to ${path.relative(ROOT_DIR, DEMO_IDS_PATH)}`);
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error("Seed demo failed:", err.message);
  process.exit(1);
});
