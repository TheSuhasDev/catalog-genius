import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { createRedisConnection } from "../config/redis.js";
import { uploadImageBuffer } from "../config/cloudinary.js";
import { Product } from "../models/Product.js";
import { Job } from "../models/Job.js";
import { Image } from "../models/Image.js";
import { Listing } from "../models/Listing.js";
import { generatePublicId, TrustCard } from "../models/TrustCard.js";
import { signTrustCardFields } from "../utils/trustCardSigning.js";
import { EXTRACT_FACTS_QUEUE } from "../queues/extractFactsQueue.js";

export async function createSignedTrustCard({ productId, imageDoc, rawBytes = null }) {
  const publicId = generatePublicId();
  const payloadFields = {
    publicId,
    imageUrl: imageDoc.url || "",
    imageId: imageDoc._id,
    label: imageDoc.label,
    fidelity: imageDoc.fidelity || null,
    alignment: imageDoc.alignment || null,
    authenticity: imageDoc.authenticity || null,
  };
  const sigMeta = signTrustCardFields(payloadFields, rawBytes);
  return TrustCard.create({
    productId,
    imageId: imageDoc._id,
    imageUrl: imageDoc.url || "",
    label: imageDoc.label,
    fidelity: imageDoc.fidelity || null,
    alignment: imageDoc.alignment || null,
    authenticity: imageDoc.authenticity || null,
    flagged: Boolean(imageDoc.flagged),
    reason_codes: Array.isArray(imageDoc.reason_codes) ? imageDoc.reason_codes : [],
    publicId,
    imageHash: sigMeta.imageHash,
    signedAt: sigMeta.signedAt,
    signature: sigMeta.signature,
  });
}

const VALID_SOURCES = new Set(["seller_text", "seller", "ocr", "vision"]);
const VALID_STATUSES = new Set(["ok", "conflicted", "missing"]);
const AI_TIMEOUT_MS = 120_000;

function roundSeconds(ms) {
  return Math.round((ms / 1000) * 1000) / 1000;
}

function normalizeFacts(rawFacts) {
  if (!Array.isArray(rawFacts)) return [];
  return rawFacts
    .filter((item) => item && typeof item.key === "string" && item.key.trim())
    .map((item) => ({
      key: item.key.trim(),
      value: item.value ?? null,
      source: VALID_SOURCES.has(item.source) ? item.source : "vision",
      confidence: typeof item.confidence === "number" ? item.confidence : 0.9,
      status: VALID_STATUSES.has(item.status) ? item.status : "ok",
      alternatives: Array.isArray(item.alternatives) ? item.alternatives : [],
    }));
}

function extractFactCategory(facts, fallbackCategory = "") {
  const catFact = facts.find(
    (f) => f.key === "category" && f.status !== "missing" && typeof f.value === "string" && f.value.trim()
  );
  return catFact ? catFact.value.trim() : fallbackCategory;
}

async function callAiEndpoint(path, body) {
  const url = `${env.AI_SERVICE_URL}${path}`;
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
  } catch (err) {
    const causeMsg = err?.cause?.code || err?.cause?.message || err?.message || String(err);
    throw new Error(`Cannot reach AI service at ${url} (${causeMsg})`);
  }

  if (!response.ok) {
    let detail = "";
    const text = await response.text().catch(() => "");
    if (text) {
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.detail || parsed?.error || text.slice(0, 300);
      } catch {
        detail = text.slice(0, 300);
      }
    }
    throw new Error(
      `AI ${path} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`
    );
  }

  return response.json();
}

async function updateJobState(jobId, bullJob, fields) {
  await Job.findByIdAndUpdate(jobId, fields);
  if (bullJob && typeof fields.progress === "number") {
    await bullJob.updateProgress(fields.progress);
  }
}

