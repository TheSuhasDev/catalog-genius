import { Router } from "express";
import { env } from "../config/env.js";
import { TrustCard } from "../models/TrustCard.js";
import { TrustCardReport } from "../models/TrustCardReport.js";
import { verifyTrustCardSignature } from "../utils/trustCardSigning.js";

const router = Router();

router.get("/:publicId", async (req, res, next) => {
  try {
    const publicId = String(req.params.publicId || "").trim();
    if (!publicId || publicId.length > 32) {
      return res.status(400).json({ error: "Invalid verification id" });
    }

    const card = await TrustCard.findOne({ publicId }).lean();
    if (!card) {
      return res.status(404).json({ error: "Trust Card not found" });
    }

    const signatureValid = verifyTrustCardSignature(card);
    const reportsCount = await TrustCardReport.countDocuments({ publicId });

    return res.json({
      publicId: card.publicId,
      verifyUrl: `${env.PUBLIC_BASE_URL}/verify/${card.publicId}`,
      imageId: card.imageId,
      imageUrl: card.imageUrl || "",
      label: card.label,
      fidelity: card.fidelity || null,
      alignment: card.alignment || null,
      authenticity: card.authenticity || null,
      flagged: Boolean(card.flagged),
      reason_codes: Array.isArray(card.reason_codes) ? card.reason_codes : [],
      signatureValid,
      signedAt: card.signedAt || null,
      imageHash: card.imageHash || null,
      reportsCount,
      createdAt: card.createdAt,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/:publicId/report", async (req, res, next) => {
  try {
    const publicId = String(req.params.publicId || "").trim();
    if (!publicId || publicId.length > 32) {
      return res.status(400).json({ error: "Invalid verification id" });
    }

    const card = await TrustCard.findOne({ publicId }).lean();
    if (!card) {
      return res.status(404).json({ error: "Trust Card not found" });
    }

    const reason = String(req.body?.reason || "").trim();
    const details = String(req.body?.details || "").trim();
    const reporterEmail = String(req.body?.reporterEmail || "").trim().toLowerCase();

    if (!reason) {
      return res.status(400).json({ error: "Provide a reason for your report or appeal" });
    }

    const report = await TrustCardReport.create({
      publicId,
      productId: card.productId || null,
      reason,
      details,
      reporterEmail,
    });

    return res.status(201).json({
      ok: true,
      reportId: report._id,
      message: "Report / appeal recorded for review.",
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
