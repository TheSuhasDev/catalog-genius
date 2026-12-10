const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");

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

export async function createProduct({ files, description }) {
  const formData = new FormData();
  for (const file of files) {
    formData.append("images", file);
  }
  formData.append("description", description.trim());

  const response = await fetch(`${API_BASE}/api/products`, {
    method: "POST",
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

export function getExportUrl(productId, target = "csv") {
  return `${API_BASE}/api/products/${encodeURIComponent(productId)}/export?target=${encodeURIComponent(target)}`;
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
  const response = await fetch(`${API_BASE}/api/products${qs}`);
  return parseJsonResponse(response);
}

export async function authenticateImage(file) {
  const formData = new FormData();
  formData.append("image", file);
  const response = await fetch(`${API_BASE}/api/authenticate`, {
    method: "POST",
    body: formData,
  });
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