export async function runAuthenticityForImage(imageUrl) {
  try {
    const authResp = await callAiEndpoint("/ai/authenticity", { image_url: imageUrl });
    let heatmapUrl = null;
    if (authResp?.heatmap_base64) {
      const heatmapBuf = Buffer.from(authResp.heatmap_base64, "base64");
      heatmapUrl = await uploadImageBuffer(heatmapBuf, "catalog-genius/heatmaps");
    }
    return {
      score: authResp?.score ?? null,
      verdict: authResp?.verdict || "inconclusive",
      reasons: Array.isArray(authResp?.reasons) ? authResp.reasons : [],
      heatmapUrl,
      exif: authResp?.exif || null,
      seconds: authResp?.seconds ?? null,
    };
  } catch (err) {
    console.warn(`Authenticity check warning for ${imageUrl}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function extractUsageCounts(usageObj) {
  if (!usageObj || typeof usageObj !== "object") {
    return { calls: 0, inputTokens: 0, outputTokens: 0 };
  }
  const inputTokens = Number(usageObj.input_tokens ?? usageObj.prompt_tokens ?? 0) || 0;
  const outputTokens = Number(usageObj.output_tokens ?? usageObj.completion_tokens ?? 0) || 0;
  return { calls: 1, inputTokens, outputTokens };
}

export async function runImageBranch({ productId, imageUrls, facts, category, style = "studio_white", forceDrift = false, onStep }) {
  const t0 = Date.now();
  let gpuSeconds = 0;
  let imageGenCalls = 0;
  try {
    const hasPhotos = Array.isArray(imageUrls) && imageUrls.length > 0;
    if (hasPhotos) {
      await onStep?.("building_packshot", "running", null);
      let packshot = await callAiEndpoint("/ai/packshot", {
        image_url: imageUrls[0],
        category,
        style,
        force_drift: Boolean(forceDrift),
        facts,
      });
      gpuSeconds += Number(packshot?.seconds || 0);
      imageGenCalls += Number(packshot?.image_gen_calls ?? 1);
      if (!packshot?.image_base64) {
        throw new Error("AI /ai/packshot did not return image_base64");
      }
      let buffer = Buffer.from(packshot.image_base64, "base64");
      let url = await uploadImageBuffer(buffer, "catalog-genius/packshots");

      let fidelity = await callAiEndpoint("/ai/fidelity", {
        source_url: imageUrls[0],
        output_url: url,
      });
      gpuSeconds += Number(fidelity?.seconds || 0);

      // Up to 2 automatic retries if fidelity fails
      const retryStyles = ["wooden_table", "marble_counter"];
      let retryIdx = 0;
      while (!fidelity?.passed && retryIdx < retryStyles.length) {
        packshot = await callAiEndpoint("/ai/packshot", {
          image_url: imageUrls[0],
          category,
          style: retryStyles[retryIdx],
          force_drift: Boolean(forceDrift),
          facts,
        });
        gpuSeconds += Number(packshot?.seconds || 0);
        imageGenCalls += Number(packshot?.image_gen_calls ?? 1);
        if (packshot?.image_base64) {
          buffer = Buffer.from(packshot.image_base64, "base64");
          url = await uploadImageBuffer(buffer, "catalog-genius/packshots");
          fidelity = await callAiEndpoint("/ai/fidelity", {
            source_url: imageUrls[0],
            output_url: url,
          });
          gpuSeconds += Number(fidelity?.seconds || 0);
        }
        retryIdx += 1;
      }

      await onStep?.("building_packshot", "done", roundSeconds(Date.now() - t0));
      await onStep?.("checking_authenticity", "running", null);
      const authenticity = await runAuthenticityForImage(url);
      gpuSeconds += Number(authenticity?.seconds || 0);
      await onStep?.("checking_authenticity", authenticity ? "done" : "partial", authenticity?.seconds ?? null);

      const reasonCodes = !fidelity?.passed && Array.isArray(fidelity?.reason_codes)
        ? fidelity.reason_codes
        : [];

      return {
        ok: true,
        seconds: roundSeconds(Date.now() - t0),
        gpuSeconds: Number(gpuSeconds.toFixed(3)),
        imageGenCalls,
        imageDoc: {
          productId,
          role: "packshot",
          url,
          label: "enhanced",
          pixel_test: packshot.pixel_test || null,
          alignment: null,
          fidelity: fidelity || null,
          authenticity,
          flagged: !fidelity?.passed,
          reason_codes: reasonCodes,
          background_source: packshot.background_source || "generated",
          style: packshot.style || style,
        },
      };
    }

    await onStep?.("building_packshot", "running", null);
    const generated = await callAiEndpoint("/ai/generate-image", {
      facts,
      style,
    });
    imageGenCalls += Number(generated?.image_gen_calls ?? generated?.attempts?.length ?? 1);
    if (!generated?.image_base64) {
      throw new Error("AI /ai/generate-image did not return image_base64");
    }
    const buffer = Buffer.from(generated.image_base64, "base64");
    const url = await uploadImageBuffer(buffer, "catalog-genius/generated");
    await onStep?.("building_packshot", "done", roundSeconds(Date.now() - t0));
    await onStep?.("checking_authenticity", "running", null);
    const authenticity = await runAuthenticityForImage(url);
    gpuSeconds += Number(authenticity?.seconds || 0);
    await onStep?.("checking_authenticity", authenticity ? "done" : "partial", authenticity?.seconds ?? null);

    return {
      ok: true,
      seconds: roundSeconds(Date.now() - t0),
      gpuSeconds: Number(gpuSeconds.toFixed(3)),
      imageGenCalls,
      imageDoc: {
        productId,
        role: "generated",
        url,
        label: "ai-generated",
        pixel_test: null,
        alignment: generated.alignment || null,
        fidelity: null,
        authenticity,
        flagged: Boolean(generated.flagged),
        reason_codes: Array.isArray(generated.reason_codes) ? generated.reason_codes : [],
        style,
      },
    };
  } catch (err) {
    await onStep?.("building_packshot", "failed", roundSeconds(Date.now() - t0));
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cleanErr = rawMsg.toLowerCase().includes("daily limit")
      ? "Image service at its daily limit, try again later"
      : `Image branch failed: ${rawMsg}`;
    return {
      ok: false,
      seconds: roundSeconds(Date.now() - t0),
      gpuSeconds: Number(gpuSeconds.toFixed(3)),
      imageGenCalls,
      error: cleanErr,
    };
  }
}

async function runTextBranch({ productId, facts }) {
  const t0 = Date.now();
  try {
    const listingResp = await callAiEndpoint("/ai/listing", {
      facts,
      include_translations: false,
    });
    if (!listingResp?.en || typeof listingResp.en !== "object") {
      throw new Error("AI /ai/listing missing 'en' listing");
    }

    const listingDocs = [];
    const claims = Array.isArray(listingResp?.claims) ? listingResp.claims : [];
    const langStatusMap = listingResp?.language_status || {};
    const generatedBy = listingResp?.generatedBy === "fallback" ? "fallback" : "llm";
    const promptVersion = String(listingResp?.promptVersion || "v3");
    const qualityScore =
      typeof listingResp?.qualityScore === "number" ? listingResp.qualityScore : null;
    const qualityReasons = Array.isArray(listingResp?.qualityReasons)
      ? listingResp.qualityReasons.map(String)
      : [];

    const enBlock = listingResp.en;
    const enStatus = langStatusMap.en || {};
    listingDocs.push({
      productId,
      lang: "en",
      title: String(enBlock.title || ""),
      bullets: Array.isArray(enBlock.bullets) ? enBlock.bullets : [],
      description: String(enBlock.description || ""),
      attributes: enBlock.attributes && typeof enBlock.attributes === "object" ? enBlock.attributes : {},
      tags: Array.isArray(enBlock.tags) ? enBlock.tags : [],
      category: String(enBlock.category || ""),
      claims: claims.filter((c) => !c.lang || c.lang === "en"),
      status: enStatus.status || "ok",
      modelUsed: String(enStatus.model || listingResp?.providers?.en || ""),
      generatedBy,
      promptVersion,
      qualityScore,
      qualityReasons,
      errorDetail: enStatus.error_detail || null,
    });

    const omittedFacts = Array.isArray(listingResp?.omitted_facts)
      ? listingResp.omitted_facts.map((k) => String(k))
      : [];
    const failedLanguages = [];
    const warnings = [];

    let llmCalls = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    const usageMap = listingResp?.usage && typeof listingResp.usage === "object" ? listingResp.usage : {};
    for (const block of Object.values(usageMap)) {
      const counts = extractUsageCounts(block);
      llmCalls += Number(block?.calls ?? counts.calls ?? 0);
      inputTokens += counts.inputTokens;
      outputTokens += counts.outputTokens;
    }

    return {
      ok: true,
      seconds: roundSeconds(Date.now() - t0),
      enBlock,
      generatedBy,
      promptVersion,
      llmUsage: {
        llm_calls: Math.max(1, llmCalls),
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        calls: Array.isArray(listingResp?.calls) ? listingResp.calls : [],
      },
      listingDocs,
      omittedFacts,
      failedLanguages,
      warnings,
      insufficientFacts: Boolean(listingResp?.insufficientFacts),
      missingDetailSuggestions: Array.isArray(listingResp?.missingDetailSuggestions)
        ? listingResp.missingDetailSuggestions
        : [],
    };
  } catch (err) {
    return {
      ok: false,
      seconds: roundSeconds(Date.now() - t0),
      llmUsage: { llm_calls: 0, input_tokens: 0, output_tokens: 0 },
      error: `Text branch failed: ${err instanceof Error ? err.message : String(err)}`,
      failedLanguages: [],
      warnings: [],
    };
  }
}

async function translateRemainingLanguagesInBackground({
  productId,
  jobId,
  enBlock,
  facts,
  generatedBy,
  promptVersion,
  totalStartMs,
}) {
  const translateLang = async (lang) => {
    const langStart = Date.now();
    const label = lang === "hi" ? "Hindi" : "Kannada";
    try {
      const resp = await fetch(`${env.AI_SERVICE_URL}/ai/listing/retry-language`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "ngrok-skip-browser-warning": "true",
        },
        body: JSON.stringify({
          en_listing: enBlock,
          facts,
          lang,
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const text = await resp.text().catch(() => "");
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      if (!resp.ok || !parsed?.listing) {
        throw new Error(parsed?.detail || parsed?.error || `${label} translation timed out or failed (${resp.status})`);
      }

      const block = parsed.listing;
      const langClaims = Array.isArray(parsed.claims) ? parsed.claims : [];
      const elapsed = roundSeconds(Date.now() - langStart);

      await Listing.findOneAndUpdate(
        { productId, lang },
        {
          $set: {
            productId,
            lang,
            title: String(block.title || ""),
            bullets: Array.isArray(block.bullets) ? block.bullets : [],
            description: String(block.description || ""),
            attributes: block.attributes && typeof block.attributes === "object" ? block.attributes : {},
            tags: Array.isArray(block.tags) ? block.tags : [],
            category: String(block.category || ""),
            claims: langClaims,
            status: parsed.status || "ok",
            modelUsed: `${parsed.provider || ""}:${parsed.model || ""}`,
            generatedBy: generatedBy || "llm",
            promptVersion: promptVersion || "v3",
            errorDetail: null,
          },
        },
        { upsert: true }
      );

      await Product.updateOne(
        { _id: productId },
        {
          $set: { [`translation_status.${lang}`]: "ok" },
          $pull: { failed_languages: lang },
        }
      );

      const uCounts = extractUsageCounts(parsed.usage);
      const claimCounts = extractUsageCounts(parsed.claim_usage);
      const addCalls = uCounts.calls + claimCounts.calls;
      const addIn = uCounts.inputTokens + claimCounts.inputTokens;
      const addOut = uCounts.outputTokens + claimCounts.outputTokens;
      const addShadow =
        (addIn / 1_000_000) * env.SHADOW_LLM_INPUT_INR_PER_1M +
        (addOut / 1_000_000) * env.SHADOW_LLM_OUTPUT_INR_PER_1M;

      await Job.updateOne(
        { _id: jobId },
        {
          $set: { [`timings.${lang}`]: elapsed },
          $inc: {
            "usage.llm_calls": addCalls,
            "usage.input_tokens": addIn,
            "usage.output_tokens": addOut,
            "usage.shadow_cost_inr": Number(addShadow.toFixed(4)),
          },
          $push: {
            "usage.calls": {
              task: `translate_${lang}`,
              provider: parsed.provider || "openai",
              model: parsed.model || "",
              cached: Boolean(parsed.cached),
              calls: uCounts.calls,
              input_tokens: uCounts.inputTokens,
              output_tokens: uCounts.outputTokens,
            },
          },
        }
      ).catch(() => {});

      return { lang, ok: true, elapsed };
    } catch (err) {
      const elapsed = roundSeconds(Date.now() - langStart);
      const msg = err instanceof Error ? err.message : String(err);
      await Product.updateOne(
        { _id: productId },
        {
          $set: { [`translation_status.${lang}`]: "failed" },
          $addToSet: {
            failed_languages: lang,
            warnings: `${label} translation could not complete (${msg.slice(0, 120)}). Click Retry to try again.`,
          },
        }
      ).catch(() => {});
      await Job.updateOne(
        { _id: jobId },
        {
          $set: { [`timings.${lang}`]: elapsed },
          $addToSet: { failed_languages: lang },
        }
      ).catch(() => {});
      return { lang, ok: false, elapsed, error: msg };
    }
  };

  try {
    await translateLang("hi");
    await new Promise((resolve) => setTimeout(resolve, 800));
    await translateLang("kn");
    const allThreeSeconds = roundSeconds(Date.now() - totalStartMs);
    const prod = await Product.findById(productId).select("translation_status").lean();
    const ts = prod?.translation_status || {};
    const bothOk = ts.hi === "ok" && ts.kn === "ok";
    const anyOk = ts.hi === "ok" || ts.kn === "ok";
    const stepStatus = bothOk ? "done" : anyOk ? "partial" : "failed";

    const jobDoc = await Job.findById(jobId).select("steps").lean();
    const updatedSteps = Array.isArray(jobDoc?.steps)
      ? jobDoc.steps.map((s) =>
          s.key === "translating"
            ? { ...s, status: stepStatus, seconds: allThreeSeconds }
            : s
        )
      : [];

    await Job.updateOne(
      { _id: jobId },
      {
        $set: {
          "timings.all_3_langs": allThreeSeconds,
          ...(updatedSteps.length > 0 ? { steps: updatedSteps } : {}),
        },
      }
    ).catch(() => {});
  } catch (err) {
    console.error(`Background translation error for product ${productId}:`, err?.message || err);
  }
}

export async function processExtractFacts(bullJob) {
  const {
    productId,
    jobId,
    imageUrls = [],
    description = "",
    category = "",
    forceDriftTest = false,
  } = bullJob.data;
  const totalStart = Date.now();

  let factsSeconds = 0;
  let branchesSeconds = 0;
  let savingSeconds = 0;

  const steps = [
    { key: "reading_photo", label: imageUrls.length > 0 ? "Reading photos" : "Reading description", status: "done", seconds: 0.1 },
    { key: "extracting_facts", label: "Extracting facts", status: "running", seconds: null },
    { key: "building_packshot", label: imageUrls.length > 0 ? "Building packshot & fidelity" : "Generating image & alignment", status: "pending", seconds: null },
    { key: "writing_listing", label: "Writing English listing", status: "pending", seconds: null },
    { key: "translating", label: "Translating (HI & KN)", status: "pending", seconds: null },
    { key: "verifying_claims", label: "Verifying claims", status: "pending", seconds: null },
    { key: "checking_authenticity", label: "Checking authenticity", status: "pending", seconds: null },
  ];

  async function setStep(key, status, seconds = null, extraFields = {}) {
    const target = steps.find((s) => s.key === key);
    if (target) {
      target.status = status;
      if (seconds !== null && seconds !== undefined) {
        target.seconds = seconds;
      }
    }
    await updateJobState(jobId, bullJob, {
      steps: steps.map((s) => ({ ...s })),
      ...extraFields,
    }).catch(() => {});
  }

  try {
    // Stage 1: Facts (0 -> 25)
    const factsStart = Date.now();
    await Product.findByIdAndUpdate(productId, { status: "processing" });
    await updateJobState(jobId, bullJob, {
      status: "processing",
      stage: "facts",
      progress: 5,
      steps,
      readyBranches: { facts: false, image: false, listing: false },
      error: null,
    });

    const factsResp = await callAiEndpoint("/ai/extract-facts", {
      image_urls: imageUrls,
      description,
      category,
    });
    const facts = normalizeFacts(factsResp.facts);
    const resolvedCategory = extractFactCategory(facts, category);

    await Product.findByIdAndUpdate(productId, {
      facts,
      ...(resolvedCategory ? { category: resolvedCategory } : {}),
    });

    factsSeconds = roundSeconds(Date.now() - factsStart);
    await setStep("extracting_facts", "done", factsSeconds, {
      stage: "branches",
      progress: 25,
      readyBranches: { facts: true, image: false, listing: false },
      timings: { facts: factsSeconds },
    });

    // Save input images cleanly right away before branches resolve
    await Image.deleteMany({ productId });
    await TrustCard.deleteMany({ productId });
    if (imageUrls.length > 0) {
      await Image.insertMany(
        imageUrls.map((url) => ({
          productId,
          role: "input",
          url,
          label: "original",
          pixel_test: null,
          alignment: null,
          fidelity: null,
          authenticity: null,
          flagged: false,
          reason_codes: [],
        }))
      );
    }

    let imageSavedEarly = false;
    let textSavedEarly = false;

    async function runImageAndPersist() {
      const imgRes = await runImageBranch({
        productId,
        imageUrls,
        facts,
        category: resolvedCategory,
        forceDrift: Boolean(forceDriftTest || env.FORCE_DRIFT_TEST),
        onStep: setStep,
      });
      if (imgRes.ok && imgRes.imageDoc) {
        const savedImg = await Image.create(imgRes.imageDoc);
        await createSignedTrustCard({ productId, imageDoc: savedImg });
        imageSavedEarly = true;
        await updateJobState(jobId, bullJob, {
          progress: textSavedEarly ? 90 : 60,
          readyBranches: { facts: true, image: true, listing: textSavedEarly },
        }).catch(() => {});
      }
      return imgRes;
    }

    async function runTextAndPersist() {
      await setStep("writing_listing", "running", null);
      await setStep("translating", "pending", null);
      await setStep("verifying_claims", "running", null);
      const txtRes = await runTextBranch({ productId, facts });
      if (txtRes.ok && txtRes.listingDocs) {
        await Listing.deleteMany({ productId });
        await Listing.insertMany(txtRes.listingDocs);
        textSavedEarly = true;
        await Product.findByIdAndUpdate(productId, {
          omitted_facts: txtRes.omittedFacts,
          failed_languages: [],
          translation_status: { hi: "pending", kn: "pending" },
          warnings: [],
          insufficientFacts: Boolean(txtRes.insufficientFacts),
          missingDetailSuggestions: txtRes.missingDetailSuggestions || [],
        });
        await setStep("writing_listing", "done", txtRes.seconds);
        await setStep("translating", "running", null);
        await setStep("verifying_claims", "done", txtRes.seconds, {
          progress: imageSavedEarly ? 90 : 60,
          readyBranches: { facts: true, image: imageSavedEarly, listing: true },
        });
      } else {
        await Product.findByIdAndUpdate(productId, {
          translation_status: { hi: "failed", kn: "failed" },
        }).catch(() => {});
        await setStep("writing_listing", "failed", txtRes.seconds);
        await setStep("translating", "failed", txtRes.seconds);
        await setStep("verifying_claims", "failed", txtRes.seconds);
      }
      return txtRes;
    }

    // Stage 2: Parallel image & text branches (25 -> 90)
    const branchesStart = Date.now();
    const [imageResult, textResult] = await Promise.all([
      runImageAndPersist(),
      runTextAndPersist(),
    ]);
    branchesSeconds = roundSeconds(Date.now() - branchesStart);

    await updateJobState(jobId, bullJob, {
      stage: "saving",
      progress: 90,
      steps: steps.map((s) => ({ ...s })),
      readyBranches: {
        facts: true,
        image: Boolean(imageResult.ok),
        listing: Boolean(textResult.ok),
      },
      timings: {
        facts: factsSeconds,
        branches: branchesSeconds,
        image_branch: imageResult.seconds,
        text_branch: textResult.seconds,
      },
    });

    // Stage 3: Final status & usage telemetry (90 -> 100)
    const savingStart = Date.now();
    const omittedFacts = textResult.ok ? textResult.omittedFacts || [] : [];

    const failedLanguages = textResult.ok ? textResult.failedLanguages || [] : [];
    const warnings = textResult.ok ? textResult.warnings || [] : [];

    const errors = [];
    if (!imageResult.ok) errors.push(imageResult.error);
    if (!textResult.ok) errors.push(textResult.error);
    if (textResult.ok && failedLanguages.length > 0) {
      errors.push(
        `Missing translations (${failedLanguages.join(", ")})${warnings.length ? `: ${warnings.join("; ")}` : ""}`
      );
    }

    let finalStatus = "completed";
    let finalError = null;
    if (!imageResult.ok && !textResult.ok) {
      finalStatus = "failed";
      finalError = errors.join(" | ");
    } else if (!imageResult.ok || !textResult.ok || failedLanguages.length > 0) {
      finalStatus = "partial";
      finalError = errors.join(" | ");
    }

    savingSeconds = roundSeconds(Date.now() - savingStart);
    const totalSeconds = roundSeconds(Date.now() - totalStart);
    const timings = {
      facts: factsSeconds,
      branches: branchesSeconds,
      image_branch: imageResult.seconds,
      text_branch: textResult.seconds,
      saving: savingSeconds,
      total: totalSeconds,
    };

    await Product.findByIdAndUpdate(productId, {
      status: finalStatus,
      listingOutOfDate: false,
      ...(textResult.ok
        ? {
            omitted_facts: omittedFacts,
            failed_languages: failedLanguages,
            warnings,
            insufficientFacts: Boolean(textResult.insufficientFacts),
            missingDetailSuggestions: textResult.missingDetailSuggestions || [],
          }
        : {}),
    });

    const factsCounts = extractUsageCounts(factsResp?.usage);
    const factCallCount = Math.max(1, Number(factsResp?.usage?.calls ?? factsCounts.calls ?? 1));
    const totalInTokens = factsCounts.inputTokens + (textResult.llmUsage?.input_tokens || 0);
    const totalOutTokens = factsCounts.outputTokens + (textResult.llmUsage?.output_tokens || 0);
    const totalImageGenCalls = imageResult.imageGenCalls || 0;
    const totalGpuSeconds = Number((imageResult.gpuSeconds || 0).toFixed(3));
    const shadowCostInr =
      (totalInTokens / 1_000_000) * env.SHADOW_LLM_INPUT_INR_PER_1M +
      (totalOutTokens / 1_000_000) * env.SHADOW_LLM_OUTPUT_INR_PER_1M +
      (totalGpuSeconds / 3600) * env.SHADOW_GPU_INR_PER_HOUR +
      totalImageGenCalls * env.SHADOW_IMAGE_GEN_INR_PER_IMAGE;

    const totalUsage = {
      llm_calls: factCallCount + (textResult.llmUsage?.llm_calls || 0),
      input_tokens: totalInTokens,
      output_tokens: totalOutTokens,
      image_gen_calls: totalImageGenCalls,
      gpu_seconds: totalGpuSeconds,
      api_cost_inr: 0,
      shadow_cost_inr: Number(shadowCostInr.toFixed(4)),
      calls: [
        {
          task: "extract_facts",
          provider: factsResp?.provider || "gemini",
          model: factsResp?.model || "",
          cached: Boolean(factsResp?.cached),
          ...factsCounts,
        },
        ...(textResult.llmUsage?.calls || []),
      ],
    };

    await updateJobState(jobId, bullJob, {
      status: finalStatus,
      stage: finalStatus,
      progress: 100,
      error: finalError,
      failed_languages: failedLanguages,
      warnings,
      timings,
      usage: totalUsage,
    });

    if (finalStatus === "failed") {
      const err = new Error(finalError);
      err._alreadyRecorded = true;
      throw err;
    }

    if (textResult.ok && textResult.enBlock) {
      void translateRemainingLanguagesInBackground({
        productId,
        jobId,
        enBlock: textResult.enBlock,
        facts,
        generatedBy: textResult.generatedBy,
        promptVersion: textResult.promptVersion,
        totalStartMs: totalStart,
      });
    }

    return { status: finalStatus, timings };
  } catch (err) {
    if (err?._alreadyRecorded) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    const totalSeconds = roundSeconds(Date.now() - totalStart);
    await Product.findByIdAndUpdate(productId, { status: "failed" }).catch(() => {});
    await Job.findByIdAndUpdate(jobId, {
      status: "failed",
      stage: "failed",
      error: message,
      timings: {
        facts: factsSeconds,
        branches: branchesSeconds,
        saving: savingSeconds,
        total: totalSeconds,
      },
    }).catch(() => {});
    throw err;
  }
}

/**
 * Start the BullMQ worker for the "extract-facts" queue.
 */
export function startExtractFactsWorker() {
  const workerConnection = createRedisConnection();
  const worker = new Worker(EXTRACT_FACTS_QUEUE, processExtractFacts, {
    connection: workerConnection,
  });

  worker.on("completed", (job) => {
    console.log(`Job ${job.id} (${job.name}) completed`);
  });

  worker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} (${job?.name}) failed:`, err.message);
  });

  worker.on("error", (err) => {
    console.error("Extract-facts worker error:", err.message);
  });

  const originalClose = worker.close.bind(worker);
  worker.close = async (...args) => {
    await originalClose(...args);
    if (workerConnection.status !== "end") {
      await workerConnection.quit().catch(() => {});
    }
  };

  return worker;
}
