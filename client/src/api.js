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

export async function updateProductFact(productId, key, value) {
  const response = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(productId)}/facts`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, value }),
    }
  );

  return parseJsonResponse(response);
}
