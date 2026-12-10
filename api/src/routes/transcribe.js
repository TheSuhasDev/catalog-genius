import { Router } from "express";
import multer from "multer";
import { env } from "../config/env.js";

const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
}).single("audio");

const router = Router();

router.post("/", uploadAudio, async (req, res, next) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: "Provide an audio clip in field 'audio'" });
    }
    const language = String(req.body?.language || "").trim();
    const formData = new FormData();
    const blob = new Blob([file.buffer], { type: file.mimetype || "audio/webm" });
    formData.append("audio", blob, file.originalname || "voice.webm");
    if (language) formData.append("language", language);

    const aiResp = await fetch(`${env.AI_SERVICE_URL}/ai/transcribe`, {
      method: "POST",
      headers: { "ngrok-skip-browser-warning": "true" },
      body: formData,
      signal: AbortSignal.timeout(45_000),
    });
    const data = await aiResp.json().catch(() => null);
    if (!aiResp.ok || !data) {
      return res.status(aiResp.status >= 500 ? 502 : aiResp.status).json({
        error: data?.detail || data?.error || "Voice transcription failed",
      });
    }
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

export default router;
