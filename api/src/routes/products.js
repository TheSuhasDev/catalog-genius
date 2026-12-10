import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { Job } from "../models/Job.js";
import { Image } from "../models/Image.js";
import { Listing } from "../models/Listing.js";
import { TrustCard } from "../models/TrustCard.js";
import { uploadImageBuffer } from "../config/cloudinary.js";
import { extractFactsQueue } from "../queues/extractFactsQueue.js";
import { uploadProductImages } from "../middleware/upload.js";
import { env } from "../config/env.js";
import { checkQuota, recordQuotaUsage } from "../middleware/auth.js";
import { verifyTrustCardSignature } from "../utils/trustCardSigning.js";
import {
  createSignedTrustCard,
  runAuthenticityForImage,
  runImageBranch,
} from "../workers/extractFactsWorker.js";
import {
  buildBatchCsvExport,
  buildShopifyCsvExport,
  buildStandardCsvExport,
  buildTemplateCsvExport,
  buildWooCommerceCsvExport,
} from "../utils/exportCsv.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.resolve(__dirname, "../../exports/templates");

function loadExportTemplates() {
  if (!fs.existsSync(TEMPLATES_DIR)) return [];
  return fs
    .readdirSync(TEMPLATES_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

const router = Router();

router.get("/export-templates", (_req, res) => {
  return res.json({ templates: loadExportTemplates() });
});

router.post("/batch", async (req, res, next) => {
  try {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = rawItems
      .map((item) => ({
        description: String(item?.description || "").trim(),
        category: String(item?.category || "").trim(),
      }))
      .filter((item) => item.description.length > 0);

    if (items.length === 0) {
      return res.status(400).json({ error: "Provide 1 to 10 non-empty SKU descriptions" });
    }
    if (items.length > 10) {
      return res.status(400).json({ error: "Batch mode supports up to 10 SKUs at once" });
    }

    const batchId = `batch-${Date.now()}`;
    const userId = req.user?.email || "anonymous";
    const queued = [];

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const product = await Product.create({
        userId,
        category: item.category,
        inputImages: [],
        description: item.description,
        facts: [],
        batchId,
        status: "pending",
      });
      const jobRecord = await Job.create({
        productId: product._id,
        type: "extract-facts",
        status: "queued",
        stage: "queued",
        progress: 0,
        timings: {},
        error: null,
      });
      await extractFactsQueue.add("extract-facts", {
        productId: product._id.toString(),
        jobId: jobRecord._id.toString(),
        imageUrls: [],
        description: item.description,
        category: item.category,
      });
      queued.push({
        index: i + 1,
        productId: product._id.toString(),
        jobId: jobRecord._id.toString(),
        description: item.description,
      });
    }

    return res.status(201).json({ batchId, items: queued });
  } catch (err) {
    return next(err);
  }
});

router.get("/batch-export", async (req, res, next) => {
  try {
    const idsParam = String(req.query?.ids || "").trim();
    const ids = idsParam
      .split(",")
      .map((s) => s.trim())
      .filter((s) => mongoose.isValidObjectId(s))
      .slice(0, 10);
    if (ids.length === 0) {
      return res.status(400).json({ error: "Provide valid comma-separated product ids" });
    }
    const products = await Product.find({ _id: { $in: ids } }).lean();
    const entries = await Promise.all(
      products.map(async (p) => {
        const [listings, images, card] = await Promise.all([
          Listing.find({ productId: p._id }).lean(),
          Image.find({ productId: p._id }).lean(),
          TrustCard.findOne({ productId: p._id }).sort({ createdAt: -1 }).lean(),
        ]);
        return {
          product: p,
          listings,
          images,
          verifyUrl: card?.publicId ? `${env.PUBLIC_BASE_URL}/verify/${card.publicId}` : "",
        };
      })
    );
    const csv = buildBatchCsvExport(entries);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="catalog-genius-batch.csv"');
    return res.status(200).send(csv);
  } catch (err) {
    return next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query?.limit) || 25));
    const filter = req.query?.userId ? { userId: String(req.query.userId).trim() } : {};
    const products = await Product.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    const productIds = products.map((p) => p._id);

    const [enListings, outImages, trustCards] = await Promise.all([
      Listing.find({ productId: { $in: productIds }, lang: "en" }).lean(),
      Image.find({ productId: { $in: productIds }, role: { $in: ["packshot", "generated"] } }).lean(),
      TrustCard.find({ productId: { $in: productIds } }).lean(),
    ]);

    const listingMap = new Map(enListings.map((l) => [String(l.productId), l]));
    const imageMap = new Map(outImages.map((im) => [String(im.productId), im]));
    const cardMap = new Map(trustCards.map((c) => [String(c.productId), c]));

    const items = products.map((p) => {
      const pid = String(p._id);
      const en = listingMap.get(pid);
      const outImg = imageMap.get(pid);
      const card = cardMap.get(pid);
      const nameFact = (p.facts || []).find((f) => f.key === "name" && f.value);
      return {
        _id: p._id,
        userId: p.userId,
        title: en?.title || nameFact?.value || p.description?.slice(0, 50) || "Untitled product",
        category: en?.category || p.category || "",
        status: p.status,
        qualityScore: en?.qualityScore ?? null,
        thumbnailUrl: outImg?.url || p.inputImages?.[0] || "",
        label: outImg?.label || null,
        verifyPublicId: card?.publicId || null,
        createdAt: p.createdAt,
      };
    });

    return res.json({ products: items });
  } catch (err) {
    return next(err);
  }
});

