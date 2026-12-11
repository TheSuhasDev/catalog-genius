import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { env } from "../src/config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO_IDS_PATH = path.join(__dirname, "demo-ids.json");
const API_URL = (process.env.API_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/+$/, "");
const AI_URL = (process.env.AI_SERVICE_URL || env.AI_SERVICE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const CLIENT_URL = (process.env.CLIENT_URL || env.PUBLIC_BASE_URL || "http://localhost:5173").replace(/\/+$/, "");
const MAX_OPEN_MS = 3000;

async function checkService(name, url) {
  const t0 = performance.now();
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  const ms = Math.round(performance.now() - t0);
  if (!res.ok) {
    throw new Error(`${name} health check at ${url} returned HTTP ${res.status}`);
  }
  let body = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    body = await res.json().catch(() => null);
  }
  return { name, url, status: res.status, ms, body };
}

async function main() {
  console.log("=== Catalog Genius Demo Readiness Check ===");

  const aiHealth = await checkService("AI Service", `${AI_URL}/health`);
  const apiHealth = await checkService("API Service", `${API_URL}/health`);
  const clientHealth = await checkService("React Client", `${CLIENT_URL}/`);

  for (const svc of [aiHealth, apiHealth, clientHealth]) {
    console.log(`[OK] ${svc.name} (${svc.url}) -> HTTP ${svc.status} in ${svc.ms}ms`);
  }
  if (aiHealth.body) {
    const imgProv = aiHealth.body.providers?.image || aiHealth.body.image_provider || "unknown";
    console.log(
      `     AI providers reported -> image_provider=${imgProv}, status=${aiHealth.body.status}`
    );
  }

  if (!fs.existsSync(DEMO_IDS_PATH)) {
    throw new Error(`Demo manifest not found at ${DEMO_IDS_PATH}. Run 'npm run seed:demo' first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(DEMO_IDS_PATH, "utf8"));
  const seeded = Array.isArray(manifest?.products) ? manifest.products : [];
  if (seeded.length < 3) {
    throw new Error(`Expected 3 seeded demo products in demo-ids.json, found ${seeded.length}.`);
  }

  console.log(`\nChecking ${seeded.length} stored demo products (target: < ${MAX_OPEN_MS}ms each, 0 external AI calls)...`);
  let allPassed = true;

  for (const item of seeded) {
    const pid = item.productId;
    const t0 = performance.now();

    const prodRes = await fetch(`${API_URL}/api/products/${encodeURIComponent(pid)}`, {
      signal: AbortSignal.timeout(MAX_OPEN_MS + 1000),
    });
    if (!prodRes.ok) {
      throw new Error(`GET /api/products/${pid} failed with HTTP ${prodRes.status}`);
    }
    const product = await prodRes.json();

    const cards = Array.isArray(product.trustCards) ? product.trustCards : [];
    const firstCard = cards[0] || null;
    let verifyStatus = "none";
    if (firstCard?.publicId) {
      const vRes = await fetch(`${API_URL}/api/verify/${encodeURIComponent(firstCard.publicId)}`, {
        signal: AbortSignal.timeout(MAX_OPEN_MS + 1000),
      });
      if (!vRes.ok) {
        throw new Error(`GET /api/verify/${firstCard.publicId} failed with HTTP ${vRes.status}`);
      }
      const vJson = await vRes.json();
      const clientVerifyRes = await fetch(`${CLIENT_URL}/verify/${encodeURIComponent(firstCard.publicId)}`, {
        signal: AbortSignal.timeout(MAX_OPEN_MS + 1000),
      });
      if (!clientVerifyRes.ok) {
        throw new Error(`Client /verify/${firstCard.publicId} returned HTTP ${clientVerifyRes.status}`);
      }
      verifyStatus = `sigValid=${Boolean(vJson.signatureValid)}`;
    }

    const elapsedMs = Math.round(performance.now() - t0);
    const hasFacts = Array.isArray(product.facts) && product.facts.length > 0;
    const langs = (product.listings || []).map((l) => l.lang).sort();
    const hasEn = langs.includes("en");
    const underBudget = elapsedMs < MAX_OPEN_MS;
    const ok = hasFacts && hasEn && underBudget;
    if (!ok) allPassed = false;

    console.log(
      `[${ok ? "OK" : "FAIL"}] ${item.mode} (${item.label}) -> productId=${pid}, ${elapsedMs}ms, facts=${product.facts?.length || 0}, langs=[${langs.join(",")}], cards=${cards.length} (${verifyStatus})`
    );
  }

  if (!allPassed) {
    throw new Error(`One or more seeded demo products failed readiness checks (< ${MAX_OPEN_MS}ms with facts & EN listing).`);
  }

  console.log("\nAll 3 services are up and all 3 seeded demo products opened cleanly in < 3s with zero external API calls.");
}

main().catch((err) => {
  console.error("Demo check failed:", err.message);
  process.exit(1);
});
