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
import { buildShopifyCsvExport, buildStandardCsvExport } from "../utils/exportCsv.js";

const router = Router();

router.post("/", uploadProductImages, async (req, res, next) => {
  try {
    const files = req.files || [];
    const description =
      typeof req.body?.description === "string" ? req.body.description.trim() : "";
    const userId =
      typeof req.body?.userId === "string" && req.body.userId.trim()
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

    await extractFactsQueue.add("extract-facts", {
      productId: product._id.toString(),
      jobId: jobRecord._id.toString(),
      imageUrls: inputImages,
      description,
      category,
    });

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

    if (target !== "csv" && target !== "shopify") {
      return res.status(400).json({ error: "Invalid export target. Use target=csv or target=shopify" });
    }
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid product id" });
    }

    const product = await Product.findById(id).lean();
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const [listings, images] = await Promise.all([
      Listing.find({ productId: id }).lean(),
      Image.find({ productId: id }).sort({ createdAt: 1 }).lean(),
    ]);

    if (!listings || listings.length === 0) {
      return res.status(404).json({ error: "No listings found for this product" });
    }

    const csvContent =
      target === "shopify"
        ? buildShopifyCsvExport({ product, listings, images })
        : buildStandardCsvExport({ product, listings, images });

    const filename = `catalog-genius-${id}-${target}.csv`;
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
      trustCards,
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

      const existing = product.facts.find((fact) => fact.key === key);
      if (existing) {
        if (item.value !== undefined) {
          existing.value = item.value;
        }
        existing.source = "seller_text";
        existing.status = "ok";
      } else {
        if (item.value === undefined) {
          return res.status(400).json({ error: `Value is required for new fact '${key}'` });
        }
        product.facts.push({
          key,
          value: item.value,
          source: "seller_text",
          status: "ok",
          alternatives: [],
        });
      }
    }

    await product.save();
    return res.json(product);
  } catch (err) {
    return next(err);
  }
});

export default router;
