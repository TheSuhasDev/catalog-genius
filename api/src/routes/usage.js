import { Router } from "express";
import { env } from "../config/env.js";
import { Job } from "../models/Job.js";

const router = Router();

function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

router.get("/", async (req, res, next) => {
  try {
    const jobs = await Job.find({ status: { $in: ["completed", "partial"] } })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const q = req.query || {};
    const shadowInputPer1M =
      q.shadowInputInr !== undefined ? Number(q.shadowInputInr) : env.SHADOW_LLM_INPUT_INR_PER_1M;
    const shadowOutputPer1M =
      q.shadowOutputInr !== undefined ? Number(q.shadowOutputInr) : env.SHADOW_LLM_OUTPUT_INR_PER_1M;
    const shadowGpuPerHr =
      q.shadowGpuInr !== undefined ? Number(q.shadowGpuInr) : env.SHADOW_GPU_INR_PER_HOUR;
    const shadowImageInr =
      q.shadowImageInr !== undefined ? Number(q.shadowImageInr) : env.SHADOW_IMAGE_GEN_INR_PER_IMAGE;
    const listingPriceInr =
      q.listingPriceInr !== undefined ? Number(q.listingPriceInr) : env.LISTING_PRICE_INR;

    // Only average usage over jobs that have recorded telemetry (falling back cleanly if none yet)
    const trackedJobs = jobs.filter(
      (j) =>
        Number(j.usage?.llm_calls || 0) > 0 ||
        Number(j.usage?.image_gen_calls || 0) > 0 ||
        Number(j.usage?.gpu_seconds || 0) > 0
    );
    const usageScope = trackedJobs.length > 0 ? trackedJobs : jobs;

    const count = usageScope.length;
    const durations = jobs
      .map((j) => Number(j.timings?.total || 0))
      .filter((n) => n > 0)
      .sort((a, b) => a - b);

    let sumSeconds = 0;
    let sumLlmCalls = 0;
    let sumInputTokens = 0;
    let sumOutputTokens = 0;
    let sumImageGenCalls = 0;
    let sumGpuSeconds = 0;

    for (const j of usageScope) {
      sumSeconds += Number(j.timings?.total || 0);
      sumLlmCalls += Number(j.usage?.llm_calls || 0);
      sumInputTokens += Number(j.usage?.input_tokens || 0);
      sumOutputTokens += Number(j.usage?.output_tokens || 0);
      sumImageGenCalls += Number(j.usage?.image_gen_calls || 0);
      sumGpuSeconds += Number(j.usage?.gpu_seconds || 0);
    }

    const avgSeconds = count > 0 ? sumSeconds / count : 0;
    const avgLlmCalls = count > 0 ? sumLlmCalls / count : 0;
    const avgInputTokens = count > 0 ? sumInputTokens / count : 0;
    const avgOutputTokens = count > 0 ? sumOutputTokens / count : 0;
    const avgImageGenCalls = count > 0 ? sumImageGenCalls / count : 0;
    const avgGpuSeconds = count > 0 ? sumGpuSeconds / count : 0;

    const p50Seconds = percentile(durations, 0.5);
    const p95Seconds = percentile(durations, 0.95);

    const shadowLlmInr =
      (avgInputTokens / 1_000_000) * shadowInputPer1M +
      (avgOutputTokens / 1_000_000) * shadowOutputPer1M;
    const shadowGpuInrCost = (avgGpuSeconds / 3600) * shadowGpuPerHr;
    const shadowImgInrCost = avgImageGenCalls * shadowImageInr;
    const avgShadowCostInr = shadowLlmInr + shadowGpuInrCost + shadowImgInrCost;

    const grossMarginInr = listingPriceInr - avgShadowCostInr;
    const grossMarginPct = listingPriceInr > 0 ? (grossMarginInr / listingPriceInr) * 100 : 0;

    return res.json({
      total_jobs: jobs.length,
      tracked_jobs: usageScope.length,
      averages: {
        total_seconds: Number(avgSeconds.toFixed(2)),
        p50_seconds: Number(p50Seconds.toFixed(2)),
        p95_seconds: Number(p95Seconds.toFixed(2)),
        llm_calls: Number(avgLlmCalls.toFixed(2)),
        input_tokens: Math.round(avgInputTokens),
        output_tokens: Math.round(avgOutputTokens),
        image_gen_calls: Number(avgImageGenCalls.toFixed(2)),
        gpu_seconds: Number(avgGpuSeconds.toFixed(2)),
      },
      pricing: {
        api_cost_inr: 0,
        shadow_cost_inr: Number(avgShadowCostInr.toFixed(4)),
        listing_price_inr: Number(listingPriceInr.toFixed(2)),
        gross_margin_inr: Number(grossMarginInr.toFixed(4)),
        gross_margin_pct: Number(grossMarginPct.toFixed(2)),
        rates: {
          shadow_llm_input_inr_per_1m: shadowInputPer1M,
          shadow_llm_output_inr_per_1m: shadowOutputPer1M,
          shadow_gpu_inr_per_hour: shadowGpuPerHr,
          shadow_image_gen_inr_per_image: shadowImageInr,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
