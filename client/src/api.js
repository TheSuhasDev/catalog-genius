const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");
const TOKEN_KEY = "cg_auth_token";

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredToken(token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage quota issues
  }
}

function authHeaders(extra = {}) {
  const token = getStoredToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

async function parseJsonResponse(response) {
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const message =
      data?.error ||
      data?.detail ||
      data?.message ||
      `Request failed with status ${response.status}`;
    throw new Error(message);
  }

  return data;
}

export async function createProduct({ files, description, forceDriftTest = false }) {
  const formData = new FormData();
  for (const file of files) {
    formData.append("images", file);
  }
  formData.append("description", description.trim());
  if (forceDriftTest) {
    formData.append("forceDriftTest", "1");
  }

  const response = await fetch(`${API_BASE}/api/products`, {
    method: "POST",
    headers: authHeaders(),
    body: formData,
  });

  return parseJsonResponse(response);
}

export async function getJob(jobId) {
  const response = await fetch(`${API_BASE}/api/jobs/${encodeURIComponent(jobId)}`);
  return parseJsonResponse(response);
}

export async function getProduct(productId) {
  const response = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}`);
  return parseJsonResponse(response);
}

export function getExportUrl(productId, target = "csv", template = "") {
  const extra = template ? `&template=${encodeURIComponent(template)}` : "";
  return `${API_BASE}/api/products/${encodeURIComponent(productId)}/export?target=${encodeURIComponent(target)}${extra}`;
}

export async function getExportTemplates() {
  const response = await fetch(`${API_BASE}/api/products/export-templates`);
  return parseJsonResponse(response);
}

export async function compareGenericAi(productId) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/compare-generic`,
    { method: "POST", headers: authHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({}) }
  );
  return parseJsonResponse(response);
}

export async function generateImageVariants(productId) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/variants`,
    { method: "POST", headers: authHeaders() }
  );
  return parseJsonResponse(response);
}

export async function selectImageVariant(productId, imageId) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(imageId)}/select`,
    { method: "POST", headers: authHeaders() }
  );
  return parseJsonResponse(response);
}

export async function transcribeVoice(audioBlob, language = "en") {
  const formData = new FormData();
  formData.append("audio", audioBlob, "voice.webm");
  formData.append("language", language);
  const response = await fetch(`${API_BASE}/api/transcribe`, {
    method: "POST",
    headers: authHeaders(),
    body: formData,
  });
  return parseJsonResponse(response);
}

export async function createBatchProducts(items) {
  const response = await fetch(`${API_BASE}/api/products/batch`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ items }),
  });
  return parseJsonResponse(response);
}

export function getBatchExportUrl(ids = []) {
  return `${API_BASE}/api/products/batch-export?ids=${encodeURIComponent(ids.join(","))}`;
}

export async function getVerifyCard(publicId) {
  const response = await fetch(`${API_BASE}/api/verify/${encodeURIComponent(publicId)}`);
  return parseJsonResponse(response);
}

export async function getUsageSummary(rates = null) {
  const params = new URLSearchParams();
  if (rates) {
    if (rates.listingPriceInr !== undefined) params.set("listingPriceInr", rates.listingPriceInr);
    if (rates.shadowInputInr !== undefined) params.set("shadowInputInr", rates.shadowInputInr);
    if (rates.shadowOutputInr !== undefined) params.set("shadowOutputInr", rates.shadowOutputInr);
    if (rates.shadowGpuInr !== undefined) params.set("shadowGpuInr", rates.shadowGpuInr);
    if (rates.shadowImageInr !== undefined) params.set("shadowImageInr", rates.shadowImageInr);
  }
  const qs = params.toString();
  const response = await fetch(`${API_BASE}/api/usage${qs ? `?${qs}` : ""}`);
  return parseJsonResponse(response);
}

export async function retryListingLanguage(id, lang) {
  const response = await fetch(
    `${API_BASE}/api/listings/${encodeURIComponent(id)}/retry?lang=${encodeURIComponent(lang)}`,
    { method: "POST" }
  );
  return parseJsonResponse(response);
}

export async function regenerateProductListing(productId) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/regenerate-listing`,
    { method: "POST" }
  );
  return parseJsonResponse(response);
}

export async function regenerateProductImage(productId, style = "studio_white") {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/regenerate-image`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ style }),
    }
  );
  return parseJsonResponse(response);
}

export async function patchListing(listingId, updates) {
  const response = await fetch(
    `${API_BASE}/api/listings/${encodeURIComponent(listingId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }
  );
  return parseJsonResponse(response);
}

export async function listProducts(userId = "") {
  const qs = userId ? `?userId=${encodeURIComponent(userId)}` : "";
  const response = await fetch(`${API_BASE}/api/products${qs}`, {
    headers: authHeaders(),
  });
  return parseJsonResponse(response);
}

export async function authenticateImage(file) {
  const formData = new FormData();
  formData.append("image", file);
  const response = await fetch(`${API_BASE}/api/authenticate`, {
    method: "POST",
    headers: authHeaders(),
    body: formData,
  });
  return parseJsonResponse(response);
}

export async function loginAccount(email) {
  const response = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = await parseJsonResponse(response);
  if (data?.token) setStoredToken(data.token);
  return data;
}

export async function getAuthMe() {
  const response = await fetch(`${API_BASE}/api/auth/me`, {
    headers: authHeaders(),
  });
  return parseJsonResponse(response);
}

export async function deleteMyData() {
  const response = await fetch(`${API_BASE}/api/auth/me`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  const data = await parseJsonResponse(response);
  setStoredToken("");
  return data;
}

export async function refineProduct(productId, payload) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/refine`,
    {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }
  );
  return parseJsonResponse(response);
}

export async function rerunFidelity(productId) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/rerun-fidelity`,
    {
      method: "POST",
      headers: authHeaders(),
    }
  );
  return parseJsonResponse(response);
}

export async function reportTrustCard(publicId, payload) {
  const response = await fetch(
    `${API_BASE}/api/verify/${encodeURIComponent(publicId)}/report`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return parseJsonResponse(response);
}

export async function updateProductFact(productId, key, value, source = "seller") {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/facts`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, value, source }),
    }
  );

  return parseJsonResponse(response);
}
