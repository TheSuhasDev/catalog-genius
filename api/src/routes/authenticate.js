import { Router } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { checkQuota, recordQuotaUsage } from "../middleware/auth.js";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      const err = new Error("Only jpg, png, and webp images are allowed");
      err.statusCode = 400;
      return cb(err);
    }
    cb(null, true);
  },
}).single("image");

const router = Router();

router.post("/", uploadSingle, async (req, res, next) => {
  try {
    const quota = checkQuota(req.user, "checks");
    if (!quota.allowed) {
      return res.status(429).json({ error: quota.message });
    }

    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: "Provide an image file in the 'image' field" });
    }

    const formData = new FormData();
    const blob = new Blob([file.buffer], { type: file.mimetype || "image/jpeg" });
    formData.append("image", blob, file.originalname || "upload.jpg");

    const aiResponse = await fetch(`${env.AI_SERVICE_URL}/ai/authenticity`, {
      method: "POST",
      headers: {
        "ngrok-skip-browser-warning": "true",
      },
      body: formData,
      signal: AbortSignal.timeout(60_000),
    });

    const text = await aiResponse.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!aiResponse.ok) {
      const msg = parsed?.detail || parsed?.error || `AI authenticity check failed (${aiResponse.status})`;
      return res.status(aiResponse.status >= 500 ? 502 : aiResponse.status).json({ error: msg });
    }

    await recordQuotaUsage(req.user, "checks");
    return res.json(parsed);
  } catch (err) {
    return next(err);
  }
});

export default router;
