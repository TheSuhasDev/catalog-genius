import { Router } from "express";
import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { Job } from "../models/Job.js";
import { uploadImageBuffer } from "../config/cloudinary.js";
import { extractFactsQueue } from "../queues/extractFactsQueue.js";
import { uploadProductImages } from "../middleware/upload.js";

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
      stage: "queued",
      progress: 0,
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

    return res.json(product);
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
