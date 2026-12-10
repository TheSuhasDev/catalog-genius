import { Router } from "express";
import mongoose from "mongoose";
import { Job } from "../models/Job.js";

const router = Router();

router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid job id" });
    }

    const job = await Job.findById(id).lean();
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    return res.json({
      jobId: job._id,
      productId: job.productId,
      status: job.status || job.stage,
      stage: job.stage,
      progress: job.progress,
      steps: job.steps || [],
      readyBranches: job.readyBranches || { facts: false, image: false, listing: false },
      timings: job.timings || {},
      failed_languages: job.failed_languages || [],
      warnings: job.warnings || [],
      error: job.error,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