router.post("/", uploadProductImages, async (req, res, next) => {
  try {
    const quota = checkQuota(req.user, "listings");
    if (!quota.allowed) {
      return res.status(429).json({ error: quota.message });
    }

    const files = req.files || [];
    const description =
      typeof req.body?.description === "string" ? req.body.description.trim() : "";
    const userId =
      req.user?.email
        ? req.user.email
        : typeof req.body?.userId === "string" && req.body.userId.trim()
          ? req.body.userId.trim()
          : "anonymous";
    const category =
      typeof req.body?.category === "string" ? req.body.category.trim() : "";

    if (files.length === 0 && !description) {
      return res.status(400).json({
        error: "Provide at least one image (max 3) or a non-empty description",
      });
    }

    const inputImages = await Promise.all(
      files.map((file) => uploadImageBuffer(file.buffer))
    );

    const product = await Product.create({
      userId,
      category,
      inputImages,
      description,
      facts: [],
      status: "pending",
    });

    const jobRecord = await Job.create({
      productId: product._id,
      type: "extract-facts",
      status: "queued",
      stage: "queued",
      progress: 0,
      timings: {},
      error: null,
    });

    const forceDriftTest =
      String(req.body?.forceDriftTest || "").toLowerCase() === "true" ||
      req.body?.forceDriftTest === "1" ||
      env.FORCE_DRIFT_TEST;

    await extractFactsQueue.add("extract-facts", {
      productId: product._id.toString(),
      jobId: jobRecord._id.toString(),
      imageUrls: inputImages,
      description,
      category,
      forceDriftTest,
    });

    await recordQuotaUsage(req.user, "listings");

    return res.status(201).json({
      productId: product._id,
      jobId: jobRecord._id,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/:id/export", async (req, res, next) => {
  try {
    const { id } = req.params;
    const target = String(req.query?.target || "csv").trim().toLowerCase();
    const templateId = String(req.query?.template || "").trim();

    if (target !== "csv" && target !== "shopify" && target !== "woocommerce" && target !== "template") {
      return res
        .status(400)
        .json({ error: "Invalid export target. Use target=csv, target=woocommerce, target=shopify, or target=template" });
    }
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const [listings, images, latestCard] = await Promise.all([
      Listing.find({ productId: id }).lean(),
      Image.find({ productId: id }).sort({ createdAt: 1 }).lean(),
      TrustCard.findOne({ productId: id }).sort({ createdAt: -1 }).lean(),
    ]);

    if (!listings || listings.length === 0) {
      return res.status(404).json({ error: "No listings found for this product" });
    }

    let csvContent = "";
    let filenameSuffix = target;
    if (target === "template") {
      const templates = loadExportTemplates();
      const chosen = templates.find((t) => t.id === templateId);
      if (!chosen) {
        return res.status(400).json({ error: `Unknown export template '${templateId}'` });
      }
      csvContent = buildTemplateCsvExport({
        template: chosen,
        product,
        listings,
        images,
        verifyUrl: latestCard?.publicId ? `${env.PUBLIC_BASE_URL}/verify/${latestCard.publicId}` : "",
      });
      filenameSuffix = chosen.id;
    } else {
      csvContent =
        target === "shopify"
          ? buildShopifyCsvExport({ product, listings, images })
          : target === "woocommerce"
            ? buildWooCommerceCsvExport({ product, listings, images })
            : buildStandardCsvExport({ product, listings, images });
    }

    const filename = `catalog-genius-${id}-${filenameSuffix}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(csvContent);
  } catch (err) {
    return next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const [images, listings, latestJob, trustCards] = await Promise.all([
      Image.find({ productId: id }).sort({ createdAt: 1 }).lean(),
      Listing.find({ productId: id }).sort({ lang: 1 }).lean(),
      Job.findOne({ productId: id }).sort({ createdAt: -1 }).lean(),
      TrustCard.find({ productId: id }).sort({ createdAt: 1 }).lean(),
    ]);

    return res.json({
      ...product,
      omitted_facts: product.omitted_facts || [],
      failed_languages: product.failed_languages || [],
      warnings: product.warnings || [],
      images,
      listings,
      trustCards: trustCards.map((c) => ({
        ...c,
        signatureValid: verifyTrustCardSignature(c),
        verifyUrl: `${env.PUBLIC_BASE_URL}/verify/${c.publicId}`,
      })),
      publicVerifyBase: env.PUBLIC_BASE_URL,
      timings: latestJob?.timings || {},
    });
  } catch (err) {
    return next(err);
  }
});

router.patch("/:id/facts", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const updates = Array.isArray(req.body?.facts)
      ? req.body.facts
      : req.body && typeof req.body.key === "string"
        ? [{ key: req.body.key, value: req.body.value }]
        : null;

    if (!updates || updates.length === 0) {
      return res.status(400).json({
        error: "Provide { key, value } or { facts: [{ key, value }] }",
      });
    }

    for (const item of updates) {
      const key = typeof item?.key === "string" ? item.key.trim() : "";
      if (!key) {
        return res.status(400).json({ error: "Each fact update must include a non-empty key" });
      }

      const nextSource = item.source === "seller" || item.source === "seller_text" ? item.source : "seller";
      const existing = product.facts.find((fact) => fact.key === key);
      if (existing) {
        if (item.value !== undefined) {
          existing.value = item.value;
        }
        existing.source = nextSource;
        existing.confidence = 1.0;
        existing.status = "ok";
      } else {
        if (item.value === undefined) {
          return res.status(400).json({ error: `Value is required for new fact '${key}'` });
        }
        product.facts.push({
          key,
          value: item.value,
          source: nextSource,
          confidence: 1.0,
          status: "ok",
          alternatives: [],
        });
      }
    }

    product.listingOutOfDate = true;
    await product.save();
    return res.json(product);
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/regenerate-listing", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const aiUrl = `${(process.env.AI_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, "")}/ai/listing`;
    const aiResp = await fetch(aiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({ facts: product.facts || [] }),
      signal: AbortSignal.timeout(120_000),
    });
    const text = await aiResp.text().catch(() => "");
    let listingResp = null;
    try {
      listingResp = text ? JSON.parse(text) : null;
    } catch {
      listingResp = null;
    }
    if (!aiResp.ok || !listingResp?.en) {
      return res.status(aiResp.status >= 400 ? aiResp.status : 502).json({
        error: listingResp?.detail || listingResp?.error || "Failed to regenerate listing",
      });
    }

    const claims = Array.isArray(listingResp.claims) ? listingResp.claims : [];
    const langStatusMap = listingResp.language_status || {};
    const generatedBy = listingResp.generatedBy === "fallback" ? "fallback" : "llm";
    const promptVersion = String(listingResp.promptVersion || "v3");
    const qualityScore = typeof listingResp.qualityScore === "number" ? listingResp.qualityScore : null;
    const qualityReasons = Array.isArray(listingResp.qualityReasons) ? listingResp.qualityReasons : [];

    const listingDocs = [];
    for (const lang of ["en", "hi", "kn"]) {
      const block = listingResp[lang];
      if (!block || typeof block !== "object") continue;
      const ls = langStatusMap[lang] || {};
      listingDocs.push({
        productId: id,
        lang,
        title: String(block.title || ""),
        bullets: Array.isArray(block.bullets) ? block.bullets : [],
        description: String(block.description || ""),
        attributes: block.attributes && typeof block.attributes === "object" ? block.attributes : {},
        tags: Array.isArray(block.tags) ? block.tags : [],
        category: String(block.category || ""),
        claims: lang === "en" ? claims : claims.filter((c) => c.lang === lang),
        status: ls.status || "ok",
        modelUsed: String(ls.model || listingResp?.providers?.[lang] || ""),
        generatedBy,
        promptVersion,
        qualityScore,
        qualityReasons,
        errorDetail: ls.error_detail || null,
      });
    }

    await Listing.deleteMany({ productId: id });
    if (listingDocs.length > 0) {
      await Listing.insertMany(listingDocs);
    }

    product.omitted_facts = Array.isArray(listingResp.omitted_facts) ? listingResp.omitted_facts : [];
    product.failed_languages = Array.isArray(listingResp.failed_languages) ? listingResp.failed_languages : [];
    product.warnings = Array.isArray(listingResp.warnings) ? listingResp.warnings : [];
    product.insufficientFacts = Boolean(listingResp.insufficientFacts);
    product.missingDetailSuggestions = Array.isArray(listingResp.missingDetailSuggestions)
      ? listingResp.missingDetailSuggestions
      : [];
    product.listingOutOfDate = false;
    product.status = product.failed_languages.length > 0 ? "partial" : "completed";
    await product.save();

    return res.json({
      listings: listingDocs,
      failed_languages: product.failed_languages,
      warnings: product.warnings,
      omitted_facts: product.omitted_facts,
      listingOutOfDate: false,
      insufficientFacts: product.insufficientFacts,
      missingDetailSuggestions: product.missingDetailSuggestions,
      status: product.status,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/regenerate-image", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const style = String(req.body?.style || "studio_white").trim().toLowerCase();
    const imgRes = await runImageBranch({
      productId: id,
      imageUrls: product.inputImages || [],
      facts: product.facts || [],
      category: product.category || "",
      style,
    });

    if (!imgRes.ok || !imgRes.imageDoc) {
      return res.status(502).json({ error: imgRes.error || "Image regeneration failed" });
    }

    await Image.deleteMany({ productId: id, role: { $in: ["packshot", "generated"] } });
    const savedImg = await Image.create(imgRes.imageDoc);

    await TrustCard.deleteMany({ productId: id });
    const card = await createSignedTrustCard({ productId: id, imageDoc: savedImg });

    return res.json({
      image: savedImg,
      trustCard: {
        ...card.toObject(),
        signatureValid: true,
        verifyUrl: `${env.PUBLIC_BASE_URL}/verify/${card.publicId}`,
      },
      seconds: imgRes.seconds,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/rerun-fidelity", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }
    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }
    const sourceUrl = product.inputImages?.[0];
    const packshot = await Image.findOne({ productId: id, role: "packshot" }).sort({ createdAt: -1 });
    if (!sourceUrl || !packshot) {
      return res.status(400).json({ error: "Fidelity re-run requires a source photo and a packshot" });
    }

    const aiResp = await fetch(`${env.AI_SERVICE_URL}/ai/fidelity`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({ source_url: sourceUrl, output_url: packshot.url }),
      signal: AbortSignal.timeout(90_000),
    });
    const fid = await aiResp.json().catch(() => null);
    if (!aiResp.ok || !fid) {
      return res.status(502).json({ error: fid?.detail || "AI fidelity check failed" });
    }

    packshot.fidelity = fid;
    packshot.flagged = !fid.passed;
    packshot.reason_codes = !fid.passed && Array.isArray(fid.reason_codes) ? fid.reason_codes : [];
    await packshot.save();

    await TrustCard.deleteMany({ imageId: packshot._id });
    const card = await createSignedTrustCard({ productId: id, imageDoc: packshot });

    return res.json({
      image: packshot,
      trustCard: {
        ...card.toObject(),
        signatureValid: true,
        verifyUrl: `${env.PUBLIC_BASE_URL}/verify/${card.publicId}`,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/refine", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }
    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    // Approval lock flow
    if (req.body?.approve === true) {
      const target = String(req.body?.target || "all").toLowerCase();
      if (target === "image") product.imageApproved = true;
      else if (target === "listing") product.listingApproved = true;
      else {
        product.imageApproved = true;
        product.listingApproved = true;
      }
      product.approved = Boolean(product.imageApproved && product.listingApproved);
      await product.save();
      return res.json({
        approved: product.approved,
        imageApproved: product.imageApproved,
        listingApproved: product.listingApproved,
      });
    }

    const requestText = String(req.body?.request || "").trim();
    if (!requestText) {
      return res.status(400).json({ error: "Provide a change request" });
    }

    const maxRounds = product.maxRefinements || 3;
    const currentRound = product.refinementCount || 0;
    if (currentRound >= maxRounds) {
      return res.status(400).json({
        error: `Maximum ${maxRounds} refinement rounds reached for this listing.`,
      });
    }

    const requestedScope = String(req.body?.target || "auto").toLowerCase();
    if (requestedScope === "image" && product.imageApproved) {
      return res.status(400).json({ error: "Image is approved and locked." });
    }
    if (requestedScope === "listing" && product.listingApproved) {
      return res.status(400).json({ error: "Listing is approved and locked." });
    }

    const currentOutImg = await Image.findOne({
      productId: id,
      role: { $in: ["packshot", "generated"] },
    }).sort({ createdAt: -1 });

    const mode = Array.isArray(product.inputImages) && product.inputImages.length > 0 ? "photo" : "text_only";
    const interpResp = await fetch(`${env.AI_SERVICE_URL}/ai/interpret`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({
        request: requestText,
        facts: product.facts || [],
        mode,
        current_style: currentOutImg?.style || "studio_white",
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const interp = await interpResp.json().catch(() => null);
    if (!interpResp.ok || !interp) {
      return res.status(502).json({ error: interp?.detail || "Failed to interpret change request" });
    }

    if (interp.refuses_product_change) {
      product.refinementHistory = [
        ...(Array.isArray(product.refinementHistory) ? product.refinementHistory : []),
        {
          round: currentRound,
          request: requestText,
          declined: true,
          reason: interp.reason,
          createdAt: new Date().toISOString(),
        },
      ];
      await product.save();
      return res.json({
        declined: true,
        reason: interp.reason,
        interpreted: interp,
        refinementCount: product.refinementCount || 0,
        maxRefinements: maxRounds,
      });
    }

    // Merge new seller facts before updating listing/image
    const newFacts = Array.isArray(interp.new_facts) ? interp.new_facts : [];
    for (const nf of newFacts) {
      const k = String(nf?.key || "").trim();
      if (!k || nf.value === undefined || nf.value === "") continue;
      const existing = product.facts.find((f) => f.key === k);
      if (existing) {
        existing.value = nf.value;
        existing.source = "seller";
        existing.confidence = 1.0;
        existing.status = "ok";
      } else {
        product.facts.push({
          key: k,
          value: nf.value,
          source: "seller",
          confidence: 1.0,
          status: "ok",
          alternatives: [],
        });
      }
    }

    let finalTarget = requestedScope !== "auto" ? requestedScope : interp.target || "listing";
    if (newFacts.length > 0 && finalTarget === "image" && requestedScope === "auto") {
      finalTarget = "both";
    }

    let imageUpdated = false;
    let listingUpdated = false;
    let revGpuSeconds = 0;
    let revImageGenCalls = 0;
    let revInTokens = Number(interp.usage?.input_tokens || 0);
    let revOutTokens = Number(interp.usage?.output_tokens || 0);
    let revLlmCalls = Number(interp.usage?.calls || 0);

    if (finalTarget === "image" || finalTarget === "both") {
      if (product.imageApproved) {
        return res.status(400).json({ error: "Image is approved and locked." });
      }
      const nextStyle = interp?.parameters?.style || currentOutImg?.style || "studio_white";
      const imgRes = await runImageBranch({
        productId: id,
        imageUrls: product.inputImages || [],
        facts: product.facts || [],
        category: product.category || "",
        style: nextStyle,
      });
      revGpuSeconds += Number(imgRes.gpuSeconds || 0);
      revImageGenCalls += Number(imgRes.imageGenCalls || 0);
      if (imgRes.ok && imgRes.imageDoc) {
        await Image.deleteMany({ productId: id, role: { $in: ["packshot", "generated"] } });
        const savedImg = await Image.create({
          ...imgRes.imageDoc,
          style: nextStyle,
          round: currentRound + 1,
        });
        await TrustCard.deleteMany({ productId: id });
        await createSignedTrustCard({ productId: id, imageDoc: savedImg });
        imageUpdated = true;
      }
    }

    if (finalTarget === "listing" || finalTarget === "both" || newFacts.length > 0) {
      if (!product.listingApproved) {
        const listResp = await fetch(`${env.AI_SERVICE_URL}/ai/listing`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "ngrok-skip-browser-warning": "true",
          },
          body: JSON.stringify({ facts: product.facts || [] }),
          signal: AbortSignal.timeout(120_000),
        });
        const listData = await listResp.json().catch(() => null);
        if (listResp.ok && listData?.en) {
          const claims = Array.isArray(listData.claims) ? listData.claims : [];
          const langStatusMap = listData.language_status || {};
          const generatedBy = listData.generatedBy === "fallback" ? "fallback" : "llm";
          const qualityScore = typeof listData.qualityScore === "number" ? listData.qualityScore : null;
          const qualityReasons = Array.isArray(listData.qualityReasons) ? listData.qualityReasons : [];
          const docs = [];
          for (const lang of ["en", "hi", "kn"]) {
            const blk = listData[lang];
            if (!blk || typeof blk !== "object") continue;
            const ls = langStatusMap[lang] || {};
            docs.push({
              productId: id,
              lang,
              title: String(blk.title || ""),
              bullets: Array.isArray(blk.bullets) ? blk.bullets : [],
              description: String(blk.description || ""),
              attributes: blk.attributes || {},
              tags: Array.isArray(blk.tags) ? blk.tags : [],
              category: String(blk.category || ""),
              claims: lang === "en" ? claims : claims.filter((c) => c.lang === lang),
              status: ls.status || "ok",
              modelUsed: String(ls.model || listData?.providers?.[lang] || ""),
              generatedBy,
              promptVersion: String(listData.promptVersion || "v3"),
              qualityScore,
              qualityReasons,
              errorDetail: ls.error_detail || null,
            });
          }
          if (docs.length > 0) {
            await Listing.deleteMany({ productId: id });
            await Listing.insertMany(docs);
            product.omitted_facts = Array.isArray(listData.omitted_facts) ? listData.omitted_facts : [];
            product.failed_languages = Array.isArray(listData.failed_languages) ? listData.failed_languages : [];
            product.warnings = Array.isArray(listData.warnings) ? listData.warnings : [];
            product.listingOutOfDate = false;
            listingUpdated = true;
          }
          for (const blk of Object.values(listData.usage || {})) {
            revInTokens += Number(blk?.input_tokens || 0);
            revOutTokens += Number(blk?.output_tokens || 0);
            revLlmCalls += Number(blk?.calls || 0);
          }
        }
      }
    }

    product.refinementCount = currentRound + 1;
    product.refinementHistory = [
      ...(Array.isArray(product.refinementHistory) ? product.refinementHistory : []),
      {
        round: product.refinementCount,
        request: requestText,
        target: finalTarget,
        action: interp.action,
        newFactsAdded: newFacts.map((n) => n.key),
        imageUpdated,
        listingUpdated,
        declined: false,
        createdAt: new Date().toISOString(),
      },
    ];
    await product.save();

    // Append revision cost telemetry onto the latest job if present
    const latestJob = await Job.findOne({ productId: id }).sort({ createdAt: -1 });
    if (latestJob) {
      const prev = latestJob.usage || {};
      const nextIn = Number(prev.input_tokens || 0) + revInTokens;
      const nextOut = Number(prev.output_tokens || 0) + revOutTokens;
      const nextGpu = Number(prev.gpu_seconds || 0) + revGpuSeconds;
      const nextImgCalls = Number(prev.image_gen_calls || 0) + revImageGenCalls;
      const nextShadow =
        (nextIn / 1_000_000) * env.SHADOW_LLM_INPUT_INR_PER_1M +
        (nextOut / 1_000_000) * env.SHADOW_LLM_OUTPUT_INR_PER_1M +
        (nextGpu / 3600) * env.SHADOW_GPU_INR_PER_HOUR +
        nextImgCalls * env.SHADOW_IMAGE_GEN_INR_PER_IMAGE;

      latestJob.usage = {
        ...prev,
        llm_calls: Number(prev.llm_calls || 0) + revLlmCalls,
        input_tokens: nextIn,
        output_tokens: nextOut,
        gpu_seconds: Number(nextGpu.toFixed(3)),
        image_gen_calls: nextImgCalls,
        shadow_cost_inr: Number(nextShadow.toFixed(4)),
      };
      await latestJob.save();
    }

    return res.json({
      declined: false,
      interpreted: interp,
      imageUpdated,
      listingUpdated,
      refinementCount: product.refinementCount,
      maxRefinements: maxRounds,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/compare-generic", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }
    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }
    if (!Array.isArray(product.inputImages) || product.inputImages.length === 0) {
      return res.status(400).json({ error: "Generic AI photo comparison requires an uploaded product photo" });
    }
    if (product.genericComparison && product.genericComparison.genericUrl && !req.body?.force) {
      return res.json({ genericComparison: product.genericComparison, cached: true });
    }

    const aiResp = await fetch(`${env.AI_SERVICE_URL}/ai/compare-generic`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({
        source_url: product.inputImages[0],
        facts: product.facts || [],
        category: product.category || "",
        style: "studio_white",
      }),
      signal: AbortSignal.timeout(120_000),
    });
    const comp = await aiResp.json().catch(() => null);
    if (!aiResp.ok || !comp?.generic_image_base64) {
      return res.status(502).json({ error: comp?.detail || "Generic AI comparison failed" });
    }

    const genBuf = Buffer.from(comp.generic_image_base64, "base64");
    const genericUrl = await uploadImageBuffer(genBuf, "catalog-genius/compare-generic");
    let heatmapUrl = null;
    if (comp.authenticity?.heatmap_base64) {
      const hBuf = Buffer.from(comp.authenticity.heatmap_base64, "base64");
      heatmapUrl = await uploadImageBuffer(hBuf, "catalog-genius/heatmaps");
    }

    const authClean = comp.authenticity
      ? {
          score: comp.authenticity.score ?? null,
          verdict: comp.authenticity.verdict || "inconclusive",
          reasons: comp.authenticity.reasons || [],
          exif: comp.authenticity.exif || null,
          heatmapUrl,
          seconds: comp.authenticity.seconds ?? null,
        }
      : null;

    product.genericComparison = {
      genericUrl,
      label: comp.label || "ai-generated",
      fidelity: comp.fidelity || null,
      authenticity: authClean,
      provider: comp.provider || "",
      model: comp.model || "",
      seconds: comp.seconds || 0,
      createdAt: new Date().toISOString(),
    };
    await product.save();

    return res.json({ genericComparison: product.genericComparison, cached: false });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/variants", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }
    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const existingImages = await Image.find({
      productId: id,
      role: { $in: ["packshot", "packshot_variant", "generated"] },
    }).lean();
    const existingStyles = new Set(existingImages.map((im) => im.style || "studio_white"));
    const targetStyles = ["studio_white", "wooden_table", "marble_counter"];

    const created = [];
    for (const style of targetStyles) {
      if (existingStyles.has(style)) continue;
      const imgRes = await runImageBranch({
        productId: id,
        imageUrls: product.inputImages || [],
        facts: product.facts || [],
        category: product.category || "",
        style,
      });
      if (imgRes.ok && imgRes.imageDoc) {
        const saved = await Image.create({
          ...imgRes.imageDoc,
          role: product.inputImages?.length ? "packshot_variant" : "packshot_variant",
          style,
        });
        await createSignedTrustCard({ productId: id, imageDoc: saved });
        created.push(saved);
      }
    }

    const allImages = await Image.find({ productId: id }).sort({ createdAt: 1 }).lean();
    const cards = await TrustCard.find({ productId: id }).sort({ createdAt: 1 }).lean();
    return res.json({
      createdCount: created.length,
      images: allImages,
      trustCards: cards.map((c) => ({
        ...c,
        signatureValid: verifyTrustCardSignature(c),
        verifyUrl: `${env.PUBLIC_BASE_URL}/verify/${c.publicId}`,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:id/variants/:imageId/select", async (req, res, next) => {
  try {
    const { id, imageId } = req.params;
    if (!mongoose.isValidObjectId(id) || !mongoose.isValidObjectId(imageId)) {
      return res.status(400).json({ error: "Invalid product or image id" });
    }
    const target = await Image.findOne({ _id: imageId, productId: id });
    if (!target) {
      return res.status(404).json({ error: "Variant image not found" });
    }
    const product = await Product.findById(id).lean();
    const activeRole = product?.inputImages?.length ? "packshot" : "generated";

    await Image.updateMany(
      { productId: id, role: activeRole, _id: { $ne: imageId } },
      { $set: { role: "packshot_variant" } }
    );
    target.role = activeRole;
    await target.save();

    return res.json({ selectedImage: target });
  } catch (err) {
    return next(err);
  }
});

export default router;
