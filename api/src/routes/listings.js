import { Router } from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { Image } from "../models/Image.js";
import { Listing } from "../models/Listing.js";
import { Product } from "../models/Product.js";

const router = Router();

async function callAiRetry(path, body) {
  const url = `${env.AI_SERVICE_URL}${path}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "true",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await resp.text().catch(() => "");
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    throw new Error(parsed?.detail || parsed?.error || `AI ${path} failed (${resp.status})`);
  }
  return parsed;
}

router.post("/:id/retry", async (req, res, next) => {
  try {
    const { id } = req.params;
    const lang = String(req.query?.lang || req.body?.lang || "").trim().toLowerCase();
    if (lang !== "hi" && lang !== "kn") {
      return res.status(400).json({ error: "Provide query ?lang=hi or ?lang=kn" });
    }
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid listing or product id" });
    }

    let productId = null;
    const maybeListing = await Listing.findById(id).lean();
    if (maybeListing) {
      productId = maybeListing.productId;
    } else {
      const maybeProduct = await Product.findById(id).lean();
      if (maybeProduct) {
        productId = maybeProduct._id;
      }
    }

    if (!productId) {
      return res.status(404).json({ error: "Listing or product not found" });
    }

    const [product, enListing] = await Promise.all([
      Product.findById(productId),
      Listing.findOne({ productId, lang: "en" }).lean(),
    ]);

    if (!product || !enListing) {
      return res.status(404).json({ error: "English base listing not found for retry" });
    }

    const aiRes = await callAiRetry("/ai/listing/retry-language", {
      en_listing: {
        title: enListing.title,
        bullets: enListing.bullets,
        description: enListing.description,
        attributes: enListing.attributes,
        tags: enListing.tags,
        category: enListing.category,
      },
      facts: product.facts || [],
      lang,
    });

    const block = aiRes.listing;
    const langClaims = Array.isArray(aiRes.claims) ? aiRes.claims : [];
    const updatedDoc = await Listing.findOneAndUpdate(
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
          status: aiRes.status || "ok",
          modelUsed: `${aiRes.provider || ""}:${aiRes.model || ""}`,
          generatedBy: enListing.generatedBy || "llm",
          promptVersion: enListing.promptVersion || "v3",
          errorDetail: null,
        },
      },
      { upsert: true, new: true }
    ).lean();

    const remainingFailed = (product.failed_languages || []).filter((l) => l !== lang);
    const hasFailedOutputImage = await Image.exists({ productId, role: { $in: ["packshot", "generated"] } });
    const nextStatus =
      remainingFailed.length === 0 && hasFailedOutputImage
        ? "completed"
        : "partial";

    product.failed_languages = remainingFailed;
    product.translation_status = {
      ...(product.translation_status || {}),
      [lang]: "ok",
    };
    product.warnings = (product.warnings || []).filter(
      (w) => !String(w).toLowerCase().includes(lang === "hi" ? "hindi" : "kannada")
    );
    product.status = nextStatus;
    await product.save();

    return res.json({
      listing: updatedDoc,
      translation_status: product.translation_status,
      failed_languages: remainingFailed,
      warnings: product.warnings,
      productStatus: nextStatus,
    });
  } catch (err) {
    return next(err);
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid listing id" });
    }

    const listing = await Listing.findById(id);
    if (!listing) {
      return res.status(404).json({ error: "Listing not found" });
    }

    const allowedFields = ["title", "bullets", "description", "tags", "category", "attributes"];
    const previous = {};
    const fieldsChanged = [];
    for (const f of allowedFields) {
      if (req.body?.[f] !== undefined) {
        previous[f] = listing[f];
        listing[f] = req.body[f];
        fieldsChanged.push(f);
      }
    }

    if (fieldsChanged.length === 0) {
      return res.status(400).json({ error: "No editable fields supplied" });
    }

    const product = await Product.findById(listing.productId).lean();
    if (listing.lang === "en" && product) {
      try {
        const verified = await callAiRetry("/ai/verify-claims", {
          listing_en: {
            title: listing.title,
            bullets: listing.bullets,
            description: listing.description,
            attributes: listing.attributes,
            tags: listing.tags,
            category: listing.category,
          },
          facts: product.facts || [],
        });
        if (Array.isArray(verified?.claims)) {
          listing.claims = verified.claims;
        }
      } catch (err) {
        console.warn("Claim re-verify on edit skipped:", err instanceof Error ? err.message : String(err));
      }
    }

    listing.editHistory = [
      ...(Array.isArray(listing.editHistory) ? listing.editHistory : []),
      {
        editedAt: new Date().toISOString(),
        fieldsChanged,
        previous,
      },
    ];
    await listing.save();

    return res.json(listing);
  } catch (err) {
    return next(err);
  }
});

export default router;
