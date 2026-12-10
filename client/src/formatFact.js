export function formatFactValue(value) {
  if (value === null || value === undefined || value === "") {
    return "";
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => formatFactValue(item))
      .filter(Boolean)
      .join(", ");
  }

  if (typeof value === "object") {
    return Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}: ${formatFactValue(v)}`)
      .join(", ");
  }

  return String(value);
}

export function formatSourceLabel(source) {
  if (source === "seller_text" || source === "seller") return "seller";
  if (source === "ocr") return "OCR";
  if (source === "vision") return "vision";
  return source || "unknown";
}

export function formatStageLabel(stage) {
  if (!stage) return "Starting";
  const labels = {
    queued: "Queued",
    uploading: "Uploading",
    facts: "Extracting facts",
    extracting_facts: "Extracting facts",
    branches: "Generating image & listing",
    saving: "Saving results",
    saving_facts: "Saving facts",
    completed: "Completed",
    partial: "Completed (partial)",
    failed: "Failed",
  };
  if (labels[stage]) return labels[stage];
  return stage.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
