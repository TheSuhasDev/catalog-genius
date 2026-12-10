import crypto from "node:crypto";
import { env } from "../config/env.js";

function sortDeterministic(value) {
  if (Array.isArray(value)) {
    return value.map(sortDeterministic);
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = value[key];
      if (v !== undefined) {
        out[key] = sortDeterministic(v);
      }
    }
    return out;
  }
  return value;
}

export function sha256Hex(input) {
  return crypto.createHash("sha256").update(input || "").digest("hex");
}

export function buildCanonicalPayload({
  imageHash,
  label,
  fidelity,
  alignment,
  authenticity,
  publicId,
  signedAt,
}) {
  const authSummary = authenticity
    ? {
        score: authenticity.score ?? null,
        verdict: authenticity.verdict ?? null,
        peak_tile: authenticity.peak_tile ?? null,
      }
    : null;

  const fidelitySummary = fidelity
    ? {
        passed: Boolean(fidelity.passed),
        text_similarity: fidelity.text_similarity ?? null,
        shape_similarity: fidelity.shape_similarity ?? null,
        colour_delta_e: fidelity.colour_delta_e ?? null,
        reason_codes: Array.isArray(fidelity.reason_codes) ? fidelity.reason_codes : [],
      }
    : null;

  const alignmentSummary = alignment
    ? {
        passed: Boolean(alignment.passed),
        score: alignment.score ?? null,
        margin: alignment.margin ?? null,
        ocr_checked: Boolean(alignment.ocr_checked),
      }
    : null;

  return JSON.stringify(
    sortDeterministic({
      publicId: String(publicId || ""),
      imageHash: String(imageHash || ""),
      label: String(label || ""),
      fidelity: fidelitySummary,
      alignment: alignmentSummary,
      authenticity: authSummary,
      signedAt: String(signedAt || ""),
    })
  );
}

export function signTrustCardFields(fields, rawImageBytes = null) {
  const imageHash = rawImageBytes
    ? sha256Hex(rawImageBytes)
    : sha256Hex(String(fields.imageUrl || fields.imageId || ""));
  const signedAt = fields.signedAt || new Date().toISOString();
  const canonical = buildCanonicalPayload({
    imageHash,
    label: fields.label,
    fidelity: fields.fidelity,
    alignment: fields.alignment,
    authenticity: fields.authenticity,
    publicId: fields.publicId,
    signedAt,
  });
  const signature = crypto
    .createHmac("sha256", env.TRUSTCARD_SECRET)
    .update(canonical)
    .digest("hex");

  return {
    imageHash,
    signedAt,
    signature,
  };
}

export function verifyTrustCardSignature(cardDoc) {
  if (!cardDoc || !cardDoc.signature || !cardDoc.signedAt || !cardDoc.imageHash) {
    return false;
  }
  const canonical = buildCanonicalPayload({
    imageHash: cardDoc.imageHash,
    label: cardDoc.label,
    fidelity: cardDoc.fidelity,
    alignment: cardDoc.alignment,
    authenticity: cardDoc.authenticity,
    publicId: cardDoc.publicId,
    signedAt: cardDoc.signedAt,
  });
  const expected = crypto
    .createHmac("sha256", env.TRUSTCARD_SECRET)
    .update(canonical)
    .digest("hex");
  try {
    const a = Buffer.from(String(cardDoc.signature), "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
