const LANG_ORDER = ["en", "hi", "kn"];

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugifyHandle(text, fallbackId) {
  const slug = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const suffix = String(fallbackId || "").slice(-6);
  if (!slug) return `product-${suffix || "item"}`;
  return suffix ? `${slug}-${suffix}` : slug;
}

function formatAttributes(attributes) {
  if (!attributes || typeof attributes !== "object") return "";
  return Object.entries(attributes)
    .filter(([k, v]) => k && v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

function selectPrimaryImage(images = []) {
  const outputImg =
    images.find((img) => img.role === "packshot") ||
    images.find((img) => img.role === "generated");
  if (outputImg) return outputImg;
  return images.find((img) => img.role === "input") || null;
}

function sortListings(listings = []) {
  return [...listings].sort((a, b) => {
    const ia = LANG_ORDER.indexOf(a.lang);
    const ib = LANG_ORDER.indexOf(b.lang);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

export function buildStandardCsvExport({ product, listings, images }) {
  const sorted = sortListings(listings);
  const primaryImage = selectPrimaryImage(images);
  const imageUrl = primaryImage?.url || "";
  const imageLabel = primaryImage?.label || "";

  const headers = [
    "product_id",
    "lang",
    "title",
    "bullets",
    "description",
    "attributes",
    "tags",
    "category",
    "image_url",
    "image_label",
  ];

  const rows = sorted.map((listing) => [
    String(product._id),
    listing.lang,
    listing.title || "",
    Array.isArray(listing.bullets) ? listing.bullets.join(" | ") : "",
    listing.description || "",
    formatAttributes(listing.attributes),
    Array.isArray(listing.tags) ? listing.tags.join(", ") : "",
    listing.category || product.category || "",
    imageUrl,
    imageLabel,
  ]);

  return buildCsvDocument(headers, rows);
}

export function buildShopifyCsvExport({ product, listings, images }) {
  const sorted = sortListings(listings);
  const byLang = new Map(sorted.map((item) => [item.lang, item]));
  const enListing = byLang.get("en") || sorted[0];
  const hiListing = byLang.get("hi");
  const knListing = byLang.get("kn");

  const primaryImage = selectPrimaryImage(images);
  const imageUrl = primaryImage?.url || "";

  const brandFact = (product.facts || []).find(
    (f) => f.key === "brand" && f.status !== "missing" && f.status !== "conflicted" && f.value
  );
  const vendor = brandFact ? String(brandFact.value) : "";

  const bodyParts = [];
  if (enListing?.description) {
    bodyParts.push(`<p>${escapeHtml(enListing.description)}</p>`);
  }
  if (Array.isArray(enListing?.bullets) && enListing.bullets.length > 0) {
    const items = enListing.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");
    bodyParts.push(`<ul>${items}</ul>`);
  }
  if (hiListing) {
    bodyParts.push(
      `<h3>हिन्दी (Hindi)</h3>` +
        `<p><strong>${escapeHtml(hiListing.title)}</strong></p>` +
        `<p>${escapeHtml(hiListing.description)}</p>`
    );
  }
  if (knListing) {
    bodyParts.push(
      `<h3>ಕನ್ನಡ (Kannada)</h3>` +
        `<p><strong>${escapeHtml(knListing.title)}</strong></p>` +
        `<p>${escapeHtml(knListing.description)}</p>`
    );
  }

  const headers = [
    "Handle",
    "Title",
    "Body (HTML)",
    "Vendor",
    "Type",
    "Tags",
    "Published",
    "Image Src",
    "Image Position",
    "Status",
  ];

  const row = [
    slugifyHandle(enListing?.title, product._id),
    enListing?.title || "",
    bodyParts.join(""),
    vendor,
    enListing?.category || product.category || "",
    Array.isArray(enListing?.tags) ? enListing.tags.join(", ") : "",
    "TRUE",
    imageUrl,
    imageUrl ? "1" : "",
    "active",
  ];

  return buildCsvDocument(headers, [row]);
}

export function buildWooCommerceCsvExport({ product, listings, images }) {
  const sorted = sortListings(listings);
  const byLang = new Map(sorted.map((item) => [item.lang, item]));
  const enListing = byLang.get("en") || sorted[0];
  const hiListing = byLang.get("hi");
  const knListing = byLang.get("kn");

  const primaryImage = selectPrimaryImage(images);
  const imageUrls = [];
  if (primaryImage?.url) imageUrls.push(primaryImage.url);
  for (const img of images) {
    if (img.url && !imageUrls.includes(img.url)) {
      imageUrls.push(img.url);
    }
  }

  const descParts = [];
  if (enListing?.description) descParts.push(enListing.description);
  if (Array.isArray(enListing?.bullets) && enListing.bullets.length > 0) {
    descParts.push(enListing.bullets.map((b) => `• ${b}`).join("\n"));
  }
  if (hiListing) {
    descParts.push(`\nहिन्दी: ${hiListing.title}\n${hiListing.description}`);
  }
  if (knListing) {
    descParts.push(`\nಕನ್ನಡ: ${knListing.title}\n${knListing.description}`);
  }

  const attrs = enListing?.attributes && typeof enListing.attributes === "object"
    ? Object.entries(enListing.attributes)
    : [];

  const headers = [
    "ID",
    "Type",
    "SKU",
    "Name",
    "Published",
    "Short description",
    "Description",
    "Categories",
    "Tags",
    "Images",
    "Attribute 1 name",
    "Attribute 1 value(s)",
    "Attribute 2 name",
    "Attribute 2 value(s)",
  ];

  const row = [
    "",
    "simple",
    `CG-${String(product._id).slice(-8).toUpperCase()}`,
    enListing?.title || "",
    "1",
    (enListing?.bullets || []).slice(0, 3).join(" | "),
    descParts.join("\n"),
    enListing?.category || product.category || "",
    Array.isArray(enListing?.tags) ? enListing.tags.join(", ") : "",
    imageUrls.join(", "),
    attrs[0]?.[0] || "",
    attrs[0]?.[1] || "",
    attrs[1]?.[0] || "",
    attrs[1]?.[1] || "",
  ];

  return buildCsvDocument(headers, [row]);
}

function formatFactVal(val) {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map(formatFactVal).filter(Boolean).join(", ");
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => `${k}: ${formatFactVal(v)}`)
      .join("; ");
  }
  return String(val);
}

export function buildTemplateCsvExport({ template, product, listings, images, verifyUrl = "" }) {
  const sorted = sortListings(listings);
  const byLang = new Map(sorted.map((item) => [item.lang, item]));
  const en = byLang.get("en") || sorted[0] || {};
  const hi = byLang.get("hi") || {};
  const kn = byLang.get("kn") || {};
  const primaryImage = selectPrimaryImage(images);
  const sku = `CG-${String(product._id).slice(-8).toUpperCase()}`;

  const factMap = new Map((product.facts || []).map((f) => [f.key, f]));
  function resolveField(src) {
    if (!src) return "";
    if (src === "sku") return sku;
    if (src === "verifyUrl") return verifyUrl;
    if (src === "image.url") return primaryImage?.url || "";
    if (src === "image.label") return primaryImage?.label || "";
    if (src === "en.title") return en.title || "";
    if (src === "en.description") return en.description || "";
    if (src === "en.category") return en.category || product.category || "";
    if (src === "en.tags") return Array.isArray(en.tags) ? en.tags.join(", ") : "";
    if (src === "en.bullets_pipe") return Array.isArray(en.bullets) ? en.bullets.join(" | ") : "";
    if (src === "en.attributes_semi") return formatAttributes(en.attributes);
    if (src.startsWith("en.bullet.")) {
      const idx = Number(src.split(".").pop());
      return Array.isArray(en.bullets) ? en.bullets[idx] || "" : "";
    }
    if (src === "hi.title") return hi.title || "";
    if (src === "kn.title") return kn.title || "";
    if (src.startsWith("fact.")) {
      const fk = src.slice(5);
      const f = factMap.get(fk);
      if (!f || f.status === "missing") return "";
      return formatFactVal(f.value);
    }
    return "";
  }

  const cols = Array.isArray(template?.columns) ? template.columns : [];
  const headers = cols.map((c) => c.header || c.source || "");
  const row = cols.map((c) => resolveField(c.source));
  return buildCsvDocument(headers, [row]);
}

export function buildBatchCsvExport(entries) {
  const headers = [
    "product_id",
    "sku",
    "status",
    "en_title",
    "en_bullets",
    "en_description",
    "hi_title",
    "kn_title",
    "category",
    "image_url",
    "image_label",
    "verify_url",
  ];
  const rows = (entries || []).map(({ product, listings, images, verifyUrl }) => {
    const byLang = new Map((listings || []).map((l) => [l.lang, l]));
    const en = byLang.get("en") || {};
    const hi = byLang.get("hi") || {};
    const kn = byLang.get("kn") || {};
    const img = selectPrimaryImage(images || []);
    return [
      String(product._id),
      `CG-${String(product._id).slice(-8).toUpperCase()}`,
      product.status || "",
      en.title || "",
      Array.isArray(en.bullets) ? en.bullets.join(" | ") : "",
      en.description || "",
      hi.title || "",
      kn.title || "",
      en.category || product.category || "",
      img?.url || "",
      img?.label || "",
      verifyUrl || "",
    ];
  });
  return buildCsvDocument(headers, rows);
}
