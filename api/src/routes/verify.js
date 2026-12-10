import { Router } from "express";
import { env } from "../config/env.js";
import { TrustCard } from "../models/TrustCard.js";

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
      createdAt: card.createdAt,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
